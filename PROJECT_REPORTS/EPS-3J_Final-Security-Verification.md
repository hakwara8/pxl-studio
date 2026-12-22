# EPS-3J — Final Ghostscript Security Verification (Read-Only)

- **Date:** 2026-12-21
- **Project:** `C:\projects\PicLap\pxl-studio`
- **Mode:** READ-ONLY final verification (no source/capability/dependency changes, no build/package/install, no git ops)
- **References:** `PROJECT_REPORTS/EPS-3H_Security-Compilation-Audit.md`, `PROJECT_REPORTS/EPS-3I_Security-Hardening-Implementation.md`

## 1) Files inspected (evidence)

- `src-tauri/src/ghostscript.rs` (full, lines 1-791)
- `src-tauri/src/lib.rs` (command registration)
- `src-tauri/Cargo.toml` (release profile / deps)
- `src-tauri/capabilities/default.json`
- `src/actions.ts` (EPS workflow / temp path / cleanup)
- `src/eps.ts` (TS adapter contract; previously inspected)
- EPS-3H / EPS-3I reports

Environment check:
- `where.exe cargo` => `CARGO_NOT_FOUND` (Cargo/Rust unavailable)

## 2) H1/H2 resolution status

## H1 — Untrusted PATH executable execution
**Verdict: RESOLVED (code-level, Windows policy).**

Evidence:
- Candidate discovery collects Program Files GS installs and PATH names (`ghostscript.rs:190-233`).
- All candidates go through `validate_candidate_for_execution()` (`345-377`, used by detect at `386-392` and re-validated before convert execution at `531-536`).
- Windows validation requires: allowed basename (`120-122`, `351-353`), canonicalization (`356`), canonical path under trusted roots only (`357-369`, roots at `113-118`), file exists (`366-368`).
- PATH candidate outside trusted roots is explicitly rejected with diagnostic and never probed/executed (`358-365`).
- No basename-only execution bypass remains.
- Version probing executes only the validated canonical program (`326-327`, `394`).
- Conversion re-validates resolved engine path before spawn (`529-536`).

Residual risk (not H1): small TOCTOU window between validation and spawn (see §4).

## H2 — Frontend-controlled arbitrary input/output paths
**Verdict: SUBSTANTIALLY RESOLVED, with one confinement limitation.**

Evidence:
- Command takes frontend `input_path/output_svg_path` but Rust validates them against approved roots before use (`ghostscript.rs:498-521`, `598-601`).
- Approved roots come from Tauri path APIs: `app_data_dir`, `app_local_data_dir`, `app_cache_dir`, `temp_dir` (`424-435`).
- Input validation: `.eps`/`.ps` only (`446-449`), canonicalized existing file (`450-451`), must be under approved roots (`452-455`).
- Output validation: `.svg` only (`460-462`), filename traversal/separator rejection (`463-467`), canonicalized existing parent (`469-475`), parent must be under approved roots (`472-474`), existing target symlink rejected (`478-481`), existing canonical target must remain under approved roots (`483-487`), non-existing target is constrained to validated parent + filename (`490-491`).
- Conversion uses validated canonicalized paths (`517-542`).

Limitation (important):
- `temp_dir()` is the **system temp directory** (shared per-user), not an app-private workspace. Accepting it means paths under shared temp are considered "approved" if they pass validation. This is narrower than arbitrary filesystem access (blocks Documents/Desktop/System32/etc.) but weaker than app-only confinement.
- `app_data_dir/app_local_data_dir/app_cache_dir` are app-scoped locations (good).
- No custom user-configured vector dir outside Tauri app dirs is accepted by Rust validation; current default workflow uses AppData vector dir (`actions.ts:271-280`, `315-327`) which is compatible.

## 3) App-managed path confinement details

- **Exact roots used:** `app.path().app_data_dir()`, `app_local_data_dir()`, `app_cache_dir()`, `temp_dir()` (`424-430`), deduped (`431-434`).
- **System temp accepted?** Yes (`430`). Security limitation (shared location).
- **Restricted to app's own workspace?** Partially: app data/local/cache are app-specific; temp is shared.
- **Sibling apps' files accessible?** Potentially yes if located in shared temp and extension/path checks pass (for `.eps/.ps` input or `.svg` output target path constraints). Not accessible in arbitrary user folders outside approved roots.
- **Case-insensitive comparison:** Windows uses lowercased compare (`407-408`); non-Windows preserves case (`409-410`).
- **Canonicalization/prefix boundary:** strips `\\?\` prefix (`405-406`) and checks root boundary by exact match or separator-prefixed match (`413-418`). Also canonicalizes roots when comparing (`439-441`).
- **Traversal:** output filename rejects `..`, `/`, `\` (`465-467`); input is canonicalized and extension/root checked.
- **Symlink/reparse handling:** output existing target rejected if symlink (`478-481`); canonicalized path then root-checked (`483-487`). Parent is canonicalized (`470`). Input is canonicalized (`450`) and root-checked. This reduces symlink escape risk but is not a full atomic open-no-follow scheme.
- **Existing output replacement:** allowed only for existing non-symlink file whose canonical path remains under approved roots (`482-487`); GS still writes by path later (TOCTOU window remains).
- **Compatibility with `src/actions.ts`:** Yes. EPS source is copied into vector dir (`315-325`), temp SVG is created in `getVectorDir()` / AppData vector (`271-280`, `327`), cleanup remains (`351-353`).

## 4) TOCTOU analysis

**No complete TOCTOU elimination demonstrated.**

- **Executable replacement before spawn:** mitigated but not eliminated. Candidate is canonicalized and root-validated, then re-validated before execution (`386-392`, `531-536`), but process spawn uses the path afterward (`544`) and the binary could change between check and spawn. Practical risk is low for Program Files (admin-protected) and highest for attacker-writable locations (which are now rejected by policy).
- **Output symlink/reparse substitution:** partially mitigated. Existing output symlink is rejected (`478-481`); parent and existing target canonicalized/root-checked. But a symlink can be swapped in after validation and before Ghostscript writes (create/write window). Also new-file case validates parent only.
- **Atomicity:** no atomic open/create with no-follow handle passed to GS (not possible with GS CLI path argument model). Validation and use are separate steps.
- **Assessment:** acceptable for a desktop app given Program Files root policy + app-managed roots + symlink rejection; not atomic/hardened against a same-user local race attacker in shared temp.

## 5) Cancellation and concurrency

- **Request state:** global mutex-protected map (`23-27`, `37-78`).
- **Registration:** rejects empty/duplicate IDs (`37-47`).
- **Cancel:** only marks active non-finished requests (`49-60`).
- **Finish/cleanup:** removes entry (`70-78`); called by RAII guard `Drop` (`505-507`), so it runs on normal returns and panic-unwind.
- **Panic caveat:** release profile sets `panic = "abort"` (`Cargo.toml:25`), so panic in release would abort process (no guard unwind). This is a theoretical lifecycle caveat; no evidence of expected panics.
- **Early returns:** guard installed after registration (`498-507`) so early returns after that clean up.
- **Pre-registration returns:** duplicate-ID path returns before registration (`499-501`) but does not need to clear existing state.
- **Concurrent conversions:** independent child handles/stdout/stderr threads per invocation; shared only cancel map (mutexed). No cross-request process kill handle.
- **Request ID reuse:** after finish removal, same ID can be registered again (fresh state). This prevents stale-cancel carryover; it does not keep a tombstone. With TS-random IDs this is low risk.

## 6) Process output and timeout

- **64KB retention per stream:** Yes (`13`, `245-271`).
- **Continues draining after limit:** Yes (`260-262`).
- **Deadlock risk:** low. Stdout/stderr drained in separate threads; process waited via `try_wait` loop (`291-311`); readers joined after process exit (`312-314`).
- **Timeout/cancel termination:** kill + wait/reap on cancel (`295-300`) and timeout (`301-306`) and wait error path (`309`).
- **Max SVG output size:** enforced before reading (`559-564`, 20MB cap at `14`).

## 7) Rust compilation status

- **Cargo/Rust available:** No (`CARGO_NOT_FOUND`).
- **`cargo check`:** NOT RUN (unavailable).
- **`cargo test`:** NOT RUN (unavailable).
- **Static review:** no obvious API/signature mismatch observed; async Tauri commands and `tauri::async_runtime::spawn_blocking` match Tauri v2 pattern used by project. Still **UNVERIFIED**.

## 8) Final regression review

- **GS 10.08.1 discovery under Program Files:** Supported by code (`190-206`, `113-118`, natural sort `166-188`).
- **No untrusted PATH execution:** Yes on Windows by root-contained canonical validation (`355-369`).
- **EPS conversion args preserved:** Yes (`538-542`).
- **Temp SVG cleanup preserved:** Yes (`src/actions.ts:351-353`).
- **SVG importer untouched:** Yes.
- **No unrelated files changed in EPS-3I:** only `src-tauri/src/ghostscript.rs` + report (per EPS-3I report).

## 9) Remaining security limitations

- System temp root is accepted as "approved workspace" (`430`) — shared-location boundary weaker than app-only.
- No complete TOCTOU elimination (GS path-arg model; validate-then-spawn/write windows remain).
- No tombstone for completed request IDs (fresh reuse allowed after cleanup; stale-cancel leak fixed).
- `panic=abort` in release means RAII cleanup is not a panic-safety guarantee in release builds.
- Rust compilation/tests not verified in this environment.
- Pre-existing duplicate generic shell permission in capabilities unchanged.

## 10) Final recommendation

**APPROVE WINDOWS BUILD — WITH NOTED LIMITATIONS.**

Rationale:
- EPS-3H H1 is resolved at code level (no untrusted PATH execution; canonical trusted-root validation).
- EPS-3H H2 is substantially resolved (arbitrary filesystem paths blocked; app-managed root confinement enforced) with a documented limitation that shared system temp is included.
- No new blocking security defect found in the hardened flow beyond the documented residuals.
- Build remains subject to normal compilation verification on a Rust-enabled Windows machine (cargo unavailable here).