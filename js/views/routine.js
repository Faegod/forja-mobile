/**
 * Minha Rotina (tela inicial) e Histórico por dia.
 * Os números vêm sempre da API; nada aqui é simulado.
 */
import { apiRequest, showToast } from "../api.js";
import { closeSheet, openSheet } from "../sheet.js";
import { mountBriefing } from "./briefing.js";
import { openMealFlow } from "./meals.js";
import { action, dateBr, empty, esc, field, format, localDay, localTime, meals, opt, send } from "./shared.js";

const api = "/api/routine";
const ICONS = { alimentacao: "i-alimentacao", treino: "i-treino", hidratacao: "i-hidratacao", sono: "i-sono" };
const KINDS = {
  acordar: "Acordar", trabalho: "Trabalho", refeicao: "Refeição", treino: "Treino",
  cardio: "Cardio", estudo: "Estudo", dormir: "Dormir", outro: "Outro",
};
const WEEKDAYS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"]; // segunda = 0, como no servidor
const SHORTCUTS = [
  ["alimentacao", "Alimentação", "i-alimentacao"], ["workout", "Treinos", "i-treino"], ["recuperacao", "Recuperação", "i-sono"], ["habitos", "Hábitos e Rotina", "i-metas"], ["semana", "Revisão semanal", "i-progresso"],
  ["exercises", "Exercícios", "i-exercicios"], ["progress", "Progresso", "i-progresso"],
  ["profile", "Metas", "i-metas"], ["chat", "Coach", "i-coach"], ["ia", "Central de IA", "i-ia"],
];

const icon = (id) => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;
const pct = (value) => Math.round(Math.min(Math.max(value ?? 0, 0), 1) * 100);
const liters = (ml) => (Number(ml || 0) / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
const longDate = (iso) => new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long" })
  .format(new Date(`${iso}T12:00:00`));
const greeting = (time) => {
  const hour = Number(time.slice(0, 2));
  return hour >= 5 && hour < 12 ? "Bom dia" : hour >= 12 && hour < 18 ? "Boa tarde" : "Boa noite";
};
const weekdayLabel = (days) => days === "0123456" ? "Todos os dias" : days === "01234" ? "Dias úteis"
  : days === "56" ? "Fim de semana" : [...days].map((d) => WEEKDAYS[Number(d)]).join(", ");
const bar = (value, label) => `<span class="bar" role="progressbar" aria-label="${esc(label)}" aria-valuemin="0"
  aria-valuemax="100" aria-valuenow="${pct(value)}"><i style="--to:${pct(value)}%"></i></span>`;

function loadToday() {
  return apiRequest(`${api}/today?day=${localDay()}&time=${localTime()}`);
}

// ==============================================================================
// Minha Rotina
// ==============================================================================
function cardValue(module) {
  switch (module.key) {
    case "alimentacao": return `<b>${format(module.value, 0)}</b><span>/ ${format(module.target, 0)} kcal</span>`;
    case "hidratacao": return `<b>${liters(module.value)}</b><span>/ ${liters(module.target)} L</span>`;
    case "treino": return `<b class="as-text">${esc(module.value)}</b>`;
    case "sono": return module.value == null ? '<b class="as-text is-empty">Sem registro</b>'
      : `<b>${format(module.value, 1)}</b><span>h dormidas</span>`;
    default: return "";
  }
}

function statusBadge(module) {
  if (module.done) return '<span class="badge badge-emerald">Feito</span>';
  if (module.status === "descanso") return '<span class="badge">Descanso</span>';
  return "";
}

function moduleCard(module, index) {
  return `<button type="button" class="life-card" data-module="${module.key}" style="--i:${index}">
    <span class="life-card-head"><span class="life-icon">${icon(ICONS[module.key])}</span>
      <span class="life-title">${esc(module.title)}</span>${statusBadge(module)}</span>
    <span class="life-value">${cardValue(module)}</span>
    ${module.progress == null ? "" : bar(module.progress, module.title)}
    <span class="life-detail">${esc(module.detail || "")}</span></button>`;
}

function summaryLine(data) {
  const byKey = Object.fromEntries(data.modules.map((module) => [module.key, module]));
  const parts = [];
  if (byKey.alimentacao?.visible) parts.push(`${format(byKey.alimentacao.value, 0)} kcal`);
  if (byKey.hidratacao?.visible) parts.push(`${liters(byKey.hidratacao.value)} L de água`);
  if (byKey.treino?.visible) parts.push(byKey.treino.done ? "treino feito"
    : byKey.treino.time ? `treino às ${byKey.treino.time}` : byKey.treino.status === "descanso" ? "dia de descanso" : "");
  return parts.filter(Boolean).join(" · ") || "Nada registrado ainda hoje.";
}

function progressRing({ done, total }) {
  const ratio = total ? done / total : 0;
  const length = 2 * Math.PI * 26;
  return `<div class="ring" role="img" aria-label="${done} de ${total} metas do dia">
    <svg viewBox="0 0 64 64"><circle class="ring-track" cx="32" cy="32" r="26"/>
      <circle class="ring-fill" cx="32" cy="32" r="26" style="--len:${length};--off:${length * (1 - ratio)}"/></svg>
    <span><b>${done}</b>/${total}</span></div>`;
}

function renderRoutine(root, data) {
  const visible = data.modules.filter((module) => module.visible);
  const firstName = String(data.name || "").trim().split(/\s+/)[0];
  const next = data.next_activity;
  root.innerHTML = `<div class="module-stack">
    <section class="card routine-hero">
      <div class="hero-main">
        <p class="today-date">${esc(longDate(data.day))}</p>
        <h2 class="today-title">${greeting(data.time)}${firstName ? `, ${esc(firstName)}` : ""}</h2>
        <p class="hero-summary">${esc(summaryLine(data))}</p>
      </div>
      <div class="hero-side">
        ${progressRing(data.progress)}
        <div class="hero-next"><small>Próxima atividade</small>
          <strong>${next ? `${esc(next.start_time)} · ${esc(next.title)}` : "Nada mais na agenda hoje"}</strong></div>
      </div>
      <button type="button" class="btn btn-secondary hero-customize" id="routine-customize">Personalizar</button>
    </section>
    <div id="briefing-slot"></div>
    <div class="life-grid">${visible.map(moduleCard).join("") || empty("Todos os cards estão ocultos. Use Personalizar para escolher o que mostrar.")}</div>
    <div class="module-grid">
      <section class="card module-card"><div class="card-header"><div><h2 class="card-title">Agenda de hoje</h2></div></div>
        ${data.schedule.length ? `<ol class="timeline">${data.schedule.map((item) => `<li class="${item.past ? "is-past" : ""}">
          <time>${esc(item.start_time)}</time><span>${esc(item.title)}</span><small>${esc(KINDS[item.kind] || "")}</small></li>`).join("")}</ol>`
          : empty("Nenhum horário para hoje. Em Personalizar › Agenda você cadastra acordar, trabalho, treino e sono.")}
      </section>
      <section class="card module-card"><div class="card-header"><div><h2 class="card-title">Módulos</h2></div></div>
        <div class="shortcut-grid">${SHORTCUTS.map(([route, label, id]) => `<button type="button" class="shortcut" data-go="${route}">
          ${icon(id)}<span>${label}</span></button>`).join("")}</div>
      </section>
    </div></div>`;
}

export async function renderRoutineView(root, navigate) {
  let data = await loadToday();
  if (!root.isConnected) return;
  const refresh = async () => {
    data = await loadToday();
    if (root.isConnected) paint();
    return data;
  };
  const paint = () => {
    renderRoutine(root, data);
    root.querySelectorAll("[data-module]").forEach((button) => button.addEventListener("click", () => {
      openModule(button.dataset.module, data, refresh, navigate);
    }));
    root.querySelectorAll("[data-go]").forEach((button) => button.addEventListener("click", () => navigate(button.dataset.go)));
    root.querySelector("#routine-customize").addEventListener("click", () => openCustomize("cards", refresh));
    const slot = root.querySelector("#briefing-slot");
    if (briefing) {  // repintar a rotina reaproveita o briefing (sem nova geração) e relê o painel
      slot.replaceWith(briefing.root);
      if (!briefing.busy) briefing.reload();
    } else {
      briefing = mountBriefing(slot, { openModule: (key) => openModule(key, data, refresh, navigate), onRecord: refresh });
    }
  };
  let briefing = null;
  paint();
}

// ------------------------------------------------------------------------------
// Registro rápido por módulo
// ------------------------------------------------------------------------------
function openModule(key, data, refresh, navigate) {
  const module = data.modules.find((item) => item.key === key);
  const go = (route) => { closeSheet(); navigate(route); };
  const reopen = async () => openModule(key, await refresh(), refresh, navigate);
  if (key === "hidratacao") return waterSheet(module, data.day, reopen, go);
  if (key === "alimentacao") return openMealFlow({ onDone: refresh, go });
  if (key === "treino") return trainingSheet(module, go);
  if (key === "sono") return sleepSheet(module, data.day, reopen);
}

function waterSheet(module, day, reopen, go) {
  const filled = pct(module.progress);
  const body = openSheet("Hidratação", `<div class="water-sheet">
    <div class="bottle" style="--fill:${filled}%" role="img" aria-label="${filled}% da meta de água">
      <div class="bottle-water"></div><span>${liters(module.value)} L</span></div>
    <div class="module-stack">
      <p class="muted">Meta ${liters(module.target)} L · ${esc(module.detail)}</p>
      <div class="quick-amounts">${[150, 250, 350, 500, 750, 1000].map((ml) =>
        `<button type="button" class="btn btn-secondary" data-ml="${ml}">+${ml === 1000 ? "1 L" : `${ml} mL`}</button>`).join("")}</div>
      <form class="module-row" id="water-custom">${field("Outra quantidade (mL)",
        '<input name="amount" type="number" min="10" max="3000" step="10" required inputmode="numeric">')}
        <button class="btn btn-primary">Adicionar</button></form>
    </div></div>
    <h3 class="module-heading">Registros de hoje</h3>
    ${module.entries.length ? `<ul class="entry-list">${module.entries.slice().reverse().map((entry) => `<li>
      <span><b>${format(entry.amount_ml, 0)} mL</b><small>${esc(entry.created_at.slice(11, 16))}</small></span>
      <button type="button" class="btn btn-ghost-danger" data-undo="${entry.id}">Desfazer</button></li>`).join("")}</ul>`
      : empty("Nenhum registro de água hoje.")}
    <div class="module-actions"><button type="button" class="btn btn-secondary" data-open="nutrition">Abrir Alimentação</button></div>`);
  const add = async (amount) => {
    await send("/api/nutrition/water", { log_date: day, amount_ml: amount });
    showToast(`+${format(amount, 0)} mL registrados.`);
    await reopen();
  };
  body.querySelectorAll("[data-ml]").forEach((button) => button.addEventListener("click", action(button, () => add(Number(button.dataset.ml)))));
  const form = body.querySelector("#water-custom");
  form.addEventListener("submit", action(null, () => add(Number(form.elements.amount.value))));
  body.querySelectorAll("[data-undo]").forEach((button) => button.addEventListener("click", action(button, async () => {
    await apiRequest(`/api/nutrition/water/${button.dataset.undo}`, { method: "DELETE" });
    showToast("Registro de água desfeito.");
    await reopen();
  })));
  body.querySelector("[data-open]").addEventListener("click", () => go("nutrition"));
}

function trainingSheet(module, go) {
  const plan = module.plan;
  const sessions = module.sessions || [];
  const body = openSheet("Treino", `${sessions.length ? `<h3 class="module-heading">Registrado hoje</h3><ul class="entry-list">${sessions.map((s) => `<li>
      <span><b>${esc(s.title)}</b><small>${s.total_sets} séries · ${format(s.total_volume_kg, 0)} kg de volume · ${s.duration_minutes} min</small></span></li>`).join("")}</ul>` : ""}
    ${plan ? `<div class="plan-summary"><small>${esc(plan.routine_name)}</small><b>${esc(plan.day_name)}</b>
      <span>${plan.exercises} exercícios · ${plan.sets} séries planejadas${module.time ? ` · ${esc(module.time)}` : ""}</span></div>
      <p class="muted">Sugestão em rodízio: o dia seguinte ao último treino registrado da rotina ativa.</p>`
      : empty("Nenhuma rotina ativa. Ative uma rotina na tela Treinos.")}
    <p class="muted">${esc(module.detail || "")}</p>
    <div class="module-actions"><button type="button" class="btn btn-primary" data-open="workout">${sessions.length ? "Abrir Treinos" : "Iniciar treino"}</button></div>`);
  body.querySelector("[data-open]").addEventListener("click", () => go("workout"));
}

function scale(name, current) {
  return `<div class="scale" role="radiogroup">${[1, 2, 3, 4, 5].map((value) => `<label>
    <input type="radio" name="${name}" value="${value}" ${Number(current) === value ? "checked" : ""} required><span>${value}</span></label>`).join("")}</div>`;
}

function sleepSheet(module, day, reopen) {
  const current = module.checkin || {};
  const body = openSheet("Sono", `<form id="sleep-form" class="module-stack">
    ${field("Horas dormidas", `<input name="sleep_hours" type="number" min="0" max="20" step="0.25" inputmode="decimal" required value="${current.sleep_hours ?? ""}">`)}
    <fieldset class="scale-field"><legend>Qualidade do sono (1 a 5)</legend>${scale("sleep_quality", current.sleep_quality)}</fieldset>
    <fieldset class="scale-field"><legend>Energia ao acordar (1 a 5)</legend>${scale("energy_level", current.energy_level)}</fieldset>
    <p class="muted">Registro de ${esc(dateBr(day))}. Salvar de novo substitui os valores do dia.</p>
    <div class="module-actions"><button class="btn btn-primary">${module.checkin ? "Atualizar" : "Salvar"}</button></div></form>`);
  const form = body.querySelector("#sleep-form");
  form.addEventListener("submit", action(null, async () => {
    const values = Object.fromEntries(new FormData(form));
    await send("/api/progress/checkins", {
      log_date: day, sleep_hours: Number(values.sleep_hours),
      sleep_quality: Number(values.sleep_quality), energy_level: Number(values.energy_level),
    });
    showToast("Sono registrado.");
    await reopen();
  }));
}

// ------------------------------------------------------------------------------
// Personalização: cards, agenda e planejamento
// ------------------------------------------------------------------------------
function tabs(active) {
  return `<div class="segmented" role="tablist">${[["cards", "Cards"], ["agenda", "Agenda"], ["plano", "Planejamento"]].map(([key, label]) =>
    `<button type="button" role="tab" aria-selected="${key === active}" class="${key === active ? "active" : ""}" data-tab="${key}">${label}</button>`).join("")}</div>`;
}

async function openCustomize(tab, refresh) {
  const show = (name) => openCustomize(name, refresh);
  if (tab === "cards") return customizeCards(show, refresh);
  if (tab === "agenda") return customizeSchedule(show, refresh);
  return customizePlanning(show);
}

function bindTabs(body, show) {
  body.querySelectorAll("[data-tab]").forEach((button) => button.addEventListener("click", () => show(button.dataset.tab)));
}

async function customizeCards(show, refresh) {
  const { modules } = await apiRequest(`${api}/layout`);
  const draw = () => {
    const body = openSheet("Personalizar", `${tabs("cards")}
      <p class="muted">Escolha a ordem e quais cards aparecem na Minha Rotina. Outros módulos chegam nas próximas fases.</p>
      <ul class="reorder-list">${modules.map((item, index) => `<li>
        <label class="module-check"><input type="checkbox" data-visible="${index}" ${item.visible ? "checked" : ""}> ${esc(item.title)}</label>
        <span class="reorder-actions">
          <button type="button" class="icon-btn" data-move="${index}" data-step="-1" aria-label="Subir ${esc(item.title)}" ${index === 0 ? "disabled" : ""}>↑</button>
          <button type="button" class="icon-btn" data-move="${index}" data-step="1" aria-label="Descer ${esc(item.title)}" ${index === modules.length - 1 ? "disabled" : ""}>↓</button>
        </span></li>`).join("")}</ul>
      <div class="module-actions"><button type="button" class="btn btn-primary" id="layout-save">Salvar ordem</button></div>`);
    bindTabs(body, show);
    body.querySelectorAll("[data-visible]").forEach((box) => box.addEventListener("change", () => {
      modules[Number(box.dataset.visible)].visible = box.checked;
    }));
    body.querySelectorAll("[data-move]").forEach((button) => button.addEventListener("click", () => {
      const from = Number(button.dataset.move);
      const to = from + Number(button.dataset.step);
      [modules[from], modules[to]] = [modules[to], modules[from]];
      draw();
    }));
    const save = body.querySelector("#layout-save");
    save.addEventListener("click", action(save, async () => {
      const result = await send(`${api}/layout`, { modules: modules.map(({ key, visible }) => ({ key, visible })) }, "PUT");
      showToast(result.message_pt);
      closeSheet();
      await refresh();
    }));
  };
  draw();
}

async function customizeSchedule(show, refresh, editing = null) {
  const items = await apiRequest(`${api}/schedule`);
  const item = editing || { title: "", kind: "outro", start_time: "", weekdays: "0123456", is_active: true };
  const body = openSheet("Personalizar", `${tabs("agenda")}
    ${items.length ? `<ul class="entry-list">${items.map((row) => `<li class="${row.is_active ? "" : "is-off"}">
      <span><b>${esc(row.start_time)} · ${esc(row.title)}</b><small>${esc(KINDS[row.kind])} · ${esc(weekdayLabel(row.weekdays))}${row.is_active ? "" : " · pausado"}</small></span>
      <span class="reorder-actions"><button type="button" class="btn btn-secondary" data-edit="${row.id}">Editar</button>
      <button type="button" class="btn btn-ghost-danger" data-remove="${row.id}">Excluir</button></span></li>`).join("")}</ul>`
      : empty("Nenhum horário cadastrado.")}
    <h3 class="module-heading">${editing ? "Editar horário" : "Novo horário"}</h3>
    <form id="schedule-form" class="module-stack">
      <div class="module-fields">
        ${field("Atividade", `<input name="title" maxlength="80" required value="${esc(item.title)}" placeholder="Ex.: Treino">`)}
        ${field("Tipo", `<select name="kind">${Object.entries(KINDS).map(([key, label]) => opt(key, label, key === item.kind)).join("")}</select>`)}
        ${field("Horário", `<input name="start_time" type="time" required value="${esc(item.start_time)}">`)}
      </div>
      <fieldset class="scale-field"><legend>Dias da semana</legend>
        <div class="weekday-chips">${WEEKDAYS.map((label, index) => `<label><input type="checkbox" name="day" value="${index}" ${item.weekdays.includes(String(index)) ? "checked" : ""}><span>${label}</span></label>`).join("")}</div>
        <div class="module-actions"><button type="button" class="btn btn-ghost-danger" data-preset="0123456">Todos</button>
          <button type="button" class="btn btn-ghost-danger" data-preset="01234">Dias úteis</button>
          <button type="button" class="btn btn-ghost-danger" data-preset="56">Fim de semana</button></div>
      </fieldset>
      <label class="module-check"><input type="checkbox" name="is_active" ${item.is_active ? "checked" : ""}> Ativo</label>
      <div class="module-actions"><button class="btn btn-primary">${editing ? "Salvar alterações" : "Adicionar à agenda"}</button>
        ${editing ? '<button type="button" class="btn btn-secondary" id="schedule-cancel">Cancelar edição</button>' : ""}</div>
    </form>`);
  bindTabs(body, show);
  const form = body.querySelector("#schedule-form");
  body.querySelectorAll("[data-preset]").forEach((button) => button.addEventListener("click", () => {
    form.querySelectorAll('[name="day"]').forEach((box) => { box.checked = button.dataset.preset.includes(box.value); });
  }));
  body.querySelector("#schedule-cancel")?.addEventListener("click", () => customizeSchedule(show, refresh));
  body.querySelectorAll("[data-edit]").forEach((button) => button.addEventListener("click", () =>
    customizeSchedule(show, refresh, items.find((row) => row.id === Number(button.dataset.edit)))));
  body.querySelectorAll("[data-remove]").forEach((button) => button.addEventListener("click", action(button, async () => {
    if (!window.confirm("Excluir este horário da agenda?")) return;
    await apiRequest(`${api}/schedule/${button.dataset.remove}`, { method: "DELETE" });
    showToast("Horário excluído.");
    await refresh();
    await customizeSchedule(show, refresh);
  })));
  form.addEventListener("submit", action(null, async () => {
    const days = [...form.querySelectorAll('[name="day"]:checked')].map((box) => box.value).join("");
    if (!days) throw new Error("Escolha pelo menos um dia da semana.");
    const payload = { title: form.elements.title.value.trim(), kind: form.elements.kind.value,
      start_time: form.elements.start_time.value, weekdays: days, is_active: form.elements.is_active.checked };
    await send(editing ? `${api}/schedule/${editing.id}` : `${api}/schedule`, payload, editing ? "PUT" : "POST");
    showToast(editing ? "Horário atualizado." : "Horário adicionado.");
    await refresh();
    await customizeSchedule(show, refresh);
  }));
}

async function customizePlanning(show) {
  const plan = await apiRequest(`${api}/planning`);
  const num = (name, label, attrs) => field(label, `<input name="${name}" type="number" ${attrs} value="${plan[name] ?? ""}">`);
  const text = (name, label, max) => field(label, `<input name="${name}" maxlength="${max}" value="${esc(plan[name] ?? "")}">`);
  const body = openSheet("Personalizar", `${tabs("plano")}
    <p class="muted">Metas de longo prazo e contexto da sua rotina. Calorias, macros, idade e altura ficam em Metas.</p>
    <form id="planning-form" class="module-stack">
      <div class="module-fields">
        ${num("reference_weight_kg", "Peso inicial de referência (kg)", 'min="26" max="349" step="0.1"')}
        ${num("target_weight_kg", "Peso desejado (kg)", 'min="26" max="349" step="0.1"')}
        ${num("weekly_gain_min_g", "Ganho semanal mínimo (g)", 'min="-2000" max="2000" step="10"')}
        ${num("weekly_gain_max_g", "Ganho semanal máximo (g)", 'min="-2000" max="2000" step="10"')}
        ${num("fiber_min_g", "Fibras mínimas (g)", 'min="5" max="100"')}
        ${num("fiber_max_g", "Fibras máximas (g)", 'min="5" max="100"')}
        ${num("workout_duration_min", "Duração do treino (min)", 'min="10" max="300"')}
      </div>
      ${text("physique_goal", "Físico desejado", 200)}
      <div class="module-fields">
        ${text("training_experience", "Experiência em musculação", 60)}
        ${text("gym_type", "Academia", 60)}
        ${text("work_activity", "Atividade no trabalho", 60)}
        ${text("timezone", "Fuso horário", 60)}
      </div>
      <div class="module-actions"><button class="btn btn-primary">Salvar planejamento</button></div>
    </form>`);
  bindTabs(body, show);
  const form = body.querySelector("#planning-form");
  form.addEventListener("submit", action(null, async () => {
    const payload = {};
    for (const [key, value] of new FormData(form)) {
      const input = form.elements[key];
      payload[key] = input.type === "number" ? (value === "" ? null : Number(value)) : value.trim();
    }
    const result = await send(`${api}/planning`, payload, "PUT");
    showToast(result.message_pt);
  }));
}

// ==============================================================================
// Histórico
// ==============================================================================
const MONTHS = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" });
const shiftDay = (iso, delta) => {
  const day = new Date(`${iso}T12:00:00`);
  day.setDate(day.getDate() + delta);
  return localDay(day);
};
const shiftMonth = (month, delta) => {
  const day = new Date(`${month}-15T12:00:00`);
  day.setMonth(day.getMonth() + delta);
  return localDay(day).slice(0, 7);
};

function calendarGrid(month, marks, selected) {
  const first = new Date(`${month}-01T12:00:00`);
  const offset = (first.getDay() + 6) % 7; // segunda primeiro
  const total = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const today = localDay();
  const cells = Array.from({ length: offset }, () => '<span class="cal-blank"></span>');
  for (let day = 1; day <= total; day += 1) {
    const iso = `${month}-${String(day).padStart(2, "0")}`;
    const mark = marks[iso] || {};
    const dots = [["meals", "food"], ["water_ml", "water"], ["workouts", "workout"], ["sleep_hours", "sleep"], ["weight_kg", "weight"]]
      .filter(([key]) => mark[key]).map(([, cls]) => `<i class="dot-${cls}"></i>`).join("");
    cells.push(`<button type="button" class="cal-day${iso === selected ? " is-selected" : ""}${iso === today ? " is-today" : ""}"
      data-day="${iso}" aria-label="${esc(longDate(iso))}${dots ? ", com registros" : ""}"><span>${day}</span><span class="cal-dots">${dots}</span></button>`);
  }
  return `<div class="cal-head">${WEEKDAYS.map((label) => `<span>${label}</span>`).join("")}</div><div class="cal-grid">${cells.join("")}</div>`;
}

function historyDetail(data) {
  const sections = [];
  const n = data.nutrition;
  if (n.items.length) {
    const groups = {};
    n.items.forEach((item) => { (groups[item.meal_type] ||= []).push(item); });
    sections.push(`<section><h3 class="module-heading">Alimentação · ${format(n.totals.kcal, 0)} / ${format(n.targets.kcal, 0)} kcal</h3>
      <p class="muted">Proteína ${format(n.totals.protein_g, 0)} g · carboidratos ${format(n.totals.carbs_g, 0)} g · gordura ${format(n.totals.fat_g, 0)} g · fibras ${format(n.totals.fiber_g, 0)} g</p>
      ${Object.entries(groups).map(([type, items]) => `<h4 class="history-group">${esc(meals[type] || type)} · ${esc(items[0].meal_time)}</h4>
        <ul class="entry-list">${items.map((item) => `<li><span><b>${esc(item.food_name)}</b>
          <small>${format(item.grams, 0)} g${item.is_estimated ? " (estimado)" : ""} · ${format(item.kcal, 0)} kcal · ${format(item.protein_g, 1)} g proteína</small></span>
          <button type="button" class="btn btn-ghost-danger" data-del-meal="${item.id}">Excluir</button></li>`).join("")}</ul>`).join("")}</section>`);
  }
  if (data.water.length) {
    const total = data.water.reduce((sum, entry) => sum + entry.amount_ml, 0);
    sections.push(`<section><h3 class="module-heading">Água · ${liters(total)} L</h3><ul class="entry-list">${data.water.map((entry) => `<li>
      <span><b>${format(entry.amount_ml, 0)} mL</b><small>${esc(entry.created_at.slice(11, 16))}</small></span>
      <button type="button" class="btn btn-ghost-danger" data-del-water="${entry.id}">Excluir</button></li>`).join("")}</ul></section>`);
  }
  if (data.workouts.length) {
    sections.push(`<section><h3 class="module-heading">Treino</h3><ul class="entry-list">${data.workouts.map((s) => `<li>
      <span><b>${esc(s.title)}</b><small>${s.total_sets} séries · ${format(s.total_volume_kg, 0)} kg de volume · ${s.duration_minutes} min${s.prs_count ? ` · ${s.prs_count} PR` : ""}</small></span></li>`).join("")}</ul></section>`);
  }
  if (data.weight) sections.push(`<section><h3 class="module-heading">Peso</h3><p><b>${format(data.weight.weight_kg, 1)} kg</b></p></section>`);
  if (data.checkin) {
    const c = data.checkin;
    sections.push(`<section><h3 class="module-heading">Sono e energia</h3><p>${[c.sleep_hours != null ? `${format(c.sleep_hours, 1)} h dormidas` : "horas não registradas",
      c.sleep_quality ? `qualidade ${c.sleep_quality}/5` : "", c.energy_level ? `energia ${c.energy_level}/5` : ""].filter(Boolean).join(" · ")}</p></section>`);
  }
  if (data.measurement) {
    const labels = { chest_cm: "Peito", waist_cm: "Cintura", abdomen_cm: "Abdômen", hip_cm: "Quadril", arm_right_cm: "Braço dir.",
      arm_left_cm: "Braço esq.", thigh_right_cm: "Coxa dir.", thigh_left_cm: "Coxa esq.", calf_cm: "Panturrilha", shoulders_cm: "Ombros" };
    const filled = Object.entries(labels).filter(([key]) => data.measurement[key] != null);
    sections.push(`<section><h3 class="module-heading">Medidas</h3><p>${filled.map(([key, label]) => `${label} ${format(data.measurement[key], 1)} cm`).join(" · ")}</p></section>`);
  }
  return sections.join("") || empty("Nenhum registro neste dia.");
}

export async function renderHistoryView(root) {
  let selected = localDay();
  let month = selected.slice(0, 7);
  root.innerHTML = `<div class="module-grid history-layout">
    <section class="card module-card"><div class="cal-nav">
      <button type="button" class="icon-btn" data-month="-1" aria-label="Mês anterior">‹</button>
      <h2 class="card-title" id="hist-month"></h2>
      <button type="button" class="icon-btn" data-month="1" aria-label="Próximo mês">›</button></div>
      <div id="hist-calendar"></div>
      <div class="cal-legend"><span><i class="dot-food"></i>Alimentação</span><span><i class="dot-water"></i>Água</span>
        <span><i class="dot-workout"></i>Treino</span><span><i class="dot-sleep"></i>Sono</span><span><i class="dot-weight"></i>Peso</span></div>
    </section>
    <section class="card module-card"><div class="cal-nav">
      <button type="button" class="icon-btn" data-day-step="-1" aria-label="Dia anterior">‹</button>
      <h2 class="card-title" id="hist-day-title"></h2>
      <button type="button" class="icon-btn" data-day-step="1" aria-label="Próximo dia">›</button></div>
      <div id="hist-detail" aria-live="polite"><div class="skeleton module-skeleton"></div></div>
    </section></div>`;
  const calendarBox = root.querySelector("#hist-calendar");
  const detailBox = root.querySelector("#hist-detail");

  async function drawCalendar() {
    root.querySelector("#hist-month").textContent = MONTHS.format(new Date(`${month}-15T12:00:00`));
    const { days } = await apiRequest(`${api}/calendar/${month}`);
    if (!root.isConnected) return;
    calendarBox.innerHTML = calendarGrid(month, days, selected);
    calendarBox.querySelectorAll("[data-day]").forEach((button) => button.addEventListener("click", () => selectDay(button.dataset.day)));
  }

  async function drawDay() {
    root.querySelector("#hist-day-title").textContent = longDate(selected);
    detailBox.innerHTML = '<div class="skeleton module-skeleton"></div>';
    try {
      const data = await apiRequest(`${api}/day/${selected}`);
      if (!root.isConnected) return;
      detailBox.innerHTML = historyDetail(data);
    } catch (err) {
      detailBox.innerHTML = `<div class="alert-box warning">${esc(err.message)}</div>`;
      return;
    }
    detailBox.querySelectorAll("[data-del-meal]").forEach((button) => button.addEventListener("click", action(button, async () => {
      if (!window.confirm("Excluir este alimento do registro do dia?")) return;
      await apiRequest(`/api/nutrition/meals/${button.dataset.delMeal}`, { method: "DELETE" });
      showToast("Alimento excluído.");
      await Promise.all([drawDay(), drawCalendar()]);
    })));
    detailBox.querySelectorAll("[data-del-water]").forEach((button) => button.addEventListener("click", action(button, async () => {
      if (!window.confirm("Excluir este registro de água?")) return;
      await apiRequest(`/api/nutrition/water/${button.dataset.delWater}`, { method: "DELETE" });
      showToast("Registro de água excluído.");
      await Promise.all([drawDay(), drawCalendar()]);
    })));
  }

  async function selectDay(day) {
    selected = day;
    const changedMonth = day.slice(0, 7) !== month;
    month = day.slice(0, 7);
    await Promise.all([drawDay(), changedMonth ? drawCalendar() : Promise.resolve(
      calendarBox.querySelectorAll("[data-day]").forEach((button) => button.classList.toggle("is-selected", button.dataset.day === day)),
    )]);
  }

  root.querySelectorAll("[data-month]").forEach((button) => button.addEventListener("click", action(button, async () => {
    month = shiftMonth(month, Number(button.dataset.month));
    await drawCalendar();
  })));
  root.querySelectorAll("[data-day-step]").forEach((button) => button.addEventListener("click", action(button, () =>
    selectDay(shiftDay(selected, Number(button.dataset.dayStep))))));
  await Promise.all([drawCalendar(), drawDay()]);
}
