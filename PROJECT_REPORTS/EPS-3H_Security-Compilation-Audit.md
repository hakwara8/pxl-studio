# EPS-3H — Ghostscript Rust Security & Compilation Audit (Read-Only)

- **Date:** 2026-12-21
- **Project:** `C:\projects\PicLap\pxl-studio`
- **Mode:** READ-ONLY audit (no source/capability/dependency changes, no build/package/install, no git ops)
- **Reference:** `PROJECT_REPORTS/EPS-3G_Implementation.md`

## 1) Exact files inspected

- `src-tauri/src/ghostscript.rs` (full, lines 1-478)
- `src-tauri/src/lib.rs` (lines 1-18)
- `src-tauri/Cargo.toml` (lines 1-29)
- `src-tauri/capabilities/default.json` (lines 1-42)
- `src-tauri/tauri.conf.json` (presence/structure context; previously inspected)
- `src/eps.ts` (conversion/detection adapter sections)
- `src/actions.ts` (EPS import path/cleanup flow)
- `src/ui/settings.ts` (Ghostscript detection UI)
- `tests/eps-converter.mjs` (test coverage context)
- `PROJECT_REPORTS/EPS-3G_Implementation.md`

Command/usage checks performed (read-only): `rg` for shell/plugin/gswin64c references; `where.exe cargo` (availability check only).

## 2) Findings (classified)

### Critical
- **None confirmed as critical remote-RCE in default packaged context**, but there are high-severity local execution/path-boundary issues below.

### High

#### H1 — PATH fallback executes untrusted binaries by basename only
- **Evidence:** `src-tauri/src/ghostscript.rs:167-176` collects PATH candidates by filename (`gswin64c.exe`, `gswin32c.exe`, `gs.exe`, `gs`) from every `PATH` entry and marks them `source="path"`.
- **Evidence:** `src-tauri/src/ghostscript.rs:287-299` when absolute-root validation fails, PATH candidates are accepted if basename is allowed and file exists (`c.source == "path" && name_ok && c.path.is_file()`), then the un-canonicalized `c.path.clone()` is used.
- **Evidence:** `src-tauri/src/ghostscript.rs:303-307` `probe_version()` executes the candidate (`--version`) before trust is established; `run_process()` spawns it (`208-220`).
- **Evidence:** `src-tauri/src/ghostscript.rs:335-349` conversion re-detects and executes the resolved program with EPS-controlled input path.
- **Impact:** A malicious executable named `gswin64c.exe`/`gswin32c.exe`/`gs.exe` placed in a user-writable PATH directory can be executed by the app (version probe and/or conversion). An allowed basename is not proof of trust.
- **Notes:** This directly conflicts with the audit requirement that basename must not be treated as trustworthy.

#### H2 — Frontend-controlled input/output paths allow arbitrary local file read/conversion and arbitrary `.svg` overwrite
- **Evidence:** Tauri command accepts frontend-controlled `input_path` and `output_svg_path` (`src-tauri/src/ghostscript.rs:397-401`).
- **Evidence:** Validation only checks “input exists as file” and “output ends with .svg” (`312-320`). No restriction to app-managed directories, no canonicalization, no allowlisted roots, no filename policy.
- **Evidence:** Rust passes `output_svg_path` to Ghostscript as `-sOutputFile=...` (`343-347`) and later reads the resulting SVG back into memory (`365-380`) and returns it to frontend.
- **Impact:** A compromised frontend / malicious invoke caller can request conversion of arbitrary local files (subject to GS parsing behavior) and overwrite arbitrary files ending in `.svg` (subject to OS permissions). This is a path-boundary violation.
- **Mitigating factors:** TS caller currently uses app-managed vector dir for temp SVG (`src/actions.ts:271-280`, `318-327`), and GS fixed args include `-dSAFER` (`344-346`). But the Rust command itself is not constrained.

### Medium

#### M1 — TOCTOU / un-canonicalized PATH execution path
- **Evidence:** PATH candidate accepted by basename+`is_file()` uses original path (`291-294`) without canonicalization or root trust.
- **Evidence:** install candidates are canonicalized (`110-117`) but still probed/executed later; detection and conversion are separate moments (detect at 335 then run at 349). Candidate can change between checks/use.
- **Impact:** Symlink/reparse substitution or file replacement windows are possible (local attacker). Risk is highest for PATH candidates.

#### M2 — Cancellation state is global, client-controlled, and can leak stale flags
- **Evidence:** global cancel map (`13-37`) keyed by frontend-supplied `request_id` (`322-328`, `349-350`, `417-420`).
- **Evidence:** `request_cancel()` inserts `true` and never expires (18-23). `clear_cancel()` removes only when conversion reaches certain points (`326`, `350`).
- **Evidence:** early validation/detection failures return before `clear_cancel()` in some paths (330-339 return without clearing; pre-canceled path does clear at 326). If frontend calls `ghostscript_cancel` after completion/clear, stale entry remains.
- **Impact:** stale map growth (small but unbounded over long session), potential accidental cancellation if an ID is reused/collides (low probability with random IDs) or if caller reuses IDs. No per-window/session scoping.

#### M3 — Unbounded stdout/stderr capture
- **Evidence:** `read_pipe()` reads entire stream into `Vec<u8>` then `String` (`204-206`), joined unconditionally (`247-249`).
- **Impact:** large GS output can cause high memory usage.

#### M4 — Input file type is not constrained
- **Evidence:** `validate_conversion_paths()` requires input exists and output ends `.svg` only (`312-320`); no `.eps`/`.ps`/size/type check.
- **Impact:** arbitrary existing files can be fed to Ghostscript (within local invoke capability). `-dSAFER` reduces risk but does not make this a good boundary.

#### M5 — Duplicate shell permission declarations remain
- **Evidence:** `src-tauri/capabilities/default.json:33-40` grants `shell:allow-execute` globally and also declares scoped `shell:allow-execute` block.
- **Impact:** confusing/over-broad permission posture; not introduced by GS logic but relevant to security review.

### Low

#### L1 — Detection/convert performs version probe on every conversion
- **Evidence:** `convert_eps_to_svg()` calls `detect_ghostscript()` each time (`335`), and detect probes `--version` (`261-278`, `303`).
- **Impact:** extra process spawn/latency; minor TOCTOU surface increase.

#### L2 — `clear_cancel` not called on all early returns
- **Evidence:** returns at `332` and `338` do not clear cancel flag; only pre-cancel path and post-run path clear (`326`, `350`).
- **Impact:** stale flag possible (see M2).

## 3) PATH trust assessment

**Assessment: UNSAFE as implemented (High).**

Why:
- PATH candidates are discovered from all PATH dirs (`167-176`).
- They are accepted when basename is in allowlist and file exists, even if outside trusted install roots (`291-294`).
- The code executes them for version probing and conversion (`303`, `349`, `208-220`).
- No canonicalization, no trusted-directory policy for PATH, no signature/hash publisher check, no restriction to Program Files GS roots for PATH candidates.

Consequence:
- Basename match (`gswin64c.exe`) is not sufficient. A dropped malicious binary with same name in PATH is executable by the app.

Precise policy recommendation (smallest safe):
1. **Prefer trusted install roots only** (`C:\Program Files\gs`, `C:\Program Files (x86)\gs`) after canonicalization + root containment + allowed basename.
2. **Disable raw PATH fallback by default** for execution. If PATH fallback is needed, only accept PATH-resolved executables whose canonicalized real path is under trusted roots (or under a narrow explicit allowlist of trusted dirs such as Program Files GS bin dirs discovered safely). Do not execute a PATH candidate merely because basename matches.
3. If a PATH candidate resolves outside trusted roots, report it as detected-but-untrusted/not allowed (diagnostic) rather than executing it.
4. Apply the same policy to both version probe and conversion (single resolver function).

This preserves legitimate standard installs (the confirmed target is under Program Files) without trusting arbitrary PATH.

## 4) Process lifecycle and cancellation assessment

**What is good:**
- Timeout is enforced by polling and kills+wairs the child (`223-246`), not by abandoning the process.
- On timeout/cancel/error wait path, code calls `kill()` then `wait()` (232-245).
- Stdout/stderr are drained via threads (`221-222`, `247-248`).

**Issues / risks:**
- **No request-to-process binding beyond a boolean flag.** `request_cancel` sets a flag for an ID (`18-23`); `run_process` polls that ID (`230-235`). It cannot target a different process directly, which is good, but also cannot guarantee the flag corresponds to an active process owned by this request.
- **Stale flag leaks / wrong future cancellation possible if IDs reused.** No expiry/ownership state; cleanup incomplete on some returns (`332`, `338`).
- **Cancellation races are possible but mostly benign:** cancel may be set before run_process starts polling (works), or after completion (stale). No evidence of cross-request kill because kill acts only on local child handle.
- **Concurrent conversions:** each invocation gets local `child` handle and local stdout/stderr threads; no shared mutable process handle. Concurrency is mostly safe at process-handle level. Shared state is only cancel map (mutex-protected).
- **Output growth unbounded** (`204-206`).
- **If `read_pipe` thread panics?** `join().unwrap_or_default()` handles join panic (247-248).

**Verdict:** timeout/kill/wait is materially better than before, but cancellation/state hygiene is incomplete (M2) and output capture is unbounded (M3).

## 5) Tauri command & path/command security assessment

**Command registration:** `src-tauri/src/lib.rs:11-15` registers `ghostscript_detect`, `ghostscript_convert_eps`, `ghostscript_cancel`.

**Frontend exposure:**
- Frontend cannot pass executable path or arbitrary process args to commands. TS invokes convert with only `inputPath`, `outputSvgPath`, `timeoutMs`, `requestId` (`src/eps.ts` invoke call around conversion). Rust builds fixed args (`src-tauri/src/ghostscript.rs:343-347`).
- Frontend *can* pass arbitrary `input_path` and `output_svg_path` (H2).
- Frontend *can* influence cancellation flags by arbitrary `request_id`.

**Output/input path validation:** insufficient (exists + `.svg` suffix only). No app-dir confinement, no canonicalization, no denylist for sensitive locations.

**Permissions:** no new FS/shell permissions added for this fix. GS-specific shell command allowlist entries were removed from capability (`src-tauri/capabilities/default.json:33-40` now only `exec-sh` scoped entry plus generic shell allow/execute/spawn). Generic shell permissions remain (pre-existing, M5). Tauri custom commands are registered and available to the app window; no extra command ACL shown.

## 6) Rust compilation status

**Execution check:** Cargo/Rust not available in environment (`where.exe cargo` => `CARGO_NOT_FOUND`). I did **not** install Rust/Cargo.

**Static review (not proof of compilation):**
- `Cargo.toml` has `tauri = "2"`, `serde` with derive — compatible with used macros/types.
- Uses stable std APIs (`OnceLock`, `mpsc` not actually used after refactor except import? see note below), `std::os::windows::process::CommandExt` behind `#[cfg(windows)]`.
- `tauri::async_runtime::spawn_blocking` is used (`385-386`, `400-401`) — API exists in Tauri v2, but compilation not verified.
- `#[tauri::command]` async commands returning `Result`-less structs are normal.
- Potential compile warning: `use std::sync::mpsc;` (`ghostscript.rs: ?`) — **I did not see `mpsc` used** in current file after refactor (run_process uses polling loop). Unused import would be a warning, not usually a hard error unless denied.
- No obvious type/import errors found by inspection.

**Status:** **UNVERIFIED (cargo unavailable).** No `cargo check` / Rust tests executed.

## 7) Regression review

- **EPS conversion args unchanged:** Yes (`ghostscript.rs:343-347` exact flags/order: `-dSAFER -dBATCH -dNOPAUSE -sDEVICE=svg -sOutputFile=... input`).
- **`EpsConverter` compatibility preserved:** Yes at TS API level (`src/eps.ts` keeps interface/class/functions; adds optional detailed detect).
- **Temporary SVG cleanup remains intact:** Yes (`src/actions.ts` still creates temp svg under app vector dir and removes in `finally`).
- **SVG importer/visibility untouched:** Yes (`src/svgio.ts` not modified in EPS-3G).
- **No unrelated import/export behavior changed:** No evidence of unrelated format changes.
- **Removed shell permissions not required elsewhere:** GS-specific `gswin64c/gswin32c/gs` entries removed; no code references found. Generic shell plugin/permissions still remain (`lib.rs:10`, capability 33-40) but not used by GS path.

## 8) Required corrections (before build approval)

1. **Block untrusted PATH execution (H1, M1).** Do not execute PATH basename candidates outside trusted roots. Resolve PATH candidates to canonical paths and accept only if under allowed GS roots (or disable PATH fallback entirely). Never probe/execute an untrusted path.
2. **Constrain command file paths (H2).** Restrict `input_path`/`output_svg_path` to app-managed allowed directories (or require paths under app data/temp vector workspace) and canonicalize+validate containment before use. At minimum reject paths outside expected scope.
3. **Harden cancellation state (M2, L2).** Add ownership/expiry/cleanup on all exit paths; prevent stale flag accumulation; ignore/validate request IDs.
4. **Bound stdout/stderr capture (M3).** Cap captured bytes (e.g. last N KB) to avoid memory blowup.
5. **Clean up minor issues.** Remove unused `mpsc` import if present; consider removing duplicate shell permission declaration (separately scoped).
6. **Re-run checks after fixes:** `npx tsc --noEmit`, `node tests/eps-converter.mjs`, and `cargo check` + Rust unit tests on a machine with Rust installed.

## 9) Final recommendation

**DO NOT APPROVE Windows build.**

Reason: High-severity issues remain in the implemented Rust helper: untrusted PATH executable execution (H1) and insufficient frontend-controlled path confinement (H2). Compilation is also unverified in this environment (cargo unavailable). The fix direction is good, but it needs a security hardening pass before build/release.