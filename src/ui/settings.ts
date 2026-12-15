import { app } from '../app';
import { h } from '../util';
import { t, lang, setLang } from '../i18n';
import {
  loadSettings, saveSettings, applyTheme, SETTINGS_FILE,
  type Settings, type ThemeSetting, type LangSetting, type AbrImportMode, type CshImportMode,
} from '../settings';
import {
  getBrushDir, getFontDir, listBrushFiles, listFontFiles, openFolder, FALLBACK_APPDATA,
} from '../storage';
import { isTauri } from '../fileio';
import { brushes } from '../brushes';
import { userFonts } from '../fonts';
import { reloadBrushLibrary, reloadFontLibrary } from '../actions';
import { icon } from './icons';

const TABS: { id: string; label: string; icon: string }[] = [
  { id: 'general', label: 'General', icon: 'select' },
  { id: 'brushes', label: 'Brushes', icon: 'brush' },
  { id: 'fonts', label: 'Fonts', icon: 'text' },
  { id: 'import', label: 'Import', icon: 'folder' },
  { id: 'about', label: 'About', icon: 'star' },
];

function heading(title: string, sub?: string) {
  return h('div', { class: 'st-head' },
    h('h2', {}, t(title)),
    sub ? h('p', { class: 'st-sub' }, t(sub)) : null,
  );
}

function field(label: string, control: HTMLElement, hint?: string) {
  return h('div', { class: 'st-field' },
    h('label', { class: 'st-label' }, t(label)),
    h('div', { class: 'st-control' }, control, hint ? h('div', { class: 'st-hint' }, t(hint)) : null),
  );
}

function nativeSelect(value: string, options: [string, string][], onChange: (v: string) => void) {
  const s = h('select', { class: 'st-select' });
  for (const [v, label] of options) s.append(h('option', { value: v }, label));
  s.value = value;
  s.addEventListener('change', () => onChange(s.value));
  return s;
}

function folderPane(kind: 'brushes' | 'fonts'): HTMLElement {
  const isBrush = kind === 'brushes';
  const pathEl = h('code', { class: 'settings-path st-path', 'data-kind': kind });
  const filesCount = h('b', { class: 'settings-files-count', 'data-kind': kind }, '…');
  const libCount = h('b', { class: 'settings-lib-count', 'data-kind': kind }, '…');
  const list = h('ul', { class: 'settings-file-list st-list', 'data-kind': kind });
  let dir = '';
  const refresh = async () => {
    try {
      if (!dir) dir = isBrush ? await getBrushDir() : await getFontDir();
      pathEl.textContent = dir;
      pathEl.title = dir;
      const files = isBrush ? await listBrushFiles() : await listFontFiles();
      filesCount.textContent = String(files.length);
      libCount.textContent = String(isBrush ? brushes.tips.filter(x => x.user).length : userFonts.size);
      list.replaceChildren();
      if (!files.length) {
        list.append(h('li', { class: 'st-empty' }, t(isBrush ? 'No brushes found in the brush folder.' : 'No fonts found in the fonts folder.')));
      } else {
        for (const f of files.slice(0, 80)) {
          list.append(h('li', {}, h('span', { class: 'st-file-name' }, f.name), f.size !== undefined ? h('span', { class: 'st-file-size' }, `${f.size} B`) : null));
        }
        if (files.length > 80) list.append(h('li', { class: 'st-empty' }, `+${files.length - 80}`));
      }
    } catch (e: any) {
      console.warn(`settings: failed to inspect ${kind} folder`, e);
      list.replaceChildren(h('li', { class: 'st-empty' }, String(e?.message || e)));
    }
  };

  const openBtn = h('button', { type: 'button', class: 'btn settings-open-folder', 'data-kind': kind },
    h('span', { html: icon('folder', 15) }), h('span', {}, t('Open folder')));
  openBtn.addEventListener('click', async () => {
    if (!dir) dir = isBrush ? await getBrushDir() : await getFontDir();
    const ok = await openFolder(dir);
    if (!ok) app.toast(`${t('Open folder is only available in the desktop app. Folder:')} ${dir}`, 5000);
  });

  const reloadBtn = h('button', { type: 'button', class: 'btn settings-reload', 'data-kind': kind },
    h('span', { html: icon('undo', 15) }), h('span', {}, t('Reload library')));
  reloadBtn.addEventListener('click', async () => {
    reloadBtn.disabled = true;
    try {
      if (isBrush) await reloadBrushLibrary();
      else await reloadFontLibrary();
      await refresh();
    } finally { reloadBtn.disabled = false; }
  });

  const pane = h('div', { class: 'settings-pane', 'data-pane': isBrush ? 'brushes' : 'fonts' },
    heading(isBrush ? 'Brush folder' : 'Font folder', isBrush ? 'Brush folder hint' : 'Font folder hint'),
    field('Folder path', h('div', { class: 'st-path-row' }, pathEl)),
    h('div', { class: 'st-actions' }, openBtn, reloadBtn),
    h('div', { class: 'st-stats' },
      h('div', { class: 'st-stat' }, h('span', {}, t('Files in folder')), filesCount),
      h('div', { class: 'st-stat' }, h('span', {}, t(isBrush ? 'Brushes in library' : 'Fonts in library')), libCount),
    ),
    h('div', { class: 'st-list-wrap' }, list),
  );
  void refresh();
  return pane;
}

function buildAbout(): HTMLElement {
  const settingsPath = h('code', { class: 'st-path' }, `${FALLBACK_APPDATA}/${SETTINGS_FILE}`);
  const brushPath = h('code', { class: 'st-path' }, '…');
  const fontPath = h('code', { class: 'st-path' }, '…');
  void (async () => {
    try { brushPath.textContent = await getBrushDir(); } catch { /* ignore */ }
    try { fontPath.textContent = await getFontDir(); } catch { /* ignore */ }
  })();
  return h('div', { class: 'settings-pane', 'data-pane': 'about' },
    heading('About'),
    h('div', { class: 'st-about-hero' },
      h('div', { class: 'st-logo' }, h('span', { html: icon('pen', 26) })),
      h('div', {},
        h('div', { class: 'st-about-title' }, 'Naqsh'),
        h('div', { class: 'st-about-desc' }, t('Naqsh — professional vector & raster editor')),
        h('div', { class: 'st-badge' }, `${t('Version')} 0.1.0`),
      ),
    ),
    h('p', { class: 'st-about-text' }, t('About text')),
    h('div', { class: 'st-section-title' }, t('Storage locations')),
    h('div', { class: 'st-kv' }, h('span', {}, t('Settings file')), settingsPath),
    h('div', { class: 'st-kv' }, h('span', {}, t('Brush folder')), brushPath),
    h('div', { class: 'st-kv' }, h('span', {}, t('Font folder')), fontPath),
    h('div', { class: 'st-hint st-about-hint' }, t('About hint')),
    !isTauri() ? h('div', { class: 'st-note' }, t('Browser fallback mode: settings and managed folders are stored locally in this browser.')) : null,
  );
}

/**
 * Open the settings window (sidebar + content pane + footer buttons).
 * Closing via Cancel reverts any theme preview and discards changes.
 */
export async function openSettings(initialTab = 'general'): Promise<void> {
  document.querySelector('.settings-back')?.remove();
  const loaded = await loadSettings();
  // Resolve managed folders up front so the draft always carries concrete paths.
  const [brushDir, fontDir] = await Promise.all([
    getBrushDir().catch(() => loaded.brushDir),
    getFontDir().catch(() => loaded.fontDir),
  ]);
  const draft: Settings = { ...loaded, brushDir: brushDir || loaded.brushDir, fontDir: fontDir || loaded.fontDir };
  const themeAtOpen = loaded.theme;
  let active = initialTab;
  const panes = new Map<string, HTMLElement>();

  const nav = h('aside', { class: 'settings-nav' });
  const content = h('div', { class: 'settings-content' });
  const navBtns = new Map<string, HTMLButtonElement>();

  const showTab = (id: string) => {
    active = id;
    navBtns.forEach((b, k) => {
      b.classList.toggle('on', k === id);
      b.setAttribute('aria-selected', k === id ? 'true' : 'false');
    });
    for (const [pid, pane] of panes) pane.classList.toggle('on', pid === id);
  };

  for (const tab of TABS) {
    const b = h('button', { type: 'button', class: 'settings-tab', 'data-tab': tab.id, role: 'tab' },
      h('span', { class: 'st-tab-ic', html: icon(tab.icon, 17) }),
      h('span', {}, t(tab.label)),
    );
    b.addEventListener('click', () => showTab(tab.id));
    navBtns.set(tab.id, b);
    nav.append(b);
  }

  /* ---------------- general ---------------- */
  const themeSel = nativeSelect(draft.theme, [
    ['system', t('System')], ['light', t('Light')], ['dark', t('Dark')],
  ], v => { draft.theme = v as ThemeSetting; applyTheme(draft.theme); });
  themeSel.setAttribute('data-setting', 'theme');
  const langSel = nativeSelect(draft.language, [
    ['ar', 'العربية'], ['en', 'English'],
  ], v => { draft.language = v as LangSetting; });
  langSel.setAttribute('data-setting', 'language');
  const generalPane = h('div', { class: 'settings-pane', 'data-pane': 'general' },
    heading('General'),
    field('Theme', themeSel, 'Theme hint'),
    field('Language', langSel, 'Language hint'),
    field('Settings file', h('code', { class: 'st-path' }, `${FALLBACK_APPDATA}/${SETTINGS_FILE}`)),
    !isTauri() ? h('div', { class: 'st-note' }, t('Browser fallback mode: settings and managed folders are stored locally in this browser.')) : null,
  );
  panes.set('general', generalPane);

  /* ---------------- brushes / fonts ---------------- */
  const brushesPane = folderPane('brushes');
  const fontsPane = folderPane('fonts');
  panes.set('brushes', brushesPane);
  panes.set('fonts', fontsPane);

  /* ---------------- import ---------------- */
  const abrSel = nativeSelect(draft.abrImportMode, [
    ['ellipse', t('Ellipse (angle + roundness)')],
    ['circle', t('Circle only')],
    ['skip', t('Skip computed brushes')],
  ], v => { draft.abrImportMode = v as AbrImportMode; });
  abrSel.setAttribute('data-setting', 'abrImportMode');
  const cshSel = nativeSelect(draft.cshImportMode, [
    ['grid', t('Grid (centered, fit to artboard)')],
    ['original', t('Original position (1:1 from CSH bounds)')],
  ], v => { draft.cshImportMode = v as CshImportMode; });
  cshSel.setAttribute('data-setting', 'cshImportMode');
  const importPane = h('div', { class: 'settings-pane', 'data-pane': 'import' },
    heading('Import'),
    field('ABR computed brushes', abrSel, 'ABR computed hint'),
    field('CSH placement', cshSel, 'CSH placement hint'),
    h('div', { class: 'st-note' }, t('Import hints')),
  );
  panes.set('import', importPane);

  /* ---------------- about ---------------- */
  panes.set('about', buildAbout());

  for (const p of panes.values()) content.append(p);

  const close = (revertTheme: boolean) => {
    if (revertTheme) applyTheme(themeAtOpen);
    back.remove();
    document.removeEventListener('keydown', onKey, true);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === 'Tab') {
      // keep focus inside the dialog
      const focusables = [...box.querySelectorAll<HTMLElement>('button, select, input, [tabindex]:not([tabindex="-1"])')]
        .filter(el => !el.hasAttribute('disabled') && el.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0], last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
    e.stopPropagation();
  };

  const cancelBtn = h('button', { type: 'button', class: 'btn settings-cancel' }, t('Cancel'));
  cancelBtn.addEventListener('click', () => close(true));
  const saveBtn = h('button', { type: 'button', class: 'btn primary settings-save' }, t('Save'));
  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    try {
      const themeChanged = draft.theme !== themeAtOpen;
      await saveSettings(draft);
      const langChanged = draft.language !== lang;
      close(false);
      if (langChanged) { setLang(draft.language); return; }
      if (themeChanged) app.vp?.invalidate();
      app.toast(t('Settings saved ✓'));
    } catch (e: any) {
      console.error('settings: save failed', e);
      app.toast('تعذر حفظ الإعدادات: ' + (e?.message || e), 5000);
      saveBtn.disabled = false;
    }
  });

  const head = h('div', { class: 'settings-head' },
    h('div', { class: 'settings-title' }, h('span', { html: icon('select', 18) }), h('b', {}, t('Settings'))),
    h('button', { type: 'button', class: 'settings-x', title: t('Close'), html: '×' }),
  );
  (head.querySelector('.settings-x') as HTMLButtonElement).addEventListener('click', () => close(true));

  const body = h('div', { class: 'settings-body' }, nav, content);
  const foot = h('div', { class: 'settings-foot' },
    h('div', { class: 'settings-foot-note' }, t('Settings')),
    h('div', { class: 'settings-foot-btns' }, cancelBtn, saveBtn),
  );
  const box = h('div', { class: 'settings-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Settings'), dir: lang === 'ar' ? 'rtl' : 'ltr' },
    head, body, foot,
  );
  const back = h('div', { class: 'settings-back' }, box);
  back.addEventListener('pointerdown', e => { if (e.target === back) close(true); });
  document.addEventListener('keydown', onKey, true);
  document.body.append(back);
  showTab(active);
  (navBtns.get(active) || navBtns.get('general'))?.focus();
}
