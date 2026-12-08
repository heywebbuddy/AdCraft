/**
 * Month layout for the campaign calendar: weeks (Monday first, UTC days) and, per week, one bar
 * per campaign running in it, packed into lanes so bars never overlap. Pure, so it is tested
 * without a database.
 */

export type CalendarCampaign = {
  id: string;
  createdAt: Date;
  status: string;
  schedule: { startAt?: string; endAt?: string };
};

export type Span = { start: Date; end: Date | null };

export type WeekBar<T> = {
  item: T;
  /** 0 = Monday … 6 = Sunday, inclusive. */
  startCol: number;
  endCol: number;
  /** The campaign started before this week / runs past it. */
  continuesLeft: boolean;
  continuesRight: boolean;
  lane: number;
};

const DAY = 86_400_000;

/** Midnight UTC of the given instant. */
export function utcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function valid(iso: string | undefined): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** When a campaign runs: its schedule, or from creation until stopped. `end: null` = ongoing. */
export function campaignSpan(c: CalendarCampaign): Span {
  const start = utcDay(valid(c.schedule.startAt) ?? c.createdAt);
  const endAt = valid(c.schedule.endAt);
  const end = endAt ? utcDay(endAt) : null;
  return { start, end: end && end < start ? start : end };
}

/** Parse `?month=YYYY-MM`; anything else is the month containing `now`. */
export function parseMonth(value: string | undefined, now = new Date()): { year: number; month: number } {
  const m = value?.match(/^(\d{4})-(\d{2})$/);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]) - 1;
    if (year >= 2000 && year <= 2100 && month >= 0 && month <= 11) return { year, month };
  }
  return { year: now.getUTCFullYear(), month: now.getUTCMonth() };
}

export function monthKey(year: number, month: number): string {
  const d = new Date(Date.UTC(year, month, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** The Monday-first weeks that cover a month, each as seven UTC days. */
export function monthWeeks(year: number, month: number): Date[][] {
  const first = new Date(Date.UTC(year, month, 1));
  const offset = (first.getUTCDay() + 6) % 7; // Monday = 0
  let cursor = new Date(first.getTime() - offset * DAY);
  const last = new Date(Date.UTC(year, month + 1, 0));
  const weeks: Date[][] = [];
  while (cursor <= last) {
    weeks.push(Array.from({ length: 7 }, (_, i) => new Date(cursor.getTime() + i * DAY)));
    cursor = new Date(cursor.getTime() + 7 * DAY);
  }
  return weeks;
}

export function overlaps(span: Span, from: Date, to: Date): boolean {
  return span.start <= to && (span.end === null || span.end >= from);
}

/** Bars for one week, packed into the fewest lanes (earliest start first, longest first). */
export function layoutWeek<T extends CalendarCampaign>(week: Date[], items: T[]): WeekBar<T>[] {
  const from = week[0]!;
  const to = week[6]!;
  const bars = items
    .map((item) => ({ item, span: campaignSpan(item) }))
    .filter(({ span }) => overlaps(span, from, to))
    .map(({ item, span }) => {
      const startCol = span.start < from ? 0 : Math.round((span.start.getTime() - from.getTime()) / DAY);
      const endCol = span.end === null || span.end > to ? 6 : Math.round((span.end.getTime() - from.getTime()) / DAY);
      return { item, startCol, endCol, continuesLeft: span.start < from, continuesRight: span.end === null || span.end > to, lane: 0 };
    })
    .sort((a, b) => a.startCol - b.startCol || b.endCol - b.startCol - (a.endCol - a.startCol) || a.item.id.localeCompare(b.item.id));
  const laneEnds: number[] = [];
  for (const bar of bars) {
    let lane = laneEnds.findIndex((end) => end < bar.startCol);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(bar.endCol);
    } else laneEnds[lane] = bar.endCol;
    bar.lane = lane;
  }
  return bars;
}
