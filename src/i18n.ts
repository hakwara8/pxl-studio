const AR: Record<string, string> = {
  // menus
  'Search shapes by name': 'ابحث عن شكل بالاسم (مثلا arrow, frame)…',
  'Custom shapes (.csh)': 'أشكال مخصصة (.csh)', 'All sets': 'كل المجموعات', 'Import .csh shapes': 'استيراد أشكال .csh', 'Delete set': 'حذف المجموعة',
  'Custom shapes hint': 'استورد مكتبات Photoshop (.csh) فيها زخارف وأشكال. تُحفظ في البرنامج وتُدرج كمسارات قابلة للتحرير بلون الفرشاة الأمامي.',
  'Circular text': 'نص دائري', 'Text on circle': 'اكتب النص هنا…', 'Circle radius': 'نصف القطر', 'Start angle': 'زاوية البداية', Direction: 'الاتجاه', Auto: 'تلقائي',
  Clockwise: 'مع عقارب الساعة', 'Counter-clockwise': 'عكس عقارب الساعة', 'Insert circular text': 'إدراج النص الدائري',
  'Circular text hint': 'كل كلمة عربية تبقى متصلة وتُدار على الدائرة. زاوية -90 = أعلى الدائرة. بعد الإدراج تقدر تعدّل كل كلمة على حدة أو تدوّر المجموعة.',
  Brushes: 'الفرشات', Ornaments: 'الزخارف', Symbols: 'الرموز', Filter: 'تصفية',
  'Brush spacing': 'التباعد', Roundness: 'الاستدارة', Scatter: 'التشتت', Smoothing: 'تثبيت اليد', Symmetry: 'التماثل', Mode: 'النمط', Count: 'العدد',
  Off: 'متوقف', 'Mirror ↔': 'مرآة أفقية', 'Mirror ↕': 'مرآة عمودية', 'Both axes': 'محوران', 'Radial symmetry': 'دائري',
  'Kaleidoscope (mirror)': 'كاليدوسكوب (مع انعكاس)', 'Follow stroke direction': 'اتباع اتجاه الخط',
  'Delete brush': 'حذف الفرشاة', 'Import brushes (images / SVG / GBR)': 'استيراد فرشات (صور / SVG / GBR)', 'Import a brushes folder': 'استيراد مجلد فرشات',
  'Brush hint': 'أضف فرشاتك: صور PNG/WebP بخلفية شفافة، أو JPG بالأبيض والأسود (الداكن يرسم)، أو SVG، أو ملفات GIMP .gbr. تُحفظ فرشاتك تلقائياً.',
  'Symmetry hint': 'التماثل حول مركز اللوحة، وخطوط الدليل تظهر بالأحمر. مناسب للزخارف الهندسية والوريدات.',
  'Tool options hint': 'خصائص الشكل والنص في تبويب «الخصائص» يمين.',
  'Artboard center': 'مركز اللوحة', 'Selection center': 'مركز التحديد', Pivot: 'المحور', 'Mirror each copy': 'نسخة معكوسة لكل تكرار',
  'Radial pattern': 'تكرار دائري', 'Repeat around center': 'كرّر حول المركز', 'Mirror copy ↔': 'نسخة مرآة ↔', 'Mirror copy ↕': 'نسخة مرآة ↕',
  'Ayah number': 'رقم الآية', 'Insert ۝ + number': 'إدراج ۝ + الرقم',
  'Symbols hint': 'اضغط رمزاً لإدراجه فالنص المفتوح أو النص المحدد، أو لإنشاء نص جديد. للحصول على الشكل القرآني الكامل أضف خطاً قرآنياً مثل Amiri Quran أو خط المصحف (KFGQPC).',
  'New paint layer': 'طبقة رسم جديدة', 'Foreground color': 'اللون الأمامي', 'Background color': 'لون الخلفية', 'Swap colors': 'تبديل الألوان', 'Default colors': 'الألوان الافتراضية',
  Actions: 'إجراءات', 'Remove a specific color': 'حذف لون معين من الصورة', 'Remove this color': 'حذف هذا اللون', 'Remove this color from image': 'حذف هذا اللون من الصورة', File: 'ملف', Edit: 'تحرير', Object: 'كائن', Arrange: 'ترتيب', View: 'عرض', Help: 'مساعدة',
  'New…': 'جديد…', 'Open…': 'فتح…', 'Import…': 'استيراد…', Save: 'حفظ', 'Save as…': 'حفظ باسم…', 'Export…': 'تصدير…',
  'Quick export PNG': 'تصدير سريع PNG', 'Quick export SVG': 'تصدير سريع SVG', 'Copy as PNG': 'نسخ كصورة PNG',
  Undo: 'تراجع', Redo: 'إعادة', Cut: 'قص', Copy: 'نسخ', Paste: 'لصق', Duplicate: 'تكرار', Delete: 'حذف', 'Select all': 'تحديد الكل', Deselect: 'إلغاء التحديد',
  Group: 'تجميع', Ungroup: 'فك التجميع', 'Clip with top shape': 'قص بالشكل العلوي', 'Release clip': 'إلغاء القص', 'Convert to path': 'تحويل إلى مسار', 'Rasterize': 'تحويل إلى بكسل',
  Union: 'دمج', Subtract: 'طرح', Intersect: 'تقاطع', Exclude: 'استثناء',
  'Bring to front': 'إحضار للأمام', 'Bring forward': 'تقديم', 'Send backward': 'تأخير', 'Send to back': 'إرسال للخلف',
  'Align left': 'محاذاة لليسار', 'Align center': 'توسيط أفقي', 'Align right': 'محاذاة لليمين', 'Align top': 'محاذاة للأعلى', 'Align middle': 'توسيط عمودي', 'Align bottom': 'محاذاة للأسفل',
  'Distribute horizontally': 'توزيع أفقي', 'Distribute vertically': 'توزيع عمودي', 'Flip horizontal': 'قلب أفقي', 'Flip vertical': 'قلب عمودي', 'Rotate 90°': 'تدوير 90°',
  'Zoom in': 'تكبير', 'Zoom out': 'تصغير', 'Fit to window': 'ملاءمة النافذة', 'Actual size (100%)': 'الحجم الفعلي (100%)', 'Zoom to selection': 'تكبير للتحديد',
  'Show grid': 'إظهار الشبكة', 'Snap to objects': 'التقاط بالكائنات', 'Snap to grid': 'التقاط بالشبكة', 'Show rulers': 'إظهار المساطر', 'Clear guides': 'مسح الدلائل', 'Dark / light theme': 'وضع داكن / فاتح', Language: 'اللغة',
  'Keyboard shortcuts': 'اختصارات لوحة المفاتيح', About: 'حول البرنامج',
  'Canvas size…': 'حجم اللوحة…', 'Artboard = selection': 'اللوحة = التحديد',
  // tools
  Select: 'تحديد', 'Node edit': 'تحرير النقط', Pen: 'قلم', Rectangle: 'مستطيل', Ellipse: 'بيضاوي', Star: 'نجمة / مضلع', Line: 'خط', Text: 'نص', Brush: 'فرشاة', Eraser: 'ممحاة', 'Magic wand': 'عصا سحرية', 'Color picker': 'التقاط لون', Hand: 'تحريك اللوحة', Zoom: 'تكبير',
  // panels
  Properties: 'الخصائص', Layers: 'الطبقات', Library: 'المكتبة', Document: 'المستند', Transform: 'التحويل', Appearance: 'المظهر', Effects: 'التأثيرات', Image: 'الصورة', Shape: 'الشكل', Nodes: 'النقط', 'Boolean operations': 'عمليات منطقية',
  Width: 'العرض', Height: 'الطول', Background: 'الخلفية', Transparent: 'شفاف', Grid: 'الشبكة', 'Grid size': 'حجم الشبكة', Snap: 'التقاط',
  Fill: 'التعبئة', Stroke: 'الحدود', None: 'بدون', Solid: 'لون', Linear: 'تدرج خطي', Radial: 'تدرج شعاعي', Angle: 'الزاوية', Stops: 'نقاط التدرج', 'Add stop': 'إضافة نقطة',
  Opacity: 'الشفافية', Blend: 'المزج', Cap: 'الطرف', Join: 'الزاوية', Dash: 'تقطيع', Radius: 'الانحناء', Points: 'الأضلاع', 'Inner ratio': 'نسبة الداخل',
  Font: 'الخط', Size: 'الحجم', Bold: 'عريض', Italic: 'مائل', 'Line height': 'ارتفاع السطر', Spacing: 'تباعد الحروف', 'Add font…': 'إضافة خط…', 'System fonts': 'خطوط الجهاز',
  Shadow: 'ظل', Glow: 'توهج', '3D depth': 'عمق 3D', Emboss: 'بروز', Reflection: 'انعكاس', Blur: 'تمويه', Color: 'اللون', Presets: 'جاهز', Gold: 'ذهبي', Neon: 'نيون', '3D': '3D', Clear: 'إزالة',
  Brightness: 'السطوع', Contrast: 'التباين', Saturation: 'التشبع', Hue: 'الصبغة', Grayscale: 'رمادي', Sepia: 'سيبيا', Invert: 'عكس', 'Reset filters': 'إعادة الضبط',
  'Remove background': 'حذف الخلفية', 'Remove green screen': 'حذف الشاشة الخضراء', 'Pick color to remove': 'التقاط لون وحذفه', Tolerance: 'التسامح', Softness: 'النعومة', 'Contiguous only': 'المتصل فقط',
  Crop: 'قص', 'Apply crop': 'تطبيق القص', 'Reset crop': 'إلغاء القص', 'Auto crop': 'قص تلقائي', Left: 'يسار', Right: 'يمين', Top: 'فوق', Bottom: 'تحت',
  Smooth: 'ناعمة', Corner: 'زاوية', 'Delete nodes': 'حذف النقط', 'Close path': 'إغلاق المسار', 'Open path': 'فتح المسار', 'Add midpoints': 'إضافة نقاط وسطى', 'Select all nodes': 'تحديد كل النقط',
  Hardness: 'الصلابة', 'Erase mode': 'وضع الممحاة', Selection: 'التحديد', 'Invert selection': 'عكس التحديد', 'Delete pixels': 'حذف البكسلات', 'Cut to new layer': 'قص لطبقة جديدة',
  Stickers: 'ملصقات', Shapes: 'أشكال', Rotation: 'التدوير', 'Lock ratio': 'قفل النسبة',
  // dialogs
  'New document': 'مستند جديد', Preset: 'قالب', Create: 'إنشاء', Cancel: 'إلغاء', OK: 'موافق', Apply: 'تطبيق', Format: 'الصيغة', Scale: 'الدقة', Quality: 'الجودة',
  'Selection only': 'التحديد فقط', 'Transparent background': 'خلفية شفافة', 'Embed fonts': 'تضمين الخطوط', Export: 'تصدير', Close: 'إغلاق', Name: 'الاسم',
  Square: 'مربع', Story: 'ستوري', Landscape: 'أفقي', 'A4 (96dpi)': 'A4 (96dpi)', 'Icon 512': 'أيقونة 512', 'Icon 1024': 'أيقونة 1024', Custom: 'مخصص',
  // misc
  Visible: 'مرئي', Lock: 'قفل', 'Empty document': 'مستند فارغ', 'Drop files here': 'أفلت الملفات هنا', 'Untitled': 'بدون عنوان',
  Layer: 'طبقة', 'Paint layer': 'طبقة رسم', Position: 'الموضع', Align: 'محاذاة',
  'Unsaved changes will be lost. Continue?': 'ستفقد التغييرات غير المحفوظة. متابعة؟',
};
export const lang: 'ar' | 'en' = (() => {
  try { const v = localStorage.getItem('pxl.lang'); if (v === 'ar' || v === 'en') return v; } catch { /* ignore */ }
  return 'ar';
})();
export const t = (s: string) => (lang === 'ar' ? AR[s] ?? s : s);
export function setLang(l: 'ar' | 'en') { try { localStorage.setItem('pxl.lang', l); } catch { /* ignore */ } location.reload(); }
document.documentElement.lang = lang;
document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
