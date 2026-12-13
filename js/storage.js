'use strict';
/*
 * الحفظ في LocalStorage والتحقق من البيانات.
 * كل بيانات داخلة (من النماذج أو التخزين أو ملف مستورد) بتتبني من جديد حقل بحقل،
 * فأي حقل غير معروف بيتم تجاهله.
 */
const Store = (() => {
  const KEY = 'mizan:data';
  const APP = 'mizan';
  const VERSION = 1;
  const LIMITS = { fileBytes: 5 * 1024 * 1024, customFoods: 1000, days: 3700, entriesPerDay: 200 };
  const DEFAULT_GOALS = { calories: 2000, protein: 120, carbs: 230, fat: 65 };

  // ---------- أدوات التحقق ----------
  const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

  /** تنظيف النصوص: إزالة رموز التحكم والاتجاه المخفية و < > ثم تحديد الطول */
  function cleanText(value, max = 60) {
    if (typeof value !== 'string') return '';
    const text = value
      .replace(/[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁦-⁩<>]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return Array.from(text).slice(0, max).join('');
  }

  /** رقم داخل المدى المسموح، وإلا null */
  function toNumber(value, min, max) {
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    if (typeof value === 'string' && value.trim() === '') return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= min && n <= max ? n : null;
  }

  const isId = (v) => typeof v === 'string' && /^[a-z0-9-]{1,50}$/.test(v);

  function isDateKey(v) {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    const [y, m, d] = v.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    return y >= 2000 && y <= 2100 && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  }

  const newId = (prefix) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  /** القيم الغذائية لكل 100 */
  function cleanNutrition(raw) {
    const out = {
      kcal: toNumber(raw.kcal, 0, 900),
      protein: toNumber(raw.protein, 0, 100),
      carbs: toNumber(raw.carbs, 0, 100),
      fat: toNumber(raw.fat, 0, 100)
    };
    if (Object.values(out).includes(null)) return null;
    // مجموع الماكروز مستحيل يزيد عن 100 جم في كل 100 جم (مع سماحية للتقريب)
    return out.protein + out.carbs + out.fat <= 101 ? out : null;
  }

  function cleanFood(raw) {
    if (!isObject(raw) || !isId(raw.id) || !raw.id.startsWith('c-')) return null;
    const name = cleanText(raw.name);
    const nutrition = cleanNutrition(raw);
    const grams = toNumber(raw.grams, 1, 2000);
    const meals = Array.isArray(raw.meals) ? Object.keys(MEALS).filter((m) => raw.meals.includes(m)) : [];
    if (!name || !nutrition || grams === null || !meals.length) return null;
    return {
      id: raw.id, name, type: 'custom', meals, ...nutrition,
      serving: cleanText(raw.serving, 30) || 'حصة', grams,
      unit: raw.unit === 'ml' ? 'ml' : 'g'
    };
  }

  /** كل وجبة مسجلة بتحتفظ بنسخة من قيم الأكلة، فالسجل القديم مايتغيرش لو الأكلة اتعدلت أو اتحذفت */
  function cleanEntry(raw) {
    if (!isObject(raw) || !isId(raw.id) || !Object.hasOwn(MEALS, raw.meal)) return null;
    const name = cleanText(raw.name);
    const nutrition = cleanNutrition(raw);
    const amount = toNumber(raw.amount, 0.1, 5000);
    if (!name || !nutrition || amount === null) return null;
    return { id: raw.id, meal: raw.meal, name, ...nutrition, amount, unit: raw.unit === 'ml' ? 'ml' : 'g' };
  }

  function cleanGoals(raw) {
    if (!isObject(raw)) return null;
    const out = {
      calories: toNumber(raw.calories, 1200, 6000),
      protein: toNumber(raw.protein, 0, 500),
      carbs: toNumber(raw.carbs, 0, 900),
      fat: toNumber(raw.fat, 0, 300)
    };
    return Object.values(out).includes(null) ? null : out;
  }

  const emptyState = () => ({ goals: { ...DEFAULT_GOALS }, customFoods: [], log: {}, theme: null });

  /** يبني حالة آمنة من أي مدخل، ويعدّ العناصر المرفوضة */
  function sanitizeState(raw) {
    const state = emptyState();
    let skipped = 0;
    if (!isObject(raw)) return { state, skipped };

    state.goals = cleanGoals(raw.goals) || state.goals;
    if (raw.theme === 'dark' || raw.theme === 'light') state.theme = raw.theme;

    const uniqueList = (list, clean, max) => {
      const seen = new Set();
      const out = [];
      for (const item of Array.isArray(list) ? list : []) {
        const ok = clean(item);
        if (ok && !seen.has(ok.id) && out.length < max) { seen.add(ok.id); out.push(ok); }
        else skipped += 1;
      }
      return out;
    };

    state.customFoods = uniqueList(raw.customFoods, cleanFood, LIMITS.customFoods);

    if (isObject(raw.log)) {
      const dates = Object.keys(raw.log).filter(isDateKey).sort().reverse();
      skipped += Object.keys(raw.log).length - Math.min(dates.length, LIMITS.days);
      for (const date of dates.slice(0, LIMITS.days)) {
        const entries = uniqueList(raw.log[date], cleanEntry, LIMITS.entriesPerDay);
        if (entries.length) state.log[date] = entries;
      }
    }
    return { state, skipped };
  }

  // ---------- التخزين ----------
  function load() {
    let text;
    try { text = localStorage.getItem(KEY); }
    catch { return { state: emptyState(), warning: 'المتصفح مانع التخزين، بياناتك مش هتتحفظ.' }; }
    if (!text) return { state: emptyState() };

    const keepCopy = () => { try { localStorage.setItem(`${KEY}:backup`, text); } catch { /* التخزين ممتلئ */ } };
    try {
      const { state, skipped } = sanitizeState(JSON.parse(text));
      if (skipped) { keepCopy(); return { state, warning: 'تم تجاهل بيانات غير صالحة (محفوظة منها نسخة احتياطية).' }; }
      return { state };
    } catch {
      keepCopy();
      return { state: emptyState(), warning: 'ملف البيانات المحفوظ تالف، واتحفظت منه نسخة احتياطية.' };
    }
  }

  function save(state) {
    try { localStorage.setItem(KEY, JSON.stringify(state)); return true; }
    catch { return false; }
  }

  const exportText = (state) =>
    JSON.stringify({ app: APP, version: VERSION, exportedAt: new Date().toISOString(), data: state }, null, 2);

  /** يرمي خطأ برسالة مفهومة لو الملف مش من التطبيق */
  function parseImport(text) {
    let file;
    try { file = JSON.parse(text); } catch { throw new Error('الملف مش JSON صالح.'); }
    if (!isObject(file) || file.app !== APP || file.version !== VERSION || !isObject(file.data) ||
        !isObject(file.data.goals) || !Array.isArray(file.data.customFoods) || !isObject(file.data.log)) {
      throw new Error('الملف ده مش نسخة احتياطية من تطبيق كل بحساب.');
    }
    return sanitizeState(file.data);
  }

  return { KEY, LIMITS, load, save, emptyState, exportText, parseImport, cleanText, cleanFood, cleanEntry, cleanGoals, toNumber, isDateKey, newId };
})();
