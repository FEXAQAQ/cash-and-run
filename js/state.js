// 玩家端共用狀態與小工具
export const S = {
  pid: null,
  view: null,
  chat: [],
  drawings: {},
  deadline: 0,
  sendFn: null,
  chatOpen: false,
  unread: 0,
  bet: null,
  pick: { col: 0, pur: 0 },
  roleHidden: false,
  isHostDevice: false,
};

export function send(msg) {
  if (S.sendFn) S.sendFn(msg);
}

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const $ = (sel, el = document) => el.querySelector(sel);
export const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

export const nameOf = (id) => S.view?.players.find((p) => p.id === id)?.name ?? '???';

export function toast(text, ms = 2200) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), ms);
}

export function ticketNo(id) {
  let h = 7;
  for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) % 9973;
  return String(h).padStart(4, '0');
}
