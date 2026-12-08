import "server-only";
import { and, desc, eq } from "drizzle-orm";
import {
  db,
  dbReady,
  brandKits,
  brands,
  briefs,
  concepts,
  copyTests,
  generationEvents,
  products,
  projects,
  type ConceptData,
  type CopyChallenger,
  type CopyTestData,
  type CopyVersion,
} from "@adcraft/db";
import { SAMPLE_MODEL, connectedTextModel, generateCopyLabWith, type CopyLabRequest } from "@adcraft/ai";
import { limitsFor } from "@/pipelines/concepts";
import { getCatalog } from "./model-catalog";
import { CREDIT_COSTS, currentSubscription } from "./billing";
import { planAllows } from "./platform-settings";
import { refundGenerationCredits, reserveGenerationCredits } from "./generation-credits";
import { assertGenerationAllowed } from "./guardrails";
import { logAudit } from "./audit";
import type { StoredBriefData } from "./briefs";

/**
 * A/B copy lab (v1.1). One idea's copy is the control (A); the workspace's text model writes
 * challengers (B, C, D), each pulling a different lever, with predicted scores. Picking a winner
 * writes that copy back to the idea, so "Make the ad" uses it; any challenger can also be saved
 * as a new idea in the same brief, ready for a real split test.
 */

export const COPY_TEST_CHALLENGERS = 3;
export const CONTROL_KEY = "A";

/** What the lab writes onto an idea's stored data when a test changes it. */
export type ConceptCopyLabMark = { testId: string; version: string; at: string; from?: string };
export type ConceptWithLab = ConceptData & { platformFit?: string[]; copyLab?: ConceptCopyLabMark };

export class CopyLabError extends Error {
  constructor(message: string, readonly code: "not_found" | "plan" | "credits" | "provider" | "invalid") {
    super(message);
    this.name = "CopyLabError";
  }
}

/** Tightest copy limits across every placement of the brief's platforms (0 = no such field). */
export function tightestLimits(platforms: string[]): CopyTestData["limits"] {
  const per = Object.values(limitsFor(platforms));
  if (per.length === 0) return { headline: 40, primaryText: 125, description: 30 };
  const min = (field: keyof CopyTestData["limits"]) => {
    const values = per.map((l) => l[field]).filter((n) => n > 0);
    return values.length ? Math.min(...values) : 0;
  };
  return { headline: min("headline"), primaryText: min("primaryText"), description: min("description") };
}

export function controlFrom(data: ConceptData): CopyVersion {
  return {
    hook: data.hook ?? "",
    headline: data.headline ?? "",
    primaryText: data.primaryText ?? "",
    description: data.description || undefined,
    cta: data.cta ?? "",
  };
}

export type CopyLabView = {
  concept: typeof concepts.$inferSelect & { data: ConceptWithLab };
  brief: { id: string; title: string; data: StoredBriefData };
  limits: CopyTestData["limits"];
  tests: Array<typeof copyTests.$inferSelect>;
};

export async function loadCopyLab(orgId: string, conceptId: string): Promise<CopyLabView | null> {
  await dbReady;
  const [row] = await db
    .select({ concept: concepts, brief: briefs })
    .from(concepts)
    .innerJoin(briefs, eq(briefs.id, concepts.briefId))
    .where(and(eq(concepts.id, conceptId), eq(concepts.orgId, orgId)))
    .limit(1);
  if (!row) return null;
  const tests = await db
    .select()
    .from(copyTests)
    .where(and(eq(copyTests.orgId, orgId), eq(copyTests.conceptId, conceptId)))
    .orderBy(desc(copyTests.createdAt), desc(copyTests.id));
  const data = row.brief.data as StoredBriefData;
  return {
    concept: row.concept as CopyLabView["concept"],
    brief: { id: row.brief.id, title: row.brief.title, data },
    limits: tightestLimits(data.platforms),
    tests,
  };
}

/** Per-concept summary for the brief page badges: latest test and its winner. */
export async function copyLabSummary(orgId: string, conceptIds: string[]): Promise<Map<string, { tests: number; winner: string | null }>> {
  const out = new Map<string, { tests: number; winner: string | null }>();
  if (conceptIds.length === 0) return out;
  await dbReady;
  const rows = await db
    .select({ conceptId: copyTests.conceptId, winnerKey: copyTests.winnerKey, createdAt: copyTests.createdAt })
    .from(copyTests)
    .where(eq(copyTests.orgId, orgId))
    .orderBy(desc(copyTests.createdAt));
  const wanted = new Set(conceptIds);
  for (const r of rows) {
    if (!wanted.has(r.conceptId)) continue;
    const prev = out.get(r.conceptId);
    if (prev) prev.tests += 1;
    else out.set(r.conceptId, { tests: 1, winner: r.winnerKey });
  }
  return out;
}

export async function copyLabEnabled(orgId: string): Promise<boolean> {
  const sub = await currentSubscription(orgId);
  return planAllows(sub?.plan, "copyLab");
}

/**
 * Write a new set of challengers for an idea. Credits are reserved before the call and refunded
 * when it fails; labelled sample output (no text model connected) is free.
 */
export async function runCopyTest(input: { orgId: string; userId: string; conceptId: string; focus?: string }): Promise<{ testId: string; briefId: string }> {
  await dbReady;
  if (!(await copyLabEnabled(input.orgId))) throw new CopyLabError("The A/B copy lab is not enabled for this plan.", "plan");
  const [row] = await db
    .select({ concept: concepts, brief: briefs, brand: brands, product: products })
    .from(concepts)
    .innerJoin(briefs, eq(briefs.id, concepts.briefId))
    .innerJoin(projects, eq(projects.id, briefs.projectId))
    .innerJoin(brands, eq(brands.id, projects.brandId))
    .leftJoin(products, eq(products.id, briefs.productId))
    .where(and(eq(concepts.id, input.conceptId), eq(concepts.orgId, input.orgId)))
    .limit(1);
  if (!row) throw new CopyLabError("That idea was not found in this workspace.", "not_found");
  const [kit] = await db
    .select()
    .from(brandKits)
    .where(and(eq(brandKits.brandId, row.brand.id), eq(brandKits.isActive, true)))
    .orderBy(desc(brandKits.version))
    .limit(1);

  const briefData = row.brief.data as StoredBriefData;
  const conceptData = row.concept.data as ConceptWithLab;
  const limits = tightestLimits(briefData.platforms);
  const control = controlFrom(conceptData);
  if (!control.headline && !control.primaryText) throw new CopyLabError("This idea has no copy to test yet.", "invalid");
  const focus = input.focus?.trim().slice(0, 240) || undefined;

  await getCatalog();
  const spec = connectedTextModel();
  const credits = spec ? CREDIT_COSTS.copyTest : 0;
  const [event] = await db
    .insert(generationEvents)
    .values({
      orgId: input.orgId,
      userId: input.userId,
      briefId: row.brief.id,
      capability: "text",
      provider: spec?.provider ?? "anthropic",
      model: spec?.id ?? SAMPLE_MODEL,
      status: "started",
      credits,
      meta: { label: `${row.concept.title} · A/B copy`, detail: `${COPY_TEST_CHALLENGERS} challengers`, feature: "copy-lab", conceptId: row.concept.id },
    })
    .returning({ id: generationEvents.id });
  const eventId = event!.id;
  const startedAt = Date.now();
  try {
    if (credits > 0) await reserveGenerationCredits(input.orgId, credits, eventId);
    else await assertGenerationAllowed(input.orgId, "copy-lab");
  } catch (err) {
    await db.update(generationEvents).set({ status: "canceled", error: (err as Error).message.slice(0, 500) }).where(eq(generationEvents.id, eventId));
    throw err;
  }

  const request: CopyLabRequest = {
    brand: {
      name: row.brand.name,
      industry: row.brand.industry ?? undefined,
      tone: kit?.data.voice?.tone,
      doSay: kit?.data.voice?.doSay,
      dontSay: kit?.data.voice?.dontSay,
      tagline: kit?.data.tagline,
    },
    product: row.product ? { name: row.product.name, description: row.product.description ?? undefined, price: row.product.price ?? undefined } : undefined,
    brief: {
      objective: briefData.objective,
      audience: briefData.audience,
      offer: briefData.offer,
      platforms: briefData.platforms,
      tone: briefData.tone,
      constraints: briefData.constraints,
    },
    control: { ...control, angle: conceptData.angle },
    limits,
    focus,
    count: COPY_TEST_CHALLENGERS,
  };

  try {
    const { output, usage } = await generateCopyLabWith(request, spec?.id);
    const data: CopyTestData = {
      control: { ...control, score: output.controlScore, note: output.controlNote },
      challengers: output.challengers.map(
        (c, i): CopyChallenger => ({
          key: String.fromCharCode(66 + i),
          lever: c.lever,
          hypothesis: c.hypothesis,
          hook: c.hook,
          headline: c.headline,
          primaryText: c.primaryText,
          description: c.description || undefined,
          cta: c.cta,
          score: c.score,
        }),
      ),
      recommendation: output.recommendation,
      focus,
      limits,
    };
    const testId = await db.transaction(async (tx) => {
      const [test] = await tx
        .insert(copyTests)
        .values({ orgId: input.orgId, conceptId: row.concept.id, createdBy: input.userId, data, model: usage.model })
        .returning({ id: copyTests.id });
      await tx
        .update(generationEvents)
        .set({
          status: "succeeded",
          model: usage.model,
          inputTokens: usage.inputTokens ?? 0,
          outputTokens: usage.outputTokens ?? 0,
          durationMs: Date.now() - startedAt,
          costUsd: (usage.costUsd ?? 0).toFixed(6),
          meta: { label: `${row.concept.title} · A/B copy`, detail: `${data.challengers.length} challengers`, feature: "copy-lab", conceptId: row.concept.id, copyTestId: test!.id },
        })
        .where(eq(generationEvents.id, eventId));
      return test!.id;
    });
    return { testId, briefId: row.brief.id };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db
      .update(generationEvents)
      .set({ status: "failed", error: message.slice(0, 2000), durationMs: Date.now() - startedAt })
      .where(eq(generationEvents.id, eventId));
    if (credits > 0) await refundGenerationCredits(input.orgId, eventId);
    throw new CopyLabError(`The writing model could not finish: ${message.slice(0, 160)}`, "provider");
  }
}

async function loadTest(orgId: string, testId: string) {
  await dbReady;
  const [row] = await db
    .select({ test: copyTests, concept: concepts })
    .from(copyTests)
    .innerJoin(concepts, eq(concepts.id, copyTests.conceptId))
    .where(and(eq(copyTests.id, testId), eq(copyTests.orgId, orgId)))
    .limit(1);
  return row ?? null;
}

/** The version a key names: "A" is the control, anything else a challenger. */
export function versionFor(data: CopyTestData, key: string): (CopyVersion & { lever?: string }) | null {
  if (key === CONTROL_KEY) return data.control;
  return data.challengers.find((c) => c.key === key) ?? null;
}

/**
 * Pick the winning version. A challenger's copy replaces the idea's copy (the old copy stays in
 * the test as its control); keeping "A" leaves the idea as it is. The idea is selected, so
 * "Make the ad" is one click away.
 */
export async function pickCopyWinner(input: { orgId: string; userId: string; testId: string; key: string }): Promise<{ briefId: string; conceptId: string }> {
  const row = await loadTest(input.orgId, input.testId);
  if (!row) throw new CopyLabError("That test was not found in this workspace.", "not_found");
  const version = versionFor(row.test.data, input.key);
  if (!version) throw new CopyLabError("Pick one of the versions in this test.", "invalid");
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx
      .update(copyTests)
      .set({ winnerKey: input.key, decidedAt: now, decidedBy: input.userId })
      .where(and(eq(copyTests.id, row.test.id), eq(copyTests.orgId, input.orgId)));
    const current = row.concept.data as ConceptWithLab;
    const mark: ConceptCopyLabMark = { testId: row.test.id, version: input.key, at: now.toISOString() };
    const data: ConceptWithLab =
      input.key === CONTROL_KEY
        ? { ...current, copyLab: mark }
        : {
            ...current,
            hook: version.hook || current.hook,
            headline: version.headline,
            primaryText: version.primaryText,
            description: version.description || undefined,
            cta: version.cta,
            copyLab: mark,
          };
    await tx
      .update(concepts)
      .set({ data, status: "selected" })
      .where(and(eq(concepts.id, row.concept.id), eq(concepts.orgId, input.orgId)));
  });
  await logAudit(input.orgId, input.userId, "copy_test.winner_picked", "concept", row.concept.id, { testId: row.test.id, version: input.key });
  return { briefId: row.concept.briefId, conceptId: row.concept.id };
}

/** Save a challenger as a new, selected idea in the same brief, so both can become ads. */
export async function saveChallengerAsConcept(input: { orgId: string; userId: string; testId: string; key: string }): Promise<{ briefId: string; conceptId: string }> {
  const row = await loadTest(input.orgId, input.testId);
  if (!row) throw new CopyLabError("That test was not found in this workspace.", "not_found");
  const data = row.test.data;
  const index = data.challengers.findIndex((c) => c.key === input.key);
  const challenger = data.challengers[index];
  if (!challenger) throw new CopyLabError("Only challengers (B, C, D) can be saved as new ideas.", "invalid");
  if (challenger.savedConceptId) {
    const [existing] = await db
      .select({ id: concepts.id })
      .from(concepts)
      .where(and(eq(concepts.id, challenger.savedConceptId), eq(concepts.orgId, input.orgId)))
      .limit(1);
    if (existing) return { briefId: row.concept.briefId, conceptId: existing.id };
  }
  const source = row.concept.data as ConceptWithLab;
  const lever = challenger.lever.replace(/(^|\s)([a-z])/g, (_, s: string, c: string) => s + c.toUpperCase());
  const conceptData: ConceptWithLab = {
    ...source,
    hook: challenger.hook || source.hook,
    headline: challenger.headline,
    primaryText: challenger.primaryText,
    description: challenger.description || undefined,
    cta: challenger.cta,
    copyLab: { testId: row.test.id, version: challenger.key, at: new Date().toISOString(), from: row.concept.id },
  };
  const conceptId = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(concepts)
      .values({
        orgId: input.orgId,
        briefId: row.concept.briefId,
        title: `${row.concept.title} · ${lever}`.slice(0, 200),
        kind: row.concept.kind,
        status: "selected",
        model: row.test.model,
        data: conceptData,
      })
      .returning({ id: concepts.id });
    const challengers = data.challengers.map((c, i) => (i === index ? { ...c, savedConceptId: created!.id } : c));
    await tx
      .update(copyTests)
      .set({ data: { ...data, challengers } })
      .where(and(eq(copyTests.id, row.test.id), eq(copyTests.orgId, input.orgId)));
    return created!.id;
  });
  await logAudit(input.orgId, input.userId, "copy_test.challenger_saved", "concept", conceptId, { testId: row.test.id, version: challenger.key, from: row.concept.id });
  return { briefId: row.concept.briefId, conceptId };
}
