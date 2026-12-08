import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { id, timestamps } from "./_shared";
import { organizations } from "./orgs";
import { users } from "./auth";
import { brands } from "./brands";
import { briefs, concepts } from "./creative";

// Release 1.1: the A/B copy lab and competitor ad teardowns.

/** One version of an ad's copy. The control (A) is the idea as it was when the test ran. */
export type CopyVersion = {
  hook: string;
  headline: string;
  primaryText: string;
  description?: string;
  cta: string;
};

/** A challenger written by the text model, with the lever it pulls and its predicted strength. */
export type CopyChallenger = CopyVersion & {
  /** "B", "C", "D"… The control is always "A". */
  key: string;
  /** The one persuasion lever this version tests ("urgency", "social proof"…). */
  lever: string;
  /** What this version tests against the control and why it could win. */
  hypothesis: string;
  /** Predicted strength, 1–10. */
  score: number;
  /** Set when the challenger was saved as a new idea in the same brief. */
  savedConceptId?: string;
};

export type CopyTestData = {
  control: CopyVersion & { score: number; note: string };
  challengers: CopyChallenger[];
  /** The model's own pick, in a sentence or two. */
  recommendation: string;
  /** Optional direction the user gave the challengers ("lean on the 30-day guarantee"). */
  focus?: string;
  /** Tightest copy limits across the brief's platforms when the test ran (0 = no such field). */
  limits: { headline: number; primaryText: number; description: number };
};

/**
 * A/B copy tests on one idea (concept). Each run stores the control and its challengers; the
 * team picks a winner, which is written back to the concept, or saves a challenger as a new idea.
 */
export const copyTests = pgTable(
  "copy_tests",
  {
    id: id(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    conceptId: uuid("concept_id").notNull().references(() => concepts.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    data: jsonb("data").$type<CopyTestData>().notNull(),
    model: text("model"),
    /** "A" (control kept) or a challenger key once the team has decided. */
    winnerKey: text("winner_key"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [index("copy_tests_concept_idx").on(t.conceptId, t.createdAt), index("copy_tests_org_idx").on(t.orgId)],
);

/** Scores out of 10 for the five parts of an ad a teardown grades. */
export type TeardownScores = { hook: number; clarity: number; offer: number; proof: number; cta: number };

export type TeardownAnalysis = {
  summary: string;
  hook: { text: string; type: string };
  angle: string;
  offer: string;
  cta: string;
  audience: string;
  emotionalTriggers: string[];
  proof: string[];
  scores: TeardownScores;
  strengths: string[];
  weaknesses: string[];
  counterAngles: Array<{ angle: string; hook: string; headline: string; why: string }>;
  counterBrief: {
    title: string;
    objective: string;
    audience: string;
    offer: string;
    keyMessage: string;
    tone: string;
    constraints: string[];
  };
};

/** What was read from the landing page, when the user gave one. */
export type TeardownLanding = { url: string; title?: string; description?: string; excerpt?: string; error?: string };

/**
 * A competitor ad, pulled apart by the text model: anatomy, scorecard, weak spots and
 * counter-angles for the workspace's own brand. Turns into a pre-filled brief in one click.
 */
export const adTeardowns = pgTable(
  "ad_teardowns",
  {
    id: id(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    brandId: uuid("brand_id").references(() => brands.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    /** Who ran the ad, as the user typed it. */
    competitor: text("competitor"),
    /** meta | instagram | tiktok | google | youtube | other */
    platform: text("platform"),
    adText: text("ad_text").notNull(),
    landing: jsonb("landing").$type<TeardownLanding>(),
    analysis: jsonb("analysis").$type<TeardownAnalysis>().notNull(),
    model: text("model"),
    /** The last brief written from this teardown, if any. */
    briefId: uuid("brief_id").references(() => briefs.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [index("ad_teardowns_org_created_idx").on(t.orgId, t.createdAt), index("ad_teardowns_brand_idx").on(t.brandId)],
);
