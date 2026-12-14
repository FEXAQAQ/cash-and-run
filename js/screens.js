// 各階段畫面：mount 時建立 DOM，update 時只更新動態區塊
import { S, send, esc, $, $$, nameOf, toast, ticketNo } from './state.js';
import { money, REACTIONS, TEXT_MAX, MIN_PLAYERS, MAX_PLAYERS, getSchedule, TUNABLES } from './config.js';
import { validateBet, sumStakes } from './scoring.js';
import { createPad } from './canvas.js';
import { sfx } from './audio.js';

// ───────── 共用元件 ─────────
const hostBar = (label) =>
  S.view?.isHost ? `<div class="host-bar"><span>房主控制</span><button class="btn btn-sm btn-ink" data-act="skip">${label}</button></div>` : '';

// 回合列：回合數＋倒數＋本階段標題，捲動時黏在頂端
const roundBanner = (v, title = '') => `
  <div class="round-banner">
    <span class="rb-round"><b>回合</b>${v.round}<small>/${v.totalRounds}</small></span>
    <span class="rb-timer js-timer" role="timer"></span>
    ${title ? `<h2 class="rb-title">${title}</h2>` : ''}
    ${v.final ? '<span class="badge badge-red">🧧 年關軋票夜・收益 ×2</span>' : ''}
  </div>`;

const reactBar = () => `
  <div class="react-bar">${REACTIONS.map((r) => `<button class="react-btn" data-act="react" data-emoji="${esc(r)}">${esc(r)}</button>`).join('')}</div>`;

const eventBanner = (v, small = false) =>
  v.event ? `<div class="event-banner ${small ? 'small' : ''}"><b>📰 ${esc(v.event.title)}</b>${small ? '' : `<p>${esc(v.event.desc)}</p>`}</div>` : '';

function roleHTML(r) {
  if (r.kind === 'borrower') {
    return r.role === 'cheat'
      ? `<div class="role role-cheat"><div class="role-title">職業老賴 🏃</div><p>騙越多越爽！吸金 <b>50%</b> 捲款入袋，但被舉報達門檻就當場落網充公。</p></div>`
      : `<div class="role role-honest"><div class="role-title">誠實苦主 🙏</div><p>拚命拉票吸金，可分紅 <b>30%</b>。演太浮誇會被當成老賴舉報喔！</p></div>`;
  }
  if (r.kind === 'boss')
    return `<div class="role role-boss"><div class="role-title">錢莊老闆 💼</div><p>本回合公款 <b>${money(r.capital)}</b>（未借出繳回總部），報警舉報令 <b>${r.tokens} 張</b>（必須貼出）。</p><p>借給誠實苦主拿回 1.5 倍，借給老賴血本無歸。</p></div>`;
  return `<div class="role"><div class="role-title">觀戰中 👀</div><p>你這回合沒有分配到角色，下回合見！</p></div>`;
}

// 身分卡：預設顯示，點一下蓋起來（再點一下打開）；偏好在整場遊戲中保留
const secretHTML = (role, mini = false) => `
  <div class="secret ${mini ? 'mini' : ''} ${S.roleHidden ? '' : 'open'}" data-act="toggleSecret" role="button" tabindex="0"
    aria-pressed="${!S.roleHidden}" aria-label="${S.roleHidden ? '顯示我的身分' : '隱藏我的身分'}">
    <div class="secret-cover"><span class="secret-stamp">機密檔案</span><span>👆 點一下查看身分</span></div>
    <div class="secret-body">${roleHTML(role)}</div>
    <span class="secret-hide">🙈 點一下蓋起來</span>
  </div>`;

export function ticketHTML(b, { big = false, compact = false, showText = true } = {}) {
  const img = S.drawings[b.id];
  const drawing = S.view.settings.drawing
    ? `<div class="ticket-img">${img ? `<img src="${esc(img)}" alt="${esc(b.name)}的抵押品塗鴉">` : '<span class="no-img">（沒畫圖<br>憑想像力）</span>'}</div>`
    : '';
  return `
    <article class="ticket ${big ? 'ticket-big' : ''} ${compact ? 'ticket-compact' : ''}">
      <header class="ticket-head"><span class="ticket-no">當票 No.${ticketNo(b.id)}</span><span class="ticket-name">${esc(b.name)}</span></header>
      <div class="ticket-main">
        ${drawing}
        <div class="ticket-info">
          <dl class="ticket-fields"><dt>抵押品</dt><dd>${esc(b.collateral)}</dd><dt>借錢用途</dt><dd>${esc(b.purpose)}</dd></dl>
          ${showText ? `<div class="ticket-say"><div class="say-label">💬 真心話</div><blockquote class="ticket-quote">「${esc(b.text || '')}」${b.afk ? '<small>（系統代填）</small>' : ''}</blockquote></div>` : ''}
        </div>
      </div>
    </article>`;
}

const waitHTML = (title, sub) => `<div class="wait card"><div class="wait-spin">⏳</div><h3>${title}</h3>${sub ? `<p>${sub}</p>` : ''}</div>`;

// ───────── 首頁 ─────────
const HOW_TO = [
  ['🎭', '抽身分', '借款人秘密抽到<b>誠實苦主</b>或<b>職業老賴</b>，其他人當錢莊老闆。'],
  ['✏️', '畫當票', '抵押品、借錢用途各<b>二選一</b>，限時畫圖＋寫一句 40 字真心話。'],
  ['🎤', '拉票', '當票輪流放大展示，借款人用盡嘴砲說服老闆。'],
  ['💰', '放款', '老闆分配 <b>$100K</b> 公款，還得貼出報警舉報令 🚓。'],
  ['🏃', '開獎', '苦主拿回 1.5 倍；老賴捲走 50%，被舉報過半當場落網。'],
];
const home = {
  key: () => 'home',
  mount(root) {
    const params = new URLSearchParams(location.search);
    const room = (params.get('room') || '').replace(/\D/g, '').slice(0, 4);
    root.innerHTML = `
      <section class="home">
        <div class="flyer card">
          <div class="flyer-tag">急用現金・免保人・當日撥款</div>
          <h1 class="logo">捲款<span>黔逃</span></h1>
          <div class="logo-en">CASH &amp; RUN</div>
          <p class="flyer-copy">4～10 人派對唬爛遊戲<br>畫出靈魂抵押品，寫下一本正經的真心話——<br>誰是誠實苦主？誰是職業老賴？</p>
          <div class="flyer-stamp">保證<br>跑路</div>
        </div>

        <div class="counter card">
          <div class="counter-head"><span>🏦 錢莊櫃檯</span><span class="open-sign"><i></i>營業中</span></div>
          <div class="counter-body">
            <label class="field-label">你的暱稱
              <input id="nameInput" class="input" maxlength="12" placeholder="例如：信用破產阿明" autocomplete="nickname">
            </label>
            <div class="field-label" id="joinLabel">輸入房號加入朋友的錢莊</div>
            <div class="join-row" role="group" aria-labelledby="joinLabel">
              <input id="codeInput" class="input input-code" inputmode="numeric" pattern="[0-9]*" maxlength="4" placeholder="0000" value="${room}" aria-label="4 碼房號">
              <button class="btn btn-green btn-big" data-act="join">🚪 加入房間</button>
            </div>
            <div class="or"><span>或者自己開一間</span></div>
            <button class="btn btn-yellow btn-big" data-act="create">🏦 開新房間（當房主）</button>
            <p class="foot">純網頁 P2P 連線・免安裝・房主關閉分頁即解散</p>
          </div>
        </div>

        <details class="rules card">
          <summary>📜 遊戲規則速覽</summary>
          <ol>${HOW_TO.map(([, t, d]) => `<li><b>${t}</b>：${d}</li>`).join('')}
            <li>最後一回合「年關軋票夜」收益 ×2，金庫最多的人就是大金主！</li>
            <li>房主可在大廳調整畫圖、拉票、放款秒數與回合數。</li>
          </ol>
        </details>

        <section class="howto" aria-labelledby="howtoTitle">
          <h2 class="howto-title" id="howtoTitle">怎麼玩？<small>每回合 5 個步驟，約 3 分鐘</small></h2>
          <ol class="steps">${HOW_TO.map(([ic, t, d], i) => `
            <li class="step card"><span class="step-no">${i + 1}</span><span class="step-ic" aria-hidden="true">${ic}</span>
              <b class="step-t">${t}</b><p>${d}</p></li>`).join('')}
          </ol>
          <ul class="facts">
            <li>👥 4～10 人</li><li>⏱ 一局約 15 分鐘</li><li>🧧 最後一回合收益 ×2</li><li>⚙️ 房主可調秒數與回合數</li>
          </ul>
        </section>
      </section>`;
    const ni = $('#nameInput', root);
    ni.value = localStorage.getItem('cr_name') || '';
    if (room) (ni.value ? $('#codeInput', root) : ni).focus();
    return {};
  },
};

// ───────── 大廳 ─────────
const tuneText = (k, val, t) => (k === 'rounds' && val === 0 ? '自動' : `${val} ${t.unit}`);
function tuner(k, t, v) {
  const val = v.settings[k];
  const i = t.options.indexOf(val);
  const value = `<span class="tune-val">${tuneText(k, val, t)}</span>`;
  return `<div class="tune"><span class="tg-label">${t.label}</span>${v.isHost
    ? `<span class="tune-ctrl">
         <button class="tune-btn" data-act="tune" data-key="${k}" data-val="${t.options[i - 1] ?? ''}" ${i <= 0 ? 'disabled' : ''} aria-label="減少">◀</button>
         ${value}
         <button class="tune-btn" data-act="tune" data-key="${k}" data-val="${t.options[i + 1] ?? ''}" ${i >= t.options.length - 1 ? 'disabled' : ''} aria-label="增加">▶</button>
       </span>`
    : value}</div>`;
}
function schedText(n, sch, rounds) {
  if (n < MIN_PLAYERS) return `至少 ${MIN_PLAYERS} 人才能開局（目前 ${n} 人）`;
  const per = sch.borrowers.reduce((a, b) => a + b, 0) / n;
  const fair = Number.isInteger(per);
  return `${n} 人局：共 <b>${sch.rounds}</b> 回合${rounds ? '（自訂）' : '（依人數自動）'}，每回合 ${[...new Set(sch.borrowers)].join(' / ')} 位借款人<br>`
    + (fair ? `每人登台 ${per} 次` : `每人登台約 ${per.toFixed(1)} 次（自訂回合數，次數可能差 1）`)
    + (sch.rounds > 1 ? '・最後一回合收益 ×2' : '');
}

const lobby = {
  key: () => 'lobby',
  mount(root, v) {
    root.innerHTML = `
      <section class="lobby">
        <div class="lobby-side">
        <div class="room-box card">
          <div class="room-left">
            <div class="room-label">房號 ROOM</div>
            <div class="room-code">${esc(v.roomCode)}</div>
            <button class="btn btn-sm" data-act="copyLink">🔗 複製邀請連結</button>
          </div>
          <div class="qr" id="qr" title="掃描加入"></div>
        </div>
        <div class="settings card" id="ls"></div>
        </div>
        <div class="lobby-main">
        <div class="stage-label">錢莊成員（<span id="lpn"></span>/10）</div>
        <div class="lobby-players" id="lp"></div>
        <div class="lobby-actions" id="la"></div>
        </div>
      </section>`;
    makeQR($('#qr', root), inviteLink(v.roomCode));
    const up = (v) => {
      const mine = v.players.find((p) => p.id === S.pid);
      const slots = [];
      for (let i = 0; i < MAX_PLAYERS; i++) {
        const p = v.players[i];
        slots.push(p
          ? `<div class="pcard ${p.id === S.pid ? 'me' : ''}">
               <span class="light ${p.ready ? 'on' : ''}" title="${p.ready ? '已準備' : '未準備'}"></span>
               <span class="pname">${esc(p.name)}</span>
               ${p.isHost ? '<span class="tag tag-yellow">房主</span>' : p.bot ? '<span class="tag">BOT</span>' : ''}
               ${v.isHost && !p.isHost ? `<button class="kick" data-act="kick" data-pid="${esc(p.id)}" aria-label="踢除 ${esc(p.name)}">✕</button>` : ''}
             </div>`
          : `<div class="pcard empty">等待加入…</div>`);
      }
      $('#lp', root).innerHTML = slots.join('');
      $('#lpn', root).textContent = v.players.length;
      const n = v.players.length;
      const sch = getSchedule(Math.max(MIN_PLAYERS, n), v.settings.dual && n === 10, v.settings.rounds);
      const toggle = (key, label, on, note = '') => v.isHost
        ? `<button class="toggle ${on ? 'on' : ''}" data-act="setting" data-key="${key}" data-val="${on ? 0 : 1}"><span class="tg-label">${label}${note}</span><span class="tg-pill">${on ? '開' : '關'}</span></button>`
        : `<div class="toggle ro ${on ? 'on' : ''}"><span class="tg-label">${label}${note}</span><span class="tg-pill">${on ? '開' : '關'}</span></div>`;
      $('#ls', root).innerHTML = `
        ${toggle('drawing', '🎨 靈魂塗鴉', v.settings.drawing)}
        ${toggle('dual', '👥 10 人雙老賴模式', v.settings.dual, n === 10 ? '' : '<small>（滿 10 人才生效）</small>')}
        ${Object.entries(TUNABLES).map(([k, t]) => tuner(k, t, v)).join('')}
        <div class="sched">${schedText(n, sch, v.settings.rounds)}</div>`;
      const readyN = v.players.filter((p) => p.ready).length;
      $('#la', root).innerHTML = v.isHost
        ? `<button class="btn btn-red btn-big" data-act="start" ${v.canStart ? '' : 'disabled'}>🎲 開始遊戲</button>
           <p class="hint">${v.canStart ? '全員就緒，開工！' : `需 ≥${MIN_PLAYERS} 人且全員準備（${readyN}/${n} 已準備）`}</p>`
        : `<button class="btn btn-big ${mine?.ready ? 'btn-green' : 'btn-yellow'}" data-act="ready" data-val="${mine?.ready ? 0 : 1}">${mine?.ready ? '✅ 已準備（點擊取消）' : '✋ 準備就緒'}</button>
           <p class="hint">等待房主開始…（${readyN}/${n} 已準備）</p>`;
    };
    up(v);
    return { update: up };
  },
};

export function inviteLink(code) {
  return `${location.origin}${location.pathname}?room=${code}`;
}

function makeQR(el, text) {
  if (!window.qrcode) { el.remove(); return; }
  try {
    const qr = window.qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    el.innerHTML = qr.createSvgTag({ cellSize: 3, margin: 1, scalable: true });
  } catch { el.remove(); }
}

// ───────── 階段 1：派發身分 ─────────
const roundInit = {
  key: (v) => `init:${v.round}`,
  mount(root, v) {
    sfx.shuffle();
    root.innerHTML = `
      <section class="phase">
        ${roundBanner(v, '派發秘密身分')}
        <div class="split">
        ${secretHTML(v.myRole)}
        <div class="card stage">
          <div class="stage-label">本回合登台借款人</div>
          <div class="chips">${v.borrowers.map((b) => `<span class="chip ${b.id === S.pid ? 'chip-me' : ''}">${esc(b.name)}</span>`).join('')}</div>
          <div class="stage-sub">錢莊老闆：${v.bossIds.length} 位｜每位老闆舉報令 ${v.tokens} 張</div>
        </div>
        </div>
        <p class="hint">旁邊有人在偷瞄？點一下卡片就能蓋起來。</p>
        ${hostBar('開始填寫 ⏭')}
      </section>`;
    return {};
  },
};

// ───────── 階段 2：填寫當票／事件投票 ─────────
// 二選一：選擇只存在本機，連同當票一起送出
const pickGroup = (field, label, opts) => `
  <div class="pick-group" role="radiogroup" aria-label="${label}">
    <div class="pick-label">${label}<small>二選一</small></div>
    ${opts.map((o, i) => `<button type="button" class="pick-opt ${S.pick[field] === i ? 'on' : ''}" role="radio"
      aria-checked="${S.pick[field] === i}" data-act="pickOpt" data-field="${field}" data-idx="${i}">${esc(o)}</button>`).join('')}
  </div>`;

const writingBorrower = {
  key: (v) => `write:${v.round}:${v.myRole.submitted ? 1 : 0}`,
  mount(root, v) {
    const me = v.borrowers.find((b) => b.id === S.pid);
    if (v.myRole.submitted) {
      root.innerHTML = `<section class="phase">${roundBanner(v)}
        ${waitHTML('✅ 已蓋手印！', `等待其他借款人交卷…（<span id="wc">${v.submittedCount}</span>/${v.borrowers.length}）`)}
        ${secretHTML(v.myRole, true)}
        ${hostBar('提前結束填寫 ⏭')}</section>`;
      return { update: (v) => { const el = $('#wc', root); if (el) el.textContent = v.submittedCount; } };
    }
    root.innerHTML = `
      <section class="phase phase-write ${v.settings.drawing ? 'has-draw' : ''}">
        ${roundBanner(v, '填寫當票')}
        ${secretHTML(v.myRole, true)}
        <article class="ticket ticket-edit">
          <header class="ticket-head"><span class="ticket-no">當票 No.${ticketNo(S.pid)}</span><span class="ticket-name">${esc(me?.name)}</span></header>
          <div class="edit-grid ${v.settings.drawing ? '' : 'no-draw'}">
          ${v.settings.drawing ? '<div class="edit-draw"><div class="pad-label">✏️ 畫出你的抵押品</div><div id="pad"></div></div>' : ''}
          <div class="edit-text">
          ${pickGroup('col', '抵押品', v.myRole.colOpts)}
          ${pickGroup('pur', '借錢用途', v.myRole.purOpts)}
          <label class="pad-label" for="guarantee">💬 真心話（限 ${TEXT_MAX} 字）</label>
          <textarea id="guarantee" class="input" maxlength="${TEXT_MAX}" rows="2" placeholder="一本正經地說服老闆借你錢…"></textarea>
          <div class="count"><span id="cnt">0</span>/${TEXT_MAX}</div>
          <button class="btn btn-red btn-big submit-in" data-act="submitTicket">👍 蓋手印提交</button>
          </div>
          </div>
        </article>
        <button class="btn btn-red btn-big submit-out" data-act="submitTicket">👍 蓋手印提交</button>
        ${hostBar('提前結束填寫 ⏭')}
      </section>`;
    S.pad = v.settings.drawing ? createPad($('#pad', root)) : null;
    const ta = $('#guarantee', root);
    ta.value = S.draftText || '';
    $('#cnt', root).textContent = [...ta.value].length;
    ta.addEventListener('input', () => { S.draftText = ta.value; $('#cnt', root).textContent = [...ta.value].length; });
    return { destroy() { S.pad = null; } };
  },
};

const writingBoss = {
  key: (v) => `vote:${v.round}`,
  mount(root, v) {
    root.innerHTML = `
      <section class="phase">
        ${roundBanner(v, '本回錢莊突發事件')}
        <p class="hint">二選一投票！事件只影響「放款」與「結算」規則。借款人看不到選項。</p>
        <div class="event-options" id="eo"></div>
        <div class="card progress-card">借款人交卷進度 <b id="wc"></b>　｜　已投票老闆 <b id="vc"></b></div>
        <p class="hint">投完票可以打開 💬 聊天室嘴砲</p>
        ${hostBar('提前結束填寫 ⏭')}
      </section>`;
    const up = (v) => {
      $('#eo', root).innerHTML = (v.eventOptions || []).map((e, i) => `
        <button class="event-card ${v.myVote === i ? 'on' : ''}" data-act="vote" data-idx="${i}">
          <span class="ev-title">${esc(e.title)}</span>
          <span class="ev-desc">${esc(e.desc)}</span>
          ${v.myVote === i ? '<span class="ev-mark">✔ 我的票</span>' : ''}
        </button>`).join('');
      $('#wc', root).textContent = `${v.submittedCount}/${v.borrowers.length}`;
      $('#vc', root).textContent = `${v.votedCount}/${v.bossIds.length}`;
    };
    up(v);
    return { update: up };
  },
};

const writingSpectator = {
  key: (v) => `wspec:${v.round}`,
  mount(root, v) {
    root.innerHTML = `<section class="phase">${roundBanner(v)}${waitHTML('借款人正在填寫當票…', '你這回合觀戰，可以在聊天室嘴砲')}</section>`;
    return {};
  },
};

// ───────── 階段 3：輪流拉票 ─────────
const pitching = {
  key: (v) => `pitch:${v.round}:${v.pitchIdx}`,
  mount(root, v) {
    const b = v.borrowers[v.pitchIdx];
    const mine = b.id === S.pid;
    root.innerHTML = `
      <section class="phase">
        ${roundBanner(v, `🎤 拉票中 ${v.pitchIdx + 1} / ${v.borrowers.length}`)}
        <div class="pitch-card">${ticketHTML(b, { big: true })}</div>
        <p class="hint pitch-hint">${mine ? '🔥 輪到你了！開麥克風或在聊天室拼命拉票！' : `聽聽 <b>${esc(b.name)}</b> 怎麼唬爛…`}</p>
        ${eventBanner(v, true)}
        ${reactBar()}
        ${hostBar(v.pitchIdx + 1 < v.borrowers.length ? '下一張 ▶' : '開始放款 ▶')}
      </section>`;
    return {};
  },
};

// ───────── 階段 4：放款與舉報 ─────────
function betLimits(v) {
  return { rules: v.rules, borrowerIds: v.borrowers.map((b) => b.id), tokens: v.tokens };
}

const bettingBoss = {
  key: (v) => `bet:${v.round}:${v.myBet?.confirmed ? 1 : 0}`,
  mount(root, v) {
    if (v.myBet?.confirmed) {
      const b = v.myBet;
      const lines = v.borrowers.map((x) => {
        if (b.reports.includes(x.id)) return `<li><span>${esc(x.name)}</span><b class="red">🚓 舉報</b></li>`;
        if (b.stakes[x.id]) return `<li><span>${esc(x.name)}</span><b class="green">${money(b.stakes[x.id])}</b></li>`;
        return `<li><span>${esc(x.name)}</span><b class="muted">—</b></li>`;
      }).join('');
      root.innerHTML = `<section class="phase">${roundBanner(v)}
        ${waitHTML('💰 放款單已送出！', `等待其他老闆…（<span id="cc">${v.confirmedCount}</span>/${v.bossIds.length}）`)}
        <div class="card"><div class="stage-label">我的放款單</div><ul class="bet-summary">${lines}</ul>
        <div class="muted small">未借出 ${money(v.rules.capital - sumStakes(b.stakes))} 將繳回總部</div></div>
        ${hostBar('提前開獎 ⏭')}</section>`;
      return { update: (v) => { const el = $('#cc', root); if (el) el.textContent = v.confirmedCount; } };
    }
    S.bet = { stakes: { ...(v.myBet?.stakes || {}) }, reports: [...(v.myBet?.reports || [])] };
    const r = v.rules;
    root.innerHTML = `
      <section class="phase phase-bet">
        ${roundBanner(v, '放款與舉報')}
        <div class="bet-top">
          <p class="hint">💰 借給相信的人・🚓 舉報懷疑的老賴<small>（同一人不能又借又舉報）</small></p>
          ${v.event ? `<div class="event-banner inline"><b>📰 ${esc(v.event.title)}</b><span>${esc(v.event.desc)}</span></div>` : ''}
        </div>
        ${r.allInOne ? '<p class="hint red">⚠️ 孤注一擲：全部公款只能押一人，可用「ALL IN」按鈕。</p>' : ''}
        ${r.perTargetCap != null ? `<p class="hint red">⚠️ 限貸令：單人最多 ${money(r.perTargetCap)}</p>` : ''}
        <div class="bet-list">
          ${v.borrowers.map((b) => `
            <div class="bet-card" data-bid="${esc(b.id)}">
              ${ticketHTML(b, { compact: true })}
              <div class="bet-ctrl">
                <button class="btn btn-sm bet-dec" data-act="betDec" data-bid="${esc(b.id)}">-$10K</button>
                <span class="bet-amt">$0K</span>
                <button class="btn btn-sm btn-green bet-inc" data-act="betInc" data-bid="${esc(b.id)}">+$10K</button>
                ${r.allInOne ? `<button class="btn btn-sm btn-yellow" data-act="betAll" data-bid="${esc(b.id)}">ALL IN</button>` : ''}
                <button class="btn btn-sm bet-report" data-act="betReport" data-bid="${esc(b.id)}">🚓 舉報老賴</button>
              </div>
            </div>`).join('')}
        </div>
        <div class="bet-bar">
          <div class="bet-stats">
            <div class="bet-stat"><small>剩餘公款</small><b id="bLeft"></b></div>
            <div class="bet-stat"><small>報警舉報令</small><b id="bTok"></b></div>
          </div>
          <div class="bet-go">
            <div class="bet-hint" id="bHint"></div>
            <button class="btn btn-red bet-confirm" data-act="confirmBet">💰 確認放款・貼出舉報令</button>
          </div>
        </div>
        ${hostBar('提前開獎 ⏭')}
      </section>`;
    updateBetUI(v);
    return { destroy() { S.bet = null; } };
  },
};

function updateBetUI(v = S.view) {
  const b = S.bet;
  if (!b || !v?.rules) return;
  const left = v.rules.capital - sumStakes(b.stakes);
  $('#bLeft').textContent = money(left);
  $('#bTok').textContent = `${b.reports.length}/${v.tokens}`;
  $('#bTok').classList.toggle('red', b.reports.length < v.tokens);
  for (const card of $$('.bet-card')) {
    const id = card.dataset.bid;
    const amt = b.stakes[id] || 0;
    const rep = b.reports.includes(id);
    card.classList.toggle('reported', rep);
    card.classList.toggle('funded', amt > 0);
    $('.bet-amt', card).textContent = money(amt);
    $('.bet-dec', card).disabled = amt <= 0;
    $('.bet-inc', card).disabled = left < 10 || (v.rules.perTargetCap != null && amt + 10 > v.rules.perTargetCap);
    const rb = $('.bet-report', card);
    rb.textContent = rep ? '🚓 已舉報 ✕' : '🚓 舉報老賴';
    rb.classList.toggle('btn-red', rep);
  }
  const err = validateBet(b, betLimits(v), true);
  $('#bHint').textContent = err || `未借出的 ${money(left)} 將繳回總部`;
}

let draftTimer = 0;
function pushDraft() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => S.bet && send({ type: 'bet', stakes: S.bet.stakes, reports: S.bet.reports }), 300);
}

export const betActions = {
  betInc(el) {
    const v = S.view, b = S.bet, id = el.dataset.bid;
    if (!b) return;
    if (b.reports.includes(id)) b.reports = b.reports.filter((x) => x !== id); // 互斥：先取消舉報
    if (v.rules.capital - sumStakes(b.stakes) < 10) return toast('公款已經放完了');
    const cur = b.stakes[id] || 0;
    if (v.rules.perTargetCap != null && cur + 10 > v.rules.perTargetCap) return toast(`限貸令：單人最多 ${money(v.rules.perTargetCap)}`);
    b.stakes[id] = cur + 10;
    pushDraft(); updateBetUI();
  },
  betDec(el) {
    const b = S.bet, id = el.dataset.bid;
    if (!b || !b.stakes[id]) return;
    b.stakes[id] -= 10;
    if (!b.stakes[id]) delete b.stakes[id];
    pushDraft(); updateBetUI();
  },
  betAll(el) {
    const b = S.bet, id = el.dataset.bid;
    if (!b) return;
    b.reports = b.reports.filter((x) => x !== id);
    b.stakes = { [id]: S.view.rules.capital };
    pushDraft(); updateBetUI();
  },
  betReport(el) {
    const b = S.bet, id = el.dataset.bid;
    if (!b) return;
    if (b.reports.includes(id)) b.reports = b.reports.filter((x) => x !== id);
    else {
      delete b.stakes[id]; // 互斥：貼舉報令 → 放款歸零
      b.reports.push(id);
      if (b.reports.length > S.view.tokens) b.reports.shift();
    }
    pushDraft(); updateBetUI();
  },
  confirmBet() {
    const b = S.bet;
    if (!b) return;
    const err = validateBet(b, betLimits(S.view), true);
    if (err) return toast(err);
    clearTimeout(draftTimer);
    send({ type: 'bet', stakes: b.stakes, reports: b.reports, confirm: true });
    sfx.stamp();
  },
};

const bettingWait = {
  key: (v) => `betwait:${v.round}`,
  mount(root, v) {
    root.innerHTML = `
      <section class="phase">
        ${roundBanner(v, '⏳ 老闆放款中')}
        <div class="bet-top">
          <p class="hint">已確認 <b id="cc">${v.confirmedCount}</b>/${v.bossIds.length} 位老闆${v.myRole.kind === 'borrower' ? '<small>最後機會！在聊天室繼續拉票（或裝可憐）</small>' : ''}</p>
          ${v.event ? `<div class="event-banner inline"><b>📰 ${esc(v.event.title)}</b><span>${esc(v.event.desc)}</span></div>` : ''}
        </div>
        ${reactBar()}
        <div class="bet-list">${v.borrowers.map((b) => `<div class="bet-card view">${ticketHTML(b, { compact: true })}</div>`).join('')}</div>
        ${hostBar('提前開獎 ⏭')}
      </section>`;
    return { update: (v) => { $('#cc', root).textContent = v.confirmedCount; } };
  },
};

// ───────── 階段 5：開獎 ─────────
const reveal = {
  key: (v) => `reveal:${v.round}`,
  mount(root, v) {
    const res = v.results;
    const hide = v.rules?.hideTotals;
    const timers = [];
    root.innerHTML = `
      <section class="phase">
        ${roundBanner(v, '跳票開獎')}
        <div class="reveal-info">落網門檻：<b>≥ ${res.threshold} 票</b>　｜　📰 ${esc(v.event?.title || '')}</div>
        <div class="reveal-list">
          ${res.borrowers.map((x, i) => {
            const b = v.borrowers.find((y) => y.id === x.id) || {};
            const stamp = x.role === 'honest'
              ? '<div class="stamp stamp-green">準時入帳 💵</div>'
              : '<div class="stamp stamp-red">跳票跑路 🏃</div>';
            const outcome = x.role === 'honest'
              ? `誠實苦主・收入 ${money(x.earn, true)}${x.gold ? ' <span class="badge badge-yellow">🏅 金牌信用戶</span>' : ''}`
              : x.caught ? '<span class="red">🚓 職業老賴當場落網！捲款充公</span>'
              : `<span class="red">職業老賴捲款潛逃成功 ${money(x.earn, true)}</span>`;
            return `
              <div class="reveal-card ${x.role} ${x.caught ? 'caught' : ''}" id="rc${i}">
                <div class="rc-top"><b>${esc(x.name)}</b><span class="rc-col">${esc(b.collateral || '')}</span></div>
                <div class="rc-row"><span class="rc-raised ${hide ? 'pending' : ''}">吸金 <b>${money(x.raised)}</b></span><span class="rc-rep">🚓 × ${x.reports}</span></div>
                <div class="rc-out">${outcome}</div>
                ${stamp}
                ${x.caught ? '<div class="caught-tag">當場落網</div>' : ''}
              </div>`;
          }).join('')}
        </div>
        <div class="card my-delta" id="md">
          <div class="stage-label">我的本回合收支</div>
          ${res.myDelta.items.length ? `<ul class="delta-list">${res.myDelta.items.map((it) => `<li><span>${esc(it.label)}</span><b class="${it.amount > 0 ? 'green' : it.amount < 0 ? 'red' : 'muted'}">${money(it.amount, true)}</b></li>`).join('')}</ul>` : '<p class="muted">本回合沒有收支</p>'}
          <div class="delta-total">合計 <b class="${res.myDelta.total >= 0 ? 'green' : 'red'}">${money(res.myDelta.total, true)}</b></div>
          ${v.final ? '<div class="muted small">🧧 年關軋票夜：所有收益已 ×2</div>' : ''}
        </div>
        ${hostBar('看排行榜 ▶')}
      </section>`;
    const step = 2400;
    res.borrowers.forEach((x, i) => {
      timers.push(setTimeout(() => { $(`#rc${i}`, root)?.classList.add('show'); }, 300 + i * step));
      timers.push(setTimeout(() => {
        const el = $(`#rc${i}`, root);
        if (!el) return;
        el.classList.add('stamped');
        sfx.stamp();
        if (x.role === 'cheat' && x.caught) timers.push(setTimeout(() => sfx.siren(), 350));
        else if (x.role === 'honest') timers.push(setTimeout(() => sfx.ding(), 350));
      }, 300 + i * step + 1100));
    });
    timers.push(setTimeout(() => {
      $('#md', root)?.classList.add('show');
      if (res.myDelta.total > 0) sfx.ding();
    }, 300 + res.borrowers.length * step + 400));
    return { destroy() { timers.forEach(clearTimeout); } };
  },
};

// ───────── 排行榜 ─────────
const leaderboard = {
  key: (v) => `lb:${v.round}`,
  mount(root, v) {
    const ps = [...v.players].sort((a, b) => b.vault - a.vault);
    const last = v.round >= v.totalRounds;
    root.innerHTML = `
      <section class="phase">
        ${roundBanner(v, '金庫排行榜')}
        <ol class="rank-list">
          ${ps.map((p, i) => `
            <li class="${p.id === S.pid ? 'me' : ''} ${p.online ? '' : 'offline'}">
              <span class="rk">${i + 1}</span><span class="rn">${esc(p.name)}</span>
              <span class="rd ${p.lastDelta > 0 ? 'green' : p.lastDelta < 0 ? 'red' : 'muted'}">${money(p.lastDelta, true)}</span>
              <span class="rv ${p.vault < 0 ? 'red' : ''}">${money(p.vault)}</span>
            </li>`).join('')}
        </ol>
        <p class="hint">${last ? '下一步：總結算頒獎！' : `下一回合：ROUND ${v.round + 1}${v.round + 1 === v.totalRounds ? '（🧧 年關軋票夜 ×2）' : ''}`}</p>
        ${hostBar(last ? '總結算 🏁' : '下一回合 ▶')}
      </section>`;
    return {};
  },
};

// ───────── 階段 6：總結算 ─────────
const gameOver = {
  key: () => 'over',
  mount(root, v) {
    sfx.ding();
    const g = v.gameOver;
    // 搞笑稱號直接掛在名字後面（滑鼠移上去看說明）
    const titles = {};
    for (const a of g.awards) for (const n of a.winners) (titles[n] ||= []).push(a);
    const chips = (name) => (titles[name] || [])
      .map((a) => `<span class="aw-chip" title="${esc(a.desc)}">${a.icon} ${esc(a.title)}</span>`).join('');
    const at = (rk) => g.ranking.filter((x) => x.rank === rk);
    const champs = at(1);
    const MEDAL = { 1: '🥇', 2: '🥈', 3: '🥉' };
    const runner = (rk) => {
      const group = at(rk);
      return group.length ? `<div class="runner">
        <span class="runner-medal">${MEDAL[rk]}</span>
        <span class="runner-name">${group.map((x) => esc(x.name)).join('、')}</span>
        <span class="runner-vault">${money(group[0].vault)}</span></div>` : '';
    };
    root.innerHTML = `
      <section class="phase phase-over">
        <div class="over-grid">
          <div class="over-left">
            <div class="champ">
              <div class="champ-kicker">🏁 總結算・本局大金主</div>
              <div class="champ-crown">👑</div>
              <div class="champ-name">${champs.map((x) => esc(x.name)).join('、')}</div>
              <div class="champ-vault">${money(champs[0]?.vault ?? 0)}</div>
              ${champs.length > 1 ? '<div class="champ-tie">平手共享金庫寶座</div>' : ''}
            </div>
            <div class="runners">${runner(2)}${runner(3)}</div>
            ${v.isHost
              ? '<button class="btn btn-yellow btn-big over-again" data-act="again">🔁 再來一局<small>保留房間與玩家</small></button>'
              : '<p class="hint">等待房主決定是否再來一局…</p>'}
          </div>
          <div class="ledger">
            <div class="ledger-title">📒 錢莊總帳<small>${g.ranking.length} 位老闆・最終金庫</small></div>
            <ol class="ledger-list">
              ${g.ranking.map((x) => `<li class="${x.id === S.pid ? 'me' : ''} ${x.rank <= 3 ? 'top' : ''}">
                <span class="lg-rk">${MEDAL[x.rank] || x.rank}</span>
                <span class="lg-name"><b>${esc(x.name)}</b>${x.id === S.pid ? '<i class="lg-me">你</i>' : ''}${chips(x.name)}</span>
                <span class="lg-hits" title="舉報命中次數">🚓 ${x.hits}</span>
                <span class="lg-vault ${x.vault < 0 ? 'neg' : ''}">${money(x.vault)}</span>
              </li>`).join('')}
            </ol>
          </div>
        </div>
      </section>`;
    return {};
  },
};

// ───────── 路由 ─────────
export function pickScreen(v) {
  if (!v) return home;
  switch (v.phase) {
    case 'LOBBY': return lobby;
    case 'ROUND_INIT': return roundInit;
    case 'WRITING':
      return v.myRole.kind === 'borrower' ? writingBorrower : v.myRole.kind === 'boss' ? writingBoss : writingSpectator;
    case 'PITCHING': return pitching;
    case 'BETTING': return v.myRole.kind === 'boss' ? bettingBoss : bettingWait;
    case 'REVEAL': return reveal;
    case 'LEADERBOARD': return leaderboard;
    case 'GAME_OVER': return gameOver;
  }
  return home;
}

export { nameOf };
