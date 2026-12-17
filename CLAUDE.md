# CLAUDE.md

Vuong's personal toolbox — `toolbox.vuongho.me`, a collection of small
independent tools. Homepage lists the tools; each tool links back to the
homepage.

## Repo map

- `apps/homepage/` — Vite + React + TS landing page: a plain list of tools,
  registry in `src/tools.ts` (entries can link off-site, e.g. Claude RC on
  the homelab) — see `docs/adr/0008-homepage-plain-list.md`
- `apps/<tool-name>/` — one independent app per tool (own deps/styling/
  stack; default is Vite + React + TS but nothing forces it — see
  `docs/adr/0001-monorepo-npm-workspaces.md`). Each tool also has its own
  `CLAUDE.md`, `docs/adr/`, and `docs/progress/` — see "Docs are split
  per-app" below. Current tools: `pdf-redactor`, `audio-transcriber`,
  `trip-planner`, `study-assistant` (Cloud Run backend in
  `apps/study-assistant/api/`, deployed by CI), `churn-machine` (bank bonus
  deals + planner + account tracker; its deal data is fetched from Doctor of
  Credit at build time), `njtransit-bus` (next NJ Transit bus between two
  stops, live; Cloud Run backend in `apps/njtransit-bus/api/` holding the
  NJ Transit developer login, deployed by CI; plus a sideloaded Galaxy
  Watch app in `apps/njtransit-bus/wear/`).
- `scripts/combine-dist.mjs` — merges every app's `dist/` into one root
  `dist/` before deploy (homepage at root, each tool under `/<tool-name>/`)
- `firebase.json` / `.firebaserc` — single Hosting site (`toolbox`) on the
  shared `vuonghome` GCP project
- `.github/workflows/deploy.yml` — CI/CD, deploys `dist/` to Firebase
  Hosting on push to `main` and weekly on Mondays (see
  `docs/adr/0007-daily-scheduled-deploy.md`); refreshes churn-machine's
  deals before building (once a month and on manual runs, Gemini reads
  changed deal terms and the step commits them back to main); also deploys the study-assistant and
  njtransit-bus Cloud Run APIs (each only when its code changed), builds
  njtransit-bus's watch app when it changed (committing the APK back to main),
  and publishes Firestore rules
- `docs/homelab-dokku.md` — setup checklist for the Dokku VM on the user's
  Proxmox box, where always-on backends go (see
  `docs/adr/0009-homelab-dokku-for-always-on-backends.md`)
- `docs/` — toolbox-wide only, see below

## Docs are split per-app — read the right `CLAUDE.md`/`docs/` for the job

If you're working inside `apps/<tool-name>/`, read that app's own
`CLAUDE.md` first — it has that tool's architecture notes and points at its
own `docs/adr/`/`docs/progress/`. This root `CLAUDE.md` and root `docs/`
cover only what's genuinely toolbox-wide: repo/monorepo structure, shared
GCP infrastructure, the build/deploy pipeline, or anything spanning more
than one app — plus light metadata about the tools as a whole (e.g. "tool X
was added, see its own docs"), never a tool's own implementation decisions
or day-to-day build log. See
[ADR 0005](docs/adr/0005-per-app-docs-and-claude-md.md) for the reasoning
and the full mapping of what moved where.

## Before changing anything architectural

Read `docs/adr/` first (and the relevant app's own `docs/adr/` if the
change is scoped to one tool). Each file is one decision with its
reasoning. If you're about to make a different choice than what's recorded
there, add a new ADR (or mark the old one superseded) — don't silently
deviate. A cross-reference from an app-level ADR to a root one (or vice
versa) is written out explicitly as "toolbox-wide" so it's clear when a
reference crosses that boundary.

## New features must fit the existing ones — raise conflicts, don't decide them

When adding a feature to a tool, check how it interacts with everything that
tool already does, not just the screen you're touching: trace every place the
data it adds or changes flows (stored data and its keys, scoring/grading,
caches and hashes, other screens that list or count the same things, deletes
and cleanup, offline/mock modes). Fix the plain fits yourself and say what you
checked. Where the new feature genuinely conflicts with existing behavior, or
the fix means changing how something already works (e.g. relaxing an old
invariant, invalidating stored data, a UX trade-off), **bring it up with the
user** — what conflicts, the options, and your recommendation — and let them
decide before building it. Don't quietly pick a resolution.

## Progress logging — one file per day, not per session

`docs/progress/YYYYMMDD.md` — **one file per calendar day**, not one per
session or per chunk of work — at the root for toolbox-wide work, or inside
`apps/<tool-name>/docs/progress/` for work scoped to one tool. At the end
of a work session (or a meaningfully complete chunk), append a
`## HH:MM — title` section to **today's** file (root, app-level, or both if
the session touched both scopes) summarizing:
- What changed
- Decisions made (and whether they need a new/updated ADR)
- Open TODOs / what's blocked and on what

If today's file doesn't exist yet, create it. If it does, add a new `##`
section to it — don't create a second file for the same day. Only start a
new file when the calendar date changes. Edit a prior day's file only to
fix an error in it, not to add new entries — new entries always go in
today's file.

At the **start** of a session, read the most recent file in root
`docs/progress/` (sorted by filename) to see where things left off
toolbox-wide, and — if the session is working inside a specific app — that
app's own most recent `docs/progress/` file too.

## Running things

```bash
npm install                # once, at repo root
npm run dev:homepage       # start the homepage dev server
npm run dev:pdf-redactor   # start the PDF Redactor dev server
npm run dev:audio-transcriber
npm run dev:trip-planner
npm run dev:study-assistant
npm run dev:churn-machine
npm run dev:njtransit-bus  # needs its API running locally, see apps/njtransit-bus/CLAUDE.md
npm run build              # build every app (apps/*/dist)
npm run combine            # merge every app's dist/ into root dist/
```

GCP project: `vuonghome` (shared across all `*.vuongho.me` subdomains, see
`docs/adr/0002-shared-gcp-project-vuonghome.md`). Region for any per-tool
Cloud Run/Firestore resources: `us-central1`.

## Test the production build for anything Worker/module-loading-sensitive

`npm run dev` (Vite dev server, live unbundled ESM) and the actual
production bundle (single minified chunk) can genuinely behave
differently for Web Worker construction and module resolution — not just
theoretically, this shipped a real crash once in pdf-redactor (see
`apps/pdf-redactor/docs/adr/0005-export-real-parallelism-and-skip-passthrough.md`'s
addendum). Before pushing a change that touches `new Worker(...)`,
dynamic imports, or anything else sensitive to how modules get bundled,
verify it against the real build, not just dev mode:

```bash
npm run build && npm run combine && npx firebase-tools serve --only hosting --port 5055
```

then exercise the actual feature at `http://localhost:5055/<tool>/`.
Passing in dev mode is not sufficient evidence for these cases. This rule
is toolbox-wide (applies to any tool, not just the one that surfaced it),
which is why it lives here rather than in one app's own `CLAUDE.md`.

## `firebase.json` `hosting.headers` can't be verified locally at all

Neither `firebase-tools serve` nor `firebase-tools emulators:start` applies
`hosting.headers` rules — confirmed by testing a deliberately broad
`"source": "**"` rule that still never showed up on any local response (see
`apps/audio-transcriber/docs/adr/0001-audio-transcriber-coop-coep-headers.md`'s
addendum). Real deployed Hosting does apply them. If you add or change a
`headers` rule, verify it with a temporary preview channel instead:

```bash
npx firebase-tools hosting:channel:deploy <channel-name> --project vuonghome --expires 2h
# curl -sD - -o /dev/null https://<preview-url>/<path> | grep -i <header>
npx firebase-tools hosting:channel:delete <channel-name> --project vuonghome --site toolbox-vuonghome --force
```
