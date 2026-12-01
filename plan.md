# GridBench OPF Lab — Implementation Plan

## Product scope and architecture

GridBench is an online engineering workspace for comparing a conventional OPF reference with neural-network and neural-operator predictions across 14–300 bus cases. The reference remains a transparent **synthetic DC-OPF demo**, not a licensed DIgSILENT PowerFactory integration, official IEEE case bundle, or validated AC-OPF. It uses SciPy HiGHS (`scipy.optimize.linprog`) and generated operating scenarios; every result remains provenance-labeled as synthetic/demo.

The Python worker will compare the reference against five learned paths: the existing MLP baseline, Fourier Neural Operator (FNO), Wavelet Neural Operator (WNO), Laplace Neural Operator (LNO), and Deep Operator Network (DeepONet). The method names follow the primary papers: FNO uses learned Fourier-space integral kernels; WNO combines integral kernels with wavelet transforms; LNO uses Laplace-domain poles and residues; DeepONet uses a branch net for sampled input functions and a trunk net for output coordinates. In this GridBench prototype, synthetic bus IDs are treated as a one-dimensional node coordinate on the generated ring-and-chord topology. The models learn scenario-to-bus generation profiles from generated DC-OPF samples. The UI will state this discretization and will not imply that these models are validated grid solvers or native graph neural operators.

A single configurable run stores the case, selected models, configuration snapshot, model metrics, bus-level dispatch, and branch flows. Each learned model exposes training epochs and a per-model time budget, plus relevant architecture controls (hidden width; FNO modes/layers; WNO levels; LNO poles; DeepONet branch/trunk latent width and sensors). A saved-configuration API persists named presets per user. Training uses a CPU PyTorch implementation and checks the time budget between epochs; requested epochs, completed epochs, early/time-limited termination, best validation loss, and measured wall time are returned separately. The existing bounded background queue persists runs and marks interrupted work after restart.

The React/TypeScript frontend calls an Express API. All OPF runs and saved configurations belong to the authenticated account. New account registration accepts email/password, creates a pending-access account, and does not grant access to the workspace until an administrator approves it. Passwords are stored as salted scrypt hashes; password sessions use opaque random tokens with only token hashes stored in the database and an HttpOnly, Secure, SameSite=None cookie suitable for HTTPS Preview. Admin-only endpoints list and approve/reject accounts. The existing Manus OAuth integration remains available; the configured project owner identity is the trusted admin bootstrap and can establish password access after signing in through Manus. Application APIs enforce both authentication and approved status, independently of site visibility.

## Main structure

- `client/src/pages/Home.tsx`: workspace shell, case selection, model/training controls, comparison results, and user-scoped run history.
- `client/src/pages/Auth.tsx` and `client/src/pages/Admin.tsx`: password registration/login and owner-only access approval.
- `client/src/components/grid/`: SVG topology, bus/branch selection, scenario/flow overlays, result tables and metric charts.
- `client/src/lib/`: browser API client, auth status and shared UI types.
- `server/auth/`: registration, login/logout, password hashing, opaque sessions, admission status, and admin approval routes.
- `server/opf/`: run queue/manager, validation, Python child-process adapter, access middleware, and user-scoped persistence.
- `python/opf_engine.py`: deterministic synthetic grid generation; DC-OPF reference; MLP, FNO, WNO, LNO, and DeepONet CPU training/inference; structured result output.
- `drizzle/schema.ts` and `drizzle/`: additive tables/columns for credentials, sessions, account approval, saved study configurations, and user-owned comparison runs.
- `docs/operator-methods.md`: primary paper links and the GridBench-specific operator-model definitions and limitations.
- `plan.md` and `TODO.md`: project decisions and outcome criteria.

## Design direction

Continue the accepted **Industrial control-room instrument panel**: a dark, high-contrast operator workspace with precise telemetry, restrained warning colors, and an uncluttered network canvas. New control sections should use the same compact panel hierarchy, existing cyan/amber status language, readable model labels, and explicit demo provenance. Authentication and approval states should be clear without implying access before approval.

## Runtime and constraints

Use the initialized React/Express/Drizzle app and its selected managed Server + Database. Use additive schema changes only; development schema/data are shared with production, so preserve existing rows and do not destructively reset tables. The Python engine remains an explicit dependency installed in the container image. Runs execute as bounded in-process background work rather than a distributed fleet; process restarts can interrupt active jobs. The operator methods are research prototypes trained on generated DC-OPF samples. Real case files, AC OPF, PowerFactory licensing/integration, production-grade worker scaling, and validated generalization remain out of scope.
