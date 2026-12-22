# EPS-3G — Validated Rust Ghostscript Helper Implementation

- **Date:** 2026-12-21
- **Project:** `C:\projects\PicLap\pxl-studio`
- **Mode:** Strictly scoped implementation (no git ops, no build/package/install)
- **Reference:** `PROJECT_REPORTS/EPS-3F_Ghostscript-Detection-Fix-Design.md`

## 1) Exact modified files

- `src-tauri/src/ghostscript.rs` (**new**) — narrow Rust Ghostscript detection + validated conversion helper + Tauri commands + unit tests.
- `src-tauri/src/lib.rs` — registered `ghostscript` module and invoke handlers (`ghostscript_detect`, `ghostscript_convert_eps`, `ghostscript_cancel`).
- `src/eps.ts` — rewired `GhostscriptEpsConverter` to use Tauri `invoke` Rust helper (instead of JS shell plugin probing/execution); preserved public API; added structured detection result.
- `src/actions.ts` — EPS import now uses detailed detection and distinguishes “not installed” vs “found but execution blocked/failed to start”.
- `src/ui/settings.ts` — Vectors/Settings Ghostscript panel now shows structured diagnostics (no misleading download link when GS is found but blocked/fails to start).
- `src-tauri/capabilities/default.json` — removed **Ghostscript-specific** shell command allowlist entries (`gswin64c`, `gswin32c`, `gs`) only; kept unrelated `exec-sh` and existing generic shell permissions.
- `tests/eps-converter.mjs` — updated/extended to match new TS adapter contract and added diagnostics/timeout/cancel/args/payload coverage.
- `PROJECT_REPORTS/EPS-3G_Implementation.md` (**new**, this report).

**Not changed (by design):** `src/svgio.ts` (SVG importer/visibility/RTL untouched), EPS temp-file cleanup flow in `src/actions.ts` preserved, no unrelated import/export formats, no canvas/doc architecture changes.

## 2) Rust helper architecture

### New module
`src-tauri/src/ghostscript.rs`

Public Tauri commands:
- `ghostscript_detect()` (async, runs on blocking task) -> `GhostscriptDetection`
- `ghostscript_convert_eps(input_path, output_svg_path, timeout_ms, request_id)` (async, runs on blocking task) -> `GhostscriptConvertResult`
- `ghostscript_cancel(request_id)` -> `bool`

Core functions:
- `detect_ghostscript()` — validates/probes candidates and returns structured detection.
- `convert_eps_to_svg(...)` — validates paths, resolves/detects GS, runs fixed-arg conversion, enforces timeout/cancel, validates output.
- `run_process(...)` — spawns process, captures stdout/stderr, polls for completion, kills on timeout/cancel.

### Frontend adapter (preserved abstraction)
`src/eps.ts` keeps:
- `EpsConverter` interface
- `GhostscriptEpsConverter` class
- `getEpsConverter()`
- `detectGhostscript()` (compat)
- `convertEpsToSvg()` (compat)

Added (non-breaking): `detectGhostscriptDetailed()`, `GhostscriptDetectionResult`, `GhostscriptDetectStatus`.

Tauri mode now uses `invoke('ghostscript_detect' / 'ghostscript_convert_eps' / 'ghostscript_cancel')`.
Browser/non-Tauri behavior remains unchanged (`detect` null / detailed unsupported result; convert returns `UNSUPPORTED_ENV`).

## 3) Discovery and path validation rules

### Allowed executable names
- `gswin64c.exe`
- `gswin32c.exe`
- `gs.exe` / `gs` (name-level allowance; Windows install scan targets GS bin names explicitly)

### Windows discovery order
1. Versioned install folders under allowed roots (descending by version/folder name, natural-ish sort):
   - `C:\Program Files\gs\*\bin\gswin64c.exe`
   - `C:\Program Files\gs\*\bin\gswin32c.exe`
   - `C:\Program Files (x86)\gs\*\bin\gswin64c.exe`
   - `C:\Program Files (x86)\gs\*\bin\gswin32c.exe`
2. PATH fallback (Windows): `gswin64c.exe`, `gswin32c.exe`, `gs.exe`, `gs` resolved from `PATH` entries.

Non-Windows (kept simple): PATH candidates + common `/usr/bin/gs`, `/usr/local/bin/gs`, `/opt/homebrew/bin/gs`.

### Validation
- Absolute install candidates must:
  - have allowed executable basename
  - canonicalize successfully
  - be under allowed GS roots (`C:\Program Files\gs` or `C:\Program Files (x86)\gs`)
  - exist as file
- PATH candidates are accepted only when basename is an allowed GS executable name and file exists; they are then version-probed.
- Frontend does **not** supply executable path/args to Rust command. Rust resolves/validates executable server-side.
- Conversion input must exist; output must end with `.svg`.

### Structured detection statuses
- `FOUND`
- `NOT_INSTALLED`
- `FOUND_BUT_EXECUTION_DENIED`
- `FOUND_BUT_FAILED_TO_START`
- `FOUND_BUT_VERSION_PROBE_FAILED`

## 4) Process timeout/cancellation implementation

- Default timeout: **45_000 ms** (preserved). Clamped to `1000..300000` ms.
- Rust spawns Ghostscript with piped stdout/stderr and fixed args.
- Polls process with `try_wait()` every 50ms.
- On timeout: kills child, waits/reaps, returns structured `TIMEOUT` (`timed_out=true`).
- On cancellation (supported via request id): checks cancel flag during poll, kills child, waits/reaps, returns structured `CANCELED` (`canceled=true`).
- JS adapter passes `requestId` for convert; on `AbortSignal` abort it invokes `ghostscript_cancel(requestId)` best-effort and also returns immediate canceled result when already aborted pre-invoke.
- No “abandon running process” timeout path.

### Fixed conversion args (preserved)
Rust builds only these args:
- `-dSAFER`
- `-dBATCH`
- `-dNOPAUSE`
- `-sDEVICE=svg`
- `-sOutputFile=<output_svg_path>`
- `<input_eps_path>`

## 5) Capability changes and justification

### Changed
`src-tauri/capabilities/default.json` removed only GS-specific command allowlist entries:
- `{ "name": "gswin64c", "cmd": "gswin64c", "args": true }`
- `{ "name": "gswin32c", "cmd": "gswin32c", "args": true }`
- `{ "name": "gs", "cmd": "gs", "args": true }`

### Why
- JS no longer uses `@tauri-apps/plugin-shell` for Ghostscript detection/conversion (grep confirmed no remaining JS/Rust usage for GS shell execution; only old reference removed from `src/eps.ts`).
- GS execution is now via narrow Rust command with validated executable names/roots and fixed args.

### Not changed (conservative)
- Kept existing generic `shell:allow-execute` / `shell:allow-spawn` and unrelated `exec-sh` entry (pre-existing; no proof they are unused/unrelated in product requirements beyond GS).
- No new FS permissions added. No broad shell permissions added.

## 6) Tests executed and exact results

### Executed
1. `npx tsc --noEmit`
   - **PASS** (exit code 0, no output)

2. `node tests/eps-converter.mjs` (after starting local Vite dev server on `127.0.0.1:5173` for the browser-based test harness; server stopped after run)
   - **PASS 25/25**
   - Covered: browser unsupported detection, detailed detection statuses (FOUND/NOT_INSTALLED/FOUND_BUT_EXECUTION_DENIED/FOUND_BUT_FAILED_TO_START/FOUND_BUT_VERSION_PROBE_FAILED), 10.08.1 detection, newer version path (10.10.0), PATH fallback source, conversion success, request payload (paths/timeout/requestId), failure/permission/timeout/cancel/missing/empty/invalid-SVG mappings, browser EPS import no-insertion error path, SVG zero-node behavior observed, normal SVG import regression, pre-aborted signal no-invoke.

3. Relevant Rust tests/checks (no Windows build)
   - **NOT RUN (environment limitation):** `cargo` is not installed in this environment (`where.exe cargo` => not found).
   - Added Rust unit tests in `src-tauri/src/ghostscript.rs` for pure logic: allowed exe names, bad exe names rejected, version-folder descending sort, permission/start error classification, SVG detection, non-`.svg` output path rejection.

## 7) Known limitations

- **Packaged Windows runtime not verified here** (no build/package/install/run performed).
- Cargo/rust tests not executed in this environment (cargo unavailable).
- Rust path-root validation is strongest for Windows GS install roots (`Program Files\gs*`); PATH-resolved candidates are allowed by executable-name validation + version probe (to support PATH fallback) but are not constrained to Program Files roots.
- Cancellation is supported via request-id + polling kill (best-effort/technically supported). It is not a Tauri-native process handle cancellation.
- Settings UI still uses the existing detection button/label flow; messages were made diagnostic-safe but not fully localized for all new statuses.
- Existing generic shell permissions remain in capability (pre-existing; not GS-specific).

## 8) Manual packaged Windows verification steps

1. On Windows with confirmed install `C:\Program Files\gs\gs10.08.1\bin\gswin64c.exe` and **no GS on PATH** (or PATH removed for test), launch packaged Naqsh.
2. Open **Settings > Vectors** and click **Detect Ghostscript**.
   - Expect detected path containing `gs10.08.1\bin\gswin64c.exe` (no download link).
3. Import a known-good `.eps` via menu “Import EPS…” / Vectors import.
   - Expect EPS converts and imports visible vector nodes; no empty SVG/group success.
4. Confirm temp `.tmp-*.svg` cleanup in AppData vector folder after success/failure.
5. Simulate missing GS (rename GS folder) and retry detect/import.
   - Expect “Not installed” diagnostic with download link (only in not-installed case).
6. Simulate blocked execution (policy/permission) if feasible.
   - Expect “found but execution denied/failed to start” diagnostic (no misleading install link).
7. Simulate timeout/cancel (large/slow EPS or test hook build) and confirm no orphan GS process remains.
8. Re-test normal SVG import/open and normal export flows (regression smoke).

**Note:** Automated TS tests passed; Rust tests were added but not executed due missing cargo; packaged Windows runtime verification was not performed.