// 《捲款黔逃》共用設定（房主與玩家端皆使用，無 DOM 依賴）

export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 10;
export const TEXT_MAX = 40;
export const CHAT_KEEP = 50;
export const CHAT_MAX = 100;
export const NAME_MAX = 12;
export const PEER_PREFIX = 'cashrun-';

export const PHASE_MS = {
  ROUND_INIT: 15000,
  WRITING: 60000,
  PITCH_EACH: 15000,
  BETTING: 35000,
  REVEAL: 25000,
  LEADERBOARD: 12000,
};

export const REACTIONS = ['💸 太盤了吧', '🚓 絕對老賴', '🙏 好可憐借他', '🤡 畫什麼鬼'];

// GDD §2：各人數每回合借款人數
const TABLE = {
  4: [2, 2, 2, 2],
  5: [2, 2, 2, 2, 2],
  6: [3, 3, 3, 3],
  7: [3, 2, 2],
  8: [4, 4],
  9: [3, 3, 3],
  10: [4, 3, 3],
};

export function getSchedule(n, dual = false) {
  if (n >= 10 && dual) return { rounds: 2, borrowers: [5, 5], cheats: 2, tokens: 2 };
  const b = TABLE[Math.min(MAX_PLAYERS, Math.max(MIN_PLAYERS, n))];
  return { rounds: b.length, borrowers: b.slice(), cheats: 1, tokens: 1 };
}

// 落網門檻：依「當前在線老闆數」動態計算。標準 50%（2 人以下需全中）。
export function arrestThreshold(bosses, pct = 0.5) {
  if (bosses <= 0) return 1;
  if (pct === 0.5) return bosses <= 2 ? bosses : Math.ceil(bosses / 2);
  return Math.min(bosses, Math.max(1, Math.ceil(bosses * pct - 1e-9)));
}

// 內部金額單位：千美金（K）。1 籌碼單位 = 10K。
export function money(k, sign = false) {
  const v = Math.round(k);
  const s = Math.abs(v).toLocaleString('en-US');
  return (v < 0 ? '-' : sign && v > 0 ? '+' : '') + '$' + s + 'K';
}
