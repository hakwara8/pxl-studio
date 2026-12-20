# EPS-3D — SVG Visibility Isolation Audit (Read-Only)

- **التاريخ:** 2026-12-20
- **المرحلة:** EPS-3D
- **نوع العمل:** تدقيق Read-Only (عزل تغييرات `src/svgio.ts`)
- **المشروع:** `C:\projects\PicLap\pxl-studio`
- **المرجع:** `PROJECT_REPORTS/EPS-3B_Final-Commit-Scope-Review.md`

## تصريح
لم يتم تعديل أي ملف. لم يتم تنفيذ Stage/Commit/Push أو أي عملية Git مُعدِّلة. تم إنشاء هذا التقرير فقط داخل `PROJECT_REPORTS/`.

## الهدف
تحديد إمكانية عزل إصلاح إزالة `visibility:hidden` في `src/svgio.ts` عن تغيير RTL regex، مع مراجعة تاريخ commit `6db7979` و`984965f`.

## الأدلة المفحوصة
- `git diff --unified=8 -- src/svgio.ts` (التعديل المحلي الحالي غير الملتزم)
- `git show --unified=8 6db7979 -- src/svgio.ts`
- `git show --unified=8 984965f -- src/svgio.ts`
- محتوى السياق الحالي في `src/svgio.ts` (من مراجعات سابقة في الجلسة)

## 1) التعديل المحلي الحالي في `src/svgio.ts` (غير ملتزم)

`git diff` يظهر **Hunkين منفصلين** (بالإضافة إلى تغيير EOF newline):

### Hunk A — RTL regex (غير متعلق بالـ visibility)
- الموقع: داخل `nodeSVG()` عند تصدير النص (`src/svgio.ts` حوالي السطر 108).
- قبل (HEAD):
  - `const rtl = /[֐-ࣿ]/.test(t.s);`
- بعد (local):
  - `const rtl = /[\u0590-\u08FF]/.test(t.s);`
- الأثر: تغيير تمثيل regex لحروف RTL (نفس النطاق Unicode المقصود بصيغة escape واضحة). لا علاقة له بـ SVG import visibility ولا بمسار EPS.

### Hunk B — إصلاح mount visibility (مهم لظهور SVG المستورد)
- الموقع: داخل `importSVG()` (`src/svgio.ts` حوالي السطر 329-340).
- قبل (HEAD):
  - تعليق: `// mount hidden so computed styles (classes, inheritance) resolve`
  - `holder.style.cssText = '...;overflow:hidden;visibility:hidden';`
- بعد (local):
  - تعليق يوضح الخطر: `never use visibility:hidden here...`
  - `holder.style.cssText = '...;overflow:hidden;pointer-events:none';` (إزالة `visibility:hidden`)
- الأثر: يمنع وراثة `visibility:hidden` إلى العقد المستوردة أثناء mount المؤقت. هذا يؤثر مباشرة على ظهور عناصر SVG المستوردة (بما فيها SVG الناتج من تحويل EPS).

### Hunk C — EOF newline فقط
- `\ No newline at end of file` تمت إزالته (سطر نهاية ملف). أثر وظيفي معدوم.

## 2) مراجعة commit `6db7979`

**الرسالة:** `Brushes, ornaments, EPS and CSH support, SVG fix`
**النطاق:** واسع (20 ملفاً بحسب name-status). ليس commit SVG-only.

### تغييرات svgio.ts في 6db7979
1. **إضافة دعم `use`**:
   - غيّر توقيع `convert(...)` لإضافة `_fromUse?: boolean`.
   - أضاف case `use` لحل المراجع (`href/xlink:href`) واستنساخ العنصر/children symbol.
2. **تغيير mount style**:
   - من `visibility:hidden` إلى `pointer-events:none`.
   - لم يضف تعليق التحذير الموجود محلياً الآن.
3. **لم يتضمن** تغيير RTL regex (`/[\u0590-\u08FF]/`) الموجود في التعديل المحلي.

**دلالة:** 6db7979 احتوى إصلاح visibility mount لكن ضمن حزمة كبيرة وغير مرتبطة أيضاً بـ `use` وميزات أخرى.

## 3) مراجعة commit `984965f` (HEAD)

**الرسالة:** `Revert "Brushes, ornaments, EPS and CSH support, SVG fix"`
**الأثر:** عكس 6db7979.

### تغييرات svgio.ts في 984965f
- أعاد `convert()` إلى توقيع بدون `_fromUse`.
- حذف case `use` بالكامل.
- أعاد mount إلى:
  - `visibility:hidden` (يعيد bug الإخفاء)
- لم يمس RTL regex (لأنه لم يكن موجوداً أصلاً في 6db7979).

**دلالة:** الـ revert أعاد bug الإخفاء كأثر جانبي لإلغاء الحزمة الكبيرة.

## 4) هل يمكن عزل إزالة `visibility:hidden` عن تغيير RTL regex؟

## الإجابة المختصرة
**نعم، تقنياً قابل للعزل بدرجة عالية.**

### لماذا؟
- التغييران في **hunks مختلفة تماماً** ومواقع مختلفة في الملف:
  - Hunk A (RTL regex) في `nodeSVG()`/تصدير النص.
  - Hunk B (visibility mount fix) في `importSVG()`.
- لا يوجد اعتماد منطقي مباشر بينهما في الكود.
- لا يشتركان في نفس السطر/الكتلة.
- يمكن تطبيق/اختيار أحدهما دون الآخر (انتقائياً على مستوى hunk) دون كسر بناء TypeScript المتوقع.

### ما الذي يجب عزله إذا كان الهدف "SVG/EPS visibility fix فقط"
- **تضمين:** Hunk B (إزالة `visibility:hidden` + الإبقاء على `pointer-events:none` + تعليق التحذير).
- **استبعاد:** Hunk A (RTL regex normalization) لأنه غير مرتبط.
- **اختياري/محايد:** Hunk C (EOF newline) ليس له أثر وظيفي.

### ما الذي لا يجب سحبه مع العزل
- لا تسحب دعم `use` الذي ظهر في 6db7979 ثم رُجع في 984965f (هذا تغيير سلوكي منفصل وغير مطلوب لهذا العزل).
- لا تسحب أي ملفات أخرى من working tree.

## 5) تقييم المخاطر

### إذا تم عزل Hunk B فقط (visibility fix)
- **فائدة:** يصلح ظهور SVG المستورد بعد revert (مهم لـ SVG العادي وSVG الناتج من EPS).
- **مخاطر منخفضة:** تغيير موضعي في mount offscreen؛ يمنع وراثة visibility hidden.
- **تبعية:** لا يعتمد على Hunk A.

### إذا تم تضمين Hunk A مع B
- **فائدة:** توحيد/وضوح regex RTL.
- **مخاطر منخفضة تقنياً** لكنها خلط نطاق (غير متعلق بالـ visibility/EPS path).
- قد يُستحسن لاحقاً كتنظيف مستقل إذا تم التحقق من سلوك RTL.

### إذا تم استبعاد Hunk B (كما هو في HEAD حالياً)
- **مخاطر عالية للسلوك:** HEAD يحتوي `visibility:hidden` في importSVG mount، ما يعيد خطر إنشاء عقد مخفية/غير مرئية عند الاستيراد.

## 6) نتيجة التدقيق

- تغييرات `src/svgio.ts` المحلية الحالية **مختلطة** (hunk مستقل للإصلاح + hunk مستقل غير متعلق).
- **العزل ممكن** وواضح على مستوى hunks.
- الإصلاح المطلوب تحديداً (إزالة `visibility:hidden`) هو Hunk B وهو **مستقل** عن RTL regex.
- تاريخ commits يؤكد أن Hunk B يمثل إعادة تطبيق فكرة الإصلاح التي دخلت ضمن 6db7979 ثم فُقدت بسبب revert 984965f، بينما Hunk A ليس جزءاً من تلك الدفعة.

## توصية نطاق (بدون تنفيذ)
- لتحديث يركز على ظهور الاستيراد (خصوصاً EPS->SVG): **اعتمد Hunk B فقط** من `src/svgio.ts`.
- أبقِ Hunk A خارج هذا التحديث ما لم يكن هناك سبب منفصل ومُتحقق له.

## حالة التنفيذ
- Read-Only مكتمل.
- لا Stage / لا Commit / لا Push / لا تعديل ملفات.
