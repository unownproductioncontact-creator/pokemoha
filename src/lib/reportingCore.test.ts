import { test } from "node:test";
import assert from "node:assert/strict";
import {
  splitCsvLine,
  parseReachCsv,
  parseReachCsvByVideo,
  splitCtrByFormat,
  pickReportsForWindow,
  combineCtr,
  UNKNOWN_VIDEO,
  type ReportMeta,
  type ReachByVideo,
} from "./reportingCore.ts";

test("splitCsvLine : respecte les guillemets et virgules internes", () => {
  assert.deepEqual(splitCsvLine("a,b,c"), ["a", "b", "c"]);
  assert.deepEqual(splitCsvLine('a,"b,c",d'), ["a", "b,c", "d"]);
  assert.deepEqual(splitCsvLine('a,"b""x",c'), ["a", 'b"x', "c"]);
});

test("parseReachCsv : trouve les colonnes par nom, quel que soit l'ordre", () => {
  const csv = [
    "date,video_thumbnail_impressions_ctr,channel_id,video_thumbnail_impressions",
    "20260701,0.10,UCabc,1000",
    "20260701,0.05,UCabc,2000",
  ].join("\n");
  const r = parseReachCsv(csv);
  assert.equal(r.impressions, 3000);
  // clics = 1000*0.10 + 2000*0.05 = 100 + 100 = 200
  assert.equal(r.clicks, 200);
});

test("parseReachCsv : CSV vide ou sans colonnes utiles → zéro", () => {
  assert.deepEqual(parseReachCsv(""), { impressions: 0, clicks: 0 });
  assert.deepEqual(parseReachCsv("date,views\n20260701,5"), {
    impressions: 0,
    clicks: 0,
  });
});

test("parseReachCsv : ignore lignes malformées / impressions nulles", () => {
  const csv = [
    "video_thumbnail_impressions,video_thumbnail_impressions_ctr",
    "500,0.08",
    "0,0.5", // impressions nulles → ignorée
    "abc,0.1", // non numérique → ignorée
    "300", // colonne manquante → ignorée
  ].join("\n");
  const r = parseReachCsv(csv);
  assert.equal(r.impressions, 500);
  assert.equal(Math.round(r.clicks), 40);
});

test("combineCtr : CTR pondéré par les impressions (fraction 0..1)", () => {
  const r = combineCtr([
    { impressions: 1000, clicks: 100 }, // 10 %
    { impressions: 3000, clicks: 150 }, // 5 %
  ]);
  assert.equal(r.impressions, 4000);
  assert.equal(r.clicks, 250);
  assert.ok(Math.abs(r.ctr! - 0.0625) < 1e-9); // 250/4000
});

test("combineCtr : normalise si la source était en pourcentage", () => {
  // clics = imp * 5 (ctr=5.0 signifiait 5 %) → ratio 5 > 1 → /100
  const r = combineCtr([{ impressions: 1000, clicks: 5000 }]);
  assert.ok(Math.abs(r.ctr! - 0.05) < 1e-9);
});

test("combineCtr : aucune impression → ctr null (indisponible, jamais inventé)", () => {
  assert.equal(combineCtr([]).ctr, null);
  assert.equal(combineCtr([{ impressions: 0, clicks: 0 }]).ctr, null);
});

test("pickReportsForWindow : un rapport par jour (le plus récent), fenêtré", () => {
  const reports: ReportMeta[] = [
    { startTime: "2026-07-01", createTime: "2026-07-02T01:00:00Z", downloadUrl: "d1a" },
    { startTime: "2026-07-01", createTime: "2026-07-03T01:00:00Z", downloadUrl: "d1b" }, // réédition + récente
    { startTime: "2026-07-02", createTime: "2026-07-03T01:00:00Z", downloadUrl: "d2" },
    { startTime: "2026-07-03", createTime: "2026-07-04T01:00:00Z", downloadUrl: "d3" },
  ];
  const picked = pickReportsForWindow(reports, 2);
  assert.equal(picked.length, 2);
  assert.equal(picked[0].startTime, "2026-07-03"); // trié desc
  assert.equal(picked[1].startTime, "2026-07-02");
  // Le jour 07-01 dédupliqué garderait d1b (createTime le plus récent)
  const all = pickReportsForWindow(reports, 10);
  assert.equal(all.find((r) => r.startTime === "2026-07-01")!.downloadUrl, "d1b");
});

test("pickReportsForWindow : ignore les rapports sans URL / date", () => {
  const reports: ReportMeta[] = [
    { startTime: "", createTime: "x", downloadUrl: "d" },
    { startTime: "2026-07-01", createTime: "x", downloadUrl: "" },
    { startTime: "2026-07-02", createTime: "x", downloadUrl: "ok" },
  ];
  const picked = pickReportsForWindow(reports, 10);
  assert.equal(picked.length, 1);
  assert.equal(picked[0].downloadUrl, "ok");
});

// ───────── Ventilation par format (CTR Shorts vs Longues) ─────────

test("parseReachCsvByVideo : agrège par video_id sur plusieurs lignes/jours", () => {
  const csv = [
    "date,video_id,video_thumbnail_impressions,video_thumbnail_impressions_ctr",
    "20260701,vidA,1000,0.10",
    "20260702,vidA,1000,0.20", // même vidéo, autre jour
    "20260701,vidB,2000,0.05",
  ].join("\n");
  const m = parseReachCsvByVideo(csv);
  assert.equal(m.size, 2);
  assert.equal(m.get("vidA")!.impressions, 2000);
  assert.equal(Math.round(m.get("vidA")!.clicks), 300); // 100 + 200
  assert.equal(m.get("vidB")!.impressions, 2000);
  // le total doit rester cohérent avec parseReachCsv
  const total = parseReachCsv(csv);
  assert.equal(total.impressions, 4000);
  assert.equal(Math.round(total.clicks), 400);
});

test("parseReachCsvByVideo : sans colonne video_id → tout sous UNKNOWN_VIDEO", () => {
  const csv = [
    "video_thumbnail_impressions,video_thumbnail_impressions_ctr",
    "500,0.08",
  ].join("\n");
  const m = parseReachCsvByVideo(csv);
  assert.equal(m.size, 1);
  assert.ok(m.has(UNKNOWN_VIDEO));
});

test("splitCtrByFormat : CTR pondéré séparément pour Shorts et Longues", () => {
  const m: ReachByVideo = new Map([
    ["s1", { impressions: 1000, clicks: 120 }], // short 12 %
    ["s2", { impressions: 3000, clicks: 240 }], // short 8 %
    ["l1", { impressions: 2000, clicks: 100 }], // long 5 %
  ]);
  const fmt = (id: string): "short" | "long" =>
    id.startsWith("s") ? "short" : "long";
  const r = splitCtrByFormat(m, fmt);

  assert.equal(r.short.impressions, 4000);
  assert.ok(Math.abs(r.short.ctr! - 0.09) < 1e-9); // 360/4000, PAS (12+8)/2
  assert.equal(r.long.impressions, 2000);
  assert.ok(Math.abs(r.long.ctr! - 0.05) < 1e-9);
  assert.equal(r.all.impressions, 6000);
  assert.equal(r.unknownImpressions, 0);
});

test("splitCtrByFormat : vidéo de format inconnu → jamais rangée dans un format (§0)", () => {
  const m: ReachByVideo = new Map([
    ["s1", { impressions: 1000, clicks: 100 }],
    ["mystere", { impressions: 5000, clicks: 2500 }], // hors échantillon
  ]);
  const r = splitCtrByFormat(m, (id) => (id === "s1" ? "short" : undefined));
  assert.equal(r.short.impressions, 1000);
  assert.ok(Math.abs(r.short.ctr! - 0.1) < 1e-9); // non pollué par la mystère
  assert.equal(r.long.ctr, null); // aucune longue connue → indisponible
  assert.equal(r.unknownImpressions, 5000);
  assert.equal(r.all.impressions, 6000); // le total, lui, reste complet
});

test("splitCtrByFormat : un format sans données → ctr null (indisponible)", () => {
  const m: ReachByVideo = new Map([["l1", { impressions: 800, clicks: 40 }]]);
  const r = splitCtrByFormat(m, () => "long");
  assert.equal(r.short.ctr, null);
  assert.ok(Math.abs(r.long.ctr! - 0.05) < 1e-9);
});
