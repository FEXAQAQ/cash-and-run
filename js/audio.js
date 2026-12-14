// GDD §5.3 五個核心短音效：全部以 WebAudio 即時合成，零音檔
let ctx = null;
let muted = localStorage.getItem('cr_muted') === '1';

export const isMuted = () => muted;
export function toggleMute() {
  muted = !muted;
  localStorage.setItem('cr_muted', muted ? '1' : '0');
  return muted;
}

export function unlockAudio() {
  try {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
  } catch { /* 不支援就靜音 */ }
}

function ac() {
  if (muted) return null;
  unlockAudio();
  return ctx;
}

function tone(c, { type = 'sine', f0, f1 = f0, t = 0, dur = 0.2, vol = 0.3 }) {
  const o = c.createOscillator();
  const g = c.createGain();
  const s = c.currentTime + t;
  o.type = type;
  o.frequency.setValueAtTime(f0, s);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, s + dur);
  g.gain.setValueAtTime(vol, s);
  g.gain.exponentialRampToValueAtTime(0.0001, s + dur);
  o.connect(g).connect(c.destination);
  o.start(s);
  o.stop(s + dur + 0.05);
}

function noise(c, { t = 0, dur = 0.15, vol = 0.4, freq = 800, type = 'lowpass' }) {
  const len = Math.floor(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  const g = c.createGain();
  g.gain.value = vol;
  src.connect(f).connect(g).connect(c.destination);
  src.start(c.currentTime + t);
}

export const sfx = {
  // 1. 蓋印章重擊聲（搭配震動與畫面微震）
  stamp() {
    if (!muted && navigator.vibrate && navigator.userActivation?.hasBeenActive !== false) try { navigator.vibrate(80); } catch { /* ignore */ }
    document.body.classList.remove('shake');
    void document.body.offsetWidth;
    document.body.classList.add('shake');
    const c = ac(); if (!c) return;
    noise(c, { dur: 0.18, vol: 0.9, freq: 400 });
    tone(c, { type: 'sine', f0: 140, f1: 45, dur: 0.22, vol: 0.7 });
  },
  // 2. 收銀機「叮！」
  ding() {
    const c = ac(); if (!c) return;
    noise(c, { dur: 0.05, vol: 0.25, freq: 3000, type: 'highpass' });
    tone(c, { f0: 1568, t: 0.04, dur: 0.5, vol: 0.25 });
    tone(c, { f0: 2093, t: 0.1, dur: 0.6, vol: 0.2 });
  },
  // 3. 警車嗚哇聲
  siren() {
    const c = ac(); if (!c) return;
    for (let i = 0; i < 3; i++) {
      tone(c, { type: 'sawtooth', f0: 650, f1: 950, t: i * 0.5, dur: 0.25, vol: 0.12 });
      tone(c, { type: 'sawtooth', f0: 950, f1: 650, t: i * 0.5 + 0.25, dur: 0.25, vol: 0.12 });
    }
  },
  // 4. 倒數滴答聲
  tick() {
    const c = ac(); if (!c) return;
    tone(c, { type: 'square', f0: 1200, dur: 0.04, vol: 0.08 });
  },
  // 5. 洗牌／算盤聲
  shuffle() {
    const c = ac(); if (!c) return;
    for (let i = 0; i < 7; i++) noise(c, { t: i * 0.06 + Math.random() * 0.02, dur: 0.05, vol: 0.35, freq: 2500, type: 'bandpass' });
  },
};
