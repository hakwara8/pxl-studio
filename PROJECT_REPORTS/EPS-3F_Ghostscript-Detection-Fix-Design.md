# EPS-3F — Ghostscript Detection Fix: Implementation Design (Read-Only)

- **Date:** 2026-12-21
- **Project:** `C:\projects\PicLap\pxl-studio`
- **Mode:** READ-ONLY design review (no implementation)
- **Reference:** `PROJECT_REPORTS/EPS-3E_Windows-Ghostscript-Detection-Audit.md`
- **No changes made** to source/capabilities/settings; no deps installed; no build/install; no Git operations.

## Objective
Design the smallest reliable fix for Windows Ghostscript detection in the packaged Tauri app, specifically for:
`C:\Program Files\gs\gs10.08.1\bin\gswin64c.exe`

Constraints to preserve:
- Keep `EpsConverter` abstraction (`src/eps.ts`)
- Keep existing EPS->SVG GS args/flow
- Keep temp-file cleanup (`src/actions.ts`)
- Keep SVG importer
- No unrelated format/architecture changes
- No unrestricted shell execution / no unrestricted filesystem access
- Must work in packaged Windows app (not only dev)

---

## 1) Installed versions (verified locally)

### Frontend / npm (`package.json` + `node_modules/*/package.json`)
- `@tauri-apps/api`: `^2.13.0` (package.json)
- `@tauri-apps/plugin-shell`: `^2.3.0` (package.json), **installed 2.6.0** (`node_modules/@tauri-apps/plugin-shell/package.json`)
- `@tauri-apps/plugin-fs`: `^2.8.0`, **installed 2.8.0**
- `@tauri-apps/plugin-dialog`: `^2.9.0`
- `@tauri-apps/plugin-opener`: `^2.7.3`
- `@tauri-apps/plugin-store`: `^2.5.1`
- `@tauri-apps/cli`: `^2.13.0` (dev)
- `typescript`: `^7.0.2`, `vite`: `^8.4.1`

### Rust / Tauri (`src-tauri/Cargo.toml` + `Cargo.lock`)
- `tauri`: `2` (Cargo.toml), **locked 2.13.0** (`Cargo.lock` line 3077-3078)
- `tauri-plugin-fs`: `2` (Cargo.toml), **locked 2.8.0** (`Cargo.lock` line 3220-3221)
- `tauri-plugin-shell`: `2` (Cargo.toml), **not found in Cargo.lock by name search** (lock entry not located by grep; source still registers plugin in `src-tauri/src/lib.rs`)
- `tauri-plugin-dialog/store/opener`: `2` (Cargo.toml)
- `tauri-build`: `2`

### Tauri runtime/config
- `src-tauri/tauri.conf.json`: Tauri v2 schema, no shell plugin config, no sidecar config, bundle targets `all`.
- Rust entry registers all plugins including shell (`src-tauri/src/lib.rs`: `.plugin(tauri_plugin_shell::init())`).

---

## 2) Verification from installed package docs/types/source (local evidence)

### Shell plugin (installed 2.6.0)
Evidence inspected:
- `node_modules/@tauri-apps/plugin-shell/dist-js/index.d.ts`
- `node_modules/@tauri-apps/plugin-shell/README.md`
- JS dist only present in npm package (no permissions schema / no Rust source).

What is verified:
- JS API uses `Command.create(program, args?, options?)` / `Command.sidecar()` and executes via plugin invoke (`index.d.ts` shows create/sidecar/execute/spawn; README shows `Command.create('git', [...])`).
- `program` is a string passed to plugin; README says "It must be configured in your project's capabilities".
- No local JS/type evidence for wildcard absolute-path matching semantics. Scope matching is enforced Rust-side (not visible in npm package).

What cannot be verified locally:
- Exact Rust-side scope matcher behavior for `name` vs `cmd` vs absolute-path candidate.
- Whether `cmd` supports wildcard/glob path patterns.
- Whether passing an absolute path as `program` can match a name-scoped command entry.

### FS plugin (installed 2.8.0)
Evidence inspected:
- `node_modules/@tauri-apps/plugin-fs/dist-js/index.d.ts`
- `node_modules/@tauri-apps/plugin-fs/README.md`

What is verified:
- FS access is capability-scope based. README states: "The API has a scope configuration... array of glob patterns... allow [{ path: ... }]".
- Supports base-directory variables (`$APPDATA`, `$HOME`, `$PROGRAMFILES` is **not** listed in the README examples/variables shown; README lists APPDATA/APPCONFIG/.../HOME/.../RESOURCE/TEMP etc.).
- Path scope can be attached to specific permission identifiers (`fs:allow-exists`, `fs:scope`, etc.).

What cannot be verified locally:
- Whether `$PROGRAMFILES` / `$PROGRAMFILESX86` variable exists in this exact plugin version (not shown in README snippet; not disproven).
- Runtime behavior on Windows for absolute paths outside configured scope (expected deny by design).

### Current project capability (verified)
`src-tauri/capabilities/default.json`:
- FS allows appdata/download/home scopes only (lines 17-24). **No Program Files / GS scope.**
- Shell allows command names `gswin64c`, `gswin32c`, `gs` with `args:true` (lines 35-43), plus broad `shell:allow-execute` / `shell:allow-spawn` (33-34).
- Current entries are name/cmd command-name based, not absolute-path based.

### Code-path evidence relevant to design
- `src/eps.ts:115-125` `commandCandidates()` tries full path first, then basename. This means code already *attempts* a scope-safe fallback to basename.
- `src/eps.ts:206-233` dynamic Program Files scan exists but uses plugin-fs (`exists/readDir`) and swallows errors; blocked by current FS scope.
- `src/eps.ts:196-204` `canRun()` swallows errors -> UI gets `null` -> generic install hint (`src/ui/settings.ts:229-236`, `src/actions.ts:301-304`).
- `src/eps.ts:284-290` PATH probing uses shell command names (`gswin64c`, etc.), which is scope-compatible but PATH-dependent.

---

## 3) Candidate solutions compared

### A. Narrow FS scope + dynamic version discovery + absolute-path execution
**Idea:** allow read access to `C:\Program Files\gs\**` (and x86) via FS scope; discover installed `gswin64c.exe` version folder; execute discovered absolute path.

Pros:
- Finds 10.08.1 and future versions automatically.
- No user PATH dependency for discovery.

Cons / blockers:
- **Execution blocker:** shell scope currently allows command names, not discovered absolute paths. `Command.create(absolutePath)` would likely be denied by current scope shape; `Command.create('gswin64c')` still depends on PATH. This is the same tension identified in EPS-3E.
- **FS scope:** adding Program Files GS path is narrow, but must be carefully scoped read-only. FS permission identifiers in capability currently include read/write/remove/mkdir broad app permissions; adding Program Files path scope would need to be limited to read/exists/readDir metadata only.
- **Version discovery alone is insufficient** unless execution path is also solved.

Verdict: **Not sufficient alone**. Useful only as discovery half of a larger fix.

### B. Windows executable discovery using an allowed system command
**Idea:** allow `where.exe` (or `cmd /c where`) to locate `gswin64c`.

Pros:
- Can resolve PATH-visible installs.

Cons:
- Allowing `where.exe` is moderate risk; allowing `cmd.exe` is unsafe/broad.
- Still does not solve running a discovered absolute path when PATH is missing from packaged app context.
- Adds Windows-only command dependency and parsing complexity.
- May return multiple paths; need validation.

Verdict: **Not recommended as primary**. Adds shell surface without solving absolute-path execution.

### C. Another supported Tauri-native solution (recommended)
**Idea:** keep JS-side `EpsConverter` API, but add a **narrow Rust Tauri command** for Ghostscript detection/execution support on desktop (or detection only + constrained execution helper) with strict validation:
- only resolve/run `gswin64c.exe` / `gswin32c.exe` under allowed roots (`C:\Program Files\gs\*in\*`, `C:\Program Files (x86)\gs\*in\*`) or a basename found on PATH.
- no arbitrary command/program argument passthrough from frontend except fixed GS args shape (or keep args construction in Rust).
- return structured diagnostics.

Pros:
- Solves both discovery and execution without broad shell/fs scope.
- Works in packaged app independent of process PATH.
- Supports changing version folders (directory scan in Rust, no FS plugin scope issue).
- Keeps `EpsConverter` abstraction in TS; only backend mechanism changes.
- No unrestricted shell execution; no unrestricted filesystem access.

Cons:
- Small architecture addition (new Tauri command + Rust function). This touches Rust backend and TS adapter wiring.
- Requires capability/permission for invoke command (normal Tauri command permission model) rather than shell plugin execution for this path.

Verdict: **Recommended** (safest/reliable within constraints).

### C2. Hybrid (lower Rust impact, but more moving parts)
**Idea:** keep shell plugin for execution by command name (`gswin64c`) and add narrow Rust command only for discovery (returns validated absolute path). Then either:
- execute by basename when PATH is available, or
- if absolute path found, execute via a Rust "run validated gs" command.

This is essentially C with explicit split. It minimizes change to conversion path but still needs a safe execution mechanism for absolute path.

Verdict: acceptable fallback if full Rust execution command is undesirable.

---

## 4) Selected safest solution

## Selected: **C (narrow Rust helper command for GS detection + validated execution), exposed behind existing TS `GhostscriptEpsConverter`**

### Why
- Directly fixes confirmed causes: outdated hardcoded candidates, FS-scope-blocked dynamic scan, and PATH dependence in packaged app.
- Avoids broadening shell scope to arbitrary executables/paths.
- Avoids broad FS scope into Program Files.
- Supports versioned installs (`gs10.08.1`, future versions) by scanning allowed roots server-side.
- Keeps `EpsConverter` interface and actions orchestration unchanged.

### Design

#### TS side (keep abstraction)
- `src/eps.ts` keeps `EpsConverter` / `GhostscriptEpsConverter` / `detectGhostscript()` / `convertEpsToSvg()`.
- Replace/augment current shell+fs probing internals with a single Tauri invoke call for desktop detection/execution, e.g.:
  - `detect_ghostscript()` -> structured result
  - `convert_eps_to_svg(input_path, output_svg_path, timeout_ms)` or `run_ghostscript_conversion(...)`
- Keep existing GS args constant in one place (TS or Rust, but not duplicated unsafely). Prefer Rust command to receive only paths + timeout and construct fixed args server-side.
- Keep browser/non-Tauri behavior unchanged (`UNSUPPORTED_ENV` / null detect).

#### Rust side (narrow, validated)
Add a small module/commands in `src-tauri/src` (new file, registered in `lib.rs`):
- `detect_ghostscript`:
  - Windows: scan `C:\Program Files\gs` and `C:\Program Files (x86)\gs` for version dirs (descending), look for `bin\gswin64c.exe` then `bin\gswin32c.exe`.
  - also try PATH resolution (`gswin64c`, `gswin32c`, `gs`) via std::process/which-like logic.
  - validate candidate exists and is executable file name `gswin64c.exe`/`gswin32c.exe`/`gs`.
  - optionally run `--version` probe with timeout.
  - return structured status.
- `convert_eps_to_svg` (or `run_ghostscript` with fixed args):
  - revalidate/resolve GS path with same rules.
  - run fixed args only: `-dSAFER -dBATCH -dNOPAUSE -sDEVICE=svg -sOutputFile=... input`.
  - timeout + kill child on timeout/cancel (Rust-side tokio/process control).
  - return stdout/stderr/exit/timedOut/canceled.

Validation rules (must be enforced in Rust):
- Allowed executable basenames only (`gswin64c.exe`, `gswin32c.exe`, `gs`, `gs.exe` where relevant).
- Allowed absolute-path roots only: `C:\Program Files\gs\` and `C:\Program Files (x86)\gs\` (canonicalized/prefix-checked).
- If using PATH-resolved executable, accept basename-resolved result but report resolved path.
- Never accept arbitrary program path from frontend.

#### Why not widen FS/shell scopes instead
- Widening shell to allow arbitrary absolute path execution is risky.
- Widening FS to Program Files for plugin-fs scanning is less risky but still unnecessary when Rust can scan safely; and it still leaves execution unresolved.
- Rust command gives one narrow chokepoint with validation.

---

## 5) Error reporting design (required)

Return structured diagnostics from detection/conversion (TS types + Rust payload):

- `NOT_INSTALLED` — no Ghostscript candidate found in allowed locations/PATH.
- `FOUND_BUT_EXECUTION_DENIED` — candidate found but process spawn denied/blocked (permission/policy).
- `FOUND_BUT_FAILED_TO_START` — candidate found but spawn/start failed (missing runtime dependency, invalid binary, OS error).
- `FOUND_BUT_VERSION_PROBE_FAILED` — found, started, but `--version` probe failed unexpectedly (optional subcase).
- `CONVERSION_FAILED` / `TIMEOUT` / `CANCELED` / output errors — existing converter error codes.

UI mapping:
- Settings Vectors panel (`src/ui/settings.ts`): show specific message per status, not always download link.
  - Not installed => download link.
  - Found but denied / failed to start => actionable diagnostic (no misleading "install" CTA only).
- `src/actions.ts` EPS import: map converter error to clear Arabic/English message (existing toast path), preserving no insertion on failure.

Also preserve existing `enginePath`/diagnostics for debugging.

---

## 6) Exact files expected to change (implementation phase)

Minimal expected set:
- `src/eps.ts` — adapt `GhostscriptEpsConverter` to use Rust invoke for detect/convert; keep public API/types; add structured detection result mapping.
- `src/actions.ts` — only if needed to surface improved diagnostics (prefer no behavior change except messages).
- `src/ui/settings.ts` — show structured detection status/errors (not only null/install link).
- `src-tauri/src/lib.rs` — register new command(s).
- `src-tauri/src/ghostscript.rs` (new) — validated detection/execution helper.
- `src-tauri/Cargo.toml` — only if needed for async process timeout helpers (prefer std/tokio already available via tauri; avoid new deps unless necessary).
- `src-tauri/capabilities/default.json` — likely **remove or reduce shell execute permissions** for GS if shell plugin no longer used for GS; add invoke permission only if project uses explicit command permissions (verify project convention). Must not grant unrestricted shell/fs.
- `tests/eps-converter.mjs` (or new test file) — extend coverage for detection diagnostics / fallback cases with mocked converter deps.
- `PROJECT_REPORTS/EPS-3F_Implementation.md` (when implemented).

Maybe needed (only if justified): TS types for invoke payloads; small i18n strings.

Must not change: SVG importer logic, unrelated formats, app architecture/layout.

---

## 7) Permission implications

### Current (problematic/misaligned)
- `shell:allow-execute` + `shell:allow-spawn` broadly enabled (capability lines 33-34) and specific GS command names (35-43).
- FS has no Program Files scope (blocks FS discovery) but also not needed if Rust handles discovery.

### Proposed (minimal)
- Prefer removing GS-specific shell permissions if GS runs via Rust command.
- If shell plugin remains for unrelated features, keep only what is required; do not keep unused broad GS execution surface.
- Do not add `C:\Program Files\**` FS scope.
- No new unrestricted permissions.
- Tauri command permission: allow only the new specific command(s) (if capability schema requires explicit allowlist).

Risk note: changing capability permissions can affect packaged builds; must be tested on Windows packaged app.

---

## 8) Risks

- **Architecture drift risk (medium-low):** adds a small Rust command. Mitigated by keeping TS `EpsConverter` API unchanged.
- **Security risk if validation is weak (high if mishandled):** Rust command must not accept arbitrary executable path/args.
- **Behavior regression risk:** conversion args/output handling must remain identical.
- **Timeout/cancel semantics:** currently implemented in TS with shell plugin spawn handle; Rust-side implementation must preserve timeout/cancel behavior.
- **Packaging/runtime risk:** path canonicalization and Windows Program Files (x86) differences.
- **Scope/capability mismatch:** removing shell permissions could break existing code paths if any remain; must grep before removal.

---

## 9) Testing plan (after implementation)

### Automated/static (no real GS required)
- Extend `tests/eps-converter.mjs` (mocked converter deps) for:
  - detect returns found path for 10.08.1 candidate.
  - detect returns newer/older version folders (10.10.x, 10.03.x) with descending selection.
  - PATH missing but Program Files install found.
  - found but execution denied -> `FOUND_BUT_EXECUTION_DENIED` diagnostic.
  - found but failed to start -> `FOUND_BUT_FAILED_TO_START`.
  - not installed -> `NOT_INSTALLED`.
  - conversion still uses same args and success/failure mapping.
  - existing EPS converter regression cases remain green.
- Add/adjust TS-level tests for `actions.ts` error mapping (no insertion on failure).

### Rust-side tests (if feasible)
- Unit tests for candidate validation/path acceptance:
  - accepts `C:\Program Files\gs\gs10.08.1in\gswin64c.exe`
  - accepts x86 GS path
  - rejects arbitrary paths outside allowed roots
  - rejects non-gs executable names

### Manual Windows packaged-app verification (required)
- Installed GS 10.08.1 at confirmed path; PATH not required.
- Settings > Vectors: Detect Ghostscript shows detected path, no download link.
- Import EPS: converts and imports (non-empty nodes), temp cleaned.
- Simulate missing GS (rename/hide) -> "Not installed" diagnostic.
- Simulate permission/start failure (if practical) -> actionable diagnostic, not misleading install CTA.

---

## 10) Recommendation / decision

**Recommend Solution C** (narrow Rust detection+execution helper, strict validation, fixed args) with `EpsConverter` kept as the TS abstraction boundary.

**Do not pick A alone** because discovery via FS does not solve shell execution under current scope model.
**Do not pick B** because it adds command-surface risk and still does not solve safe absolute-path execution.

### Smallest implementation sequence (when approved)
1. Add Rust validated GS detector/executor command(s) (fixed args, allowed roots only).
2. Wire `GhostscriptEpsConverter.detect/convert` to invoke Rust command in Tauri mode; keep browser fallback.
3. Update settings/actions messages for structured diagnostics.
4. Tighten capabilities (remove unnecessary shell GS permissions) after grep confirms no remaining usage.
5. Run static tests/regressions; then manual packaged Windows verification.

**STOP: design review only. Awaiting approval before implementation.**