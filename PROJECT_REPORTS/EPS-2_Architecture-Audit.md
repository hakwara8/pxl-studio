# EPS-2 — Architecture Audit (Read-Only)

- **التاريخ:** 2026-12-20
- **المرحلة:** EPS-2
- **نوع العمل:** تدقيق معماري Read-Only (لا تنفيذ)
- **المشروع:** `C:\projects\PicLap\pxl-studio`
- **الهدف:** تحديد كيفية توفير دعم EPS احترافي في PicLap (استيراد/عرض/تحرير/تصدير) مع الحفاظ على توافق SVG، وتقييم تضمين Ghostscript وخيارات بديلة.

## نطاق الالتزام
- لم يتم تعديل أي ملف تطبيق/إعدادات.
- لم يتم تثبيت تبعيات.
- لم يتم تشغيل build أو تثبيت تطبيق.
- لم يتم تنفيذ أي عمليات Git.
- المخرج الوحيد المسموح به: هذا التقرير داخل `PROJECT_REPORTS/`.

## الملفات التي تم فحصها (Evidence)
- `src/actions.ts` (استيراد EPS/SVG، open/import، إدراج المستند، export dispatcher)
- `src/eps.ts` (اكتشاف Ghostscript، تنفيذ الأوامر، تحويل EPS->SVG)
- `src/svgio.ts` (SVG import/export)
- `src/storage.ts` (مجلدات AppData/vector، نسخ/قراءة/حذف ملفات)
- `src/settings.ts` (إعدادات `gsPath`, `vectorDir`, `epsImportMode`)
- `src/ui/settings.ts` (تبويب Vectors/EPS/GS)
- `src/ui/menu.ts` (Import EPS/Export menu)
- `src/fileio.ts` (مُشار إليه عبر الاستيراد: `isTauri/pickFiles/saveFile` — تم التحقق من الاستخدام)
- `src/types.ts` (نموذج المستند)
- `src/doc.ts` (عمليات المستند/التحرير/selection/copy)
- `src/geom.ts` (paths/bezier/subs parsing)
- `src/layout.ts` (bounds/hit/text layout)
- `src/render.ts` (render/fills/stroke/mask/image/fx)
- `src/boolean.ts` (Boolean ops)
- `src/rasterio.ts` (PNG/JPG/WebP/PDF/ICO/PSD export/import)
- `src-tauri/src/lib.rs` (تسجيل plugins)
- `src-tauri/capabilities/default.json` (FS/shell permissions)
- `src-tauri/tauri.conf.json` (bundle/config)
- `src-tauri/Cargo.toml` (tauri plugins)
- `package.json` (frontend deps)
- `README.md` (سياق موثق)

## 1) الملخص التنفيذي
- **مُتحقق:** لا يوجد parser EPS/PostScript محلي ولا يوجد مُصدّر EPS. استيراد EPS الحالي هو مسار **Tauri-only**: `EPS -> Ghostscript -> SVG مؤقت -> SVG importer الحالي -> عقد مستند أصلية` (`src/actions.ts:285-335`, `src/eps.ts:118-160`).
- **مُتحقق:** يعتمد على Ghostscript خارجي (مسار مُعد أو أوامر PATH أو مواقع تثبيت شائعة). لا يوجد bundling لـ Ghostscript في إعدادات Tauri (`src-tauri/tauri.conf.json`, `src/eps.ts`).
- **مُتحقق:** عند نجاح التحويل/القراءة/التحليل، يتم إدراج SVG كعقد PicLap أصلية (`shape/text/group`) عبر `importSvgText()`/`placeImported()` (`src/actions.ts:62-69,256-269`, `src/svgio.ts:327-356`).
- **مُتحقق:** نموذج المستند يدعم جزءاً جيداً من vector editing الأساسي (paths/bezier/groups/transforms/fill/stroke/gradients linear-radial/opacity/blend/images الأساسية/mask-group)، لكنه لا يغطي ميزات EPS/PDF المتقدمة كاملة.
- **مُتحقق:** التصدير الحالي: SVG/PNG/JPG/WebP/PDF/ICO/PSD فقط. لا EPS (`src/actions.ts:564-599`, `src/rasterio.ts`).
- **توصية:** عدم بناء EPS parser محلي أولاً. استخدام طبقة محول (`converter adapter`) مع مسار Ghostscript خارجي حالياً، ثم محول مُجمّع بعد حسم الترخيص/التوزيع، مع تحسين توافق SVG importer، وجعل EPS export مرحلة منفصلة.

## 2) Current EPS Import Architecture

### 2.1 نقاط الدخول
- القائمة: `File > Import EPS…` -> `A.importEpsDialog()` (`src/ui/menu.ts:91-92`).
- `openDialog()` يقبل `.eps` ضمن `ACCEPT` (`src/actions.ts:26,390-393`).
- `openFile()` يوجّه `.eps` إلى `importEpsFiles([f], {mode})` ويوجّه `.svg` إلى `importSvgText()` (`src/actions.ts:342-357`).
- تبويب Settings/Vectors: ينسخ الملفات إلى مجلد vector المُدار؛ EPS يمر عبر `importEpsFiles()`؛ SVG يُستورد مباشرة عبر `importSVG()` (`src/ui/settings.ts:110-179`).
- Drag/drop batch: `handleFiles()` يمرر بقية الملفات إلى `openFile()` (`src/actions.ts:520-534`).

### 2.2 خط الأنابيب الفعلي (EPS)
`importEpsDialog()` (`src/actions.ts:337-340`) -> `importEpsFiles()` (`src/actions.ts:285-335`):
1. Gate: إن لم يكن Tauri => رسالة خطأ واضحة و`return` بدون إدراج (`288-293`).
2. كشف Ghostscript: `detectGhostscript({persist:true})`؛ إن لم يوجد => toast + hint + `return` (`294-300`).
3. نسخ الأصل إلى مجلد AppData/vector (best effort) عبر `archiveFiles/copyToVectorDir` (`301-310`, `72-88`).
4. إنشاء مسار SVG مؤقت داخل `getVectorDir()` (AppData-scoped) باسم فريد `.tmp-...svg` (`271-283`, `311`).
5. التحويل: `convertEpsToSvg(srcPath, svgPath, gs.path)` (`311-318`).
6. قراءة SVG الناتج عبر `readDirFile()` (`319-325`).
7. الإدراج: `importSvgText(svgText, baseName, mode)` (`326`).
8. معيار النجاح: يجب أن ينتج `imported.nodes.length > 0` وإلا خطأ صريح (`327-330`).
9. تنظيف: حذف temp SVG في `finally` (`337-339`).

### 2.3 Ghostscript detection/execution
`src/eps.ts`:
- `detectGhostscript()` (`88-116`): يتحقق من `settings.gsPath` ثم أسماء الأوامر (`gswin64c/gswin32c/gs` على Windows) ثم مواقع شائعة.
- `runCommand()` (`49-66`): يستخدم `@tauri-apps/plugin-shell` (`Command.create().execute()`)، يجرب مرشحات الاسم (full path ثم basename).
- `convertEpsToSvg()` (`118-160`): يشغل
  - `-dSAFER -dBATCH -dNOPAUSE -sDEVICE=svg -sOutputFile=<svgPath> <epsPath>`
  - يتحقق من code=0 ووجود الملف وحجمه >=20
  - يعيد أخطاء قابلة للفعل (stderr/code/غير قابل للقراءة/لا يوجد GS).

### 2.4 Tauri wiring
- Plugins: dialog/fs/store/opener/shell (`src-tauri/src/lib.rs:7-12`).
- Capabilities (`src-tauri/capabilities/default.json`): fs scopes لـ app/appdata/download/home؛ `shell:allow-spawn` + `shell:allow-execute` للأسماء `gswin64c/gswin32c/gs` فقط.
- لا يوجد `externalBin`/resources لتجميع GS (`src-tauri/tauri.conf.json`).

### 2.5 القيود الحالية (متحقق)
- يتطلب Ghostscript خارجي + Tauri desktop.
- `epsImportMode` موجود في settings/UI لكنه **غير مستخدم** في منطق استيراد EPS (`settings.ts`, `ui/settings.ts`؛ لا استخدام في `actions.ts/eps.ts`).
- سماحية shell مبنية على أسماء أوامر؛ المسار الكامل المُكوّن قد يُرفض بالscope ويعتمد النجاح على fallback لاسم الأمر الموجود في PATH.
- جودة النتيجة تعتمد على مخرجات Ghostscript svg device ثم على دعم `importSVG`.
- لا يوجد timeout/cancel/progress لاستيراد EPS.

## 3) Document Model Compatibility Matrix

| Feature | Status | Evidence | Notes |
|---|---|---|---|
| Vector paths (Bezier cubic) | Fully supported | `src/types.ts` (`Sub/BN/ShapeD`), `src/geom.ts` (`pathOf/subsToD/parseD/splitAt`) | مسارات cubic/open/closed. |
| Bézier handles editing model | Fully supported (model) / Not verified (UI tool behavior) | `BN.ix/iy/ox/oy/sm`, `geom.setSmooth/splitAt` | نموذج البيانات جاهز؛ سلوك أداة العقد لم يُدقق UI بالكامل. |
| Rect/Ellipse/Star/basic shapes | Fully supported | `types.ts` kinds, `doc.mkShape`, `geom.shapeSubs`, `svgio` import/export | Polygon يستورد كـ path. |
| Groups / nested groups | Fully supported | `PNode.kids`, `doc.group/ungroup/moveTo`, `render.drawKids` | متداخل مدعوم. |
| Fill solid | Fully supported | `Paint.solid`, `render.paintStyle`, `svgio` | مع alpha. |
| Stroke color/width/cap/join/dash | Fully supported | `StrokeS`, render stroke, `svgio` | dash رقم واحد (ليس array كامل). |
| Gradients | Partially supported | `Paint` linear/radial فقط | لا mesh/pattern/spreadMethod/gradientTransform كامل. |
| Transparency | Fully supported | `opacity` + alpha parsing/export | مدعوم في الرسم/التصدير. |
| Clipping paths | Partially supported | mask-group (top child) في render/export؛ import لا يطبق clipPath/mask defs | قص حقيقي عام غير مدعوم استيراداً. |
| Embedded raster images | Partially supported | `image` node + assets + crop/filter; SVG export embeds data URL | SVG import يسقط `<image>` (`svgio.ts:316-319`). |
| Text objects | Partially supported | `text` node + layout/render + basic SVG text/tspan | لا text-on-path ولا rich spans متقدمة. |
| Object transforms | Fully supported | `m:M`, `doc.worldM/applyWorld`, SVG matrix | عام (matrix). |
| Selection/editing | Partially supported / Not fully verified (all UI) | `select/topmost/align/distribute/flip/rotate/toPath/boolean` | العمليات الأساسية موجودة. |
| Duplicate/copy/paste | Fully supported | `duplicate/exportNodes/importNodes`, menu actions | نسخ/تكرار مدعوم. |

## 4) SVG Import/Export Compatibility

### 4.1 SVG Import (`src/svgio.ts`)
- DOMParser + تحقق svg/parsererror (`327-331`).
- تركيب offscreen لحساب computed styles (بدون `visibility:hidden`) (`332-340`).
- عناصر مدعومة للتحويل: `g/a/switch`, `use`, `rect`, `circle`, `ellipse`, `line`, `polyline/polygon`, `path`, `text` (`250-315`).
- عناصر/ميزات يتم تجاهلها/تسجيلها كـ lossy:
  - tags متجاهلة: `defs/style/title/desc/metadata/clippath/mask/lineargradient/radialgradient/filter/pattern/symbol/marker/script/foreignobject` (`245`)
  - `clip-path/mask` attributes => lossy ولا تُطبق (`247-248`)
  - `filter` attribute => lossy (`248`)
  - `<image>` => يُسقط + lossy (`316-319`)
  - paint server غير gradient (مثل pattern) => fallback `#888888` + lossy (`200-208`)
- Gradients: linear/radial stops مدعومة (`178-213`).
- Text: بسيط (font family/size/weight/style/anchor/tspan lines) (`300-315`).

### 4.2 SVG Export (`src/svgio.ts`)
- يدعم shapes/path/text/image/group.
- mask-group يُصدّر كـ clipPath عندما يكون top child shape (`118-130`).
- gradients linear/radial، stroke/fill، opacity/blend، FX filters بسيطة، reflect mask.
- تضمين الخطوط اختيارياً (`exportSVG` embedFonts).

### 4.3 توافق SVG الناتج من EPS (تقدير مبني على الكود)
- **مرجح جيد:** مسارات/أشكال بسيطة، fills/strokes، gradients خطية/شعاعية، نص بسيط/محول لمسارات.
- **مخاطر فقدان/تبسيط:** images مضمّنة، clipPath/mask/filter/pattern/use المعقد، عناصر غير مدعومة. قد ينتج SVG صالح لكن بعناصر غير قابلة للتحويل الكامل.
- السلوك الحالي يمنع "نجاح صامت بدون عناصر" عندما `nodes.length == 0` (`actions.ts:327-330`).

## 5) EPS Export Feasibility

### 5.1 الحالة الحالية (متحقق)
- لا يوجد EPS exporter ولا PostScript generator.
- يوجد PDF export لكنه rasterized canvas داخل PDF (`src/rasterio.ts:57-63`) وليس خط أنابيب vector EPS.
- Export UI/dispatch يدعم فقط svg/png/jpg/webp/pdf/ico/psd (`src/actions.ts:564-599`, `src/ui/menu.ts`).

### 5.2 ما يمكن إعادة استخدامه
- تمثيل المسارات/Bezier موجود (`geom.subsToD/shapeSubs`).
- `exportSVG()` يملك منطق traversing للعقد وتحويل خصائص أساسية.

### 5.3 الجدوى
- **Raster EPS (أسهل):** ممكن تقنياً كخيار fallback (ليس EPS فيكتور قابل للتحرير).
- **Vector EPS subset (متوسط/صعب):** ممكن لمجموعة فرعية (paths, solid fills/strokes, transforms, basic text/images) مع قيود واضحة.
- **تطابق كامل:** غير واقعي حالياً بدون توسيع نموذج/تصدير ومعالجة خطوط/شفافية/تدرجات/قص.

### 5.4 قيود متوقعة
- Fonts/text embedding/subsetting أو تحويل لمسارات.
- Transparency/blend وgradients المتقدمة.
- Clip/mask المعقد.
- FX (shadow/glow/emboss/reflect) غير أصلية في EPS.
- Images/color space/compression.

## 6) Ghostscript Bundling and Licensing Assessment

### 6.1 تضمين تقني (Tauri) — حقائق
- Tauri v2 sidecar: تسجيل binaries في `bundle.externalBin` + ملفات مسماة بلاحقة target triple؛ التشغيل من JS عبر `Command.sidecar()`؛ الصلاحيات `shell:allow-execute/spawn` مع `sidecar:true` واسم مطابق.
- الوضع الحالي في PicLap: يستخدم `Command.create()` لمسار/اسم أمر (ليس sidecar) مع allowlist أسماء (`gswin64c/gswin32c/gs`).

### 6.2 Windows x64
- يلزم حزمة Ghostscript مناسبة (exe + runtime deps) أو sidecar مُدار.
- الحل الحالي يعتمد على تثبيت المستخدم/PATH.

### 6.3 الحجم/الإصدار/الصيانة
- تجميع GS يزيد الحجم ويضيف عبء تحديثات أمنية/إصدارات.
- تثبيت الإصدار يحسن الاستقرار لكنه يحتاج upgrade plan.

### 6.4 الأمان
- تنفيذ محول خارجي على ملفات EPS/PS سطح خطر. `-dSAFER` مستخدم لكنه ليس ضماناً كاملاً.
- يجب تقييد args/paths/timeouts/حجم المخرجات وتنظيف temp.

### 6.5 الترخيص والتوزيع (حقائق موثقة، دون استنتاج قانوني)
- Ghostscript متاح بنموذج **AGPL** وبترخيص **Artifex Commercial** (صفحات Ghostscript الرسمية/Artifex).
- المواد الرسمية تشير إلى أن التوزيع في سياقات مغلقة/مملوكة أو بعض استخدامات الخدمة قد يتطلب ترخيصاً تجارياً، بينما AGPL يتطلب الالتزام بشروطه.
- **للمشروع:** قرار تجميع/توزيع Ghostscript مع PicLap يحتاج مراجعة ترخيص/قانونية رسمية قبل التنفيذ. (هذا تدقيق تقني وليس رأياً قانونياً).

### 6.6 بدائل تقنية (غير مُنفذة هنا)
- MuPDF/mutool أو محركات أخرى: قد تكون ممكنة تقنياً لكن لها أيضاً اعتبارات ترخيص/بناء/دعم Windows.
- Native EPS parser: تكلفة عالية جداً ومخاطر توافق كبيرة.

## 7) Architecture Comparison

| Option | Complexity | Accuracy | Performance | Windows | Maintenance | Licensing/Distribution | Import/Export |
|---|---:|---:|---:|---:|---:|---:|---|
| A. Bundle Ghostscript | Medium | High (real-world EPS) | Good | Good if packaged right | Medium | High risk/review needed (AGPL/commercial) | Strong import; export separate |
| B. Other embedded interpreter | Med-High | Unknown/needs validation | Good/Unknown | Depends build | Med-High | Needs license review too | Import possible; export separate |
| C. Native EPS parser/converter | Very High | Low initially | Potentially good later | Full control | Very High | Cleaner code ownership but huge effort | Tailored but risky |
| D. External Ghostscript fallback (current) | Low | Good when GS installed | Good | Depends user install | Low | No bundling risk, poorer UX | Import only when GS exists |

## 8) Recommended Architecture
**التوصية:** `D (hardened) + adapter for A/B later`, وليس C.

- الآن: الإبقاء على GS خارجي كـ fallback مُحسّن مع رسائل واضحة وواجهة محول داخلية موحدة.
- لاحقاً (بعد قرار الترخيص): دعم sidecar/bundled engine عبر نفس واجهة `EpsConverter`.
- إبقاء SVG importer كنقطة إدراج موحدة.
- عدم بناء parser EPS أصلي في المرحلة الأولى.
- EPS export كمرحلة مستقلة (subset vector EPS أو raster EPS fallback).

## 9) Phased Implementation Roadmap

### EPS-3 — Reliable EPS import and bundled conversion engine
- **Files likely to change:** `src/eps.ts`, `src/actions.ts`, `src/settings.ts`, `src/ui/settings.ts`, `src/ui/menu.ts`, `src/i18n.ts`, `src/storage.ts`, `src-tauri/capabilities/default.json`, `src-tauri/tauri.conf.json`, `src-tauri/src/lib.rs` (if needed), `package.json`, `README.md`.
- **Dependencies:** converter engine decision, Windows binaries/runtime, EPS fixture corpus.
- **Risks:** licensing/distribution, sidecar packaging, command permissions, output variance, timeouts.
- **Tests:** mocked adapter tests, Windows desktop manual smoke with real GS/bundled engine, failure-path tests (missing GS, denied, bad output, zero nodes, cleanup).
- **Acceptance:** clean Windows install imports supported EPS without manual setup (if bundle approved) or gives clear actionable fallback.

### EPS-4 — Editable vector object compatibility
- **Files likely to change:** `src/svgio.ts`, `src/geom.ts`, `src/types.ts` (if needed), `src/render.ts`, `src/doc.ts`, `src/layout.ts`, selected UI files, tests.
- **Dependencies:** corpus of GS-generated SVGs.
- **Risks:** model/schema compatibility, silent feature loss, render/export parity.
- **Tests:** SVG/EPS-derived fixtures for paths/groups/gradients/text/clip/mask/use/image/stroke dash; round-trip edit/export.
- **Acceptance:** documented supported subset becomes native editable nodes; unsupported cases surfaced clearly.

### EPS-5 — EPS export implementation
- **Files likely to change:** `src/actions.ts`, `src/ui/menu.ts`, `src/rasterio.ts` or new export module, `src/svgio.ts` reuse, `src/i18n.ts`, tests, README.
- **Dependencies:** subset spec, font strategy.
- **Risks:** text/fonts, transparency/blend, gradients, clipping, consumer compatibility.
- **Tests:** generated EPS golden/manual open tests in external apps; fallback warnings.
- **Acceptance:** valid EPS for supported subset with deterministic fallbacks.

### EPS-6 — Compatibility and regression testing
- **Files likely to change:** `tests/*`, fixtures, possibly CI workflow config (if adopted later).
- **Dependencies:** curated EPS/SVG corpus.
- **Risks:** platform-specific desktop-only tests.
- **Tests:** browser error-path tests, Windows desktop EPS smoke, SVG regression/import-export checks.
- **Acceptance:** no SVG regressions; EPS supported cases pass documented checklist.

## 10) Exact Files Expected to Change (by future phases)
- **Core EPS import:** `src/eps.ts`, `src/actions.ts`, `src/storage.ts`, `src/settings.ts`, `src/ui/settings.ts`, `src/ui/menu.ts`, `src/i18n.ts`
- **Tauri packaging/permissions:** `src-tauri/capabilities/default.json`, `src-tauri/tauri.conf.json`, `src-tauri/src/lib.rs`, `src-tauri/Cargo.toml`, `package.json`
- **Vector compatibility:** `src/svgio.ts`, `src/geom.ts`, `src/types.ts`, `src/render.ts`, `src/doc.ts`, `src/layout.ts`
- **Export:** `src/actions.ts`, `src/rasterio.ts` or new EPS export module, `src/ui/menu.ts`
- **QA/docs:** `tests/*`, fixtures, `README.md`, `PROJECT_REPORTS/*`

## 11) Risks and Unknowns
- **ترخيص Ghostscript:** يحتاج قرار رسمي قبل bundling.
- **تباين مخرجات GS SVG:** قد تحتوي masks/filters/images/patterns لا يدعمها importer بالكامل.
- **Shell permission/full path:** allowlist أسماء فقط؛ المسار الكامل قد يُرفض (يحتاج تصميم sidecar).
- **عدم وجود EPS export:** عمل مستقل.
- **تحرير العقد UI:** غير مُتحقق بالكامل في هذا التدقيق (النموذج يدعم البيانات).
- **أداء الملفات الكبيرة:** لا timeout/cancel.

## 12) Final Technical Recommendation
- استخدم **converter adapter** موحد.
- أبقِ إدراج EPS عبر SVG importer الحالي بعد التحويل، مع hardening للتوافق والأخطاء.
- للبروفشنال على Windows: **bundled engine** بعد مراجعة الترخيص، مع fallback خارجي.
- لا تبدأ بـ native EPS parser.
- export EPS يجب أن يكون subset/fallback ومؤجل لمرحلة مستقلة.

## الاختبارات المنفذة في هذه المرحلة (EPS-2)
- لم يتم تشغيل اختبارات أو build (مرحلة Read-Only audit).
- تم التحقق بالأدلة الثابتة من الكود (قراءة/تتبع المسارات/rg).

## ما لم يتم التحقق منه
- تحويل EPS حقيقي على Windows Desktop مع Ghostscript مثبت/مجمّع.
- سلوك Ghostscript SVG output على corpus EPS متنوع.
- صحة فتح EPS مُصدّر مستقبلاً في Illustrator/Corel/Inkscape/RIPs.
- الآثار القانونية النهائية للترخيص/التوزيع (تتطلب مراجعة قانونية/جهة الترخيص).
- سلوك كل أدوات التحرير UI للعقد/النص على كل الحالات (تم التحقق من نموذج البيانات والعمليات الأساسية).