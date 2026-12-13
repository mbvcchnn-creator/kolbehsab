'use strict';
/* منطق الواجهة. مفيش innerHTML خالص: كل النصوص بتتعرض بـ textContent لمنع XSS. */
(() => {
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => [...document.querySelectorAll(sel)];

  /** إنشاء عنصر DOM بأمان */
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key === 'text') node.textContent = value;
      else if (key === 'onclick') node.addEventListener('click', value);
      else if (key === 'class') node.className = value;
      else node.setAttribute(key, value);
    }
    node.append(...children);
    return node;
  }
  const button = (text, cls, onclick, label) =>
    el('button', { type: 'button', class: `btn ${cls}`, text, onclick, ...(label ? { 'aria-label': label } : {}) });

  const MACROS = [['protein', 'بروتين'], ['carbs', 'كارب'], ['fat', 'دهون']];
  const fmt = (n, digits = 0) => n.toLocaleString('en-US', { maximumFractionDigits: digits });
  const unitName = (unit) => (unit === 'ml' ? 'مل' : 'جم');

  // ---------- التاريخ (بالتوقيت المحلي) ----------
  const toKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const fromKey = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
  const shift = (key, days) => { const d = fromKey(key); d.setDate(d.getDate() + days); return toKey(d); };

  // ---------- الحالة ----------
  const loaded = Store.load();
  let state = loaded.state;
  let currentDate = toKey(new Date());
  let lastToday = currentDate;
  const filters = { meal: 'all', type: 'all' };
  let picking = { meal: 'breakfast', food: null, entryId: null };
  let editingFoodId = null;
  let calculated = null;

  const allFoods = () => [...state.customFoods, ...BUILTIN_FOODS];
  const entries = (date) => state.log[date] || [];
  const totals = (list) => list.reduce((sum, e) => {
    const factor = e.amount / 100;
    for (const k of ['kcal', 'protein', 'carbs', 'fat']) sum[k] += e[k] * factor;
    return sum;
  }, { kcal: 0, protein: 0, carbs: 0, fat: 0 });

  function persist() {
    if (Store.save(state)) return true;
    toast('تعذر الحفظ. صدّر بياناتك فوراً.');
    return false;
  }

  // ---------- التنبيهات ----------
  let toastTimer;
  function toast(message, undo) {
    clearTimeout(toastTimer);
    $('#toastText').textContent = message;
    const action = $('#toastAction');
    action.hidden = !undo;
    action.onclick = undo ? () => { $('#toast').hidden = true; undo(); } : null;
    $('#toast').hidden = false;
    toastTimer = setTimeout(() => { $('#toast').hidden = true; }, undo ? 6000 : 4000);
  }

  // ---------- صفحة اليوم ----------
  function renderToday() {
    const today = toKey(new Date());
    const list = entries(currentDate);
    const sum = totals(list);
    const { goals } = state;

    const long = fromKey(currentDate).toLocaleDateString('ar-EG', { weekday: 'long', day: 'numeric', month: 'long' });
    $('#dateLabel').textContent = currentDate === today ? `النهارده، ${long}` : long;
    $('#datePicker').value = currentDate;

    const eaten = Math.round(sum.kcal);
    const remaining = Math.round(goals.calories) - eaten;
    $('#remainingValue').textContent = fmt(Math.abs(remaining));
    $('#remainingLabel').textContent = remaining < 0 ? 'سعرة زيادة عن الهدف' : 'سعرة متبقية';
    $('#eatenValue').textContent = fmt(eaten);
    $('#goalValue').textContent = fmt(goals.calories);

    const ring = $('#ringFg');
    const length = 2 * Math.PI * 52;
    const ratio = Math.min(sum.kcal / goals.calories, 1);
    ring.style.strokeDasharray = `${length}`;
    ring.style.strokeDashoffset = `${length * (1 - ratio)}`;
    ring.style.opacity = ratio ? '1' : '0';
    $('.summary').classList.toggle('over', remaining < 0);

    $('#macros').replaceChildren(...MACROS.map(([key, label]) => {
      const value = sum[key];
      const goal = goals[key];
      const fill = el('span');
      fill.style.width = `${goal ? Math.min((value / goal) * 100, 100) : (value ? 100 : 0)}%`;
      const diff = Math.round(goal - value);
      return el('div', { class: `macro ${key}` },
        el('div', { class: 'row between' },
          el('strong', { text: label }),
          el('span', { text: `${fmt(value)} من ${fmt(goal)} جم` })),
        el('div', { class: 'bar', role: 'progressbar', 'aria-label': label, 'aria-valuemin': '0', 'aria-valuemax': goal, 'aria-valuenow': Math.round(value) }, fill),
        el('small', { class: 'muted', text: diff >= 0 ? `متبقي ${fmt(diff)} جم` : `زيادة ${fmt(-diff)} جم` }));
    }));

    renderMeals(list);
    renderWeek();
  }

  function renderMeals(list) {
    $('#meals').replaceChildren(...Object.entries(MEALS).map(([meal, label]) => {
      const mine = list.filter((e) => e.meal === meal);
      const rows = mine.map((entry) => {
        const t = totals([entry]);
        return el('li', {},
          el('div', { class: 'info' },
            el('strong', { text: entry.name }),
            el('small', { class: 'muted', text: `${fmt(entry.amount, 1)} ${unitName(entry.unit)} | ب ${fmt(t.protein, 1)} | ك ${fmt(t.carbs, 1)} | د ${fmt(t.fat, 1)}` })),
          el('b', { text: fmt(t.kcal) }),
          el('div', { class: 'actions' },
            button('تعديل', 'ghost', () => editEntry(entry), `تعديل ${entry.name}`),
            button('حذف', 'ghost danger-text', () => deleteEntry(entry.id), `حذف ${entry.name}`)));
      });
      return el('div', { class: 'card meal' },
        el('div', { class: 'row between' },
          el('h2', { text: label }),
          el('span', { class: 'muted', text: `${fmt(totals(mine).kcal)} سعرة` })),
        rows.length ? el('ul', { class: 'food-list' }, ...rows) : el('p', { class: 'muted small', text: 'لسه مسجلتش حاجة.' }),
        button(`+ أضف إلى ${label}`, 'add', () => openPicker(meal)));
    }));
  }

  function renderWeek() {
    const days = Array.from({ length: 7 }, (_, i) => shift(currentDate, i - 6));
    const values = days.map((d) => totals(entries(d)).kcal);
    const goal = state.goals.calories;
    const max = Math.max(goal, ...values);
    $('#weekChart').replaceChildren(...days.map((day, i) => {
      const bar = el('span', { class: values[i] > goal + 0.5 ? 'over' : '' });
      bar.style.height = `${(values[i] / max) * 100}%`;
      const name = fromKey(day).toLocaleDateString('ar-EG', { weekday: 'short' });
      const col = el('button', { type: 'button', class: day === currentDate ? 'day current' : 'day', 'aria-label': `${name}: ${fmt(values[i])} سعرة`, onclick: () => { currentDate = day; renderToday(); } },
        el('small', { text: values[i] ? fmt(values[i]) : '-' }),
        el('div', { class: 'col' }, bar),
        el('small', { text: name }));
      return col;
    }));
    const logged = values.filter((v) => v > 0);
    $('#weekNote').textContent = logged.length
      ? `متوسط الأيام المسجلة: ${fmt(logged.reduce((a, b) => a + b, 0) / logged.length)} سعرة. العمود البرتقالي = أعلى من الهدف الحالي.`
      : 'سجل أكلك علشان يظهر الرسم.';
  }

  function deleteEntry(id) {
    const date = currentDate;
    const index = entries(date).findIndex((e) => e.id === id);
    if (index < 0) return;
    const [removed] = state.log[date].splice(index, 1);
    if (!state.log[date].length) delete state.log[date];
    persist();
    renderToday();
    toast('تم الحذف', () => {
      (state.log[date] ||= []).splice(index, 0, removed);
      persist();
      renderToday();
    });
  }

  // ---------- البحث وقوائم الأكلات ----------
  const normalize = (s) => s.toLowerCase()
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');

  function search(query, meal = 'all', type = 'all') {
    const words = normalize(query).split(/\s+/).filter(Boolean);
    return allFoods().filter((f) =>
      (meal === 'all' || f.meals.includes(meal)) &&
      (type === 'all' || f.type === type) &&
      words.every((w) => normalize(f.name).includes(w)));
  }

  function foodRow(food, ...actions) {
    return el('li', {},
      el('div', { class: 'info' },
        el('strong', { text: food.name }),
        el('small', { class: 'muted', text: `لكل 100 ${unitName(food.unit)}: ب ${fmt(food.protein, 1)} | ك ${fmt(food.carbs, 1)} | د ${fmt(food.fat, 1)}` }),
        el('small', { class: 'muted', text: `${food.serving} = ${fmt(food.grams, 1)} ${unitName(food.unit)}` })),
      el('b', { text: fmt(food.kcal) }),
      el('div', { class: 'actions' }, ...actions));
  }

  const emptyRow = () => el('li', { class: 'muted', text: 'مفيش نتائج.' });

  function renderChips(container, options, key) {
    $(container).replaceChildren(...[['all', 'الكل'], ...Object.entries(options)].map(([value, label]) =>
      el('button', { type: 'button', class: 'chip', text: label, 'aria-pressed': String(filters[key] === value),
        onclick: () => { filters[key] = value; renderFoods(); } })));
  }

  function renderFoods() {
    renderChips('#mealFilters', MEALS, 'meal');
    renderChips('#typeFilters', FOOD_TYPES, 'type');
    const results = search($('#foodSearch').value, filters.meal, filters.type);
    $('#foodList').replaceChildren(...(results.length ? results.map((food) => {
      const actions = [button('سجّل', 'primary', () => {
        openPicker(filters.meal === 'all' ? food.meals[0] : filters.meal);
        chooseFood(food);
      }, `سجّل ${food.name}`)];
      if (food.type === 'custom') {
        actions.push(button('تعديل', 'ghost', () => openFoodForm(food)),
          button('حذف', 'ghost danger-text', () => deleteFood(food)));
      }
      return foodRow(food, ...actions);
    }) : [emptyRow()]));
  }

  function renderPicker() {
    const meal = $('#pickAll').checked || $('#pickSearch').value.trim() ? 'all' : picking.meal;
    const results = search($('#pickSearch').value, meal);
    $('#pickList').replaceChildren(...(results.length
      ? results.map((food) => foodRow(food, button('اختار', 'primary', () => chooseFood(food), `اختار ${food.name}`)))
      : [emptyRow()]));
  }

  function openPicker(meal) {
    picking = { meal, food: null, entryId: null };
    $('#addTitle').textContent = `إضافة إلى ${MEALS[meal]}`;
    $('#pickSearch').value = '';
    $('#pickAll').checked = false;
    $('#pickStep').hidden = false;
    $('#qtyStep').hidden = true;
    renderPicker();
    $('#addDialog').showModal();
  }

  function chooseFood(food, amount) {
    picking.food = food;
    $('#pickStep').hidden = true;
    $('#qtyStep').hidden = false;
    $('#qtyName').textContent = food.name;
    const options = [el('option', { value: '1', text: unitName(food.unit) })];
    if (food.grams) options.unshift(el('option', { value: food.grams, text: `${food.serving} (${fmt(food.grams, 1)} ${unitName(food.unit)})` }));
    $('#qtyUnit').replaceChildren(...options);
    $('#qtyInput').value = amount ?? 1;
    $('#qtyMeal').value = picking.meal;
    $('#qtySave').textContent = picking.entryId ? 'حفظ التعديل' : 'إضافة';
    $('#qtyBack').hidden = Boolean(picking.entryId);
    updatePreview();
  }

  function editEntry(entry) {
    openPicker(entry.meal);
    picking.entryId = entry.id;
    $('#addTitle').textContent = 'تعديل الكمية';
    chooseFood({ ...entry, grams: null }, entry.amount);
  }

  const currentAmount = () => {
    const q = Store.toNumber($('#qtyInput').value, 0.1, 5000);
    const amount = q === null ? null : Math.round(q * Number($('#qtyUnit').value) * 10) / 10;
    return amount !== null && amount <= 5000 ? amount : null;
  };

  function updatePreview() {
    const amount = currentAmount();
    const f = picking.food;
    if (amount === null) { $('#qtyPreview').textContent = 'أدخل كمية صحيحة (بحد أقصى 5000).'; return; }
    const t = totals([{ ...f, amount }]);
    $('#qtyPreview').textContent = `${fmt(amount, 1)} ${unitName(f.unit)}: ${fmt(t.kcal)} سعرة | بروتين ${fmt(t.protein, 1)} | كارب ${fmt(t.carbs, 1)} | دهون ${fmt(t.fat, 1)}`;
  }

  function saveEntry(event) {
    event.preventDefault();
    const { food, entryId } = picking;
    const entry = Store.cleanEntry({ ...food, id: entryId || Store.newId('e'), meal: $('#qtyMeal').value, amount: currentAmount() });
    if (!entry) { updatePreview(); return; }
    const list = (state.log[currentDate] ||= []);
    const index = list.findIndex((e) => e.id === entryId);
    if (index >= 0) list[index] = entry;
    else if (list.length < Store.LIMITS.entriesPerDay) list.push(entry);
    else { $('#qtyPreview').textContent = 'وصلت للحد الأقصى لليوم.'; return; }
    const saved = persist();
    $('#addDialog').close();
    renderToday();
    if (saved) toast(entryId ? 'تم التعديل' : `تمت الإضافة إلى ${MEALS[entry.meal]}`);
  }

  // ---------- الأكلات المخصصة ----------
  function openFoodForm(food, meal) {
    const form = $('#foodForm');
    form.reset();
    editingFoodId = food ? food.id : null;
    $('#foodFormTitle').textContent = food ? 'تعديل الأكلة' : 'أكلة مخصصة';
    $('#foodError').textContent = '';
    if (food) {
      for (const key of ['name', 'unit', 'kcal', 'protein', 'carbs', 'fat', 'grams', 'serving']) form.elements[key].value = food[key];
    }
    const selected = food ? food.meals : [meal || 'lunch'];
    for (const box of form.querySelectorAll('[name="meals"]')) box.checked = selected.includes(box.value);
    $('#foodDialog').showModal();
  }

  function saveFood(event) {
    event.preventDefault();
    const data = new FormData(event.target);
    const food = Store.cleanFood({ ...Object.fromEntries(data), meals: data.getAll('meals'), id: editingFoodId || Store.newId('c') });
    if (!food) {
      $('#foodError').textContent = 'راجع البيانات: اكتب اسم، اختار وجبة واحدة على الأقل، ومجموع الماكروز لا يزيد عن 100 جم.';
      return;
    }
    const index = state.customFoods.findIndex((f) => f.id === food.id);
    if (index >= 0) state.customFoods[index] = food;
    else if (state.customFoods.length < Store.LIMITS.customFoods) state.customFoods.unshift(food);
    else { $('#foodError').textContent = 'وصلت للحد الأقصى للأكلات المخصصة.'; return; }
    const saved = persist();
    $('#foodDialog').close();
    renderFoods();
    if ($('#addDialog').open) chooseFood(food);
    else if (saved) toast('تم حفظ الأكلة');
  }

  function deleteFood(food) {
    if (!confirm(`حذف "${food.name}" من أكلاتك؟ سجلك القديم هيفضل زي ما هو.`)) return;
    state.customFoods = state.customFoods.filter((f) => f.id !== food.id);
    persist();
    renderFoods();
  }

  // ---------- الإعدادات ----------
  function fillGoals() {
    for (const [key, value] of Object.entries(state.goals)) $('#goalsForm').elements[key].value = value;
  }

  function saveGoals(goals) {
    const clean = Store.cleanGoals(goals);
    if (!clean) { toast('راجع قيم الأهداف.'); return; }
    state.goals = clean;
    fillGoals();
    renderToday();
    if (persist()) toast('تم حفظ الأهداف');
  }

  /** معادلة Mifflin-St Jeor */
  function calculate(event) {
    event.preventDefault();
    const d = Object.fromEntries(new FormData(event.target));
    const age = Store.toNumber(d.age, 18, 90);
    const weight = Store.toNumber(d.weight, 35, 300);
    const height = Store.toNumber(d.height, 120, 230);
    if (age === null || weight === null || height === null) return;
    const male = d.sex === 'male';
    const bmr = 10 * weight + 6.25 * height - 5 * age + (male ? 5 : -161);
    const tdee = bmr * Number(d.activity);
    // حد أدنى آمن للسعرات
    const calories = Math.round(Math.min(Math.max(tdee + Number(d.goal), male ? 1500 : 1200), 6000) / 10) * 10;
    const protein = Math.round(Math.min(weight * 1.6, (calories * 0.3) / 4));
    const fat = Math.round((calories * 0.28) / 9);
    const carbs = Math.min(900, Math.max(0, Math.round((calories - protein * 4 - fat * 9) / 4)));
    calculated = { calories, protein, carbs, fat: Math.min(fat, 300) };
    $('#calcText').textContent = `احتياجك للثبات حوالي ${fmt(tdee)} سعرة. المقترح: ${fmt(calories)} سعرة، بروتين ${protein} جم، كارب ${carbs} جم، دهون ${calculated.fat} جم.`;
    $('#calcResult').hidden = false;
  }

  function exportData() {
    const url = URL.createObjectURL(new Blob([Store.exportText(state)], { type: 'application/json' }));
    const link = el('a', { href: url, download: `kol-behsab-backup-${toKey(new Date())}.json` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function importData(event) {
    const input = event.target;
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    try {
      if (file.size > Store.LIMITS.fileBytes) throw new Error('حجم الملف أكبر من 5 ميجا.');
      const { state: next, skipped } = Store.parseImport(await file.text());
      const summary = `الملف فيه ${Object.keys(next.log).length} يوم و ${next.customFoods.length} أكلة مخصصة` +
        (skipped ? `، وفيه ${skipped} عنصر غير صالح هيتم تجاهله` : '');
      if (!confirm(`${summary}.\nالاستيراد هيستبدل كل بياناتك الحالية. تكمل؟`)) return;
      state = next;
      const saved = persist();
      refresh();
      if (saved) toast('تم استيراد البيانات');
    } catch (error) {
      toast(error.message);
    }
  }

  function resetData() {
    if (!confirm('هتمسح كل السجل والأكلات المخصصة والأهداف نهائياً. متأكد؟')) return;
    try { localStorage.removeItem(`${Store.KEY}:backup`); } catch { /* التخزين غير متاح */ }
    state = Store.emptyState();
    persist();
    refresh();
    toast('تم مسح البيانات');
  }

  // ---------- المظهر والتنقل ----------
  const isDark = () => (state.theme ? state.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches);
  function applyTheme() {
    document.documentElement.dataset.theme = isDark() ? 'dark' : 'light';
    $('#themeBtn').textContent = isDark() ? 'الوضع الفاتح' : 'الوضع الليلي';
  }

  function showView(name) {
    for (const view of $$('.view')) view.hidden = view.id !== `view-${name}`;
    for (const tab of $$('.tabs button')) {
      tab.classList.toggle('active', tab.dataset.view === name);
      tab.setAttribute('aria-current', tab.dataset.view === name ? 'page' : 'false');
    }
    if (name === 'today') renderToday();
    if (name === 'foods') renderFoods();
    window.scrollTo(0, 0);
  }

  function refresh() {
    applyTheme();
    fillGoals();
    renderToday();
    renderFoods();
  }

  // ---------- ربط الأحداث ----------
  $$('.tabs button').forEach((tab) => tab.addEventListener('click', () => showView(tab.dataset.view)));
  $('#themeBtn').addEventListener('click', () => { state.theme = isDark() ? 'light' : 'dark'; applyTheme(); persist(); });
  $('#prevDay').addEventListener('click', () => goTo(shift(currentDate, -1)));
  $('#nextDay').addEventListener('click', () => goTo(shift(currentDate, 1)));
  $('#datePicker').addEventListener('change', (e) => goTo(e.target.value));
  function goTo(key) {
    if (Store.isDateKey(key)) currentDate = key;
    renderToday();
  }

  $('#foodSearch').addEventListener('input', renderFoods);
  $('#pickSearch').addEventListener('input', renderPicker);
  $('#pickAll').addEventListener('change', renderPicker);
  $('#newFoodBtn').addEventListener('click', () => openFoodForm(null));
  $('#pickNew').addEventListener('click', () => openFoodForm(null, picking.meal));
  $('#qtyInput').addEventListener('input', updatePreview);
  $('#qtyUnit').addEventListener('change', () => {
    $('#qtyInput').value = $('#qtyUnit').value === '1' ? picking.food.grams || 100 : 1;
    updatePreview();
  });
  $('#qtyBack').addEventListener('click', () => { $('#qtyStep').hidden = true; $('#pickStep').hidden = false; renderPicker(); });
  $('#qtyStep').addEventListener('submit', saveEntry);
  $('#foodForm').addEventListener('submit', saveFood);
  $$('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));

  $('#goalsForm').addEventListener('submit', (e) => { e.preventDefault(); saveGoals(Object.fromEntries(new FormData(e.target))); });
  $('#calcForm').addEventListener('submit', calculate);
  $('#applyCalc').addEventListener('click', () => saveGoals(calculated));
  $('#exportBtn').addEventListener('click', exportData);
  $('#importBtn').addEventListener('click', () => $('#importFile').click());
  $('#importFile').addEventListener('change', importData);
  $('#resetBtn').addEventListener('click', resetData);

  // مزامنة لو التطبيق مفتوح في أكتر من تبويب
  window.addEventListener('storage', (e) => {
    if (e.key !== Store.KEY && e.key !== null) return;
    state = Store.load().state;
    $$('dialog[open]').forEach((d) => d.close());
    refresh();
  });
  // لو اليوم اتغير والتطبيق مفتوح
  document.addEventListener('visibilitychange', () => {
    const today = toKey(new Date());
    if (document.hidden || today === lastToday || $('dialog[open]')) return;
    if (currentDate === lastToday) currentDate = today;
    lastToday = today;
    renderToday();
  });

  $('#qtyMeal').replaceChildren(...Object.entries(MEALS).map(([value, text]) => el('option', { value, text })));
  $('#foodMeals').replaceChildren(...Object.entries(MEALS).map(([value, text]) =>
    el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'meals', value }), text)));
  refresh();
  if (loaded.warning) toast(loaded.warning);
})();
