import { test } from "node:test";
import assert from "node:assert/strict";
import { checkpoints, curveMoves, formatTimestamp, parseCurve, pointNear, type CurvePoint } from "./retentionCore.ts";
import { addDays, ctrScale, dailySeries, pacificDay, parseVideoId, statsFormat, viewsAtAges } from "./videoStatsCore.ts";

const line = (f: (n: number) => number): CurvePoint[] =>
  Array.from({ length: 100 }, (_, k) => ({ ratio: (k + 1) / 100, watch: f(k + 1), relative: 0.5 }));

test("parseCurve : colonnes par nom, dans n'importe quel ordre, tri par position", () => {
  const p = parseCurve({
    columnHeaders: [{ name: "audienceWatchRatio" }, { name: "elapsedVideoTimeRatio" }, { name: "relativeRetentionPerformance" }],
    rows: [[0.8, 0.02, 0.6], [1.2, 0.01, 0.7], [null, 0.03, 0.1]],
  });
  assert.deepEqual(p, [
    { ratio: 0.01, watch: 1.2, relative: 0.7 },
    { ratio: 0.02, watch: 0.8, relative: 0.6 },
  ]);
  assert.deepEqual(parseCurve({}), []);
});

test("pointNear : le point le plus proche, jamais le précédent ; null s'il est trop loin", () => {
  const c = line((n) => 1 - n / 200);
  // 90 min : un point toutes les 54 s → 30 s illisible, 60 s = 1er point.
  assert.equal(pointNear(c, 5400, 30), null);
  assert.equal(pointNear(c, 5400, 60)?.ratio, 0.01);
  // 1 h 49 (cas réel) : 2:00 se lit au 2e point (2:11), pas au 1er (1:05).
  assert.equal(pointNear(c, 6549, 120)?.ratio, 0.02);
  // 2 h 13 : 1:20 et 2:40 sont tous deux trop loin de 2:00.
  assert.equal(pointNear(c, 7979, 120), null);
  // Short de 30 s : un point toutes les 0,3 s.
  assert.equal(pointNear(c, 30, 3)?.ratio, 0.1);
  assert.equal(pointNear(c, 30, 31), null);
  assert.equal(pointNear([], 30, 3), null);
  assert.equal(Math.round(checkpoints(c, 6549, false).find((x) => x.label === "2:00")?.measuredAtSec ?? 0), 131);
});

test("checkpoints : bornés à la durée, avec quarts et fin", () => {
  const cp = checkpoints(line(() => 0.5), 20, true);
  assert.deepEqual(cp.map((x) => x.label), ["0:01", "0:03", "0:05", "0:10", "0:15", "25 % de la vidéo", "50 % de la vidéo", "75 % de la vidéo", "fin"]);
  assert.ok(cp.every((x) => x.watchPct === 50));
});

test("curveMoves : trouve la chute et le passage revu, ignore une courbe plate", () => {
  const c = line((n) => (n < 40 ? 0.8 : n < 70 ? 0.6 : n < 75 ? 0.7 : 0.6));
  const { drops, replays } = curveMoves(c, 1000);
  assert.equal(replays.length, 1);
  assert.ok(replays[0].fromSecond >= 660 && replays[0].toSecond <= 730);
  assert.equal(drops[0].value, 25); // 0,8 → 0,6 = 25 % de l'audience présente
  // 1er point bas = tranche 40 (390 → 400 s) : ils sont partis AVANT son début.
  assert.deepEqual([drops[0].fromSecond, drops[0].toSecond], [360, 390]);
  // Un départ dans la toute première tranche se date à partir de 0:00.
  assert.equal(curveMoves(line((n) => (n === 1 ? 0.75 : 0.45)), 6000).drops[0].from, "0:00");
  assert.deepEqual(curveMoves(line(() => 0.4), 1000), { drops: [], replays: [] });
});

test("formatTimestamp", () => {
  assert.equal(formatTimestamp(4.5), "0:04");
  assert.equal(formatTimestamp(75), "1:15");
  assert.equal(formatTimestamp(4000), "1:06:40");
});

test("parseVideoId : liens et identifiants", () => {
  for (const u of [
    "84ef0JRnp4w",
    "https://youtu.be/84ef0JRnp4w?t=3",
    "https://www.youtube.com/watch?v=84ef0JRnp4w&t=1s",
    "https://www.youtube.com/watch?app=desktop&v=84ef0JRnp4w",
    "https://youtube.com/shorts/84ef0JRnp4w?feature=share",
    "https://studio.youtube.com/video/84ef0JRnp4w/analytics",
  ])
    assert.equal(parseVideoId(u), "84ef0JRnp4w", u);
  assert.equal(parseVideoId("pas une vidéo"), null);
  assert.equal(parseVideoId("https://example.com/84ef0JRnp4w"), null);
});

test("statsFormat : YouTube d'abord, la durée seulement sans ambiguïté", () => {
  assert.equal(statsFormat("shorts", 170), "short");
  assert.equal(statsFormat("VIDEO_ON_DEMAND", 40), "long");
  assert.equal(statsFormat("liveStream", 4000), "live");
  assert.equal(statsFormat(null, 5000), "long");
  assert.equal(statsFormat(null, 45), "short");
  assert.equal(statsFormat(null, 120), "unknown");
});

test("jours de Californie et âge égal", () => {
  // 13/12 08:00 à Paris = 12/12 23:00 en Californie.
  assert.equal(pacificDay(new Date("2026-12-13T07:00:00Z")), "2026-12-12");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  const s = dailySeries(
    [{ day: "2026-12-12", views: 10 }, { day: "2026-12-14", views: 5 }],
    "2026-12-12",
    "2026-12-15",
  );
  assert.deepEqual(s.map((x) => x.cumulative), [10, 10, 15, 15]);
  assert.deepEqual(viewsAtAges(s), { J0: 10, "J+1": 10, "J+3": 15, "J+7": null, "J+14": null, "J+28": null });
});

test("ctrScale : l'échelle se décide sur le total", () => {
  assert.equal(ctrScale([{ impressions: 1000, clicks: 62 }]), 1);
  assert.equal(ctrScale([{ impressions: 1000, clicks: 6200 }, { impressions: 10, clicks: 9 }]), 0.01);
  assert.equal(ctrScale([]), 1);
});
