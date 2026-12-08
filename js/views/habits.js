/**
 * Hábitos e Rotina (Fase 9.6): checklist do dia, hábitos personalizáveis, suplementação registrada pelo usuário,
 * agenda, consistência (7/30/90 dias, semanas, meses, heatmap), histórico, lembretes locais e análise opcional da IA.
 * Tudo calculado dos registros, sem IA. Nada aqui prescreve doses nem altera hábitos, horários ou metas sozinho.
 */
import { apiRequest, showToast } from "../api.js";
import { openSheet, closeSheet } from "../sheet.js";
import { disableNotifications, enableNotifications, notificationsEnabled, notificationsSupported, refreshHabitReminders } from "../reminders.js";
import { action, dateBr, esc, format, localDay, localTime } from "./shared.js";
import { aiBlock, runAi } from "./workout_coach.js";

const api = "/api/habits";
const n = (v, d = 1) => (v === null || v === undefined ? "—" : format(v, d));
const pct = (v) => (v === null || v === undefined ? "—" : `${v}%`);
const badge = (label, color) => `<span class="badge badge-${color}">${esc(label)}</span>`;
const STATUS = {
  concluido: ["Concluído", "emerald"], parcial: ["Parcial", "amber"], nao_realizado: ["Não realizado", "red"],
  sem_registro: ["Sem registro", "muted"], pendente: ["Pendente", "blue"], nao_programado: ["Não programado", "muted"],
  pausado: ["Pausado", "muted"], flexivel: ["Meta semanal", "blue"], antes_inicio: ["Antes do início", "muted"],
};
const TRACK = { conclusao: "Conclusão simples", quantidade: "Quantidade", duracao: "Duração", contagem: "Contagem" };
const FREQ = { diaria: "Todos os dias", dias: "Dias específicos", semanal: "Vezes por semana" };
const SRC = { manual: "Registro manual", agua: "Água registrada", treino: "Treino registrado", sono: "Sono do check-in", refeicoes: "Refeições registradas" };
const SRC_ROUTE = { agua: "alimentacao", treino: "workout", sono: "recuperacao", refeicoes: "alimentacao" };
const COLORS = { blue: "Azul", emerald: "Verde", amber: "Âmbar", red: "Vermelho", violet: "Violeta", slate: "Cinza" };
const SUPP_UNITS = { g: "g", mg: "mg", mcg: "mcg", ml: "ml", capsula: "cápsula(s)", comprimido: "comprimido(s)", dose: "dose(s)", gota: "gota(s)", scoop: "scoop(s)" };
const WD = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const st = (s) => STATUS[s] || [s, "muted"];
const sel = (name, map, value) => `<select name="${name}">${Object.entries(map).map(([k, v]) => `<option value="${esc(k)}" ${k === value ? "selected" : ""}>${esc(v)}</option>`).join("")}</select>`;
const fieldset = (label, inner, extra = "") => `<label class="module-field" ${extra}><span>${esc(label)}</span>${inner}</label>`;
const weekdaysPicker = (value = "0123456") => `<fieldset class="hb-days"><legend>Dias</legend>${WD.map((d, i) =>
  `<label><input type="checkbox" name="wd" value="${i}" ${value.includes(String(i)) ? "checked" : ""}><span>${d}</span></label>`).join("")}</fieldset>`;
const valueText = (h, v) => (v === null || v === undefined ? "—" : h.tracking === "conclusao" ? (v > 0 ? "feito" : "não") : `${n(v)} ${esc(h.unit)}`);

// ------------------------------------------------------------------------------ cards
function todayCard(d) {
  const t = d.today;
  const share = t.scheduled ? Math.round((t.done / t.scheduled) * 100) : null;
  const rem = d.reminders;
  const notif = !notificationsSupported() ? "Este navegador não oferece notificações; os lembretes aparecem dentro do app."
    : notificationsEnabled() ? "Notificações do navegador ativas (só com o app aberto)." : Notification.permission === "denied"
      ? "Notificações bloqueadas no navegador; os lembretes aparecem dentro do app." : "Lembretes aparecem dentro do app. Notificações do navegador são opcionais.";
  return `<section class="card nc-card"><div class="card-header"><div><h2 class="card-title">Hoje</h2>
      <p class="card-subtitle">${dateBr(d.day)} · hábitos programados para hoje</p></div></div>
    <div class="hb-progress"><strong>${t.done} de ${t.scheduled}</strong><span>concluído(s)</span>
      <div class="hb-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${share ?? 0}"><i style="width:${share ?? 0}%"></i></div></div>
    ${t.pending.length ? `<p class="bf-note">Pendentes: ${esc(t.pending.join(" · "))}</p>` : ""}
    <h3 class="hb-sub">Lembretes de hoje</h3>
    ${rem.length ? `<ul class="rc-list">${rem.map((r) => `<li>${badge(r.due ? "Agora" : r.time, r.due ? "amber" : "muted")}<span><b>${esc(r.name)}</b>
      <small>${r.kind === "suplemento" ? "Suplemento planejado (registre só se tomou)" : "Hábito"} · ${esc(r.time)}</small></span></li>`).join("")}</ul>`
      : `<p class="muted">Nenhum lembrete pendente.</p>`}
    <p class="bf-note">${esc(notif)}</p>
    ${notificationsSupported() && Notification.permission !== "denied" ? `<button type="button" class="btn btn-secondary" data-notify>${notificationsEnabled() ? "Desativar notificações" : "Ativar notificações do navegador"}</button>` : ""}
  </section>`;
}

function habitControl(h) {
  const today = h.today;
  if (!today || ["nao_programado", "pausado", "antes_inicio"].includes(today.status)) return "";
  if (h.source !== "manual") {
    return `<small>${esc(SRC[h.source])}: ${valueText(h, today.value)}${today.target ? ` de ${n(today.target)} ${esc(h.unit)}` : ""}</small>
      <a class="btn btn-secondary btn-sm" href="#${SRC_ROUTE[h.source]}">Registrar lá</a>`;
  }
  if (h.tracking === "conclusao") {
    return `<button type="button" class="btn btn-primary btn-sm" data-log="${h.id}" data-done="1">${today.status === "concluido" ? "Feito ✓" : "Feito"}</button>
      <button type="button" class="btn btn-secondary btn-sm" data-log="${h.id}" data-missed="1">Não fiz</button>`;
  }
  return `<form class="hb-qty" data-qty="${h.id}"><input type="number" name="value" min="0" max="100000" step="any" value="${today.value ?? ""}" aria-label="Valor de ${esc(h.name)}" placeholder="${h.target ? `meta ${n(h.target)}` : "valor"}">
      <span>${esc(h.unit)}</span><button class="btn btn-primary btn-sm" type="submit">Salvar</button></form>
    <button type="button" class="btn btn-secondary btn-sm" data-log="${h.id}" data-missed="1">Não fiz</button>`;
}

function checklistCard(d, filter) {
  const cats = [...new Set(d.habits.map((h) => h.category))];
  const list = d.habits.filter((h) => !filter || h.category === filter);
  const row = (h) => {
    const [label, color] = st(h.today?.status);
    const week = h.frequency === "semanal" ? ` · ${h.times_per_week}x por semana` : h.frequency === "dias" ? ` · ${[...h.weekdays].map((x) => WD[x]).join(", ")}` : "";
    return `<li class="hb-item hb-${esc(h.color)}"><span class="hb-dot" aria-hidden="true"></span>
      <div class="hb-main"><b>${esc(h.name)}</b>
        <small>${esc(h.category_label)}${h.time ? ` · ${esc(h.time)}` : ""}${week} · ${esc(TRACK[h.tracking])}${h.target ? ` · meta ${n(h.target)} ${esc(h.unit)}` : ""}</small>
        <small>Sequência: ${h.streak.current} ${h.streak.unit} (melhor ${h.streak.best}) · 30 dias: ${pct(h.stats["30"].rate)}</small></div>
      <div class="hb-actions">${h.status === "pausado" ? badge("Pausado", "muted") : badge(label, color)}${h.status === "ativo" ? habitControl(h) : ""}
        <button type="button" class="btn-link" data-history="${h.id}">Histórico</button>
        <button type="button" class="btn-link" data-edit="${h.id}">Editar</button></div></li>`;
  };
  return `<section class="card nc-card" id="hb-checklist"><div class="card-header"><div><h2 class="card-title">Checklist</h2>
      <p class="card-subtitle">Registre o que fez; dias não programados e pausados não contam</p></div>
      <button type="button" class="btn btn-primary" data-new-habit>Novo hábito</button></div>
    ${cats.length > 1 ? `<div class="nc-chips" role="group" aria-label="Filtrar por categoria"><button type="button" class="btn ${filter ? "btn-secondary" : "btn-primary"}" data-filter="">Todas</button>
      ${cats.map((c) => `<button type="button" class="btn ${filter === c ? "btn-primary" : "btn-secondary"}" data-filter="${esc(c)}">${esc(d.categories[c])}</button>`).join("")}</div>` : ""}
    ${list.length ? `<ul class="hb-list">${list.map(row).join("")}</ul>` : `<p class="muted">Nenhum hábito cadastrado ainda. Crie o primeiro: estudo, leitura, organização, alongamento…</p>`}
  </section>`;
}

function supplementsCard(d) {
  const rows = d.supplements;
  return `<section class="card nc-card" id="hb-supp"><div class="card-header"><div><h2 class="card-title">Suplementação</h2>
      <p class="card-subtitle">Só o que você cadastrou e registrou · nada é marcado como tomado sozinho</p></div>
      <button type="button" class="btn btn-secondary" data-new-supp>Cadastrar</button></div>
    ${rows.length ? `<ul class="rc-list">${rows.map((s) => `<li>${s.status !== "ativo" ? badge(s.status === "pausado" ? "Pausado" : s.status, "muted")
        : s.logged_today ? badge("Registrado hoje", "emerald") : s.planned_today ? badge("Planejado hoje", "blue") : badge(s.frequency === "quando_necessario" ? "Quando necessário" : "Não planejado hoje", "muted")}
      <span><b>${esc(s.name)}${s.brand ? ` · ${esc(s.brand)}` : ""}</b>
        <small>Porção cadastrada: ${n(s.serving)} ${esc(SUPP_UNITS[s.unit] || s.unit)}${s.time ? ` · ${esc(s.time)}` : ""}${s.food_id ? " · ligado ao catálogo alimentar" : ""}</small>
        ${s.instructions ? `<small>Suas instruções: ${esc(s.instructions)}</small>` : ""}
        <small>7 dias: registrado em ${s.planned_logged} de ${s.planned_days} dia(s) planejado(s)</small>
        ${s.today_logs.map((l) => `<small>Hoje ${esc(l.time)} · ${n(l.quantity)} ${esc(SUPP_UNITS[l.unit] || l.unit)}${l.in_meals ? " · lançado na alimentação" : ""}
          <button type="button" class="btn-link" data-del-supp-log="${l.id}">desfazer</button></small>`).join("")}</span>
      <span class="hb-actions">${s.status === "ativo" ? `<button type="button" class="btn btn-primary btn-sm" data-supp-log="${s.id}">Registrar</button>` : ""}
        <button type="button" class="btn-link" data-edit-supp="${s.id}">Editar</button></span></li>`).join("")}</ul>`
      : `<p class="muted">Nenhum suplemento cadastrado.</p>`}
    <p class="bf-disclaimer">O app não prescreve nem ajusta doses e não orienta compensar doses esquecidas. Suplemento não é medicamento: para remédios, siga a orientação do seu médico.</p>
  </section>`;
}

function agendaCard(d) {
  const items = [
    ...d.agenda.map((a) => ({ time: a.start_time, title: a.title, tag: "Rotina" })),
    ...d.habits.filter((h) => h.time && h.today && !["nao_programado", "pausado", "antes_inicio"].includes(h.today.status))
      .map((h) => ({ time: h.time, title: h.name, tag: st(h.today.status)[0] })),
    ...d.supplements.filter((s) => s.time && s.planned_today).map((s) => ({ time: s.time, title: s.name, tag: s.logged_today ? "Registrado" : "Suplemento" })),
  ].sort((a, b) => a.time.localeCompare(b.time));
  return `<section class="card nc-card"><div class="card-header"><div><h2 class="card-title">Rotina de hoje</h2>
      <p class="card-subtitle">Agenda da Minha Rotina + hábitos e suplementos com horário</p></div><a class="btn btn-secondary" href="#rotina">Editar agenda</a></div>
    ${items.length ? `<ol class="hb-agenda">${items.map((x) => `<li><time>${esc(x.time)}</time><span>${esc(x.title)}</span>${badge(x.tag, "muted")}</li>`).join("")}</ol>`
      : `<p class="muted">Nada com horário para hoje.</p>`}</section>`;
}

function heat(cells) {
  const lvl = (c) => (c.rate === null ? "none" : c.rate >= 100 ? "4" : c.rate >= 67 ? "3" : c.rate >= 34 ? "2" : c.rate > 0 ? "1" : "0");
  const pad = (new Date(`${cells[0].date}T12:00:00`).getDay() + 6) % 7;
  return `<div class="hb-heat" role="img" aria-label="Calendário de 90 dias: cor mais forte = mais hábitos programados concluídos">
    ${"<i class=\"hb-cell is-pad\"></i>".repeat(pad)}${cells.map((c) => `<i class="hb-cell l-${lvl(c)}" title="${dateBr(c.date)}: ${c.scheduled ? `${c.done}/${c.scheduled} concluído(s)` : "nada programado"}"></i>`).join("")}</div>
    <p class="hb-legend"><span>Nada programado</span><i class="hb-cell l-none"></i><i class="hb-cell l-0"></i><i class="hb-cell l-1"></i><i class="hb-cell l-2"></i><i class="hb-cell l-3"></i><i class="hb-cell l-4"></i><span>Tudo concluído</span></p>`;
}

function consistencyCard(d) {
  const o = d.overall;
  const bars = (rows, label) => `<div class="hb-bars">${rows.map((r) => `<div class="hb-col" title="${r.scheduled ? `${r.done}/${r.scheduled}` : "sem programação"}">
      <i style="height:${r.rate ?? 0}%" class="${r.in_progress ? "is-partial" : ""}"></i><small>${esc(label(r))}</small><b>${pct(r.rate)}</b></div>`).join("")}</div>`;
  return `<section class="card nc-card"><div class="card-header"><div><h2 class="card-title">Consistência</h2>
      <p class="card-subtitle">Concluídos ÷ dias programados · não é pontuação de saúde</p></div></div>
    <div class="hb-stats">${["7", "30", "90"].map((w) => `<div><span>${w} dias</span><strong>${pct(o[w].rate)}</strong>
      <small>${o[w].done} de ${o[w].scheduled} · ${o[w].no_record} sem registro</small></div>`).join("")}</div>
    <h3 class="hb-sub">Semanas</h3>${bars(d.consistency.weeks, (r) => dateBr(r.week).slice(0, 5))}
    <h3 class="hb-sub">Meses</h3>${bars(d.consistency.months, (r) => `${r.month.slice(5)}/${r.month.slice(2, 4)}`)}
    <p class="bf-note">Semana e mês atuais em andamento (barra clara). Hábitos semanais contam por semana na própria linha.</p>
    <h3 class="hb-sub">Últimos 90 dias</h3>${heat(d.consistency.heatmap)}</section>`;
}

// ------------------------------------------------------------------------------ formulários
async function habitForm(h, reload) {
  const schedule = await apiRequest("/api/routine/schedule").catch(() => []);
  const x = h || { category: "outro", color: "blue", tracking: "conclusao", frequency: "diaria", weekdays: "0123456", source: "manual" };
  const body = openSheet(h ? "Editar hábito" : "Novo hábito", `<form id="hb-form" class="hb-form">
    ${fieldset("Nome", `<input name="name" required minlength="2" maxlength="80" value="${esc(x.name || "")}">`)}
    ${fieldset("Descrição", `<input name="description" maxlength="300" value="${esc(x.description || "")}">`)}
    <div class="hb-grid">${fieldset("Categoria", sel("category", { estudos: "Estudos", trabalho: "Trabalho", academia: "Academia", alimentacao: "Alimentação", sono: "Sono", organizacao: "Organização pessoal", lazer: "Lazer", bem_estar: "Bem-estar", outro: "Outro" }, x.category))}
      ${fieldset("Cor", sel("color", COLORS, x.color))}
      ${fieldset("Origem dos registros", h ? `<input value="${esc(SRC[x.source])}" disabled><input type="hidden" name="source" value="${esc(x.source)}">` : sel("source", SRC, x.source))}
      ${fieldset("Acompanhamento", sel("tracking", TRACK, x.tracking), 'data-manual')}
      ${fieldset("Meta (opcional)", `<input name="target" type="number" min="0" step="any" value="${x.target ?? ""}">`, 'data-target')}
      ${fieldset("Unidade", `<input name="unit" maxlength="20" value="${esc(x.unit || "")}" placeholder="min, h, páginas, ml…">`, 'data-unit')}
      ${fieldset("Frequência", sel("frequency", FREQ, x.frequency))}
      ${fieldset("Vezes por semana", `<input name="times_per_week" type="number" min="1" max="7" value="${x.times_per_week ?? ""}">`, 'data-tpw')}
      ${fieldset("Horário (opcional)", `<input name="time" type="time" value="${esc(x.time || "")}">`)}
      ${fieldset("Início", `<input name="start_date" type="date" value="${esc(x.start_date || localDay())}">`)}
      ${fieldset("Ligado à agenda (opcional)", `<select name="schedule_id"><option value="">—</option>${schedule.map((s) => `<option value="${s.id}" ${s.id === x.schedule_id ? "selected" : ""}>${esc(s.start_time)} · ${esc(s.title)}</option>`).join("")}</select>`)}</div>
    <div data-days>${weekdaysPicker(x.weekdays)}</div>
    <label class="hb-check"><input type="checkbox" name="reminder" ${x.reminder ? "checked" : ""}> Lembrete no horário (com o app aberto)</label>
    ${h ? `<p class="bf-note">Mudanças de meta ou frequência valem a partir de hoje; os dias anteriores mantêm a regra antiga.</p>` : ""}
    <div class="hb-form-actions"><button class="btn btn-primary" type="submit">Salvar</button>
      ${h ? `${h.status === "pausado" ? `<button type="button" class="btn btn-secondary" data-status="ativo">Retomar</button>` : `<button type="button" class="btn btn-secondary" data-status="pausado">Pausar</button>`}
      <button type="button" class="btn btn-ghost-danger" data-status="arquivado">Arquivar</button>` : ""}</div></form>`);
  const form = body.querySelector("#hb-form");
  const sync = () => {
    const auto = form.source.value !== "manual";
    form.querySelector("[data-manual]").hidden = auto;
    form.querySelector("[data-unit]").hidden = auto || form.tracking.value === "conclusao";
    form.querySelector("[data-target]").hidden = form.tracking.value === "conclusao" && !auto;
    form.querySelector("[data-tpw]").hidden = form.frequency.value !== "semanal";
    form.querySelector("[data-days]").hidden = form.frequency.value !== "dias";
  };
  ["source", "tracking", "frequency"].forEach((k) => form[k]?.addEventListener("change", sync));
  sync();
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const f = new FormData(form);
    const payload = {
      name: f.get("name"), description: f.get("description"), category: f.get("category"), color: f.get("color"),
      source: f.get("source"), tracking: f.get("tracking") || "conclusao", unit: f.get("unit") || "",
      target: f.get("target") ? Number(f.get("target")) : null, frequency: f.get("frequency"),
      times_per_week: f.get("times_per_week") ? Number(f.get("times_per_week")) : null,
      weekdays: f.getAll("wd").join("") || "0123456", time: f.get("time") || null, start_date: f.get("start_date") || null,
      schedule_id: f.get("schedule_id") ? Number(f.get("schedule_id")) : null, reminder: f.get("reminder") === "on",
    };
    if (payload.frequency === "dias" && !f.getAll("wd").length) { showToast("Escolha pelo menos um dia.", "error"); return; }
    action(form.querySelector("[type=submit]"), async () => {
      await apiRequest(h ? `${api}/${h.id}` : api, { method: h ? "PUT" : "POST", body: payload });
      showToast(h ? "Hábito atualizado." : "Hábito criado.");
      closeSheet();
      await reload();
    })();
  });
  body.querySelectorAll("[data-status]").forEach((b) => b.addEventListener("click", action(b, async () => {
    if (b.dataset.status === "arquivado" && !window.confirm("Arquivar este hábito? O histórico é mantido e você pode reativá-lo depois.")) return;
    await apiRequest(`${api}/${h.id}/status`, { method: "POST", body: { status: b.dataset.status } });
    showToast(b.dataset.status === "pausado" ? "Hábito pausado: os dias pausados não contam." : b.dataset.status === "ativo" ? "Hábito retomado." : "Hábito arquivado.");
    closeSheet();
    await reload();
  })));
}

async function supplementForm(s, reload) {
  const catalog = await apiRequest(`${api}/supplements/catalog`).catch(() => []);
  const x = s || { unit: "g", frequency: "diaria", weekdays: "0123456" };
  const body = openSheet(s ? "Editar suplemento" : "Cadastrar suplemento", `<form id="hb-supp-form" class="hb-form">
    <p class="bf-note">Registre o que você já usa, com a porção que você definiu. O app não sugere doses.</p>
    <div class="hb-grid">${fieldset("Nome", `<input name="name" required minlength="2" maxlength="80" value="${esc(x.name || "")}">`)}
      ${fieldset("Marca (opcional)", `<input name="brand" maxlength="60" value="${esc(x.brand || "")}">`)}
      ${fieldset("Porção", `<input name="serving" type="number" min="0.001" max="5000" step="any" required value="${x.serving ?? ""}">`)}
      ${fieldset("Unidade", sel("unit", SUPP_UNITS, x.unit))}
      ${fieldset("Frequência", sel("frequency", { diaria: "Todos os dias", dias: "Dias específicos", quando_necessario: "Quando necessário" }, x.frequency))}
      ${fieldset("Horário (opcional)", `<input name="time" type="time" value="${esc(x.time || "")}">`)}
      ${fieldset("Início", `<input name="start_date" type="date" value="${esc(x.start_date || localDay())}">`)}
      ${fieldset("Término (opcional)", `<input name="end_date" type="date" value="${esc(x.end_date || "")}">`)}
      ${fieldset("Informação nutricional (catálogo)", `<select name="food_id"><option value="">Sem calorias/macros</option>${catalog.map((c) => `<option value="${c.id}" ${c.id === x.food_id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>`)}</div>
    <div data-days>${weekdaysPicker(x.weekdays)}</div>
    ${fieldset("Suas instruções (opcional)", `<input name="instructions" maxlength="300" value="${esc(x.instructions || "")}" placeholder="ex.: com o café da manhã">`)}
    <label class="hb-check"><input type="checkbox" name="reminder" ${x.reminder ? "checked" : ""}> Lembrete no horário (com o app aberto)</label>
    <div class="hb-form-actions"><button class="btn btn-primary" type="submit">Salvar</button>
      ${s ? `<button type="button" class="btn btn-secondary" data-supp-status="${s.status === "ativo" ? "pausado" : "ativo"}">${s.status === "ativo" ? "Pausar" : "Reativar"}</button>
      <button type="button" class="btn btn-ghost-danger" data-supp-status="arquivado">Arquivar</button>` : ""}</div></form>`);
  const form = body.querySelector("#hb-supp-form");
  const sync = () => { form.querySelector("[data-days]").hidden = form.frequency.value !== "dias"; };
  form.frequency.addEventListener("change", sync);
  sync();
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const f = new FormData(form);
    const payload = { name: f.get("name"), brand: f.get("brand"), serving: Number(f.get("serving")), unit: f.get("unit"),
      frequency: f.get("frequency"), weekdays: f.getAll("wd").join("") || "0123456", time: f.get("time") || null,
      start_date: f.get("start_date") || null, end_date: f.get("end_date") || null, instructions: f.get("instructions"),
      food_id: f.get("food_id") ? Number(f.get("food_id")) : null, reminder: f.get("reminder") === "on" };
    action(form.querySelector("[type=submit]"), async () => {
      await apiRequest(s ? `${api}/supplements/${s.id}` : `${api}/supplements`, { method: s ? "PUT" : "POST", body: payload });
      showToast("Suplemento salvo.");
      closeSheet();
      await reload();
    })();
  });
  body.querySelectorAll("[data-supp-status]").forEach((b) => b.addEventListener("click", action(b, async () => {
    await apiRequest(`${api}/supplements/${s.id}/status`, { method: "POST", body: { status: b.dataset.suppStatus } });
    closeSheet();
    await reload();
  })));
}

function supplementLogForm(s, reload) {
  const linkable = s.food_id && ["g", "ml"].includes(s.unit);
  const body = openSheet(`Registrar ${s.name}`, `<form id="hb-slog" class="hb-form">
    <div class="hb-grid">${fieldset("Data", `<input name="log_date" type="date" max="${localDay()}" value="${localDay()}">`)}
      ${fieldset("Horário", `<input name="log_time" type="time" value="${localTime()}">`)}
      ${fieldset(`Quantidade (${SUPP_UNITS[s.unit] || s.unit})`, `<input name="quantity" type="number" min="0.001" max="5000" step="any" value="${s.serving}">`)}</div>
    ${linkable ? `<label class="hb-check"><input type="checkbox" name="add_to_meals"> Lançar também na alimentação (calorias e macros)</label>
      <p class="bf-note">Se este suplemento já estiver na alimentação do dia (ex.: whey no café), ele não é lançado de novo.</p>` : ""}
    <div class="hb-form-actions"><button class="btn btn-primary" type="submit">Registrar consumo</button></div></form>`);
  const form = body.querySelector("#hb-slog");
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const f = new FormData(form);
    action(form.querySelector("[type=submit]"), async () => {
      const r = await apiRequest(`${api}/supplements/${s.id}/log`, { method: "POST", body: {
        log_date: f.get("log_date"), log_time: f.get("log_time"), quantity: Number(f.get("quantity")), add_to_meals: f.get("add_to_meals") === "on" } });
      showToast(r.existing ? "Já havia um registro neste horário (nada duplicado)." : r.meal === "ja_na_alimentacao"
        ? "Registrado. Este alimento já foi lançado à mão na alimentação de hoje e não foi somado de novo; se for outra dose, lance-a em Alimentação." : r.meal === "lancado" ? "Registrado e lançado na alimentação." : "Registrado.");
      closeSheet();
      await reload();
    })();
  });
}

async function historySheet(h) {
  const r = await apiRequest(`${api}/${h.id}/history?days=90`);
  openSheet(`Histórico · ${h.name}`, `<p class="bf-note">90 dias: ${pct(r.stats.rate)} (${r.stats.completed} de ${r.stats.evaluated} ${r.stats.unit}) ·
      sequência ${r.streak.current} (melhor ${r.streak.best}) · ${r.stats.sem_registro} sem registro · ${r.stats.parcial} parcial(is)</p>
    ${r.versions.length > 1 ? `<details class="bf-sources"><summary>Alterações de programação (${r.versions.length})</summary><ol>${r.versions.map((v) =>
      `<li>Desde ${dateBr(v.valid_from)}: ${esc(FREQ[v.frequency])}${v.target ? ` · meta ${n(v.target)} ${esc(v.unit)}` : ""}</li>`).join("")}</ol></details>` : ""}
    ${r.pauses.length ? `<p class="bf-note">Pausas: ${r.pauses.map((p) => `${dateBr(p.start)} a ${p.end ? dateBr(p.end) : "agora"}`).join(" · ")}</p>` : ""}
    <ul class="rc-list">${r.days.filter((x) => !["antes_inicio", "nao_programado"].includes(x.status)).slice(0, 60).map((x) => {
      const [label, color] = st(x.status);
      return `<li>${badge(label, color)}<span><b>${dateBr(x.date)}</b><small>${valueText(h, x.value)}${x.note ? ` · ${esc(x.note)}` : ""}</small></span>
        ${h.source === "manual" && x.value !== null && x.value !== undefined || x.status === "nao_realizado" && h.source === "manual" ? `<button type="button" class="btn-link" data-del-log="${x.date}">apagar</button>` : ""}</li>`;
    }).join("")}</ul>`);
}

// ------------------------------------------------------------------------------ tela
export async function renderHabitsView(root) {
  const state = await apiRequest(`${api}/dashboard?time=${localTime()}`);
  let filter = "";
  const reload = async () => {
    Object.assign(state, await apiRequest(`${api}/dashboard?time=${localTime()}`));
    paint();
  };
  const paint = () => {
    const d = state.dashboard;
    refreshHabitReminders(d.reminders);
    root.innerHTML = `<div class="module-grid hb-page"><div class="module-stack">${todayCard(d)}${checklistCard(d, filter)}${supplementsCard(d)}</div>
      <div class="module-stack">${agendaCard(d)}${consistencyCard(d)}
        <section class="card nc-card"><h2 class="card-title">Análise da IA</h2><div class="bf-ai">${aiBlock(state, "Analisar meus hábitos")}</div></section></div></div>`;
    const byId = (id) => d.habits.find((h) => h.id === Number(id));
    const log = (id, body) => action(null, async () => {
      await apiRequest(`${api}/${id}/log`, { method: "PUT", body: { log_date: d.day, ...body } });
      await reload();
    })();
    root.querySelectorAll("[data-filter]").forEach((b) => b.addEventListener("click", () => { filter = b.dataset.filter; paint(); }));
    root.querySelectorAll("[data-log]").forEach((b) => b.addEventListener("click", () => log(b.dataset.log, b.dataset.missed ? { missed: true } : { done: true })));
    root.querySelectorAll("[data-qty]").forEach((f) => f.addEventListener("submit", (event) => {
      event.preventDefault();
      if (f.value.value === "") { showToast("Informe um valor.", "error"); return; }
      log(f.dataset.qty, { value: Number(f.value.value) });
    }));
    root.querySelector("[data-new-habit]")?.addEventListener("click", () => habitForm(null, reload));
    root.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => habitForm(byId(b.dataset.edit), reload)));
    root.querySelectorAll("[data-history]").forEach((b) => b.addEventListener("click", async () => {
      const h = byId(b.dataset.history);
      await historySheet(h);
      document.querySelectorAll("#quick-sheet-body [data-del-log]").forEach((x) => x.addEventListener("click", action(x, async () => {
        await apiRequest(`${api}/${h.id}/log/${x.dataset.delLog}`, { method: "DELETE" });
        closeSheet();
        await reload();
      })));
    }));
    root.querySelector("[data-new-supp]")?.addEventListener("click", () => supplementForm(null, reload));
    root.querySelectorAll("[data-edit-supp]").forEach((b) => b.addEventListener("click", () => supplementForm(d.supplements.find((s) => s.id === Number(b.dataset.editSupp)), reload)));
    root.querySelectorAll("[data-supp-log]").forEach((b) => b.addEventListener("click", () => supplementLogForm(d.supplements.find((s) => s.id === Number(b.dataset.suppLog)), reload)));
    root.querySelectorAll("[data-del-supp-log]").forEach((b) => b.addEventListener("click", action(b, async () => {
      if (!window.confirm("Desfazer este registro? Se ele foi lançado na alimentação, esse lançamento também sai.")) return;
      await apiRequest(`${api}/supplement-logs/${b.dataset.delSuppLog}`, { method: "DELETE" });
      await reload();
    })));
    root.querySelector("[data-notify]")?.addEventListener("click", async () => {
      if (notificationsEnabled()) disableNotifications();
      else {
        const r = await enableNotifications();
        showToast(r === "granted" ? "Notificações ativadas (com o app aberto)." : "Sem permissão: os lembretes continuam dentro do app.", r === "granted" ? "success" : "warn");
      }
      paint();
    });
    root.querySelector("[data-wc-ai]")?.addEventListener("click", () => runAi(`${api}/analysis`, state, paint));
  };
  paint();
}
