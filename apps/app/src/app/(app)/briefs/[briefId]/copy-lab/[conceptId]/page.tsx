import Link from "next/link";
import { notFound } from "next/navigation";
import type { CopyTestData, CopyVersion } from "@adcraft/db";
import { connectedTextModel } from "@adcraft/ai";
import { requireOrg } from "@/server/org";
import { CREDIT_COSTS } from "@/server/billing";
import { getCatalog } from "@/server/model-catalog";
import { COPY_TEST_CHALLENGERS, CONTROL_KEY, copyLabEnabled, loadCopyLab } from "@/server/copy-lab";
import { PendingButton } from "@/components/pending-button";
import { SplitIcon, CheckIcon } from "@/components/icons";
import { pickCopyWinnerAction, runCopyTestAction, saveChallengerAction } from "../../../copy-lab-actions";
import { relative } from "../../../format";

export const dynamic = "force-dynamic";

const OK: Record<string, string> = {
  run: "New challengers are ready. Compare them side by side, then pick a winner.",
  winner: "Winner saved. The idea now uses this copy, so “Make the ad” starts from it.",
  saved: "Saved as a new idea in this brief. Make an ad from each version to split-test them in a campaign.",
};

function Count({ text, max }: { text: string; max: number }) {
  if (max <= 0) return null;
  const over = text.length > max;
  return (
    <span className={`tabular text-[10px] font-semibold ${over ? "text-[#b4382a]" : "text-muted"}`} title={over ? "Over the platform limit" : "Within the platform limit"}>
      {text.length}/{max}
    </span>
  );
}

function Score({ value, best }: { value: number; best: boolean }) {
  return (
    <div className="flex items-center gap-2" aria-label={`Predicted score ${value} out of 10`}>
      <div className="h-[6px] flex-1 overflow-hidden rounded-full bg-well">
        <div className={`h-full rounded-full ${best ? "bg-orange" : "bg-ink/70"}`} style={{ width: `${Math.max(4, Math.min(100, value * 10))}%` }} />
      </div>
      <span className="tabular w-9 text-right text-[12px] font-semibold">{value.toFixed(1)}</span>
    </div>
  );
}

type Card = CopyVersion & { key: string; lever: string; note: string; score: number; savedConceptId?: string };

function cardsOf(data: CopyTestData): Card[] {
  return [
    { ...data.control, key: CONTROL_KEY, lever: "control", note: data.control.note },
    ...data.challengers.map((c) => ({ ...c, note: c.hypothesis })),
  ];
}

export default async function CopyLabPage({
  params,
  searchParams,
}: {
  params: Promise<{ briefId: string; conceptId: string }>;
  searchParams: Promise<{ ok?: string; error?: string }>;
}) {
  const ctx = await requireOrg();
  const { briefId, conceptId } = await params;
  const { ok, error } = await searchParams;
  const lab = await loadCopyLab(ctx.org.id, conceptId);
  if (!lab || lab.brief.id !== briefId) notFound();
  await getCatalog();
  const [enabled, model] = [await copyLabEnabled(ctx.org.id), connectedTextModel()];

  const canEdit = ctx.role !== "viewer";
  const cost = model ? CREDIT_COSTS.copyTest : 0;
  const short = model !== null && ctx.credits.balance < cost;
  const [latest, ...earlier] = lab.tests;
  const concept = lab.concept;
  const control = concept.data;
  const run = runCopyTestAction.bind(null, briefId, conceptId);

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-6">
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="eyebrow">
            <Link href="/briefs" className="hover:text-ink">Briefs</Link> ·{" "}
            <Link href={`/briefs/${briefId}`} className="hover:text-ink">{lab.brief.title}</Link> · A/B copy lab
          </div>
          <h1 className="m-0 flex items-center gap-3 text-[28px] font-medium leading-[1.05] tracking-[-1.4px] sm:text-[36px] sm:tracking-[-1.8px]">
            <SplitIcon width={26} height={26} className="shrink-0 text-orange" />
            <span className="min-w-0">{concept.title}</span>
          </h1>
          <p className="m-0 max-w-[70ch] text-[13px] text-muted">
            Version A is this idea’s copy today. Write {COPY_TEST_CHALLENGERS} challengers, each pulling a different lever, compare them side by side, then keep the winner.
          </p>
        </div>
        <span className="text-[12px] text-muted">
          {model ? `${cost} credit per test · ${ctx.credits.balance} left` : "Sample mode · free"}
        </span>
      </header>

      {ok && OK[ok] ? (
        <div role="status" className="rounded-[7px] border border-[#cfe3d6] bg-[#e9f3ec] px-4 py-3 text-[13px] text-[#3f7a55]">{OK[ok]}</div>
      ) : null}
      {error ? (
        <div role="alert" className="rounded-[7px] border border-[#f0c9c2] bg-[#fdf1ee] px-4 py-3 text-[13px] text-[#b4382a]">
          {error}{" "}
          {/credit/i.test(error) ? <Link href="/settings/billing" className="font-semibold">Top up</Link> : null}
        </div>
      ) : null}

      {/* Run */}
      <section className="panel flex flex-col gap-3 p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="eyebrow">New test</span>
          <span className="text-[11px] text-muted">
            Limits from this brief’s platforms: headline {lab.limits.headline || "—"} · primary text {lab.limits.primaryText || "—"}
            {lab.limits.description ? ` · description ${lab.limits.description}` : ""} characters
          </span>
        </div>
        {!enabled ? (
          <p className="m-0 text-[13px] text-muted">The A/B copy lab is not included in this workspace’s plan. An administrator can switch it on under Admin → Settings.</p>
        ) : (
          <form action={run} className="flex flex-col gap-3 md:flex-row md:items-end">
            <label className="flex min-w-0 flex-1 flex-col gap-1.5">
              <span className="text-[12px] font-semibold">
                Direction for the challengers <span className="font-normal text-muted">optional</span>
              </span>
              <input
                name="focus"
                maxLength={240}
                placeholder="e.g. lean on the seven-day promise, or try a question hook"
                className="h-11 w-full rounded-[7px] border border-line bg-surface px-3.5 text-[14px] text-ink outline-none placeholder:text-muted focus:border-ink"
                disabled={!canEdit}
              />
            </label>
            <PendingButton className="btn btn-orange h-11 shrink-0" pendingLabel="Writing challengers…" disabled={!canEdit || short}>
              Write {COPY_TEST_CHALLENGERS} challengers{cost ? ` · ${cost} credit` : ""}
            </PendingButton>
          </form>
        )}
        {!model && enabled ? <p className="m-0 text-[12px] text-muted">No text model is connected, so the lab writes labelled samples for free. Add a key under Admin → Providers for real challengers.</p> : null}
        {short ? <p className="m-0 text-[12px] text-[#b4382a]">You need {cost} credit to run a test. <Link href="/settings/billing" className="font-semibold">Top up</Link></p> : null}
        {!canEdit ? <p className="m-0 text-[12px] text-muted">Viewers can compare tests; editors and owners run them and pick winners.</p> : null}
      </section>

      {!latest ? (
        <section className="grid gap-4 md:grid-cols-[minmax(0,360px)_1fr]">
          <article className="panel flex flex-col gap-3 p-5" data-version="A">
            <div className="flex items-center justify-between">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-ink text-[12px] font-semibold text-paper">A</span>
              <span className="text-[11px] text-muted">Control · today’s copy</span>
            </div>
            <p className="m-0 font-serif text-[20px] italic leading-[1.2]">{control.hook}</p>
            <div className="flex flex-col gap-0.5 text-[13px]">
              <span className="eyebrow">Headline</span>
              <span className="font-semibold">{control.headline}</span>
            </div>
            <div className="flex flex-col gap-0.5 text-[13px]">
              <span className="eyebrow">Primary text</span>
              <span>{control.primaryText}</span>
            </div>
            <span className="self-start rounded-[5px] border border-dashed border-line bg-paper px-2.5 py-1 text-[11px] font-medium">{control.cta}</span>
          </article>
          <div className="panel flex flex-col items-start justify-center gap-2 border-dashed p-6">
            <div className="font-serif text-[22px] italic">No tests yet.</div>
            <p className="m-0 max-w-[52ch] text-[13px] text-muted">
              Each test keeps the same product and promise and changes the framing: urgency, social proof, curiosity, a sharper benefit. Every version gets a predicted score and the reasoning behind it, so you know what each one is testing before you spend on it.
            </p>
          </div>
        </section>
      ) : (
        <TestBlock
          test={latest}
          limits={latest.data.limits}
          briefId={briefId}
          conceptId={conceptId}
          canEdit={canEdit}
          headline="Latest test"
        />
      )}

      {earlier.length ? (
        <section className="flex flex-col gap-3">
          <div className="eyebrow">Earlier tests · {earlier.length}</div>
          {earlier.map((t) => (
            <details key={t.id} className="panel group px-4 py-3">
              <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 text-[13px]">
                <span className="font-semibold">
                  {t.data.challengers.map((c) => c.lever).join(" · ")}
                </span>
                <span className="text-[12px] text-muted">
                  {t.winnerKey ? `Winner ${t.winnerKey}` : "No winner picked"} · {relative(t.createdAt)} · {t.model}
                </span>
              </summary>
              <div className="mt-4">
                <TestBlock test={t} limits={t.data.limits} briefId={briefId} conceptId={conceptId} canEdit={canEdit} />
              </div>
            </details>
          ))}
        </section>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <Link href={`/briefs/${briefId}`} className="btn btn-outline h-11">← Back to the brief</Link>
        {concept.kind === "static" ? (
          <Link href={`/creatives/new?conceptId=${conceptId}`} className="btn btn-dark h-11">
            Make the ad with the current copy <span aria-hidden="true">↗︎</span>
          </Link>
        ) : null}
      </div>
    </>
  );
}

function TestBlock({
  test,
  limits,
  briefId,
  conceptId,
  canEdit,
  headline,
}: {
  test: { id: string; data: CopyTestData; winnerKey: string | null; model: string | null; createdAt: Date };
  limits: CopyTestData["limits"];
  briefId: string;
  conceptId: string;
  canEdit: boolean;
  headline?: string;
}) {
  const cards = cardsOf(test.data);
  const best = Math.max(...cards.map((c) => c.score));
  return (
    <section className="flex flex-col gap-3.5" aria-label={headline ?? "Copy test"}>
      {headline ? (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-col gap-1">
            <span className="eyebrow">{headline}</span>
            <h2 className="m-0 text-[16px] font-semibold tracking-[-.3px]">
              {test.winnerKey ? `Winner: version ${test.winnerKey}` : "Pick a winner"}
            </h2>
          </div>
          <span className="text-[12px] text-muted">
            {relative(test.createdAt)} · {test.model === "sample" ? "sample output" : test.model}
            {test.data.focus ? ` · direction: “${test.data.focus}”` : ""}
          </span>
        </div>
      ) : null}
      {test.data.recommendation ? (
        <div className="flex items-start gap-2.5 rounded-[9px] border border-line bg-surface px-4 py-3 text-[13px]">
          <span className="eyebrow mt-[3px] shrink-0">Model’s pick</span>
          <span>{test.data.recommendation}</span>
        </div>
      ) : null}
      <div className="grid items-stretch gap-4 md:grid-cols-2 xl:grid-cols-4">
        {cards.map((c) => {
          const winner = test.winnerKey === c.key;
          const isBest = c.score === best;
          return (
            <article
              key={c.key}
              data-version={c.key}
              className={`panel flex flex-col gap-3 p-4 ${winner ? "border-orange shadow-[0_0_0_2px_var(--orange)]" : ""}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <span className={`inline-flex h-7 w-7 items-center justify-center rounded-full text-[12px] font-semibold ${c.key === CONTROL_KEY ? "bg-ink text-paper" : "bg-well text-ink"}`}>{c.key}</span>
                  <span className="rounded-full bg-well px-2.5 py-1 text-[11px] font-semibold">{c.lever ? c.lever[0]!.toUpperCase() + c.lever.slice(1) : c.lever}</span>
                </span>
                {winner ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-orange px-2.5 py-1 text-[11px] font-semibold text-white">
                    <CheckIcon width={12} height={12} /> Winner
                  </span>
                ) : isBest ? (
                  <span className="text-[11px] font-semibold text-orange">Top score</span>
                ) : null}
              </div>
              <Score value={c.score} best={isBest} />
              <p className="m-0 text-[12px] italic text-muted">{c.note}</p>
              <p className="m-0 font-serif text-[19px] italic leading-[1.2]">{c.hook}</p>
              <div className="flex flex-col gap-0.5 text-[13px]">
                <span className="flex items-center justify-between"><span className="eyebrow">Headline</span><Count text={c.headline} max={limits.headline} /></span>
                <span className="font-semibold">{c.headline}</span>
              </div>
              <div className="flex flex-col gap-0.5 text-[13px]">
                <span className="flex items-center justify-between"><span className="eyebrow">Primary text</span><Count text={c.primaryText} max={limits.primaryText} /></span>
                <span>{c.primaryText}</span>
              </div>
              {c.description ? (
                <div className="flex flex-col gap-0.5 text-[13px]">
                  <span className="flex items-center justify-between"><span className="eyebrow">Description</span><Count text={c.description} max={limits.description} /></span>
                  <span>{c.description}</span>
                </div>
              ) : null}
              <span className="self-start rounded-[5px] border border-dashed border-line bg-paper px-2.5 py-1 text-[11px] font-medium">
                <span className="mr-1.5 text-[9px] font-semibold uppercase tracking-[0.8px] text-muted">CTA</span>
                {c.cta}
              </span>
              {canEdit ? (
                <div className="mt-auto flex flex-wrap gap-2 border-t border-line pt-3">
                  {winner ? null : (
                    <form action={pickCopyWinnerAction.bind(null, test.id, c.key)}>
                      <PendingButton className="btn btn-dark h-10" pendingLabel="Saving…">
                        {c.key === CONTROL_KEY ? "Keep A" : "Pick winner"}
                      </PendingButton>
                    </form>
                  )}
                  {c.key !== CONTROL_KEY ? (
                    c.savedConceptId ? (
                      <Link href={`/briefs/${briefId}#concept-${c.savedConceptId}`} className="btn btn-outline h-10">Saved as idea ↗︎</Link>
                    ) : (
                      <form action={saveChallengerAction.bind(null, test.id, c.key, conceptId)}>
                        <PendingButton className="btn btn-outline h-10" pendingLabel="Saving…">Save as new idea</PendingButton>
                      </form>
                    )
                  ) : null}
                </div>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}
