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

export type GhostscriptDetectStatus =
  | 'FOUND'
  | 'NOT_INSTALLED'
  | 'FOUND_BUT_EXECUTION_DENIED'
  | 'FOUND_BUT_FAILED_TO_START'
  | 'FOUND_BUT_VERSION_PROBE_FAILED';

export interface EpsConvertError {
  code: EpsConvertErrorCode;
  message: string;
  cause?: unknown;
}

export interface GhostscriptInfo {
  path: string;
  source: 'settings' | 'path' | 'common';
}

export interface GhostscriptDetectionResult extends GhostscriptInfo {
  found: boolean;
  status: GhostscriptDetectStatus;
  message: string;
  version?: string;
}

export interface EpsConvertRequest {
  inputPath: string;
  outputSvgPath: string;
  originalName?: string;
  gsPath?: string; // ignored for security; Rust resolves validated executable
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
  detectDetailed?(opts?: { persist?: boolean }): Promise<GhostscriptDetectionResult>;
  convert(req: EpsConvertRequest): Promise<EpsConvertResult>;
}

// Legacy result shape kept for existing imports; convertEpsToSvg() returns this.
export interface LegacyEpsConvertResult {
  ok: boolean;
  svgPath?: string;
  error?: string;
  gsPath?: string;
}

const DEFAULT_TIMEOUT_MS = 45_000;

function err(code: EpsConvertErrorCode, message: string, cause?: unknown): EpsConvertError {
  return { code, message, cause };
}

function isWin(): boolean {
  return /windows/i.test((navigator as any).userAgent || '') || (navigator as any).platform?.toLowerCase?.().includes('win');
}

function normalizeSource(v: unknown): 'path' | 'common' {
  return v === 'path' ? 'path' : 'common';
}

function normalizeDetectStatus(v: unknown): GhostscriptDetectStatus {
  switch (v) {
    case 'FOUND':
    case 'NOT_INSTALLED':
    case 'FOUND_BUT_EXECUTION_DENIED':
    case 'FOUND_BUT_FAILED_TO_START':
    case 'FOUND_BUT_VERSION_PROBE_FAILED':
      return v;
    default:
      return 'NOT_INSTALLED';
  }
}

function statusToConvertCode(status: unknown): EpsConvertErrorCode {
  switch (status) {
    case 'NOT_INSTALLED': return 'ENGINE_NOT_FOUND';
    case 'FOUND_BUT_EXECUTION_DENIED': return 'ENGINE_PERMISSION_DENIED';
    case 'FOUND_BUT_FAILED_TO_START':
    case 'FOUND_BUT_VERSION_PROBE_FAILED': return 'CONVERSION_FAILED';
    case 'TIMEOUT': return 'CONVERSION_TIMEOUT';
    case 'CANCELED': return 'CONVERSION_CANCELED';
    case 'OUTPUT_MISSING': return 'OUTPUT_MISSING';
    case 'OUTPUT_NOT_READABLE': return 'OUTPUT_NOT_READABLE';
    case 'OUTPUT_EMPTY': return 'OUTPUT_EMPTY';
    case 'OUTPUT_INVALID_SVG': return 'OUTPUT_INVALID_SVG';
    case 'CONVERSION_FAILED': return 'CONVERSION_FAILED';
    default: return 'UNKNOWN';
  }
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const mod: any = await import('@tauri-apps/api/core');
  if (typeof mod.invoke !== 'function') throw new Error('Tauri invoke API unavailable');
  return await mod.invoke(cmd, args);
}

type RustDetection = {
  found: boolean;
  path?: string | null;
  source?: string | null;
  status: string;
  message: string;
  version?: string | null;
};

type RustConvert = {
  ok: boolean;
  status: string;
  message: string;
  engine_path?: string | null;
  svg_path?: string | null;
  svg_text?: string | null;
  exit_code?: number | null;
  stdout?: string | null;
  stderr?: string | null;
  timed_out?: boolean;
  canceled?: boolean;
};

export interface GhostscriptConverterDeps {
  isTauri: () => boolean;
  getSettings: () => { gsPath?: string };
  saveSettings: (patch: { gsPath?: string }) => Promise<void>;
  invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

export class GhostscriptEpsConverter implements EpsConverter {
  readonly id = 'ghostscript' as const;
  private deps: GhostscriptConverterDeps;

  constructor(deps?: Partial<GhostscriptConverterDeps>) {
    this.deps = {
      isTauri,
      getSettings: () => getSettings() as any,
      saveSettings: async (patch) => { await saveSettings(patch as any); },
      invoke: tauriInvoke,
      ...deps,
    };
  }

  async detectDetailed(opts: { persist?: boolean } = {}): Promise<GhostscriptDetectionResult> {
    if (!this.deps.isTauri()) {
      return {
        found: false,
        path: '',
        source: 'path',
        status: 'NOT_INSTALLED',
        message: 'EPS import requires the desktop app (Tauri) with Ghostscript installed.',
      };
    }
    try {
      const r = await this.deps.invoke<RustDetection>('ghostscript_detect');
      const status = normalizeDetectStatus(r?.status);
      const found = !!r?.found && status === 'FOUND' && !!r?.path;
      const source = normalizeSource(r?.source);
      const path = (r?.path || '').trim();
      const info: GhostscriptDetectionResult = {
        found,
        path,
        source,
        status: found ? 'FOUND' : status,
        message: (r?.message || (found ? 'Ghostscript detected' : 'Ghostscript was not found.')).trim(),
        version: r?.version || undefined,
      };
      if (found && opts.persist) {
        await this.deps.saveSettings({ gsPath: path }).catch(() => {});
      }
      return info;
    } catch (e: any) {
      const msg = e instanceof Error ? e.message : String(e ?? 'Ghostscript detection failed');
      // Map obvious permission/start errors; otherwise keep as generic detection failure.
      const lower = msg.toLowerCase();
      const status: GhostscriptDetectStatus = /not allowed|permission|denied|forbidden/.test(lower)
        ? 'FOUND_BUT_EXECUTION_DENIED'
        : /failed to start|os error|cannot find|no such file/.test(lower)
          ? 'FOUND_BUT_FAILED_TO_START'
          : 'NOT_INSTALLED';
      return { found: false, path: '', source: 'path', status, message: msg };
    }
  }

  async detect(opts: { persist?: boolean } = {}): Promise<GhostscriptInfo | null> {
    const r = await this.detectDetailed(opts);
    if (!r.found || !r.path) return null;
    return { path: r.path, source: r.source };
  }

  async convert(req: EpsConvertRequest): Promise<EpsConvertResult> {
    if (!this.deps.isTauri()) {
      return { ok: false, engineId: this.id, error: err('UNSUPPORTED_ENV', 'EPS import requires the desktop app (Tauri) with Ghostscript installed.') };
    }
    if (req.signal?.aborted) {
      return { ok: false, engineId: this.id, svgPath: req.outputSvgPath, error: err('CONVERSION_CANCELED', 'تم إلغاء تحويل EPS.') };
    }

    const timeoutMs = typeof req.timeoutMs === 'number' && req.timeoutMs > 0 ? req.timeoutMs : DEFAULT_TIMEOUT_MS;
    const requestId = `eps-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    let abortHandler: (() => void) | null = null;

    try {
      if (req.signal) {
        abortHandler = () => { void this.deps.invoke('ghostscript_cancel', { requestId }).catch(() => {}); };
        if (req.signal.aborted) {
          abortHandler();
        } else {
          req.signal.addEventListener('abort', abortHandler, { once: true });
        }
      }

      const r = await this.deps.invoke<RustConvert>('ghostscript_convert_eps', {
        inputPath: req.inputPath,
        outputSvgPath: req.outputSvgPath,
        timeoutMs,
        requestId,
      });

      const diagnostics = {
        exitCode: r?.exit_code ?? null,
        stdout: r?.stdout || '',
        stderr: r?.stderr || '',
        timedOut: !!r?.timed_out,
        canceled: !!r?.canceled,
      };
      const enginePath = r?.engine_path || undefined;
      const svgPath = r?.svg_path || req.outputSvgPath;
      const status = (r?.status || '').trim() || (r?.ok ? 'OK' : 'UNKNOWN');

      if (r?.ok) {
        const svgText = r?.svg_text || '';
        if (!svgText.trim()) {
          return { ok: false, engineId: this.id, enginePath, svgPath, diagnostics, error: err('OUTPUT_EMPTY', 'Ghostscript produced an empty SVG file.') };
        }
        return { ok: true, engineId: this.id, enginePath: enginePath || 'ghostscript', svgPath, svgText, diagnostics };
      }

      const code = statusToConvertCode(status);
      const message = (r?.message || '').trim() || defaultMessageForCode(code);
      return { ok: false, engineId: this.id, enginePath, svgPath, diagnostics, error: err(code, message) };
    } catch (e: any) {
      const msg = e instanceof Error ? e.message : String(e ?? 'Ghostscript conversion failed');
      const lower = msg.toLowerCase();
      const code: EpsConvertErrorCode = /not allowed|permission|denied|forbidden/.test(lower)
        ? 'ENGINE_PERMISSION_DENIED'
        : 'UNKNOWN';
      return { ok: false, engineId: this.id, svgPath: req.outputSvgPath, error: err(code, msg, e) };
    } finally {
      if (abortHandler && req.signal) req.signal.removeEventListener('abort', abortHandler);
    }
  }
}

function defaultMessageForCode(code: EpsConvertErrorCode): string {
  switch (code) {
    case 'UNSUPPORTED_ENV': return 'EPS import requires the desktop app (Tauri) with Ghostscript installed.';
    case 'ENGINE_NOT_FOUND': return `Ghostscript was not found. Install it from ${ghostscriptInstallHint()}`;
    case 'ENGINE_PERMISSION_DENIED': return 'Ghostscript was found but execution was blocked by the system or app permissions.';
    case 'CONVERSION_TIMEOUT': return `Ghostscript timed out after ${Math.round(DEFAULT_TIMEOUT_MS / 1000)}s.`;
    case 'CONVERSION_CANCELED': return 'Ghostscript conversion was canceled.';
    case 'OUTPUT_MISSING': return 'Ghostscript finished but no SVG output file was created.';
    case 'OUTPUT_NOT_READABLE': return 'Ghostscript produced an SVG file but it could not be read.';
    case 'OUTPUT_EMPTY': return 'Ghostscript produced an empty SVG file.';
    case 'OUTPUT_INVALID_SVG': return 'Ghostscript output is not a valid SVG document.';
    case 'CONVERSION_FAILED': return 'Ghostscript conversion failed.';
    default: return 'Ghostscript conversion failed.';
  }
}

const defaultEpsConverter = new GhostscriptEpsConverter();
export function getEpsConverter(): EpsConverter { return defaultEpsConverter; }

export function ghostscriptInstallHint(): string {
  return 'https://ghostscript.com/releases/gsdnld.html';
}

/** Detect Ghostscript executable. Returns null when unavailable (including browser mode). */
export async function detectGhostscript(opts: { persist?: boolean } = {}): Promise<GhostscriptInfo | null> {
  return await defaultEpsConverter.detect(opts);
}

/** Rich detection result for UI diagnostics. */
export async function detectGhostscriptDetailed(opts: { persist?: boolean } = {}): Promise<GhostscriptDetectionResult> {
  const c = defaultEpsConverter as GhostscriptEpsConverter;
  return await c.detectDetailed(opts);
}

/** Convert an EPS file to SVG using Ghostscript. (compat wrapper) */
export async function convertEpsToSvg(epsPath: string, svgPath: string, gsPath?: string): Promise<LegacyEpsConvertResult> {
  const r = await defaultEpsConverter.convert({ inputPath: epsPath, outputSvgPath: svgPath, gsPath });
  if (r.ok) return { ok: true, svgPath: r.svgPath, gsPath: r.enginePath };
  return { ok: false, error: r.error.message, gsPath: r.enginePath };
}
