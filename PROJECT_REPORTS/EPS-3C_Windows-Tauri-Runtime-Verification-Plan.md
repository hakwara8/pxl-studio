# EPS-3C — Windows/Tauri Runtime Verification Plan (Read-Only)

- **التاريخ:** 2026-12-20
- **المرحلة:** EPS-3C
- **نوع العمل:** تدقيق Read-Only + إعداد إجراء تحقق يدوي (بدون تنفيذ runtime)
- **المشروع:** `C:\projects\PicLap\pxl-studio`
- **المرجع:** `PROJECT_REPORTS/EPS-3B_Converter-Adapter-Implementation.md`
- **الحالة:** **لم يتم تنفيذ تحقق runtime**. هذه خطة تحقق يدوية فقط.

## تصريح التزام
- لم يتم تعديل ملفات التطبيق.
- لم يتم تشغيل Build أو Install أو إطلاق التطبيق.
- لم يتم تنفيذ أوامر Git.
- لم يتم تغيير إعدادات Ghostscript ولم يتم تثبيت Ghostscript.
- لم يتم تعديل SVG importer / Document Model / Canvas / Layers.
- لم يتم الادعاء بأن التحقق runtime نجح.

## 1) فحص تنفيذ EPS-3B الحالي (Code Inspection)

### الملفات المفحوصة
- `src/eps.ts`
- `src/actions.ts`
- (سياق داعم للمتطلبات فقط) `src-tauri/capabilities/default.json`, `src/settings.ts`, `src/storage.ts`

### ما يؤكده الكود الحالي
- `importEpsFiles()` (`src/actions.ts`) يستخدم `getEpsConverter()` ثم `detect()` ثم `convert()` (لا يبني أوامر Ghostscript).
- المسار:
  1. يرفض غير Tauri برسالة واضحة.
  2. يكتشف المحرك عبر `converter.detect({ persist: true })`.
  3. ينسخ ملف EPS الأصلي إلى مجلد `AppData/vector` (عبر `archiveFiles/copyToVectorDir`).
  4. ينشئ SVG مؤقت داخل `getVectorDir()` باسم `.tmp-...svg`.
  5. يحول EPS عبر `converter.convert({ timeoutMs: opts.timeoutMs ?? 45_000, signal: opts.signal })`.
  6. عند النجاح يأخذ `res.svgText` ويستدعي `importSvgText()`.
  7. يرفض النجاح إذا `imported.nodes.length === 0`.
  8. ينظف temp SVG في `finally` باستخدام `removeStoredFile(svgPath)`.
- `GhostscriptEpsConverter` (`src/eps.ts`):
  - نفس Args: `-dSAFER -dBATCH -dNOPAUSE -sDEVICE=svg -sOutputFile=<svgPath> <epsPath>`.
  - نفس منطق الكشف: settings `gsPath` -> أسماء أوامر PATH -> مواقع شائعة.
  - timeout افتراضي 45s.
  - يدعم `AbortSignal`.
  - يستخدم `spawn()` ويستدعي `child.kill()` عند timeout/cancel.
  - يصنف الأخطاء (UNSUPPORTED_ENV/ENGINE_NOT_FOUND/ENGINE_PERMISSION_DENIED/CONVERSION_FAILED/TIMEOUT/CANCELED/OUTPUT_*).

## 2) متطلبات اكتشاف وتشغيل Ghostscript (المؤكدة من الكود)

### بيئة التشغيل
- يجب أن يكون التطبيق في وضع **Tauri desktop** (`isTauri()` true). في المتصفح: يفشل برسالة "يتطلب تطبيق سطح المكتب...".
- صلاحيات Tauri shell مطلوبة (موجودة حالياً كأسماء أوامر): `gswin64c`, `gswin32c`, `gs` (`src-tauri/capabilities/default.json`).

### ترتيب الاكتشاف (`detect()`)
1. `settings.gsPath` (إن وُجد): يُقبل إذا `exists(path)` أو `canRun(path)`.
2. أسماء PATH حسب المنصة:
   - Windows: `gswin64c`, `gswin32c`, `gs`
   - غير Windows: `gs`
3. مسارات شائعة:
   - Windows candidates ثابتة (Program Files / Program Files x86) + فحص مجلدات `C:\Program Files\gs` و`C:\Program Files (x86)\gs` بحثاً عن `bin\gswin64c.exe` أو `bin\gswin32c.exe`.
   - POSIX paths: `/usr/bin/gs`, `/usr/local/bin/gs`, `/opt/homebrew/bin/gs`

### متطلبات التنفيذ الفعلي
- الأمر/المسار يجب أن يكون قابلاً للتنفيذ عبر Tauri shell plugin (`Command.create(...).spawn()`).
- Ghostscript يجب أن يكتب SVG إلى مسار الإخراج المؤقت داخل `AppData/vector` (مسار AppData-scoped قابل للقراءة عبر plugin-fs).
- نجاح التحويل يعتبر صالحاً فقط إذا:
  - exit code == 0
  - ملف الإخراج موجود
  - محتوى SVG غير فارغ
  - المحتوى يبدو SVG (`<svg ...>`)

### ملاحظة مهمة (تقييد حالي)
- allowlist shell الحالي بالأسماء (`gswin64c/gswin32c/gs`) وليس sidecar/path rule. الكود يحاول fallback من المسار الكامل إلى basename؛ لذلك المسار الكامل المكوّن قد يفشل إذا لم يكن basename مسموحاً/قابلاً للتشغيل.

## 3) خطوات يدوية دقيقة لاختبار EPS حقيقي (Windows Desktop/Tauri)

> لا تنفذ هذه الخطوات من هنا. هذه تعليمات للمستخدم على جهاز Windows مع تطبيق Desktop.

### المتطلبات المسبقة
- جهاز Windows مع build Desktop/Tauri من المشروع (لا يُبنى/يُثبت بواسطة هذا التدقيق).
- Ghostscript مثبت مسبقاً على الجهاز (أحد التالي):
  - `gswin64c.exe` متاح في PATH، أو
  - `gswin32c.exe` متاح في PATH، أو
  - تثبيت قياسي تحت `C:\Program Files\gs\...` أو `C:\Program Files (x86)\gs\...`.
- ملف EPS اختبار معروف (يفضل ملف بسيط يحتوي vector واضح: مستطيل/نص محول لمسار).
- معرفة مجلد بيانات التطبيق (AppData) الخاص بـ Naqsh/PXL Studio (حيث `AppData/vector` المدار).

### الإجراء اليدوي
1. افتح تطبيق Naqsh Desktop (Tauri) على Windows.
2. (اختياري تشخيصي) افتح Settings > Vectors وتحقق من حالة Ghostscript المعروضة (إن كانت الواجهة تعرضها) أو اضغط زر اكتشاف Ghostscript.
3. من القائمة: `File > Import EPS...` (أو زر استيراد EPS في تبويب Vectors).
4. اختر ملف EPS بسيط.
5. انتظر حتى تظهر Toast نتيجة الاستيراد.
6. تحقق من لوحة Layers:
   - تظهر مجموعة/طبقة import جديدة تحتوي عناصر.
7. تحقق من Canvas:
   - الرسم الظاهر يطابق محتوى EPS المتوقع تقريباً (موضع/حجم/شكل).
8. كرر الاختبار بملف EPS ثانٍ أكثر تعقيداً (إن توفر).
9. أعد تشغيل التطبيق ثم استورد نفس الملف مرة أخرى للتأكد من عدم وجود آثار temp قديمة تسبب التباساً (اختبار نظافة).

### اختبار SVG Regression (يدوي)
1. من `File > Open/Import` أو نفس آلية الاستيراد اختر ملف `.svg` معروف كان يعمل سابقاً.
2. تأكد أن SVG يظهر في Canvas ويظهر كطبقة/عناصر في Layers كما السابق.

## 4) كيفية التحقق من كل معيار

### A) نجاح تحويل EPS
**الإجراء:** استيراد EPS صالح على Desktop مع GS متاح.
**النتيجة المتوقعة:**
- Toast نجاح مثل: `تم استيراد 1 ملف EPS ✓`.
- لا توجد Toast خطأ.
- (تشخيصياً) لا يظهر خطأ في console عن `EPS import failed`.

### B) ظهور العناصر في Layers وCanvas
**الإجراء:** بعد الاستيراد الناجح.
**النتيجة المتوقعة:**
- Layers: يظهر node/group جديد (عادة باسم الملف المستورد) مع عناصر داخلية.
- Canvas: يظهر المحتوى فعلياً.
- عدد العناصر المستوردة > 0 (ضمنياً لأن الكود يرفض nodes.length==0).

### C) لا يتم إنشاء Group فارغ عند الفشل
**الإجراء:** تكرار حالة فشل (مثلاً GS غير موجود/مسار خاطئ، أو ملف EPS تالف) على Desktop.
**النتيجة المتوقعة:**
- تظهر رسالة خطأ واضحة.
- لا تزداد Layers بعنصر import فارغ جديد متعلق بالمحاولة الفاشلة.
- ملاحظة من الكود: المسار يرمي خطأ قبل/بدون إدراج ناجح؛ وفحص `nodes.length === 0` يحدث قبل نجاح الاستيراد.

### D) تنظيف ملفات SVG المؤقتة
**الإجراء:**
1. افتح مجلد `AppData/vector` الخاص بالتطبيق قبل الاستيراد ولاحظ المحتوى.
2. نفّذ استيراد EPS ناجح.
3. نفّذ استيراد EPS فاشل.
4. افحص المجلد بعد كل حالة.
**النتيجة المتوقعة:**
- قد يظهر ملف EPS الأصلي المنسوخ (سلوك مقصود).
- لا يبقى أي ملف temp بصيغة `.tmp-...svg` بعد انتهاء العملية (نجاح أو فشل).
- الكود يحاول `removeStoredFile(svgPath)` في `finally`.

### E) استيراد SVG العادي ما زال يعمل
**الإجراء:** استيراد SVG معروف.
**النتيجة المتوقعة:**
- نفس السلوك السابق: ظهور عناصر SVG في Layers/Canvas.
- لا أثر لتغييرات EPS على SVG path.

## 5) ما الذي يمكن اختباره يدوياً (timeout/cancellation) وما الذي يحتاج instrumentation

### يمكن اختباره يدوياً (محدود)
- **Timeout (غير مباشر/صعب التحكم):** فقط إذا توفر ملف EPS كبير جداً أو حالة تجعل Ghostscript يستغرق >45s. 
  - المتوقع عند حدوثه: خطأ `انتهت مهلة تحويل EPS (45s)` ولا إدراج عناصر ولا بقاء temp SVG.
  - **لكن** يصعب إعادة إنتاجه بشكل موثوق بدون ملف مناسب.
- **إلغاء (غير متاح حالياً عبر UI):** لا يوجد زر إلغاء في واجهة الاستيراد الحالية. `AbortSignal` مدعوم في الكود (`importEpsFiles` يقبل `signal`، والمحول يقتل العملية)، لكن لا يوجد مسار UI لتمريره.

### يحتاج instrumentation / كود اختبار مؤقت (غير منفذ هنا)
- زر Cancel فعلي في UI أو hook DevTools لاستدعاء `importEpsFiles` مع `AbortController`.
- تسجيل/عرض diagnostics (exitCode/stderr/timedOut/canceled) للمستخدم/المطور.
- عدّاد زمني/telemetry للتحقق أن `child.kill()` تم فعلاً على العملية.
- اختبار آلي Tauri integration (تشغيل app حقيقي) للتحقق من kill + cleanup على Windows.

## 6) عيوب/مخاطر مُلاحظة (للتقرير فقط، بدون تنفيذ)
- **لا يوجد مسار UI لإلغاء الاستيراد** رغم دعم AbortSignal في الكود (قابلية تحقق يدوي محدودة).
- **timeout ثابت 45s** بدون إعداد UI (قد يكون قصيراً/طويلاً لبعض الملفات).
- **اعتماد على أسماء أوامر shell المسموح بها** قد يجعل مسار GS الكامل المكوّن غير قابل للتنفيذ في بعض الحالات (يعتمد على fallback basename).
- **إشارة cleanup**: الكود ينظف temp SVG في `finally` لكن الفشل في الحذف نفسه يُبتلع بصمت (`catch {}`)؛ التحقق اليدوي مطلوب.

## 7) الأوامر/الفحوصات اليدوية المقترحة (للمستخدم على Windows)

### أوامر تشخيص بيئة (PowerShell) — قبل الاختبار
```powershell
# تحقق من وجود Ghostscript في PATH
Get-Command gswin64c -ErrorAction SilentlyContinue | Select-Object Source
Get-Command gswin32c -ErrorAction SilentlyContinue | Select-Object Source
Get-Command gs -ErrorAction SilentlyContinue | Select-Object Source

# تحقق من نسخة Ghostscript (إذا وُجد)
& gswin64c --version
```
**المتوقع:** ظهور مسار/إصدار لأحد الأوامر. إذا لم يظهر شيء، قد ينجح الكشف فقط عبر المسارات الشائعة الثابتة.

### فحص تنظيف temp SVG بعد كل محاولة استيراد
```powershell
# استبدل <APPDATA_PATH> بمسار بيانات تطبيق Naqsh الفعلي
Get-ChildItem "<APPDATA_PATH>\AppData\vector" -Force | Where-Object { $_.Name -like '.tmp-*.svg' }
```
**المتوقع:** لا توجد نتائج بعد اكتمال الاستيراد (نجاحاً أو فشلاً).

### فحص حفظ الأصل المُدار
```powershell
Get-ChildItem "<APPDATA_PATH>\AppData\vector" -Force | Select-Object Name, Length, LastWriteTime
```
**المتوقع:** وجود ملف `.eps` الأصلي المنسوخ (سلوك مقصود).

## 8) القيود غير المُتحقق منها (صريحة)
- لم يتم التحقق runtime على Windows Desktop/Tauri في هذا التدقيق.
- لم يتم التحقق من نجاح تحويل EPS حقيقي بواسطة Ghostscript مثبت.
- لم يتم التحقق من ظهور عناصر EPS فعلياً على Canvas/Layers في التطبيق المثبت.
- لم يتم التحقق من سلوك kill الحقيقي عند timeout/cancel.
- لم يتم التحقق من تنظيف temp فعلياً على نظام ملفات Windows داخل تطبيق Tauri.
- لم يتم التحقق من تأثير ملفات EPS معقدة (text/gradients/masks/images) على fidelity.

## الخلاصة
الكود الحالي (EPS-3B) يحتوي على المسار المنطقي المطلوب للتحقق اليدوي: كشف GS، تحويل عبر adapter، timeout 45s، دعم AbortSignal+kill، فحص SVG/عدد العقد، ومنع نجاح الإدراج الفارغ، وتنظيف temp في `finally`. لكن **نجاح runtime على Windows Desktop/Tauri لم يُتحقق** ضمن هذا التدقيق.