// 房主權威引擎（GDD §3、§7）：所有狀態只存在房主瀏覽器記憶體
import {
  PHASE_MS, MIN_PLAYERS, MAX_PLAYERS, TEXT_MAX, CHAT_KEEP, CHAT_MAX, NAME_MAX, REACTIONS, getSchedule, TUNABLES, defaultSettings,
} from './config.js';
import { Deck, shuffle, pick } from './deck.js';
import { rulesFor, validateBet, scoreRound, mergeStats, newStats, rankPlayers, computeAwards } from './scoring.js';

const BOT_NAMES = ['阿明', '小美', '阿財', '胖虎', '老王', '阿嬤', '小陳', '大雄', '阿偉'];
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const rand = (a, b) => a + Math.random() * (b - a);
const DRAWING_RE = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;

export class HostEngine {
  constructor({ prompts, roomCode }) {
    this.prompts = prompts;
    this.roomCode = roomCode;
    this.players = new Map();
    this.conns = {};
    this.chat = [];
    this.chatSeq = 0;
    this.settings = defaultSettings();
    this.decks = {
      collaterals: new Deck(prompts.collaterals),
      purposes: new Deck(prompts.purposes),
      events: new Deck(prompts.events),
    };
    this.phase = 'LOBBY';
    this.game = null;
    this.round = null;
    this.final = null;
    this.deadline = 0;
    this.token = 0;
    this.hostId = null;
    this.lastReact = {};
    this.timer = setInterval(() => this.onTick(), 250);
  }

  // ───────── 工具 ─────────
  list() { return [...this.players.values()]; }
  online() { return this.list().filter((p) => p.online); }
  isOnline(id) { return !!this.players.get(id)?.online; }
  send(pid, msg) {
    const c = this.conns[pid];
    if (!c) return;
    try { c.send(msg); } catch (e) { console.warn('send failed', e); }
  }
  broadcastRaw(msg) { for (const p of this.list()) if (p.online) this.send(p.id, msg); }
  broadcast() { for (const p of this.list()) if (p.online) this.send(p.id, { type: 'state', view: this.viewFor(p.id) }); }
  setPhase(phase, ms) { this.phase = phase; this.deadline = ms ? Date.now() + ms : 0; this.token++; }
  later(ms, fn) { const t = this.token; setTimeout(() => { if (this.token === t) fn(); }, ms); }
  sys(text) { this.pushChat({ sys: true, text }); }
  pushChat(m) {
    m.id = ++this.chatSeq;
    m.ts = Date.now();
    this.chat.push(m);
    if (this.chat.length > CHAT_KEEP) this.chat.shift();
    this.broadcastRaw({ type: 'chat', msg: m });
  }
  canStart() {
    const ps = this.list();
    return this.phase === 'LOBBY' && ps.length >= MIN_PLAYERS && ps.length <= MAX_PLAYERS && ps.every((p) => p.online && p.ready);
  }
  drawingMap() {
    const m = {};
    for (const b of this.round?.borrowers || []) if (b.drawing) m[b.id] = b.drawing;
    return m;
  }
  destroy() { clearInterval(this.timer); }

  // ───────── 連線 ─────────
  join(handle, { name, key, isHost = false, bot = false }) {
    key = clean(key, 64);
    let p = key ? this.list().find((x) => x.key === key) : null;
    if (p) {
      // 同一裝置重新連線（重整或斷線重連）
      const old = this.conns[p.id];
      if (old && old !== handle) try { old.close?.(); } catch { /* ignore */ }
      this.conns[p.id] = handle;
      const was = p.online;
      p.online = true;
      handle.send({ type: 'welcome', pid: p.id, roomCode: this.roomCode });
      handle.send({ type: 'chatlog', msgs: this.chat.slice() });
      if (this.round?.drawingsSent) handle.send({ type: 'drawings', map: this.drawingMap() });
      if (!was) this.sys(`${p.name} 重新連線回來了`);
      this.broadcast();
      return p.id;
    }
    if (this.phase !== 'LOBBY') {
      handle.send({ type: 'reject', reason: '遊戲進行中，無法中途加入，請等這局結束。' });
      return null;
    }
    if (this.players.size >= MAX_PLAYERS) {
      handle.send({ type: 'reject', reason: '房間已滿（上限 10 人）。' });
      return null;
    }
    let nm = clean(name, NAME_MAX) || '無名氏';
    const base = nm;
    for (let i = 2; this.list().some((x) => x.name === nm); i++) nm = `${base}${i}`;
    const id = isHost ? 'host' : 'p' + Math.random().toString(36).slice(2, 9);
    p = {
      id, key, name: nm, online: true, ready: isHost || bot, isHost, bot,
      vault: 0, lastDelta: 0, borrowCount: 0, stats: newStats(),
    };
    this.players.set(id, p);
    this.conns[id] = handle;
    if (isHost) this.hostId = id;
    handle.send({ type: 'welcome', pid: id, roomCode: this.roomCode });
    handle.send({ type: 'chatlog', msgs: this.chat.slice() });
    this.sys(`${nm} 走進了錢莊`);
    this.broadcast();
    return id;
  }

  addBots(n) {
    for (let i = 0; i < n && this.players.size < MAX_PLAYERS; i++) {
      const name = BOT_NAMES.find((b) => !this.list().some((p) => p.name === b)) || 'BOT';
      this.join({ send() {} }, { name, key: 'bot-' + Math.random(), bot: true });
    }
  }

  disconnect(pid, handle) {
    if (this.conns[pid] !== handle) return;
    delete this.conns[pid];
    const p = this.players.get(pid);
    if (!p) return;
    if (this.phase === 'LOBBY') {
      this.players.delete(pid);
      this.sys(`${p.name} 離開了錢莊`);
    } else {
      p.online = false;
      this.sys(`${p.name} 斷線了（可用同一裝置重新連線）`);
      this.checkEarly();
    }
    this.broadcast();
  }

  kick(pid) {
    const p = this.players.get(pid);
    if (!p || p.isHost) return;
    this.send(pid, { type: 'kicked' });
    const c = this.conns[pid];
    delete this.conns[pid];
    setTimeout(() => { try { c?.close?.(); } catch { /* ignore */ } }, 400);
    this.players.delete(pid);
    this.sys(`${p.name} 被房主請出錢莊`);
    this.broadcast();
  }

  // ───────── 訊息處理 ─────────
  handle(pid, msg) {
    const p = this.players.get(pid);
    if (!p || !msg || typeof msg !== 'object') return;
    const host = pid === this.hostId;
    switch (msg.type) {
      case 'ready':
        if (this.phase === 'LOBBY' && !p.isHost) { p.ready = !!msg.v; this.broadcast(); }
        break;
      case 'chat': {
        const t = clean(msg.text, CHAT_MAX);
        if (t) this.pushChat({ pid, name: p.name, text: t });
        break;
      }
      case 'react': {
        const now = Date.now();
        if (REACTIONS.includes(msg.emoji) && now - (this.lastReact[pid] || 0) > 350) {
          this.lastReact[pid] = now;
          this.broadcastRaw({ type: 'react', name: p.name, emoji: msg.emoji });
        }
        break;
      }
      case 'settings':
        if (host && this.phase === 'LOBBY') {
          if ('drawing' in msg) this.settings.drawing = !!msg.drawing;
          if ('dual' in msg) this.settings.dual = !!msg.dual;
          for (const [k, t] of Object.entries(TUNABLES)) {
            if (k in msg && t.options.includes(Number(msg[k]))) this.settings[k] = Number(msg[k]);
          }
          this.broadcast();
        }
        break;
      case 'kick': if (host && this.phase === 'LOBBY') this.kick(msg.pid); break;
      case 'start': if (host) this.start(); break;
      case 'submit': this.submit(p, msg); break;
      case 'vote': this.vote(p, msg); break;
      case 'bet': this.bet(p, msg); break;
      case 'skip': if (host) this.skip(); break;
      case 'again': if (host && this.phase === 'GAME_OVER') this.again(); break;
    }
  }

  // ───────── 狀態機 ─────────
  onTick() {
    if (this.deadline && Date.now() >= this.deadline) {
      this.deadline = 0;
      this.timeout();
    }
  }
  skip() {
    if (!this.deadline) return;
    this.deadline = 0;
    this.timeout();
  }
  timeout() {
    switch (this.phase) {
      case 'ROUND_INIT': return this.toWriting();
      case 'WRITING': return this.toPitching();
      case 'PITCHING': return this.nextPitch();
      case 'BETTING': return this.toReveal();
      case 'REVEAL': return this.toLeaderboard();
      case 'LEADERBOARD': return this.nextRound();
    }
  }

  start() {
    if (!this.canStart()) return;
    const n = this.players.size;
    const dual = this.settings.dual && n === 10;
    this.game = { schedule: getSchedule(n, dual, this.settings.rounds), roundIdx: -1, dual };
    for (const p of this.list()) { p.vault = 0; p.lastDelta = 0; p.borrowCount = 0; p.stats = newStats(); }
    this.sys(`🎲 遊戲開始！${n} 人局，共 ${this.game.schedule.rounds} 回合${dual ? '（雙老賴模式）' : ''}`);
    this.nextRound();
  }

  nextRound() {
    const g = this.game;
    g.roundIdx++;
    if (g.roundIdx >= g.schedule.rounds) return this.gameOver();
    const online = this.online();
    if (online.length < 3) {
      this.sys('在線人數不足 3 人，直接進入總結算');
      return this.gameOver();
    }
    const want = g.schedule.borrowers[g.roundIdx];
    const bCount = Math.max(2, Math.min(want, online.length - 1));
    const cheats = Math.max(1, Math.min(g.schedule.cheats, bCount - 1));
    // 優先挑選登台次數最少者（同次數隨機）
    const chosen = shuffle(online.slice()).sort((a, b) => a.borrowCount - b.borrowCount).slice(0, bCount);
    const roles = shuffle([...Array(cheats).fill('cheat'), ...Array(bCount - cheats).fill('honest')]);
    // 每位借款人各抽 2 張抵押品／用途，填寫時二選一（未選則預設第 1 張）
    const cols = this.decks.collaterals.draw(bCount * 2);
    const purs = this.decks.purposes.draw(bCount * 2);
    const borrowers = shuffle(chosen.map((p, i) => {
      p.borrowCount++;
      const colOpts = cols.slice(i * 2, i * 2 + 2);
      const purOpts = purs.slice(i * 2, i * 2 + 2);
      return {
        id: p.id, role: roles[i], colOpts, purOpts, collateral: colOpts[0], purpose: purOpts[0],
        text: '', drawing: null, submitted: false, afk: false,
      };
    }));
    const bossIds = online.filter((p) => !chosen.includes(p)).map((p) => p.id);
    this.round = {
      idx: g.roundIdx,
      final: g.schedule.rounds > 1 && g.roundIdx === g.schedule.rounds - 1,
      borrowers, bossIds,
      tokens: Math.min(g.schedule.tokens, bCount),
      eventOptions: this.decks.events.draw(2),
      votes: {}, event: null, rules: null, bets: {}, pitchIdx: 0, results: null, drawingsSent: false,
    };
    for (const p of this.list()) p.lastDelta = 0;
    this.setPhase('ROUND_INIT', PHASE_MS.ROUND_INIT);
    this.broadcast();
  }

  toWriting() {
    const r = this.round;
    this.setPhase('WRITING', this.settings.writeSec * 1000);
    for (const b of r.borrowers) {
      const p = this.players.get(b.id);
      if (p?.bot) this.later(rand(2500, 7000), () => this.submit(p, { text: pick(this.prompts.afkExcuses), col: Math.random() < 0.5 ? 0 : 1, pur: Math.random() < 0.5 ? 0 : 1 }));
    }
    for (const id of r.bossIds) {
      const p = this.players.get(id);
      if (p?.bot) this.later(rand(1000, 4000), () => this.vote(p, { idx: Math.random() < 0.5 ? 0 : 1 }));
    }
    this.broadcast();
  }

  submit(p, msg) {
    if (this.phase !== 'WRITING') return;
    const b = this.round.borrowers.find((x) => x.id === p.id);
    if (!b || b.submitted) return;
    if (msg.col === 0 || msg.col === 1) b.collateral = b.colOpts[msg.col] ?? b.collateral;
    if (msg.pur === 0 || msg.pur === 1) b.purpose = b.purOpts[msg.pur] ?? b.purpose;
    b.text = clean(msg.text, TEXT_MAX);
    if (!b.text) { b.text = pick(this.prompts.afkExcuses); b.afk = true; }
    const d = msg.drawing;
    b.drawing = this.settings.drawing && typeof d === 'string' && d.length < 80000 && DRAWING_RE.test(d) ? d : null;
    b.submitted = true;
    if (!this.checkEarly()) this.broadcast();
  }

  vote(p, msg) {
    const r = this.round;
    if (this.phase !== 'WRITING' || !r.bossIds.includes(p.id)) return;
    const idx = msg.idx === 1 ? 1 : 0;
    if (idx >= r.eventOptions.length) return;
    r.votes[p.id] = idx;
    this.broadcast();
  }

  // 依在線人數動態判斷是否可提前結束（回傳 true 表示已轉換階段）
  checkEarly() {
    const r = this.round;
    if (!r) return false;
    if (this.phase === 'WRITING' && r.borrowers.every((b) => b.submitted || !this.isOnline(b.id))) {
      this.toPitching();
      return true;
    }
    if (this.phase === 'BETTING' && r.bossIds.every((id) => r.bets[id]?.confirmed || !this.isOnline(id))) {
      this.toReveal();
      return true;
    }
    return false;
  }

  toPitching() {
    const r = this.round;
    for (const b of r.borrowers) {
      if (!b.submitted) { b.text = pick(this.prompts.afkExcuses); b.afk = true; b.submitted = true; }
    }
    const tally = [0, 0];
    for (const i of Object.values(r.votes)) tally[i]++;
    let idx = tally[0] === tally[1] ? (Math.random() < 0.5 ? 0 : 1) : tally[0] > tally[1] ? 0 : 1;
    if (idx >= r.eventOptions.length) idx = 0;
    r.event = r.eventOptions[idx] || { id: 'none', title: '風平浪靜營業日', desc: '標準規則。', effectKey: 'STANDARD_RULES' };
    r.eventTally = tally;
    r.rules = rulesFor(r.event.effectKey);
    r.drawingsSent = true;
    this.broadcastRaw({ type: 'drawings', map: this.drawingMap() });
    r.pitchIdx = 0;
    this.setPhase('PITCHING', this.settings.pitchSec * 1000);
    this.sys(`📰 本回錢莊突發事件：【${r.event.title}】`);
    this.broadcast();
  }

  nextPitch() {
    const r = this.round;
    r.pitchIdx++;
    if (r.pitchIdx >= r.borrowers.length) return this.toBetting();
    this.deadline = Date.now() + this.settings.pitchSec * 1000;
    this.broadcast();
  }

  toBetting() {
    const r = this.round;
    r.bets = {};
    for (const id of r.bossIds) r.bets[id] = { stakes: {}, reports: [], confirmed: false, auto: false };
    this.setPhase('BETTING', this.settings.betSec * 1000);
    for (const id of r.bossIds) {
      const p = this.players.get(id);
      if (p?.bot) this.later(rand(2000, 8000), () => this.bet(p, { ...this.botBet(), confirm: true }));
    }
    this.broadcast();
  }

  botBet() {
    const r = this.round;
    const rules = r.rules;
    const ids = r.borrowers.map((b) => b.id);
    const reports = shuffle(ids.slice()).slice(0, r.tokens);
    const free = ids.filter((id) => !reports.includes(id));
    const stakes = {};
    if (!free.length) return { stakes, reports };
    if (rules.allInOne) { stakes[pick(free)] = rules.capital; return { stakes, reports }; }
    const cap = rules.perTargetCap ?? Infinity;
    let left = rules.capital;
    while (left >= 10) {
      const open = free.filter((id) => (stakes[id] || 0) + 10 <= cap);
      if (!open.length) break;
      const t = pick(open);
      stakes[t] = (stakes[t] || 0) + 10;
      left -= 10;
      if (Math.random() < 0.06) break;
    }
    return { stakes, reports };
  }

  bet(p, msg) {
    if (this.phase !== 'BETTING') return;
    const r = this.round;
    const cur = r.bets[p.id];
    if (!cur || cur.confirmed) return;
    const ids = r.borrowers.map((b) => b.id);
    const stakes = {};
    if (msg.stakes && typeof msg.stakes === 'object') {
      for (const id of ids) {
        const v = Number(msg.stakes[id]) || 0;
        if (v > 0) stakes[id] = Math.floor(v);
      }
    }
    const reports = Array.isArray(msg.reports) ? [...new Set(msg.reports.map(String))] : [];
    const bet = { stakes, reports };
    const err = validateBet(bet, { rules: r.rules, borrowerIds: ids, tokens: r.tokens }, !!msg.confirm);
    if (err) {
      if (msg.confirm) this.send(p.id, { type: 'error', text: err });
      return;
    }
    cur.stakes = stakes;
    cur.reports = reports;
    if (msg.confirm) {
      cur.confirmed = true;
      if (!this.checkEarly()) this.broadcast();
    }
  }

  // AFK：未分配公款繳回總部；系統隨機幫忙貼上必用舉報令
  autoFill(bet) {
    const r = this.round;
    const ids = r.borrowers.map((b) => b.id);
    bet.auto = true;
    if (r.rules.allInOne && validateBet({ stakes: bet.stakes, reports: [] }, { rules: r.rules, borrowerIds: ids, tokens: r.tokens }, true)?.startsWith('孤注')) {
      bet.stakes = {};
    }
    while (bet.reports.length < Math.min(r.tokens, ids.length)) {
      const free = ids.filter((id) => !bet.reports.includes(id));
      const noStake = free.filter((id) => !bet.stakes[id]);
      const t = pick(noStake.length ? noStake : free);
      delete bet.stakes[t];
      bet.reports.push(t);
    }
  }

  toReveal() {
    const r = this.round;
    for (const id of r.bossIds) if (!r.bets[id].confirmed) this.autoFill(r.bets[id]);
    const onlineBosses = r.bossIds.filter((id) => this.isOnline(id)).length || r.bossIds.length;
    const res = scoreRound({
      borrowers: r.borrowers.map((b) => ({ id: b.id, role: b.role, name: this.players.get(b.id)?.name })),
      bets: r.bets,
      bossIds: r.bossIds,
      onlineBossCount: onlineBosses,
      rules: r.rules,
      finalRound: r.final,
    });
    for (const p of this.list()) {
      const d = res.deltas[p.id];
      p.lastDelta = d ? d.total : 0;
      p.vault += p.lastDelta;
      if (res.stats[p.id]) mergeStats(p.stats, res.stats[p.id]);
    }
    r.results = res;
    this.setPhase('REVEAL', PHASE_MS.REVEAL);
    this.broadcast();
  }

  toLeaderboard() {
    this.setPhase('LEADERBOARD', PHASE_MS.LEADERBOARD);
    this.broadcast();
  }

  gameOver() {
    this.setPhase('GAME_OVER', 0);
    this.final = { ranking: rankPlayers(this.list()), awards: computeAwards(this.list()) };
    this.sys('🏁 遊戲結束！看看誰是大金主');
    this.broadcast();
  }

  // 保留房間・再來一局：保留連線、聊天、剩餘牌堆（不重置 decks）
  again() {
    for (const p of this.list()) {
      if (!p.online) { this.players.delete(p.id); delete this.conns[p.id]; continue; }
      p.vault = 0; p.lastDelta = 0; p.borrowCount = 0; p.stats = newStats();
      p.ready = p.isHost || p.bot;
    }
    this.game = null;
    this.round = null;
    this.final = null;
    this.setPhase('LOBBY', 0);
    this.sys('🔁 房主保留房間，再來一局！請重新按【準備就緒】');
    this.broadcast();
  }

  // ───────── 個別玩家視角（防 F12：只送自己的身分） ─────────
  viewFor(pid) {
    const r = this.round;
    const g = this.game;
    const v = {
      phase: this.phase,
      roomCode: this.roomCode,
      me: pid,
      hostId: this.hostId,
      isHost: pid === this.hostId,
      settings: { ...this.settings },
      remainingMs: this.deadline ? Math.max(0, this.deadline - Date.now()) : 0,
      canStart: this.canStart(),
      players: this.list().map((x) => ({
        id: x.id, name: x.name, ready: x.ready, online: x.online, isHost: x.isHost, bot: x.bot,
        vault: x.vault, lastDelta: x.lastDelta,
      })),
    };
    if (g) { v.round = g.roundIdx + 1; v.totalRounds = g.schedule.rounds; v.dual = g.dual; }
    if (r && this.phase !== 'LOBBY' && this.phase !== 'GAME_OVER') {
      const showText = ['PITCHING', 'BETTING', 'REVEAL', 'LEADERBOARD'].includes(this.phase);
      v.final = r.final;
      v.tokens = r.tokens;
      v.bossIds = r.bossIds;
      v.borrowers = r.borrowers.map((b) => ({
        id: b.id, name: this.players.get(b.id)?.name ?? '???', submitted: b.submitted,
        // 抵押品／用途在借款人選定前不外流（拉票階段才公開）
        ...(showText ? { collateral: b.collateral, purpose: b.purpose, text: b.text, afk: b.afk } : {}),
      }));
      v.submittedCount = r.borrowers.filter((b) => b.submitted).length;
      const mine = r.borrowers.find((b) => b.id === pid);
      if (mine) v.myRole = {
        kind: 'borrower', role: mine.role, colOpts: mine.colOpts, purOpts: mine.purOpts,
        collateral: mine.collateral, purpose: mine.purpose, submitted: mine.submitted,
      };
      else if (r.bossIds.includes(pid)) v.myRole = { kind: 'boss', capital: r.rules ? r.rules.capital : 100, tokens: r.tokens };
      else v.myRole = { kind: 'spectator' };
      v.votedCount = Object.keys(r.votes).length;
      if (this.phase === 'WRITING' && v.myRole.kind === 'boss') {
        v.eventOptions = r.eventOptions;
        v.myVote = r.votes[pid] ?? null;
      }
      if (r.event) { v.event = r.event; v.rules = r.rules; }
      v.pitchIdx = r.pitchIdx;
      if (this.phase === 'BETTING') {
        const b = r.bets[pid];
        if (b) v.myBet = { stakes: b.stakes, reports: b.reports, confirmed: b.confirmed };
        v.confirmedCount = Object.values(r.bets).filter((x) => x.confirmed).length;
      }
      if (r.results && (this.phase === 'REVEAL' || this.phase === 'LEADERBOARD')) {
        const res = r.results;
        v.results = {
          threshold: res.threshold,
          gold: res.gold,
          borrowers: res.borrowers.map((x) => ({ ...x, name: this.players.get(x.id)?.name ?? '???' })),
          myDelta: res.deltas[pid] || { total: 0, items: [] },
        };
      }
    }
    if (this.phase === 'GAME_OVER') v.gameOver = this.final;
    return v;
  }
}
