# GIT Pre-Push Audit — EPS-3B (Read-Only)

- **التاريخ:** 2026-12-20
- **المرحلة:** EPS-3B (Pre-Push Audit)
- **نوع العمل:** تدقيق Git Read-Only (بدون stage/commit/push/reset/checkout/تعديل ملفات)
- **المشروع:** `C:\projects\PicLap\pxl-studio`

## تصريح
لم يتم تنفيذ أي أوامر Git مُعدِّلة (لا stage، لا commit، لا push، لا reset، لا checkout). لم يتم تعديل أي ملف.

## 1) الأوامر المطلوبة ونتائجها

### `git status --short`
```
 M src-tauri/capabilities/default.json
 M src/actions.ts
 M src/eps.ts
 M src/svgio.ts
?? PROJECT_REPORTS/
?? tests/eps-converter.mjs
```

### `git diff --stat`
```
 src-tauri/capabilities/default.json |   4 +-
 src/actions.ts                      |  54 ++++--
 src/eps.ts                          | 356 +++++++++++++++++++++++++++++-------
 src/svgio.ts                        |   9 +-
 4 files changed, 333 insertions(+), 90 deletions(-)
```

### `git diff --name-only`
```
src-tauri/capabilities/default.json
src/actions.ts
src/eps.ts
src/svgio.ts
```

### `git diff` (tracked modified files)
تمت مراجعته بالكامل (`--unified=5` للملفات الأربعة). ملخص التغييرات:
- `src-tauri/capabilities/default.json`: إزالة `shell:allow-execute` المكرر وإزالة إدخال `exec-sh`.
- `src/actions.ts`: تحويل مسار temp SVG إلى `getVectorDir()` (AppData-scoped) + تنظيف في `finally` + refactor `importEpsFiles()` ليستخدم `getEpsConverter()`/واجهة المحول + timeout 45s + تمرير signal.
- `src/eps.ts`: إعادة بناء الملف كطبقة adapter (`EpsConverter`, `GhostscriptEpsConverter`, أخطاء مصنفة، spawn+timeout+cancel+kill، تحقق SVG، wrappers توافقية).
- `src/svgio.ts`: إصلاح regex RTL (`[\u0590-\u08FF]`) + إزالة `visibility:hidden` من mount المؤقت لاستيراد SVG + تعليق توضيحي + newline EOF.

### فرع/حالة التزامن
- `git branch --show-current`: `main`
- `git status -sb`: `## main...origin/main`
- upstream: `origin/main`
- `git rev-list --left-right --count origin/main...HEAD`: `0 0` (ليس ahead/behind)

### سجل حديث (سياق مهم)
```
984965f (HEAD -> main, origin/main) Revert "Brushes, ornaments, EPS and CSH support, SVG fix"
6db7979 Brushes, ornaments, EPS and CSH support, SVG fix
3a0237b update package-lock.json for @tauri-apps/plugin-shell
4ce254e add EPS import via Ghostscript, vector folder, and settings
b385eaa add ornaments library, unified import buttons, and update tests
```

## 2) الملفات غير المتعقبة المطلوبة للفحص

### موجودة
- `tests/eps-converter.mjs` — موجود (untracked).
- `PROJECT_REPORTS/EPS-3B_Converter-Adapter-Implementation.md` — موجود (untracked).
- `PROJECT_REPORTS/EPS-3C_Windows-Tauri-Runtime-Verification-Plan.md` — موجود (untracked).

### محتويات `PROJECT_REPORTS/` (غير متعقب بالكامل)
- `EPS-2_Architecture-Audit.md` (21456 bytes)
- `EPS-3A_Converter-Adapter-Design-Audit.md` (21596 bytes)
- `EPS-3B_Converter-Adapter-Implementation.md` (7877 bytes)
- `EPS-3C_Windows-Tauri-Runtime-Verification-Plan.md` (13712 bytes)

## 3) التحقق من وجود تغييرات EPS-3B محلياً

### مؤكد موجود محلياً (EPS-3B)
- `src/eps.ts`: يحتوي واجهة `EpsConverter` + `GhostscriptEpsConverter` + أخطاء مصنفة + timeout/cancel/spawn/kill + `getEpsConverter()` + wrappers.
- `src/actions.ts`: يستخدم `getEpsConverter()` ويستدعي `converter.detect/convert` مع `timeoutMs ?? 45_000` و`signal`; يحافظ على فحص `nodes.length > 0` وتنظيف temp في `finally`.
- `tests/eps-converter.mjs`: موجود ويغطي حالات adapter المطلوبة.
- `PROJECT_REPORTS/EPS-3B_Converter-Adapter-Implementation.md`: موجود.

## 4) تعديلات غير مرتبطة / مختلطة / تحتاج قرار

### A) `src-tauri/capabilities/default.json` (tracked, modified) — **غير EPS-3B**
- التغيير يطابق إصلاح EPS-1 (تنظيف صلاحيات shell). ليس ضمن نطاق EPS-3B.
- خطورة الالتقاط الخاطئ: منخفضة تقنياً، لكنه خلط نطاق.

### B) `src/svgio.ts` (tracked, modified) — **غير EPS-3B ومختلط الحساسية**
- يحتوي إصلاح SVG visibility mount (مهم، سابق) + تغيير regex RTL.
- كلاهما ليس من EPS-3B.
- الملف مذكور في تاريخ commits الأخيرة (touch/revert context)، لذلك إدخاله في commit EPS-3B يخلط النطاق.

### C) `src/actions.ts` (tracked, modified) — **مختلط EPS-1 + EPS-3B**
- يحتوي تغييرات EPS-1 (temp path إلى `getVectorDir()`/AppData + cleanup finally) وتغييرات EPS-3B (converter adapter wiring).
- لا يمكن فصلها بدقة بدون تعديل/unstage انتقائي (ممنوع في هذا التدقيق). هذا خطر نطاق إذا أُريد commit "EPS-3B فقط".

### D) `src/eps.ts` (tracked, modified) — **أساساً EPS-3B لكنه مبني فوق حالة EPS-1 الحالية**
- التغيير نفسه EPS-3B، لكن الملف كان أيضاً جزءاً من EPS pipeline السابق. commit سيحمل النسخة النهائية الحالية (وهذا مقبول إذا كان القصد تضمين EPS-3B).

### E) ملفات غير متعقبة
- `tests/eps-converter.mjs`: اختبار EPS-3B (ضروري/مرتبط).
- `PROJECT_REPORTS/EPS-2...` و`EPS-3A...`: تقارير مراحل سابقة (مرتبطة بالحوكمة لكن ليست EPS-3B code).
- `PROJECT_REPORTS/EPS-3C...`: خطة تحقق لاحقة (ليست EPS-3B implementation).

## 5) فحص ملفات مؤقتة / build outputs / أسرار

- لم تظهر ملفات build outputs (`dist/`, `src-tauri/target/`, APK, MSI, EXE) في `git status --short`.
- لم تظهر ملفات `.env` أو أسماء ملفات سرية واضحة في جذر المشروع.
- مراجعة diff للملفات الأربعة لم تُظهر tokens/keys/credentials؛ التغييرات كود/تعليقات/نصوص UI فقط.
- يوجد تحذير LF/CRLF فقط على `src/eps.ts` (ليس سراً ولا تغيير وظيفي).

## 6) المخاطر قبل الدفع

1. **خلط نطاق commits:** التغييرات الحالية ليست EPS-3B نقياً (تشمل svgio + tauri capabilities + أجزاء EPS-1 داخل actions).
2. **حالة تاريخ الفرع مربكة محلياً:** HEAD يساوي origin/main لكنه يتضمن revert commit حديث (`984965f`) يمس ملفات واسعة؛ التعديلات المحلية الحالية قد تعيد/تعدل سلوكاً سابقاً بطريقة غير معزولة.
3. **تقارير PROJECT_REPORTS كلها untracked:** دفعها معاً يخلط EPS-2/3A/3B/3C في commit واحد إن لم يتم اختيارها بعناية.
4. **لا يوجد تحقق runtime Desktop/Tauri فعلي** لـ EPS-3B (مذكور في تقرير EPS-3B/3C).

## 7) القائمة الدقيقة للملفات التي ينبغي تضمينها في commit EPS-3B (الموصى بها)

### يجب تضمينها (إذا كان الهدف commit EPS-3B فقط)
- `src/eps.ts` — تنفيذ adapter/converter (جوهر EPS-3B).
- `src/actions.ts` — ربط الاستيراد بواجهة المحول + منع إدراج فارغ + cleanup/timeout wiring (EPS-3B موجود داخله، لكن **ملاحظة خلط النطاق أدناه**).
- `tests/eps-converter.mjs` — اختبار EPS-3B المطلوب.
- `PROJECT_REPORTS/EPS-3B_Converter-Adapter-Implementation.md` — تقرير المرحلة المطلوب.

### يجب استبعادها من commit EPS-3B
- `src-tauri/capabilities/default.json` — تغيير EPS-1/صلاحيات shell، ليس EPS-3B.
- `src/svgio.ts` — إصلاح SVG visibility/RTL سابق، ليس EPS-3B.
- `PROJECT_REPORTS/EPS-2_Architecture-Audit.md` — مرحلة مختلفة.
- `PROJECT_REPORTS/EPS-3A_Converter-Adapter-Design-Audit.md` — مرحلة مختلفة.
- `PROJECT_REPORTS/EPS-3C_Windows-Tauri-Runtime-Verification-Plan.md` — مرحلة لاحقة (verification plan)، ليست تنفيذ EPS-3B.

## 8) ملاحظة حاسمة (Blocker للتسمية "EPS-3B only")
لا يمكن حالياً إنشاء commit نظيف "EPS-3B فقط" بدون قرار حول الملفات المختلطة:
- `src/actions.ts` يحتوي تغييرات EPS-1 وEPS-3B معاً في نفس الملف.
- `src/svgio.ts` و`src-tauri/capabilities/default.json` معدلان محلياً لكنهما خارج نطاق EPS-3B.

**الخيار الآمن (بدون تعديل ملفات):** عدم الدفع الآن حتى يُحدد المستخدم هل يريد:
1) commit نطاقي EPS-3B (يتطلب فصل انتقائي لاحقاً)، أو  
2) commit أوسع يشمل EPS-1 fixes + EPS-3B + تقارير مختارة (بتسمية أدق).

## النتيجة النهائية
- حالة git: `main` متزامن مع `origin/main` (0 ahead / 0 behind) مع تعديلات محلية غير ملتزمة.
- تغييرات EPS-3B موجودة محلياً ومؤكدة.
- توجد تعديلات غير مرتبطة/مختلطة تمنع push نظيف بعنوان EPS-3B فقط دون مخاطرة خلط النطاق.