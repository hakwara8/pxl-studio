use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::Manager;

const DEFAULT_TIMEOUT_MS: u64 = 45_000;
const MAX_TIMEOUT_MS: u64 = 300_000;
const MAX_CAPTURE_BYTES: usize = 64 * 1024; // retain last 64KB per stream
const MAX_SVG_READ_BYTES: u64 = 20 * 1024 * 1024; // safety cap for reading generated SVG

#[derive(Debug, Clone)]
struct CancelState {
    canceled: bool,
    active: bool,
    finished: bool,
}

fn cancel_flags() -> &'static Mutex<HashMap<String, CancelState>> {
    static FLAGS: OnceLock<Mutex<HashMap<String, CancelState>>> = OnceLock::new();
    FLAGS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn cleanup_cancel_map(map: &mut HashMap<String, CancelState>) {
    // Defensive bound: remove finished entries (should already be removed) and cap size.
    if map.len() > 256 {
        let finished: Vec<String> = map.iter().filter(|(_, v)| v.finished || !v.active).map(|(k, _)| k.clone()).collect();
        for k in finished { map.remove(&k); }
        if map.len() > 256 { map.clear(); }
    }
}

fn register_request(request_id: &str) -> Result<(), String> {
    let id = request_id.trim();
    if id.is_empty() { return Err("Missing request id".to_string()); }
    let mut map = cancel_flags().lock().unwrap_or_else(|e| e.into_inner());
    cleanup_cancel_map(&mut map);
    if map.contains_key(id) {
        return Err("Duplicate request id".to_string());
    }
    map.insert(id.to_string(), CancelState { canceled: false, active: true, finished: false });
    Ok(())
}

pub fn request_cancel(request_id: &str) -> bool {
    let id = request_id.trim();
    if id.is_empty() { return false; }
    let mut map = cancel_flags().lock().unwrap_or_else(|e| e.into_inner());
    if let Some(state) = map.get_mut(id) {
        if state.active && !state.finished {
            state.canceled = true;
            return true;
        }
    }
    false
}

fn is_canceled(request_id: Option<&str>) -> bool {
    let Some(id) = request_id else { return false; };
    let id = id.trim();
    if id.is_empty() { return false; }
    let map = cancel_flags().lock().unwrap_or_else(|e| e.into_inner());
    map.get(id).map(|s| s.canceled && s.active && !s.finished).unwrap_or(false)
}

fn finish_request(request_id: Option<&str>) {
    let Some(id) = request_id else { return; };
    let id = id.trim();
    if id.is_empty() { return; }
    let mut map = cancel_flags().lock().unwrap_or_else(|e| e.into_inner());
    // Remove entry completely to avoid stale accumulation. Reuse is prevented by register_request rejecting duplicates
    // while active; after removal a random new id is expected. We also keep no tombstone to avoid unbounded growth.
    map.remove(id);
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GhostscriptDetection {
    pub found: bool,
    pub path: Option<String>,
    pub source: Option<String>, // path/common
    pub status: String,         // NOT_INSTALLED | FOUND | FOUND_BUT_EXECUTION_DENIED | FOUND_BUT_FAILED_TO_START | FOUND_BUT_VERSION_PROBE_FAILED
    pub message: String,
    pub version: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GhostscriptConvertResult {
    pub ok: bool,
    pub status: String,
    pub message: String,
    pub engine_path: Option<String>,
    pub svg_path: Option<String>,
    pub svg_text: Option<String>,
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
    pub canceled: bool,
}

#[derive(Debug, Clone)]
struct Candidate {
    path: PathBuf,
    source: &'static str,
}

fn allowed_roots() -> Vec<PathBuf> {
    vec![
        PathBuf::from(r"C:\Program Files\gs"),
        PathBuf::from(r"C:\Program Files (x86)\gs"),
    ]
}

fn is_allowed_exe_name(name: &str) -> bool {
    matches!(name.to_ascii_lowercase().as_str(), "gswin64c.exe" | "gswin32c.exe" | "gs.exe" | "gs")
}

fn normalize_for_prefix(path: &Path) -> String {
    let s = path.to_string_lossy().to_string();
    let s = s.strip_prefix(r"\\?\").unwrap_or(&s).to_string();
    s.to_lowercase()
}

fn is_under_allowed_root(path: &Path) -> bool {
    let norm = normalize_for_prefix(path);
    for root in allowed_roots() {
        let root_norm = if root.exists() {
            fs::canonicalize(&root).map(|p| normalize_for_prefix(&p)).unwrap_or_else(|_| normalize_for_prefix(&root))
        } else {
            normalize_for_prefix(&root)
        };
        let root_norm = root_norm.trim_end_matches('\\').to_string();
        if norm == root_norm || norm.starts_with(&(root_norm + "\\")) {
            return true;
        }
    }
    false
}

fn validate_absolute_candidate(path: &Path) -> Result<PathBuf, String> {
    let name = path.file_name().and_then(|s| s.to_str()).ok_or_else(|| "Invalid Ghostscript executable path".to_string())?;
    if !is_allowed_exe_name(name) {
        return Err(format!("Executable name not allowed: {}", name));
    }
    let canon = fs::canonicalize(path).map_err(|e| format!("Cannot resolve executable path: {}", e))?;
    if !is_under_allowed_root(&canon) {
        return Err("Ghostscript path is outside allowed installation roots".to_string());
    }
    if !canon.is_file() {
        return Err("Ghostscript executable not found".to_string());
    }
    Ok(canon)
}

fn push_candidate(out: &mut Vec<Candidate>, seen: &mut std::collections::HashSet<String>, path: PathBuf, source: &'static str) {
    let key = normalize_for_prefix(&path);
    if seen.insert(key) { out.push(Candidate { path, source }); }
}

fn natordish(a: &str, b: &str) -> std::cmp::Ordering {
    let mut ia = a.chars().peekable();
    let mut ib = b.chars().peekable();
    loop {
        match (ia.peek().cloned(), ib.peek().cloned()) {
            (None, None) => return std::cmp::Ordering::Equal,
            (None, Some(_)) => return std::cmp::Ordering::Less,
            (Some(_), None) => return std::cmp::Ordering::Greater,
            (Some(ca), Some(cb)) => {
                if ca.is_ascii_digit() && cb.is_ascii_digit() {
                    let mut na: u64 = 0;
                    while let Some(c) = ia.peek().cloned() { if !c.is_ascii_digit() { break; } na = na.saturating_mul(10).saturating_add((c as u8 - b'0') as u64); ia.next(); }
                    let mut nb: u64 = 0;
                    while let Some(c) = ib.peek().cloned() { if !c.is_ascii_digit() { break; } nb = nb.saturating_mul(10).saturating_add((c as u8 - b'0') as u64); ib.next(); }
                    match na.cmp(&nb) { std::cmp::Ordering::Equal => continue, other => return other }
                } else {
                    let (la, lb) = (ca.to_ascii_lowercase(), cb.to_ascii_lowercase());
                    match la.cmp(&lb) { std::cmp::Ordering::Equal => { ia.next(); ib.next(); } other => return other }
                }
            }
        }
    }
}

fn scan_windows_install_roots(out: &mut Vec<Candidate>, seen: &mut std::collections::HashSet<String>) {
    for root in allowed_roots() {
        let entries = match fs::read_dir(&root) { Ok(e) => e, Err(_) => continue };
        let mut dirs: Vec<PathBuf> = entries.filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.is_dir()).collect();
        dirs.sort_by(|a, b| {
            let an = a.file_name().and_then(|s| s.to_str()).unwrap_or("");
            let bn = b.file_name().and_then(|s| s.to_str()).unwrap_or("");
            natordish(bn, an)
        });
        for dir in dirs {
            for exe in ["bin\\gswin64c.exe", "bin\\gswin32c.exe"] {
                let p = dir.join(exe);
                if p.is_file() { push_candidate(out, seen, p, "common"); }
            }
        }
    }
}

fn path_env_candidates(out: &mut Vec<Candidate>, seen: &mut std::collections::HashSet<String>) {
    let Some(path_var) = std::env::var_os("PATH") else { return; };
    let names: Vec<&str> = if cfg!(windows) { vec!["gswin64c.exe", "gswin32c.exe", "gs.exe", "gs"] } else { vec!["gs"] };
    for dir in std::env::split_paths(&path_var) {
        for name in &names {
            let p = dir.join(name);
            if p.is_file() { push_candidate(out, seen, p, "path"); }
        }
    }
}

fn collect_candidates() -> Vec<Candidate> {
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    if cfg!(windows) {
        scan_windows_install_roots(&mut out, &mut seen);
        path_env_candidates(&mut out, &mut seen);
    } else {
        path_env_candidates(&mut out, &mut seen);
        for p in ["/usr/bin/gs", "/usr/local/bin/gs", "/opt/homebrew/bin/gs"] {
            let pb = PathBuf::from(p);
            if pb.is_file() { push_candidate(&mut out, &mut seen, pb, "common"); }
        }
    }
    out
}

#[derive(Debug)]
struct RunOutput {
    exit_code: Option<i32>,
    stdout: String,
    stderr: String,
    timed_out: bool,
    canceled: bool,
    spawn_error: Option<String>,
}

fn read_pipe<R: Read + Send + 'static>(mut r: R, max_bytes: usize) -> std::thread::JoinHandle<String> {
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let mut chunk = [0u8; 8192];
        let mut truncated = false;
        loop {
            match r.read(&mut chunk) {
                Ok(0) => break,
                Ok(n) => {
                    if buf.len() < max_bytes {
                        let remaining = max_bytes - buf.len();
                        let take = remaining.min(n);
                        buf.extend_from_slice(&chunk[..take]);
                        if take < n { truncated = true; }
                    } else {
                        truncated = true;
                        // keep draining to avoid blocking child process
                    }
                }
                Err(_) => break,
            }
        }
        let mut out = String::from_utf8_lossy(&buf).to_string();
        if truncated { out.push_str("\n...[truncated]"); }
        out
    })
}

fn run_process(program: &Path, args: &[String], timeout: Duration, request_id: Option<&str>) -> RunOutput {
    let mut cmd = Command::new(program);
    cmd.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => return RunOutput { exit_code: None, stdout: String::new(), stderr: String::new(), timed_out: false, canceled: false, spawn_error: Some(e.to_string()) },
    };
    let stdout_handle = child.stdout.take().map(|r| read_pipe(r, MAX_CAPTURE_BYTES));
    let stderr_handle = child.stderr.take().map(|r| read_pipe(r, MAX_CAPTURE_BYTES));
    let start = Instant::now();
    let mut timed_out = false;
    let mut canceled = false;
    let exit_code = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.code(),
            Ok(None) => {
                if is_canceled(request_id) {
                    canceled = true;
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
                if start.elapsed() >= timeout {
                    timed_out = true;
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(_) => { let _ = child.kill(); let _ = child.wait(); break None; }
        }
    };
    let stdout = stdout_handle.map(|h| h.join().unwrap_or_default()).unwrap_or_default();
    let stderr = stderr_handle.map(|h| h.join().unwrap_or_default()).unwrap_or_default();
    RunOutput { exit_code, stdout, stderr, timed_out, canceled, spawn_error: None }
}

fn is_permission_denied_message(msg: &str) -> bool {
    let l = msg.to_ascii_lowercase();
    l.contains("permission denied") || l.contains("access is denied") || l.contains("access denied") || l.contains("not allowed") || l.contains("forbidden") || l.contains("operation not permitted")
}
fn classify_spawn_error(msg: &str) -> &'static str {
    if is_permission_denied_message(msg) { "FOUND_BUT_EXECUTION_DENIED" } else { "FOUND_BUT_FAILED_TO_START" }
}
fn looks_like_svg(text: &str) -> bool { text.to_ascii_lowercase().contains("<svg") }

fn probe_version(program: &Path) -> (bool, Option<String>, String, String) {
    let out = run_process(program, &["--version".to_string()], Duration::from_secs(10), None);
    if let Some(spawn_err) = out.spawn_error.clone() {
        let status = classify_spawn_error(&spawn_err);
        let msg = if status == "FOUND_BUT_EXECUTION_DENIED" {
            format!("Ghostscript found but execution was denied: {}", spawn_err)
        } else {
            format!("Ghostscript found but failed to start: {}", spawn_err)
        };
        return (false, None, status.to_string(), msg);
    }
    let combined = format!("{}\n{}", out.stdout, out.stderr);
    let version_line = combined.lines().map(|l| l.trim()).find(|l| !l.is_empty()).map(|l| l.to_string());
    let ok = out.exit_code == Some(0) || combined.to_ascii_lowercase().contains("ghostscript");
    if ok { return (true, version_line, "FOUND".to_string(), "Ghostscript detected".to_string()); }
    let msg = if combined.trim().is_empty() { "Ghostscript executable was found but version probe failed".to_string() } else { format!("Ghostscript executable was found but version probe failed: {}", combined.trim()) };
    (false, version_line, "FOUND_BUT_VERSION_PROBE_FAILED".to_string(), msg)
}

fn validate_candidate_for_execution(path: &Path, source: &str) -> Result<PathBuf, (String, String)> {
    // (status, message)
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| ("FOUND_BUT_FAILED_TO_START".to_string(), "Invalid Ghostscript executable path".to_string()))?;
    if !is_allowed_exe_name(name) {
        return Err(("FOUND_BUT_FAILED_TO_START".to_string(), format!("Executable name not allowed: {}", name)));
    }

    if cfg!(windows) {
        let canon = fs::canonicalize(path).map_err(|e| ("FOUND_BUT_FAILED_TO_START".to_string(), format!("Cannot resolve executable path: {}", e)))?;
        if !is_under_allowed_root(&canon) {
            // Never execute/probe untrusted locations, including PATH-resolved binaries outside trusted roots.
            let msg = if source == "path" {
                "Ghostscript candidate from PATH was rejected because it is outside trusted installation roots".to_string()
            } else {
                "Ghostscript path is outside allowed installation roots".to_string()
            };
            return Err(("FOUND_BUT_FAILED_TO_START".to_string(), msg));
        }
        if !canon.is_file() {
            return Err(("FOUND_BUT_FAILED_TO_START".to_string(), "Ghostscript executable not found".to_string()));
        }
        Ok(canon)
    } else {
        let canon = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        if !canon.is_file() {
            return Err(("FOUND_BUT_FAILED_TO_START".to_string(), "Ghostscript executable not found".to_string()));
        }
        Ok(canon)
    }
}

pub fn detect_ghostscript() -> GhostscriptDetection {
    let candidates = collect_candidates();
    if candidates.is_empty() {
        return GhostscriptDetection { found: false, path: None, source: None, status: "NOT_INSTALLED".to_string(), message: "Ghostscript was not found. Install Ghostscript 64-bit and try again.".to_string(), version: None };
    }
    let mut last_failure: Option<GhostscriptDetection> = None;
    for c in candidates {
        let program = match validate_candidate_for_execution(&c.path, c.source) {
            Ok(p) => p,
            Err((status, message)) => {
                last_failure = Some(GhostscriptDetection { found: false, path: Some(c.path.to_string_lossy().to_string()), source: Some(c.source.to_string()), status, message, version: None });
                continue;
            }
        };

        let (ok, version, status, message) = probe_version(&program);
        let reported_path = Some(program.to_string_lossy().to_string());
        if ok {
            return GhostscriptDetection { found: true, path: reported_path, source: Some(c.source.to_string()), status, message, version };
        }
        last_failure = Some(GhostscriptDetection { found: false, path: reported_path, source: Some(c.source.to_string()), status, message, version });
    }
    last_failure.unwrap_or(GhostscriptDetection { found: false, path: None, source: None, status: "NOT_INSTALLED".to_string(), message: "Ghostscript was not found.".to_string(), version: None })
}

fn normalize_path_for_compare(path: &Path) -> String {
    let s = path.to_string_lossy().to_string();
    let s = s.strip_prefix(r"\\?\").unwrap_or(&s).to_string();
    #[cfg(windows)]
    { return s.to_lowercase(); }
    #[cfg(not(windows))]
    { s }
}

fn is_under_root(path: &Path, root: &Path) -> bool {
    let p = normalize_path_for_compare(path);
    let mut r = normalize_path_for_compare(root);
    if r.ends_with('\\') || r.ends_with('/') { r.pop(); }
    p == r || p.starts_with(&(r.clone() + "\\")) || p.starts_with(&(r + "/"))
}

fn canonicalize_existing(path: &Path) -> Result<PathBuf, String> {
    fs::canonicalize(path).map_err(|e| format!("Cannot resolve path: {}", e))
}

fn approved_workspace_roots(app: &tauri::AppHandle) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = Vec::new();
    let resolver = app.path();
    if let Ok(p) = resolver.app_data_dir() { roots.push(p); }
    if let Ok(p) = resolver.app_local_data_dir() { roots.push(p); }
    if let Ok(p) = resolver.app_cache_dir() { roots.push(p); }
    if let Ok(p) = resolver.temp_dir() { roots.push(p); }
    // de-dup by normalized string
    let mut seen = std::collections::HashSet::new();
    roots.retain(|p| seen.insert(normalize_path_for_compare(p)));
    roots
}

fn path_is_in_approved_roots(path: &Path, roots: &[PathBuf]) -> bool {
    roots.iter().any(|r| {
        let rr = fs::canonicalize(r).unwrap_or_else(|_| r.clone());
        is_under_root(path, &rr) || is_under_root(path, r)
    })
}

fn validate_input_eps_path(input_path: &str, roots: &[PathBuf]) -> Result<PathBuf, String> {
    let input = PathBuf::from(input_path);
    let ext = input.extension().and_then(|s| s.to_str()).map(|s| s.to_ascii_lowercase()).unwrap_or_default();
    if ext != "eps" && ext != "ps" {
        return Err("Input file must be an .eps file".to_string());
    }
    let canon = canonicalize_existing(&input)?;
    if !canon.is_file() { return Err("Input EPS file was not found".to_string()); }
    if !path_is_in_approved_roots(&canon, roots) {
        return Err("Input EPS path is outside approved application directories".to_string());
    }
    Ok(canon)
}

fn validate_output_svg_path(output_svg_path: &str, roots: &[PathBuf]) -> Result<PathBuf, String> {
    let output = PathBuf::from(output_svg_path);
    let ext = output.extension().and_then(|s| s.to_str()).map(|s| s.to_ascii_lowercase()).unwrap_or_default();
    if ext != "svg" { return Err("Output path must end with .svg".to_string()); }

    let file_name = output.file_name().and_then(|s| s.to_str()).ok_or_else(|| "Invalid output file name".to_string())?;
    // Reject obvious traversal/unsafe names; require simple managed temp filename shape.
    if file_name.contains("..") || file_name.contains('/') || file_name.contains('\\') {
        return Err("Invalid output file name".to_string());
    }

    let parent = output.parent().ok_or_else(|| "Output path has no parent directory".to_string())?;
    let canon_parent = canonicalize_existing(parent)?;
    if !canon_parent.is_dir() { return Err("Output directory was not found".to_string()); }
    if !path_is_in_approved_roots(&canon_parent, roots) {
        return Err("Output SVG path is outside approved application workspace".to_string());
    }

    let candidate = canon_parent.join(file_name);
    // Prevent symlink/reparse-point escape at output path itself.
    if let Ok(meta) = fs::symlink_metadata(&candidate) {
        if meta.file_type().is_symlink() {
            return Err("Output SVG path must not be a symlink".to_string());
        }
        // Existing regular file is allowed (we overwrite temp path), but must still resolve inside roots.
        let canon_existing = canonicalize_existing(&candidate)?;
        if !path_is_in_approved_roots(&canon_existing, roots) {
            return Err("Output SVG path resolves outside approved application workspace".to_string());
        }
        return Ok(canon_existing);
    }

    // New file path: canonical parent is already validated; final candidate is within it.
    Ok(candidate)
}

fn convert_eps_to_svg_inner(input_path: String, output_svg_path: String, timeout_ms: Option<u64>, request_id: Option<String>, roots: &[PathBuf]) -> GhostscriptConvertResult {
    let req_id = request_id.as_deref();
    let timeout = Duration::from_millis(timeout_ms.unwrap_or(DEFAULT_TIMEOUT_MS).clamp(1_000, MAX_TIMEOUT_MS));

    if let Some(id) = req_id {
        if let Err(msg) = register_request(id) {
            return GhostscriptConvertResult { ok: false, status: "CONVERSION_FAILED".to_string(), message: msg, engine_path: None, svg_path: Some(output_svg_path), svg_text: None, exit_code: None, stdout: String::new(), stderr: String::new(), timed_out: false, canceled: false };
        }
    }

    // Guard: ensure cleanup on every exit path after registration.
    struct Guard<'a>(Option<&'a str>);
    impl<'a> Drop for Guard<'a> { fn drop(&mut self) { finish_request(self.0); } }
    let _guard = Guard(req_id);

    if is_canceled(req_id) {
        return GhostscriptConvertResult { ok: false, status: "CANCELED".to_string(), message: "Ghostscript conversion was canceled".to_string(), engine_path: None, svg_path: Some(output_svg_path), svg_text: None, exit_code: None, stdout: String::new(), stderr: String::new(), timed_out: false, canceled: true };
    }

    if roots.is_empty() {
        return GhostscriptConvertResult { ok: false, status: "CONVERSION_FAILED".to_string(), message: "No approved application workspace roots are available".to_string(), engine_path: None, svg_path: Some(output_svg_path), svg_text: None, exit_code: None, stdout: String::new(), stderr: String::new(), timed_out: false, canceled: false };
    }

    let (input, output) = match validate_input_eps_path(&input_path, roots)
        .and_then(|i| validate_output_svg_path(&output_svg_path, roots).map(|o| (i, o))) {
        Ok(v) => v,
        Err(msg) => return GhostscriptConvertResult { ok: false, status: "CONVERSION_FAILED".to_string(), message: msg, engine_path: None, svg_path: Some(output_svg_path), svg_text: None, exit_code: None, stdout: String::new(), stderr: String::new(), timed_out: false, canceled: false },
    };

    let detection = detect_ghostscript();
    if !detection.found {
        let status = match detection.status.as_str() { "FOUND_BUT_EXECUTION_DENIED" | "FOUND_BUT_FAILED_TO_START" | "FOUND_BUT_VERSION_PROBE_FAILED" => detection.status.clone(), _ => "NOT_INSTALLED".to_string() };
        return GhostscriptConvertResult { ok: false, status, message: detection.message, engine_path: detection.path, svg_path: Some(output.to_string_lossy().to_string()), svg_text: None, exit_code: None, stdout: String::new(), stderr: String::new(), timed_out: false, canceled: false };
    }

    let engine_path = detection.path.clone().unwrap_or_default();
    // Re-validate the resolved executable path immediately before execution (same policy as detection).
    let program = match validate_candidate_for_execution(Path::new(&engine_path), detection.source.as_deref().unwrap_or("common")) {
        Ok(p) => p,
        Err((status, message)) => {
            return GhostscriptConvertResult { ok: false, status, message, engine_path: Some(engine_path), svg_path: Some(output.to_string_lossy().to_string()), svg_text: None, exit_code: None, stdout: String::new(), stderr: String::new(), timed_out: false, canceled: false };
        }
    };

    let args = vec![
        "-dSAFER".to_string(), "-dBATCH".to_string(), "-dNOPAUSE".to_string(), "-sDEVICE=svg".to_string(),
        format!("-sOutputFile={}", output.to_string_lossy()),
        input.to_string_lossy().to_string(),
    ];

    let out = run_process(&program, &args, timeout, req_id);

    if let Some(spawn_err) = out.spawn_error.clone() {
        let status = classify_spawn_error(&spawn_err);
        let message = if status == "FOUND_BUT_EXECUTION_DENIED" { format!("Ghostscript execution was denied: {}", spawn_err) } else { format!("Ghostscript failed to start: {}", spawn_err) };
        return GhostscriptConvertResult { ok: false, status: status.to_string(), message, engine_path: Some(program.to_string_lossy().to_string()), svg_path: Some(output.to_string_lossy().to_string()), svg_text: None, exit_code: out.exit_code, stdout: out.stdout, stderr: out.stderr, timed_out: false, canceled: false };
    }
    if out.canceled {
        return GhostscriptConvertResult { ok: false, status: "CANCELED".to_string(), message: "Ghostscript conversion was canceled".to_string(), engine_path: Some(program.to_string_lossy().to_string()), svg_path: Some(output.to_string_lossy().to_string()), svg_text: None, exit_code: out.exit_code, stdout: out.stdout, stderr: out.stderr, timed_out: false, canceled: true };
    }
    if out.timed_out {
        return GhostscriptConvertResult { ok: false, status: "TIMEOUT".to_string(), message: format!("Ghostscript timed out after {}s", timeout.as_secs()), engine_path: Some(program.to_string_lossy().to_string()), svg_path: Some(output.to_string_lossy().to_string()), svg_text: None, exit_code: out.exit_code, stdout: out.stdout, stderr: out.stderr, timed_out: true, canceled: false };
    }

    let output_exists = output.is_file();
    let svg_meta = fs::metadata(&output).ok();
    if let Some(meta) = &svg_meta {
        if meta.len() > MAX_SVG_READ_BYTES {
            return GhostscriptConvertResult { ok: false, status: "OUTPUT_NOT_READABLE".to_string(), message: "Generated SVG is too large to read safely".to_string(), engine_path: Some(program.to_string_lossy().to_string()), svg_path: Some(output.to_string_lossy().to_string()), svg_text: None, exit_code: out.exit_code, stdout: out.stdout, stderr: out.stderr, timed_out: false, canceled: false };
        }
    }
    let svg_text = fs::read_to_string(&output).ok();
    let svg_non_empty = svg_text.as_ref().map(|s| !s.trim().is_empty()).unwrap_or(false);

    if out.exit_code != Some(0) {
        let detail = if !out.stderr.trim().is_empty() { out.stderr.trim() } else { out.stdout.trim() };
        let detail = if detail.is_empty() { "no error output".to_string() } else { detail.chars().take(500).collect::<String>() };
        return GhostscriptConvertResult { ok: false, status: "CONVERSION_FAILED".to_string(), message: format!("Ghostscript conversion failed ({}): {}", out.exit_code.unwrap_or(-1), detail), engine_path: Some(program.to_string_lossy().to_string()), svg_path: Some(output.to_string_lossy().to_string()), svg_text, exit_code: out.exit_code, stdout: out.stdout, stderr: out.stderr, timed_out: false, canceled: false };
    }
    if !output_exists {
        return GhostscriptConvertResult { ok: false, status: "OUTPUT_MISSING".to_string(), message: "Ghostscript finished but no SVG output file was created".to_string(), engine_path: Some(program.to_string_lossy().to_string()), svg_path: Some(output.to_string_lossy().to_string()), svg_text: None, exit_code: out.exit_code, stdout: out.stdout, stderr: out.stderr, timed_out: false, canceled: false };
    }
    let svg_text = match svg_text { Some(s) => s, None => return GhostscriptConvertResult { ok: false, status: "OUTPUT_NOT_READABLE".to_string(), message: "Ghostscript produced an SVG file but it could not be read".to_string(), engine_path: Some(program.to_string_lossy().to_string()), svg_path: Some(output.to_string_lossy().to_string()), svg_text: None, exit_code: out.exit_code, stdout: out.stdout, stderr: out.stderr, timed_out: false, canceled: false } };
    if !svg_non_empty { return GhostscriptConvertResult { ok: false, status: "OUTPUT_EMPTY".to_string(), message: "Ghostscript produced an empty SVG file".to_string(), engine_path: Some(program.to_string_lossy().to_string()), svg_path: Some(output.to_string_lossy().to_string()), svg_text: Some(svg_text), exit_code: out.exit_code, stdout: out.stdout, stderr: out.stderr, timed_out: false, canceled: false }; }
    if !looks_like_svg(&svg_text) { return GhostscriptConvertResult { ok: false, status: "OUTPUT_INVALID_SVG".to_string(), message: "Ghostscript output is not a valid SVG document".to_string(), engine_path: Some(program.to_string_lossy().to_string()), svg_path: Some(output.to_string_lossy().to_string()), svg_text: Some(svg_text), exit_code: out.exit_code, stdout: out.stdout, stderr: out.stderr, timed_out: false, canceled: false }; }

    GhostscriptConvertResult { ok: true, status: "OK".to_string(), message: "EPS converted successfully".to_string(), engine_path: Some(program.to_string_lossy().to_string()), svg_path: Some(output.to_string_lossy().to_string()), svg_text: Some(svg_text), exit_code: out.exit_code, stdout: out.stdout, stderr: out.stderr, timed_out: false, canceled: false }
}

#[tauri::command]
pub async fn ghostscript_detect() -> GhostscriptDetection {
    tauri::async_runtime::spawn_blocking(detect_ghostscript)
        .await
        .unwrap_or_else(|e| GhostscriptDetection {
            found: false,
            path: None,
            source: None,
            status: "FOUND_BUT_FAILED_TO_START".to_string(),
            message: format!("Ghostscript detection task failed: {}", e),
            version: None,
        })
}

#[tauri::command]
pub async fn ghostscript_convert_eps(app: tauri::AppHandle, input_path: String, output_svg_path: String, timeout_ms: Option<u64>, request_id: Option<String>) -> GhostscriptConvertResult {
    let out_path = output_svg_path.clone();
    let roots = approved_workspace_roots(&app);
    tauri::async_runtime::spawn_blocking(move || convert_eps_to_svg_inner(input_path, output_svg_path, timeout_ms, request_id, &roots))
        .await
        .unwrap_or_else(|e| GhostscriptConvertResult {
            ok: false,
            status: "CONVERSION_FAILED".to_string(),
            message: format!("Ghostscript conversion task failed: {}", e),
            engine_path: None,
            svg_path: Some(out_path),
            svg_text: None,
            exit_code: None,
            stdout: String::new(),
            stderr: String::new(),
            timed_out: false,
            canceled: false,
        })
}

#[tauri::command]
pub fn ghostscript_cancel(request_id: String) -> bool {
    request_cancel(&request_id)
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn allows_gswin64c_name() {
        assert!(is_allowed_exe_name("gswin64c.exe"));
        assert!(is_allowed_exe_name("gswin32c.exe"));
        assert!(is_allowed_exe_name("gs.exe"));
        assert!(is_allowed_exe_name("GSWIN64C.EXE"));
    }

    #[test]
    fn rejects_bad_exe_name() {
        assert!(!is_allowed_exe_name("cmd.exe"));
        assert!(!is_allowed_exe_name("powershell.exe"));
        assert!(!is_allowed_exe_name("gswin64c.cmd"));
    }

    #[test]
    fn version_sort_descending() {
        let mut dirs = vec![
            PathBuf::from(r"C:\Program Files\gs\gs10.03.1"),
            PathBuf::from(r"C:\Program Files\gs\gs10.08.1"),
            PathBuf::from(r"C:\Program Files\gs\gs9.56.1"),
            PathBuf::from(r"C:\Program Files\gs\gs10.10.0"),
        ];
        dirs.sort_by(|a,b|{
            let an=a.file_name().and_then(|s|s.to_str()).unwrap_or("");
            let bn=b.file_name().and_then(|s|s.to_str()).unwrap_or("");
            natordish(bn,an)
        });
        let names: Vec<String> = dirs.iter().map(|p| p.file_name().unwrap().to_string_lossy().to_string()).collect();
        assert_eq!(names, vec!["gs10.10.0","gs10.08.1","gs10.03.1","gs9.56.1"]);
    }

    #[test]
    fn status_mapping_helpers() {
        assert!(is_permission_denied_message("Access is denied"));
        assert_eq!(classify_spawn_error("Access is denied (os error 5)"), "FOUND_BUT_EXECUTION_DENIED");
        assert_eq!(classify_spawn_error("No such file or directory"), "FOUND_BUT_FAILED_TO_START");
    }

    #[test]
    fn svg_detection() {
        assert!(looks_like_svg("<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>"));
        assert!(!looks_like_svg("<html></html>"));
    }

    #[test]
    fn trusted_root_matching_is_case_insensitive_and_normalized() {
        let root = PathBuf::from(r"C:\Program Files\gs");
        let ok = PathBuf::from(r"C:\Program Files\gs\gs10.08.1\bin\gswin64c.exe");
        let ok2 = PathBuf::from(r"\\?\C:\Program Files\gs\gs10.10.0\bin\gswin64c.exe");
        let bad = PathBuf::from(r"C:\Program Files\not-gs\gswin64c.exe");
        assert!(is_under_root(&ok, &root));
        assert!(is_under_root(&ok2, &root));
        assert!(!is_under_root(&bad, &root));
    }

    #[test]
    fn validate_input_rejects_non_eps_extension() {
        let roots = vec![std::env::current_dir().unwrap()];
        let r = validate_input_eps_path("C:/tmp/file.svg", &roots);
        assert!(r.is_err());
        let r2 = validate_input_eps_path("C:/tmp/file.exe", &roots);
        assert!(r2.is_err());
    }

    #[test]
    fn validate_output_rejects_non_svg_extension() {
        let roots = vec![std::env::current_dir().unwrap()];
        let r = validate_output_svg_path("C:/tmp/file.eps", &roots);
        assert!(r.is_err());
    }

    #[test]
    fn validate_output_rejects_traversal_name() {
        let dir = std::env::current_dir().unwrap();
        let roots = vec![dir.clone()];
        let bad = dir.join("..\\evil.svg");
        let r = validate_output_svg_path(&bad.to_string_lossy(), &roots);
        assert!(r.is_err());
    }

    #[test]
    fn validate_input_rejects_path_outside_roots() {
        let dir = std::env::current_dir().unwrap();
        let roots = vec![dir.join("definitely-not-this-root")];
        // existing file but outside approved roots
        let input = dir.join("Cargo.toml");
        let r = validate_input_eps_path(&input.to_string_lossy(), &roots);
        assert!(r.is_err());
    }

    #[test]
    fn validate_output_rejects_path_outside_roots() {
        let dir = std::env::current_dir().unwrap();
        let roots = vec![dir.join("definitely-not-this-root")];
        let out = dir.join("out.svg");
        let r = validate_output_svg_path(&out.to_string_lossy(), &roots);
        assert!(r.is_err());
    }

    #[test]
    fn validate_input_accepts_eps_inside_root() {
        let dir = std::env::temp_dir();
        let roots = vec![dir.clone()];
        let p = dir.join("naqsh-test-input.eps");
        std::fs::write(&p, b"%!PS-Adobe-3.0 EPSF-3.0").unwrap();
        let r = validate_input_eps_path(&p.to_string_lossy(), &roots);
        assert!(r.is_ok());
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn validate_output_accepts_svg_inside_root() {
        let dir = std::env::temp_dir();
        let roots = vec![dir.clone()];
        let p = dir.join("naqsh-test-output.svg");
        let _ = std::fs::remove_file(&p);
        let r = validate_output_svg_path(&p.to_string_lossy(), &roots);
        assert!(r.is_ok());
    }

    #[test]
    fn cancel_state_register_finish_and_reuse_prevention() {
        let id = "test-req-1";
        // ensure clean
        finish_request(Some(id));
        assert!(register_request(id).is_ok());
        // duplicate active id rejected
        assert!(register_request(id).is_err());
        assert!(!is_canceled(Some(id)));
        assert!(request_cancel(id));
        assert!(is_canceled(Some(id)));
        finish_request(Some(id));
        // after finish, cancellation no longer applies and state is cleaned
        assert!(!is_canceled(Some(id)));
        // can register again after finish/removal
        assert!(register_request(id).is_ok());
        finish_request(Some(id));
    }

    #[test]
    fn cancel_after_finish_does_not_create_stale_active_state() {
        let id = "test-req-2";
        finish_request(Some(id));
        assert!(register_request(id).is_ok());
        finish_request(Some(id));
        // cancel after finish should not mark active cancel state
        let _ = request_cancel(id);
        assert!(!is_canceled(Some(id)));
        // map should not retain stale active flag; registering again is allowed
        assert!(register_request(id).is_ok());
        finish_request(Some(id));
    }

    #[test]
    fn read_pipe_drains_and_caps() {
        let data = vec![b'a'; MAX_CAPTURE_BYTES + 5000];
        let mut reader: &[u8] = &data;
        // simulate by using a cursor-like reader
        let handle = read_pipe(std::io::Cursor::new(reader.to_vec()), MAX_CAPTURE_BYTES);
        let out = handle.join().unwrap();
        assert!(out.contains("...[truncated]"));
        assert!(out.len() <= MAX_CAPTURE_BYTES + 32);
    }
}