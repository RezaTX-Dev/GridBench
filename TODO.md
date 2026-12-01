# GridBench OPF Lab — Outcomes

## [x] 1. Load supported power-system cases for comparison
- The workspace supports selecting cases at the requested 14–300 bus scale, including starter sizes of 14, 30, 57, 118, and 300 buses.
- The initial starter cases are identified explicitly as synthetic demo systems, not as official IEEE case files or DIgSILENT PowerFactory cases.

## [x] 2. Run a reference OPF and MLP comparison using Python-based processing
- A Python-based processing path runs a conventional OPF reference solver and an MLP prediction workflow.
- Comparison metrics expose dispatch/cost and prediction error, and solver assumptions/provenance are visible to the user.

## [x] 3. Execute comparisons in the background and retain them for review
- A comparison can be started as a background run and expose queued, running, completed, or failed status.
- Run status and results are retained persistently and can be reopened for later review.

## [x] 4. Explore an interactive one-line network diagram
- The application includes a DIgSILENT-inspired interactive one-line network diagram with bus and branch connectivity.
- Selecting a bus or branch exposes its measurements and relevant comparison values.

## [x] 5. Inspect and compare per-bus quantities and branch flows
- Results include per-bus quantities and branch flows for comparison between the reference solution and MLP prediction.
- Users can inspect detailed bus/branch result rows as well as visual overlays on the one-line diagram.

## [x] 6. Clearly distinguish demo from solver-validated results
- Outputs are labeled as demo or solver-validated according to the connected solver and data source.
- The current synthetic DC-OPF demo is not represented as an AC OPF, licensed DIgSILENT run, or official benchmark dataset.
