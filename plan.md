# GridBench OPF Lab — Implementation Plan

## Product scope and architecture

GridBench is an online engineering workspace for comparing a conventional OPF reference with a neural-network prediction across 14–300 bus cases. The first runnable benchmark is a transparent **synthetic DC-OPF demo**, not a licensed DIgSILENT PowerFactory integration or an IEEE test-case data bundle. It will use an actual linear DC optimal-power-flow formulation (SciPy HiGHS via `scipy.optimize.linprog`) and a small Python MLP implementation for scenario-to-dispatch prediction. Case names and result badges will state synthetic/demo; the UI will not imply AC OPF validation or DIgSILENT compatibility. The numerical engine will have a narrow Python CLI boundary so a later PowerFactory, pandapower, or other solver adapter can replace/augment it without hiding the distinction.

A React/TypeScript frontend will call an Express API. The API creates comparison-run records in the managed MySQL database and starts bounded in-process background work; clients poll for run status/results and can reopen recent runs. Each run stores case configuration, output summary, per-bus injections/angles, branch flows, solver/ML metrics, and clear validation metadata. Python worker stdout is structured JSON; stderr and non-zero exits become a visible failed-run state. The initial benchmark sizes will be 14, 30, 57, 118, and 300 buses, constructed deterministically as synthetic connected networks with documented assumptions.

## Main structure

- `client/src/pages/Home.tsx`: workspace shell, study controls, comparison results, and recent runs.
- `client/src/components/grid/`: SVG one-line topology, bus/branch selection, scenario/flow overlays, result tables and metric charts.
- `client/src/lib/`: browser API client and shared UI types.
- `server/opf/`: run queue/manager, validation, Python child-process adapter, and database persistence helpers.
- `python/opf_engine.py`: deterministic synthetic grid generation; DC-OPF linear program; MLP training/inference; structured result output.
- `drizzle/schema.ts` and `drizzle/`: additive persistent comparison-run table and migration.
- `plan.md` and `TODO.md`: project decisions and outcome criteria.

## Design direction

### Style exploration

- **Industrial control-room instrument panel** — probability 0.08.
- **Technical journal / engineering notebook** — probability 0.06.
- **Clean enterprise analytics portal** — probability 0.04.

Chosen style: **Industrial control-room instrument panel**, applied as a dark, high-contrast operator workspace with precise telemetry, restrained warning colors, and an uncluttered network canvas.

- **Design Movement:** modern industrial control-room interfaces, filtered through editorial data visualization rather than a dense SCADA imitation.
- **Core Principles:** information hierarchy before decoration; explicit solver provenance; readable network geometry; compact but calm status feedback.
- **Color Philosophy:** deep graphite/navy surfaces ground the workspace; cool cyan/teal marks network structure and live measurements; amber highlights constraints; red is reserved for violations/errors; green denotes feasible/complete.
- **Layout Paradigm:** a persistent narrow left rail, a compact top command/status bar, and a broad diagram-first workspace with a right-side study inspector; responsive layouts collapse the inspector beneath the canvas.
- **Signature Elements:** a fine-grid topology canvas with luminous but subtle energized paths; pill-shaped provenance/status labels; small monospaced measurement readouts.
- **Interaction Philosophy:** selecting a bus or branch updates focused measurements; controls stay reversible; launching a benchmark shows queued/running/completed states and never fabricates solver completion.
- **Animation:** brief 150–250 ms transitions for panel and selection changes; restrained flow pulses only for active runs; respect reduced-motion preferences.
- **Typography System:** Inter for interface text with IBM Plex Mono for IDs, electrical measurements, and metadata; tabular numerals for values.
- **Brand Essence:** “A transparent bench for power-flow intelligence,” for power-system engineers comparing optimization and learned approximations; personality: precise, practical, candid.
- **Brand Voice:** concise operational language. Example headlines: “Compare a dispatch, not a claim.” and “Every flow has a source.” CTAs: “Run comparison” and “Inspect bus results.”
- **Wordmark & Logo:** custom typographic GridBench wordmark with a small three-bus, two-line circuit glyph; no generic lightning bolt.
- **Signature Brand Color:** GridBench cyan, a restrained luminous teal used for selected topology and key actions.

## Runtime and constraints

Use the initialized React/Express/tRPC/Drizzle app and its selected managed Server + Database. Use additive schema changes only; development schema/data are shared with production. The Python engine is an explicit backend dependency and must be installed in the container image (Python 3, NumPy/SciPy) rather than assumed present. Long work is launched as a server-side background task and persisted for later polling/review, but the first prototype is not a distributed worker fleet: process restarts can interrupt an active job, which must be marked/reconciled as interrupted on restart. There is no user-supplied PowerFactory license or data in this task. Real case files, AC OPF, security/multi-tenant access, and production-grade worker scaling remain adapter/next-stage work.
