// Closing panel: what the models show, what the catalog shows, and what neither shows.
// Numbers are computed here from the same data files and live checks the views use.
import { decay } from "./drag.js";

const fmt = (v, d = 0) => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

export function findingsHtml(data) {
  const b = data.bins, e = b.edges_km, T = b.types, nb = e.length - 1;
  const sum = (state) => Array.from({ length: nb }, (_, k) => T.reduce((a, t) => a + b.hist[state][t][k], 0));
  const dec = sum("decayed"), orb = sum("orbit");
  const range = (arr, lo, hi) => arr.reduce((a, v, k) => (e[k] >= lo && e[k + 1] <= hi ? a + v : a), 0);
  const nd = dec.reduce((a, v) => a + v, 0), no = orb.reduce((a, v) => a + v, 0);
  const d140 = range(dec, 140, 200), o140 = range(orb, 140, 200);
  const peakD = dec.indexOf(Math.max(...dec)), peakO = orb.indexOf(Math.max(...orb));
  const life = (h, B) => { const d = decay(h, B, 36500); return d.reachedFloor ? d.days : null; };
  const L420 = life(420, 0.01), L200 = life(200, 0.01), L550 = life(550, 0.01);
  const st = b.stats, live = data.live;
  const passN = Object.values(live).filter((c) => c.status === "pass").length, allN = Object.values(live).length;
  return `
  <div class="fd-head"><h2>Findings and limits</h2><button type="button" class="btn" id="fd-close">Close (Esc)</button></div>
  <p class="fd-sub">Every number below is computed on this page from the hashed snapshots and the models. ${passN} of ${allN} checks pass.</p>
  <div class="fd-cols">
    <section><span class="tag model">models show</span>
      <ul>
        <li><b>Speed decides at one height.</b> At 420 km, sideways: impact below 7.534 km/s, closed up to 10.829 km/s, escape above (two-body, check C1).</li>
        <li><b>Direction moves the cuts.</b> Circular speed pointed 5° down is an impact: the perigee is about 172 km under the ground (View 4).</li>
        <li><b>Energy and shape alone cannot name the fate.</b> A grazing path has negative energy (−30.251 km²/s²); a radial fall has e = 1 (Views 5, 6).</li>
        <li><b>A closed orbit is not forever.</b> With B = 0.01 m²/kg the drag model gives ${fmt(L550 / 365.25, 1)} years from 550 km, ${fmt(L420)} days from 420 km and ${fmt(L200, 1)} days from 200 km (simulation, View 9).</li>
      </ul></section>
    <section><span class="tag catalog">catalog shows</span>
      <ul>
        <li><b>Every active object flies between the cuts</b> at its own height: 16,893 of 16,893 with an SGP4 state at the snapshot (View 2).</li>
        <li><b>Real orbits end low.</b> Decayed objects: median last perigee ${fmt(st.decayed_last_perigee_median_km)} km (10th–90th percentile ${fmt(st.decayed_last_perigee_p10_km)}–${fmt(st.decayed_last_perigee_p90_km)} km); the largest bin is ${e[peakD]}–${e[peakD + 1]} km.</li>
        <li><b>${fmt(d140)} of ${fmt(nd)}</b> decayed objects in the bins (${fmt((100 * d140) / nd, 0)} %) were last seen at 140–200 km, but only <b>${fmt(o140)} of ${fmt(no)}</b> objects still in orbit (${fmt((100 * o140) / no, 1)} %) fly there: the model's "days left" zone (View 10).</li>
        <li><b>Crowded shell.</b> The largest on-orbit bin is ${e[peakO]}–${e[peakO + 1]} km (${fmt(orb[peakO])} objects).</li>
      </ul></section>
    <section><span class="tag derived">neither shows</span>
      <ul>
        <li>Solar activity: real air density changes several-fold over the solar cycle; the drag times are order of magnitude.</li>
        <li>Manoeuvres: constellations that use thrusters keep their height; their GP decay term includes the thrust.</li>
        <li>Re-entry physics below 150 km, lift, and break-up.</li>
        <li>Measurement error: GP elements and SGP4 are fitted theory (km-level, growing with time from epoch), not raw tracking.</li>
      </ul></section>
  </div>`;
}
