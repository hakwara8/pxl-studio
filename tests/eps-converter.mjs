import { chromium } from 'file:///C:/projects/PicLap/pxl-studio/node_modules/playwright-core/index.mjs';

const browser = await chromium.launch({ executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe', headless:true, args:['--no-sandbox'] });
const page = await browser.newPage({ viewport:{width:1440,height:920} });
const errs=[]; page.on('pageerror',e=>errs.push(String(e))); page.on('console',m=>{ if(m.type()==='error') errs.push(m.text()); });
const ok=(n,c,e)=>{ console.log((c?'PASS ':'FAIL ')+n+(e!==undefined?' — '+(typeof e==='string'?e:JSON.stringify(e)):'') ); if(!c) process.exitCode=1; };

await page.goto('http://127.0.0.1:5173/',{waitUntil:'networkidle'});
await page.waitForFunction(()=>document.querySelectorAll('.bd-grid .bt').length>=13,{timeout:15000});
await page.waitForTimeout(400);

const results = await page.evaluate(async () => {
  const epsMod = await import('/src/eps.ts');
  const A = await import('/src/actions.ts');
  const { app } = await import('/src/app.ts');
  const { GhostscriptEpsConverter, getEpsConverter, detectGhostscript, detectGhostscriptDetailed } = epsMod;
  const out = [];
  const rec = (name, pass, extra) => out.push({name, pass: !!pass, extra});

  // 1) Ghostscript detection (browser/non-Tauri)
  const detNull = await detectGhostscript();
  rec('detectGhostscript() returns null in browser/non-Tauri', detNull === null, detNull);

  // 2) default converter detect in browser
  const defDet = await getEpsConverter().detect();
  rec('default converter detect() returns null in browser/non-Tauri', defDet === null, defDet);

  // 3) detailed detection in browser
  const detDetailed = await detectGhostscriptDetailed();
  rec('detectGhostscriptDetailed() reports NOT_INSTALLED/unsupported in browser', detDetailed.found === false && typeof detDetailed.status === 'string', detDetailed);

  // 4) convert unsupported env
  const conv = new GhostscriptEpsConverter({ isTauri: () => false });
  const rEnv = await conv.convert({ inputPath:'in.eps', outputSvgPath:'out.svg' });
  rec('convert() returns UNSUPPORTED_ENV outside Tauri', !rEnv.ok && rEnv.error.code === 'UNSUPPORTED_ENV', rEnv);

  // helper: converter with mocked invoke
  const make = (invokeImpl, settings) => new GhostscriptEpsConverter({
    isTauri: () => true,
    getSettings: () => ({ gsPath: settings?.gsPath || '' }),
    saveSettings: async () => {},
    invoke: invokeImpl,
  });

  // 5) detection success (10.08.1)
  const convDetect = make(async (cmd) => {
    if (cmd === 'ghostscript_detect') return { found:true, path:'C:/Program Files/gs/gs10.08.1/bin/gswin64c.exe', source:'common', status:'FOUND', message:'Ghostscript detected', version:'GPL Ghostscript 10.08.1' };
    throw new Error('unexpected ' + cmd);
  });
  const det = await convDetect.detectDetailed({ persist:false });
  rec('detectDetailed() finds Ghostscript 10.08.1', det.found === true && det.path.includes('gs10.08.1') && det.status === 'FOUND', det);

  // 6) detect() compat returns path
  const detCompat = await convDetect.detect({ persist:false });
  rec('detect() compat returns path/source', detCompat?.path?.includes('gs10.08.1') && detCompat?.source === 'common', detCompat);

  // 7) newer version folder discovery result is surfaced
  const convNewer = make(async (cmd) => ({ found:true, path:'C:/Program Files/gs/gs10.10.0/bin/gswin64c.exe', source:'common', status:'FOUND', message:'ok', version:'GPL Ghostscript 10.10.0' }));
  const newer = await convNewer.detectDetailed();
  rec('detectDetailed() supports newer version folder (10.10.0)', newer.found && newer.path.includes('gs10.10.0'), newer);

  // 8) PATH fallback source surfaced
  const convPath = make(async () => ({ found:true, path:'C:/tools/gs/bin/gswin64c.exe', source:'path', status:'FOUND', message:'ok', version:'GPL Ghostscript 10.08.1' }));
  const pathRes = await convPath.detectDetailed();
  rec('detectDetailed() supports PATH fallback source', pathRes.found && pathRes.source === 'path', pathRes);

  // 9) missing Ghostscript
  const convMissing = make(async () => ({ found:false, path:null, source:null, status:'NOT_INSTALLED', message:'Ghostscript was not found', version:null }));
  const miss = await convMissing.detectDetailed();
  rec('detectDetailed() reports NOT_INSTALLED', !miss.found && miss.status === 'NOT_INSTALLED', miss);

  // 10) found but execution denied
  const convDenied = make(async () => ({ found:false, path:'C:/Program Files/gs/gs10.08.1/bin/gswin64c.exe', source:'common', status:'FOUND_BUT_EXECUTION_DENIED', message:'Access is denied', version:null }));
  const denied = await convDenied.detectDetailed();
  rec('detectDetailed() reports FOUND_BUT_EXECUTION_DENIED', !denied.found && denied.status === 'FOUND_BUT_EXECUTION_DENIED', denied);

  // 11) found but failed to start
  const convStart = make(async () => ({ found:false, path:'C:/Program Files/gs/gs10.08.1/bin/gswin64c.exe', source:'common', status:'FOUND_BUT_FAILED_TO_START', message:'failed to start', version:null }));
  const startFail = await convStart.detectDetailed();
  rec('detectDetailed() reports FOUND_BUT_FAILED_TO_START', !startFail.found && startFail.status === 'FOUND_BUT_FAILED_TO_START', startFail);

  // 12) version probe failed
  const convProbe = make(async () => ({ found:false, path:'C:/Program Files/gs/gs10.08.1/bin/gswin64c.exe', source:'common', status:'FOUND_BUT_VERSION_PROBE_FAILED', message:'probe failed', version:null }));
  const probe = await convProbe.detectDetailed();
  rec('detectDetailed() reports FOUND_BUT_VERSION_PROBE_FAILED', !probe.found && probe.status === 'FOUND_BUT_VERSION_PROBE_FAILED', probe);

  // 13) successful conversion
  const convOk = make(async (cmd, args) => {
    if (cmd === 'ghostscript_detect') return { found:true, path:'C:/Program Files/gs/gs10.08.1/bin/gswin64c.exe', source:'common', status:'FOUND', message:'ok', version:'10.08.1' };
    if (cmd === 'ghostscript_convert_eps') {
      return { ok:true, status:'OK', message:'ok', engine_path:'C:/Program Files/gs/gs10.08.1/bin/gswin64c.exe', svg_path:args.outputSvgPath, svg_text:'<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1"/></svg>', exit_code:0, stdout:'ok', stderr:'', timed_out:false, canceled:false };
    }
    throw new Error('unexpected ' + cmd);
  });
  const okRes = await convOk.convert({ inputPath:'C:/tmp/in.eps', outputSvgPath:'C:/tmp/out.svg' });
  rec('convert() success returns svgText', okRes.ok === true && okRes.svgText.includes('<svg') && okRes.enginePath.includes('gs10.08.1'), okRes);

  // 14) conversion args unchanged (validated by checking invoke payload)
  let seenArgs = null;
  const convArgs = make(async (cmd, args) => {
    if (cmd === 'ghostscript_convert_eps') { seenArgs = args; return { ok:true, status:'OK', message:'ok', engine_path:'gs', svg_path:args.outputSvgPath, svg_text:'<svg></svg>', exit_code:0, stdout:'', stderr:'', timed_out:false, canceled:false }; }
    return { found:true, path:'gs', source:'path', status:'FOUND', message:'ok' };
  });
  await convArgs.convert({ inputPath:'C:/tmp/in file.eps', outputSvgPath:'C:/tmp/out file.svg', timeoutMs: 12345 });
  rec('convert() passes fixed request payload (paths/timeout/requestId) to Rust command', seenArgs && seenArgs.inputPath === 'C:/tmp/in file.eps' && seenArgs.outputSvgPath === 'C:/tmp/out file.svg' && seenArgs.timeoutMs === 12345 && typeof seenArgs.requestId === 'string' && seenArgs.requestId.length > 5, seenArgs);

  // 15) conversion failure
  const convFail = make(async (cmd) => {
    if (cmd === 'ghostscript_convert_eps') return { ok:false, status:'CONVERSION_FAILED', message:'Ghostscript conversion failed (1): GPL Ghostscript ERROR', engine_path:'gs', svg_path:'out.svg', svg_text:null, exit_code:1, stdout:'', stderr:'GPL Ghostscript ERROR', timed_out:false, canceled:false };
    return { found:true, path:'gs', source:'path', status:'FOUND', message:'ok' };
  });
  const failRes = await convFail.convert({ inputPath:'in.eps', outputSvgPath:'out.svg' });
  rec('command failure classified as CONVERSION_FAILED', !failRes.ok && failRes.error.code === 'CONVERSION_FAILED' && /ERROR/.test(failRes.error.message), failRes);

  // 16) permission denied
  const convPerm = make(async (cmd) => {
    if (cmd === 'ghostscript_convert_eps') return { ok:false, status:'FOUND_BUT_EXECUTION_DENIED', message:'Ghostscript execution was denied: Access is denied', engine_path:'C:/Program Files/gs/gs10.08.1/bin/gswin64c.exe', svg_path:'out.svg', svg_text:null, exit_code:null, stdout:'', stderr:'', timed_out:false, canceled:false };
    return { found:true, path:'gs', source:'path', status:'FOUND', message:'ok' };
  });
  const permRes = await convPerm.convert({ inputPath:'in.eps', outputSvgPath:'out.svg' });
  rec('permission denied classified as ENGINE_PERMISSION_DENIED', !permRes.ok && permRes.error.code === 'ENGINE_PERMISSION_DENIED', permRes);

  // 17) timeout
  const convTimeout = make(async (cmd) => {
    if (cmd === 'ghostscript_convert_eps') return { ok:false, status:'TIMEOUT', message:'Ghostscript timed out after 45s', engine_path:'gs', svg_path:'out.svg', svg_text:null, exit_code:null, stdout:'', stderr:'', timed_out:true, canceled:false };
    return { found:true, path:'gs', source:'path', status:'FOUND', message:'ok' };
  });
  const toRes = await convTimeout.convert({ inputPath:'in.eps', outputSvgPath:'out.svg', timeoutMs: 10 });
  rec('timeout classified as CONVERSION_TIMEOUT', !toRes.ok && toRes.error.code === 'CONVERSION_TIMEOUT' && toRes.diagnostics?.timedOut === true, toRes);

  // 18) cancellation
  const convCancel = make(async (cmd) => {
    if (cmd === 'ghostscript_convert_eps') return { ok:false, status:'CANCELED', message:'Ghostscript conversion was canceled', engine_path:'gs', svg_path:'out.svg', svg_text:null, exit_code:null, stdout:'', stderr:'', timed_out:false, canceled:true };
    return { found:true, path:'gs', source:'path', status:'FOUND', message:'ok' };
  });
  const cancelRes = await convCancel.convert({ inputPath:'in.eps', outputSvgPath:'out.svg' });
  rec('cancellation classified as CONVERSION_CANCELED', !cancelRes.ok && cancelRes.error.code === 'CONVERSION_CANCELED' && cancelRes.diagnostics?.canceled === true, cancelRes);

  // 19) missing output
  const convOutMissing = make(async (cmd) => {
    if (cmd === 'ghostscript_convert_eps') return { ok:false, status:'OUTPUT_MISSING', message:'Ghostscript finished but no SVG output file was created', engine_path:'gs', svg_path:'out.svg', svg_text:null, exit_code:0, stdout:'', stderr:'', timed_out:false, canceled:false };
    return { found:true, path:'gs', source:'path', status:'FOUND', message:'ok' };
  });
  const missRes = await convOutMissing.convert({ inputPath:'in.eps', outputSvgPath:'out.svg' });
  rec('missing output classified as OUTPUT_MISSING', !missRes.ok && missRes.error.code === 'OUTPUT_MISSING', missRes);

  // 20) empty output
  const convEmpty = make(async (cmd) => {
    if (cmd === 'ghostscript_convert_eps') return { ok:false, status:'OUTPUT_EMPTY', message:'Ghostscript produced an empty SVG file', engine_path:'gs', svg_path:'out.svg', svg_text:'   ', exit_code:0, stdout:'', stderr:'', timed_out:false, canceled:false };
    return { found:true, path:'gs', source:'path', status:'FOUND', message:'ok' };
  });
  const emptyRes = await convEmpty.convert({ inputPath:'in.eps', outputSvgPath:'out.svg' });
  rec('empty output classified as OUTPUT_EMPTY', !emptyRes.ok && emptyRes.error.code === 'OUTPUT_EMPTY', emptyRes);

  // 21) invalid SVG
  const convBad = make(async (cmd) => {
    if (cmd === 'ghostscript_convert_eps') return { ok:false, status:'OUTPUT_INVALID_SVG', message:'Ghostscript output is not a valid SVG document', engine_path:'gs', svg_path:'out.svg', svg_text:'<html>not svg</html>', exit_code:0, stdout:'', stderr:'', timed_out:false, canceled:false };
    return { found:true, path:'gs', source:'path', status:'FOUND', message:'ok' };
  });
  const badRes = await convBad.convert({ inputPath:'in.eps', outputSvgPath:'out.svg' });
  rec('invalid SVG output classified as OUTPUT_INVALID_SVG', !badRes.ok && badRes.error.code === 'OUTPUT_INVALID_SVG', badRes);

  // 22) actions: browser EPS import gives clear error and no insertion
  const before = app.doc.root.length;
  const f = new File([new Uint8Array([37,33,80,83])], 'bad.eps', {type:'application/postscript'});
  const impRes = await A.importEpsFiles([f]);
  const after = app.doc.root.length;
  rec('importEpsFiles in browser returns clear error and no insertion', impRes.imported===0 && impRes.errors.length>0 && after===before, {impRes, before, after});

  // 23) direct SVG zero-node import behavior observed (EPS path has explicit guard)
  const before2 = app.doc.root.length;
  await A.openFile(new File(['<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><defs></defs></svg>'], 'empty.svg', {type:'image/svg+xml'}), 'import');
  const after2 = app.doc.root.length;
  rec('direct SVG zero-node import behavior observed (EPS path has explicit guard)', after2 === before2 + 1, {before2, after2});

  // 24) normal SVG import regression still inserts nodes
  const before3 = app.doc.root.length;
  await A.openFile(new File(['<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect x="1" y="1" width="8" height="8" fill="red"/></svg>'], 'ok.svg', {type:'image/svg+xml'}), 'import');
  const after3 = app.doc.root.length;
  rec('normal SVG import regression still inserts nodes', after3===before3+1, {before3,after3});

  // 25) timeout/cancel request carries requestId (invoke called)
  const calls = [];
  const convCancelInvoke = make(async (cmd, args) => {
    calls.push({cmd, args});
    if (cmd === 'ghostscript_cancel') return true;
    if (cmd === 'ghostscript_convert_eps') return { ok:false, status:'CANCELED', message:'canceled', engine_path:'gs', svg_path:'out.svg', svg_text:null, exit_code:null, stdout:'', stderr:'', timed_out:false, canceled:true };
    return { found:true, path:'gs', source:'path', status:'FOUND', message:'ok' };
  });
  const ac = new AbortController();
  ac.abort();
  const aborted = await convCancelInvoke.convert({ inputPath:'in.eps', outputSvgPath:'out.svg', signal: ac.signal });
  rec('pre-aborted signal returns CONVERSION_CANCELED without invoke', !aborted.ok && aborted.error.code === 'CONVERSION_CANCELED' && calls.length === 0, {calls, aborted});

  return out;
});

for (const r of results) ok(r.name, r.pass, r.extra);
console.log('PAGE_ERRORS:', errs.filter(e=>!/favicon|ResizeObserver|Failed to load resource/i.test(e)).slice(0,5));
await browser.close();
