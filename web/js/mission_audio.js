// Sound for the mission animation, made in the browser with the Web Audio API (no recorded audio).
// levels(t, M) is a pure function used both live and to make the video's sound track.
// Engine sound is loud near the ground and fades with altitude (thin air), but a quiet
// "onboard" rumble stays so the burns can still be heard in space.

const near = (h) => Math.max(Math.exp(-h / 14), 0.22);

/** Loudness (0..1) of each layer at mission time t. */
export function levels(t, M) {
  const out = { lift: 0, s2: 0, boost: 0 };
  if (t <= 0) return out;
  if (t < M.tSep) {
    const s = M.stack(t); const h = Math.hypot(s.x, s.y) - 6378.137;
    const ramp = Math.min(1, t / 2);
    out.lift = ramp * (0.35 + 0.65 * near(h));
  } else if (t >= M.tSep + 3 && t < M.tSECO) out.s2 = 0.32;
  if (t >= M.tSep && t < M.tLand) {
    const b = M.booster(t);
    if (b.thrust) { const h = Math.hypot(b.x, b.y) - 6378.137; out.boost = 0.25 + 0.6 * near(h); }
  }
  return out;
}

/** Sound cues for events: kind 'chime' or 'thud'. */
export function cues(M) {
  return M.events.map((e) => ({ t: e.t, kind: /Touchdown/.test(e.label) ? "thud" : e.t === 0 ? "none" : "chime" }));
}

let ac = null, master = null, g = null, lastT = null, muted = false;
function brownNoise(ctx, seconds = 4) {
  const n = ctx.sampleRate * seconds, buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
  let last = 0; for (let i = 0; i < n; i += 1) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
  return buf;
}
function layer(ctx, type, freq, q) {
  const src = ctx.createBufferSource(); src.buffer = brownNoise(ctx); src.loop = true;
  const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
  const gain = ctx.createGain(); gain.gain.value = 0;
  src.connect(f); f.connect(gain); gain.connect(master); src.start();
  return gain;
}
export function audioStart() {
  if (!ac) {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    ac = new AC(); master = ac.createGain(); master.gain.value = muted ? 0 : 0.9;
    const comp = ac.createDynamicsCompressor(); master.connect(comp); comp.connect(ac.destination);
    g = { lift: layer(ac, "lowpass", 420, 0.7), s2: layer(ac, "bandpass", 900, 0.8), boost: layer(ac, "lowpass", 650, 0.9) };
    const sub = ac.createOscillator(); sub.frequency.value = 38; const sg = ac.createGain(); sg.gain.value = 0; sub.connect(sg); sg.connect(master); sub.start(); g.sub = sg;
  }
  if (ac.state === "suspended") ac.resume();
}
function tone(freq, dur, vol, type = "sine", glide = 0.75) {
  if (!ac || muted) return;
  const o = ac.createOscillator(), v = ac.createGain(), now = ac.currentTime;
  o.type = type; o.frequency.setValueAtTime(freq, now); o.frequency.exponentialRampToValueAtTime(freq * glide, now + dur);
  v.gain.setValueAtTime(0, now); v.gain.linearRampToValueAtTime(vol, now + 0.02); v.gain.exponentialRampToValueAtTime(0.0001, now + dur);
  o.connect(v); v.connect(master); o.start(now); o.stop(now + dur + 0.05);
}
/** Call every frame. playing=false silences the engines. */
export function audioUpdate(t, playing, M) {
  if (!ac || !g) return;
  const L = playing ? levels(t, M) : { lift: 0, s2: 0, boost: 0 };
  const now = ac.currentTime, k = 0.06;
  g.lift.gain.setTargetAtTime(L.lift * 1.6, now, k); g.sub.gain.setTargetAtTime(L.lift * 0.5, now, k);
  g.s2.gain.setTargetAtTime(L.s2 * 1.2, now, k); g.boost.gain.setTargetAtTime(L.boost * 1.4, now, k);
  if (playing && lastT != null && t > lastT && t - lastT < 120) {
    for (const c of cues(M)) if (c.t > lastT && c.t <= t) { if (c.kind === "chime") { tone(880, 0.35, 0.18); setTimeout(() => tone(1320, 0.4, 0.12), 120); } else if (c.kind === "thud") tone(70, 0.7, 0.6, "sine", 0.5); }
  }
  lastT = playing ? t : null;
}
export function audioStop() { if (g) for (const k of Object.keys(g)) g[k].gain.setTargetAtTime(0, ac.currentTime, 0.05); lastT = null; }
export function setMuted(m) { muted = m; if (master) master.gain.setTargetAtTime(m ? 0 : 0.9, ac.currentTime, 0.05); }
export const isMuted = () => muted;
