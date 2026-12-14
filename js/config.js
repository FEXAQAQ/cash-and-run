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

// rounds：0 = 依人數自動（GDD 標準，人人登台次數相同）；>0 = 房主自訂回合數（循環沿用該人數的每回合借款人數）
export function getSchedule(n, dual = false, rounds = 0) {
  const base = n >= 10 && dual
    ? { borrowers: [5, 5], cheats: 2, tokens: 2 }
    : { borrowers: TABLE[Math.min(MAX_PLAYERS, Math.max(MIN_PLAYERS, n))], cheats: 1, tokens: 1 };
  const len = rounds > 0 ? rounds : base.borrowers.length;
  const borrowers = Array.from({ length: len }, (_, i) => base.borrowers[i % base.borrowers.length]);
  return { rounds: len, borrowers, cheats: base.cheats, tokens: base.tokens };
}

// 房主可調參數（大廳設定）：允許值白名單與預設值；rounds 的 0 代表「依人數自動」
export const TUNABLES = {
  writeSec: { label: '✏️ 畫圖填寫時間', options: [30, 45, 60, 90, 120], def: 60, unit: '秒' },
  pitchSec: { label: '🎤 每張拉票時間', options: [10, 15, 20, 30, 45], def: 15, unit: '秒' },
  betSec: { label: '💰 放款時間', options: [20, 35, 50, 60, 90], def: 35, unit: '秒' },
  rounds: { label: '🔁 回合數', options: [0, 1, 2, 3, 4, 5, 6, 8], def: 0, unit: '回合' },
};
export const defaultSettings = () => ({
  drawing: true, dual: false,
  ...Object.fromEntries(Object.entries(TUNABLES).map(([k, t]) => [k, t.def])),
});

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
