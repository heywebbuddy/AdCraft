import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * character-credits.test.ts proves `reserveGenerationCredits` is atomic, tenant-scoped,
 * idempotent and refundable. These pin that every generation pipeline actually goes through it,
 * which is the half the CodeCanyon review flagged: the mechanism existed but only the character
 * studio used it, so video, UGC and static ads charged *after* the provider had already been
 * paid. A workspace with no credits could generate anyway and simply go negative.
 *
 * The checks are structural because the alternative is a full job-runner harness per pipeline,
 * and the regression being guarded is a one-line swap back to post-hoc charging.
 */
const src = (p: string) => fs.readFileSync(fileURLToPath(new URL(`../src/${p}`, import.meta.url)), "utf8");

const PIPELINES = ["pipelines/video.ts", "pipelines/ugc.ts", "pipelines/static.ts", "pipelines/static-ai.ts"];

test("every generation pipeline reserves credits before spending a provider's money", () => {
  for (const file of PIPELINES) {
    const s = src(file);
    assert.match(s, /await reserveGenerationCredits\(/, `${file} must reserve credits up front`);
    assert.ok(
      !/\bawait chargeCredits\(/.test(s),
      `${file} must not charge after the fact: chargeCredits does no balance check and is not atomic`,
    );
    assert.ok(
      !/insert\(creditLedger\)/.test(s),
      `${file} must not write the ledger directly: that bypasses the org row lock and the balance check`,
    );
  }
});

test("every generation pipeline refunds what it reserved when the work fails", () => {
  for (const file of PIPELINES) {
    assert.match(src(file), /await refundGenerationCredits\(/, `${file} must refund a failed run`);
  }
});

test("a run that produces offline placeholders is free", () => {
  // With no provider key the adapters return labelled placeholders without calling anyone, so
  // the run costs nothing and must not be billed.
  assert.match(src("pipelines/video.ts"), /const offline = !isFalVideoConfigured\(\)/, "video must detect the offline case");
  assert.match(src("pipelines/video.ts"), /offline \|\| toGenerate === 0 \? 0/, "video must zero the credits when offline");
  assert.match(src("pipelines/ugc.ts"), /const offline = !isHeyGenConfigured\(\)/, "ugc must detect the offline case");
  assert.match(src("pipelines/ugc.ts"), /offline\s*\n?\s*\? 0/, "ugc must zero the credits when offline");
  assert.match(src("pipelines/static.ts"), /isFalConfigured\(\) \? STATIC_SCENE_CREDITS : 0/, "static must zero the credits when offline");
  assert.match(src("pipelines/static-ai.ts"), /isFalConfigured\(\) \? creditsPerImage : 0/, "static-ai must zero the credits when offline");
});

test("a HeyGen-voiced video is not treated as needing a voice track", () => {
  // HeyGen speaks the script inside the presenter step, so no voice asset is ever stored for one.
  // Reading that absence as "needs voice" made every re-run a full run, so a caption-only edit —
  // which is meant to be free — was charged the full 40 credits again.
  const s = src("pipelines/ugc.ts");
  assert.match(
    s,
    /const heygenVoice = doc\.voice\?\.provider === "heygen";\s*\n\s*const needsVoice = !heygenVoice && !doc\.voice\?\.audio\?\.key;/,
    "needsVoice must exclude a HeyGen voice, or fullRun is permanently true",
  );
  const order = [s.indexOf("const heygenVoice"), s.indexOf("const needsVoice"), s.indexOf("const fullRun")];
  assert.ok(order.every((i) => i > 0) && order[0]! < order[1]! && order[1]! < order[2]!, "heygenVoice must be known before fullRun is derived");
});

test("the balance check in the server action is a courtesy, not the guard", () => {
  // ctx.credits.balance comes from the request-cached org context: two submissions read the same
  // figure and both pass. It stays for the friendly redirect, but the pipeline reservation is
  // what actually enforces the balance, so neither may be removed in favour of the other.
  const actions = src("app/(app)/creatives/actions.ts");
  assert.match(actions, /ctx\.credits\.balance </, "keep the fast friendly check in the action");
  assert.match(src("pipelines/static.ts"), /await reserveGenerationCredits\(/, "and keep the real check in the pipeline");
});
