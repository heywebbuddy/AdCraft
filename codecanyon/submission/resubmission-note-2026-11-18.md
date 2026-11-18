# Resubmission note — 18 November 2026

Paste the block below into the "Message to reviewer" field when resubmitting item **65560447**.
It answers the five findings from the 18 November review, in the reviewer's own order, naming the
file each one lives in so they can check quickly.

Main file to upload: `codecanyon/build/adcraft-1.0.0.zip` (446 files, 4.5 MiB).
Nothing else in the listing changed, so cover, gallery, description and fields can stay as they are.

---

Thank you for the detailed review. All five items are resolved. Each one now has a test that fails
if the behaviour comes back.

**1. Production dependency advisories** (`apps/app/package.json`)
`pnpm audit --prod` now reports 0 critical and 0 high, down from 1 critical and 10 high. Updated:
next 15.5.25 to 15.5.29 (the critical: unauthenticated RCE in the Image Optimization API), sharp
to 0.35.5, zod to 4.6.7, nodemailer to 10.6.0. The three transitive ones you named,
`@grpc/grpc-js`, `systeminformation` and `source-map-js`, are pinned through pnpm overrides in the
root `package.json`. Four further high advisories in nodemailer, which the report did not list,
are fixed by the same bump.

**2. Real ad accounts falling back to simulated data** (`packages/ads/src/registry.ts`)
`providerForAccount()` no longer returns the sandbox provider for a real account. When a
platform's credentials are missing it throws `PlatformNotConfiguredError`, naming the variables to
set. Sandbox accounts, identified by their `sandbox-` external id, are unaffected and still work
offline. A real connected account can no longer be handed fabricated metrics or told that
publishing succeeded.

**3. Credit accounting** (`apps/app/src/pipelines/`)
All four parts:
- Video, UGC and both static-ad paths now reserve credits through `reserveGenerationCredits()`
  before any provider is called. It locks the organisation row, re-reads the balance and writes
  the charge in one transaction, and is idempotent on the generation event id. Charging after the
  fact meant a workspace with no credits could generate and go negative.
- The static-ad check is now that same atomic reservation. The balance check in the server action
  remains, but only as a fast friendly redirect; it reads the request-cached context, so it was
  never a real guard.
- A run that produces offline placeholders because a provider key is absent costs 0 credits.
- A HeyGen-voiced video is no longer charged in full on a caption edit. HeyGen speaks the script
  inside the presenter step, so no voice asset is stored; treating that absence as "needs voice"
  made every re-run a full run. Failures refund, and a partial failure refunds the share of the
  sizes that did not render.

**4. Read-only members writing** (`apps/app/src/server/org.ts`)
Added `requireEditor()`, which is `requireOrg()` plus the role check, and applied it to 15 write
actions across briefs, videos, brands and products. `requireOrg()` only establishes which
workspace the request belongs to; because server actions are POST endpoints, hiding a button in
the UI stopped nothing. `selectBrand` is deliberately left open, as switching which brand you are
viewing is a read-only preference. The ad-platform connection callback now re-checks the role its
start route checks, since the state cookie proves where a flow began and not who is finishing it.

**5. Website import reaching internal addresses** (`apps/app/src/server/net.ts`)
The address check and the request now share a single DNS resolution. The guarded lookup is
installed on the outbound HTTP and HTTPS agents, so validation happens at connect time and a
short-TTL name can no longer answer publicly for the check and privately for the socket. Any
private, loopback, link-local, CGNAT or multicast answer rejects the whole lookup rather than
selecting a public record. The screenshot browser is restricted to the single verified address
with a catch-all deny, instead of a list of hostnames. One residual limitation is documented in
the source: a resolver rule cannot stop a subresource written as a bare IP literal, which needs no
DNS. That request is blind, as its response reaches only the screenshot and never the page author,
so it cannot be used to read internal data.

**Verification**: 62 automated tests pass, up from 48; typecheck and the production build are
clean. The new tests are `apps/app/tests/roles.test.ts`, `apps/app/tests/net.test.ts` and
`apps/app/tests/credits-pipelines.test.ts`. Run them with `pnpm test`.
