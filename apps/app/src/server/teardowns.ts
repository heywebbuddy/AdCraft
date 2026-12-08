import "server-only";
import { and, desc, eq } from "drizzle-orm";
import {
  db,
  dbReady,
  adTeardowns,
  brandKits,
  brands,
  generationEvents,
  products,
  type TeardownAnalysis,
  type TeardownLanding,
} from "@adcraft/db";
import { SAMPLE_MODEL, connectedTextModel, generateTeardownWith, teardownOverall } from "@adcraft/ai";
import { landingFromHtml } from "@/lib/landing-text";
import { PLATFORMS } from "@/lib/brief-fields";
import { getCatalog } from "./model-catalog";
import { CREDIT_COSTS, currentSubscription } from "./billing";
import { planAllows } from "./platform-settings";
import { refundGenerationCredits, reserveGenerationCredits } from "./generation-credits";
import { assertGenerationAllowed } from "./guardrails";
import { BlockedUrlError, safeText } from "./net";
import { UA } from "./product-import";
import { logAudit } from "./audit";

/**
 * Competitor ad teardowns (v1.1). A pasted competitor ad (and, optionally, its landing page) is
 * analysed by the workspace's text model: anatomy, scorecard, weak spots, three counter-angles
 * and a counter-brief that pre-fills /briefs/new.
 */

export const TEARDOWN_PLATFORMS = [...PLATFORMS.map((p) => ({ id: p.id, label: p.label })), { id: "other", label: "Other" }] as const;
export const AD_TEXT_MIN = 20;
export const AD_TEXT_MAX = 6_000;

export class TeardownError extends Error {
  constructor(message: string, readonly code: "plan" | "invalid" | "provider" | "not_found") {
    super(message);
    this.name = "TeardownError";
  }
}

export type TeardownRow = typeof adTeardowns.$inferSelect;

export async function teardownEnabled(orgId: string): Promise<boolean> {
  const sub = await currentSubscription(orgId);
  return planAllows(sub?.plan, "teardown");
}

/** Teardowns for the current brand (or the whole workspace), newest first. */
export async function listTeardowns(orgId: string, brandId: string | null): Promise<TeardownRow[]> {
  await dbReady;
  return db
    .select()
    .from(adTeardowns)
    .where(brandId ? and(eq(adTeardowns.orgId, orgId), eq(adTeardowns.brandId, brandId)) : eq(adTeardowns.orgId, orgId))
    .orderBy(desc(adTeardowns.createdAt))
    .limit(100);
}

export async function getTeardown(orgId: string, id: string): Promise<TeardownRow | null> {
  await dbReady;
  const [row] = await db.select().from(adTeardowns).where(and(eq(adTeardowns.id, id), eq(adTeardowns.orgId, orgId))).limit(1);
  return row ?? null;
}

export function overallScore(analysis: TeardownAnalysis): number {
  return teardownOverall(analysis.scores);
}

/** Read the landing page through the SSRF-safe fetcher. Never throws: a failure is recorded. */
export async function readLanding(url: string): Promise<TeardownLanding> {
  try {
    const page = await safeText(url, { headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml" }, timeoutMs: 12_000, maxBytes: 3 * 1024 * 1024 });
    if (!page.ok) return { url: page.url.toString(), error: `The page answered ${page.status}.` };
    return { url: page.url.toString(), ...landingFromHtml(page.text) };
  } catch (err) {
    return { url, error: err instanceof BlockedUrlError ? err.message : "The page could not be read." };
  }
}

/** Validate the form fields. Throws TeardownError with a message for the form. */
export function parseTeardownInput(input: { adText: string; competitor?: string; platform?: string; url?: string }) {
  const adText = input.adText.replace(/\r\n/g, "\n").trim();
  if (adText.length < AD_TEXT_MIN) throw new TeardownError(`Paste the competitor ad's copy (at least ${AD_TEXT_MIN} characters).`, "invalid");
  if (adText.length > AD_TEXT_MAX) throw new TeardownError(`That is longer than an ad. Paste up to ${AD_TEXT_MAX.toLocaleString("en-US")} characters.`, "invalid");
  const platform = TEARDOWN_PLATFORMS.some((p) => p.id === input.platform) ? input.platform : undefined;
  let url: string | undefined;
  const rawUrl = input.url?.trim();
  if (rawUrl) {
    const withScheme = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    try {
      const u = new URL(withScheme);
      if (!/^https?:$/.test(u.protocol) || !u.hostname.includes(".")) throw new Error("bad");
      url = u.toString();
    } catch {
      throw new TeardownError("That landing page address doesn't look right. Leave it blank or paste a full https:// link.", "invalid");
    }
  }
  return { adText, competitor: input.competitor?.trim().slice(0, 80) || undefined, platform, url };
}

/**
 * Run one teardown and save it. Credits are reserved up front and refunded on failure; labelled
 * sample output (no text model connected) is free.
 */
export async function runTeardown(input: {
  orgId: string;
  userId: string;
  brandId: string;
  adText: string;
  competitor?: string;
  platform?: string;
  url?: string;
}): Promise<string> {
  await dbReady;
  if (!(await teardownEnabled(input.orgId))) throw new TeardownError("Competitor ad teardowns are not enabled for this plan.", "plan");
  const fields = parseTeardownInput(input);
  const [brand] = await db.select().from(brands).where(and(eq(brands.id, input.brandId), eq(brands.orgId, input.orgId))).limit(1);
  if (!brand) throw new TeardownError("Pick a brand first.", "not_found");
  const [kit] = await db
    .select()
    .from(brandKits)
    .where(and(eq(brandKits.brandId, brand.id), eq(brandKits.isActive, true)))
    .orderBy(desc(brandKits.version))
    .limit(1);
  const catalog = await db
    .select({ name: products.name, description: products.description, price: products.price })
    .from(products)
    .where(and(eq(products.orgId, input.orgId), eq(products.brandId, brand.id)))
    .orderBy(products.name)
    .limit(12);

  await getCatalog();
  const spec = connectedTextModel();
  const credits = spec ? CREDIT_COSTS.teardown : 0;
  const label = `Teardown · ${fields.competitor ?? "competitor ad"}`;
  const [event] = await db
    .insert(generationEvents)
    .values({
      orgId: input.orgId,
      userId: input.userId,
      capability: "text",
      provider: spec?.provider ?? "anthropic",
      model: spec?.id ?? SAMPLE_MODEL,
      status: "started",
      credits,
      meta: { label, detail: fields.url ? "ad copy and landing page" : "ad copy", feature: "teardown" },
    })
    .returning({ id: generationEvents.id });
  const eventId = event!.id;
  try {
    if (credits > 0) await reserveGenerationCredits(input.orgId, credits, eventId);
    else await assertGenerationAllowed(input.orgId, "teardown");
  } catch (err) {
    await db.update(generationEvents).set({ status: "canceled", error: (err as Error).message.slice(0, 500) }).where(eq(generationEvents.id, eventId));
    throw err;
  }

  const startedAt = Date.now();
  try {
    const landing = fields.url ? await readLanding(fields.url) : undefined;
    const { output, usage } = await generateTeardownWith(
      {
        brand: {
          name: brand.name,
          industry: brand.industry ?? undefined,
          website: brand.website ?? undefined,
          tagline: kit?.data.tagline,
          tone: kit?.data.voice?.tone,
          doSay: kit?.data.voice?.doSay,
          dontSay: kit?.data.voice?.dontSay,
        },
        products: catalog.map((p) => ({ name: p.name, description: p.description ?? undefined, price: p.price ?? undefined })),
        competitor: fields.competitor,
        platform: fields.platform,
        adText: fields.adText,
        landing: landing && !landing.error ? { url: landing.url, title: landing.title, description: landing.description, excerpt: landing.excerpt } : undefined,
      },
      spec?.id,
    );
    const analysis: TeardownAnalysis = output;
    const id = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(adTeardowns)
        .values({
          orgId: input.orgId,
          brandId: brand.id,
          createdBy: input.userId,
          competitor: fields.competitor ?? null,
          platform: fields.platform ?? null,
          adText: fields.adText,
          landing: landing ?? null,
          analysis,
          model: usage.model,
        })
        .returning({ id: adTeardowns.id });
      await tx
        .update(generationEvents)
        .set({
          status: "succeeded",
          model: usage.model,
          inputTokens: usage.inputTokens ?? 0,
          outputTokens: usage.outputTokens ?? 0,
          durationMs: Date.now() - startedAt,
          costUsd: (usage.costUsd ?? 0).toFixed(6),
          meta: { label, detail: fields.url ? "ad copy and landing page" : "ad copy", feature: "teardown", teardownId: row!.id },
        })
        .where(eq(generationEvents.id, eventId));
      return row!.id;
    });
    await logAudit(input.orgId, input.userId, "teardown.created", "ad_teardown", id, { competitor: fields.competitor ?? null, model: usage.model });
    return id;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db
      .update(generationEvents)
      .set({ status: "failed", error: message.slice(0, 2000), durationMs: Date.now() - startedAt })
      .where(eq(generationEvents.id, eventId));
    if (credits > 0) await refundGenerationCredits(input.orgId, eventId);
    throw new TeardownError(`The analysis could not finish: ${message.slice(0, 160)}. No credits were charged.`, "provider");
  }
}

export async function deleteTeardown(orgId: string, userId: string, id: string): Promise<boolean> {
  await dbReady;
  const rows = await db.delete(adTeardowns).where(and(eq(adTeardowns.id, id), eq(adTeardowns.orgId, orgId))).returning({ id: adTeardowns.id });
  if (rows.length) await logAudit(orgId, userId, "teardown.deleted", "ad_teardown", id);
  return rows.length > 0;
}

const BRIEF_PLATFORM_IDS = new Set<string>(PLATFORMS.map((p) => p.id));

/**
 * Prefill for /briefs/new?teardown=<id>: the counter-brief, aimed at the platforms the
 * competitor ad ran on, with the counter-angles carried in as constraints for the ideas.
 */
export async function briefPrefillFromTeardown(orgId: string, id: string): Promise<{ title: string; productId: string | null; objective: string; audience: string; offer: string; platforms: string[]; formats: string[]; tone: string; constraints: string[]; note: string } | null> {
  const row = await getTeardown(orgId, id);
  if (!row) return null;
  const b = row.analysis.counterBrief;
  const platform = row.platform && BRIEF_PLATFORM_IDS.has(row.platform) ? row.platform : null;
  const platforms = platform ? (platform === "meta" ? ["meta", "instagram"] : [platform]) : ["meta", "instagram"];
  const angles = row.analysis.counterAngles.map((a) => a.angle).filter(Boolean);
  return {
    title: b.title || `Counter-campaign${row.competitor ? ` vs ${row.competitor}` : ""}`,
    productId: null,
    objective: b.objective,
    audience: b.audience,
    offer: [b.offer, b.keyMessage].filter(Boolean).join(" — "),
    platforms,
    formats: ["static"],
    tone: b.tone,
    constraints: [
      ...b.constraints,
      ...(angles.length ? [`Explore these counter-angles: ${angles.join("; ")}.`] : []),
    ],
    note: `Counter-brief from your teardown of ${row.competitor ? `“${row.competitor}”` : "a competitor ad"}. The ideas will go after its weak spots; your ads never name the competitor.`,
  };
}

/** Remember which brief a teardown became (shown on the teardown page). */
export async function linkTeardownBrief(orgId: string, teardownId: string, briefId: string): Promise<void> {
  await dbReady;
  await db.update(adTeardowns).set({ briefId }).where(and(eq(adTeardowns.id, teardownId), eq(adTeardowns.orgId, orgId)));
}
