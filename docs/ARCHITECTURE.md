# Architecture & decisions

Layers: **UI (features, components) → application (analyze, ports) → domain (pure) ← infrastructure (Supabase, local)**. The domain imports nothing from React, the browser or Supabase.

## ADR-1 — Exact solver in pure TypeScript, client-side
*Decision.* The solver is a pure TS dynamic programme over (action set, on-time coverage) states, with a proven dominance rule. It runs in the browser.
*Why.* It is testable against an independent oracle, Lab sliders get instant feedback (~ms), and nothing needs a server to be trusted.
*Consequence.* Saved runs are labelled `client_simulation` (DB check constraint). A server RPC solver would require demonstrated parity, which was not done.

## ADR-2 — One exploration, many answers
*Decision.* The state space is explored once, independent of budget and horizon. Solve, Delta (budget-only, time-only, joint Pareto), Ladder, Frontier, Price of Inclusion and Keystones are filters over the same candidates.
*Why.* Every number then has a witness plan, and the answers are mutually consistent.
*Consequence.* The cache key excludes budget, horizon and policy, so slider moves do not re-explore.

## ADR-3 — Atomic save RPC with optimistic concurrency
*Decision.* `save_workspace(id, expected_revision, payload)` (SECURITY INVOKER) replaces a workspace's content in one transaction. It checks the revision, leaf references and cycles.
*Why.* Multi-table writes from the client are not atomic. A stale tab must not silently overwrite newer data.
*Consequence.* A conflict is reported to the UI with two choices: load the latest version, or keep mine as a copy.

## ADR-4 — Composite foreign keys for workspace integrity
Every child table has `unique (workspace_id, id)`, and references go through `(workspace_id, …)`. A requirement, dependency or evidence row cannot point into another workspace, even one owned by the same user.

## ADR-5 — Custom SVG graph instead of React Flow
*Decision.* The Shared Action Graph uses a deterministic bipartite layout: actions in plan order on the left, opportunities by status on the right. It is drawn as HTML nodes over an SVG edge layer.
*Why.* Stable layouts give a readable demo, full control of Ripple and Genome Rings, accessible buttons, a smaller bundle, and one dependency fewer. The cahier allowed an accessible SVG fallback.
*Consequence.* Zoom uses buttons rather than free pan. A list view is the accessible and mobile alternative.

## ADR-6 — Demo mode is a first-class adapter
`DemoRepository` implements the same port as `SupabaseRepository`, backed by localStorage, with revision conflicts between tabs. The UI always labels the source (`Demo · local` / `Cloud`). Demo data is never presented as cloud persistence.

## Original visual language
"Scientific instrument" dark UI: mono numeric readouts, hairline grid, one lime accent for "unlocked". The **Genome Ring** draws each opportunity as a ring with one segment per requirement (met / planned / draft / impossible). Every status pairs colour with an icon and a word. Reduced motion is respected.
