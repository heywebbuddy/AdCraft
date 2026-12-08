import Link from "next/link";
import type { Platform } from "@adcraft/ads";
import { PageHeader } from "@/components/workspace-ui";
import { CalendarIcon } from "@/components/icons";
import { PlatformLogo } from "@/components/platform-logo";
import { requireOrg } from "@/server/org";
import { listCampaigns, type CampaignListItem } from "@/server/ads";
import { campaignSpan, layoutWeek, monthKey, monthWeeks, overlaps, parseMonth, utcDay } from "@/lib/campaign-calendar";
import { PLATFORM_NAMES, StatusChip, money } from "../ui";

export const dynamic = "force-dynamic";

/** Bar colours per platform; paused and archived campaigns are drawn quieter. */
const BAR: Record<Platform, string> = {
  meta: "bg-[#e7eefe] text-[#1f4fc4] border-[#c9d8fb]",
  tiktok: "bg-[#e3f5f4] text-[#0f6b66] border-[#bfe6e3]",
  google: "bg-[#fdf3dc] text-[#8a5a00] border-[#f2dca6]",
};
const MAX_LANES = 4;
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const fmtDay = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

function rangeLabel(c: CampaignListItem) {
  const span = campaignSpan(c);
  return `${fmtDay(span.start)} → ${span.end ? fmtDay(span.end) : "ongoing"}`;
}

export default async function CampaignCalendarPage({ searchParams }: { searchParams: Promise<{ month?: string; platform?: string }> }) {
  const ctx = await requireOrg();
  const { month: monthParam, platform } = await searchParams;
  const { year, month } = parseMonth(monthParam);
  const all = await listCampaigns(ctx.org.id, ctx.brand?.id ?? null);
  const filter = platform && platform in PLATFORM_NAMES ? (platform as Platform) : null;
  const campaigns = all.filter((c) => (filter ? c.platform === filter : true) && c.status !== "draft");
  const weeks = monthWeeks(year, month);
  const monthStart = new Date(Date.UTC(year, month, 1));
  const monthEnd = new Date(Date.UTC(year, month + 1, 0));
  const inMonth = campaigns
    .filter((c) => overlaps(campaignSpan(c), monthStart, monthEnd))
    .sort((a, b) => campaignSpan(a).start.getTime() - campaignSpan(b).start.getTime());
  const today = utcDay(new Date()).getTime();
  const title = monthStart.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const href = (m: string, p: Platform | null = filter) => `/campaigns/calendar?month=${m}${p ? `&platform=${p}` : ""}`;
  const budget = inMonth.reduce((sum, c) => sum + (c.status === "active" ? (c.dailyBudgetMinor ?? 0) : 0), 0);
  const currency = inMonth[0]?.currency ?? "USD";

  return (
    <>
      <PageHeader
        title="Campaign calendar"
        description="Every campaign across Meta, TikTok and Google on one timeline, from the schedules set when they were published."
        actions={
          <Link href="/campaigns" className="btn btn-outline">
            ← All campaigns
          </Link>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Link href={href(monthKey(year, month - 1))} className="btn btn-outline h-10 px-3" aria-label="Previous month">←</Link>
          <h2 className="m-0 min-w-[170px] text-center text-[18px] font-semibold tracking-[-.4px]">{title}</h2>
          <Link href={href(monthKey(year, month + 1))} className="btn btn-outline h-10 px-3" aria-label="Next month">→</Link>
          <Link href={href(monthKey(new Date().getUTCFullYear(), new Date().getUTCMonth()))} className="ml-1 text-[12px] font-semibold text-orange">Today</Link>
        </div>
        <div className="flex flex-wrap items-center gap-1 rounded-[7px] border border-line bg-surface p-[3px] text-[12px] font-medium">
          <Link href={href(monthKey(year, month), null)} className={`inline-flex min-h-8 items-center rounded-[5px] px-3 ${!filter ? "bg-ink text-paper" : "hover:bg-paper"}`}>All</Link>
          {(Object.keys(PLATFORM_NAMES) as Platform[]).map((p) => (
            <Link key={p} href={href(monthKey(year, month), p)} className={`inline-flex min-h-8 items-center gap-1.5 rounded-[5px] px-3 ${filter === p ? "bg-ink text-paper" : "hover:bg-paper"}`}>
              <PlatformLogo name={p} size={12} mono={filter === p} />
              {PLATFORM_NAMES[p]}
            </Link>
          ))}
        </div>
      </div>

      <div className="campaign-summary">
        <div><span>Running this month</span><strong>{inMonth.length}</strong></div>
        <div><span>Active now</span><strong>{inMonth.filter((c) => c.status === "active").length}</strong></div>
        <div><span>Ending this month</span><strong>{inMonth.filter((c) => { const e = campaignSpan(c).end; return e !== null && e <= monthEnd; }).length}</strong></div>
        <div><span>Active daily budget</span><strong>{money(budget, currency)}</strong></div>
      </div>

      {campaigns.length === 0 ? (
        <div className="panel flex flex-col items-start gap-3 border-dashed p-6">
          <CalendarIcon width={26} height={26} className="text-orange" />
          <div className="font-serif text-[22px] italic">No published campaigns yet.</div>
          <p className="m-0 max-w-[56ch] text-[13px] text-muted">Campaigns appear here from their start date to their end date once they are published. Set the dates in the campaign builder’s budget step.</p>
          <Link href="/campaigns" className="btn btn-dark h-11">Go to campaigns</Link>
        </div>
      ) : (
        <>
          {/* Month grid (tablet and up) */}
          <section className="panel hidden overflow-hidden md:block" aria-label={`Campaigns in ${title}`}>
            <div className="grid grid-cols-7 border-b border-line bg-paper">
              {WEEKDAYS.map((d) => (
                <span key={d} className="px-2.5 py-2 text-[10px] font-semibold uppercase tracking-[1.2px] text-muted">{d}</span>
              ))}
            </div>
            {weeks.map((week) => {
              const bars = layoutWeek(week, campaigns);
              const shown = bars.filter((b) => b.lane < MAX_LANES);
              const hidden = bars.length - shown.length;
              const lanes = Math.max(1, Math.min(MAX_LANES, ...shown.map((b) => b.lane + 1)));
              return (
                <div key={week[0]!.toISOString()} className="relative border-b border-line last:border-b-0">
                  <div className="pointer-events-none absolute inset-0 grid grid-cols-7">
                    {week.map((d) => {
                      const outside = d.getUTCMonth() !== month;
                      return <span key={d.toISOString()} className={`border-r border-line last:border-r-0 ${outside ? "bg-paper/70" : ""}`} />;
                    })}
                  </div>
                  <div className="relative grid grid-cols-7 gap-y-1 pb-2.5" style={{ gridTemplateRows: `28px repeat(${lanes}, 26px)${hidden ? " 18px" : ""}` }}>
                    {week.map((d, i) => {
                      const isToday = d.getTime() === today;
                      const outside = d.getUTCMonth() !== month;
                      return (
                        <span key={d.toISOString()} style={{ gridColumn: i + 1, gridRow: 1 }} className="px-2.5 pt-1.5">
                          <span className={`tabular inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[12px] font-semibold ${isToday ? "bg-orange text-white" : outside ? "text-muted/60" : "text-ink"}`}>
                            {d.getUTCDate()}
                          </span>
                        </span>
                      );
                    })}
                    {shown.map((b) => {
                      const c = b.item;
                      const quiet = c.status !== "active";
                      return (
                        <Link
                          key={c.id}
                          href={`/campaigns/${c.id}`}
                          title={`${c.name} · ${PLATFORM_NAMES[c.platform]} · ${c.status} · ${rangeLabel(c)}`}
                          style={{ gridColumn: `${b.startCol + 1} / ${b.endCol + 2}`, gridRow: b.lane + 2 }}
                          className={`mx-1 flex min-w-0 items-center gap-1.5 border px-2 text-[11px] font-semibold hover:brightness-95 ${BAR[c.platform]} ${quiet ? "opacity-60" : ""} ${b.continuesLeft ? "rounded-l-none border-l-0 ml-0" : "rounded-l-[6px]"} ${b.continuesRight ? "rounded-r-none border-r-0 mr-0" : "rounded-r-[6px]"}`}
                        >
                          <PlatformLogo name={c.platform} size={11} />
                          <span className="truncate">{c.name}</span>
                          {c.status === "paused" ? <span className="shrink-0 font-normal">· paused</span> : null}
                        </Link>
                      );
                    })}
                    {hidden ? (
                      <span style={{ gridColumn: "1 / 8", gridRow: lanes + 2 }} className="px-3 text-[11px] text-muted">
                        +{hidden} more this week · see the list below
                      </span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </section>

          {/* Agenda (every size; the only view on phones) */}
          <section className="flex flex-col gap-3" aria-label={`${title} agenda`}>
            <div className="flex items-baseline justify-between">
              <span className="eyebrow">Running in {title}</span>
              <span className="text-[12px] text-muted">{inMonth.length} campaign{inMonth.length === 1 ? "" : "s"}</span>
            </div>
            {inMonth.length === 0 ? (
              <div className="panel p-5 text-[13px] text-muted">Nothing runs this month{filter ? ` on ${PLATFORM_NAMES[filter]}` : ""}. Try another month.</div>
            ) : (
              <ul className="panel m-0 list-none overflow-hidden p-0">
                {inMonth.map((c) => (
                  <li key={c.id} className="border-b border-line last:border-b-0">
                    <Link href={`/campaigns/${c.id}`} className="grid items-center gap-2 px-4 py-3 hover:bg-paper sm:grid-cols-[minmax(0,1fr)_180px_110px]">
                      <span className="flex min-w-0 items-center gap-2">
                        <PlatformLogo name={c.platform} size={14} />
                        <span className="truncate text-[14px] font-semibold">{c.name}</span>
                      </span>
                      <span className="tabular text-[12px] text-muted">{rangeLabel(c)}</span>
                      <span className="flex items-center gap-2 sm:justify-end">
                        <StatusChip status={c.status} />
                        <span className="tabular text-[12px] text-muted">{money(c.dailyBudgetMinor, c.currency)}/d</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </>
  );
}
