import { app } from '../app';
import { h } from '../util';
import { t, lang, setLang } from '../i18n';
import {
  loadSettings, saveSettings, applyTheme, SETTINGS_FILE,
  type Settings, type ThemeSetting, type LangSetting, type AbrImportMode, type CshImportMode, type CshPlacement,
} from '../settings';
import {
  getBrushDir, getFontDir, getOrnamentDir,
  listBrushFiles, listFontFiles, listOrnamentFiles,
  copyToBrushDir, copyToFontDir, copyToOrnamentDir,
  openFolder, FALLBACK_APPDATA,
} from '../storage';
import { isTauri } from '../fileio';
import { brushes } from '../brushes';
import { userFonts } from '../fonts';
import { listOrnaments } from '../ornamentlib';
import {
  importBrushFiles, addFontFiles, importCshFiles,
  reloadBrushLibrary, reloadFontLibrary, reloadOrnamentLibrary,
} from '../actions';
import { icon } from './icons';

type FolderKind = 'brushes' | 'fonts' | 'ornaments';

const TABS: { id: string; label: string; icon: string }[] = [
  { id: 'general', label: 'General', icon: 'select' },
  { id: 'brushes', label: 'Brushes', icon: 'brush' },
  { id: 'fonts', label: 'Fonts', icon: 'text' },
  { id: 'ornaments', label: 'Ornaments', icon: 'star' },
  { id: 'import', label: 'Import', icon: 'folder' },
  { id: 'about', label: 'About', icon: 'star' },
];

const IMPORT_ACCEPT: Record<FolderKind, string> = {
  brushes: '.abr,.gbr,.png,.jpg,.webp,.svg',
  fonts: '.ttf,.otf,.woff,.woff2',
  ornaments: '.csh',
};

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

function folderPane(kind: FolderKind): HTMLElement {
  const isBrush = kind === 'brushes';
  const isFont = kind === 'fonts';
  const getDir = () => (isBrush ? getBrushDir() : isFont ? getFontDir() : getOrnamentDir());
  const pathEl = h('code', { class: 'settings-path st-path', 'data-kind': kind });
  const filesCount = h('b', { class: 'settings-files-count', 'data-kind': kind }, '…');
  const libCount = h('b', { class: 'settings-lib-count', 'data-kind': kind }, '…');
  const list = h('ul', { class: 'settings-file-list st-list', 'data-kind': kind });
  let dir = '';
  const refresh = async () => {
    try {
      if (!dir) dir = await getDir();
      pathEl.textContent = dir;
      pathEl.title = dir;
      const files = isBrush ? await listBrushFiles() : isFont ? await listFontFiles() : await listOrnamentFiles();
      filesCount.textContent = String(files.length);
      const lib = isBrush
        ? brushes.tips.filter(x => x.user).length
        : isFont ? userFonts.size : (await listOrnaments()).length;
      libCount.textContent = String(lib);
      list.replaceChildren();
      if (!files.length) {
        list.append(h('li', { class: 'st-empty' }, t(isBrush
          ? 'No brushes found in the brush folder.'
          : isFont ? 'No fonts found in the fonts folder.' : 'No ornaments found in the ornaments folder.')));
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
    if (!dir) dir = await getDir();
    const ok = await openFolder(dir);
    if (!ok) app.toast(`${t('Open folder is only available in the desktop app. Folder:')} ${dir}`, 5000);
  });

  const input = h('input', {
    type: 'file', multiple: true, accept: IMPORT_ACCEPT[kind],
    class: 'settings-import-input', 'data-kind': kind, hidden: true,
  }) as HTMLInputElement;
  const importBtn = h('button', { type: 'button', class: 'btn primary settings-import', 'data-kind': kind },
    h('span', { html: icon('plus', 15) }),
    h('span', {}, t(isBrush ? 'Import brushes' : isFont ? 'Import fonts' : 'Import ornaments')));
  const statusEl = h('span', { class: 'st-import-status settings-import-status', 'data-kind': kind, 'data-state': 'idle' });
  const setStatus = (state: 'idle' | 'importing' | 'done' | 'error', text: string) => {
    statusEl.dataset.state = state;
    statusEl.textContent = text;
  };

  const onImport = async () => {
    const fs = [...(input.files || [])];
    input.value = '';
    if (!fs.length) return;
    importBtn.disabled = true;
    setStatus('importing', t('Importing…'));
    try {
      // copy every selected file into its managed folder first, then load it with the existing import logic
      const copy = isBrush ? copyToBrushDir : isFont ? copyToFontDir : copyToOrnamentDir;
      const sources: (string | undefined)[] = [];
      for (const f of fs) {
        try { sources.push((await copy(f)).path); }
        catch (e) { console.warn(`settings: could not copy "${f.name}" to ${kind} folder`, e); sources.push(undefined); }
      }
      let count = 0;
      let errText = '';
      if (isBrush) {
        count = await importBrushFiles(fs, { sources, copy: false, silent: true });
      } else if (isFont) {
        count = await addFontFiles(fs, { sources, copy: false, silent: true });
      } else {
        const r = await importCshFiles(fs, { sources, copy: false, silent: true, mode: 'library' });
        count = r.library;
        if (r.errors.length) errText = r.errors[0];
      }
      await refresh();
      if (!count) {
        setStatus('error', t('Import failed'));
        app.toast(`${t('Import failed')}${errText ? ': ' + errText : ''}`, 5000);
      } else {
        setStatus('done', `${t('Imported ✓')} (${count})`);
        const msg = isBrush ? t('Imported brushes:') : isFont ? t('Imported fonts:') : t('Imported ornaments:');
        app.toast(`${msg} ${count}${errText ? ' — ' + errText : ''}`, 4000);
      }
    } catch (e: any) {
      console.warn(`settings: ${kind} import failed`, e);
      setStatus('error', t('Import failed'));
      app.toast(`${t('Import failed')}: ${e?.message || e}`, 5000);
    } finally {
      importBtn.disabled = false;
    }
  };
  importBtn.addEventListener('click', () => input.click());
  input.addEventListener('change', onImport);

  const reloadBtn = h('button', { type: 'button', class: 'btn settings-reload', 'data-kind': kind },
    h('span', { html: icon('undo', 15) }), h('span', {}, t('Reload library')));
  reloadBtn.addEventListener('click', async () => {
    reloadBtn.disabled = true;
    try {
      if (isBrush) await reloadBrushLibrary();
      else if (isFont) await reloadFontLibrary();
      else await reloadOrnamentLibrary();
      await refresh();
    } finally { reloadBtn.disabled = false; }
  });

  const paneTitle = isBrush ? 'Brush folder' : isFont ? 'Font folder' : 'Ornament folder';
  const paneHint = isBrush ? 'Brush folder hint' : isFont ? 'Font folder hint' : 'Ornament folder hint';
  const libLabel = isBrush ? 'Brushes in library' : isFont ? 'Fonts in library' : 'Ornaments in library';
  const pane = h('div', { class: 'settings-pane', 'data-pane': kind },
    heading(paneTitle, paneHint),
    field('Folder path', h('div', { class: 'st-path-row' }, pathEl)),
    h('div', { class: 'st-actions' }, importBtn, openBtn, reloadBtn, statusEl),
    h('div', { class: 'st-stats' },
      h('div', { class: 'st-stat' }, h('span', {}, t('Files in folder')), filesCount),
      h('div', { class: 'st-stat' }, h('span', {}, t(libLabel)), libCount),
    ),
    h('div', { class: 'st-list-wrap' }, list),
    input,
  );
  void refresh();
  return pane;
}

function buildAbout(): HTMLElement {
  const settingsPath = h('code', { class: 'st-path' }, `${FALLBACK_APPDATA}/${SETTINGS_FILE}`);
  const brushPath = h('code', { class: 'st-path' }, '…');
  const fontPath = h('code', { class: 'st-path' }, '…');
  const ornamentPath = h('code', { class: 'st-path' }, '…');
  void (async () => {
    try { brushPath.textContent = await getBrushDir(); } catch { /* ignore */ }
    try { fontPath.textContent = await getFontDir(); } catch { /* ignore */ }
    try { ornamentPath.textContent = await getOrnamentDir(); } catch { /* ignore */ }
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
    h('div', { class: 'st-kv' }, h('span', {}, t('Ornament folder')), ornamentPath),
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
  const [brushDir, fontDir, ornamentDir] = await Promise.all([
    getBrushDir().catch(() => loaded.brushDir),
    getFontDir().catch(() => loaded.fontDir),
    getOrnamentDir().catch(() => loaded.ornamentDir),
  ]);
  const draft: Settings = {
    ...loaded,
    brushDir: brushDir || loaded.brushDir,
    fontDir: fontDir || loaded.fontDir,
    ornamentDir: ornamentDir || loaded.ornamentDir,
  };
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

  /* ---------------- brushes / fonts / ornaments ---------------- */
  const brushesPane = folderPane('brushes');
  const fontsPane = folderPane('fonts');
  const ornamentsPane = folderPane('ornaments');
  panes.set('brushes', brushesPane);
  panes.set('fonts', fontsPane);
  panes.set('ornaments', ornamentsPane);

  /* ---------------- import ---------------- */
  const abrSel = nativeSelect(draft.abrImportMode, [
    ['ellipse', t('Ellipse (angle + roundness)')],
    ['circle', t('Circle only')],
    ['skip', t('Skip computed brushes')],
  ], v => { draft.abrImportMode = v as AbrImportMode; });
  abrSel.setAttribute('data-setting', 'abrImportMode');
  const cshSel = nativeSelect(draft.cshImportMode, [
    ['document', t('Document (layers only)')],
    ['library', t('Library only')],
    ['both', t('Document + library')],
  ], v => { draft.cshImportMode = v as CshImportMode; });
  cshSel.setAttribute('data-setting', 'cshImportMode');
  const cshPlacementSel = nativeSelect(draft.cshPlacement, [
    ['grid', t('Grid (centered, fit to artboard)')],
    ['original', t('Original position (1:1 from CSH bounds)')],
  ], v => { draft.cshPlacement = v as CshPlacement; });
  cshPlacementSel.setAttribute('data-setting', 'cshPlacement');
  const importPane = h('div', { class: 'settings-pane', 'data-pane': 'import' },
    heading('Import'),
    field('ABR computed brushes', abrSel, 'ABR computed hint'),
    field('CSH import destination', cshSel, 'CSH destination hint'),
    field('CSH placement', cshPlacementSel, 'CSH placement hint'),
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
