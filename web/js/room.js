// "Ask the room" v2: predict, then reveal. The presenter clicks an option once per raised hand;
// votes are kept per question (in memory and, if allowed, in this browser) and can be saved as CSV.
// Every answer below is a value that the page itself computes or checks (see the view named in `src`).

export const QUESTIONS = {
  2: { q: "At its own height, what share of today's active objects fly between the impact cut and escape speed?",
    opts: ["Less than half", "About half to 90 %", "90 to 99 %", "All or almost all"], answer: 3,
    why: "All of them: 16,893 of 16,893 objects with an SGP4 state at the snapshot (2 of 16,895 had SGP4 errors and are counted out). See the count in View 2." },
  3: { q: "The second stage stops at 99 % of its full burn. What happens to the satellite?",
    opts: ["A closed orbit, a little lower", "It falls back to the Earth (impact)", "It escapes"], answer: 1,
    why: "Impact. 1 % less burn leaves the lowest point of the path under the ground (check A1: 100 % closes, 99 % falls back)." },
  4: { q: "Circular speed at 420 km (7.657 km/s), but pointed 5° down. What is the fate?",
    opts: ["Still a circle or ellipse", "Impact", "Escape"], answer: 1,
    why: "Impact. The energy is the same as the circle, but the 5° tilt makes e ≈ 0.087 and puts the perigee about 172 km under the ground. Click (7.66, −5°) on the map." },
  5: { q: "A path that just grazes the Earth at 420 km. Its specific energy is…",
    opts: ["Negative", "Zero", "Positive"], answer: 0,
    why: "Negative: −30.251 km²/s² at the impact cut. Bound is not safe; energy alone cannot name the fate (inspector, View 5)." },
  6: { q: "An object at 420 km with speed 0 (it is just dropped). Its eccentricity is…",
    opts: ["0 (a circle)", "1", "It has no orbit, so e is undefined"], answer: 1,
    why: "e = 1: a straight radial fall has the same eccentricity as escape at exactly escape speed, so shape is not the fate (check B3)." },
  8: { q: "After one ISS orbit (93 min), how far apart are the textbook path and the catalog theory?",
    opts: ["Less than 1 km", "About 10 km", "About 70 km", "More than 1,000 km"], answer: 2,
    why: "About 70 km, mostly along the track: 72.206 km with the midterm record of 5 Oct 2026 (check R1), 72.355 km with the record of 16 Nov 2026." },
  9: { q: "From the ISS height (about 418 km), with B = 0.01 m²/kg, how long until the orbit falls to 150 km?",
    opts: ["A few weeks", "About a year", "About 10 years", "More than 100 years"], answer: 1,
    why: "About a year in the model: 435 days. With B three times smaller, about 3.6 years. Times are order of magnitude (fixed average atmosphere)." },
  10: { q: "Where do decayed objects show their last catalogued perigee?",
    opts: ["Below 120 km", "About 140 to 250 km", "About 400 to 600 km", "Above 800 km"], answer: 1,
    why: "Median 198 km; 10th to 90th percentile 134 to 412 km (34,372 decayed objects with a perigee value, SATCAT)." },
};

const KEY = "sd2-room-v2";
const votes = (() => { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { return {}; } })();
const revealed = {};
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(votes)); } catch { /* storage off: memory only */ } };

export function roomLogCsv() {
  const lines = ["view,question,option,votes,correct"];
  for (const [v, q] of Object.entries(QUESTIONS)) {
    const c = votes[v] || [];
    q.opts.forEach((o, i) => lines.push([v, `"${q.q.replaceAll('"', "'")}"`, `"${o}"`, c[i] || 0, i === q.answer ? "yes" : "no"].join(",")));
  }
  return lines.join("\n");
}

/** Draw the room panel for a view. Returns true if this view has a question. */
export function renderRoom(root, view, on, onReveal) {
  root.replaceChildren();
  const Q = QUESTIONS[view];
  root.hidden = !on || !Q;
  document.body.classList.toggle("room-wait", Boolean(on && Q && !revealed[view]));
  if (!on || !Q) return false;
  const c = (votes[view] ||= Q.opts.map(() => 0));
  const n = c.reduce((a, b) => a + b, 0);
  const h = document.createElement("p"); h.className = "room-h"; h.textContent = "Ask the room · predict, then reveal"; root.append(h);
  const q = document.createElement("p"); q.className = "room-q"; q.textContent = Q.q; root.append(q);
  Q.opts.forEach((o, i) => {
    const b = document.createElement("button"); b.type = "button"; b.className = "room-opt";
    if (revealed[view]) b.classList.add(i === Q.answer ? "right" : "wrong");
    const share = n ? Math.round((100 * c[i]) / n) : 0;
    b.innerHTML = `<span class="t"></span><span class="n">${c[i]}${revealed[view] && n ? ` · ${share} %` : ""}</span>`;
    b.querySelector(".t").textContent = o;
    b.style.setProperty("--w", revealed[view] && n ? `${share}%` : "0%");
    b.title = "Click once per raised hand";
    b.addEventListener("click", () => { c[i] += 1; save(); renderRoom(root, view, on, onReveal); });
    root.append(b);
  });
  const r = document.createElement("div"); r.className = "row";
  const rev = document.createElement("button"); rev.type = "button"; rev.className = "btn btn-primary";
  rev.textContent = revealed[view] ? "Hide answer" : "Reveal";
  rev.addEventListener("click", () => { revealed[view] = !revealed[view]; renderRoom(root, view, on, onReveal); onReveal?.(); });
  const clr = document.createElement("button"); clr.type = "button"; clr.className = "btn"; clr.textContent = "Clear votes";
  clr.addEventListener("click", () => { votes[view] = Q.opts.map(() => 0); save(); renderRoom(root, view, on, onReveal); });
  const dl = document.createElement("button"); dl.type = "button"; dl.className = "btn"; dl.textContent = "Save votes (CSV)";
  dl.addEventListener("click", () => {
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([roomLogCsv()], { type: "text/csv" }));
    a.download = "ask-the-room-votes.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  r.append(rev, clr, dl); root.append(r);
  const s = document.createElement("p"); s.className = "room-n";
  s.textContent = revealed[view] ? Q.why : `${n} vote${n === 1 ? "" : "s"} so far. The view's numbers are hidden until Reveal.`;
  root.append(s);
  return true;
}
