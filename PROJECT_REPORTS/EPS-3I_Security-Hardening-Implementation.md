# EPS-3I — Ghostscript Security Hardening Implementation

- **Date:** 2026-12-21
- **Project:** `C:\projects\PicLap\pxl-studio`
- **Mode:** Strictly scoped implementation (no build/package/install, no git ops, no unrelated changes)
- **Reference:** `PROJECT_REPORTS/EPS-3H_Security-Compilation-Audit.md`

## 1) Exact modified files

- `src-tauri/src/ghostscript.rs` — security hardening for executable resolution/validation, path confinement, cancellation state, bounded output capture; updated/added Rust unit tests.
- `PROJECT_REPORTS/EPS-3I_Security-Hardening-Implementation.md` (this report)

**Not changed (preserved):** `src/eps.ts` public API, `src/actions.ts` EPS temp workflow/cleanup, `src/svgio.ts`, other import/export formats, Tauri capabilities, unrelated shell permissions, conversion args, default timeout.

## 2) EPS-3H findings and corrections

### H1 — PATH fallback executed untrusted binaries by basename only (High) — FIXED
**Problem:** PATH candidates were accepted by basename + `is_file()` outside trusted roots and then probed/executed.

**Fix (`src-tauri/src/ghostscript.rs`):**
- Added `validate_candidate_for_execution()` and used it for **all** candidates (including PATH).
- On Windows, every candidate is canonicalized (`fs::canonicalize`) and accepted only when canonical path is under trusted roots:
  - `C:\Program Files\gs\`
  - `C:\Program Files (x86)\gs\`
- Basename allowlist is still enforced (`gswin64c.exe`, `gswin32c.exe`, `gs.exe`, `gs`).
- PATH may locate a candidate, but if resolved/canonical path is outside trusted roots it is rejected with a diagnostic ("rejected because it is outside trusted installation roots") and is **not** version-probed or executed.
- Same resolver/validation is applied before version probing and again immediately before conversion execution (re-validation of detected engine path).
- Removed the old bypass path that returned `c.path.clone()` for PATH candidates outside roots.

### H2 — Frontend-controlled input/output paths allowed arbitrary read/overwrite (High) — FIXED
**Problem:** Tauri command accepted arbitrary `input_path`/`output_svg_path`; validation only checked input exists and output ended with `.svg`.

**Fix:**
- `ghostscript_convert_eps` now receives `AppHandle` and derives approved workspace roots from Tauri path APIs (`approved_workspace_roots()`): app data/local data/cache/temp dirs (app-managed).
- Added strict validators:
  - `validate_input_eps_path()`: requires `.eps`/`.ps` extension, canonicalizes existing file, requires file under approved roots.
  - `validate_output_svg_path()`: requires `.svg`, rejects traversal/unsafe filename separators, canonicalizes existing parent dir, requires parent under approved roots, rejects symlink/reparse output path, re-validates canonical existing target when present.
- Conversion uses validated canonicalized input/output paths only.
- This preserves the existing `actions.ts` workflow (temp SVG created in app vector dir under AppData; EPS source copied into vector dir).

### M1 — TOCTOU / un-canonicalized PATH execution (Medium) — MITIGATED/FIXED FOR POLICY
**Fix:**
- Canonicalization happens before probe/execute.
- PATH candidates are no longer executable outside trusted roots.
- Engine path is re-validated before execution.
- Remaining small TOCTOU window is limited (especially on protected Program Files install roots); no arbitrary PATH executable is allowed.

### M2 / L2 — Cancellation state leaks / stale reuse / incomplete cleanup (Medium/Low) — FIXED
**Fix:**
- Replaced boolean cancel map with `CancelState { canceled, active, finished }`.
- `register_request()` rejects duplicate active IDs (prevents reuse/interference).
- `request_cancel()` only marks active, non-finished requests.
- `finish_request()` removes request state (prevents stale accumulation).
- Conversion uses a RAII guard (`Drop`) so cleanup runs on every exit path after registration (including validation failures, detection failures, timeout/cancel/errors/success).
- Defensive map cleanup caps map size.

### M3 — Unbounded stdout/stderr capture (Medium) — FIXED
**Fix:**
- `read_pipe()` now has a fixed cap (`MAX_CAPTURE_BYTES = 64KB` per stream).
- After cap is reached it continues draining the pipe (prevents child blocking) and marks output as truncated.
- Added max SVG read size guard (`MAX_SVG_READ_BYTES = 20MB`) before `read_to_string()`.

### M4 — Input type not constrained (Medium) — FIXED
**Fix:**
- Input extension restricted to `.eps` or `.ps` (explicitly supported PostScript/EPS input). Output restricted to `.svg`.

### M5 — Duplicate shell permission declarations (Low) — NOT CHANGED
- Pre-existing capability issue (`shell:allow-execute` declared twice) was not modified to avoid unrelated permission changes.

## 3) Path validation strategy

### Executable (GS)
- Basename allowlist: `gswin64c.exe|gswin32c.exe|gs.exe|gs`.
- Windows: canonicalize candidate, require canonical path under trusted roots (`C:\Program Files\gs`, `C:\Program Files (x86)\gs`).
- Reject PATH candidates that resolve outside trusted roots (no probe/execute).

### EPS input
- Extension: `.eps` or `.ps` only.
- Must exist as file.
- Canonicalized real path must be inside approved app-managed roots (Tauri app data/local data/cache/temp).

### SVG output
- Extension: `.svg` only.
- Filename must not contain traversal/separators.
- Parent directory must exist, be canonicalized, and be inside approved app-managed roots.
- If target exists: must not be symlink; canonicalized target must remain inside approved roots.
- If target does not exist: candidate is parent-canonical + filename only.

## 4) Executable trust policy

- **Trusted for execution (Windows):** only allowed GS executables whose canonicalized path is inside trusted Program Files GS roots.
- **Not trusted:** any executable outside those roots, including PATH-discovered binaries with allowed basenames.
- **PATH usage:** discovery only; never a trust source.
- **No hash/publisher checks added** (no existing reliable mechanism in project).

## 5) Cancellation and process lifecycle behavior

- Request IDs are registered per conversion; duplicates rejected.
- Cancel only affects active, non-finished registered request.
- State is removed via RAII guard on all exit paths.
- Process timeout still enforced (default 45s, clamped 1s..300s): poll + kill + wait/reap.
- Cancel during execution: poll detects cancel, kills child, waits/reaps, returns `CANCELED`.
- Stdout/stderr drained in background threads; bounded retention.

## 6) Output capture limit

- Per-stream retained output: **64 KB** (`MAX_CAPTURE_BYTES`).
- Draining continues after limit to avoid child pipe blocking.
- Truncated output is suffixed with `...[truncated]`.

## 7) Tests and exact results

### Automated tests run
1. `npx tsc --noEmit`
   - **PASS** (exit code 0)

2. `node tests/eps-converter.mjs`
   - **PASS (25/25)**
   - Existing EPS converter/adapter regressions still pass (detection statuses, convert success/failure mappings, timeout/cancel/empty/invalid/missing output, browser no-insertion path, SVG regression cases).

### Rust tests/checks
- `cargo check` / `cargo test`: **NOT RUN** (`cargo` not available in this environment).
- Added/updated Rust unit tests in `src-tauri/src/ghostscript.rs` for pure logic:
  - executable basename allow/reject
  - version sort descending
  - trusted root normalization/matching
  - input extension rejection
  - output extension rejection
  - traversal-name rejection
  - input/output outside-root rejection
  - input/output accepted inside approved root (temp dir)
  - cancel-state register/finish/reuse prevention
  - cancel-after-finish does not create stale active state
  - bounded pipe drain/cap behavior

## 8) Remaining limitations

- **Windows packaged runtime not verified** (no build/package/install).
- **Cargo unavailable here**: `cargo check` and Rust tests were not executed.
- The new input/output workspace confinement relies on Tauri app path roots (app data/local/cache/temp). Legitimate custom storage dirs outside these Tauri app-managed roots (if configured) may be rejected by the Rust command; default app-data workflow is supported.
- Non-Windows executable trust policy is less restrictive than Windows root policy (not target platform for this issue); Windows is the hardened target.
- Pre-existing duplicate generic shell permission entry in capability remains unchanged.
- No hash/publisher signature validation for GS binaries.