import Link from "next/link";
import { notFound } from "next/navigation";
import type { TeardownScores } from "@adcraft/db";
import { requireOrg } from "@/server/org";
import { TEARDOWN_PLATFORMS, getTeardown, overallScore } from "@/server/teardowns";
import { PlatformLogo } from "@/components/platform-logo";
import { PendingButton } from "@/components/pending-button";
import { CheckIcon, AlertIcon } from "@/components/icons";
import { relative } from "../../briefs/format";
import { deleteTeardownAction } from "../actions";

export const dynamic = "force-dynamic";

const SCORE_LABELS: Array<[keyof TeardownScores, string, string]> = [
  ["hook", "Hook", "Stops the scroll"],
  ["clarity", "Clarity", "Instantly understood"],
  ["offer", "Offer", "Worth acting on"],
  ["proof", "Proof", "Believable"],
  ["cta", "Call to action", "Clear next step"],
];

const OBJECTIVE_LABEL: Record<string, string> = { awareness: "Awareness", consideration: "Consideration", conversion: "Conversion", retention: "Retention" };

function tone(n: number) {
  return n >= 7 ? "#3f7a55" : n >= 5 ? "var(--ink)" : "#b4382a";
}

/** "fear of missing out" → "Fear of missing out" (CSS capitalize would title-case every word). */
function sentence(s: string) {
  return s ? s[0]!.toUpperCase() + s.slice(1) : s;
}

function Chips({ items, empty }: { items: string[]; empty: string }) {
  if (!items.length) return <span className="text-[13px] text-muted">{empty}</span>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((t) => (
        <span key={t} className="rounded-full bg-well px-2.5 py-1 text-[11px] font-medium text-ink">{sentence(t)}</span>
      ))}
    </div>
  );
}

export default async function TeardownPage({ params }: { params: Promise<{ teardownId: string }> }) {
  const ctx = await requireOrg();
  const { teardownId } = await params;
  const t = await getTeardown(ctx.org.id, teardownId);
  if (!t) notFound();
  const a = t.analysis;
  const overall = overallScore(a);
  const canEdit = ctx.role !== "viewer";
  const platformLabel = TEARDOWN_PLATFORMS.find((p) => p.id === t.platform)?.label;
  const brandName = ctx.brand?.name ?? "your brand";

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-6">
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="eyebrow">
            <Link href="/teardowns" className="hover:text-ink">Ad teardown</Link> · {relative(t.createdAt)}
            {t.model === "sample" ? " · sample output" : t.model ? ` · ${t.model}` : ""}
          </div>
          <h1 className="m-0 flex flex-wrap items-center gap-3 text-[28px] font-medium leading-[1.05] tracking-[-1.4px] sm:text-[36px] sm:tracking-[-1.8px]">
            {t.competitor ?? "Competitor ad"}
            {t.platform ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-well px-2.5 py-1 text-[12px] font-semibold tracking-normal">
                <PlatformLogo name={t.platform} size={13} />
                {platformLabel ?? t.platform}
              </span>
            ) : null}
          </h1>
          <p className="m-0 max-w-[72ch] text-[14px] text-muted">{a.summary}</p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {t.briefId ? (
            <Link href={`/briefs/${t.briefId}`} className="btn btn-outline h-11">Open the brief ↗︎</Link>
          ) : null}
          {canEdit ? (
            <Link href={`/briefs/new?teardown=${t.id}`} className="btn btn-orange h-11">
              Write the counter-brief <span aria-hidden="true">↗︎</span>
            </Link>
          ) : null}
        </div>
      </header>

      {t.model === "sample" ? (
        <div className="rounded-[7px] border border-line bg-surface px-4 py-3 text-[13px] text-muted">
          This is a sample teardown built from simple signals in the ad. Connect a text model under Admin → Providers for a full analysis.
        </div>
      ) : null}

      <div className="grid items-start gap-[26px] xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-4">
          {/* Scorecard */}
          <section className="panel grid gap-5 p-5 md:grid-cols-[150px_minmax(0,1fr)]" aria-label="Scorecard">
            <div className="flex flex-col items-start justify-center gap-1">
              <span className="eyebrow">Overall</span>
              <span className="tabular text-[48px] font-medium leading-none tracking-[-2px]" style={{ color: tone(overall) }}>
                {overall.toFixed(1)}
              </span>
              <span className="text-[12px] text-muted">out of 10</span>
            </div>
            <div className="flex flex-col gap-2.5">
              {SCORE_LABELS.map(([key, label, hint]) => {
                const v = a.scores[key];
                return (
                  <div key={key} className="grid grid-cols-[110px_minmax(0,1fr)_32px] items-center gap-3 text-[13px]">
                    <span className="flex flex-col leading-tight">
                      <span className="font-semibold">{label}</span>
                      <span className="text-[11px] text-muted">{hint}</span>
                    </span>
                    <span className="h-[8px] overflow-hidden rounded-full bg-well" role="meter" aria-valuemin={1} aria-valuemax={10} aria-valuenow={v} aria-label={label}>
                      <span className="block h-full rounded-full" style={{ width: `${v * 10}%`, background: tone(v) }} />
                    </span>
                    <span className="tabular text-right font-semibold">{v}</span>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Anatomy */}
          <section className="panel flex flex-col gap-4 p-5" aria-label="Anatomy">
            <span className="eyebrow">Anatomy</span>
            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold uppercase tracking-[0.8px] text-muted">Hook · {a.hook.type}</span>
              <p className="m-0 font-serif text-[22px] italic leading-[1.2]">“{a.hook.text}”</p>
            </div>
            <dl className="m-0 grid gap-x-8 gap-y-4 text-[13px] md:grid-cols-2">
              <div className="flex flex-col gap-0.5"><dt className="eyebrow">Angle</dt><dd className="m-0">{sentence(a.angle)}</dd></div>
              <div className="flex flex-col gap-0.5"><dt className="eyebrow">Offer</dt><dd className="m-0">{a.offer}</dd></div>
              <div className="flex flex-col gap-0.5"><dt className="eyebrow">Call to action</dt><dd className="m-0">{a.cta}</dd></div>
              <div className="flex flex-col gap-0.5"><dt className="eyebrow">Audience</dt><dd className="m-0">{a.audience}</dd></div>
              <div className="flex flex-col gap-1.5"><dt className="eyebrow">Emotional triggers</dt><dd className="m-0"><Chips items={a.emotionalTriggers} empty="None obvious" /></dd></div>
              <div className="flex flex-col gap-1.5"><dt className="eyebrow">Proof used</dt><dd className="m-0"><Chips items={a.proof} empty="No proof at all" /></dd></div>
            </dl>
          </section>

          <div className="grid gap-4 md:grid-cols-2">
            <section className="panel flex flex-col gap-2.5 p-5" aria-label="Strengths">
              <span className="eyebrow">What it does well</span>
              <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[13px]">
                {a.strengths.map((s) => (
                  <li key={s} className="flex gap-2"><CheckIcon width={15} height={15} className="mt-0.5 shrink-0 text-[#3f7a55]" />{s}</li>
                ))}
              </ul>
            </section>
            <section className="panel flex flex-col gap-2.5 p-5" aria-label="Weak spots">
              <span className="eyebrow">Weak spots to exploit</span>
              <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[13px]">
                {a.weaknesses.map((s) => (
                  <li key={s} className="flex gap-2"><AlertIcon width={15} height={15} className="mt-0.5 shrink-0 text-orange" />{s}</li>
                ))}
              </ul>
            </section>
          </div>

          {/* Counter-angles */}
          <section className="flex flex-col gap-3" aria-label="Counter-angles">
            <div className="flex items-baseline justify-between">
              <span className="eyebrow">Counter-angles for {brandName}</span>
              <span className="text-[12px] text-muted">Never names the competitor</span>
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              {a.counterAngles.map((c, i) => (
                <article key={i} className="tile flex flex-col gap-2.5 p-4">
                  <span className="self-start rounded-full bg-well px-2.5 py-1 text-[11px] font-semibold">{sentence(c.angle)}</span>
                  <p className="m-0 font-serif text-[19px] italic leading-[1.2]">{c.hook}</p>
                  <span className="text-[13px] font-semibold">{c.headline}</span>
                  <p className="m-0 mt-auto border-t border-line pt-2.5 text-[12px] text-muted">{c.why}</p>
                </article>
              ))}
            </div>
          </section>
        </div>

        {/* Side: the ad and the counter-brief */}
        <aside className="side-sticky flex flex-col gap-4">
          <section className="panel flex flex-col gap-4 p-5" aria-label="Counter-brief">
            <div className="flex items-baseline justify-between">
              <span className="eyebrow">Counter-brief</span>
              <span className="text-[11px] text-muted">{OBJECTIVE_LABEL[a.counterBrief.objective] ?? a.counterBrief.objective}</span>
            </div>
            <h2 className="m-0 text-[17px] font-semibold tracking-[-.3px]">{a.counterBrief.title}</h2>
            <dl className="m-0 flex flex-col gap-3 text-[13px]">
              <div className="flex flex-col gap-0.5"><dt className="eyebrow">Key message</dt><dd className="m-0 font-semibold">{a.counterBrief.keyMessage}</dd></div>
              <div className="flex flex-col gap-0.5"><dt className="eyebrow">Audience</dt><dd className="m-0">{a.counterBrief.audience}</dd></div>
              {a.counterBrief.offer ? <div className="flex flex-col gap-0.5"><dt className="eyebrow">Offer</dt><dd className="m-0">{a.counterBrief.offer}</dd></div> : null}
              {a.counterBrief.tone ? <div className="flex flex-col gap-0.5"><dt className="eyebrow">Tone</dt><dd className="m-0">{a.counterBrief.tone}</dd></div> : null}
              {a.counterBrief.constraints.length ? (
                <div className="flex flex-col gap-1">
                  <dt className="eyebrow">Rules</dt>
                  <dd className="m-0">
                    <ul className="m-0 flex list-disc flex-col gap-1 pl-4">
                      {a.counterBrief.constraints.map((c) => <li key={c}>{c}</li>)}
                    </ul>
                  </dd>
                </div>
              ) : null}
            </dl>
            {canEdit ? (
              <Link href={`/briefs/new?teardown=${t.id}`} className="btn btn-orange h-11 justify-between">
                Write this brief <span aria-hidden="true">↗︎</span>
              </Link>
            ) : null}
            <p className="m-0 text-[12px] text-muted">Opens the brief form pre-filled. Edit anything, then generate ideas as usual.</p>
          </section>

          <section className="panel flex flex-col gap-2.5 p-5" aria-label="The ad">
            <span className="eyebrow">The ad</span>
            <blockquote className="m-0 whitespace-pre-line border-l-2 border-line pl-3 text-[13px] text-ink">{t.adText}</blockquote>
            {t.landing ? (
              <div className="flex flex-col gap-0.5 border-t border-line pt-2.5 text-[12px]">
                <span className="eyebrow">Landing page</span>
                <span className="break-all text-ink">{t.landing.url}</span>
                {t.landing.error ? (
                  <span className="text-[#b4382a]">Not read: {t.landing.error}</span>
                ) : (
                  <span className="text-muted">{t.landing.title ?? "Read"}{t.landing.description ? ` — ${t.landing.description}` : ""}</span>
                )}
              </div>
            ) : null}
          </section>

          {canEdit ? (
            <form action={deleteTeardownAction.bind(null, t.id)} className="self-start">
              <PendingButton className="text-[12px] text-muted hover:text-[#b4382a]" pendingLabel="Deleting…">
                Delete this teardown
              </PendingButton>
            </form>
          ) : null}
        </aside>
      </div>
    </>
  );
}
