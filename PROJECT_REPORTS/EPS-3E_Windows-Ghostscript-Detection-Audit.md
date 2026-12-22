# EPS-3E — Windows Ghostscript Detection Failure Audit (Read-Only)

- **Date:** 2026-12-21
- **Project:** `C:\projects\PicLap\pxl-studio`
- **Mode:** STRICT READ-ONLY (no implementation)
- **Scope inspected (only):** `src/eps.ts`, `src/actions.ts`, `src-tauri/capabilities/default.json`, `src/settings.ts` (for `gsPath` persistence), `src/ui/settings.ts` (detection UI), `tests/eps-converter.mjs`
- **No changes made** to source/settings/permissions/reports other than creating this report.

## Confirmed environment fact (provided)
Windows CMD resolves Ghostscript:
- `where gswin64c` => `C:\Program Files\gs\gs10.08.1\bin\gswin64c.exe`

## 1) Detection flow (exact code paths)

### A. UI detection (Settings > Vectors)
`src/ui/settings.ts` (around lines 223-245):
- On Vectors tab, calls `detectGhostscript({ persist: false })`.
- If result is truthy: shows `info.path` and source.
- If result is null: shows `Not detected` and download hint: `EPS import requires Ghostscript. Download: ${ghostscriptInstallHint()}`.
- On exception: shows `Not detected` + exception message.

This explains the **download-link UI symptom** when detection returns `null`.

### B. EPS import detection gate (actions)
`src/actions.ts`:
- `importEpsFiles()` lines 288-305:
  - rejects non-Tauri with clear desktop-only message.
  - gets converter: `getEpsConverter()` (default `GhostscriptEpsConverter` singleton, `src/eps.ts` 358-359).
  - runs `converter.detect({ persist: true })`.
  - if `!detected`: pushes/shows **`تعذر تحويل EPS. تأكد من تثبيت Ghostscript. ${ghostscriptInstallHint()}`** and returns (no conversion attempted).
- `openFile()` line 361 routes `.eps` to `importEpsFiles`.
- `importEpsDialog()` lines 351-354 picks `.eps` then calls `importEpsFiles(..., {mode:'import'})`.
- When detected, conversion is called with `gsPath: detected.path` (`actions.ts` line 324). The actual command execution happens inside converter; actions does not pass stale path itself except the detected one.

So **detection failure blocks conversion completely** and produces the generic download/install hint.

### C. Converter detection logic
`src/eps.ts` `GhostscriptEpsConverter.detect()` lines 274-297:
1. `if (!this.deps.isTauri()) return null` (line 275)
2. Reads configured path: `getSettings().gsPath` trimmed (276-278)
3. If configured: accepts if `exists(configured) || canRun(configured)` (279-283), persists optionally, returns `{source:'settings'}`. If configured but not runnable/found, it **falls through** (no early null) to auto-detection.
4. PATH-name candidates on Windows: `['gswin64c','gswin32c','gs']` (284). For each: `canRun(name)`; if true persists and returns `{source:'path'}` (285-290).
5. Common locations: `findInCommonLocations()` (291-295); if found persists and returns `{source:'common'}`.
6. Returns `null` (296).

### D. `canRun` / command execution path
`src/eps.ts`:
- `canRun(program)` lines 196-204: runs `runCommand(program, ['--version'])`; returns true if exit code 0 or stdout/stderr contains `ghostscript|gs`; **swallows all exceptions and returns false**.
- `runCommand()` lines 127-143 uses Tauri shell plugin: `import('@tauri-apps/plugin-shell')`, then `Command.create(candidate, args)` / `cmd.execute()`.
- Candidate order comes from `commandCandidates()` lines 115-125:
  - pushes original program
  - extracts basename and de-duplicated basename without `.exe`
  - if basename is `gswin64c`/`gswin32c`/`gs`, adds that name
  - if Windows and name is `gs`, adds `gswin64c`, `gswin32c`
- It tries candidates in order; on thrown error stores `lastErr` and continues; if all fail throws `permissionDeniedMessage(program, lastErr)`.
- `permissionDeniedMessage()` adds hint only when message matches `/not allowed|scope|permission|forbidden|denied/i` (93-99). Otherwise returns raw error text.
- `runCommandWithControl()` (145-194) uses same candidate strategy for actual conversion (`spawn`, timeout/cancel, stdout/stderr listeners).

**Important behavior:** detection uses `canRun()` which collapses *all* command failures into `false` (no diagnostic surfaced). UI only sees `null` and shows download hint.

### E. Common-location scan
`src/eps.ts` `findInCommonLocations()` lines 206-233:
- Windows hardcoded list `WIN_CANDIDATES` (74-80): includes only
  - `C:\Program Files\gs\gs10.04.0\bin\gswin64c.exe`
  - `...\gs10.03.1\...`
  - `...\gs10.03.0\...`
  - `...\gs10.02.1\...`
  - `C:\Program Files (x86)\gs\gs9.56.1\bin\gswin32c.exe`
  - **No 10.08.1 / 10.08.0 / 10.07.x / 10.06.x / 10.05.x etc.**
- Then tries dynamic scan via plugin-fs:
  - roots: `C:\Program Files\gs`, `C:\Program Files (x86)\gs`
  - `fs.exists(root)`, `fs.readDir(root)`, sorts dirs reverse, checks `bin\gswin64c.exe`/`gswin32c.exe` with `fs.exists`.
  - Entire dynamic scan is wrapped in `try/catch { /* ignore */ }` (212-226) and function returns `null` on failure/not found.
- For mac/linux it checks fixed `/usr/bin/gs`, `/usr/local/bin/gs`, `/opt/homebrew/bin/gs` only.

## 2) Tauri shell permission analysis

`src-tauri/capabilities/default.json`:
- Grants `shell:allow-execute` and `shell:allow-spawn` (33-34).
- Also grants a scoped `shell:allow-execute` object (35-43) allowing by command name:
  - `gswin64c` cmd `gswin64c` args true
  - `gswin32c` cmd `gswin32c` args true
  - `gs` cmd `gs` args true
  - `exec-sh` cmd `sh` args true

Observations (code evidence):
- The implementation uses **`Command.create()` + `execute()` / `spawn()`** from `@tauri-apps/plugin-shell` (not sidecar). This matches the granted permissions.
- Scope is **name/cmd based**, not absolute-path based. A full executable path like `C:\Program Files\gs\gs10.08.1\bin\gswin64c.exe` passed as `program` to `Command.create()` may not match the allowed command scope (depends on Tauri v2 matcher behavior). The code anticipates this partially by trying basename candidates (`commandCandidates()` adds `gswin64c`).
- Therefore, for a configured/full path, the code will likely attempt full path first (may be scope-rejected) then fallback to basename `gswin64c` (scope-allowed) — **if basename can be resolved by process PATH**.
- The UI does not expose a way to set `gsPath`; it is only auto-persisted on successful detection (`detect({persist:true})` in actions/settings logic). `settings.gsPath` default is empty (`src/settings.ts` line 60, 79).

## 3) FS scope / dynamic scan analysis (important for this case)

`src-tauri/capabilities/default.json` FS scope allows app/appdata/download/home (lines 10-24) but **no `C:\Program Files\gs` scope**.

The dynamic common-location scan (`eps.ts` 212-226) uses plugin-fs (`exists/readDir`) on:
- `C:\Program Files\gs`
- `C:\Program Files (x86)\gs`

In Tauri v2, plugin-fs access is scope-restricted; probing outside allowed scope commonly fails with a permission/scope error. That error is caught and ignored, causing the scan to return `null`.

This means the dynamic scan intended to discover arbitrary installed GS versions is likely **ineffective in packaged Tauri runtime** for Program Files, despite the code existing.

Meanwhile the hardcoded WIN_CANDIDATES list does not include the installed version `10.08.1`, so it cannot help.

## 4) Settings / stale-path analysis

`src/settings.ts`:
- `gsPath` default `''` (60).
- loaded/sanitized as string (79), persisted via tauri-plugin-store/localStorage.
- No UI control to manually set/edit `gsPath` (settings UI only shows detected value and "Detect Ghostscript" button calling detect with `persist:false`).

`src/actions.ts`:
- passes `gsPath: detected.path` only after successful detection (324). It does not pass stale settings path directly.
- detect() itself would use configured `gsPath` first if present (eps.ts 278-283), but if invalid it falls through to auto-detection.

Conclusion: a stale `settings.gsPath` could slow/affect first probe, but detection is designed to fall back. No code evidence of a UI-set stale path; default is empty.

## 5) Windows-specific / environment analysis

- **Installed version present:** `C:\Program Files\gs\gs10.08.1\bin\gswin64c.exe` (confirmed). 
- **Hardcoded candidate miss:** version 10.08.1 not listed (`eps.ts` 74-80) => hardcoded check fails.
- **Dynamic Program Files scan likely blocked by FS scope:** cannot read `C:\Program Files\gs` via plugin-fs under current capability scope (`default.json` has no Program Files scope) => swallowed failure => null.
- **PATH-name detection depends on packaged app process PATH:** CMD `where` finds it, but the Tauri desktop app process PATH may differ from the interactive CMD PATH (launch context/environment). Code tries `Command.create('gswin64c', ['--version'])` through allowed shell scope name; if the executable is not on process PATH, this fails. Failure is swallowed by `canRun()` returning false.
- **Spaces in `Program Files`:** not directly implicated by command-name path (we pass `gswin64c` name, not full path) and not implicated by fs scan logic except access being scope-blocked before path parsing matters.
- **Ghostscript 10.08.1 arg compatibility:** no code evidence of incompatibility. Args are unchanged and standard (`-dSAFER -dBATCH -dNOPAUSE -sDEVICE=svg -sOutputFile=... input`) (`eps.ts` 83, 310). This is unlikely the detection cause because detection fails before conversion (and uses `--version`).

## 6) Most likely root cause (evidence-based)

### Supported case: **D (primary) + A (secondary code defect)**

**D. Packaged application has a different PATH/environment than CMD (primary, high confidence).**
- Evidence: CMD resolves `gswin64c` by PATH. The app's only viable remaining runtime discovery path is shell command-name execution (`gswin64c`) via `canRun()` (`eps.ts` 284-290, 196-204). If process PATH doesn't include GS bin in packaged/runtime context, `Command.create('gswin64c')` resolution fails and `canRun()` returns false silently.
- Evidence of symptom path: `detect()` returns null => settings UI shows download link (`ui/settings.ts` ~235) and EPS import shows install hint (`actions.ts` 301-304).

**A. Detection does not robustly search Windows install locations / PATH in practice (secondary, high confidence).**
- Hardcoded Windows candidates stop at 10.04.0 and omit 10.08.1 (`eps.ts` 74-80).
- Dynamic scan exists but is likely blocked by Tauri FS scope (`default.json` lacks Program Files scope) and errors are swallowed (`eps.ts` 212-226). This defeats the intended fallback for real installations.
- `canRun()` swallows all diagnostics (`eps.ts` 196-204), making environment/scope/PATH failures indistinguishable and surfacing generic "install Ghostscript" UX.

### Cases not supported as primary
- **B (Tauri shell permissions reject execution):** Not supported as primary. Shell scope explicitly allows `gswin64c/gswin32c/gs` by name (`default.json` 38-40) and code uses `Command.create`/execute+spawn accordingly. B could still occur for *full-path* candidates, but code falls back to basename candidate.
- **C (stale `settings.gsPath`):** Weak/no evidence. Default is empty; no UI setter; detect() falls through when configured path is invalid.
- **E:** No other confirmed cause.

## 7) Confidence
- **Overall root-cause confidence: High (85%)** for combined D+A.
- **D alone:** Medium-High (75%) — code path supports it; actual packaged-app PATH not directly observed from code.
- **A (dynamic scan blocked by FS scope + outdated hardcoded list):** High (90%) from code/capability evidence.
- **B/C:** Low.

## 8) Smallest safe fix proposal (no implementation)

Smallest safe fix (minimal behavior/risk):
1. **Make Windows common-location detection independent of plugin-fs Program Files scope** by probing known/full paths via shell execution attempt (`canRun(fullPath)`) rather than `fs.exists/readDir` for discovery; and/or expand hardcoded candidates to include 10.08.x/10.10.x and recent versions.
   - But account for shell scope: current scope allows command names (`gswin64c`) not arbitrary absolute paths. So either:
     - (preferred minimal-safe) try executing absolute-path candidates through a shell invocation allowed by scope? (not currently allowed), or
     - adjust scope to allow specific absolute-path command forms safely (capability change), or
     - use `where.exe gswin64c` via shell (would require allowing `where` command in scope) to resolve PATH in runtime, then persist resolved path and execute via allowed basename/full-path policy.
2. **Improve diagnostics (small):** when detect() fails, distinguish "command not found on PATH" vs "scope/permission denied" vs "found but execution failed" instead of always showing download link. (UI currently collapses null to install hint.)
3. **Do not remove the existing basename/PATH detection**; keep it as first-class.

Suggested safest minimal code+capability combo (for next implementation task):
- Add a Windows PATH-resolution step using an allowed shell command (`where`/`cmd /c where` — requires capability update) OR broaden shell allowlist to permit the actual GS executable path pattern; and add 10.08.1+ to fallback candidates.
- Also surface real detect error reason in settings UI/toast (currently swallowed).

## 9) Tests needed after implementation

(Do not implement now; for next task.)
1. **Unit-style converter detection tests (mocked deps, no real GS):**
   - configured full path exists but shell full-path candidate denied -> falls back to basename candidate and detects.
   - PATH-name detection fails (not found) but common-location full path probe succeeds -> detects `source:'common'`.
   - Windows 10.08.1 path candidate is discovered.
   - detection failure returns/records reason (not only null) so UI can distinguish "not installed" vs "permission/PATH issue".
2. **Actions/UI tests (mocked):**
   - when detect fails with permission/PATH error, UI shows diagnostic message (not only download link).
   - `importEpsFiles` reports actionable error (and does not claim "install" when engine is present but blocked).
3. **Manual Windows/Tauri runtime verification (required):**
   - machine with GS 10.08.1 installed at confirmed path; app launched normally (Explorer) detects GS.
   - Settings > Vectors shows detected path.
   - EPS import converts successfully.
   - If PATH missing but file exists in Program Files, detection still works via fallback.
4. **Regression:** existing `tests/eps-converter.mjs` still passes (and extend it for new detection cases).

## 10) Audit limits
- No real Ghostscript conversion executed.
- No app build/install/launch.
- No packaged-runtime PATH inspection performed (would require running app).
- Conclusion is based on static code + capability + confirmed on-disk GS path.