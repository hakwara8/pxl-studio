# EPS-3B Final Commit Scope Review (Read-Only)

- **التاريخ:** 2026-12-20
- **المرحلة:** EPS-3B Final Commit Scope Review
- **نوع العمل:** تدقيق Git/كود Read-Only (لا stage/commit/push/reset/checkout/stash، لا تعديل ملفات)
- **المشروع:** `C:\projects\PicLap\pxl-studio`

## تصريح
لم يتم تنفيذ أي عملية Git مُعدِّلة. لم يتم تعديل/إنشاء/حذف أي ملف مشروع. لم يتم تشغيل Build/Installer. تم إنشاء هذا التقرير فقط داخل `PROJECT_REPORTS/`.

## الأدلة المفحوصة
- `git status --short`, `git diff --stat`, `git diff --name-only`, `git status -sb`, `git rev-list --left-right --count origin/main...HEAD`
- `git show --unified=5 984965f -- src-tauri/capabilities/default.json src/actions.ts src/eps.ts src/svgio.ts`
- `git show --unified=5 6db7979 -- src-tauri/capabilities/default.json src/actions.ts src/eps.ts src/svgio.ts`
- الكود الحالي: `src/eps.ts`, `src/actions.ts`, `src-tauri/capabilities/default.json`, `src/svgio.ts`
- سياق مصرف Tauri shell: `node_modules/@tauri-apps/plugin-shell/dist-js/index.d.ts` (للتأكد من spawn/execute/kill)

## سياق Git الحاسم
- الفرع: `main`، متزامن مع `origin/main` (`0 ahead / 0 behind`).
- آخر commits:
  - `984965f` = **Revert** لـ `6db7979` ("Brushes, ornaments, EPS and CSH support, SVG fix")
  - `6db7979` غيّر مجموعة واسعة من الملفات (بما فيها capabilities/actions/svgio) وأزال صلاحيات shell/FS عديدة.
- التعديلات المحلية الحالية كلها **غير ملتزمة** فوق `984965f`.

**الاستنتاج:** جزءاً من التعديلات المحلية يعيد/يحافظ على إصلاحات ضرورية كانت موجودة قبل/حول revert، وليس كلها "ميزة EPS-3B فقط". لذلك يجب الفصل حسب الضرورة التقنية لا حسب اسم المرحلة فقط.

## 1) العلاقة بين الملفات الأربعة

### `src/eps.ts`
- يحتوي تنفيذ EPS الحالي (Ghostscript detect/run/convert) بعد EPS-3B refactor:
  - `GhostscriptEpsConverter` + واجهة `EpsConverter`.
  - `detect()` بنفس ترتيب الاكتشاف (settings gsPath -> PATH names -> common locations).
  - `convert()` بنفس args: `-dSAFER -dBATCH -dNOPAUSE -sDEVICE=svg -sOutputFile=... input.eps`.
  - تنفيذ عبر `Command.create().spawn()` مع timeout 45s + cancellation (`AbortSignal`) + `child.kill()`.
  - قراءة SVG والتحقق (موجود/غير فارغ/يشبه SVG) وإرجاع `svgText`.
- يعتمد على صلاحيات Tauri shell للأوامر المسموح بها (gswin64c/gswin32c/gs).

### `src/actions.ts`
- ينسق استيراد EPS: نسخ EPS إلى مجلد AppData vector، إنشاء temp SVG داخل `getVectorDir()` (AppData-scoped)، استدعاء converter، ثم `importSvgText()`.
- يحتوي قيدين مهمين:
  - لا نجاح إذا `imported.nodes.length === 0`.
  - تنظيف temp SVG في `finally`.
- يعتمد على `src/eps.ts` (converter API) و`src/storage.ts`/`src/fileio.ts` و`importSVG()`.

### `src-tauri/capabilities/default.json`
- يمنح صلاحيات FS/shell/opener المطلوبة لتشغيل desktop/Tauri.
- الجزء الخاص بـ Ghostscript:
  - يسمح `shell:allow-spawn` (عام plugin permission).
  - يسمح `shell:allow-execute` لثلاثة أسماء أوامر فقط: `gswin64c`, `gswin32c`, `gs` مع `args: true`.
- التعديل المحلي الحالي يحذف تكرار `shell:allow-execute` ويحذف `exec-sh` (غير مستخدم).

### `src/svgio.ts`
- مسؤول عن SVG import/export.
- التعديل المحلي الحالي (مقارنة بـ HEAD/984965f):
  1. يعيد RTL regex إلى `[\u0590-\u08FF]`.
  2. يزيل `visibility:hidden` من mount المؤقت ويضيف تعليق التحذير ويستخدم `pointer-events:none` فقط.
- هذا مؤثر على SVG import عموماً، بما فيه SVG الناتج من تحويل EPS.

## 2) الإجابات الدقيقة المطلوبة

### Q1: هل `default.json` الحالي (بعد التعديل المحلي) ضروري لتشغيل Ghostscript عبر Tauri Shell؟
**نعم، الجزء الخاص بـ shell/GS ضروري.**
- الكود يستدعي Tauri shell plugin (`Command.create/execute/spawn`) في `src/eps.ts`.
- بدون `shell:allow-execute` للأسماء `gswin64c/gswin32c/gs` قد يُرفض تنفيذ الأمر.
- بدون `shell:allow-spawn` قد تُرفض عملية spawn المستخدمة في التحويل.

### Q2: هل استبعاد تعديلاته قد يعطل EPS import؟
**استبعاد التعديل المحلي الحالي نفسه (cleanup) غالباً لن يعطل EPS import؛ لكن استبعاد/إرجاع صلاحيات GS بشكل خاطئ سيعطل EPS import.**
- التعديل المحلي الحالي على الملف هو تنظيف فقط: حذف duplicate `shell:allow-execute` وحذف `exec-sh`. هذا غير مطلوب وظيفياً على الأرجح.
- لكن الملف ككل يحتوي صلاحيات GS المطلوبة؛ أي تغيير لاحق يحذف صلاحيات GS أو يسمح بشكل غير مطابق سيعطل الاستيراد.
- المخاطرة العملية: الملف حالياً "modified" لذلك قراره في staging يؤثر على ما سيدخل commit.

### Q3: هل تغييرات `src/actions.ts` الخاصة بـ EPS-1 لازمة لكي يعمل تنفيذ EPS-3B بصورة صحيحة؟
**نعم.**
- EPS-3B يعتمد على نفس مسار `importEpsFiles()` الذي أُصلح في EPS-1 ليستخدم temp SVG داخل AppData (`getVectorDir()`) بدلاً من `appCacheDir()`، وليقرأ/ينظف من مسار AppData-scoped.
- بدون هذا الإصلاح تعود مشكلة handoff (fs scope/read-back) التي كانت سبب فشل EPS pipeline قبل الإدراج.
- أيضاً تنظيف `finally` وفحص `nodes.length > 0` لازمان لسلوك الأمان المطلوب.

### Q4: هل يمكن اعتماد `src/actions.ts` الحالي كاملاً دون فقدان أي وظيفة سابقة؟
**على الأرجح نعم من منظور EPS pipeline، لكن هناك مخاطرة نطاق تاريخي.**
- الكود الحالي يحافظ على واجهات الاستيراد العامة (`importEpsFiles/importEpsDialog/openFile`) ويضيف فقط `signal/timeoutMs` اختياريين.
- لا يوجد حذف واضح لوظائف سابقة داخل هذا الملف مقارنة بالنسخة المستعادة في HEAD.
- لكن بما أن HEAD نفسه ناتج عن revert واسع (`984965f`) لالتزام كبير (`6db7979`)، فإن "عدم فقدان وظيفة سابقة" يعتمد على ما يعتبره الفريق baseline الصحيح. تقنياً، `actions.ts` الحالي هو الأنسب لتشغيل EPS-1/3B.

### Q5: هل تعديل `src/svgio.ts` ضروري لاستيراد EPS المحول إلى SVG، أم إصلاح مستقل يجب إبقاؤه خارج التحديث؟
**هو إصلاح SVG عام لكنه ضروري عملياً لرؤية نتائج SVG (بما فيها EPS->SVG)؛ مع ذلك يخلط نطاق "EPS-3B فقط".**
- السبب: EPS pipeline ينتهي بـ `importSvgText()` -> `importSVG()`. إذا بقي `visibility:hidden` في mount المؤقت (كما في HEAD بعد revert)، فقد تُنشأ العقد بخاصية مخفية موروثة (وهذا كان bug موثق سابقاً).
- لذلك ليس "ميزة EPS خاصة"، لكنه يؤثر مباشرة على ظهور ناتج EPS بعد التحويل.
- جزء تغيير regex RTL داخل نفس الملف غير متعلق بـ EPS.

## 3) مراجعة آخر commits (984965f, 6db7979)

### `6db7979`
- Commit واسع بعنوان "Brushes, ornaments, EPS and CSH support, SVG fix".
- عدّل ملفات كثيرة (20 ملفاً حسب name-status).
- غيّر `default.json` بشكل كبير (أزال shell GS وFS/store/opener permissions كثيرة).
- غيّر `actions.ts` و`svgio.ts` وغيرهما.

### `984965f` (HEAD)
- Revert صريح لـ `6db7979`.
- أعاد `default.json` إلى حالة تتضمن shell permissions لـ GS (لكن مع duplicate `shell:allow-execute` و`exec-sh`).
- أعاد `actions.ts` إلى نسخة EPS/GS (قبل refactor EPS-3B المحلي الحالي).
- أعاد `svgio.ts` إلى حالة تتضمن `visibility:hidden` وتزيل `use` handling الذي كان في 6db7979.

### تفسير التغييرات المحلية الحالية
- **ليست إعادة عمياء لكل 6db7979.**
- هي مزيج:
  - إصلاح/تنظيف فوق baseline المستعاد بـ 984965f (`default.json` cleanup, EPS-1 actions fixes, EPS-3B refactor, svgio visibility fix).
  - بعض أجزاء svgio تمثل تراجعاً عن أثر جانبي من revert (visibility:hidden) وليس إضافة ميزة جديدة.
- لا يوجد دليل من git وحده أن هذه التغييرات "متعمدة الإزالة" من المالك باستثناء أن revert تم دفعه. لذلك القرار يحتاج intent: هل baseline المطلوب هو 984965f كما هو، أم إصلاح EPS/SVG فوقه؟

## 4) صلاحيات Tauri Shell الفعلية واستدعاءات spawn()

### الاستدعاءات الفعلية (من الكود الحالي)
- `src/eps.ts` يستخدم:
  - `shell.Command.create(...)`
  - `cmd.execute()` (في `runCommand()` لمسار canRun/detect)
  - `cmd.spawn()` + `child.kill()` + events (`close/error/stdout/stderr`) في `runCommandWithControl()` لمسار التحويل.

### الصلاحيات المصرح بها (default.json الحالي في working copy)
- `shell:allow-spawn`
- `shell:allow-execute` scoped للأسماء:
  - `gswin64c`
  - `gswin32c`
  - `gs`

### مطابقة الاستدعاء/الصلاحية
- الأسماء المسموحة تطابق مرشحات الكود (`commandCandidates()` تنتج basename candidates).
- التحويل يستخدم `spawn()` وهذا يتطلب spawn permission؛ الإذن موجود.
- الكشف يستخدم `execute()`؛ إذن execute للأسماء موجود.
- إزالة `exec-sh` من التعديل المحلي آمنة تقنياً لأن الكود لا يستدعي `sh`.
- تكرار `shell:allow-execute` في HEAD كان زائداً؛ إزالته في التعديل المحلي تنظيف غير ضار.

## 5) القائمة النهائية (REQUIRED / OPTIONAL / EXCLUDE)

## REQUIRED (لتحديث EPS-1/3B يعمل بشكل صحيح ويظهر الناتج)
1. `src/eps.ts`
   - سبب: تنفيذ EPS-3B adapter + نفس أوامر GS + timeout/cancel/kill + تصنيف أخطاء + إرجاع `svgText`.
2. `src/actions.ts`
   - سبب: wiring للمحول + استخدام temp SVG داخل AppData (إصلاح EPS-1 الحاسم) + cleanup finally + منع نجاح nodes.length==0.
3. `src-tauri/capabilities/default.json`
   - سبب (المحتوى): يجب أن يبقى متضمناً صلاحيات shell لـ `gswin64c/gswin32c/gs` و`shell:allow-spawn` (ضروري للتنفيذ عبر Tauri).
   - ملاحظة: التعديل المحلي الحالي على هذا الملف هو "تنظيف فقط" وليس شرطاً وظيفياً؛ لكن استبعاده يترك working change غير مفسر. إن كان الهدف commit نظيف minimal، يمكن استبعاده *فقط إذا* قبلت بقاء تعديل محلي غير ملتزم. وظيفياً الإصدار الموجود في HEAD يحتوي GS permissions أيضاً.

## OPTIONAL (غير ضروري لتشغيل EPS، لكنه إصلاح/حوكمة مفيد)
1. `tests/eps-converter.mjs`
   - سبب: يغطي حالات EPS-3B المطلوبة آلياً (browser-mocked). غير مطلوب runtime للمستخدم النهائي.
2. `PROJECT_REPORTS/EPS-3B_Converter-Adapter-Implementation.md`
   - سبب: توثيق المرحلة.
3. `PROJECT_REPORTS/EPS-3B_Final-Commit-Scope-Review.md` (هذا التقرير) بعد إنشائه
   - سبب: توثيق قرار النطاق.

## EXCLUDE (لا يجب إدخالها في هذا التحديث)
1. `src/svgio.ts`
   - سبب الاستبعاد من *تحديث EPS-3B*: ليس EPS-1/3B مباشرة ويخلط النطاق (يتضمن أيضاً regex RTL غير متعلق).
   - **تحذير مهم:** HEAD يعيد `visibility:hidden` الذي يكسر ظهور SVG المستورد (بما فيه EPS->SVG). لذلك استبعاده من commit يعني بقاء هذا bug في النسخة الملتزمة/المدفوعة. هذا تعارض نطاق مقابل صحة سلوك.
2. `PROJECT_REPORTS/EPS-2_Architecture-Audit.md`
   - مرحلة مختلفة.
3. `PROJECT_REPORTS/EPS-3A_Converter-Adapter-Design-Audit.md`
   - مرحلة مختلفة.
4. `PROJECT_REPORTS/EPS-3C_Windows-Tauri-Runtime-Verification-Plan.md`
   - مرحلة لاحقة.

## 6) اسم Commit مقترح (دقيق)
- إذا تم اعتماد المجموعة التقنية المطلوبة فقط (`src/eps.ts`, `src/actions.ts`, وربما `default.json` كما هو فعلياً):
  - `fix(eps): route imports through converter with appdata handoff`
- إذا تم تضمين svgio visibility fix أيضاً (أدق للواقع لكن أوسع نطاقاً):
  - `fix(eps/svg): stabilize EPS converter flow and SVG import visibility`

**الأدق حسب طلبك (EPS-1 + EPS-3B بدون SVG غير مرتبط قدر الإمكان):** الأول، مع التنبيه أن استبعاد `src/svgio.ts` يترك مشكلة visibility في baseline الملتزم.

## المخاطر المتبقية
1. **`src/actions.ts` مختلط EPS-1 + EPS-3B** (لا يمكن فصلهما بدون staging انتقائي؛ staging/commit ممنوع هنا).
2. **`src/svgio.ts` مستبعد نطاقياً لكنه مهم لظهور SVG/EPS-converted SVG** لأن HEAD يحتوي `visibility:hidden` mount bug.
3. **لم يتم تحقق runtime على Windows/Tauri مثبت مع Ghostscript فعلي** (نجاح التحويل/kill/cleanup الفعلي غير مؤكد).
4. صلاحيات shell تعتمد على أسماء الأوامر؛ مسار GS كامل قد يحتاج fallback basename (موجود في الكود) وقد يفشل إذا basename غير موجود في PATH.
5. لا يوجد UI cancel رغم دعم AbortSignal.
6. لا يوجد اختبار آلي حقيقي لعملية kill في Tauri runtime.

## النتيجة التقنية النهائية
- جاهزية **الكود المحلي** لـ EPS-1/3B: **جيدة منطقياً** (TS PASS سابقاً، 16/16 PASS في اختبار mock).
- جاهزية **commit/push كنطاق EPS-3B فقط**: **غير جاهزة بشكل نظيف 100%** بسبب خلط النطاق في `actions.ts` وتعارض `svgio.ts` (ضروري للسلوك لكنه خارج اسم النطاق).

## هل أصبح التحديث جاهزاً للـ Stage وCommit وPush؟
**لا (ليس كنطاق EPS-3B فقط نظيف).**
- إذا كان المطلوب "دفع الإصلاحات الضرورية لعمل EPS فعلياً" حتى مع اتساع طفيف للنطاق: يمكن اعتباره جاهزاً تقنياً بعد قرار صريح بشأن `src/svgio.ts` و`default.json`، لكن هذا يتطلب عملية Git مُعدِّلة (لم تُنفذ).
- التوصية الآمنة: قبل أي push، اتخذ قراراً صريحاً واحداً:
  1. Commit تقني minimal لإصلاح EPS: `src/eps.ts` + `src/actions.ts` (+ قبول أن svgio bug يبقى ملتزماً)، أو
  2. Commit إصلاح EPS+SVG visibility: يضيف `src/svgio.ts` مع تسمية تعكس ذلك.

(لم يتم تنفيذ أي Stage/Commit/Push.)
