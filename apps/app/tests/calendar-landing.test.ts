import { test } from "node:test";
import assert from "node:assert/strict";
import { campaignSpan, layoutWeek, monthKey, monthWeeks, parseMonth } from "../src/lib/campaign-calendar";
import { landingFromHtml } from "../src/lib/landing-text";

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

test("month grids start on Monday and cover the whole month", () => {
  const weeks = monthWeeks(2026, 11); // December 2026 starts on a Tuesday
  assert.equal(weeks[0]![0]!.toISOString().slice(0, 10), "2026-11-30");
  assert.equal(weeks.at(-1)![6]!.toISOString().slice(0, 10), "2027-01-03");
  assert.equal(weeks.length, 5);
  for (const w of weeks) assert.equal(w.length, 7);
  assert.equal(monthWeeks(2026, 1).length, 5, "February 2026 starts on a Sunday, so its first week begins in January");
  assert.equal(monthWeeks(2027, 1).length, 4, "February 2027 starts on a Monday and fills exactly four weeks");
});

test("month parameters are validated and wrap across years", () => {
  assert.deepEqual(parseMonth("2026-03"), { year: 2026, month: 2 });
  assert.deepEqual(parseMonth("2026-13", new Date("2026-12-08T10:00:00Z")), { year: 2026, month: 11 });
  assert.deepEqual(parseMonth("../etc", new Date("2026-12-08T10:00:00Z")), { year: 2026, month: 11 });
  assert.equal(monthKey(2026, 12), "2027-01");
  assert.equal(monthKey(2026, -1), "2025-12");
});

test("a campaign runs from its schedule, or from creation until stopped", () => {
  const base = { id: "a", status: "active", createdAt: new Date("2026-12-02T15:30:00Z") };
  assert.deepEqual(campaignSpan({ ...base, schedule: {} }), { start: day("2026-12-02"), end: null });
  assert.deepEqual(campaignSpan({ ...base, schedule: { startAt: "2026-12-05T09:00:00Z", endAt: "2026-12-09T23:00:00Z" } }), { start: day("2026-12-05"), end: day("2026-12-09") });
  assert.deepEqual(campaignSpan({ ...base, schedule: { startAt: "2026-12-05T09:00:00Z", endAt: "2026-12-01T00:00:00Z" } }), { start: day("2026-12-05"), end: day("2026-12-05") }, "an end before the start collapses to one day");
  assert.deepEqual(campaignSpan({ ...base, schedule: { startAt: "garbage" } }).start, day("2026-12-02"));
});

test("week bars clip to the week and pack into the fewest lanes", () => {
  const week = monthWeeks(2026, 11)[1]!; // Mon 7 – Sun 13 December
  const mk = (id: string, start: string, end?: string) => ({ id, status: "active", createdAt: day(start), schedule: { startAt: `${start}T08:00:00Z`, ...(end ? { endAt: `${end}T20:00:00Z` } : {}) } });
  const bars = layoutWeek(week, [
    mk("long", "2026-11-20"), // ongoing, started last month
    mk("mon-tue", "2026-12-07", "2026-12-08"),
    mk("thu-fri", "2026-12-10", "2026-12-11"),
    mk("tue-thu", "2026-12-08", "2026-12-10"),
    mk("later", "2026-12-20", "2026-12-24"),
  ]);
  const by = Object.fromEntries(bars.map((b) => [b.item.id, b]));
  assert.equal(bars.length, 4, "a campaign outside the week is left out");
  assert.deepEqual([by.long!.startCol, by.long!.endCol, by.long!.continuesLeft, by.long!.continuesRight], [0, 6, true, true]);
  assert.deepEqual([by["mon-tue"]!.startCol, by["mon-tue"]!.endCol], [0, 1]);
  assert.equal(by.long!.lane, 0);
  assert.equal(by["mon-tue"]!.lane, 1);
  assert.equal(by["thu-fri"]!.lane, 1, "reuses the lane freed after Tuesday");
  assert.equal(by["tue-thu"]!.lane, 2, "overlaps both, so it needs its own lane");
});

test("landing pages give a title, a description and clean visible text", () => {
  const html = `<!doctype html><html><head><title>Rival &amp; Co · Night cream</title>
    <meta name="description" content="Calm skin by morning.">
    <meta property="og:title" content="Overnight Recovery Balm">
    <script>window.tracking = "ignore me";</script><style>.x{color:red}</style></head>
    <body><nav>Home Shop About</nav><h1>Wake up to calm skin</h1><p>Rated 4.8 by 2,000 customers.</p>
    <!-- hidden --><footer>© Rival</footer></body></html>`;
  const page = landingFromHtml(html);
  assert.equal(page.title, "Overnight Recovery Balm", "Open Graph title wins over <title>");
  assert.equal(page.description, "Calm skin by morning.");
  assert.match(page.excerpt!, /Wake up to calm skin\. Rated 4\.8 by 2,000 customers\./);
  assert.doesNotMatch(page.excerpt!, /tracking|color:red|Home Shop|hidden|© Rival/);
  const long = landingFromHtml(`<body><p>${"word ".repeat(2000)}</p></body>`, 100);
  assert.ok(long.excerpt!.length <= 101);
  assert.ok(long.excerpt!.endsWith("…"));
  assert.deepEqual(landingFromHtml(""), { title: undefined, description: undefined, excerpt: undefined });
});
