import { isTauri } from './fileio';

export type ThemeSetting = 'system' | 'light' | 'dark';
export type LangSetting = 'ar' | 'en';
export type AbrImportMode = 'ellipse' | 'circle' | 'skip';
export type CshImportMode = 'grid' | 'original';

export interface Settings {
  theme: ThemeSetting;
  language: LangSetting;
  /** resolved path of the brush folder (AppData/brushes by default) */
  brushDir: string;
  /** resolved path of the font folder (AppData/fonts by default) */
  fontDir: string;
  abrImportMode: AbrImportMode;
  cshImportMode: CshImportMode;
}

export const SETTINGS_FILE = 'settings.json';
const LS_KEY = 'pxl.settings.v2';

const defaultLang = (): LangSetting => {
  try { const v = localStorage.getItem('pxl.lang'); if (v === 'ar' || v === 'en') return v; } catch { /* ignore */ }
  return 'ar';
};

const defaultTheme = (): ThemeSetting => {
  try {
    const v = localStorage.getItem('pxl.theme');
    if (v === 'dark' || v === 'light') return v;
  } catch { /* ignore */ }
  return 'system';
};

export const defaultSettings = (): Settings => ({
  theme: defaultTheme(),
  language: defaultLang(),
  brushDir: '',
  fontDir: '',
  abrImportMode: 'ellipse',
  cshImportMode: 'grid',
});

function sanitize(raw: Partial<Settings> | null | undefined, base: Settings): Settings {
  const s = { ...base };
  if (!raw || typeof raw !== 'object') return s;
  if (raw.theme === 'system' || raw.theme === 'light' || raw.theme === 'dark') s.theme = raw.theme;
  if (raw.language === 'ar' || raw.language === 'en') s.language = raw.language;
  if (typeof raw.brushDir === 'string') s.brushDir = raw.brushDir;
  if (typeof raw.fontDir === 'string') s.fontDir = raw.fontDir;
  if (raw.abrImportMode === 'ellipse' || raw.abrImportMode === 'circle' || raw.abrImportMode === 'skip') s.abrImportMode = raw.abrImportMode;
  if (raw.cshImportMode === 'grid' || raw.cshImportMode === 'original') s.cshImportMode = raw.cshImportMode;
  return s;
}

function readMirror(): Partial<Settings> | null {
  try {
    const raw = localStorage.getItem(LS_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}
function writeMirror(s: Settings) {
  try { localStorage.setItem(LS_KEY, JSON.stringify(s)); } catch { /* ignore */ }
}

let current: Settings = sanitize(readMirror(), defaultSettings());
let loaded = false;
let loadPromise: Promise<Settings> | null = null;
let store: any = null;

/** Current in-memory settings (safe to call synchronously after module load). */
export function getSettings(): Settings { return { ...current }; }

/** Apply a theme to the document (system removes the override and follows the OS). */
export function applyTheme(theme: ThemeSetting) {
  const root = document.documentElement;
  if (theme === 'dark' || theme === 'light') root.setAttribute('data-theme', theme);
  else root.removeAttribute('data-theme');
  try { localStorage.setItem('pxl.theme', theme === 'system' ? '' : theme); } catch { /* ignore */ }
  // update UI/canvas colors immediately
  try { window.dispatchEvent(new Event('naqsh:theme')); } catch { /* ignore */ }
}

async function tauriStore() {
  if (!isTauri()) return null;
  if (store) return store;
  try {
    const mod: any = await import('@tauri-apps/plugin-store');
    const loadFn = mod.load || mod.Store?.load;
    if (!loadFn) return null;
    store = await loadFn(SETTINGS_FILE, { autoSave: true });
    return store;
  } catch (e) {
    console.warn('settings: tauri store unavailable, using localStorage', e);
    return null;
  }
}

/**
 * Load settings from AppData/settings.json (tauri-plugin-store).
 * In the browser (or if the store plugin is unavailable) a localStorage mirror is used.
 */
export async function loadSettings(): Promise<Settings> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    const base = defaultSettings();
    const mirror = readMirror();
    let result = sanitize(mirror, base);
    const st = await tauriStore();
    if (st) {
      try {
        const raw: Partial<Settings> = {};
        for (const key of ['theme', 'language', 'brushDir', 'fontDir', 'abrImportMode', 'cshImportMode'] as const) {
          const v = await st.get(key);
          if (v !== undefined && v !== null) (raw as any)[key] = v;
        }
        result = sanitize(raw, result);
        // keep the file complete and well-formed
        for (const key of Object.keys(result) as (keyof Settings)[]) await st.set(key, result[key]);
        await st.save();
      } catch (e) {
        console.warn('settings: failed to read store', e);
      }
    }
    current = result;
    writeMirror(result);
    try { localStorage.setItem('pxl.lang', result.language); } catch { /* ignore */ }
    loaded = true;
    return { ...result };
  })();
  return loadPromise;
}

/**
 * Persist a partial settings update (autoSave store + explicit save).
 * Theme changes are applied immediately.
 */
export async function saveSettings(partial: Partial<Settings>): Promise<Settings> {
  if (!loaded) await loadSettings().catch(() => { /* ignore */ });
  current = sanitize({ ...current, ...partial }, defaultSettings());
  writeMirror(current);
  try {
    localStorage.setItem('pxl.lang', current.language);
  } catch { /* ignore */ }
  const st = await tauriStore();
  if (st) {
    try {
      for (const key of Object.keys(current) as (keyof Settings)[]) await st.set(key, current[key]);
      await st.save();
    } catch (e) {
      console.warn('settings: failed to write store', e);
    }
  }
  applyTheme(current.theme);
  return { ...current };
}

/** Apply the loaded theme at startup. */
export function applyStoredTheme() { applyTheme(current.theme); }

/** Reset cached settings (used by tests / diagnostics). */
export function resetSettingsCache() { loaded = false; loadPromise = null; current = sanitize(readMirror(), defaultSettings()); }
