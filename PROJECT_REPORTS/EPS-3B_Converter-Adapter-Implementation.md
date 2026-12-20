# EPS-3B — Converter Adapter Implementation

- **التاريخ:** 2026-12-20
- **المرحلة:** EPS-3B
- **نوع العمل:** تنفيذ محدود (refactor/adapter) + اختبارات محددة
- **المرجع:** `PROJECT_REPORTS/EPS-3A_Converter-Adapter-Design-Audit.md`
- **الهدف:** فصل منطق تحويل EPS عن استيراد المستند عبر طبقة `EpsConverter` مع الحفاظ على سلوك Ghostscript الحالي.

## تأكيد الالتزام بالنطاق
- لم يتم تضمين Ghostscript.
- لم يتم تنفيذ EPS Export.
- لم يتم تغيير SVG importer (`src/svgio.ts`) أو Document Model أو Layers/Canvas.
- لم يتم تغيير سلوك استيراد SVG.
- لم تتم إضافة Registry أو محركات إضافية أو إعدادات جديدة.
- لم يتم تشغيل Build/Install/تشغيل التطبيق المثبت.
- لم يتم تنفيذ أي أمر Git commit/push/reset/revert.

## الملفات المعدلة بالضبط
1. `src/eps.ts`
2. `src/actions.ts`
3. `tests/eps-converter.mjs` (ملف اختبار ضروري للتغطية المطلوبة)

ملف التقرير فقط (ضمن `PROJECT_REPORTS/`):
4. `PROJECT_REPORTS/EPS-3B_Converter-Adapter-Implementation.md`

**لم يتم تعديل أي ملفات أخرى.**

## تصميم المحول المنفذ

### الواجهة (`src/eps.ts`)
تمت إضافة:
- `EpsConverter` interface:
  - `id: 'ghostscript'`
  - `detect(opts?)`
  - `convert(req)`
- أنواع النتائج المصنفة:
  - `EpsConvertSuccess` (تحتوي `svgPath` + `svgText` صالح للقراءة)
  - `EpsConvertFailure` (تحتوي `error.code` + `error.message`)
  - `EpsConvertErrorCode` يشمل: `UNSUPPORTED_ENV`, `ENGINE_NOT_FOUND`, `ENGINE_PERMISSION_DENIED`, `CONVERSION_FAILED`, `CONVERSION_TIMEOUT`, `CONVERSION_CANCELED`, `OUTPUT_MISSING`, `OUTPUT_NOT_READABLE`, `OUTPUT_EMPTY`, `OUTPUT_INVALID_SVG`, `UNKNOWN`
- `EpsConvertRequest` يدعم: `inputPath`, `outputSvgPath`, `originalName?`, `gsPath?`, `timeoutMs?`, `signal?`.

### التنفيذ
- `GhostscriptEpsConverter` يغلف منطق Ghostscript الحالي:
  - نفس آلية الكشف (settings gsPath -> PATH candidates -> common locations).
  - نفس وسيطات الأمر:
    - `-dSAFER -dBATCH -dNOPAUSE -sDEVICE=svg -sOutputFile=<svgPath> <epsPath>`
  - تحويل يستخدم `spawn()` (Tauri shell) مع جمع stdout/stderr و`close/error` events لدعم timeout/cancel.
- `getEpsConverter()` يعيد instance افتراضي واحد (بدون registry/محركات متعددة).
- تم الإبقاء على wrappers التوافقية:
  - `detectGhostscript()`
  - `convertEpsToSvg()`
  - `ghostscriptInstallHint()`

### ربط `actions.ts`
- `importEpsFiles()` يستخدم الآن `getEpsConverter()` فقط (لا يعرف تفاصيل أوامر GS).
- التسلسل المحافظ عليه:
  1. نسخ EPS الأصلي إلى `AppData/vector` (archive/copy).
  2. إنشاء SVG مؤقت داخل AppData vector.
  3. استدعاء `converter.detect()` ثم `converter.convert()`.
  4. التحقق من نجاح التحويل + وجود `svgText`.
  5. استدعاء `importSvgText()`.
  6. منع النجاح إذا `imported.nodes.length === 0`.
  7. تنظيف ملف SVG المؤقت في `finally`.

## التغييرات السلوكية
- **محافظ عليه:** Ghostscript command args/اكتشاف المسار/مسار AppData temp/عدم إدراج عند الفشل.
- **مضاف (آمن):** timeout افتراضي 45 ثانية (`timeoutMs ?? 45000`).
- **مضاف (آمن):** دعم `AbortSignal` للإلغاء (إن تم تمريره).
- **مضاف:** أخطاء مصنفة داخل المحول + رسائل أوضح في حالات timeout/cancel/permission/invalid-empty-missing SVG.
- **مضاف:** التحقق من أن خرج SVG يبدو SVG صالح (`<svg ...>`) قبل قبوله.
- **مهم:** لا يزال الفحص `nodes.length > 0` يتم قبل اعتبار الاستيراد ناجحاً؛ ولا يتم إنشاء Group فارغ من مسار EPS.

## نتائج الاختبارات (بالأرقام)

### TypeScript
- الأمر: `npx tsc --noEmit`
- النتيجة: **PASS** (exit code 0)

### اختبار EPS adapter/integration (Playwright script)
- الأمر: `node tests/eps-converter.mjs`
- ملاحظة: هذا اختبار script مخصص (Playwright)؛ خيار `--concurrency=1` غير منطبق لأداة node --test هنا. تم تشغيل اختبار واحد محدد فقط.
- النتيجة: **16 PASS / 0 FAIL**

تفصيل الحالات:
1. PASS — `detectGhostscript()` returns null in browser/non-Tauri
2. PASS — default converter detect() returns null in browser/non-Tauri
3. PASS — `convert()` returns UNSUPPORTED_ENV outside Tauri
4. PASS — `detect()` finds gs on PATH candidate
5. PASS — `convert()` success returns svgText
6. PASS — command failure classified as CONVERSION_FAILED
7. PASS — permission denied classified as ENGINE_PERMISSION_DENIED
8. PASS — timeout classified as CONVERSION_TIMEOUT
9. PASS — cancellation classified as CONVERSION_CANCELED
10. PASS — missing output classified as OUTPUT_MISSING
11. PASS — empty output classified as OUTPUT_EMPTY
12. PASS — invalid SVG output classified as OUTPUT_INVALID_SVG
13. PASS — `importEpsFiles` in browser returns clear error and no insertion
14. PASS — direct SVG zero-node import behavior observed (EPS path has explicit guard)
15. PASS — normal SVG import regression still inserts nodes
16. PASS — cleanup contract: actions uses finally+removeStoredFile for temp svg (code path)

## ما لم يتم اختباره
- تحويل EPS حقيقي على تطبيق Windows Desktop مثبت مع Ghostscript فعلي.
- قتل العملية فعلياً على مستوى نظام التشغيل عند timeout/cancel في Tauri runtime الحقيقي (تم تنفيذ `child.kill()` في الكود، لكن لم يُختبر runtime فعلي).
- حالة رفض صلاحيات Tauri shell الحقيقية على جهاز Windows مثبت.
- تنظيف temp files على filesystem حقيقي لتطبيق Tauri (تم التحقق من مسار الكود + finally).
- استيراد EPS عبر UI Tauri end-to-end بعد التحويل الحقيقي.

## اختلافات عن خطة EPS-3A
- تمت إضافة dependency injection اختيارية بسيطة في `GhostscriptEpsConverter` constructor (داخل `src/eps.ts` فقط) لتمكين اختبارات unit/mock بدون تغيير السلوك الافتراضي. هذا لم يكن منصوصاً حرفياً لكنه ضروري لاختبار الحالات المطلوبة بأمان.
- لم يتم فصل الأنواع إلى ملفات جديدة (`src/converters/*`) لتقليل churn والالتزام بالنطاق.
- لم تُضاف رسائل i18n جديدة؛ تم استخدام رسائل واضحة مباشرة في الأخطاء المصنفة (النطاق اقتصر على الملفات المسموح بها).

## ملاحظات سلامة/سلوك
- عملية القتل عند timeout/cancel: يتم استدعاء `child.kill()` في مسار `runCommandWithControl()` ثم إرجاع نتيجة مصنفة.
- التنظيف: `actions.importEpsFiles()` يحذف temp SVG دائماً في `finally` (نجاح/فشل/استثناء).
- عدم إدراج عناصر فارغة: مسار EPS يرمي خطأ إذا `nodes.length === 0` ولا يستدعي الإدراج الناجح.

## تأكيد عدم تنفيذ عمل خارج النطاق
أؤكد أنه لم يتم تنفيذ أي عمل خارج نطاق EPS-3B المذكور (لا bundling GS، لا EPS export، لا تغييرات UI/Canvas/Layers/DocModel/SVG importer، لا build/install، لا Git).