/**
 * Alimentação: fluxo rápido de refeição (sheet), plano, semana, médias e alimentos.
 * Os nutrientes são recalculados aqui para resposta imediata; o servidor recalcula ao salvar.
 */
import { apiRequest, showToast } from "../api.js";
import { closeSheet, openSheet } from "../sheet.js";
import { action, empty, esc, field, format, localDay, localTime, opt, rings, send } from "./shared.js";
import { nutritionCoachTab } from "./nutrition_coach.js";

const api = "/api/meals";
const UNITS = [["g", "g"], ["ml", "mL"], ["un", "un"], ["fatia", "fatia"], ["colher", "colher"], ["dose", "dose"], ["porcao", "porção"]];
const STEP = { g: 10, ml: 10, un: 1, fatia: 1, colher: 1, dose: 1, porcao: 0.5 };
const N = ["kcal", "protein_g", "carbs_g", "fat_g", "fiber_g"];
const PER100 = { kcal: "kcal_100g", protein_g: "protein_100g", carbs_g: "carbs_100g", fat_g: "fat_100g", fiber_g: "fiber_100g" };
const money = (value) => Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// Espelho de backend/services/portions.py
function gramsFor(food, quantity, unit) {
  let household = {};
  try { household = JSON.parse(food.household_measures_json || "{}") || {}; } catch { household = {}; }
  if (unit === "g") return [quantity, false];
  if (unit === "ml") return [quantity * (food.ml_density || 1), !food.ml_density];
  if (unit === "un" || unit === "fatia") {
    const weight = food.unit_weight_g || household[unit];
    return weight ? [quantity * weight, false] : [quantity * (food.default_portion_g || 100), true];
  }
  if (unit === "colher") return [quantity * (household.colher_sopa || 15), !household.colher_sopa];
  if (unit === "dose") { const w = household.dose || household.scoop; return [quantity * (w || 30), !w]; }
  return [quantity * (household.porcao || food.default_portion_g || 100), !household.porcao];
}

function calc(item) {
  const [grams, approx] = gramsFor(item.food, item.quantity, item.unit);
  const values = Object.fromEntries(N.map((key) => [key, (item.food[PER100[key]] || 0) * grams / 100]));
  return { grams, estimated: item.is_estimated || approx, ...values };
}

const sum = (items) => Object.fromEntries(N.map((key) => [key, items.reduce((total, item) => total + calc(item)[key], 0)]));
const unitFromLabel = (label) => UNITS.find(([, text]) => text === label)?.[0] || "g";
export const toDraft = (items) => items.filter((item) => item.food).map((item) => ({
  food: item.food, quantity: item.quantity, unit: item.unit || unitFromLabel(item.unit_label), is_estimated: !!item.is_estimated,
}));

// ==============================================================================
// Fluxo rápido (sheet): refeições → opções → ajuste de quantidades → salvar
// ==============================================================================
export async function openMealFlow({ onDone = async () => {}, go } = {}) {
  const day = localDay();
  const data = await apiRequest(`${api}/day/${day}?time=${localTime()}`);
  const done = async () => { await onDone(); await openMealFlow({ onDone, go }); };
  const suggested = data.slots.find((slot) => slot.id === data.suggested_slot_id);
  const ordered = suggested ? [suggested, ...data.slots.filter((slot) => slot !== suggested)] : data.slots;
  const body = openSheet("Alimentação", `
    <div class="macro-chips">${chip("kcal", data, "kcal")}${chip("Proteína", data, "protein_g", "g")}${chip("Carbo", data, "carbs_g", "g")}${chip("Gordura", data, "fat_g", "g")}</div>
    <ul class="slot-list">${ordered.map((slot) => `<li class="${slot.id === data.suggested_slot_id ? "is-suggested" : ""}">
      <button type="button" class="slot-row" data-slot="${slot.id}"><time>${esc(slot.plan_time)}</time>
        <span><b>${esc(slot.name)}</b><small>${slot.entries.length ? `Registrada · ${format(slot.entries.reduce((t, e) => t + e.totals.kcal, 0), 0)} kcal`
          : slot.id === data.suggested_slot_id ? "Sugerida agora" : `Meta ${format(slot.kcal_target, 0)} kcal`}</small></span>
        ${slot.entries.length ? '<span class="badge badge-emerald">Feito</span>' : ""}</button>
      ${slot.entries.map((entry) => `<button type="button" class="entry-chip" data-entry="${entry.id}">
        ${esc(entry.title || "Refeição")} · ${esc(entry.meal_time)} · editar</button>`).join("")}</li>`).join("")}</ul>
    <div class="module-actions"><button type="button" class="btn btn-secondary" data-free>Refeição fora do plano</button>
      ${go ? '<button type="button" class="btn btn-secondary" data-open>Abrir Alimentação</button>' : ""}</div>`);
  body.querySelectorAll("[data-slot]").forEach((button) => button.addEventListener("click", () =>
    slotSheet(data.slots.find((slot) => slot.id === Number(button.dataset.slot)), day, done)));
  body.querySelectorAll("[data-entry]").forEach((button) => button.addEventListener("click", () => {
    const entry = data.slots.flatMap((slot) => slot.entries).find((item) => item.id === Number(button.dataset.entry));
    editor({ mode: "entry", day, done, slot: data.slots.find((slot) => slot.id === entry.slot_id), entryId: entry.id,
      optionId: entry.option_id, kind: entry.kind, title: entry.title, price: entry.price, time: entry.meal_time, items: toDraft(entry.items) });
  }));
  body.querySelector("[data-free]").addEventListener("click", () =>
    editor({ mode: "entry", day, done, slot: null, kind: "personalizada", title: "Refeição avulsa", items: [] }));
  body.querySelector("[data-open]")?.addEventListener("click", () => { closeSheet(); go("alimentacao"); });
}

function chip(label, data, key, unit = "") {
  return `<span class="macro-chip"><b>${format(data.totals[key], 0)}${unit}</b><small>${label} · faltam ${format(data.remaining[key], 0)}${unit}</small></span>`;
}

async function slotSheet(slot, day, done) {
  const last = await apiRequest(`${api}/entries/last?slot_id=${slot.id}`);
  const body = openSheet(slot.name, `<p class="muted">Meta da refeição: ${format(slot.kcal_target, 0)} kcal · ${esc(slot.plan_time)}</p>
    <div class="option-grid">${slot.options.map((option) => `<button type="button" class="option-card" data-option="${option.id}">
      <span class="option-code">${esc(option.kind === "marmita" ? "Marmita" : option.code || "★")}</span><b>${esc(option.name)}</b>
      <small>${format(option.totals.kcal, 0)} kcal · ${format(option.totals.protein_g, 0)} g proteína</small>
      <small class="option-items">${option.items.map((item) => esc(item.food_name.split(" (")[0])).join(", ")}</small></button>`).join("")}</div>
    <div class="module-actions">
      ${last ? '<button type="button" class="btn btn-secondary" data-last>Repetir a última</button>' : ""}
      <button type="button" class="btn btn-secondary" data-marmita>Marmita de restaurante</button>
      <button type="button" class="btn btn-secondary" data-scratch>Montar do zero</button></div>`);
  const open = (extra) => editor({ mode: "entry", day, done, slot, ...extra });
  body.querySelectorAll("[data-option]").forEach((button) => button.addEventListener("click", () => {
    const option = slot.options.find((item) => item.id === Number(button.dataset.option));
    open({ optionId: option.id, kind: option.kind, title: option.code ? `${option.code} · ${option.name}` : option.name,
      price: option.price, items: toDraft(option.items) });
  }));
  body.querySelector("[data-last]")?.addEventListener("click", () =>
    open({ kind: last.kind, title: last.title, price: last.price, optionId: last.option_id, items: toDraft(last.items) }));
  body.querySelector("[data-marmita]").addEventListener("click", () => open({ kind: "marmita", title: "Marmita", items: [] }));
  body.querySelector("[data-scratch]").addEventListener("click", () => open({ kind: "personalizada", title: "Minha refeição", items: [] }));
}

// state: { mode: "entry"|"option", day, done, slot, entryId, optionId, code, kind, title, price, time, items }
export function editor(state) {
  const totals = sum(state.items);
  const target = state.slot?.kcal_target || 0;
  const isMarmita = state.kind === "marmita";
  const editing = state.mode === "entry" ? !!state.entryId : !!state.optionId;
  const body = openSheet(state.mode === "option" ? "Opção do plano" : state.slot?.name || "Refeição", `
    <div class="module-fields">
      ${field("Nome", `<input name="title" maxlength="120" value="${esc(state.title || "")}">`)}
      ${state.mode === "entry" ? field("Horário", `<input name="time" type="time" value="${esc(state.time || localTime())}">`) : ""}
      ${isMarmita || state.price != null ? field("Preço (R$)", `<input name="price" type="number" min="0" step="0.01" inputmode="decimal" value="${state.price ?? ""}">`) : ""}
    </div>
    <ul class="ingredient-list">${state.items.map((item, index) => { const values = calc(item); return `<li>
      <span class="ing-name"><b>${esc(item.food.name)}</b><small>${format(values.grams, 0)} g · ${format(values.kcal, 0)} kcal · ${format(values.protein_g, 1)} g prot${values.estimated ? " · estimativa" : ""}</small></span>
      <span class="stepper"><button type="button" class="icon-btn" data-minus="${index}" aria-label="Diminuir ${esc(item.food.name)}">−</button>
        <input type="number" inputmode="decimal" min="0" step="any" value="${item.quantity}" data-qty="${index}" aria-label="Quantidade de ${esc(item.food.name)}">
        <select data-unit="${index}" aria-label="Unidade">${UNITS.map(([value, label]) => opt(value, label, value === item.unit)).join("")}</select>
        <button type="button" class="icon-btn" data-plus="${index}" aria-label="Aumentar ${esc(item.food.name)}">+</button></span>
      <button type="button" class="btn btn-ghost-danger" data-remove="${index}" aria-label="Remover ${esc(item.food.name)}">×</button></li>`; }).join("")
      || `<li>${empty(isMarmita ? "Adicione o que veio na marmita. Sem balança, use porções; o registro fica marcado como estimativa." : "Adicione alimentos pela busca.")}</li>`}</ul>
    <form class="module-row" id="food-search">${field("Adicionar alimento", '<input name="q" placeholder="Ex.: arroz, frango, whey" autocomplete="off">')}
      <button class="btn btn-secondary">Buscar</button></form>
    <div id="food-results"></div>
    <div class="editor-total"><b>${format(totals.kcal, 0)} kcal</b>${target ? `<span>de ${format(target, 0)} kcal planejadas</span>` : ""}
      <small>Proteína ${format(totals.protein_g, 0)} g · carbo ${format(totals.carbs_g, 0)} g · gordura ${format(totals.fat_g, 0)} g · fibras ${format(totals.fiber_g, 0)} g</small></div>
    ${isMarmita && state.mode === "entry" && !state.entryId ? '<label class="module-check"><input type="checkbox" name="keep"> Salvar como marmita frequente</label>' : ""}
    <div class="module-actions"><button type="button" class="btn btn-primary" data-save>${editing ? "Salvar alterações" : state.mode === "option" ? "Criar opção" : "Registrar"}</button>
      ${state.mode === "entry" && state.entryId ? '<button type="button" class="btn btn-ghost-danger" data-delete>Excluir registro</button>' : ""}</div>`);
  const sync = () => {
    state.title = body.querySelector('[name="title"]').value;
    state.time = body.querySelector('[name="time"]')?.value || state.time;
    const price = body.querySelector('[name="price"]');
    if (price) state.price = price.value === "" ? null : Number(price.value);
  };
  const redraw = () => { sync(); editor(state); };
  body.querySelectorAll("[data-minus],[data-plus]").forEach((button) => button.addEventListener("click", () => {
    const index = Number(button.dataset.minus ?? button.dataset.plus);
    const item = state.items[index];
    const step = STEP[item.unit] || 1;
    item.quantity = Math.max(step, Math.round((item.quantity + (button.dataset.plus !== undefined ? step : -step)) * 100) / 100);
    redraw();
  }));
  body.querySelectorAll("[data-qty]").forEach((input) => input.addEventListener("change", () => {
    const value = Number(input.value);
    if (value > 0) { state.items[Number(input.dataset.qty)].quantity = value; redraw(); }
  }));
  body.querySelectorAll("[data-unit]").forEach((select) => select.addEventListener("change", () => {
    state.items[Number(select.dataset.unit)].unit = select.value; redraw();
  }));
  body.querySelectorAll("[data-remove]").forEach((button) => button.addEventListener("click", () => {
    state.items.splice(Number(button.dataset.remove), 1); redraw();
  }));
  const search = body.querySelector("#food-search");
  search.addEventListener("submit", action(null, async () => {
    const q = search.elements.q.value.trim();
    if (q.length < 2) throw new Error("Digite pelo menos 2 letras.");
    const foods = (await apiRequest(`/api/nutrition/foods?q=${encodeURIComponent(q)}`)).slice(0, 8);
    const box = body.querySelector("#food-results");
    box.innerHTML = foods.length ? `<ul class="entry-list">${foods.map((food, index) => `<li><span><b>${esc(food.name)}</b>
      <small>${format(food.kcal_100g, 0)} kcal · ${format(food.protein_100g, 1)} g prot por 100 g${food.brand ? ` · ${esc(food.brand)}` : ""}</small></span>
      <button type="button" class="btn btn-secondary" data-add="${index}">Adicionar</button></li>`).join("")}</ul>` : empty("Nenhum alimento encontrado.");
    box.querySelectorAll("[data-add]").forEach((button) => button.addEventListener("click", () => {
      const food = foods[Number(button.dataset.add)];
      state.items.push({ food, quantity: food.unit_weight_g ? 1 : 100, unit: food.unit_weight_g ? "un" : "g", is_estimated: isMarmita });
      redraw();
    }));
  }));
  const save = body.querySelector("[data-save]");
  save.addEventListener("click", action(save, async () => {
    sync();
    if (!state.items.length) throw new Error("Adicione pelo menos um alimento.");
    const items = state.items.map((item) => ({ food_id: item.food.id, quantity: item.quantity, unit: item.unit, is_estimated: !!item.is_estimated }));
    if (state.mode === "option") {
      if ((state.title || "").trim().length < 2) throw new Error("Dê um nome para a opção.");
      const payload = { slot_id: state.slot?.id ?? null, code: state.code || "", name: state.title.trim(), kind: state.kind, price: state.price ?? null, items };
      await send(state.optionId ? `${api}/options/${state.optionId}` : `${api}/options`, payload, state.optionId ? "PUT" : "POST");
      showToast("Opção salva.");
    } else {
      const payload = { log_date: state.day, meal_time: state.time || localTime(), slot_id: state.slot?.id ?? null, option_id: state.optionId ?? null,
        kind: state.kind || "personalizada", title: state.title || "", price: state.price ?? null, items };
      await send(state.entryId ? `${api}/entries/${state.entryId}` : `${api}/entries`, payload, state.entryId ? "PUT" : "POST");
      if (body.querySelector('[name="keep"]')?.checked) {
        await send(`${api}/options`, { slot_id: state.slot?.id ?? null, name: (state.title || "Marmita").trim() || "Marmita", kind: "marmita", price: state.price ?? null, items });
      }
      showToast(state.entryId ? "Refeição atualizada." : "Refeição registrada.");
    }
    await state.done();
  }));
  const remove = body.querySelector("[data-delete]");
  remove?.addEventListener("click", action(remove, async () => {
    if (!window.confirm("Excluir esta refeição registrada?")) return;
    await apiRequest(`${api}/entries/${state.entryId}`, { method: "DELETE" });
    showToast("Refeição excluída.");
    await state.done();
  }));
}

// ==============================================================================
// Tela completa
// ==============================================================================
const TABS = [["hoje", "Hoje"], ["coach", "Coach"], ["plano", "Plano"], ["semana", "Semana"], ["alimentos", "Alimentos"]];

export async function renderMealsView(root, navigate) {
  let tab = "hoje";
  const draw = async () => {
    root.innerHTML = `<div class="module-stack"><div class="segmented page-tabs" role="tablist">${TABS.map(([key, label]) =>
      `<button type="button" role="tab" aria-selected="${key === tab}" class="${key === tab ? "active" : ""}" data-tab="${key}">${label}</button>`).join("")}</div>
      <div id="meals-tab"><div class="skeleton module-skeleton"></div></div></div>`;
    root.querySelectorAll("[data-tab]").forEach((button) => button.addEventListener("click", () => { tab = button.dataset.tab; draw(); }));
    const box = root.querySelector("#meals-tab");
    try {
      await { hoje: todayTab, coach: nutritionCoachTab, plano: planTab, semana: weekTab, alimentos: foodsTab }[tab](box, draw, navigate);
    } catch (err) {
      box.innerHTML = `<div class="alert-box warning">${esc(err.message)}</div>`;
    }
  };
  await draw();
}

async function todayTab(box, redraw, navigate) {
  const day = localDay();
  const [data, week, month] = await Promise.all([apiRequest(`${api}/day/${day}?time=${localTime()}`),
    apiRequest(`${api}/stats?days=7`), apiRequest(`${api}/stats?days=30`)]);
  const avg = (stats) => stats.logged_days ? `${format(stats.averages.kcal, 0)} kcal · ${format(stats.averages.protein_g, 0)} g prot (${stats.logged_days} dia${stats.logged_days > 1 ? "s" : ""} com registro)` : "Sem registros";
  const costs = week.costs;
  box.innerHTML = `<div class="module-grid"><div class="module-stack">
    <section class="card"><div class="card-header"><h2 class="card-title">Hoje</h2>
      <button type="button" class="btn btn-primary" id="meal-log">Registrar refeição</button></div>${rings(data)}
      <p class="muted">Restante: ${format(data.remaining.kcal, 0)} kcal · ${format(data.remaining.protein_g, 0)} g de proteína · ${format(data.remaining.carbs_g, 0)} g de carboidratos</p></section>
    <section class="card"><h2 class="card-title">Refeições</h2><ul class="entry-list">${data.slots.map((slot) => `<li>
      <span><b>${esc(slot.plan_time)} · ${esc(slot.name)}</b><small>${slot.entries.length ? slot.entries.map((entry) =>
        `${esc(entry.title || "Registrada")} (${format(entry.totals.kcal, 0)} kcal${entry.price != null ? ` · ${money(entry.price)}` : ""})`).join(" + ")
        : `Meta ${format(slot.kcal_target, 0)} kcal · não registrada`}</small></span>
      ${slot.entries.length ? '<span class="badge badge-emerald">Feito</span>' : ""}</li>`).join("")}</ul>
      ${data.diary_items.length ? `<p class="muted">${data.diary_items.length} item(ns) lançados pelo diário detalhado também contam no total.</p>` : ""}</section>
  </div><div class="module-stack">
    <section class="card"><h2 class="card-title">Para fechar o dia</h2>${data.suggestions.length ? data.suggestions.map((tip) => `
      <p><b>${tip.nutrient === "kcal" ? `Faltam ${format(tip.missing, 0)} kcal` : `Faltam ${format(tip.missing, 0)} g de proteína`}.</b> Opções com alimentos do seu plano:</p>
      <ul class="entry-list">${tip.options.map((item) => `<li><span>${esc(item.food_name)}<small>${format(item.grams, 0)} g · ${format(item.kcal, 0)} kcal · ${format(item.protein_g, 0)} g prot</small></span></li>`).join("")}</ul>`).join("")
      : empty("Metas de energia e proteína praticamente atingidas. Diferenças pequenas no dia são normais.")}</section>
    <section class="card"><h2 class="card-title">Médias</h2><ul class="entry-list">
      <li><span><b>7 dias</b><small>${avg(week)}</small></span></li><li><span><b>30 dias</b><small>${avg(month)}</small></span></li></ul>
      <h3 class="module-heading">Gastos informados (7 dias)</h3>${Object.keys(costs).length ? `<ul class="entry-list">${Object.entries(costs).map(([kind, cost]) => `<li>
        <span><b>${kind === "marmita" ? "Marmitas" : kind === "plano" ? "Refeições do plano" : "Outras refeições"}</b><small>${cost.meals} refeições · média ${money(cost.average)}</small></span><b>${money(cost.total)}</b></li>`).join("")}</ul>`
      : empty("Informe o preço ao registrar marmitas ou refeições para comparar os gastos.")}</section>
    <button type="button" class="btn btn-secondary" id="meal-diary">Diário detalhado, catálogo e lista de compras</button>
  </div></div>`;
  box.querySelector("#meal-log").addEventListener("click", () => openMealFlow({ onDone: redraw }));
  box.querySelector("#meal-diary").addEventListener("click", () => navigate("nutrition"));
}

async function planTab(box, redraw) {
  const data = await apiRequest(`${api}/day/${localDay()}`);
  box.innerHTML = `<div class="module-stack">${data.slots.map((slot) => `<section class="card"><form class="module-fields" data-slot-form="${slot.id}">
      ${field("Refeição", `<input name="name" required maxlength="60" value="${esc(slot.name)}">`)}
      ${field("Horário", `<input name="plan_time" type="time" required value="${esc(slot.plan_time)}">`)}
      ${field("Meta (kcal)", `<input name="kcal_target" type="number" min="0" max="5000" value="${slot.kcal_target}">`)}
      <div class="module-actions"><button class="btn btn-secondary">Salvar</button></div></form>
    <ul class="entry-list">${slot.options.map((option) => `<li><span><b>${esc(option.kind === "marmita" ? "Marmita" : option.code)} · ${esc(option.name)}</b>
      <small>${format(option.totals.kcal, 0)} kcal · ${format(option.totals.protein_g, 0)} g prot · ${option.items.length} itens${option.items.some((i) => i.is_estimated) ? " · contém estimativas" : ""}</small></span>
      <span class="reorder-actions"><button type="button" class="btn btn-secondary" data-edit-option="${option.id}">Editar</button>
      <button type="button" class="btn btn-ghost-danger" data-archive="${option.id}">Arquivar</button></span></li>`).join("")}</ul>
    <button type="button" class="btn btn-ghost-danger" data-new-option="${slot.id}">+ Nova opção</button></section>`).join("")}
    <section class="card"><h2 class="card-title">Refeição extra</h2><form class="module-fields" id="slot-new">
      ${field("Nome", '<input name="name" required maxlength="60" placeholder="Ex.: Ceia">')}${field("Horário", '<input name="plan_time" type="time" required>')}
      ${field("Meta (kcal)", '<input name="kcal_target" type="number" min="0" max="5000" value="0">')}
      <div class="module-actions"><button class="btn btn-primary">Adicionar</button></div></form></section></div>`;
  const optionById = (id) => data.slots.flatMap((slot) => slot.options).find((option) => option.id === id);
  box.querySelectorAll("[data-slot-form]").forEach((form) => form.addEventListener("submit", action(null, async () => {
    const values = Object.fromEntries(new FormData(form));
    const slot = data.slots.find((item) => item.id === Number(form.dataset.slotForm));
    await send(`${api}/slots/${slot.id}`, { ...values, kcal_target: Number(values.kcal_target), meal_type: slot.meal_type }, "PUT");
    showToast("Refeição atualizada.");
  })));
  const newSlot = box.querySelector("#slot-new");
  newSlot.addEventListener("submit", action(null, async () => {
    const values = Object.fromEntries(new FormData(newSlot));
    await send(`${api}/slots`, { ...values, kcal_target: Number(values.kcal_target) });
    showToast("Refeição adicionada ao plano.");
    await redraw();
  }));
  const done = async () => { closeSheet(); await redraw(); };
  box.querySelectorAll("[data-edit-option]").forEach((button) => button.addEventListener("click", () => {
    const option = optionById(Number(button.dataset.editOption));
    editor({ mode: "option", done, slot: data.slots.find((slot) => slot.id === option.slot_id), optionId: option.id, code: option.code,
      kind: option.kind, title: option.name, price: option.price, items: toDraft(option.items) });
  }));
  box.querySelectorAll("[data-new-option]").forEach((button) => button.addEventListener("click", () =>
    editor({ mode: "option", done, slot: data.slots.find((slot) => slot.id === Number(button.dataset.newOption)), kind: "personalizada", title: "", items: [] })));
  box.querySelectorAll("[data-archive]").forEach((button) => button.addEventListener("click", action(button, async () => {
    if (!window.confirm("Arquivar esta opção? Refeições já registradas continuam no histórico.")) return;
    await apiRequest(`${api}/options/${button.dataset.archive}`, { method: "DELETE" });
    showToast("Opção arquivada.");
    await redraw();
  })));
}

async function weekTab(box) {
  const start = localDay();
  const week = await apiRequest(`${api}/week?start=${start}`);
  const chosen = Object.fromEntries(week.cells.map((cell) => [`${cell.plan_date}|${cell.slot_id}`, cell.option_id]));
  const dayLabel = (iso) => new Intl.DateTimeFormat("pt-BR", { weekday: "short", day: "2-digit" }).format(new Date(`${iso}T12:00:00`));
  box.innerHTML = `<section class="card"><h2 class="card-title">Plano da semana</h2>
    <p class="muted">Escolha a opção de cada refeição. A lista de compras soma os ingredientes iguais.</p>
    <div class="week-scroll"><table class="clean-table week-table"><thead><tr><th>Refeição</th>${week.days.map((d) => `<th>${esc(dayLabel(d))}</th>`).join("")}</tr></thead>
    <tbody>${week.slots.map((slot) => `<tr><th scope="row">${esc(slot.name)}</th>${week.days.map((d) => `<td><select data-cell="${d}|${slot.id}" aria-label="${esc(slot.name)} em ${esc(dayLabel(d))}">
      ${opt("", "—")}${week.options.filter((o) => o.slot_id === slot.id).map((o) => opt(o.id, o.kind === "marmita" ? `Marmita: ${o.name}` : `${o.code} · ${o.name}`,
        chosen[`${d}|${slot.id}`] === o.id)).join("")}</select></td>`).join("")}</tr>`).join("")}</tbody></table></div>
    <div class="module-actions"><button type="button" class="btn btn-primary" id="week-shopping">Gerar lista de compras da semana</button></div>
    <div id="week-result"></div></section>`;
  box.querySelectorAll("[data-cell]").forEach((select) => select.addEventListener("change", action(null, async () => {
    const [plan_date, slot_id] = select.dataset.cell.split("|");
    await send(`${api}/week`, { plan_date, slot_id: Number(slot_id), option_id: select.value ? Number(select.value) : null }, "PUT");
  })));
  const button = box.querySelector("#week-shopping");
  button.addEventListener("click", action(button, async () => {
    const result = await send(`${api}/week/shopping`, { start, days: 7 });
    box.querySelector("#week-result").innerHTML = `<ul class="entry-list">${result.items.map((item) => `<li><span><b>${esc(item.name)}</b>
      <small>${esc(item.label)}${item.note ? ` · ${esc(item.note)}` : ""}${item.estimated ? " · estimativa" : ""}</small></span>${item.cost != null ? `<b>${money(item.cost)}</b>` : ""}</li>`).join("")}</ul>
      <p class="muted">${result.estimated_cost != null ? `Custo estimado: ${money(result.estimated_cost)} (${result.priced_items} de ${result.total_items} itens com preço).` : "Cadastre preços em Alimentos para estimar o custo."}
      A lista também foi salva no diário detalhado, com caixas para marcar no mercado.</p>`;
  }));
}

async function foodsTab(box) {
  box.innerHTML = `<section class="card"><h2 class="card-title">Banco de alimentos</h2>
    <form class="module-row" id="foods-search">${field("Buscar", '<input name="q" required minlength="2" placeholder="Ex.: whey, arroz, iogurte">')}
      <button class="btn btn-secondary">Buscar</button></form><div id="foods-list"></div>
    <p class="muted">Valores por 100 g. Alimentos do catálogo inicial têm nutrientes fixos; marca, estado, rendimento e preço podem ser editados.
      Para um produto específico (ex.: sua marca de whey), cadastre um alimento próprio com os valores do rótulo no diário detalhado.</p></section>`;
  const form = box.querySelector("#foods-search");
  form.addEventListener("submit", action(null, async () => {
    const foods = (await apiRequest(`/api/nutrition/foods?q=${encodeURIComponent(form.elements.q.value.trim())}`)).slice(0, 20);
    const list = box.querySelector("#foods-list");
    list.innerHTML = foods.length ? `<ul class="entry-list">${foods.map((food, index) => `<li><span><b>${esc(food.name)}</b>
      <small>${format(food.kcal_100g, 0)} kcal · P ${format(food.protein_100g, 1)} · C ${format(food.carbs_100g, 1)} · G ${format(food.fat_100g, 1)} · fibras ${format(food.fiber_100g, 1)}
      ${food.food_state ? ` · ${esc(food.food_state)}` : ""}${food.brand ? ` · ${esc(food.brand)}` : ""}${food.price_per_kg ? ` · ${money(food.price_per_kg)}/kg` : ""}<br>Fonte: ${esc(food.source || "—")}</small></span>
      <button type="button" class="btn btn-secondary" data-food="${index}">Detalhes</button></li>`).join("")}</ul>` : empty("Nenhum alimento encontrado.");
    list.querySelectorAll("[data-food]").forEach((button) => button.addEventListener("click", () => foodDetails(foods[Number(button.dataset.food)], () => form.requestSubmit())));
  }));
}

function foodDetails(food, refresh) {
  const num = (name, label, attrs) => field(label, `<input name="${name}" type="number" step="any" ${attrs} value="${food[name] ?? ""}">`);
  const body = openSheet("Detalhes do alimento", `<p><b>${esc(food.name)}</b></p><form id="food-form" class="module-stack"><div class="module-fields">
    ${field("Marca", `<input name="brand" maxlength="80" value="${esc(food.brand || "")}">`)}
    ${field("Estado", `<select name="food_state">${opt("", "Não se aplica", !food.food_state)}${opt("cru", "Cru", food.food_state === "cru")}${opt("preparado", "Preparado", food.food_state === "preparado")}</select>`)}
    ${num("price_per_kg", "Preço por kg ou litro (R$)", 'min="0"')}
    ${num("raw_to_prepared", "Rendimento (g preparados por g cru)", 'min="0.11" max="10"')}
    ${num("ml_density", "Densidade (g por mL)", 'min="0.21" max="3"')}
    ${food.is_custom ? `${num("kcal_100g", "kcal por 100 g", 'min="0"')}${num("protein_100g", "Proteína (g)", 'min="0"')}${num("carbs_100g", "Carboidratos (g)", 'min="0"')}
      ${num("fat_100g", "Gordura (g)", 'min="0"')}${num("fiber_100g", "Fibras (g)", 'min="0"')}${num("unit_weight_g", "Peso de 1 unidade (g)", 'min="0.1"')}
      ${field("Fonte", `<input name="source" maxlength="120" value="${esc(food.source || "")}" placeholder="Ex.: rótulo do fabricante">`)}` : ""}
    </div><p class="muted">O rendimento converte o peso preparado do plano em peso cru na lista de compras (ex.: arroz ≈ 2,5). Use o valor que você observa em casa.</p>
    <div class="module-actions"><button class="btn btn-primary">Salvar</button></div></form>`);
  const form = body.querySelector("#food-form");
  form.addEventListener("submit", action(null, async () => {
    const payload = {};
    for (const [key, value] of new FormData(form)) payload[key] = form.elements[key].type === "number" ? (value === "" ? null : Number(value)) : value;
    await send(`${api}/foods/${food.id}`, payload, "PUT");
    showToast("Alimento atualizado.");
    closeSheet();
    refresh();
  }));
}
