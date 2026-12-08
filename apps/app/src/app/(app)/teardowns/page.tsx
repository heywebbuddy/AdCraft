import Link from "next/link";
import { connectedTextModel } from "@adcraft/ai";
import { PageHeader } from "@/components/workspace-ui";
import { PlatformLogo } from "@/components/platform-logo";
import { TeardownIcon } from "@/components/icons";
import { requireOrg } from "@/server/org";
import { CREDIT_COSTS } from "@/server/billing";
import { getCatalog } from "@/server/model-catalog";
import { AD_TEXT_MAX, TEARDOWN_PLATFORMS, listTeardowns, overallScore, teardownEnabled } from "@/server/teardowns";
import { relative } from "../briefs/format";
import { TeardownForm } from "./teardown-form";

export const dynamic = "force-dynamic";

function scoreTone(n: number) {
  return n >= 7 ? "bg-[#e6f2ea] text-[#3f7a55]" : n >= 5 ? "bg-well text-ink" : "bg-[#fdf1ee] text-[#b4382a]";
}

export default async function TeardownsPage({ searchParams }: { searchParams: Promise<{ deleted?: string }> }) {
  const ctx = await requireOrg();
  const { deleted } = await searchParams;
  await getCatalog();
  const [enabled, items] = await Promise.all([teardownEnabled(ctx.org.id), listTeardowns(ctx.org.id, ctx.brand?.id ?? null)]);
  const model = connectedTextModel();
  const cost = model ? CREDIT_COSTS.teardown : 0;
  const canEdit = ctx.role !== "viewer";
  const short = model !== null && ctx.credits.balance < cost;

  return (
    <>
      <PageHeader
        title="Ad teardown"
        description={`Paste a competitor’s ad. See why it works, where it is weak, and how ${ctx.brand?.name ?? "your brand"} can beat it, then turn that into a brief in one click.`}
      />
      {deleted ? <div role="status" className="rounded-[7px] border border-line bg-surface px-4 py-3 text-[13px] text-muted">Teardown deleted.</div> : null}

      <div className="grid items-start gap-[26px] xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-3">
          {!ctx.brand ? (
            <div className="panel flex flex-col items-start gap-3 p-6">
              <div className="font-serif text-[22px] italic">Add your brand first.</div>
              <p className="m-0 text-[13px] text-muted">Counter-angles and the counter-brief are written for your brand, from its kit and products.</p>
              <Link href="/brands/new" className="btn btn-orange h-11">Create a brand</Link>
            </div>
          ) : !enabled ? (
            <div className="panel p-6 text-[13px] text-muted">Competitor ad teardowns are not included in this workspace’s plan. An administrator can switch them on under Admin → Settings.</div>
          ) : (
            <>
              <TeardownForm platforms={TEARDOWN_PLATFORMS} cost={cost} sample={!model} disabled={!canEdit || short} maxChars={AD_TEXT_MAX} />
              {short ? (
                <p className="m-0 text-[12px] text-[#b4382a]">
                  A teardown costs {cost} credit and the balance is {ctx.credits.balance}. <Link href="/settings/billing" className="font-semibold">Top up</Link>
                </p>
              ) : null}
              {!canEdit ? <p className="m-0 text-[12px] text-muted">Viewers can read teardowns; editors and owners run them.</p> : null}
            </>
          )}
        </div>

        <section className="flex min-w-0 flex-col gap-3" aria-label="Your teardowns">
          <div className="flex items-baseline justify-between">
            <span className="eyebrow">Your teardowns</span>
            <span className="text-[12px] text-muted">
              {items.length} saved{ctx.brand ? ` for ${ctx.brand.name}` : ""}
            </span>
          </div>
          {items.length === 0 ? (
            <div className="panel flex flex-col items-start gap-2 border-dashed p-6">
              <TeardownIcon width={26} height={26} className="text-orange" />
              <div className="font-serif text-[20px] italic">Nothing torn down yet.</div>
              <p className="m-0 max-w-[48ch] text-[13px] text-muted">
                Copy an ad from a competitor’s feed or ad library and paste it here. Every teardown is saved, so the team builds a swipe file of what rivals run and how to answer it.
              </p>
            </div>
          ) : (
            <ul className="panel m-0 list-none overflow-hidden p-0">
              {items.map((t) => {
                const score = overallScore(t.analysis);
                return (
                  <li key={t.id} className="border-b border-line last:border-b-0">
                    <Link href={`/teardowns/${t.id}`} className="flex items-start gap-3 px-4 py-3.5 hover:bg-paper">
                      <span className={`tabular mt-0.5 inline-flex h-9 w-11 shrink-0 items-center justify-center rounded-[7px] text-[13px] font-semibold ${scoreTone(score)}`} title="Overall score out of 10">
                        {score.toFixed(1)}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="flex min-w-0 items-center gap-2">
                          {t.platform ? <PlatformLogo name={t.platform} size={13} /> : null}
                          <span className="truncate text-[14px] font-semibold">{t.competitor ?? "Competitor ad"}</span>
                        </span>
                        <span className="line-clamp-2 text-[12px] text-muted">“{t.analysis.hook.text}”</span>
                        <span className="text-[11px] text-muted">
                          {t.analysis.angle} · {relative(t.createdAt)}
                          {t.briefId ? " · brief written" : ""}
                          {t.model === "sample" ? " · sample" : ""}
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
