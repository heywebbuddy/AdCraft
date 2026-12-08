import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { and, eq, sql } from "drizzle-orm";
import * as schema from "../../../packages/db/src/schema";

/**
 * v1.1: the A/B copy lab and competitor teardowns, end to end against a real (embedded)
 * database with no text model connected, so both run on their labelled samples:
 *  - a copy test stores the control and three challengers, free in sample mode;
 *  - picking a challenger rewrites the idea's copy and selects it; keeping A leaves it alone;
 *  - saving a challenger adds a new idea once, however often the button is pressed;
 *  - another workspace can neither read nor change any of it;
 *  - a teardown is saved for the brand and turns into a brief prefill.
 */
const client = new PGlite();
const database = drizzle(client, { schema });
const globalDb = globalThis as unknown as { __adcraftDb?: unknown; __adcraftReady?: Promise<void> };
const saved = { ...process.env };

before(async () => {
  await migrate(database, { migrationsFolder: fileURLToPath(new URL("../../../packages/db/drizzle", import.meta.url)) });
  globalDb.__adcraftDb = database;
  globalDb.__adcraftReady = Promise.resolve();
  for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY", "INNGEST_EVENT_KEY"]) delete process.env[k];
});
after(async () => {
  process.env = saved;
  await client.close();
  delete globalDb.__adcraftDb;
  delete globalDb.__adcraftReady;
});

async function workspace(slug: string) {
  const [user] = await database.insert(schema.users).values({ email: `${slug}@shop.example`, name: slug }).returning();
  const [org] = await database.insert(schema.organizations).values({ name: slug, slug }).returning();
  await database.insert(schema.creditLedger).values({ orgId: org!.id, delta: 10, reason: "adjustment" });
  const [brand] = await database.insert(schema.brands).values({ orgId: org!.id, name: `${slug} brand` }).returning();
  const [product] = await database.insert(schema.products).values({ orgId: org!.id, brandId: brand!.id, name: "Barrier Repair Cream", price: "$38" }).returning();
  const [project] = await database.insert(schema.projects).values({ orgId: org!.id, brandId: brand!.id, name: "Winter" }).returning();
  const [brief] = await database
    .insert(schema.briefs)
    .values({
      orgId: org!.id,
      projectId: project!.id,
      productId: product!.id,
      title: "Winter skin",
      data: { objective: "conversion", audience: "People with dry skin in winter.", offer: "Calm skin in seven days.", platforms: ["meta", "instagram"], formats: ["static"] },
    })
    .returning();
  const [concept] = await database
    .insert(schema.concepts)
    .values({
      orgId: org!.id,
      briefId: brief!.id,
      title: "Winter skin, sorted",
      kind: "static",
      data: { hook: "Winter skin, sorted.", angle: "problem/solution", headline: "Comfort that lasts all day", primaryText: "Ceramides and oat calm tight, flaky skin.", cta: "Shop now", visualDirection: "Soft daylight" },
    })
    .returning();
  return { user: user!, org: org!, brand: brand!, brief: brief!, concept: concept! };
}

const balance = async (orgId: string) =>
  (await database.select({ n: sql<number>`coalesce(sum(${schema.creditLedger.delta}), 0)::int` }).from(schema.creditLedger).where(eq(schema.creditLedger.orgId, orgId)))[0]!.n;

test("copy lab: run, pick a winner, save a challenger, all scoped to the workspace", async () => {
  const lab = await import("../src/server/copy-lab");
  const a = await workspace("copy-a");
  const b = await workspace("copy-b");

  const { testId, briefId } = await lab.runCopyTest({ orgId: a.org.id, userId: a.user.id, conceptId: a.concept.id, focus: "lean on the seven-day promise" });
  assert.equal(briefId, a.brief.id);
  const [row] = await database.select().from(schema.copyTests).where(eq(schema.copyTests.id, testId));
  assert.equal(row!.model, "sample");
  assert.equal(row!.data.challengers.length, lab.COPY_TEST_CHALLENGERS);
  assert.deepEqual(row!.data.challengers.map((c) => c.key), ["B", "C", "D"]);
  assert.equal(row!.data.control.headline, "Comfort that lasts all day", "the control is the idea's copy when the test ran");
  assert.equal(row!.data.focus, "lean on the seven-day promise");
  assert.ok(row!.data.limits.headline > 0, "limits come from the brief's platforms");
  for (const c of row!.data.challengers) assert.ok(c.headline.length <= row!.data.limits.headline);
  assert.equal(await balance(a.org.id), 10, "sample output is free");
  const [event] = await database.select().from(schema.generationEvents).where(and(eq(schema.generationEvents.orgId, a.org.id), eq(schema.generationEvents.status, "succeeded")));
  assert.equal(event!.meta?.copyTestId, testId, "the run is recorded as a generation event");

  // Another workspace cannot run on, decide or copy from this idea and test.
  await assert.rejects(lab.runCopyTest({ orgId: b.org.id, userId: b.user.id, conceptId: a.concept.id }), /not found/);
  await assert.rejects(lab.pickCopyWinner({ orgId: b.org.id, userId: b.user.id, testId, key: "B" }), /not found/);
  await assert.rejects(lab.saveChallengerAsConcept({ orgId: b.org.id, userId: b.user.id, testId, key: "C" }), /not found/);
  assert.equal(await lab.loadCopyLab(b.org.id, a.concept.id), null);

  // Unknown versions are refused.
  await assert.rejects(lab.pickCopyWinner({ orgId: a.org.id, userId: a.user.id, testId, key: "Z" }), /Pick one of the versions/);
  await assert.rejects(lab.saveChallengerAsConcept({ orgId: a.org.id, userId: a.user.id, testId, key: "A" }), /Only challengers/);

  // Picking B rewrites the idea's copy and selects it.
  const challengerB = row!.data.challengers[0]!;
  await lab.pickCopyWinner({ orgId: a.org.id, userId: a.user.id, testId, key: "B" });
  const [afterPick] = await database.select().from(schema.concepts).where(eq(schema.concepts.id, a.concept.id));
  assert.equal(afterPick!.status, "selected");
  assert.equal(afterPick!.data.headline, challengerB.headline);
  assert.equal(afterPick!.data.primaryText, challengerB.primaryText);
  assert.equal(afterPick!.data.visualDirection, "Soft daylight", "fields the lab does not write are kept");
  assert.equal((afterPick!.data as { copyLab?: { version: string } }).copyLab?.version, "B");
  const [decided] = await database.select().from(schema.copyTests).where(eq(schema.copyTests.id, testId));
  assert.equal(decided!.winnerKey, "B");
  assert.ok(decided!.decidedAt);

  // Keeping A afterwards marks the decision but leaves the copy the idea has now.
  await lab.pickCopyWinner({ orgId: a.org.id, userId: a.user.id, testId, key: "A" });
  const [afterKeep] = await database.select().from(schema.concepts).where(eq(schema.concepts.id, a.concept.id));
  assert.equal(afterKeep!.data.headline, challengerB.headline);

  // Saving C adds one new idea, however often it is pressed.
  const first = await lab.saveChallengerAsConcept({ orgId: a.org.id, userId: a.user.id, testId, key: "C" });
  const again = await lab.saveChallengerAsConcept({ orgId: a.org.id, userId: a.user.id, testId, key: "C" });
  assert.equal(first.conceptId, again.conceptId);
  const ideas = await database.select().from(schema.concepts).where(eq(schema.concepts.briefId, a.brief.id));
  assert.equal(ideas.length, 2);
  const created = ideas.find((c) => c.id === first.conceptId)!;
  assert.equal(created.status, "selected");
  assert.equal(created.data.headline, row!.data.challengers[1]!.headline);
  assert.match(created.title, /Winter skin, sorted · /);

  // The brief page badge reads the summary.
  const summary = await lab.copyLabSummary(a.org.id, [a.concept.id, first.conceptId]);
  assert.deepEqual(summary.get(a.concept.id), { tests: 1, winner: "A" });
  assert.equal(summary.has(first.conceptId), false);
});

test("copy lab is refused when the plan flag is off", async () => {
  const lab = await import("../src/server/copy-lab");
  const { setPlatformSetting } = await import("../src/server/platform-settings");
  const c = await workspace("copy-off");
  const off = { video: true, ugc: true, publishing: true, copyLab: false, teardown: true };
  await setPlatformSetting("planFeatures", { starter: off, studio: off, agency: off }, c.user.id);
  try {
    await assert.rejects(lab.runCopyTest({ orgId: c.org.id, userId: c.user.id, conceptId: c.concept.id }), /not enabled/);
  } finally {
    await database.delete(schema.platformSettings).where(eq(schema.platformSettings.key, "planFeatures"));
  }
});

test("teardown: validated, saved per brand, scoped, and turned into a brief prefill", async () => {
  const t = await import("../src/server/teardowns");
  const a = await workspace("tear-a");
  const b = await workspace("tear-b");

  assert.throws(() => t.parseTeardownInput({ adText: "too short" }), /at least/);
  assert.throws(() => t.parseTeardownInput({ adText: "x".repeat(t.AD_TEXT_MAX + 1) }), /up to/);
  assert.throws(() => t.parseTeardownInput({ adText: "A long enough competitor ad text here.", url: "not a url" }), /doesn't look right/);
  assert.equal(t.parseTeardownInput({ adText: "A long enough competitor ad text here.", url: "rival.example/offer" }).url, "https://rival.example/offer");
  assert.equal(t.parseTeardownInput({ adText: "A long enough competitor ad text here.", platform: "myspace" }).platform, undefined);

  const id = await t.runTeardown({
    orgId: a.org.id,
    userId: a.user.id,
    brandId: a.brand.id,
    competitor: "Rival Labs",
    platform: "tiktok",
    adText: "Tired of dry skin? Join 50,000 happy customers. Get 20% off your first order. Shop now.",
  });
  const row = await t.getTeardown(a.org.id, id);
  assert.ok(row);
  assert.equal(row!.brandId, a.brand.id);
  assert.equal(row!.model, "sample");
  assert.equal(row!.analysis.counterAngles.length, 3);
  assert.ok(t.overallScore(row!.analysis) >= 1 && t.overallScore(row!.analysis) <= 10);
  assert.equal(await balance(a.org.id), 10, "sample teardowns are free");

  assert.equal(await t.getTeardown(b.org.id, id), null, "another workspace cannot read it");
  assert.equal((await t.listTeardowns(b.org.id, null)).length, 0);
  assert.equal((await t.listTeardowns(a.org.id, a.brand.id)).length, 1);
  await assert.rejects(t.runTeardown({ orgId: b.org.id, userId: b.user.id, brandId: a.brand.id, adText: "A long enough competitor ad text here." }), /Pick a brand/);

  const prefill = await t.briefPrefillFromTeardown(a.org.id, id);
  assert.ok(prefill);
  assert.deepEqual(prefill!.platforms, ["tiktok"], "aimed where the competitor ad ran");
  assert.ok(prefill!.constraints.some((c) => /counter-angles/i.test(c)));
  assert.match(prefill!.note, /Rival Labs/);
  assert.equal(await t.briefPrefillFromTeardown(b.org.id, id), null);

  await t.linkTeardownBrief(b.org.id, id, a.brief.id);
  assert.equal((await t.getTeardown(a.org.id, id))!.briefId, null, "another workspace cannot link it");
  await t.linkTeardownBrief(a.org.id, id, a.brief.id);
  assert.equal((await t.getTeardown(a.org.id, id))!.briefId, a.brief.id);

  assert.equal(await t.deleteTeardown(b.org.id, b.user.id, id), false, "another workspace cannot delete it");
  assert.equal(await t.deleteTeardown(a.org.id, a.user.id, id), true);
  assert.equal(await t.getTeardown(a.org.id, id), null);
});
