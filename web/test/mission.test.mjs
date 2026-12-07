// Checks for the Mission simulation (web/js/mission_sim.js). Run: node web/test/mission.test.mjs
import { simulateMission } from "../js/mission_sim.js";
import { simulate, MU, R, OMEGA, LAT_DEG } from "../js/ascent.js";

let fail = 0;
const check = (name, ok, detail) => { console.log(`${ok ? "PASS" : "FAIL"} ${name} | ${detail}`); if (!ok) fail += 1; };
const M = simulateMission({ nSats: 8 });
const asc = simulate(1);

// 1. Stack follows the ascent rows exactly up to SECO.
let worst = 0;
for (const row of asc.rows.filter((_, i) => i % 37 === 0)) {
  const s = M.stack(row[0]);
  worst = Math.max(worst, Math.hypot(s.x - row[1], s.y - row[2]));
}
check("stack(t) = ascent rows", worst < 1e-9, `worst ${worst.toExponential(1)} km`);

// 2. Booster lands at the pad, softly, at the ground.
const b = M.booster(M.tLand), p = M.pad(M.tLand);
check("booster lands within 1 km of the pad", M.stats.landingErrorKm < 1, `${(M.stats.landingErrorKm * 1000).toFixed(0)} m`);
check("touchdown speed below 10 m/s", M.stats.touchdownSpeedMs < 10, `${M.stats.touchdownSpeedMs.toFixed(1)} m/s`);
const bJust = M.booster(M.tLand - 0.05);
check("booster altitude at touchdown ~0", Math.abs(Math.hypot(bJust.x, bJust.y) - R) < 0.01 && b.phase === "landed", `${((Math.hypot(bJust.x, bJust.y) - R) * 1000).toFixed(1)} m at t-0.05 s; phase after: ${b.phase}`);
check("landed booster stays on the pad", Math.hypot(M.booster(M.tLand + 100).x - M.pad(M.tLand + 100).x, M.booster(M.tLand + 100).y - M.pad(M.tLand + 100).y) < 1e-9, "pad-following after touchdown");

// 3. Satellites are on closed orbits above 150 km.
const sats0 = M.sats(M.tDeploy + 1), satsEnd = M.sats(M.tEnd);
const minAlt = Math.min(...satsEnd.map((q) => Math.hypot(q.x, q.y) - R));
check("satellites deployed and on closed orbits, perigee > 150 km", sats0.length === 8 && M.sats(M.tDeploy - 1) === null && M.stats.satPerigeeMinKm > 150 && minAlt > 150,
  `perigee min ${M.stats.satPerigeeMinKm.toFixed(1)} km; altitude after one orbit min ${minAlt.toFixed(1)} km`);
const spread = Math.hypot(satsEnd[0].x - satsEnd[7].x, satsEnd[0].y - satsEnd[7].y);
check("satellites spread along the track", spread > 1, `${spread.toFixed(1)} km apart after one orbit`);

// 4. Stage-2 orbit.
check("stage-2 orbit is closed and above 150 km", M.stats.orbitPerigeeKm > 150 && Number.isFinite(M.periodS),
  `${M.stats.orbitPerigeeKm.toFixed(1)} x ${M.stats.orbitApogeeKm.toFixed(1)} km, period ${(M.periodS / 60).toFixed(2)} min`);
const sEnd = M.stack(M.tEnd), sSeco = M.stack(M.tSECO);
check("stage 2 returns near its SECO point after one period", Math.hypot(sEnd.x - sSeco.x, sEnd.y - sSeco.y) < 1, `${Math.hypot(sEnd.x - sSeco.x, sEnd.y - sSeco.y).toFixed(3)} km`);

// 5. Events in order; pad rate.
const inc = M.events.every((e, i) => i === 0 || e.t >= M.events[i - 1].t);
check("events are in time order", inc, M.events.map((e) => `${e.t.toFixed(0)} s ${e.label}`).join(" · "));
const W = OMEGA * Math.cos((LAT_DEG * Math.PI) / 180);
check("pad speed equals ascent.js launch speed", Math.abs(W * R - asc.rows[0][4]) < 1e-12, `${(W * R).toFixed(6)} km/s`);

console.log(fail ? `FAILED ${fail}` : "ok", JSON.stringify(Object.fromEntries(Object.entries(M.stats).map(([k, v]) => [k, +v.toFixed(3)]))));
process.exit(fail ? 1 : 0);
