// 主程式：連線（PeerJS 星狀拓撲）、畫面路由、聊天室、倒數、動作分派
import { S, send, esc, $, toast } from './state.js';
import { pickScreen, betActions, inviteLink } from './screens.js';
import { HostEngine } from './host.js';
import { PEER_PREFIX, TEXT_MAX } from './config.js';
import { sfx, toggleMute, isMuted, unlockAudio } from './audio.js';

const params = new URLSearchParams(location.search);
const SOLO = params.has('solo'); // 開發用：不連 PeerJS，只跟機器人玩
const BOTS = Math.min(9, Math.max(0, parseInt(params.get('bots') || '0', 10) || 0));
const PEER_OPTS = { debug: 1 };

let peer = null;
let conn = null;
let engine = null;
let current = { key: null, screen: null };
let lastPhase = null;
let intentionalClose = false;
let joinInfo = null;
let reconnectTries = 0;

// 每個分頁一把鑰匙：重整或斷線後可用同一把鑰匙回到原本的位置
const clientKey = sessionStorage.getItem('cr_key') || (() => {
  const k = Math.random().toString(36).slice(2) + Date.now().toString(36);
  sessionStorage.setItem('cr_key', k);
  return k;
})();

// ───────── 收到房主訊息 ─────────
function receive(msg) {
  switch (msg.type) {
    case 'welcome':
      S.pid = msg.pid;
      reconnectTries = 0;
      hideOverlay();
      break;
    case 'state':
      S.view = msg.view;
      S.deadline = msg.view.remainingMs ? Date.now() + msg.view.remainingMs : 0;
      render();
      break;
    case 'chatlog':
      S.chat = msg.msgs || [];
      renderChat();
      break;
    case 'chat':
      S.chat.push(msg.msg);
      if (S.chat.length > 50) S.chat.shift();
      onNewChat(msg.msg);
      break;
    case 'drawings':
      Object.assign(S.drawings, msg.map || {});
      if (S.view?.phase === 'PITCHING') { current.key = null; render(); }
      break;
    case 'react':
      fly(`${msg.name}：${msg.emoji}`);
      break;
    case 'reject':
      sessionStorage.removeItem('cr_session');
      leave();
      showOverlay('無法加入', msg.reason, [['回首頁', 'home']]);
      break;
    case 'kicked':
      sessionStorage.removeItem('cr_session');
      intentionalClose = true;
      leave();
      showOverlay('你被請出錢莊了', '房主把你踢出房間。', [['回首頁', 'home']]);
      break;
    case 'error':
      toast(msg.text);
      break;
  }
}

// ───────── 畫面 ─────────
function render() {
  const v = S.view;
  const mode = !v ? 'home' : v.phase === 'LOBBY' ? 'lobby' : 'game';
  if (!document.body.classList.contains(`mode-${mode}`)) {
    document.body.classList.remove('mode-home', 'mode-lobby', 'mode-game');
    document.body.classList.add(`mode-${mode}`, 'no-anim');
    requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove('no-anim')));
  }
  if (mode !== 'game') setChatOpen(false);
  if (v && v.phase !== lastPhase) {
    if (v.phase === 'ROUND_INIT') { S.draftText = ''; S.drawings = {}; S.pick = { col: 0, pur: 0 }; }
    lastPhase = v.phase;
  }
  renderTopbar();
  const scr = pickScreen(v);
  const key = scr.key(v);
  const root = $('#screen');
  if (key !== current.key) {
    current.screen?.destroy?.();
    root.innerHTML = '';
    root.scrollTop = 0;
    current = { key, screen: scr.mount(root, v) || {} };
  } else {
    current.screen?.update?.(v);
  }
  updateTimers();
}

function renderTopbar() {
  const v = S.view;
  $('#tbRoom').textContent = v ? `房號 ${v.roomCode}` : '';
  $('#tbRound').textContent = v?.round && v.phase !== 'LOBBY' && v.phase !== 'GAME_OVER' ? `第${v.round}/${v.totalRounds}回` : '';
  $('#muteBtn').textContent = isMuted() ? '🔇' : '🔊';
}

let lastTickSec = -1;
function updateTimers() {
  const left = S.deadline ? Math.max(0, S.deadline - Date.now()) : 0;
  const sec = Math.ceil(left / 1000);
  const text = S.deadline ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : '';
  // 全站只有一個倒數：頂欄計時器（任何捲動位置都看得到）
  const el = document.getElementById('tbTimer');
  el.textContent = text ? `⏱ ${text}` : '';
  el.classList.toggle('urgent', !!S.deadline && sec <= 5);
  if (S.deadline && sec <= 5 && sec > 0 && sec !== lastTickSec) sfx.tick();
  lastTickSec = sec;
}
setInterval(updateTimers, 200);

// ───────── 聊天室 ─────────
const chatLine = (m) => m.sys
  ? `<div class="msg sys">${esc(m.text)}</div>`
  : `<div class="msg ${m.pid === S.pid ? 'mine' : ''}"><b>${esc(m.name)}</b><span>${esc(m.text)}</span></div>`;

function renderChat() {
  const list = $('#chatList');
  list.innerHTML = S.chat.map(chatLine).join('');
  list.scrollTop = list.scrollHeight;
}

function onNewChat(m) {
  const list = $('#chatList');
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
  list.insertAdjacentHTML('beforeend', chatLine(m));
  while (list.children.length > 50) list.firstElementChild.remove();
  if (atBottom || m.pid === S.pid) list.scrollTop = list.scrollHeight;
  const drawerMode = document.body.classList.contains('mode-game') && !dockMQ.matches;
  if (drawerMode && !S.chatOpen && !m.sys && m.pid !== S.pid) {
    S.unread++;
    $('#chatFab').classList.add('unread');
    marquee(`${m.name}：${m.text}`);
  }
}

function marquee(text) {
  const el = $('#marquee');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(marquee.t);
  marquee.t = setTimeout(() => el.classList.remove('show'), 2500);
}

// 跨過 769px（電腦停靠 ↔ 手機抽屜）時，關閉滑動動畫並收起抽屜，避免抽屜從停靠位置「滑出來」
const dockMQ = matchMedia('(min-width: 769px)');
dockMQ.addEventListener('change', () => {
  document.body.classList.add('no-anim');
  setChatOpen(false);
  requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove('no-anim')));
});

function setChatOpen(open) {
  S.chatOpen = open;
  document.body.classList.toggle('chat-open', open);
  if (open) {
    S.unread = 0;
    $('#chatFab').classList.remove('unread');
    const list = $('#chatList');
    list.scrollTop = list.scrollHeight;
  }
}

$('#chatForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const inp = $('#chatInput');
  const t = inp.value.trim();
  if (!t || !S.view) return;
  send({ type: 'chat', text: t });
  inp.value = '';
});

function fly(text) {
  const el = document.createElement('div');
  el.className = 'fly';
  el.textContent = text;
  el.style.top = `${12 + Math.random() * 60}%`;
  $('#fly').appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

// ───────── 連線：房主 ─────────
function openPeer(id) {
  return new Promise((resolve, reject) => {
    if (!window.Peer) return reject(new Error('PeerJS 載入失敗，請檢查網路'));
    const p = id ? new window.Peer(id, PEER_OPTS) : new window.Peer(PEER_OPTS);
    const timer = setTimeout(() => { p.destroy(); reject(new Error('連線伺服器逾時')); }, 15000);
    p.once('open', () => { clearTimeout(timer); p.off('error'); resolve(p); });
    p.once('error', (e) => { clearTimeout(timer); p.destroy(); reject(e); });
  });
}

async function createRoom(name) {
  busy(true, '開設錢莊中…');
  try {
    const prompts = await fetch('prompts.json').then((r) => r.json());
    let code = '';
    if (SOLO) {
      code = String(Math.floor(Math.random() * 10000)).padStart(4, '0');
    } else {
      for (let i = 0; i < 6 && !peer; i++) {
        code = String(Math.floor(Math.random() * 10000)).padStart(4, '0');
        try {
          peer = await openPeer(PEER_PREFIX + code);
        } catch (e) {
          if (e.type !== 'unavailable-id') throw e;
        }
      }
      if (!peer) throw new Error('找不到可用房號，請再試一次');
    }
    engine = new HostEngine({ prompts, roomCode: code });
    S.isHostDevice = true;
    const local = { send: (m) => queueMicrotask(() => receive(m)) };
    S.sendFn = (m) => queueMicrotask(() => engine.handle(S.pid, m));
    engine.join(local, { name, key: clientKey, isHost: true });
    if (BOTS) engine.addBots(BOTS);
    if (peer) wirePeerHost();
    window.addEventListener('beforeunload', guardUnload);
    keepAwake();
    history.replaceState(null, '', `${location.pathname}?room=${code}${SOLO ? '&solo' : ''}${BOTS ? `&bots=${BOTS}` : ''}`);
  } catch (e) {
    console.error(e);
    leave();
    showOverlay('開房失敗', errText(e), [['回首頁', 'home']]);
  } finally {
    busy(false);
  }
}

function wirePeerHost() {
  peer.on('connection', (c) => {
    const handle = { send: (m) => { if (c.open) c.send(m); }, close: () => c.close() };
    let pid = null;
    c.on('data', (msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'join') {
        if (pid) return;
        pid = engine.join(handle, { name: msg.name, key: msg.key });
        if (!pid) setTimeout(() => c.close(), 800);
        return;
      }
      if (pid) engine.handle(pid, msg);
    });
    c.on('close', () => { if (pid) engine.disconnect(pid, handle); });
    c.on('error', (e) => console.warn('conn error', e));
  });
  peer.on('disconnected', () => {
    // 與信令伺服器斷線不影響既有 P2P 連線，但要重連才能讓新玩家進房
    setTimeout(() => { if (peer && !peer.destroyed) peer.reconnect(); }, 1500);
  });
  peer.on('error', (e) => console.warn('peer error', e));
}

function guardUnload(e) {
  e.preventDefault();
  e.returnValue = '關閉後整個房間會解散，確定要離開嗎？';
  return e.returnValue;
}

let wakeLock = null;
async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* 不支援或被拒 */ }
}
document.addEventListener('visibilitychange', () => {
  if (S.isHostDevice && document.visibilityState === 'visible') keepAwake();
});

// ───────── 連線：玩家 ─────────
async function joinRoom(name, code) {
  joinInfo = { name, code };
  busy(true, `連線到房間 ${code}…`);
  try {
    if (!peer || peer.destroyed) peer = await openPeer();
    await new Promise((resolve, reject) => {
      const c = peer.connect(PEER_PREFIX + code, { reliable: true });
      const timer = setTimeout(() => reject(new Error(`找不到房間 ${code}（逾時）`)), 12000);
      const onErr = (e) => {
        if (e.type === 'peer-unavailable') { clearTimeout(timer); reject(new Error(`找不到房間 ${code}，請確認房號`)); }
      };
      peer.on('error', onErr);
      c.on('open', () => {
        clearTimeout(timer);
        peer.off('error', onErr);
        conn = c;
        S.sendFn = (m) => { if (c.open) c.send(m); };
        c.send({ type: 'join', name, key: clientKey });
        sessionStorage.setItem('cr_session', JSON.stringify({ code, name }));
        resolve();
      });
      c.on('data', receive);
      c.on('close', () => { if (conn === c) onHostLost(); });
      c.on('error', (e) => console.warn('conn error', e));
    });
    history.replaceState(null, '', `${location.pathname}?room=${code}`);
  } catch (e) {
    console.error(e);
    const retry = reconnectTries > 0;
    leave();
    showOverlay('加入失敗', errText(e), retry ? [['重新連線', 'reconnect'], ['回首頁', 'home']] : [['回首頁', 'home']]);
  } finally {
    busy(false);
  }
}

function onHostLost() {
  conn = null;
  S.sendFn = null;
  if (intentionalClose || !joinInfo) return;
  if (reconnectTries < 4) {
    reconnectTries++;
    showOverlay('連線中斷', `嘗試重新連線中…（第 ${reconnectTries} 次）`, []);
    setTimeout(() => joinRoom(joinInfo.name, joinInfo.code), 2500);
  } else {
    showOverlay('與房主失去連線', '房主可能關閉了分頁或網路中斷。', [['重新連線', 'reconnect'], ['回首頁', 'home']]);
  }
}

function leave() {
  intentionalClose = true;
  try { conn?.close(); } catch { /* ignore */ }
  try { peer?.destroy(); } catch { /* ignore */ }
  engine?.destroy();
  window.removeEventListener('beforeunload', guardUnload);
  peer = conn = engine = null;
  S.view = null; S.pid = null; S.sendFn = null; S.chat = []; S.drawings = {}; S.deadline = 0; S.isHostDevice = false;
  renderChat();
  render();
  setTimeout(() => { intentionalClose = false; }, 0);
}

function errText(e) {
  const t = e?.type;
  if (t === 'network' || t === 'server-error' || t === 'socket-error') return '無法連上 PeerJS 信令伺服器，請檢查網路後再試。';
  if (t === 'browser-incompatible') return '你的瀏覽器不支援 WebRTC。';
  return e?.message || String(e);
}

// ───────── 遮罩／忙碌 ─────────
function showOverlay(title, text, buttons) {
  $('#overlay').innerHTML = `<div class="ov-box card"><h3>${esc(title)}</h3><p>${esc(text)}</p>
    <div class="ov-btns">${buttons.map(([l, a]) => `<button class="btn" data-act="${a}">${esc(l)}</button>`).join('')}</div></div>`;
  $('#overlay').classList.add('show');
}
function hideOverlay() { $('#overlay').classList.remove('show'); }
function busy(on, text = '') {
  if (on) showOverlay(text, '請稍候…', []);
  else if (!$('#overlay .ov-btns button')) hideOverlay();
}

// ───────── 動作 ─────────
function getName() {
  const n = $('#nameInput')?.value.trim();
  if (!n) { toast('先取個暱稱吧！'); $('#nameInput')?.focus(); return null; }
  localStorage.setItem('cr_name', n);
  return n;
}

const actions = {
  create() {
    const n = getName();
    if (n) createRoom(n);
  },
  join() {
    const n = getName();
    if (!n) return;
    const code = ($('#codeInput')?.value || '').replace(/\D/g, '');
    if (code.length !== 4) return toast('請輸入 4 碼房號');
    intentionalClose = false;
    reconnectTries = 0;
    joinRoom(n, code);
  },
  home() {
    hideOverlay();
    joinInfo = null;
    sessionStorage.removeItem('cr_session');
    if (S.view) leave();
    history.replaceState(null, '', location.pathname);
    current.key = null;
    render();
  },
  reconnect() {
    hideOverlay();
    reconnectTries = 0;
    intentionalClose = false;
    if (joinInfo) joinRoom(joinInfo.name, joinInfo.code);
  },
  async copyLink() {
    const link = inviteLink(S.view.roomCode);
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: '捲款黔逃', text: `來錢莊借錢！房號 ${S.view.roomCode}`, url: link });
      else { await navigator.clipboard.writeText(link); toast('邀請連結已複製'); }
    } catch { prompt('複製這個連結給朋友：', link); }
  },
  ready(el) { send({ type: 'ready', v: el.dataset.val === '1' }); },
  setting(el) { send({ type: 'settings', [el.dataset.key]: el.dataset.val === '1' }); },
  tune(el) { if (el.dataset.val !== '') send({ type: 'settings', [el.dataset.key]: Number(el.dataset.val) }); },
  kick(el) { send({ type: 'kick', pid: el.dataset.pid }); },
  start() { send({ type: 'start' }); },
  skip() { send({ type: 'skip' }); },
  again() { send({ type: 'again' }); },
  vote(el) { send({ type: 'vote', idx: +el.dataset.idx }); },
  react(el) { send({ type: 'react', emoji: el.dataset.emoji }); },
  toggleSecret() {
    S.roleHidden = !S.roleHidden;
    for (const c of document.querySelectorAll('.secret')) {
      c.classList.toggle('open', !S.roleHidden);
      c.setAttribute('aria-pressed', !S.roleHidden);
      c.setAttribute('aria-label', S.roleHidden ? '顯示我的身分' : '隱藏我的身分');
    }
  },
  pickOpt(el) {
    const { field, idx } = el.dataset;
    S.pick[field] = +idx;
    for (const b of el.parentElement.querySelectorAll('.pick-opt')) {
      const on = b === el;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on);
    }
  },
  submitTicket() {
    const text = [...($('#guarantee')?.value || '').trim()].slice(0, TEXT_MAX).join('');
    if (!text) return toast('寫一句還款保證吧！');
    if (S.pad && S.pad.isEmpty() && !confirm('還沒畫抵押品，確定要直接交卷？')) return;
    const drawing = S.pad?.export() || null;
    send({ type: 'submit', text, drawing, col: S.pick.col, pur: S.pick.pur });
    S.draftText = '';
    sfx.stamp();
  },
  mute() { toggleMute(); renderTopbar(); },
  chatToggle() { setChatOpen(!S.chatOpen); },
  chatClose() { setChatOpen(false); },
  ...betActions,
};

document.addEventListener('click', (e) => {
  unlockAudio();
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const fn = actions[el.dataset.act];
  if (fn) { e.preventDefault(); fn(el, e); }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.id === 'codeInput') actions.join();
  if (e.key === 'Enter' && e.target.id === 'nameInput') ($('#codeInput').value.length === 4 ? actions.join : actions.create)();
});

// 身分卡鍵盤操作（Enter／空白鍵切換顯示）
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[data-act="toggleSecret"]')) {
    e.preventDefault();
    actions.toggleSecret();
  }
});

render();
renderChat();

// 玩家重新整理頁面：自動用同一把鑰匙回到原本的房間與座位
try {
  const saved = JSON.parse(sessionStorage.getItem('cr_session') || 'null');
  if (saved && saved.code === params.get('room')) {
    const go = () => joinRoom(saved.name, saved.code);
    if (window.Peer) go(); else window.addEventListener('load', go, { once: true });
  }
} catch { /* ignore */ }
