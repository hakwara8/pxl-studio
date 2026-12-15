export const isTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export interface Filter { name: string; extensions: string[] }
export const F = {
  pxl: { name: 'PXL Project', extensions: ['pxl'] },
  png: { name: 'PNG', extensions: ['png'] },
  jpg: { name: 'JPEG', extensions: ['jpg', 'jpeg'] },
  webp: { name: 'WebP', extensions: ['webp'] },
  svg: { name: 'SVG', extensions: ['svg'] },
  pdf: { name: 'PDF', extensions: ['pdf'] },
  ico: { name: 'Icon', extensions: ['ico'] },
  psd: { name: 'Photoshop', extensions: ['psd'] },
};

function download(name: string, blob: Blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

/** Save a blob. handle = previous destination (path in Tauri / FileSystemFileHandle in browsers) for "Save" without prompt. */
export async function saveFile(name: string, data: Blob | Uint8Array, filter: Filter, handle?: any): Promise<{ ok: boolean; handle?: any; name?: string }> {
  const blob = data instanceof Blob ? data : new Blob([data as BlobPart]);
  if (isTauri()) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const { writeFile } = await import('@tauri-apps/plugin-fs');
    const path = typeof handle === 'string' ? handle : await save({ defaultPath: name, filters: [filter] });
    if (!path) return { ok: false };
    await writeFile(path, new Uint8Array(await blob.arrayBuffer()));
    return { ok: true, handle: path, name: path.split(/[\\/]/).pop() };
  }
  const w = window as any;
  if (w.showSaveFilePicker) {
    try {
      const h = handle && handle.createWritable ? handle : await w.showSaveFilePicker({
        suggestedName: name,
        types: [{ description: filter.name, accept: { [blob.type || 'application/octet-stream']: filter.extensions.map(e => '.' + e) } }],
      });
      const ws = await h.createWritable();
      await ws.write(blob);
      await ws.close();
      return { ok: true, handle: h, name: h.name };
    } catch (e: any) {
      if (e && e.name === 'AbortError') return { ok: false };
      /* fall through to download */
    }
  }
  download(name, blob);
  return { ok: true, name };
}

/** Pick files (uses a native <input>, works in browsers and in Tauri webviews) */
export function pickFiles(accept: string, multiple = false): Promise<File[]> {
  return new Promise(res => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept; i.multiple = multiple;
    i.style.display = 'none';
    i.onchange = () => { res([...(i.files || [])]); i.remove(); };
    i.oncancel = () => { res([]); i.remove(); };
    document.body.appendChild(i);
    i.click();
  });
}
export const extOf = (n: string) => (n.split('.').pop() || '').toLowerCase();
export const baseName = (n: string) => n.replace(/\.[^.]+$/, '');
