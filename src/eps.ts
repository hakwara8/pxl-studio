import { isTauri } from './fileio';
import { getSettings, saveSettings } from './settings';

export type EpsConverterEngineId = 'ghostscript';
export type EpsConvertErrorCode =
  | 'UNSUPPORTED_ENV'
  | 'ENGINE_NOT_FOUND'
  | 'ENGINE_PERMISSION_DENIED'
  | 'INPUT_NOT_FOUND'
  | 'INPUT_NOT_READABLE'
  | 'CONVERSION_FAILED'
  | 'CONVERSION_TIMEOUT'
  | 'CONVERSION_CANCELED'
  | 'OUTPUT_MISSING'
  | 'OUTPUT_NOT_READABLE'
  | 'OUTPUT_EMPTY'
  | 'OUTPUT_INVALID_SVG'
  | 'UNKNOWN';

export interface EpsConvertError {
  code: EpsConvertErrorCode;
  message: string;
  cause?: unknown;
}

export interface GhostscriptInfo {
  path: string;
  source: 'settings' | 'path' | 'common';
}

export interface EpsConvertRequest {
  inputPath: string;
  outputSvgPath: string;
  originalName?: string;
  gsPath?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface EpsConvertSuccess {
  ok: true;
  engineId: EpsConverterEngineId;
  enginePath: string;
  svgPath: string;
  svgText: string;
  diagnostics?: { exitCode?: number | null; stdout?: string; stderr?: string; timedOut?: boolean; canceled?: boolean };
}

export interface EpsConvertFailure {
  ok: false;
  engineId: EpsConverterEngineId;
  enginePath?: string;
  svgPath?: string;
  error: EpsConvertError;
  diagnostics?: { exitCode?: number | null; stdout?: string; stderr?: string; timedOut?: boolean; canceled?: boolean };
}

export type EpsConvertResult = EpsConvertSuccess | EpsConvertFailure;

export interface EpsConverter {
  readonly id: EpsConverterEngineId;
  detect(opts?: { persist?: boolean }): Promise<GhostscriptInfo | null>;
  convert(req: EpsConvertRequest): Promise<EpsConvertResult>;
}

// Legacy result shape kept for existing imports; convertEpsToSvg() returns this.
export interface LegacyEpsConvertResult {
  ok: boolean;
  svgPath?: string;
  error?: string;
  gsPath?: string;
}

const WIN_CANDIDATES = [
  'C:\\Program Files\\gs\\gs10.04.0\\bin\\gswin64c.exe',
  'C:\\Program Files\\gs\\gs10.03.1\\bin\\gswin64c.exe',
  'C:\\Program Files\\gs\\gs10.03.0\\bin\\gswin64c.exe',
  'C:\\Program Files\\gs\\gs10.02.1\\bin\\gswin64c.exe',
  'C:\\Program Files (x86)\\gs\\gs9.56.1\\bin\\gswin32c.exe',
];

const DEFAULT_TIMEOUT_MS = 45_000;
const GS_ARGS_PREFIX = ['-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=svg'] as const;

function isWin(): boolean {
  return /windows/i.test((navigator as any).userAgent || '') || (navigator as any).platform?.toLowerCase?.().includes('win');
}

function err(code: EpsConvertErrorCode, message: string, cause?: unknown): EpsConvertError {
  return { code, message, cause };
}

function permissionDeniedMessage(program: string, e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e ?? 'unknown error');
  const hint = /not allowed|scope|permission|forbidden|denied/i.test(msg)
    ? ' (Tauri shell permission denied for this command/path)'
    : '';
  return `${program}: ${msg}${hint}`;
}

function isPermissionError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e ?? '');
  return /not allowed|scope|permission|forbidden|denied/i.test(msg);
}

async function fsPlugin(): Promise<any> {
  return await import('@tauri-apps/plugin-fs');
}

async function exists(path: string): Promise<boolean> {
  if (!isTauri()) return false;
  try { return await (await fsPlugin()).exists(path); } catch { return false; }
}

function commandCandidates(program: string): string[] {
  const out: string[] = [];
  const push = (v: string) => { const s = (v || '').trim(); if (s && !out.includes(s)) out.push(s); };
  push(program);
  const base = (program || '').split(/[\\/]/).pop()?.toLowerCase() || '';
  const name = base.replace(/\.exe$/i, '');
  // Tauri shell scope commonly allows command names (e.g. gswin64c) rather than arbitrary absolute paths.
  if (name === 'gswin64c' || name === 'gswin32c' || name === 'gs') push(name);
  if (isWin() && name === 'gs') { push('gswin64c'); push('gswin32c'); }
  return out;
}

async function runCommand(program: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string; program: string }> {
  const mod = '@tauri-apps/plugin-shell';
  const shell: any = await import(/* @vite-ignore */ mod);
  const candidates = commandCandidates(program);
  let lastErr: unknown = null;
  for (const candidate of candidates) {
    try {
      const cmd = shell.Command.create(candidate, args);
      const out = await cmd.execute();
      return { code: out.code ?? -1, stdout: out.stdout || '', stderr: out.stderr || '', program: candidate };
    } catch (e: any) {
      lastErr = e;
      // Try next candidate (full path may be denied by scope; basename may be missing from PATH).
    }
  }
  throw new Error(permissionDeniedMessage(program, lastErr));
}

async function runCommandWithControl(program: string, args: string[], opts: { timeoutMs: number; signal?: AbortSignal }): Promise<{
  code: number | null; stdout: string; stderr: string; program: string; timedOut: boolean; canceled: boolean;
}> {
  if (opts.signal?.aborted) return { code: null, stdout: '', stderr: 'Canceled before start', program, timedOut: false, canceled: true };
  const mod = '@tauri-apps/plugin-shell';
  const shell: any = await import(/* @vite-ignore */ mod);
  const candidates = commandCandidates(program);
  let lastErr: unknown = null;

  for (const candidate of candidates) {
    try {
      const cmd = shell.Command.create(candidate, args);
      let stdout = '';
      let stderr = '';
      cmd.stdout?.on?.('data', (line: string) => { stdout += String(line ?? ''); });
      cmd.stderr?.on?.('data', (line: string) => { stderr += String(line ?? ''); });

      const child = await cmd.spawn();
      let settled = false;
      let timedOut = false;
      let canceled = false;

      const outcome = await new Promise<{ code: number | null; error?: string }>((resolve) => {
        const finish = (v: { code: number | null; error?: string }) => { if (settled) return; settled = true; resolve(v); };
        const kill = async () => { try { await child.kill(); } catch { /* ignore */ } };
        const timer = setTimeout(async () => { timedOut = true; await kill(); finish({ code: null, error: 'timeout' }); }, Math.max(1, opts.timeoutMs));
        const onAbort = async () => { canceled = true; await kill(); finish({ code: null, error: 'canceled' }); };
        if (opts.signal) {
          if (opts.signal.aborted) { void onAbort(); return; }
          opts.signal.addEventListener('abort', onAbort, { once: true });
        }
        cmd.once('close', (data: any) => { clearTimeout(timer); opts.signal?.removeEventListener('abort', onAbort); finish({ code: data?.code ?? -1 }); });
        cmd.once('error', (error: any) => { clearTimeout(timer); opts.signal?.removeEventListener('abort', onAbort); finish({ code: null, error: String(error ?? 'command error') }); });
      });

      if (timedOut) return { code: outcome.code, stdout, stderr, program: candidate, timedOut: true, canceled: false };
      if (canceled) return { code: outcome.code, stdout, stderr, program: candidate, timedOut: false, canceled: true };
      if (outcome.error && outcome.code === null && !timedOut && !canceled) {
        // Real spawn/runtime error; may be permission/path issue, try next candidate.
        lastErr = new Error(outcome.error);
        continue;
      }
      return { code: outcome.code, stdout, stderr, program: candidate, timedOut: false, canceled: false };
    } catch (e: any) {
      lastErr = e;
      // try next candidate
    }
  }
  throw new Error(permissionDeniedMessage(program, lastErr));
}

async function canRun(program: string): Promise<boolean> {
  try {
    const out = await runCommand(program, ['--version']);
    const text = `${out.stdout}\n${out.stderr}`;
    return out.code === 0 || /ghostscript|gs/i.test(text);
  } catch {
    return false;
  }
}

async function findInCommonLocations(): Promise<string | null> {
  if (!isTauri()) return null;
  if (isWin()) {
    for (const p of WIN_CANDIDATES) {
      if (await exists(p)) return p;
    }
    try {
      const fs = await fsPlugin();
      const roots = ['C:\\Program Files\\gs', 'C:\\Program Files (x86)\\gs'];
      for (const root of roots) {
        if (!(await fs.exists(root))) continue;
        const entries = await fs.readDir(root);
        const dirs = entries.filter((e: any) => e.isDirectory).map((e: any) => e.name).sort().reverse();
        for (const dir of dirs) {
          for (const exe of ['bin\\gswin64c.exe', 'bin\\gswin32c.exe']) {
            const p = `${root}\\${dir}\\${exe}`;
            if (await fs.exists(p)) return p;
          }
        }
      }
    } catch { /* ignore */ }
    return null;
  }
  for (const p of ['/usr/bin/gs', '/usr/local/bin/gs', '/opt/homebrew/bin/gs']) {
    if (await exists(p)) return p;
  }
  return null;
}

function basicLooksLikeSvg(text: string): boolean {
  return /<svg[\s>]/i.test(text);
}

function decodeText(data: unknown): string {
  if (typeof data === 'string') return data;
  const bytes = data instanceof Uint8Array ? data : new Uint8Array((data as ArrayBuffer) || []);
  return new TextDecoder('utf-8').decode(bytes);
}

export interface GhostscriptConverterDeps {
  isTauri: () => boolean;
  getSettings: () => { gsPath?: string };
  saveSettings: (patch: { gsPath?: string }) => Promise<void>;
  exists: (path: string) => Promise<boolean>;
  readTextFile: (path: string) => Promise<string>;
  run: (program: string, args: string[], opts: { timeoutMs: number; signal?: AbortSignal }) => Promise<{ code: number | null; stdout: string; stderr: string; program: string; timedOut: boolean; canceled: boolean }>;
  canRun: (program: string) => Promise<boolean>;
  findInCommonLocations: () => Promise<string | null>;
}

export class GhostscriptEpsConverter implements EpsConverter {
  readonly id = 'ghostscript' as const;
  private deps: GhostscriptConverterDeps;

  constructor(deps?: Partial<GhostscriptConverterDeps>) {
    this.deps = {
      isTauri,
      getSettings: () => getSettings() as any,
      saveSettings: async (patch) => { await saveSettings(patch as any); },
      exists,
      readTextFile: async (path) => decodeText(await (await fsPlugin()).readFile(path)),
      run: runCommandWithControl,
      canRun,
      findInCommonLocations,
      ...deps,
    };
  }

  async detect(opts: { persist?: boolean } = {}): Promise<GhostscriptInfo | null> {
    if (!this.deps.isTauri()) return null;
    const s = this.deps.getSettings();
    const configured = (s.gsPath || '').trim();
    if (configured) {
      if (await this.deps.exists(configured) || await this.deps.canRun(configured)) {
        if (opts.persist) await this.deps.saveSettings({ gsPath: configured }).catch(() => {});
        return { path: configured, source: 'settings' };
      }
    }
    const names = isWin() ? ['gswin64c', 'gswin32c', 'gs'] : ['gs'];
    for (const name of names) {
      if (await this.deps.canRun(name)) {
        if (opts.persist) await this.deps.saveSettings({ gsPath: name }).catch(() => {});
        return { path: name, source: 'path' };
      }
    }
    const common = await this.deps.findInCommonLocations();
    if (common) {
      if (opts.persist) await this.deps.saveSettings({ gsPath: common }).catch(() => {});
      return { path: common, source: 'common' };
    }
    return null;
  }

  async convert(req: EpsConvertRequest): Promise<EpsConvertResult> {
    if (!this.deps.isTauri()) {
      return { ok: false, engineId: this.id, error: err('UNSUPPORTED_ENV', 'EPS import requires the desktop app (Tauri) with Ghostscript installed.') };
    }
    const timeoutMs = typeof req.timeoutMs === 'number' && req.timeoutMs > 0 ? req.timeoutMs : DEFAULT_TIMEOUT_MS;
    const gs = req.gsPath || (await this.detect())?.path;
    if (!gs) {
      return { ok: false, engineId: this.id, error: err('ENGINE_NOT_FOUND', `Ghostscript not found. Install it from ${ghostscriptInstallHint()}`) };
    }

    // Same Ghostscript command arguments as before.
    const args = [...GS_ARGS_PREFIX, `-sOutputFile=${req.outputSvgPath}`, req.inputPath];
    try {
      const out = await this.deps.run(gs, args, { timeoutMs, signal: req.signal });
      const diagnostics = { exitCode: out.code, stdout: out.stdout, stderr: out.stderr, timedOut: out.timedOut, canceled: out.canceled };
      if (out.canceled) {
        return { ok: false, engineId: this.id, enginePath: out.program, svgPath: req.outputSvgPath, diagnostics, error: err('CONVERSION_CANCELED', 'تم إلغاء تحويل EPS.') };
      }
      if (out.timedOut) {
        return { ok: false, engineId: this.id, enginePath: out.program, svgPath: req.outputSvgPath, diagnostics, error: err('CONVERSION_TIMEOUT', `انتهت مهلة تحويل EPS (${Math.round(timeoutMs / 1000)}s).`) };
      }

      let svgText = '';
      let existsOut = false;
      try {
        svgText = await this.deps.readTextFile(req.outputSvgPath);
        existsOut = svgText.length > 0 || await this.deps.exists(req.outputSvgPath);
      } catch {
        existsOut = await this.deps.exists(req.outputSvgPath);
      }

      if (out.code !== 0 || !existsOut || !svgText.trim()) {
        const msg = (out.stderr || out.stdout || '').trim().slice(0, 500);
        if (out.code !== 0) {
          const code = isPermissionError(out.stderr || out.stdout || msg) ? 'ENGINE_PERMISSION_DENIED' : 'CONVERSION_FAILED';
          return { ok: false, engineId: this.id, enginePath: out.program, svgPath: req.outputSvgPath, diagnostics, error: err(code, `Ghostscript conversion failed (${out.code}): ${msg || 'no error output'}`) };
        }
        if (!existsOut) return { ok: false, engineId: this.id, enginePath: out.program, svgPath: req.outputSvgPath, diagnostics, error: err('OUTPUT_MISSING', msg || 'Ghostscript produced no SVG output.') };
        if (existsOut && !svgText.trim()) {
          try { svgText = await this.deps.readTextFile(req.outputSvgPath); } catch (e: any) {
            return { ok: false, engineId: this.id, enginePath: out.program, svgPath: req.outputSvgPath, diagnostics, error: err('OUTPUT_NOT_READABLE', `Generated SVG exists but is not readable: ${e?.message || e}`, e) };
          }
        }
        return { ok: false, engineId: this.id, enginePath: out.program, svgPath: req.outputSvgPath, diagnostics, error: err('OUTPUT_EMPTY', 'Ghostscript produced an empty SVG file.') };
      }

      if (!basicLooksLikeSvg(svgText)) {
        return { ok: false, engineId: this.id, enginePath: out.program, svgPath: req.outputSvgPath, diagnostics, error: err('OUTPUT_INVALID_SVG', 'Ghostscript output is not a valid SVG document.') };
      }

      return { ok: true, engineId: this.id, enginePath: out.program, svgPath: req.outputSvgPath, svgText, diagnostics };
    } catch (e: any) {
      const msg = e instanceof Error ? e.message : String(e);
      const code = isPermissionError(e) ? 'ENGINE_PERMISSION_DENIED' : 'UNKNOWN';
      return { ok: false, engineId: this.id, enginePath: gs, svgPath: req.outputSvgPath, error: err(code, msg || String(e), e) };
    }
  }
}

const defaultEpsConverter = new GhostscriptEpsConverter();
export function getEpsConverter(): EpsConverter { return defaultEpsConverter; }

export function ghostscriptInstallHint(): string {
  return 'https://www.ghostscript.com/releases/gsdnld.html';
}

/** Detect Ghostscript executable. Returns null when unavailable (including browser mode). */
export async function detectGhostscript(opts: { persist?: boolean } = {}): Promise<GhostscriptInfo | null> {
  return await defaultEpsConverter.detect(opts);
}

/** Convert an EPS file to SVG using Ghostscript. (compat wrapper) */
export async function convertEpsToSvg(epsPath: string, svgPath: string, gsPath?: string): Promise<LegacyEpsConvertResult> {
  const r = await defaultEpsConverter.convert({ inputPath: epsPath, outputSvgPath: svgPath, gsPath });
  if (r.ok) return { ok: true, svgPath: r.svgPath, gsPath: r.enginePath };
  return { ok: false, error: r.error.message, gsPath: r.enginePath };
}
