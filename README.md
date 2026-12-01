# GridBench OPF Lab

GridBench is an online prototype for comparing a conventional DC-OPF reference with a small MLP prediction. It includes a React dashboard, an Express API, Python numerical processing, persistent run history, and selectable bus/branch one-line results.

## Start locally

The app uses the initialized Webdev Server + managed MySQL database. Install Node dependencies with the repository's pinned pnpm 10.18.0. Install Python dependencies with `python3 -m venv .venv && .venv/bin/pip install -r python/requirements.txt`. Set `PYTHON_BIN=.venv/bin/python` when running the server locally, then run the checked-in database migrations using `pnpm db:migrate` (or `pnpm db:push` after an intentional schema update). Start the app with `pnpm dev`; the server uses port 3000 by default. Run `pnpm check` and `python3 -m py_compile python/opf_engine.py` for basic source checks.

The UI offers synthetic 14-, 30-, 57-, 118-, and 300-bus meshes. Run POST `/api/opf/runs` with `{"busCount":14}` to enqueue a comparison. GET `/api/opf/runs` lists recent persisted runs; GET `/api/opf/runs/:id` returns status and the complete result. The app uses a single in-process background queue; a process restart marks queued/running jobs interrupted instead of falsely resuming them.

## Numerical scope and provenance

The Python reference uses SciPy HiGHS to solve a linear DC-OPF formulation with active-power balance, generator bounds, and branch-flow limits. A one-hidden-layer tanh MLP is trained on generated demand scenarios solved by the same reference engine, then evaluated against the selected operating point. Results include generator dispatch error, estimated generation cost, bus angles/injections, and branch-flow/utilization comparisons.

All included networks are generated synthetic topologies and load/cost assumptions. They are not official IEEE test cases, real utility models, AC OPF results, or DIgSILENT PowerFactory calculations. The interface labels results as demo and unvalidated. A production engineering study would require approved real test-case data, validation against an appropriate AC solver, operational constraints and study assumptions, and any necessary licensed integration. The Python worker is a replaceable adapter boundary; no PowerFactory license or integration is included.

The production `Dockerfile` installs Python, NumPy, and SciPy. The managed development environment must also have the Python packages in `python/requirements.txt` available to its Python executable.
