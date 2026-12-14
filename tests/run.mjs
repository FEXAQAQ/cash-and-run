// 執行：node tests/run.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getSchedule, arrestThreshold, money } from '../js/config.js';
import { Deck } from '../js/deck.js';
import { rulesFor, validateBet, scoreRound, rankPlayers, computeAwards, newStats } from '../js/scoring.js';
import { HostEngine } from '../js/host.js';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('✓', name); };

test('GDD §2 人數表：每人登台次數公平', () => {
  const expect = { 4: [4, 2], 5: [5, 2], 6: [4, 2], 7: [3, 1], 8: [2, 1], 9: [3, 1], 10: [3, 1] };
  for (const [n, [rounds, per]] of Object.entries(expect)) {
    const s = getSchedule(+n);
    assert.equal(s.rounds, rounds);
    assert.equal(s.borrowers.reduce((a, b) => a + b, 0), n * per, `n=${n}`);
  }
  const d = getSchedule(10, true);
  assert.deepEqual([d.rounds, d.cheats, d.tokens], [2, 2, 2]);
});

test('GDD §2 落網門檻', () => {
  assert.equal(arrestThreshold(2), 2);
  assert.equal(arrestThreshold(3), 2);
  assert.equal(arrestThreshold(4), 2);
  assert.equal(arrestThreshold(5), 3);
  assert.equal(arrestThreshold(6), 3);
  assert.equal(arrestThreshold(7), 4);
  assert.equal(arrestThreshold(5, 0.6), 3);
  assert.equal(arrestThreshold(6, 0.35), 3);
  assert.equal(arrestThreshold(2, 0.35), 1);
});

test('money 格式', () => {
  assert.equal(money(100), '$100K');
  assert.equal(money(-35), '-$35K');
  assert.equal(money(1500, true), '+$1,500K');
});

test('牌堆不重複＋耗盡自動重洗', () => {
  const d = new Deck(['a', 'b', 'c']);
  const first = d.draw(2);
  assert.equal(new Set(first).size, 2);
  const next = d.draw(2); // 剩 1 張 → 抽完後重洗補牌
  assert.equal(next.length, 2);
  assert.notEqual(next[0], next[1]);
  const p = JSON.parse(readFileSync(new URL('../prompts.json', import.meta.url)));
  const ev = new Deck(p.events);
  const seen = new Set();
  for (let i = 0; i < 7; i++) ev.draw(2).forEach((e) => { assert.ok(!seen.has(e.id)); seen.add(e.id); });
  assert.ok(!ev.draw(2).includes(undefined));
});

test('validateBet 互斥與必貼舉報令', () => {
  const ctx = { rules: rulesFor('STANDARD_RULES'), borrowerIds: ['a', 'b', 'c'], tokens: 1 };
  assert.equal(validateBet({ stakes: { a: 50 }, reports: ['b'] }, ctx, true), null);
  assert.match(validateBet({ stakes: { a: 50 }, reports: [] }, ctx, true), /舉報令/);
  assert.match(validateBet({ stakes: { a: 50 }, reports: ['a'] }, ctx, false), /既借錢又舉報/);
  assert.match(validateBet({ stakes: { a: 110 }, reports: [] }, ctx, false), /超過/);
  assert.match(validateBet({ stakes: { a: 15 }, reports: [] }, ctx, false), /倍數/);
  const cap = { ...ctx, rules: rulesFor('MAX_BET_50K_PER_TARGET') };
  assert.match(validateBet({ stakes: { a: 60 }, reports: [] }, cap, false), /限貸令/);
  const allin = { ...ctx, rules: rulesFor('FORCE_ALL_IN_ONE') };
  assert.match(validateBet({ stakes: { a: 50, c: 50 }, reports: ['b'] }, allin, true), /孤注/);
  assert.equal(validateBet({ stakes: { a: 100 }, reports: ['b'] }, allin, true), null);
});

test('scoreRound 標準計分', () => {
  const borrowers = [{ id: 'h1', role: 'honest', name: 'H1' }, { id: 'h2', role: 'honest', name: 'H2' }, { id: 'c', role: 'cheat', name: 'C' }];
  const bets = {
    b1: { stakes: { h1: 50, c: 50 }, reports: ['h2'] },
    b2: { stakes: { h1: 30, c: 70 }, reports: ['h2'] },
    b3: { stakes: { h2: 100 }, reports: ['c'] },
  };
  const res = scoreRound({ borrowers, bets, bossIds: ['b1', 'b2', 'b3'], onlineBossCount: 3, rules: rulesFor('STANDARD_RULES'), finalRound: false });
  const d = (id) => res.deltas[id]?.total ?? 0;
  assert.equal(res.threshold, 2);
  // h1 吸金 80、h2 吸金 100（金牌）、c 吸金 120，只被舉報 1 票 → 潛逃
  assert.deepEqual(res.gold, ['h2']);
  assert.equal(d('h1'), 24); // 80*0.3
  assert.equal(d('h2'), 30 + 30); // 100*0.3 + 清白賠償 2 票上限 30
  assert.equal(d('c'), 60); // 120*0.5
  assert.equal(d('b1'), 75 - 15); // 50*1.5 - 誣告
  assert.equal(d('b2'), 45 - 15);
  assert.equal(d('b3'), 150 + 20 + 40); // 1.5x + 金牌 + 抓對
  assert.equal(res.stats.b1.lostToCheats, 50);
});

test('scoreRound 落網、清白賠償門檻、最終回合 ×2', () => {
  const borrowers = [{ id: 'h', role: 'honest' }, { id: 'c', role: 'cheat' }];
  const bets = { b1: { stakes: { c: 100 }, reports: ['h'] }, b2: { stakes: {}, reports: ['c'] }, b3: { stakes: {}, reports: ['c'] } };
  const res = scoreRound({ borrowers, bets, bossIds: ['b1', 'b2', 'b3'], onlineBossCount: 3, rules: rulesFor('STANDARD_RULES'), finalRound: true });
  assert.equal(res.borrowers.find((x) => x.id === 'c').caught, true);
  assert.equal(res.deltas.c.total, 0);
  assert.equal(res.deltas.h?.total ?? 0, 0); // 沒借到 ≥$10K → 無清白賠償
  assert.equal(res.deltas.b1.total, -15); // 罰款不加倍
  assert.equal(res.deltas.b2.total, 80); // 40 ×2
});

test('事件：保險理賠／富人稅／高利貸', () => {
  const borrowers = [{ id: 'h', role: 'honest' }, { id: 'c', role: 'cheat' }];
  const bets = { b1: { stakes: { c: 100 }, reports: ['h'] }, b2: { stakes: { h: 50 }, reports: ['c'] } };
  const ins = scoreRound({ borrowers, bets, bossIds: ['b1', 'b2'], onlineBossCount: 2, rules: rulesFor('SCAM_REFUND_50_PERCENT'), finalRound: false });
  assert.equal(ins.deltas.b1.total, 50 - 15);
  const tax = scoreRound({ borrowers, bets, bossIds: ['b1', 'b2'], onlineBossCount: 2, rules: rulesFor('TOP_EARNER_TAX_20_PERCENT'), finalRound: false });
  assert.equal(tax.deltas.c.total, 40); // 100*0.5*0.8
  const hi = scoreRound({ borrowers, bets, bossIds: ['b1', 'b2'], onlineBossCount: 2, rules: rulesFor('HIGH_RISK_HIGH_REWARD'), finalRound: false });
  assert.equal(hi.deltas.c.total, 70);
  assert.equal(hi.deltas.b2.total, 100 + 20 + 40);
});

test('排名與稱號', () => {
  const mk = (id, vault, s = {}) => ({ id, name: id, vault, stats: { ...newStats(), ...s } });
  const ps = [mk('a', 100, { reportHits: 2, reportsMade: 2 }), mk('b', 100, { reportHits: 1, reportsMade: 3 }), mk('c', -20, { lostToCheats: 90 })];
  const r = rankPlayers(ps);
  assert.deepEqual(r.map((x) => [x.id, x.rank]), [['a', 1], ['b', 2], ['c', 3]]);
  const aw = computeAwards(ps);
  assert.deepEqual(aw.find((x) => x.title === '萬年負債王').winners, ['c']);
  assert.deepEqual(aw.find((x) => x.title === '165 反詐大使').winners, ['a']);
});

test('HostEngine 全流程模擬（4～10 人、雙老賴）', async () => {
  const prompts = JSON.parse(readFileSync(new URL('../prompts.json', import.meta.url)));
  for (const [n, dual] of [[4, false], [5, false], [6, false], [7, false], [8, false], [9, false], [10, false], [10, true]]) {
    const eng = new HostEngine({ prompts, roomCode: '0000' });
    clearInterval(eng.timer);
    const inbox = {};
    const handle = (name) => ({ send: (m) => (inbox[name] ||= []).push(m) });
    const hid = eng.join(handle('host'), { name: 'Host', key: 'k0', isHost: true });
    const ids = [hid];
    for (let i = 1; i < n; i++) ids.push(eng.join(handle('p' + i), { name: 'P' + i, key: 'k' + i }));
    eng.settings.dual = dual;
    eng.handle(hid, { type: 'start' });
    assert.equal(eng.phase, 'LOBBY', 'not all ready');
    for (const id of ids) eng.handle(id, { type: 'ready', v: true });
    eng.handle(hid, { type: 'start' });
    assert.equal(eng.phase, 'ROUND_INIT');
    const borrowCount = {};
    let rounds = 0;
    while (eng.phase !== 'GAME_OVER') {
      const r = eng.round;
      rounds++;
      assert.equal(r.borrowers.filter((b) => b.role === 'cheat').length, dual ? 2 : 1);
      // 防作弊：其他人看不到身分
      const other = eng.viewFor(r.bossIds[0]);
      assert.ok(!JSON.stringify(other.borrowers).includes('cheat'));
      r.borrowers.forEach((b) => (borrowCount[b.id] = (borrowCount[b.id] || 0) + 1));
      eng.skip(); // → WRITING
      for (const b of r.borrowers.slice(1)) eng.handle(b.id, { type: 'submit', text: '我一定還', drawing: 'data:image/webp;base64,AAAA' });
      for (const id of r.bossIds) eng.handle(id, { type: 'vote', idx: 0 });
      assert.equal(eng.phase, 'WRITING');
      eng.skip(); // 剩下的人 AFK 代填
      assert.equal(eng.phase, 'PITCHING');
      assert.ok(r.borrowers[0].afk);
      for (let i = 0; i < r.borrowers.length; i++) eng.skip();
      assert.equal(eng.phase, 'BETTING');
      // 第一位老闆 AFK，其他人用機器人策略下注
      for (const id of r.bossIds.slice(1)) eng.handle(id, { type: 'bet', ...eng.botBet(), confirm: true });
      eng.skip();
      assert.equal(eng.phase, 'REVEAL');
      assert.equal(r.bets[r.bossIds[0]].reports.length, r.tokens);
      eng.skip();
      assert.equal(eng.phase, 'LEADERBOARD');
      eng.skip();
    }
    assert.equal(rounds, getSchedule(n, dual).rounds);
    const counts = new Set(Object.values(borrowCount));
    assert.equal(counts.size, 1, `n=${n} 登台次數不平均 ${JSON.stringify(borrowCount)}`);
    assert.equal(Object.keys(borrowCount).length, n);
    assert.equal(eng.final.ranking.length, n);
    // 再來一局：牌堆不重置
    const left = eng.decks.collaterals.remaining;
    eng.handle(hid, { type: 'again' });
    assert.equal(eng.phase, 'LOBBY');
    assert.equal(eng.decks.collaterals.remaining, left);
    assert.ok(eng.list().every((p) => p.vault === 0));
  }
});

test('HostEngine 斷線重算與重新連線', () => {
  const prompts = JSON.parse(readFileSync(new URL('../prompts.json', import.meta.url)));
  const eng = new HostEngine({ prompts, roomCode: '0000' });
  clearInterval(eng.timer);
  const hs = [];
  const mk = () => { const h = { msgs: [], send(m) { this.msgs.push(m); } }; hs.push(h); return h; };
  const ids = [eng.join(mk(), { name: 'H', key: 'k0', isHost: true })];
  for (let i = 1; i < 5; i++) ids.push(eng.join(mk(), { name: 'P', key: 'k' + i }));
  assert.equal(eng.players.get(ids[2]).name, 'P2'); // 暱稱去重
  ids.forEach((id) => eng.handle(id, { type: 'ready', v: true }));
  eng.handle(ids[0], { type: 'start' });
  eng.skip();
  const r = eng.round;
  // 有一位借款人斷線，其餘交卷 → 提前進入拉票
  const [b0, ...rest] = r.borrowers;
  const idx = ids.indexOf(b0.id);
  eng.disconnect(b0.id, hs[idx]);
  assert.equal(eng.players.get(b0.id).online, false);
  rest.forEach((b) => eng.handle(b.id, { type: 'submit', text: 'hi' }));
  assert.equal(eng.phase, 'PITCHING');
  // 同 key 重新連線
  const h2 = mk();
  const back = eng.join(h2, { name: 'whatever', key: 'k' + idx });
  assert.equal(back, b0.id);
  assert.ok(h2.msgs.some((m) => m.type === 'drawings'));
  // 新玩家不可中途加入
  const h3 = mk();
  assert.equal(eng.join(h3, { name: 'X', key: 'new' }), null);
  assert.equal(h3.msgs[0].type, 'reject');
});

test('房主自訂秒數與回合數', () => {
  assert.deepEqual(getSchedule(6, false, 6).borrowers, [3, 3, 3, 3, 3, 3]);
  assert.deepEqual(getSchedule(7, false, 5).borrowers, [3, 2, 2, 3, 2]);
  assert.equal(getSchedule(8, false, 0).rounds, 2);
  const prompts = JSON.parse(readFileSync(new URL('../prompts.json', import.meta.url)));
  const eng = new HostEngine({ prompts, roomCode: '0000' });
  clearInterval(eng.timer);
  const h = { send() {} };
  const ids = [eng.join(h, { name: 'H', key: 'k0', isHost: true })];
  for (let i = 1; i < 4; i++) ids.push(eng.join({ send() {} }, { name: 'P' + i, key: 'k' + i }));
  eng.handle(ids[1], { type: 'settings', writeSec: 30 }); // 非房主無效
  assert.equal(eng.settings.writeSec, 60);
  eng.handle(ids[0], { type: 'settings', writeSec: 999, pitchSec: 'x' }); // 非白名單無效
  assert.equal(eng.settings.writeSec, 60);
  assert.equal(eng.settings.pitchSec, 15);
  eng.handle(ids[0], { type: 'settings', writeSec: 30, pitchSec: 45, betSec: 90, rounds: 1 });
  assert.deepEqual([eng.settings.writeSec, eng.settings.pitchSec, eng.settings.betSec, eng.settings.rounds], [30, 45, 90, 1]);
  ids.forEach((id) => eng.handle(id, { type: 'ready', v: true }));
  eng.handle(ids[0], { type: 'start' });
  assert.equal(eng.game.schedule.rounds, 1);
  assert.equal(eng.round.final, false); // 只有 1 回合不觸發 ×2
  eng.skip();
  assert.ok(Math.abs(eng.deadline - Date.now() - 30000) < 200);
  eng.skip();
  assert.ok(Math.abs(eng.deadline - Date.now() - 45000) < 200);
  for (let i = 0; i < eng.round.borrowers.length; i++) eng.skip();
  assert.equal(eng.phase, 'BETTING');
  assert.ok(Math.abs(eng.deadline - Date.now() - 90000) < 200);
  eng.skip(); eng.skip(); eng.skip();
  assert.equal(eng.phase, 'GAME_OVER');
});

test('抵押品／用途二選一', () => {
  const prompts = JSON.parse(readFileSync(new URL('../prompts.json', import.meta.url)));
  const eng = new HostEngine({ prompts, roomCode: '0000' });
  clearInterval(eng.timer);
  const mk = () => ({ send() {} });
  const ids = [eng.join(mk(), { name: 'H', key: 'k0', isHost: true })];
  for (let i = 1; i < 6; i++) ids.push(eng.join(mk(), { name: 'P' + i, key: 'k' + i }));
  ids.forEach((id) => eng.handle(id, { type: 'ready', v: true }));
  eng.handle(ids[0], { type: 'start' });
  const r = eng.round;
  const all = r.borrowers.flatMap((b) => [...b.colOpts, ...b.purOpts]);
  for (const b of r.borrowers) {
    assert.equal(b.colOpts.length, 2);
    assert.equal(b.purOpts.length, 2);
    assert.equal(b.collateral, b.colOpts[0]); // 預設第 1 張
  }
  assert.equal(new Set(all).size, all.length, '選項不可重複');
  // 自己看得到兩個選項，別人在拉票前完全看不到
  const [b0, b1, b2] = r.borrowers;
  const mine = eng.viewFor(b0.id);
  assert.deepEqual(mine.myRole.colOpts, b0.colOpts);
  const other = JSON.stringify(eng.viewFor(r.bossIds[0]));
  for (const x of [...b0.colOpts, ...b0.purOpts]) assert.ok(!other.includes(x));
  assert.ok(!JSON.stringify(eng.viewFor(b1.id)).includes(b0.colOpts[1]));
  eng.skip(); // → WRITING
  eng.handle(b0.id, { type: 'submit', text: 'ok', col: 1, pur: 1 });
  eng.handle(b1.id, { type: 'submit', text: 'ok', col: 7, pur: 'x' }); // 非法索引 → 預設
  assert.equal(b0.collateral, b0.colOpts[1]);
  assert.equal(b0.purpose, b0.purOpts[1]);
  assert.equal(b1.collateral, b1.colOpts[0]);
  assert.equal(b1.purpose, b1.purOpts[0]);
  eng.skip(); // 其餘 AFK → PITCHING
  assert.equal(b2.collateral, b2.colOpts[0]);
  assert.equal(eng.phase, 'PITCHING');
  const pub = eng.viewFor(r.bossIds[0]).borrowers.find((b) => b.id === b0.id);
  assert.equal(pub.collateral, b0.colOpts[1]);
  assert.ok(!JSON.stringify(eng.viewFor(r.bossIds[0])).includes(b0.colOpts[0])); // 沒選的不公開
});

console.log(`\n${passed} tests passed`);
