import { isTauri } from './fileio';
import { getSettings, saveSettings } from './settings';

export interface GhostscriptInfo {
  path: string;
  source: 'settings' | 'path' | 'common';
}

export interface EpsConvertResult {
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

function isWin(): boolean {
  return /windows/i.test((navigator as any).userAgent || '') || (navigator as any).platform?.toLowerCase?.().includes('win');
}

async function exists(path: string): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    const fs: any = await import('@tauri-apps/plugin-fs');
    return await fs.exists(path);
  } catch { return false; }
}

async function runCommand(program: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const mod = '@tauri-apps/plugin-shell';
    const shell: any = await import(/* @vite-ignore */ mod);
    const cmd = shell.Command.create(program, args);
    const out = await cmd.execute();
    return { code: out.code ?? -1, stdout: out.stdout || '', stderr: out.stderr || '' };
  } catch (e: any) {
    throw new Error(e?.message || String(e));
  }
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
      const fs: any = await import('@tauri-apps/plugin-fs');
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

/** Detect Ghostscript executable. Returns null when unavailable (including browser mode). */
export async function detectGhostscript(opts: { persist?: boolean } = {}): Promise<GhostscriptInfo | null> {
  if (!isTauri()) return null;
  const s = getSettings();
  const configured = (s.gsPath || '').trim();
  if (configured) {
    if (await exists(configured) || await canRun(configured)) {
      if (opts.persist) await saveSettings({ gsPath: configured }).catch(() => {});
      return { path: configured, source: 'settings' };
    }
  }
  const names = isWin() ? ['gswin64c', 'gswin32c', 'gs'] : ['gs'];
  for (const name of names) {
    if (await canRun(name)) {
      if (opts.persist) await saveSettings({ gsPath: name }).catch(() => {});
      return { path: name, source: 'path' };
    }
  }
  const common = await findInCommonLocations();
  if (common) {
    if (opts.persist) await saveSettings({ gsPath: common }).catch(() => {});
    return { path: common, source: 'common' };
  }
  return null;
}

export function ghostscriptInstallHint(): string {
  return 'https://www.ghostscript.com/releases/gsdnld.html';
}

/** Convert an EPS file to SVG using Ghostscript. */
export async function convertEpsToSvg(epsPath: string, svgPath: string, gsPath?: string): Promise<EpsConvertResult> {
  if (!isTauri()) return { ok: false, error: 'EPS import requires the desktop app (Tauri) with Ghostscript installed.' };
  const gs = gsPath || (await detectGhostscript())?.path;
  if (!gs) {
    return { ok: false, error: `Ghostscript not found. Install it from ${ghostscriptInstallHint()}` };
  }
  const args = ['-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=svg', `-sOutputFile=${svgPath}`, epsPath];
  try {
    const out = await runCommand(gs, args);
    const okCode = out.code === 0;
    const fs: any = await import('@tauri-apps/plugin-fs');
    const existsOut = await fs.exists(svgPath);
    let size = 0;
    if (existsOut) {
      try {
        const data = await fs.readFile(svgPath);
        size = (data as Uint8Array)?.byteLength ?? (data as any)?.length ?? 0;
      } catch { /* ignore */ }
    }
    if (!okCode || !existsOut || size < 20) {
      const msg = (out.stderr || out.stdout || '').trim().slice(0, 400);
      return { ok: false, error: msg || 'Ghostscript produced no SVG output.', gsPath: gs };
    }
    return { ok: true, svgPath, gsPath: gs };
  } catch (e: any) {
    return { ok: false, error: e?.message || String(e), gsPath: gs };
  }
}
