# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

- `npm run dev` — Next.js dev server (the dev box runs at `http://devbox:3000`, not localhost).
- `npm run build` — production build.
- `npm test` — Jest unit + lightweight integration tests. `jest.config.ts` pins `maxWorkers: 1` because integration tests share the local Supabase DB; do not re-enable parallelism.
- `npm test -- <pattern>` or `npx jest tests/unit/<file>` — single file / pattern.
- `npm run test:e2e` — Playwright suite. `playwright.config.ts` boots `npm run dev -- --port 3000` and reuses an existing server locally (`reuseExistingServer: !CI`).
- `npm run seed:today` — inserts a `games` row for today in the local Supabase.
- `scripts/push-supabase-auth.sh` — push `supabase/templates/*` auth email templates to the hosted project.
- `npx tsc --noEmit` — type check.

Tests require a running local Supabase (`supabase start`). `jest.setup-env.ts` loads `.env.local` into each worker because `next/jest` doesn't propagate env to workers.

## Architecture

### Stack
Next.js 16 App Router + React 19 + Tailwind v4 + Supabase (auth + Postgres) + Resend (email). Deployed on Vercel.

### Data model (`supabase/migrations/*.sql`)
Three tables in `public`: `players` (profile fields keyed to `auth.users.id`; email lives on `auth.users`), `games` (one row per play day, `game_date UNIQUE`, status `scheduled|cancelled|completed`), `rsvps` (unique per `(game_id, player_id)`, status `in|out|maybe`, `guests 0..10`, `note <= 100 chars`). A `handle_new_user` trigger creates the `players` row on auth signup.

### Supabase client flavors (`lib/supabase/`)
Three clients with different trust levels — **do not mix**:
- `server.ts` → RSCs and route handlers, anon key, reads/writes cookies via `next/headers`.
- `browser.ts` → client components, anon key.
- `admin.ts` → service-role key, **server-only**, used for privileged ops (cron jobs, signup). Never import from a client component.

Session refresh lives in `proxy.ts` (root-level middleware equivalent); its matcher skips static assets. All authenticated routes rely on it running first.

### Environment (`lib/env.ts`)
All env reads funnel through this module, which throws at module init if a required var is missing — fail-fast is intentional. `NEXT_PUBLIC_*` vars use literal `process.env.NEXT_PUBLIC_X` access so Next.js can inline them into the client bundle; dynamic `process.env[name]` access would come back `undefined` in the browser. See `.env.example` for the full set.

### Date/timezone (`lib/date.ts`)
`APP_TIMEZONE` (IANA) is the single source of truth for "today." Everything that needs a game date goes through `getToday()` — never `new Date().toISOString().slice(0,10)`. `isGameDay()` enforces M–F.

### Scoreboard (`lib/scoreboard.ts`)
`getTodayScoreboard()` returns a discriminated union `{ state: "no-game" | "cancelled" | "scheduled" }`. Consumers must switch on `state` — there is no "empty scheduled" shape.

### RSVP-from-email (`lib/hmac.ts` + `app/api/auth/email/…`)
Reminder emails carry HMAC-SHA256 signed tokens (`player_id:game_id:status:expires_at`) so a user can RSVP without an active session. `verifyToken` is timing-safe and enforces expiry. Secret lives in `HMAC_SECRET`.

### Scheduled jobs (Vercel Schedules: `vercel.json` `schedules` → `lib/jobs/*`)
Two static schedules, both in `America/New_York` (DST-aware): `housekeeping` at 03:00 and `remind` at 08:00. On the Hobby plan, jitter is fixed at 15 min, so a run lands up to 15 min late. Both are **private function targets**: `app/api/cron/*/route.ts` export only `POST = handleSchedule(...)` from `@vercel/schedules`, carry the `schedule/v1beta` trigger in `vercel.json` `functions`, and have no public route and no auth secret. The routes are thin; the logic lives in `lib/jobs/housekeeping.ts` and `lib/jobs/remind.ts`, and is tested there. Failures call `notifyAdmin()` to email `ADMIN_EMAIL`. Function targets are **not retried**.

Schedules deliver **at least once**, so both jobs are idempotent:
- Housekeeping creates today's game via `ensureTodaysGame` (an upsert that ignores duplicates).
- The remind job skips at or after `REMIND_CUTOFF_LOCAL_HOUR` (10:00; games are at noon).
- It also creates today's game on game days if housekeeping hasn't run.
- It gates the send on an atomic DB claim: the `claim_game_reminder` RPC sets `games.reminder_claimed_at`, which is reclaimable after 5 min. After a send, it sets `reminder_sent_at`.
- It sends with a Resend idempotency key `remind-<gameId>` over a deterministic payload: recipients are sorted by id, and token expiry is anchored to 08:00 local.
- `classifySendResult` decides what each Resend error means. Only definite 4xx failures release the claim.

Manual runs need the Vercel CLI: `vercel schedules invoke <name>`. Execution history: `vercel schedules executions list <name> --since 1d`.

**Re-send today's reminder (before 10:00 ET):**
1. Check the logs or execution history. If the logs show `send-ok` or `idempotency-conflict`, the emails went out. Stop.
2. If the claim is stuck and nothing was sent, run this in the Supabase SQL editor: `update games set reminder_claimed_at = null where game_date = '<YYYY-MM-DD>' and reminder_sent_at is null;`
3. Run `vercel schedules invoke remind`. Resend dedupes the same game's batch for 24h.

**Rollback to legacy crons:**
1. Run `vercel schedules disable remind` and `vercel schedules disable housekeeping`. Verify both with `vercel schedules list`.
2. `git revert` the migration commit and deploy. Don't use Instant Rollback.
3. Confirm the dashboard lists the legacy Cron Jobs again.
4. Don't roll back between 08:00 and 13:00 ET on a game day after a reminder was sent. The legacy cron ignores the markers and would re-send.

### Signup gate
`SIGNUP_CODE_REQUIRED=true` makes `/join` demand `SIGNUP_CODE`. When unset/false, signups are open and `SIGNUP_CODE` is not required — `lib/env.ts` enforces this conditional requirement. UI and validation both honor the flag.

### Bot protection (Turnstile)
`/join` renders a Cloudflare Turnstile widget (`app/_components/TurnstileWidget.tsx`) and `/api/auth/signup` verifies the token server-side via `lib/turnstile.ts` before anything else. Supabase's own captcha setting does not cover this path: signup uses `auth.admin.inviteUserByEmail`, and admin API calls skip GoTrue's captcha. Local dev, tests and Vercel Preview use Cloudflare's test keys (see `.env.example`); `lib/env.ts` refuses a test secret when `VERCEL_ENV=production`. With test secrets the action/hostname checks are skipped because Cloudflare omits `action` and reports `example.com`. The site key reaches the client as a prop from `app/join/page.tsx` — client components must never import `lib/env`. Real keys only accept tokens issued on the hostnames in `TURNSTILE_HOSTNAMES` (`lib/turnstile.ts`), so `*.vercel.app` URLs fail with real keys — Preview must use test keys. `E2E_STUB_TURNSTILE=1` stubs only the client widget script in e2e; server-side siteverify still calls Cloudflare.

### OG images
`/og/[date]` renders a dynamic count card for the day's game — used by `app/page.tsx`'s `generateMetadata` for social cards.

## Testing notes

- `tests/unit/schema.test.ts` opens a raw `pg` connection to the local Supabase on `SUPABASE_DB_URL` — it's a schema assertion, not a unit test. Requires Supabase to be up.
- `tests/e2e/fixtures.ts` builds its own admin client directly from `process.env` rather than importing `lib/supabase/admin`, because Playwright's dynamic-import loader can't evaluate `lib/env.ts` from a CJS-context fixture. Don't "clean up" that duplication without understanding the loader issue (documented in the fixture).
- E2E tests share the local DB and a single Playwright `webServer`; they are not parallelizable.

## Conventions

- `@/` path alias → project root (wired in `tsconfig.json` and Jest's `moduleNameMapper`).
- Superpowers plans/specs under `docs/superpowers/` are historical snapshots. Do not retroactively edit them when the codebase changes.
- `/tmp/*` is gitignored. Put scratch artifacts (mockups, screenshot scripts, throwaway HTML) in the project's `tmp/` directory so they're viewable from the host, and keep them out of commits.
