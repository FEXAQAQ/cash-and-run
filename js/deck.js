// GDD §8.1 牌堆管理：Fisher-Yates 洗牌、pop 抽牌、耗盡自動重洗（排除本次剛抽出的牌）

export function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

export class Deck {
  constructor(source) {
    this.source = source.slice();
    this.cards = shuffle(this.source.slice());
  }
  get remaining() {
    return this.cards.length;
  }
  draw(n) {
    const out = [];
    while (out.length < n) {
      if (this.cards.length === 0) {
        const fresh = shuffle(this.source.filter((x) => !out.includes(x)));
        if (!fresh.length) break; // 題庫比需求還少，無法不重複
        this.cards = fresh;
      }
      out.push(this.cards.pop());
    }
    return out;
  }
}
