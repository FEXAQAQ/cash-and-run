// 手繪畫板：300×300、11 色＋自選色、3 種粗細、上一步／清空、touch-action:none
// （GDD §6.3 原為 3 色；依玩家回饋擴充調色盤）
const COLORS = [
  ['#18181B', '墨黑'], ['#D62828', '硃砂紅'], ['#1E8E5A', '美鈔綠'], ['#F4C430', '金條黃'],
  ['#2563EB', '警察藍'], ['#F97316', '橘貓橘'], ['#8B5CF6', '葡萄紫'], ['#EC4899', '桃紅'],
  ['#8B5A2B', '咖啡棕'], ['#9CA3AF', '水泥灰'], ['#FFFDF7', '白（可當橡皮擦）'],
];
const SIZES = [[4, '細'], [9, '中'], [16, '粗']];
const SIZE = 300;
const HEX_RE = /^#[0-9a-f]{6}$/i;
let lastCustom = '#00B3B3'; // 同一分頁內記住上次自選的顏色
let customUsed = false;

export function createPad(host) {
  host.innerHTML = `
    <div class="pad">
      <canvas class="pad-canvas" width="${SIZE}" height="${SIZE}" aria-label="手繪抵押品"></canvas>
      <div class="pad-tools pad-tools-colors">
        <div class="pad-palette" role="radiogroup" aria-label="畫筆顏色">
          ${COLORS.map(([c, n], i) => `<button type="button" class="pad-color${i ? '' : ' on'}" data-c="${c}" style="--c:${c}" title="${n}" aria-label="${n}"></button>`).join('')}
          <label class="pad-color pad-custom${customUsed ? ' picked' : ''}" title="自選顏色" style="--c:${lastCustom}">
            <input type="color" value="${lastCustom}" aria-label="自選顏色"><span aria-hidden="true">🎨</span>
          </label>
        </div>
      </div>
      <div class="pad-tools">
        ${SIZES.map(([w, n], i) => `<button type="button" class="pad-size${i ? '' : ' on'}" data-w="${w}">${n}</button>`).join('')}
        <span class="pad-sep"></span>
        <button type="button" class="pad-btn" data-op="undo" aria-label="上一步">↶</button>
        <button type="button" class="pad-btn" data-op="clear" aria-label="清空">🗑</button>
      </div>
    </div>`;
  const cv = host.querySelector('canvas');
  const ctx = cv.getContext('2d');
  let color = COLORS[0][0];
  let width = SIZES[0][0];
  const strokes = [];
  let cur = null;

  const style = (s) => { ctx.strokeStyle = s.c; ctx.lineWidth = s.w; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; };
  const drawStroke = (s) => {
    style(s);
    ctx.beginPath();
    s.p.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    if (s.p.length === 1) ctx.lineTo(s.p[0][0] + 0.1, s.p[0][1]);
    ctx.stroke();
  };
  const redraw = () => {
    ctx.fillStyle = '#FFFDF7';
    ctx.fillRect(0, 0, SIZE, SIZE);
    strokes.forEach(drawStroke);
  };
  const pos = (e) => {
    const r = cv.getBoundingClientRect();
    return [((e.clientX - r.left) * SIZE) / r.width, ((e.clientY - r.top) * SIZE) / r.height];
  };

  cv.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    cv.setPointerCapture(e.pointerId);
    cur = { c: color, w: width, p: [pos(e)] };
    strokes.push(cur);
    drawStroke(cur);
  });
  cv.addEventListener('pointermove', (e) => {
    if (!cur) return;
    const pt = pos(e);
    const last = cur.p[cur.p.length - 1];
    if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 1.5) return;
    cur.p.push(pt);
    style(cur);
    ctx.beginPath();
    ctx.moveTo(last[0], last[1]);
    ctx.lineTo(pt[0], pt[1]);
    ctx.stroke();
  });
  const end = () => { cur = null; };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  cv.addEventListener('lostpointercapture', end);

  const pickColor = (c, el) => {
    color = c;
    host.querySelectorAll('.pad-color').forEach((x) => x.classList.toggle('on', x === el));
  };
  const custom = host.querySelector('.pad-custom');
  const customInput = custom.querySelector('input');
  const useCustom = () => {
    if (!HEX_RE.test(customInput.value)) return;
    lastCustom = customInput.value;
    customUsed = true;
    custom.style.setProperty('--c', lastCustom);
    custom.classList.add('picked');
    pickColor(lastCustom, custom);
  };
  customInput.addEventListener('input', useCustom);
  customInput.addEventListener('change', useCustom);
  customInput.addEventListener('click', () => { if (custom.classList.contains('picked')) pickColor(lastCustom, custom); });

  host.querySelector('.pad').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.c) {
      pickColor(b.dataset.c, b);
    } else if (b.dataset.w) {
      width = +b.dataset.w;
      host.querySelectorAll('.pad-size').forEach((x) => x.classList.toggle('on', x === b));
    } else if (b.dataset.op === 'undo') {
      strokes.pop();
      redraw();
    } else if (b.dataset.op === 'clear') {
      strokes.length = 0;
      redraw();
    }
  });
  redraw();

  return {
    isEmpty: () => strokes.length === 0,
    // GDD §7.2：webp 0.6 壓縮（Safari 不支援 webp 時退回 jpeg）
    export() {
      if (!strokes.length) return null;
      let d = cv.toDataURL('image/webp', 0.6);
      if (!d.startsWith('data:image/webp')) d = cv.toDataURL('image/jpeg', 0.6);
      return d;
    },
  };
}
