/**
 * What a competitor teardown reads from a landing page: title, description and a plain-text
 * excerpt of the visible copy. Pure string work, so it is testable without a network.
 */
export type LandingSummary = { title?: string; description?: string; excerpt?: string };

const ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ", "#39": "'" };

export function decodeEntities(s: string): string {
  return s
    .replace(/&(amp|quot|apos|lt|gt|nbsp|#39);/g, (_, e: string) => ENTITIES[e] ?? _)
    .replace(/&#(\d+);/g, (_, n: string) => {
      const code = Number(n);
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    });
}

function metaContent(html: string, keys: string[]): string | undefined {
  for (const key of keys) {
    const k = key.replace(/[:.]/g, "\\$&");
    const m =
      html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${k}["'][^>]*content=["']([^"']*)["']`, "i")) ??
      html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${k}["']`, "i"));
    const value = m?.[1] ? decodeEntities(m[1]).replace(/\s+/g, " ").trim() : "";
    if (value) return value;
  }
  return undefined;
}

/** Title, description and up to `maxChars` of visible text, scripts/styles/nav stripped. */
export function landingFromHtml(html: string, maxChars = 2_500): LandingSummary {
  const title = metaContent(html, ["og:title", "twitter:title"]) ?? decodeEntities(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim();
  const description = metaContent(html, ["og:description", "description", "twitter:description"]);
  const body = (html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html)
    .replace(/<(script|style|noscript|svg|template|iframe|nav|footer|header)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(br|\/p|\/h[1-6]|\/li|\/div|\/section)\s*\/?>/gi, ". ")
    .replace(/<[^>]+>/g, " ");
  const text = decodeEntities(body)
    .replace(/\s+/g, " ")
    .replace(/(\.\s*){2,}/g, ". ")
    .replace(/^[.\s]+/, "")
    .trim();
  const excerpt = text.length > maxChars ? `${text.slice(0, maxChars).replace(/\s+\S*$/, "")}…` : text;
  return {
    title: title || undefined,
    description,
    excerpt: excerpt || undefined,
  };
}
