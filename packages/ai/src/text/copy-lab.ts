import { z } from "zod";
import type { GenerationResult } from "../types";
import type { PlatformTextLimits } from "../concepts";
import { SAMPLE_MODEL } from "../anthropic";
import { connectedTextModel, generateStructuredText } from "./structured";

/**
 * A/B copy lab: one ad idea's copy is the control (A); the text model writes challengers
 * (B, C, D…), each pulling one different persuasion lever, and predicts how each will do.
 */

export const COPY_LAB_LEVERS = [
  "urgency",
  "social proof",
  "curiosity",
  "benefit-led",
  "loss aversion",
  "specificity",
  "objection handling",
  "identity",
] as const;

export const CopyChallengerSchema = z.object({
  lever: z.string().describe(`The one persuasion lever this version pulls, 1–3 words. Prefer: ${COPY_LAB_LEVERS.join(", ")}.`),
  hypothesis: z.string().describe("One sentence: what this version tests against the control and why it could beat it."),
  hook: z.string().describe("Scroll-stopping opening line for this version (the line on the image or the first spoken line)."),
  headline: z.string().describe("Ad headline. Must fit the headline limit."),
  primaryText: z.string().describe("Primary text (the body above the ad). Must fit the primary text limit."),
  description: z.string().describe("Short link description, or an empty string when the platforms have none."),
  cta: z.string().describe("Call to action button text, 1–3 words."),
  score: z.number().describe("Predicted strength for this audience and objective, 1 (weak) to 10 (excellent)."),
});

export const CopyLabSchema = z.object({
  controlScore: z.number().describe("Predicted strength of the control (version A), 1–10, on the same scale."),
  controlNote: z.string().describe("One sentence on the control's main strength or weakness."),
  challengers: z.array(CopyChallengerSchema).describe("The challenger versions, each with a different lever."),
  recommendation: z
    .string()
    .describe("Which version you would back and why, in one or two sentences. Call them A (control), B, C, D in order."),
});

export type CopyLabOutput = z.infer<typeof CopyLabSchema>;
export type CopyLabChallenger = z.infer<typeof CopyChallengerSchema>;

export type CopyLabRequest = {
  brand: { name: string; industry?: string; tone?: string[]; doSay?: string[]; dontSay?: string[]; tagline?: string };
  product?: { name: string; description?: string; price?: string };
  brief: { objective: string; audience: string; offer?: string; platforms: string[]; tone?: string; constraints?: string[] };
  control: { hook: string; headline: string; primaryText: string; description?: string; cta: string; angle?: string };
  /** Tightest limits across the brief's platforms; 0 means the field does not exist there. */
  limits: PlatformTextLimits;
  /** Optional direction from the user ("lean on the 30-day guarantee"). */
  focus?: string;
  /** How many challengers to write. */
  count: number;
};

const SYSTEM = `You are a direct-response copy chief running an A/B copy test for a paid-social ad. You receive the current copy (the control, version A) and write challengers that a media buyer could put live today.

Rules:
- Each challenger pulls exactly one persuasion lever, and every challenger uses a different lever. Name the lever.
- Keep the same product, promise and offer as the control. Change the framing, not the facts.
- Never invent product claims, prices, discounts, awards, statistics, reviews or testimonials that are not in the brief, brand kit or product details. Social proof must stay generic unless proof is given.
- Respect the character limits exactly. A limit of 0 means that field does not exist on these platforms: return an empty string for it.
- Match the brand voice. Use do-say phrases where natural; never use don't-say phrases. Follow every constraint.
- Score every version, the control included, on the same 1–10 scale for this audience and objective. Be honest: a challenger can score lower than the control.
- The hypothesis says what the version tests, in plain words a client would understand.`;

function list(label: string, items?: string[]): string | null {
  return items?.length ? `${label}: ${items.join("; ")}` : null;
}

function limitLine(name: string, n: number) {
  return `${name}: ${n > 0 ? `max ${n} characters` : "not used on these platforms (return an empty string)"}`;
}

export function copyLabPrompt(req: CopyLabRequest): string {
  const c = req.control;
  return [
    `BRAND: ${req.brand.name}${req.brand.industry ? ` (${req.brand.industry})` : ""}`,
    req.brand.tagline ? `Tagline: ${req.brand.tagline}` : null,
    list("Tone of voice", req.brief.tone ? [req.brief.tone] : req.brand.tone),
    list("Do say", req.brand.doSay),
    list("Don't say", req.brand.dontSay),
    req.product ? `PRODUCT: ${req.product.name}${req.product.price ? ` (${req.product.price})` : ""}${req.product.description ? ` — ${req.product.description}` : ""}` : null,
    ``,
    `BRIEF`,
    `Objective: ${req.brief.objective}`,
    `Audience: ${req.brief.audience}`,
    req.brief.offer ? `Offer / key message: ${req.brief.offer}` : null,
    `Platforms: ${req.brief.platforms.join(", ") || "meta"}`,
    list("Constraints", req.brief.constraints),
    ``,
    `CHARACTER LIMITS`,
    limitLine("headline", req.limits.headline),
    limitLine("primaryText", req.limits.primaryText),
    limitLine("description", req.limits.description),
    ``,
    `CONTROL (version A)${c.angle ? ` — angle: ${c.angle}` : ""}`,
    `hook: ${c.hook}`,
    `headline: ${c.headline}`,
    `primaryText: ${c.primaryText}`,
    `description: ${c.description ?? ""}`,
    `cta: ${c.cta}`,
    ``,
    req.focus ? `DIRECTION FROM THE TEAM: ${req.focus}` : null,
    `Write exactly ${req.count} challengers (versions ${Array.from({ length: req.count }, (_, i) => String.fromCharCode(66 + i)).join(", ")}).`,
  ]
    .filter((l): l is string => l !== null)
    .join("\n");
}

/** Cut to a limit at a word boundary (0 = field not used). */
export function fitCopy(text: string, max: number): string {
  const t = text.trim();
  if (max <= 0) return "";
  if (t.length <= max) return t;
  const cut = t.slice(0, Math.max(1, max - 1));
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:–-]+$/, "")}…`;
}

const clampScore = (n: number) => (Number.isFinite(n) ? Math.max(1, Math.min(10, Math.round(n * 10) / 10)) : 5);

/** Trim, enforce limits, clamp scores and keep exactly `count` challengers. */
export function tidyCopyLab(out: CopyLabOutput, req: Pick<CopyLabRequest, "limits" | "count" | "control">): CopyLabOutput {
  const challengers = out.challengers.slice(0, req.count).map((v) => ({
    lever: v.lever.trim().toLowerCase().slice(0, 40) || "variation",
    hypothesis: v.hypothesis.trim(),
    hook: v.hook.trim() || req.control.hook,
    headline: fitCopy(v.headline, req.limits.headline || 255),
    primaryText: fitCopy(v.primaryText, req.limits.primaryText || 2000),
    description: req.limits.description > 0 ? fitCopy(v.description, req.limits.description) : "",
    cta: v.cta.trim().slice(0, 30) || req.control.cta,
    score: clampScore(v.score),
  }));
  return {
    controlScore: clampScore(out.controlScore),
    controlNote: out.controlNote.trim(),
    challengers,
    recommendation: out.recommendation.trim(),
  };
}

/** Labelled sample output when no text model is connected: deterministic, uses only given facts. */
export function sampleCopyLab(req: CopyLabRequest): GenerationResult<CopyLabOutput> {
  const c = req.control;
  const subject = req.product?.name ?? req.brand.name;
  const offer = req.brief.offer?.trim();
  const firstSentence = (s: string) => (s.match(/^[^.!?]+[.!?]?/)?.[0] ?? s).trim();
  const templates: CopyLabChallenger[] = [
    {
      lever: "curiosity",
      hypothesis: "Opening a question instead of stating the benefit may earn more clicks from people who scroll past claims.",
      hook: `The part of ${subject} nobody mentions first.`,
      headline: `What makes ${subject} different?`,
      primaryText: `${firstSentence(c.primaryText)} Here's the part most people miss until they try it.`,
      description: c.description ?? "",
      cta: "Learn more",
      score: 6.8,
    },
    {
      lever: "benefit-led",
      hypothesis: "Leading with the outcome the audience wants, before the product, may lift conversion for colder audiences.",
      hook: offer ? firstSentence(offer) : c.hook,
      headline: offer ? firstSentence(offer) : c.headline,
      primaryText:
        offer && firstSentence(offer).toLowerCase() !== firstSentence(c.primaryText).toLowerCase()
          ? `${firstSentence(offer)} ${firstSentence(c.primaryText)}`
          : `${firstSentence(c.primaryText)} Feel the difference from the first use.`,
      description: c.description ?? "",
      cta: c.cta,
      score: 7.2,
    },
    {
      lever: "specificity",
      hypothesis: "A tighter, more concrete version may read faster in feed and keep attention on the one promise.",
      hook: firstSentence(c.hook),
      headline: c.headline.split(/[—:–-]/)[0]!.trim() || c.headline,
      primaryText: firstSentence(c.primaryText),
      description: c.description ?? "",
      cta: c.cta,
      score: 6.4,
    },
    {
      lever: "identity",
      hypothesis: "Speaking to who the buyer is, not what the product does, may build affinity with the core audience.",
      hook: `Made for people who expect more from ${req.brand.name}.`,
      headline: `For people who notice the difference`,
      primaryText: `${firstSentence(c.primaryText)} If that sounds like you, ${subject} was made with you in mind.`,
      description: c.description ?? "",
      cta: c.cta,
      score: 6.1,
    },
  ];
  const challengers = templates.slice(0, Math.max(1, Math.min(req.count, templates.length)));
  const best = challengers.reduce((top, v, i) => (v.score > challengers[top]!.score ? i : top), 0);
  const output = tidyCopyLab(
    {
      controlScore: 6.5,
      controlNote: "Sample assessment: a clear promise; the opening line could work harder to stop the scroll.",
      challengers,
      recommendation: `Sample output — connect a text model for real challengers and scores. On these samples, ${String.fromCharCode(66 + best)} (${challengers[best]!.lever}) is the one to test first.`,
    },
    req,
  );
  return { output, usage: { provider: "anthropic", model: SAMPLE_MODEL, durationMs: 0 } };
}

/** Run the copy lab on the default (or preferred) connected text model; samples when none is connected. */
export async function generateCopyLabWith(req: CopyLabRequest, modelId?: string): Promise<GenerationResult<CopyLabOutput>> {
  const spec = connectedTextModel(modelId);
  if (!spec) return sampleCopyLab(req);
  const result = await generateStructuredText(
    { name: "copy_lab", system: SYSTEM, prompt: copyLabPrompt(req), schema: CopyLabSchema, effort: "low", maxTokens: 8_000 },
    spec,
  );
  return { output: tidyCopyLab(result.output, req), usage: result.usage };
}
