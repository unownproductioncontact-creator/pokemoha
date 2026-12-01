import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeContentType,
  CONTENT_TYPE_SHORTS,
  CONTENT_TYPE_VOD,
} from "./contentType.ts";

test("normalizeContentType — camelCase réellement renvoyé par l'API", () => {
  assert.equal(normalizeContentType("shorts"), CONTENT_TYPE_SHORTS);
  assert.equal(normalizeContentType("videoOnDemand"), CONTENT_TYPE_VOD);
});

test("normalizeContentType — forme SNAKE majuscule de la doc Google", () => {
  assert.equal(normalizeContentType("SHORTS"), CONTENT_TYPE_SHORTS);
  assert.equal(normalizeContentType("VIDEO_ON_DEMAND"), CONTENT_TYPE_VOD);
});

test("normalizeContentType — les autres types ne sont jamais confondus", () => {
  for (const v of ["liveStream", "LIVE_STREAM", "story", "STORY", ""]) {
    const k = normalizeContentType(v);
    assert.notEqual(k, CONTENT_TYPE_SHORTS);
    assert.notEqual(k, CONTENT_TYPE_VOD);
  }
});
