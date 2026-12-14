// GDD §4 經濟系統與計分（純函式，金額單位：千美金 K）
import { arrestThreshold, money } from './config.js';

export function rulesFor(effectKey) {
  const r = {
    capital: 100, // 每回合公款 $100K
    perTargetCap: null,
    allInOne: false,
    honestMult: 1.5,
    cheatCut: 0.5,
    honestCut: 0.3,
    catchReward: 40,
    falsePenalty: 15,
    scamRefund: 0,
    goldBonus: 20,
    arrestPct: 0.5,
    taxTop: 0,
    hideTotals: false,
  };
  switch (effectKey) {
    case 'DOUBLE_REPORT_STAKES': r.catchReward = 80; r.falsePenalty = 30; break;
    case 'MAX_BET_50K_PER_TARGET': r.perTargetCap = 50; break;
    case 'HIGH_RISK_HIGH_REWARD': r.honestMult = 2; r.cheatCut = 0.7; break;
    case 'FORCE_ALL_IN_ONE': r.allInOne = true; break;
    case 'ZERO_FALSE_REPORT_PENALTY': r.falsePenalty = 0; r.catchReward = 20; break;
    case 'ROUND_CAPITAL_150K': r.capital = 150; break;
    case 'ROUND_CAPITAL_60K': r.capital = 60; break;
    case 'SCAM_REFUND_50_PERCENT': r.scamRefund = 0.5; break;
    case 'TOP_HONEST_BONUS_60K': r.goldBonus = 60; break;
    case 'ARREST_THRESHOLD_60_PERCENT': r.arrestPct = 0.6; break;
    case 'ARREST_THRESHOLD_35_PERCENT': r.arrestPct = 0.35; break;
    case 'HONEST_CUT_50_PERCENT': r.honestCut = 0.5; break;
    case 'TOP_EARNER_TAX_20_PERCENT': r.taxTop = 0.2; break;
    case 'HIDE_RAISED_TOTAL_BEFORE_REVEAL': r.hideTotals = true; break;
  }
  return r;
}

export const sumStakes = (stakes) => Object.values(stakes).reduce((a, b) => a + (b || 0), 0);

// 回傳錯誤訊息字串或 null。complete=true 表示「確認送出」需滿足的完整條件。
export function validateBet(bet, { rules, borrowerIds, tokens }, complete) {
  for (const [id, v] of Object.entries(bet.stakes)) {
    if (!borrowerIds.includes(id)) return '無效的借款人';
    if (!Number.isInteger(v) || v < 0 || v % 10) return '放款金額需為 $10K 的倍數';
    if (rules.perTargetCap != null && v > rules.perTargetCap)
      return `限貸令：單一借款人最多放款 ${money(rules.perTargetCap)}`;
    if (v > 0 && bet.reports.includes(id)) return '不能對同一人既借錢又舉報';
  }
  if (sumStakes(bet.stakes) > rules.capital) return '超過本回合可放貸公款';
  if (new Set(bet.reports).size !== bet.reports.length) return '舉報令不可重疊貼在同一人';
  if (bet.reports.some((id) => !borrowerIds.includes(id))) return '無效的舉報對象';
  if (bet.reports.length > tokens) return '舉報令張數不足';
  if (complete) {
    const need = Math.min(tokens, borrowerIds.length);
    if (bet.reports.length < need) return `必須貼出 ${need} 張報警舉報令 🚓 才能送出`;
    if (rules.allInOne) {
      const nz = Object.values(bet.stakes).filter((v) => v > 0);
      if (nz.length !== 1 || nz[0] !== rules.capital)
        return `孤注一擲：${money(rules.capital)} 公款必須全部押在同一位借款人身上`;
    }
  }
  return null;
}

const pctText = (x) => Math.round(x * 100) + '%';

export function newStats() {
  return { reportsMade: 0, reportHits: 0, raisedTotal: 0, lostToCheats: 0, bestHonestRaise: 0, scamTotal: 0 };
}

/**
 * borrowers: [{id, role:'honest'|'cheat', name}]
 * bets: {bossId: {stakes:{borrowerId:amount}, reports:[borrowerId]}}
 */
export function scoreRound({ borrowers, bets, bossIds, onlineBossCount, rules, finalRound }) {
  const threshold = arrestThreshold(onlineBossCount, rules.arrestPct);
  const deltas = {};
  const stats = {};
  const st = (id) => stats[id] || (stats[id] = newStats());
  const add = (id, label, amt, keepZero = false) => {
    const v = Math.round(finalRound && amt > 0 ? amt * 2 : amt);
    if (!v && !keepZero) return 0;
    const d = deltas[id] || (deltas[id] = { total: 0, items: [] });
    d.items.push({ label, amount: v });
    d.total += v;
    return v;
  };
  const names = Object.fromEntries(borrowers.map((b) => [b.id, b.name || '']));

  const info = borrowers.map((b) => {
    let raised = 0;
    let reports = 0;
    for (const boss of bossIds) {
      const bet = bets[boss];
      if (!bet) continue;
      raised += bet.stakes[b.id] || 0;
      if (bet.reports.includes(b.id)) reports++;
    }
    return {
      id: b.id, role: b.role, raised, reports,
      caught: b.role === 'cheat' && reports >= threshold,
      earn: 0, gold: false, taxed: false,
    };
  });
  const maxHonest = Math.max(0, ...info.filter((x) => x.role === 'honest').map((x) => x.raised));
  for (const x of info) if (x.role === 'honest' && maxHonest > 0 && x.raised === maxHonest) x.gold = true;
  if (rules.taxTop) {
    const maxAll = Math.max(0, ...info.map((x) => x.raised));
    for (const x of info) if (maxAll > 0 && x.raised === maxAll) x.taxed = true;
  }
  const byId = Object.fromEntries(info.map((x) => [x.id, x]));

  // 借款人收益
  for (const x of info) {
    const s = st(x.id);
    s.raisedTotal += x.raised;
    const taxF = x.taxed ? 1 - rules.taxTop : 1;
    const taxNote = x.taxed ? '（富人稅 -20%）' : '';
    if (x.role === 'honest') {
      s.bestHonestRaise = Math.max(s.bestHonestRaise, x.raised);
      x.earn += add(x.id, `融資分紅 ${pctText(rules.honestCut)}${taxNote}`, x.raised * rules.honestCut * taxF);
      if (x.reports > 0 && x.raised >= 10)
        x.earn += add(x.id, `清白賠償金（被誣告 ${x.reports} 票）`, Math.min(x.reports * 15, 30));
    } else if (x.caught) {
      add(x.id, '🚓 當場落網，捲款全數充公', 0, true);
    } else {
      x.earn += add(x.id, `捲款潛逃成功 ${pctText(rules.cheatCut)}${taxNote}`, x.raised * rules.cheatCut * taxF);
      s.scamTotal += x.earn;
    }
  }

  // 老闆收益
  for (const boss of bossIds) {
    const bet = bets[boss];
    if (!bet) continue;
    const s = st(boss);
    let gotGold = false;
    for (const [bid, amt] of Object.entries(bet.stakes)) {
      const x = byId[bid];
      if (!x || amt <= 0) continue;
      if (x.role === 'honest') {
        add(boss, `放款給 ${names[bid]} 連本帶利 ×${rules.honestMult}`, amt * rules.honestMult);
        if (x.gold) gotGold = true;
      } else if (!x.caught && rules.scamRefund) {
        add(boss, `借給老賴 ${names[bid]}，呆帳保險理賠 50%`, amt * rules.scamRefund);
        s.lostToCheats += amt * (1 - rules.scamRefund);
      } else {
        s.lostToCheats += amt;
        add(boss, `借給老賴 ${names[bid]} 血本無歸（${money(amt)} 公款）`, 0, true);
      }
    }
    if (gotGold) add(boss, '🏅 金牌信用戶紅利', rules.goldBonus);
    for (const bid of bet.reports) {
      const x = byId[bid];
      if (!x) continue;
      s.reportsMade++;
      if (x.role === 'cheat') {
        s.reportHits++;
        add(boss, `🚓 舉報命中老賴 ${names[bid]}`, rules.catchReward);
      } else {
        add(boss, `誣告好人 ${names[bid]} 名譽賠償`, -rules.falsePenalty, true);
      }
    }
  }

  return { threshold, borrowers: info, gold: info.filter((x) => x.gold).map((x) => x.id), deltas, stats };
}

export function mergeStats(target, inc) {
  for (const [k, v] of Object.entries(inc)) {
    if (k === 'bestHonestRaise') target[k] = Math.max(target[k] || 0, v);
    else target[k] = (target[k] || 0) + v;
  }
}

// 最終排名：金庫 → 舉報命中數 → 擔任借款人總吸金 → 並列
export function rankPlayers(players) {
  const arr = players.map((p) => ({
    id: p.id, name: p.name, vault: p.vault,
    hits: p.stats.reportHits, raised: p.stats.raisedTotal,
  }));
  arr.sort((a, b) => b.vault - a.vault || b.hits - a.hits || b.raised - a.raised);
  let rank = 0;
  arr.forEach((x, i) => {
    const p = arr[i - 1];
    if (!p || p.vault !== x.vault || p.hits !== x.hits || p.raised !== x.raised) rank = i + 1;
    x.rank = rank;
  });
  return arr;
}

// GDD §4.3 搞笑稱號
export function computeAwards(players) {
  const awards = [];
  const best = (title, icon, metric, desc, lowest = false) => {
    const scored = players.map((p) => ({ p, m: metric(p) })).filter((x) => x.m != null);
    if (!scored.length) return;
    const target = lowest ? Math.min(...scored.map((x) => x.m)) : Math.max(...scored.map((x) => x.m));
    const winners = scored.filter((x) => x.m === target).map((x) => x.p);
    awards.push({ title, icon, winners: winners.map((p) => p.name), desc: desc(winners[0]) });
  };
  best('盤子大金主', '🍽️', (p) => (p.stats.lostToCheats > 0 ? p.stats.lostToCheats : null),
    (p) => `被老賴騙走 ${money(p.stats.lostToCheats)}`);
  best('165 反詐大使', '🚔',
    (p) => (p.stats.reportHits > 0 ? Math.round((p.stats.reportHits / p.stats.reportsMade) * 1000) * 100 + p.stats.reportHits : null),
    (p) => `舉報命中率 ${Math.round((p.stats.reportHits / p.stats.reportsMade) * 100)}%（${p.stats.reportHits}/${p.stats.reportsMade}）`);
  best('地表最強嘴砲', '🎤', (p) => (p.stats.bestHonestRaise > 0 ? p.stats.bestHonestRaise : null),
    (p) => `誠實苦主單回合吸金 ${money(p.stats.bestHonestRaise)}`);
  best('詐騙界祖師爺', '🦹', (p) => (p.stats.scamTotal > 0 ? p.stats.scamTotal : null),
    (p) => `捲款潛逃共 ${money(p.stats.scamTotal)}`);
  best('萬年負債王', '💸', (p) => p.vault, (p) => `最終金庫 ${money(p.vault)}`, true);
  return awards;
}
