# UNLOCK — Opportunity Optimization Engine

**Small actions. Bigger futures.**

Most platforms help students *find* opportunities. UNLOCK helps them decide which ones they can **actually pursue** with limited time and money. You enter opportunities (scholarships, internships, schools, hackathons), the actions they require (transcript, language proof, letters…) and your resources. UNLOCK computes the **proven-optimal action plan**, explains every exclusion, and shows the **smallest change that unlocks strictly more**.

> UNLOCK does not search the web for opportunities and does not predict admissions. "Unlocked" means *the modelled requirements are met before the deadline*. All demo data is fictitious.

## What it does

| Capability | What you see | Where |
|---|---|---|
| **Opportunity Genome** | AND/OR requirements, deadlines, weights, eligibility, separate confirmation of requirements and eligibility | Studio |
| **Shared Action Graph** | One action (e.g. a transcript) feeds every opportunity that needs it; costed once | Universe |
| **Unlock Solver** | Exact optimum under budget, horizon and *each* deadline, with ordered schedule and per-opportunity reasons | Lab, Plan |
| **Unlock Delta** | Minimal +MRU alone, +days alone, and non-dominated joint options for a strictly better score, each with a witness plan | Lab |
| **Unlock Ladder** | Exact best score as money (or time) grows; click a step to apply | Lab |
| **Possibility Frontier** | Non-dominated plans in cost × time × score, from real solutions only | Lab |
| **Price of Inclusion** | "What would it take to also get X?" — forced-inclusion trade-off or minimal extra resources | Lab |
| **Optimizer vs naive strategies** | Same constraints, measured live: listed order, earliest deadline, cheapest next | Lab |
| **Bottleneck intelligence** | Local degree and immediate unlocks *vs* global keystone loss (exact counterfactual) | Universe |
| **Adaptive Rescue** | "Can't do it" → recompute, show kept/lost/gained, undo; "Done" moves day zero forward without double counting | Plan |
| **Evidence X-Ray** | Source URL, locator, brief excerpt, check date, validation status; never auto-confirms a requirement | Studio |
| **Opportunity Ripple** | Nodes whose status really changed pulse after each change | Universe |
| **Decision Replay** | Recorded runs (input + engine version + result fingerprint) re-run and verified | Plan |
| **Secure workspace** | Supabase Auth + Postgres, RLS on every table, atomic save with revision conflicts | Cloud mode |

## Quick start

```bash
npm install
npm run dev          # http://localhost:5173 — demo mode works with no configuration
npm test             # domain + oracle tests and the database/RLS tests
npm run build        # strict typecheck + production build
```

Without Supabase variables the app runs in **demo mode**: fictitious scenarios, data kept in this browser (localStorage), clearly labelled `Demo · local`.

### Cloud mode (Supabase)

1. Create a Supabase project and enable Email auth.
2. Apply the migration `supabase/migrations/20261209000000_unlock_schema.sql`, either in the SQL editor or with `supabase db push` (Supabase CLI).
3. Copy `.env.example` to `.env.local` and fill in **only public values**:
   ```
   VITE_SUPABASE_URL=https://<project>.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=<publishable / anon key>
   ```
   The app refuses to start cloud mode if it detects a secret or `service_role` key.
4. `npm run dev`, then sign up, create a workspace "In cloud", save, reload.

## Model and assumptions (shown in the app too)

- Pending actions run **sequentially** on one resource (you): no parallelism, no preemption, no administrative calendars.
- Costs are whole MRU and durations whole days. Both are **your estimates**.
- Completed actions cost 0 and take 0 days at day zero, and are never charged again. "Done" in the Plan subtracts cost and days from your remaining resources and from deadlines.
- Unavailable actions, and actions whose prerequisite is unavailable, are never chosen.
- An opportunity counts only if: eligibility is confirmed, its requirement list is confirmed complete, each requirement is confirmed, and its expression is met **on or before its own deadline**. Otherwise it is `CONDITIONAL`, excluded from the score, but the app tells you if the plan would meet it.
- Extending your horizon never moves an official deadline.
- Policies: `COUNT` (number of opportunities) or `VALUE` (sum of weights). Tie-break: score ↓, count ↓, cost ↑, duration ↑, action ids lexicographic.
- Statuses: `READY`, `FEASIBLE` (shown as *Unlocked*), `CONDITIONAL`, `INELIGIBLE`, `EXPIRED`, `BLOCKED`, `NOT_SELECTED`, `UNKNOWN`, plus an `At risk` flag when the margin is ≤ your declared threshold.

### Solver

Exact dynamic programming over states (set of executed actions, coverage acquired on time), layer by layer. Cost and duration depend only on the set, and coverage only grows, so an entry is dropped only when another entry with the same set has a superset of the coverage and a lexicographically ≤ order. That is a dominance proof, not a heuristic. The explored space does not depend on budget or horizon, so one exploration answers the solve, Delta, Ladder, Frontier, Price of Inclusion and Keystones exactly. The search has an explicit state cap. If the cap is hit, the result is labelled **"Best found · not proven optimal"** and no `BLOCKED`/`NOT_SELECTED` claim is made.

## Limits

- At most **12 pending actions** and 24 opportunities per workspace (exact search).
- Sequential single-resource schedule only. This is not real parallel planning.
- Requirement leaves reference actions. "Facts" (e.g. a GPA) are modelled as completed actions.
- The Studio editor handles one-level AND/OR rules per requirement (several requirements are ANDed). Deeper stored rules are shown read-only.
- Results are computed in the browser. Saved runs are labelled `client_simulation`, never "server certified".
- No AI extraction, no PDF storage, no Realtime, no Arabic/RTL UI yet (P1/P2 in the spec).

## Verification (what was actually run)

| Check | Command | Status |
|---|---|---|
| Strict TypeScript + production build | `npm run build` | passing |
| Golden scenario (all 6 cases + joint Delta + deadline case) | `npm test` | passing |
| Independent brute-force oracle (no shared code) on the golden grid and 600 seeded random workspaces: plan, score, cost, duration, Delta budget, Delta time | `npm test` | passing |
| Migration + RLS on PostgreSQL 17 (PGlite, in-process) with two users: isolation, spoofing, anon denial, stale-revision conflict, cycle/dangling/invalid refusals, cross-workspace FK, append-only runs | `npm test` | passing |
| Mutation check: disabling RLS on `actions` makes the isolation test fail | manual | done |
| Rendered UI (desktop 1440 px, mobile 390 px), golden & showcase flows, rescue, replay | headless Chrome screenshots | done |
| **Against a hosted Supabase project** (real Auth emails, PostgREST, two real accounts) | — | **not verified**: no project keys were available |

The PGlite tests use a stand-in for Supabase's `auth` schema (`auth.users`, `auth.uid()` from the JWT `sub` claim). They are strong evidence for the SQL, but they are not a hosted-Supabase test.

## Project structure

```
src/domain/          pure TypeScript: types, validation (zod), expressions, graph, solver, counterfactuals, baselines, scenarios
src/application/     use cases (analyze, replay) and repository ports
src/infrastructure/  Supabase client/repository/mapping, local demo repository
src/app/             providers (auth, workspace), router, shell
src/features/        landing, auth, home, studio, universe, lab, plan
src/components/      UI primitives, status meta, charts
src/tests/           engine tests + independent oracle
supabase/            migrations and database tests
docs/                architecture decisions and demo script
```

## Data & privacy

- Never upload identity documents. UNLOCK only needs titles, costs, durations and links.
- Demo data uses the reserved `example.org` domain and invented programme names.
- Only the publishable key reaches the browser. All RPCs are `SECURITY INVOKER` with explicit `EXECUTE` grants.
