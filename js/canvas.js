// GDD §6.3 手繪畫板：300×300、3 色筆、2 種粗細、上一步／清空、touch-action:none
const COLORS = [['#18181B', '墨黑'], ['#D62828', '硃砂紅'], ['#1E8E5A', '美鈔綠']];
const SIZES = [[4, '細'], [11, '粗']];
const SIZE = 300;

export function createPad(host) {
  host.innerHTML = `
    <div class="pad">
      <canvas class="pad-canvas" width="${SIZE}" height="${SIZE}" aria-label="手繪抵押品"></canvas>
      <div class="pad-tools">
        ${COLORS.map(([c, n], i) => `<button type="button" class="pad-color${i ? '' : ' on'}" data-c="${c}" style="--c:${c}" aria-label="${n}"></button>`).join('')}
        <span class="pad-sep"></span>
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

  host.querySelector('.pad-tools').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.c) {
      color = b.dataset.c;
      host.querySelectorAll('.pad-color').forEach((x) => x.classList.toggle('on', x === b));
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
