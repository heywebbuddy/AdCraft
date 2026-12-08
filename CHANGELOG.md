# Changelog

The full buyer guide, with a "How to use" section for every feature, is `documentation/index.html`.

## 1.1.0 - December 2026

- Added: **A/B copy lab.** Open "A/B copy" on any ad idea. The idea's copy is version A; the text model writes three challengers, each pulling a different persuasion lever, with predicted scores and the reasoning. Compare all four side by side with character counts against the brief's platform limits, then pick a winner (written back to the idea) or save a challenger as a new idea for a real split test.
- Added: **Competitor ad teardown** (`/teardowns`). Paste a competitor's ad and, optionally, its landing page. Get the hook, angle, offer, CTA, audience, emotional triggers and proof, a five-part scorecard, strengths, weak spots and three counter-angles for your brand. "Write the counter-brief" opens the brief form pre-filled.
- Added: **Campaign calendar** (`/campaigns/calendar`). A month view of every published campaign across Meta, TikTok and Google from their schedules, with a platform filter and an agenda list on phones.
- Added: per-plan switches for the copy lab and teardowns under Admin -> Settings -> Plan features (on by default), and their credit prices (`copyTest`, `teardown` in `CREDIT_COSTS`) on the plans page.
- Improved: the read-only public demo (`DEMO_MODE`) seeds a copy test and two teardowns.
- Database: migration `0009_copy_lab_teardowns` adds the `copy_tests` and `ad_teardowns` tables. Additive only. Docker and the embedded database apply it on start; otherwise run `pnpm --filter @adcraft/db db:migrate`.

Both AI features use the text model already configured for ad ideas (Claude, or any OpenAI-compatible model from Admin -> Models). No new keys or accounts. Without a text key they return labelled sample output, free of charge.

## 1.0.0 - November 2026

- First CodeCanyon release.
