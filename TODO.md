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

## [x] 7. Compare the reference solver with the requested neural methods
- The user requested “fno and wno lno deep o net neural operator all of them”; the comparison includes the existing MLP baseline plus FNO (Fourier Neural Operator), WNO (Wavelet Neural Operator), LNO (Laplace Neural Operator), and DeepONet (Deep Operator Network), with the expanded names visible in the interface.
- Each selected method trains against generated reference DC-OPF samples and returns per-method dispatch/error metrics and output usable in the existing bus and branch views.
- The implemented methods and generated synthetic one-dimensional bus-coordinate input are labeled as prototype models, not validated OPF solvers or graph neural operators.

## [x] 8. Configure and persist training controls
- The workspace exposes model selection, epochs, per-model wall-time budgets, and architecture-relevant settings for MLP, FNO, WNO, LNO, and DeepONet.
- A user can save, list, load, rename/update, and delete named study configurations; configurations are scoped to that user and remain saved after the session ends.
- Each run stores a configuration snapshot and reports requested/completed epochs, whether a time budget stopped training, validation loss, and measured training time.

## [x] 9. Create accounts and gate workspace access by approval
- A person can register a distinct account using an email address and password; passwords are stored as salted one-way hashes, not as plaintext.
- A new account has pending access and cannot read or start OPF runs or access saved study configurations before approval.
- The project owner retains the existing Manus OAuth entry path; the configured owner identity receives administrator privileges and can establish password access for that same account.
- Run history, run results, and saved configurations are restricted to their owning approved account, and authorization is enforced on API requests rather than only hidden in the UI.

## [x] 10. Provide an owner-only approval workflow
- The administrator can view pending accounts and approve or reject each request from an admin page.
- Non-admin accounts cannot list, approve, reject, or elevate accounts, and rejected accounts cannot access the workspace.
