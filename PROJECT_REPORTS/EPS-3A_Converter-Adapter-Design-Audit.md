# EPS-3A — Converter Adapter Design Audit (Read-Only)

- **التاريخ:** 2026-12-20
- **المرحلة:** EPS-3A
- **نوع العمل:** تدقيق تصميم معماري (Read-Only) — بدون تنفيذ
- **المشروع:** `C:\projects\PicLap\pxl-studio`
- **المرجع:** `PROJECT_REPORTS/EPS-2_Architecture-Audit.md`
- **الهدف:** تصميم طبقة `EpsConverter` موحدة تفصل منطق استيراد EPS عن محرك التحويل، مع الإبقاء على Ghostscript الخارجي الحالي دون تضمينه أو تغيير سلوكه حالياً.

## تصريح الالتزام (مهم)
هذا التدقيق **لم يغيّر أي ملفات تطبيق** ولم يعدّل إعدادات المشروع، ولم يثبّت dependencies، ولم يشغّل Build/Install/Git. المخرج الوحيد هو ملف التقرير هذا داخل `PROJECT_REPORTS/`.

## الملفات التي فُحصت (للتصميم المبني على الواقع الحالي)
- `src/actions.ts` — مسار `importEpsFiles/importEpsDialog/openFile`, التنظيف المؤقت، إدراج SVG (`importSvgText/placeImported`).
- `src/eps.ts` — كشف Ghostscript (`detectGhostscript`), تنفيذ shell (`runCommand/Command.create(...).execute()`), تحويل EPS->SVG (`convertEpsToSvg`).
- `src/svgio.ts` — `importSVG()` وعقد SVG المدعومة/المسقطة.
- `src/storage.ts` — `getVectorDir/copyToVectorDir/readDirFile/removeStoredFile/writeManagedFile`.
- `src/settings.ts` — `gsPath`, `vectorDir`, `epsImportMode` (غير مستخدم في EPS import).
- `src/ui/settings.ts`, `src/ui/menu.ts` — نقاط استدعاء الاستيراد.
- `src-tauri/capabilities/default.json` — صلاحيات shell/fs الحالية (أسماء أوامر GS).
- `node_modules/@tauri-apps/plugin-shell/dist-js/index.d.ts` — إمكانيات API الفعلية (`Command.create`, `execute`, `spawn`, `Child.kill`, events) لتصميم timeout/cancellation لاحقاً.

## 1) واجهة `EpsConverter` المقترحة ومسؤولياتها

### 1.1 الهدف من الواجهة
فصل "استيراد EPS كميزة تطبيق" عن "كيفية تحويل EPS إلى SVG". `actions.ts` يجب أن يعرف فقط: أعطني SVG (أو خطأ مُصنّف) من ملف EPS؛ ولا يعرف تفاصيل Ghostscript/الأوامر/المسارات.

### 1.2 الواجهة المقترحة (TypeScript design)

```ts
export type EpsConverterEngineId = 'ghostscript' | string;

export type EpsConversionStage =
  | 'checking-environment'
  | 'resolving-engine'
  | 'preparing-temp'
  | 'converting'
  | 'validating-output'
  | 'reading-output'
  | 'cleanup'
  | 'done';

export interface EpsConvertRequest {
  inputPath: string;          // مسار EPS الحقيقي (داخل AppData/vector أو مسار قابل للقراءة)
  originalName?: string;      // للرسائل/أسماء temp
  outputSvgPath?: string;     // اختياري؛ إن لم يمرر يحدده المحول في AppData-scoped temp
  signal?: AbortSignal;       // cancellation
  timeoutMs?: number;         // افتراضي مقترح 30_000-60_000
  onProgress?: (p: EpsConvertProgress) => void;
}

export interface EpsConvertProgress {
  stage: EpsConversionStage;
  engineId?: EpsConverterEngineId;
  message?: string;
  percent?: number;           // تقديري فقط (0-100) لأن GS لا يعطي تقدم دقيق
}

export interface EpsConvertResult {
  ok: boolean;
  engineId: EpsConverterEngineId;
  enginePath?: string;        // gswin64c/resolved path/command
  svgPath?: string;           // موجود عند النجاح
  svgText?: string;           // اختياري: إذا اختار المحول القراءة (لتقليل round-trips)
  warnings?: string[];
  error?: EpsConvertError;
  diagnostics?: {
    exitCode?: number | null;
    stdout?: string;
    stderr?: string;
    durationMs?: number;
    timedOut?: boolean;
    canceled?: boolean;
  };
}

export interface EpsConvertError {
  code:
    | 'UNSUPPORTED_ENV'          // Browser/non-Tauri
    | 'ENGINE_NOT_FOUND'
    | 'ENGINE_PERMISSION_DENIED'
    | 'INPUT_NOT_FOUND'
    | 'INPUT_NOT_READABLE'
    | 'OUTPUT_PATH_NOT_WRITABLE'
    | 'CONVERSION_FAILED'
    | 'CONVERSION_TIMEOUT'
    | 'CONVERSION_CANCELED'
    | 'OUTPUT_MISSING'
    | 'OUTPUT_NOT_READABLE'
    | 'OUTPUT_EMPTY'
    | 'OUTPUT_INVALID_SVG'
    | 'UNKNOWN';
  message: string;               // رسالة قابلة للعرض
  cause?: unknown;               // للتشخيص الداخلي/log
}

export interface EpsConverter {
  readonly id: EpsConverterEngineId;
  canHandle(req: EpsConvertRequest): Promise<boolean> | boolean;
  detect(): Promise<EpsEngineDetection>;
  convert(req: EpsConvertRequest): Promise<EpsConvertResult>;
  dispose?(): Promise<void>;
}

export interface EpsEngineDetection {
  available: boolean;
  engineId: EpsConverterEngineId;
  path?: string;
  source?: 'settings' | 'path' | 'common' | 'bundled' | 'unknown';
  version?: string;
  reason?: string;
}
```

### 1.3 مسؤوليات الواجهة
- **المحول (converter):** الكشف عن المحرك، تنفيذ التحويل، timeout/cancel، التحقق من ملف الناتج، إعادة أخطاء مُصنّفة، تنظيف temp الذي يملكه.
- **منسق الاستيراد (actions/orchestrator):** اختيار ملف EPS، نسخه إلى مجلد vector المُدار، استدعاء المحول، تمرير SVG إلى `importSvgText()`، التحقق من عدد العناصر المُدرجة، إظهار toast/status.
- **SVG importer (`svgio.ts`):** مسؤول فقط عن parsing SVG إلى nodes (لا يعرف شيئاً عن EPS/GS).
- **Storage:** مسؤول عن مسارات AppData المسموح بها وقراءة/كتابة/حذف الملفات.

### 1.4 مبدأ مهم (للحفاظ على السلوك الحالي)
في EPS-3A لا يتم تغيير محرك Ghostscript ولا تضمينه. سيتم فقط تغليف السلوك الحالي داخل `GhostscriptEpsConverter` مع نفس command/args (`-dSAFER -dBATCH -dNOPAUSE -sDEVICE=svg ...`) ونفس منطق اكتشاف المسار.

## 2) كيفية ربط `src/eps.ts` و`src/actions.ts` بهذه الواجهة

### 2.1 الوضع الحالي (مُتحقق)
- `src/actions.ts` يستدعي مباشرة: `detectGhostscript()` ثم `convertEpsToSvg()` ثم يقرأ SVG ثم `importSvgText()`.
- `src/eps.ts` يحتوي كل شيء خاص بـ Ghostscript (detect/run/convert) ويعيد `EpsConvertResult` خاص به.
- هذا يربط orchestration بتفاصيل GS (صعب إضافة محرك بديل).

### 2.2 الربط المقترح (EPS-3A design)

#### أ. `src/eps.ts` (يتحول إلى adapter/module entry)
- الإبقاء على دوال Ghostscript الحالية داخلياً للتوافق المرحلي، لكن إضافة:
  - `class GhostscriptEpsConverter implements EpsConverter`
  - `createDefaultEpsConverter()` / `getEpsConverter()` (registry بسيط)
- `convertEpsToSvg()` الحالية يمكن أن تصبح wrapper رفيع يستدعي `GhostscriptEpsConverter.convert()` للحفاظ على التوافق الداخلي أثناء refactor تدريجي.

#### ب. `src/actions.ts` (يبقى orchestrator)
- يستبدل الاستدعاءات المباشرة بـ:
  1. `const converter = getEpsConverter();`
  2. `const detection = await converter.detect();`
  3. `const result = await converter.convert({ inputPath: srcPath, originalName: label, timeoutMs, signal, onProgress })`
  4. `importSvgText(result.svgText ?? await read...),`
  5. تحقق عدد العناصر.
- `actions.ts` لا يبني أوامر GS ولا يعرف args.

#### ج. عقد مسؤوليات مقترح بعد الربط
- `actions.ts`: اختيار الملف/نسخه لمجلد vector/سياسة الاستيراد (open/import)/toast/إحصاء imported.
- `eps.ts` (أو `eps/` لاحقاً): تحويل فقط.
- `storage.ts`: مسارات AppData المسموح بها و I/O.
- `svgio.ts`: parse/import SVG فقط.

### 2.3 التغييرات السلوكية التي يجب ألا تحدث في EPS-3A
- لا تغيير لصيغة أمر Ghostscript.
- لا تغيير لسياسة "يتطلب Tauri + Ghostscript".
- لا تغيير لمسار SVG importer الحالي (`importSvgText` / `importSVG`).
- لا تغيير لصيغ الاستيراد الأخرى.

## 3) معالجة الأخطاء، timeout، cancellation، progress، وتنظيف الملفات المؤقتة

### 3.1 الأخطاء (تصنيف موحد)
الحالة الحالية تعيد أخطاء نصية عامة جزئياً. التصميم يقترح تصنيف `code + message`:
- البيئة: `UNSUPPORTED_ENV` (Browser/non-Tauri).
- المحرك: `ENGINE_NOT_FOUND`, `ENGINE_PERMISSION_DENIED`.
- الإدخال: `INPUT_NOT_FOUND/NOT_READABLE`.
- التنفيذ: `CONVERSION_FAILED`, `CONVERSION_TIMEOUT`, `CONVERSION_CANCELED`.
- الناتج: `OUTPUT_MISSING/NOT_READABLE/EMPTY/INVALID_SVG`.

**ربط بالأسباب الحالية الملاحظة:**
- رفض صلاحية shell / command not allowed => `ENGINE_PERMISSION_DENIED` (يظهر اليوم ضمن رسالة عامة في `formatCommandError`).
- exit code != 0 أو stderr من GS => `CONVERSION_FAILED` مع `stderr`.
- SVG غير مقروء من fs scope => `OUTPUT_NOT_READABLE`.
- لا عناصر بعد parse => خطأ orchestration (ليس conversion): `NO_DRAWABLE_NODES` (يمكن أن يكون خطأ خاص بـ actions/import result).

### 3.2 Timeout
الوضع الحالي: `Command.create(...).execute()` بدون timeout.
التصميم المقترح:
- استخدام `spawn()` بدلاً من `execute()` للمحول.
- جمع stdout/stderr عبر events (`stdout.on('data')`, `stderr.on('data')`).
- `Promise.race` بين `close` event و`timeout`.
- عند timeout: `child.kill()` (متاح في plugin-shell API) + إرجاع `CONVERSION_TIMEOUT` مع diagnostics.
- افتراضي مقترح: 45s (قابل للضبط لاحقاً بالإعدادات، لكن ليس مطلوباً في EPS-3A).

### 3.3 Cancellation
الوضع الحالي: لا يوجد.
التصميم المقترح:
- `AbortSignal` في `EpsConvertRequest`.
- إذا أُلغي قبل البدء: لا تشغيل أمر.
- إذا أُلغي أثناء التشغيل: `child.kill()` ثم `CONVERSION_CANCELED`.
- تنظيف الملف المؤقت في `finally` حتى عند الإلغاء.

### 3.4 Progress
الوضع الحالي: لا يوجد (فقط toast نهائي/خطأ).
التصميم المقترح (واقعي بدون وعود كاذبة):
- تقدم مرحلي حتمي (stage-based) لأن GS لا يعطي نسبة دقيقة:
  - resolving-engine 10%
  - preparing-temp 20%
  - converting 30-80% (indeterminate / heartbeat)
  - validating-output 85%
  - reading-output 95%
  - done 100%
- `onProgress` callback اختياري؛ UI يمكنه عرضه لاحقاً بدون كسر API.
- EPS-3A لا تلزم تغيير UI؛ فقط تجهيز الواجهة.

### 3.5 تنظيف الملفات المؤقتة
الوضع الحالي (جيد جزئياً): temp SVG يُنشأ تحت `getVectorDir()` ويُحذف في `finally` (`actions.ts:311,337-339`).
التصميم المقترح:
- المحول يملك temp SVG الذي أنشأه هو فقط (أو يعيد مساره ويحدد `ownsTempOutput`).
- نمط موحد:
  - `try { convert/validate/read } finally { cleanupTempSvgIfOwned() }`
  - تنظيف عند: success / conversion failure / read failure / timeout / cancel / exception.
- عدم حذف ملف EPS الأصلي المنسوخ إلى `AppData/vector` (هذا أصل مُدار وليس temp).
- أسماء temp فريدة (موجود حالياً عبر timestamp+random) + بادئة `.tmp-`.

## 4) كيفية التحقق من SVG الناتج ومن عدد العناصر المستوردة

### 4.1 تحقق مخرجات التحويل (Converter layer)
قبل اعتبار التحويل ناجحاً:
- الأمر انتهى بنجاح (`exitCode == 0`).
- الملف موجود.
- الحجم > حد أدنى (حالياً 20 bytes).
- الملف قابل للقراءة عبر FS scope.
- المحتوى النصي غير فارغ.
- فحص SVG خفيف (بدون تغيير سلوك المستورد):
  - يحتوي `<svg` أو يمر `DOMParser` check بسيط (اختياري في converter أو orchestrator)
  - إذا لم يكن SVG صالح: `OUTPUT_INVALID_SVG`.

### 4.2 تحقق الإدراج (Actions/import layer)
بعد `importSvgText()`:
- استخدام نتيجة `importSVG()` (`r.nodes.length`) — متوفر بالفعل.
- اعتبر الاستيراد ناجحاً فقط إذا `nodes.length > 0` (تم بالفعل في الإصلاح الحالي).
- إذا `nodes.length === 0`: خطأ واضح "تم التحويل لكن لم ينتج عنه أي عناصر فيكتور مدعومة" (موجود).
- تحسين مستقبلي (design only): إرجاع عدد العناصر/المجموعات المُدرجة فعلياً من `importSvgText()` أو من `placeImported()` لتقارير أدق.

### 4.3 ملاحظة مهمة عن السلوك الحالي
- `placeImported()` ينشئ Group دائماً ويضيفه (`actions.ts:62-69`) حتى لو nodes فارغة؛ لذلك فحص `nodes.length` يجب أن يبقى **قبل** الإدراج. هذا شرط تصميمي يجب الحفاظ عليه.

## 5) اقتراح اختبارات مستقلة للمحول واختبارات تكامل مع SVG importer

### 5.1 اختبارات مستقلة للمحول (Unit / mocked)
(تُنفذ لاحقاً عند التنفيذ؛ هنا تصميم فقط)
1. **detect()**:
   - يرجع unavailable في non-Tauri.
   - يفضل `settings.gsPath` الصالح.
   - fallback من full path إلى basename command.
2. **convert() success**:
   - command exit 0 + ملف SVG موجود/مقروء => `ok:true`.
3. **command failure**:
   - exit != 0 + stderr => `CONVERSION_FAILED` مع stderr/code.
4. **permission denied**:
   - shell scope denial => `ENGINE_PERMISSION_DENIED`.
5. **timeout**:
   - process لا يغلق => kill + `CONVERSION_TIMEOUT`.
6. **cancellation**:
   - abort قبل/أثناء التشغيل => `CONVERSION_CANCELED` + kill.
7. **output invalid/missing/empty**:
   - missing file / unreadable / empty / non-svg.
8. **cleanup**:
   - temp SVG يُحذف في جميع المسارات (success/failure/timeout/cancel).

### 5.2 اختبارات تكامل (Converter + importSvgText/importSVG)
1. **EPS mock -> SVG supported nodes**: ينتج nodes > 0 وتظهر طبقة/عناصر في doc.
2. **EPS mock -> SVG zero drawable nodes**: خطأ واضح، ولا إدراج Group فارغ.
3. **EPS mock -> malformed SVG**: خطأ parsing/invalid svg، لا إدراج.
4. **real SVG import regression**: SVG عادي ما زال يُستورد ويظهر (حماية من regression).
5. **settings vector import (.eps)**: عند عدم توفر GS يعطي خطأ واضح؛ عند توفر mock converter ينجح.
6. **browser mode**: `importEpsFiles` يعيد خطأ بيئة واضح بدون crash.

### 5.3 اختبارات Desktop يدوية (Windows + GS حقيقي)
- EPS بسيط/معقد/نصوص/منحنيات.
- مسار GS من PATH.
- مسار GS configured full path.
- GS مفقود.
- إلغاء/ملف كبير (بعد تنفيذ timeout/cancel).

## 6) الملفات التي ستتغير لاحقاً (EPS-3A implementation) مع تبرير

> لا تغيير في هذه المرحلة. القائمة التالية للتنفيذ المستقبلي فقط.

1. `src/eps.ts`
   - **لماذا:** إضافة واجهة `EpsConverter` + تنفيذ `GhostscriptEpsConverter` + adapter للدوال الحالية + تصنيف أخطاء/timeout/cancel hooks.
2. `src/actions.ts`
   - **لماذا:** تحويل orchestration ليستدعي converter abstraction؛ الحفاظ على copy-to-vector/importSvgText/nodes-count checks؛ توحيد رسائل الأخطاء.
3. `src/storage.ts` (اختياري/محدود)
   - **لماذا:** helper موحد لمسارات temp/output داخل AppData vector (إن لزم) أو cleanup helper؛ بدون تغيير سلوك المجلدات.
4. `src/settings.ts` (اختياري محدود)
   - **لماذا:** فقط إذا أضيفت إعدادات timeout أو engine preference لاحقاً؛ في EPS-3A يُفضل عدم الإضافة.
5. `src/ui/settings.ts` (اختياري محدود)
   - **لماذا:** عرض حالة المحرك/diagnostics بشكل أوضح أو ربط إعدادات جديدة؛ ليس ضرورياً للتصميم.
6. `src/i18n.ts` (اختياري)
   - **لماذا:** مفاتيح رسائل أخطاء جديدة موحدة (timeout/canceled/permission denied/...).
7. `src/types`/new `src/converters/*` (اختياري هيكلي)
   - **لماذا:** فصل الأنواع إن كبر `eps.ts`؛ يمكن تأجيله لتقليل churn.
8. `tests/*` (جديد/تحديث)
   - **لماذا:** تغطية adapter + integration + regression.
9. `PROJECT_REPORTS/*`
   - **لماذا:** توثيق المرحلة.

**ملفات يجب عدم تغييرها في EPS-3A:** `src/svgio.ts` (إلا إذا ثبت bug مستقل)، `src/render.ts`, `src/doc.ts`, `src/ui/menu.ts` (إلا نص بسيط), `src-tauri/*` (لا bundling/permissions change في هذه المرحلة).

## 7) المخاطر والحالات التي قد تسبب فقدان عناصر أو خصائص EPS

### 7.1 مخاطر فقدان عناصر (متحقق من خط الأنابيب الحالي)
- **GS svg device لا يخرج كل البنى كن vectors قابلة للتحرير:** قد تتحول بعض العناصر إلى صور/تُبسط.
- **`importSVG()` يسقط `<image>`** صراحة (`src/svgio.ts:316-319`) => أي rasterized elements من GS ستفقد.
- **clipPath/mask/filter attributes** تُسجل lossy ولا تُطبق (`247-248`)؛ defs clip/mask/filter/pattern متجاهلة (`245`).
- **paint servers غير gradients** (pattern) fallback لون رمادي (`200-208`).
- **text المعقد** قد يُفقد/يتسطح حسب إخراج GS ثم دعم text البسيط في importer.
- **gradients المتقدمة** (غير linear/radial، transform/spread/multi-stop nuances) قد تتشوه.

### 7.2 مخاطر خصائص/دقة
- الألوان/الشفافية/ blend modes قد تختلف بين EPS و SVG الناتج.
- stroke dash/line join/cap قد تُبسط.
- الخطوط قد تُستبدل إذا لم تُحوّل لمسارات.
- حجم/إحداثيات viewBox قد تختلف حسب bounding box.

### 7.3 مخاطر تشغيلية (ليست فقدان محتوى لكن تؤدي لفشل import)
- GS غير مثبت/غير قابل للتنفيذ.
- رفض صلاحية Tauri shell للمسار الكامل.
- SVG خارج fs scope (تمت معالجة جزء منها بنقل temp إلى AppData).
- timeout/ملف كبير (لا يوجد حالياً).

## 8) كيفية إضافة محرك آخر مستقبلاً دون إعادة كتابة مسار الاستيراد

### 8.1 نمط التوسعة
- إنشاء محولات إضافية بنفس الواجهة:
  - `GhostscriptEpsConverter` (الحالي)
  - `MupdfEpsConverter` (مستقبلاً، إن تم اختياره)
  - `BundledGsSidecarConverter` (مستقبلاً)
- `actions.ts` يستدعي `EpsConverterRegistry.resolve()` وليس GS مباشرة.

### 8.2 Registry/Selection مقترح
```ts
interface EpsConverterRegistry {
  register(converter: EpsConverter): void;
  list(): EpsConverter[];
  resolve(req): Promise<EpsConverter | null>; // أول محول canHandle+detect available
}
```
سياسة الاختيار:
1. محرك مُحدد من settings (إن وُجد).
2. محرك bundled متاح.
3. Ghostscript خارجي (fallback الحالي).
4. خطأ موحد مع التشخيص.

### 8.3 ما الذي يجب أن يبقى ثابتاً
- `importEpsFiles()` API العام وسلوكه العالي.
- مسار copy original EPS إلى `AppData/vector`.
- تمرير SVG الناتج إلى `importSvgText()` فقط.
- فحص `nodes.length > 0` قبل نجاح الاستيراد.
- تنظيف temp.

### 8.4 فائدة التصميم
يسمح بتغيير "محرك التحويل" (external GS / bundled sidecar / محرك آخر) دون لمس منطق UI أو SVG importer أو نموذج المستند، ويجعل اختبار المحولات ممكناً بمعزل عن واجهة التطبيق.

## الخلاصة
- التصميم المقترح ممكن مباشرة فوق الكود الحالي لأن نقطة التحويل معزولة نسبياً بالفعل (`src/eps.ts`) ونقطة الإدراج موحدة (`importSvgText`).
- أهم قرار تصميمي لـ EPS-3A: إدخال واجهة `EpsConverter` + تغليف Ghostscript الحالي دون تغيير أمره أو سلوكه.
- أهم مكاسب EPS-3A: أخطاء مصنفة، قابلية test، وتحضير timeout/cancel/progress، وإمكانية تبديل المحرك لاحقاً بلا إعادة كتابة مسار الاستيراد.

## حالة التنفيذ
- **لم يتم تنفيذ أي تغيير على ملفات التطبيق.**
- **تم إنشاء تقرير التدقيق فقط** في `PROJECT_REPORTS/`.