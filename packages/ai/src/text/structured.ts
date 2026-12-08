import { z } from "zod";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { GenerationResult } from "../types";
import { apiModelName, defaultModel, getModel, listModels, type ModelSpec } from "../models";
import { estimateCostUsd, isAnthropicConfigured } from "../anthropic";
import { isOpenAIChatConfigured } from "./openai-chat";

/**
 * One structured text request (system + user prompt -> JSON matching a Zod schema) on whichever
 * text model the catalog points at. Shared by the copy lab and the ad teardown; the same shape
 * as the brief assistant, so switching the default text model in Admin -> Models changes nothing
 * else: Claude through the Anthropic SDK, anything else through an OpenAI-compatible endpoint.
 */
export type StructuredTextRequest<S extends z.ZodType> = {
  /** Short name for the OpenAI json_schema field ("copy_lab"). */
  name: string;
  system: string;
  prompt: string;
  schema: S;
  effort?: "low" | "medium" | "high";
  maxTokens?: number;
};

export function isTextSpecConnected(spec: ModelSpec): boolean {
  return spec.provider === "anthropic" ? isAnthropicConfigured() : isOpenAIChatConfigured(spec);
}

/**
 * The text model to use: the requested id when it is connected, else the catalog default, else
 * any connected text model. `null` when no text model has credentials (callers use samples).
 */
export function connectedTextModel(preferredId?: string): ModelSpec | null {
  if (preferredId) {
    const spec = getModel(preferredId);
    if (spec?.kind === "text" && spec.enabled !== false && isTextSpecConnected(spec)) return spec;
  }
  const def = defaultModel("text");
  if (def.kind === "text" && isTextSpecConnected(def)) return def;
  return listModels("text").find((m) => isTextSpecConnected(m)) ?? null;
}

async function anthropicStructured<S extends z.ZodType>(req: StructuredTextRequest<S>, spec: ModelSpec): Promise<GenerationResult<z.output<S>>> {
  const client = new Anthropic();
  const model = apiModelName(spec);
  const startedAt = Date.now();
  const stream = client.beta.messages.stream({
    model,
    max_tokens: req.maxTokens ?? 8_000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: req.system,
    messages: [{ role: "user", content: req.prompt }],
    thinking: { type: "adaptive" },
    output_config: {
      effort: req.effort ?? "medium",
      format: betaZodOutputFormat(req.schema),
    },
  });
  const message = await stream.finalMessage();
  if (message.stop_reason === "refusal") {
    throw new Error(`Claude declined the request (${message.stop_details?.category ?? "unknown"})`);
  }
  if (message.stop_reason === "max_tokens") throw new Error(`${spec.label} ran out of output tokens. Try again with shorter input.`);
  const raw =
    message.parsed_output ??
    JSON.parse(
      message.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join(""),
    );
  const output = req.schema.parse(raw) as z.output<S>;
  const used = message.model ?? model;
  return {
    output,
    usage: {
      provider: "anthropic",
      model: used,
      durationMs: Date.now() - startedAt,
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
      costUsd: estimateCostUsd(used, {
        input_tokens: message.usage.input_tokens,
        output_tokens: message.usage.output_tokens,
        cache_creation_input_tokens: message.usage.cache_creation_input_tokens,
        cache_read_input_tokens: message.usage.cache_read_input_tokens,
      }),
    },
  };
}

async function openAIStructured<S extends z.ZodType>(req: StructuredTextRequest<S>, spec: ModelSpec): Promise<GenerationResult<z.output<S>>> {
  const apiKey = (spec.apiKeyEnv ? process.env[spec.apiKeyEnv] : process.env.OPENAI_API_KEY)?.trim();
  if (!apiKey) throw new Error(`${spec.label} is not connected.`);
  const baseUrl = (spec.baseUrl ?? "https://api.openai.com/v1").replace(/\/$/, "");
  const startedAt = Date.now();
  const schema = z.toJSONSchema(req.schema, { target: "draft-7", unrepresentable: "any" });
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: apiModelName(spec),
      messages: [
        { role: "system", content: req.system },
        { role: "user", content: req.prompt },
      ],
      response_format: { type: "json_schema", json_schema: { name: req.name, schema, strict: false } },
      ...(spec.options ?? {}),
    }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) {
    throw new Error(`${spec.label} request failed (${res.status}): ${(await res.text()).slice(0, 240)}`);
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | null; refusal?: string | null }; finish_reason?: string }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const choice = data.choices?.[0];
  if (choice?.message?.refusal) throw new Error(`${spec.label} declined the request: ${choice.message.refusal}`);
  if (choice?.finish_reason === "length") throw new Error(`${spec.label} ran out of output tokens. Try again with shorter input.`);
  const content = choice?.message?.content;
  if (!content) throw new Error(`${spec.label} returned no content`);
  return {
    output: req.schema.parse(JSON.parse(content)) as z.output<S>,
    usage: {
      provider: spec.provider,
      model: spec.id,
      durationMs: Date.now() - startedAt,
      inputTokens: data.usage?.prompt_tokens,
      outputTokens: data.usage?.completion_tokens,
      costUsd: spec.approxCostUsd,
    },
  };
}

/** Run a structured request on a connected text model. Throws when the provider fails. */
export function generateStructuredText<S extends z.ZodType>(req: StructuredTextRequest<S>, spec: ModelSpec): Promise<GenerationResult<z.output<S>>> {
  if (spec.kind !== "text") throw new Error(`"${spec.id}" is not a text model`);
  return spec.provider === "anthropic" ? anthropicStructured(req, spec) : openAIStructured(req, spec);
}
