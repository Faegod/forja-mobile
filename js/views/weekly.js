/**
 * Revisão semanal (Fase 9.5): semana de segunda a domingo, painel determinístico (funciona sem o Ollama), comparação
 * com a semana anterior, gráficos de 8 semanas, análise integrada da IA sob demanda (versionada), prioridades
 * escolhidas com confirmação e impressão/PDF pelo navegador. Nada aqui altera dieta, cargas, rotina ou metas.
 */
import { apiRequest, showToast } from "../api.js";
import { openSheet } from "../sheet.js";
import { markdown } from "./ai.js";
import { action, dateBr, empty, esc, format, lineChart, localTime } from "./shared.js";
import { aiBlock, runAi } from "./workout_coach.js";

const api = "/api/weekly-review";
const n = (value, digits = 1) => (value === null || value === undefined ? "—" : format(value, digits));
const badge = (label, color) => `<span class="badge badge-${color}">${esc(label)}</span>`;
const TREND = { progressao: ["Progressão", "emerald"], estavel: ["Estável", "blue"], possivel_estagnacao: ["Possível estagnação", "amber"],
  queda: ["Queda", "red"], dados_insuficientes: ["Dados insuficientes", "muted"] };
const DAY = { treino: "Treino", descanso: "Descanso", nao_realizado: "Previsto não realizado", sem_registro: "Sem registro", sem_treino: "Sem treino", previsto: "Previsto hoje" };
const short = (iso) => dateBr(iso).slice(0, 5);
const hours = (h) => {
  if (h === null || h === undefined) return "—";
  const total = Math.round(h * 60);
  return `${Math.floor(total / 60)} h ${String(total % 60).padStart(2, "0")}`;
};
const signed = (v, digits = 1) => (v === null || v === undefined ? "—" : `${v > 0 ? "+" : ""}${format(v, digits)}`);

// ------------------------------------------------------------------------------ cartões
function header(r, weeks) {
  const w = r.week;
  const idx = weeks.findIndex((x) => x.start === w.start);
  return `<section class="card nc-card wr-head"><div class="card-header"><div><h2 class="card-title">Semana de ${esc(w.label)}</h2>
      <p class="card-subtitle">${w.in_progress ? `Em andamento · ${w.days_elapsed} de 7 dias` : "Semana completa"} · segunda a domingo</p></div>
      <div class="nc-chips wr-noprint">
        <button type="button" class="btn btn-secondary" data-week="${weeks[idx + 1]?.start || ""}" ${weeks[idx + 1] ? "" : "disabled"} aria-label="Semana anterior">‹</button>
        <select id="wr-week" aria-label="Escolher semana">${weeks.map((x) => `<option value="${x.start}" ${x.start === w.start ? "selected" : ""}>${esc(x.label)}${x.in_progress ? " (atual)" : ""}${x.reports ? " ·" : ""}</option>`).join("")}</select>
        <button type="button" class="btn btn-secondary" data-week="${weeks[idx - 1]?.start || ""}" ${idx > 0 ? "" : "disabled"} aria-label="Próxima semana">›</button>
        <button type="button" class="btn btn-secondary" id="wr-print">Imprimir / PDF</button></div></div>
    ${w.in_progress ? `<div class="alert-box highlight-adjust">Semana em andamento: totais são parciais e não são comparados diretamente com semanas completas. O dia de hoje não conta na completude alimentar.</div>` : ""}
  </section>`;
}

function statsCard(r) {
  const c = r.current;
  const wt = c.weight;
  const nu = c.nutrition;
  const t = c.training;
  const s = c.recovery;
  const k = c.completeness;
  const plan = r.weight_plan;
  return `<section class="card nc-card"><h2 class="card-title">Painel da semana</h2><p class="card-subtitle">Calculado dos registros · sem IA · ausente não conta como zero</p>
    <div class="nc-stats">
      <div><small>Peso médio</small><b>${wt.avg !== null ? `${n(wt.avg, 2)} kg` : "—"}</b><span>${wt.n} pesagem(ns)${plan && plan.change_kg !== null ? ` · ${signed(plan.change_kg, 2)} kg vs semana anterior${plan.position ? ` (${plan.position} da faixa planejada)` : ""}` : ""}</span></div>
      <div><small>Calorias médias</small><b>${nu.averages ? `${n(nu.averages.kcal, 0)} kcal` : "—"}</b><span>${nu.registered_days} dia(s) completo(s) · meta ${n(nu.targets.kcal, 0)}</span></div>
      <div><small>Proteína média</small><b>${nu.averages ? `${n(nu.averages.protein_g, 0)} g` : "—"}</b><span>meta ${n(nu.targets.protein_g, 0)} g · atingida em ${nu.protein_target_days} dia(s)</span></div>
      <div><small>Hidratação</small><b>${nu.water_avg_ml !== null ? `${n(nu.water_avg_ml, 0)} ml` : "—"}</b><span>${nu.water_days} dia(s) com registro · meta em ${nu.water_target_days}</span></div>
      <div><small>Treino</small><b>${t.sessions} sessão(ões)</b><span>${t.training_days} dia(s) · ${t.work_sets} séries · ${n(t.volume_kg, 0)} kg${t.rpe_avg !== null ? ` · RPE ${n(t.rpe_avg)}` : ""}</span></div>
      <div><small>Cumprimento da rotina</small><b>${t.adherence_pct === null ? "—" : `${t.adherence_pct}%`}</b><span>${t.planned_days ? `${t.planned_done} de ${t.planned_days} previsto(s) · ${t.days.descanso || 0} descanso(s) planejado(s)` : "sem treino previsto até agora"}</span></div>
      <div><small>Recordes</small><b>${t.prs.length}</b><span>recordes pessoais na semana</span></div>
      <div><small>Sono</small><b>${hours(s.sleep_h.mean)}</b><span>mediana ${hours(s.sleep_h.median)} · ${s.sleep_h.n} noite(s) · qualidade ${n(s.quality.mean)} de 5</span></div>
      <div><small>Energia e fadiga</small><b>${n(s.energy.mean)} <i class="rc-unit">de 5</i></b><span>fadiga ${n(s.fatigue.mean)} de 5 · ${s.checkins} check-in(s)</span></div>
      <div><small>Completude</small><b>${k.days_with_any_record} de ${k.days} dia(s)</b><span>alimentação ${k.nutrition_registered_days} · peso ${k.weight_days} · check-in ${k.checkin_days} · água ${k.water_days}</span></div>
    </div></section>`;
}

function compareCard(r) {
  return `<section class="card nc-card"><h2 class="card-title">Comparação com a semana anterior</h2>
    <p class="card-subtitle">${esc(dateBr(r.previous.start))} a ${esc(dateBr(r.previous.end))}${r.previous.complete ? "" : " (incompleta)"}</p>
    <ul class="nc-meals">${r.comparison.rows.map((x) => `<li><span><b>${esc(x.label)}</b><small>${n(x.current)}${x.n_current !== null ? ` (${x.n_current} dia(s))` : ""} agora · ${n(x.previous)}${x.n_previous !== null ? ` (${x.n_previous})` : ""} antes${x.note ? ` · ${esc(x.note)}` : ""}</small></span>
      <span class="nc-meal-side">${x.comparable ? `<b>${signed(x.delta)}</b>` : badge("Sem comparação direta", "muted")}</span></li>`).join("")}</ul></section>`;
}

function chartsCard() {
  return `<section class="card nc-card"><h2 class="card-title">Evolução · 8 semanas</h2>
    <div class="chart-frame"><canvas id="wr-weight" role="img" aria-label="Peso médio semanal"></canvas></div>
    <div class="chart-frame"><canvas id="wr-food" role="img" aria-label="Calorias e proteína médias"></canvas></div>
    <div class="chart-frame"><canvas id="wr-sleep" role="img" aria-label="Sono e energia médios"></canvas></div>
    <p class="bf-note">Médias de cada semana só com dias registrados; semanas sem registro ficam em branco.</p></section>`;
}

function volumeCard(r) {
  const rows = r.muscle_volume;
  const max = Math.max(1, ...rows.map((m) => m.direct_sets + m.indirect_sets));
  return `<section class="card nc-card"><h2 class="card-title">Volume muscular</h2>
    ${rows.length ? `<ul class="wc-vol">${rows.map((m) => `<li><span class="wc-vol-name">${esc(m.muscle)}</span>
      <span class="wc-vol-bar" aria-hidden="true"><i class="d" style="--w:${m.direct_sets / max * 100}%"></i><i class="s" style="--w:${m.indirect_sets / max * 100}%"></i></span>
      <small>${m.direct_sets} diretas · ${m.indirect_sets} secundárias · antes ${m.previous_direct_sets} diretas</small></li>`).join("")}</ul>` : empty("Nenhuma série registrada nesta semana nem na anterior.")}
    <p class="bf-note">Séries diretas (músculo principal) e participação secundária contadas separadamente; sem limites universais.</p></section>`;
}

function exercisesCard(r) {
  const prs = r.current.training.prs;
  return `<section class="card nc-card"><h2 class="card-title">Desempenho por exercício</h2>
    <ul class="nc-meals">${r.exercises.map((e) => `<li><span><b>${esc(e.name)}</b><small>${e.sessions_week} sessão(ões) na semana · melhor ${n(e.best_week, 2)}${e.metric === "repeticoes_max" ? " reps" : " kg"}${e.metric === "1rm_estimado" ? " (1RM estimado)" : ""}${e.previous !== null ? ` · antes ${n(e.previous, 2)}` : ""}</small></span>
      <span class="nc-meal-side">${badge(TREND[e.status][0], TREND[e.status][1])}${e.change_pct !== null ? `<small>${signed(e.change_pct)}%</small>` : ""}</span></li>`).join("") || `<li>${empty("Nenhum exercício registrado nesta semana.")}</li>`}</ul>
    <h3 class="wr-sub">Recordes pessoais</h3>
    ${prs.length ? `<ul class="nc-meals">${prs.map((p) => `<li><span><b>${esc(p.exercise)}</b><small>${esc(dateBr(p.date))}</small></span><span class="nc-meal-side"><b>${n(p.weight_kg, 2)} kg × ${p.reps}</b></span></li>`).join("")}</ul>` : empty("Nenhum recorde nesta semana.")}
    <p class="bf-note">Tendência só entre sessões do mesmo exercício; uma sessão ruim não é regressão.</p></section>`;
}

function routineCard(r) {
  const t = r.current.training;
  return `<section class="card nc-card"><h2 class="card-title">Rotina e recuperação</h2>
    <div class="wr-days">${t.calendar.map((c) => `<span class="wr-day"><i class="wc-day ${c.status}" title="${esc(DAY[c.status])}"></i><small>${esc(short(c.date))}</small><small>${esc(DAY[c.status])}</small></span>`).join("")}</div>
    <ul class="nc-meals">${r.current.recovery.nights.map((x) => `<li><span><b>${esc(dateBr(x.date))}</b><small>${x.quality ? `qualidade ${x.quality} de 5` : "sem qualidade"}${x.fatigue ? ` · fadiga ${x.fatigue} de 5` : ""}</small></span>
      <span class="nc-meal-side"><b>${hours(x.sleep_h)}</b><small>${x.energy ? `energia ${x.energy} de 5` : ""}</small></span></li>`).join("") || `<li>${empty("Nenhum check-in nesta semana.")}</li>`}</ul>
    ${r.current.recovery.discomfort.length ? `<ul class="rc-list">${r.current.recovery.discomfort.map((d) => `<li>${badge(d.category === "avaliacao_profissional" ? "Procure avaliação profissional" : d.category === "atencao" ? "Atenção" : "Desconforto muscular", d.category === "avaliacao_profissional" ? "red" : d.category === "atencao" ? "amber" : "blue")}<span><b>${esc(d.region)}</b> · máx ${d.max_intensity} de 10<small>${esc(d.text)}</small></span></li>`).join("")}</ul>` : ""}
    <p class="bf-note">Descanso planejado não conta como falha; dia sem nenhum registro não é treino perdido.</p></section>`;
}

function listCard(title, items, color, emptyText) {
  return `<section class="card nc-card"><h2 class="card-title">${esc(title)}</h2>
    ${items.length ? `<ul class="rc-list">${items.map((x) => `<li>${badge(title.split(" ")[0], color)}<span>${esc(x)}</span></li>`).join("")}</ul>` : empty(emptyText)}</section>`;
}

function goalsCard(r) {
  const open = r.goals.filter((g) => !g.is_completed);
  return `<section class="card nc-card"><h2 class="card-title">Metas cadastradas</h2>
    <ul class="nc-meals">${open.map((g) => `<li><span><b>${esc(g.title)}</b><small>${n(g.current_value, 2)} de ${n(g.target_value, 2)} ${esc(g.unit)} · prazo ${esc(dateBr(g.deadline_date))}</small></span>
      <span class="nc-meal-side"><b>${n(g.progress_pct, 0)}%</b></span></li>`).join("") || `<li>${empty("Nenhuma meta ativa em Metas.")}</li>`}</ul></section>`;
}

function habitsCard(r) {
  const h = r.habits;
  if (!h || (!h.habits.length && !h.supplements.length)) return "";
  const rate = (x) => (x.rate === null || x.rate === undefined ? "—" : `${x.rate}%`);
  return `<section class="card nc-card"><h2 class="card-title">Hábitos e suplementação</h2>
    <p class="card-subtitle">Concluídos ÷ dias programados registrados na semana · não é pontuação de saúde</p>
    ${h.overall && h.overall.scheduled ? `<p class="bf-note">Consistência da semana: <b>${rate(h.overall)}</b> (${h.overall.done} de ${h.overall.scheduled} dias programados)</p>` : ""}
    ${h.best ? `<p class="bf-note">Maior taxa: ${esc(h.best.name)} (${rate(h.best)})${h.worst ? ` · menor taxa: ${esc(h.worst.name)} (${rate(h.worst)}, ${h.worst.no_record} sem registro)` : ""}</p>` : ""}
    <ul class="nc-meals">${h.habits.map((x) => `<li><span><b>${esc(x.name)}</b><small>${x.completed} de ${x.evaluated} ${esc(x.unit)}${x.no_record ? ` · ${x.no_record} sem registro` : ""}</small></span>
      <span class="nc-meal-side"><b>${rate(x)}</b></span></li>`).join("")}
      ${h.supplements.map((s) => `<li><span><b>${esc(s.name)}</b><small>Suplemento · registrado em ${s.planned_logged} de ${s.planned_days} dia(s) planejado(s)</small></span>
      <span class="nc-meal-side"><b>${s.logged_days} dia(s)</b></span></li>`).join("")}</ul>
    <a class="btn btn-secondary wr-noprint" href="#habitos">Abrir Hábitos e Rotina</a></section>`;
}

function prioritiesCard(r) {
  const chosen = new Set(r.chosen_priorities);
  return `<section class="card nc-card"><h2 class="card-title">Prioridades da próxima semana</h2>
    <p class="card-subtitle">Sugestões do app, separadas dos fatos · só são acompanhadas se você confirmar</p>
    ${r.chosen_priorities.length ? `<p class="bf-note">Escolhidas para esta semana: ${esc(r.chosen_priorities.join(" · "))}</p>` : ""}
    <form id="wr-prio" class="wr-noprint">${r.suggested_priorities.map((p) => `<label class="wr-check"><input type="checkbox" name="p" value="${esc(p.text)}" ${chosen.has(p.text) ? "checked" : ""}><span>${esc(p.text)}</span></label>`).join("") || empty("Sem sugestões: os registros desta semana não indicam pontos a priorizar.")}
      ${r.suggested_priorities.length ? `<div class="nc-actions"><button class="btn btn-secondary" type="submit">Acompanhar na próxima semana</button></div>` : ""}</form>
    <ul class="wr-print-only">${r.suggested_priorities.map((p) => `<li>${esc(p.text)}</li>`).join("")}</ul></section>`;
}

function aiState(state) {
  const a = state.analysis;
  return { generating: state.generating, analysis: a ? { ...a, payload: { content: a.content, sources: a.sources || [] } } : null };
}

function aiCard(state) {
  const err = state.last_error;
  return `<section class="card nc-card"><h2 class="card-title">Análise integrada</h2><div class="bf-ai">${aiBlock(aiState(state), "Gerar revisão da semana")}</div>
    ${err && state.analysis ? `<p class="bf-note">Última tentativa falhou (${esc(String(err.generated_at).slice(11, 16))}); a análise acima é a última válida.</p>` : ""}
    ${state.versions ? `<p class="bf-note">${state.versions} versão(ões) guardada(s) para esta semana.</p>` : ""}</section>`;
}

function historyCard(items) {
  return `<section class="card nc-card wr-noprint"><h2 class="card-title">Histórico de relatórios</h2>
    <ul class="nc-meals">${items.map((x) => `<li><span><b>${esc(dateBr(x.week_start))} a ${esc(dateBr(x.week_end))}</b><small>${esc(String(x.generated_at).replace("T", " ").slice(0, 16))} · ${esc(x.model)} · ${esc(x.prompt_version)}${x.latency_s ? ` · ${n(x.latency_s, 0)} s` : ""}${x.in_progress ? " · semana em andamento" : ""}</small></span>
      <span class="nc-meal-side">${badge(x.status === "ok" ? "Validada" : x.status === "conservador" ? "Conservadora" : "Falhou", x.status === "ok" ? "emerald" : x.status === "conservador" ? "blue" : "red")}${x.status !== "erro" ? `<button type="button" class="btn-link" data-report="${x.id}">Abrir</button>` : ""}</span></li>`).join("") || `<li>${empty("Nenhum relatório gerado ainda.")}</li>`}</ul></section>`;
}

// Impressão/PDF: abre as fontes e demais detalhes do relatório antes de imprimir (Ctrl+P também) e restaura depois.
let opened = [];
window.addEventListener("beforeprint", () => {
  opened = [...document.querySelectorAll(".wr-report details:not([open])")];
  opened.forEach((d) => { d.open = true; });
});
window.addEventListener("afterprint", () => { opened.forEach((d) => { d.open = false; }); opened = []; });

// ------------------------------------------------------------------------------ view
export async function renderWeeklyView(root) {
  let weeks = await apiRequest(`${api}/weeks`);
  let state = await apiRequest(`${api}/review`);
  let history = await apiRequest(`${api}/reports?limit=20`);
  const load = async (week) => {
    [state, history, weeks] = await Promise.all([apiRequest(`${api}/review?week=${week}`), apiRequest(`${api}/reports?limit=20`), apiRequest(`${api}/weeks`)]);
    paint();
  };
  const charts = () => {
    const s = state.review.series;
    const labels = s.map((x) => short(x.week));
    lineChart(root.querySelector("#wr-weight"), labels, [["Peso médio (kg)", "--accent-primary", s.map((x) => x.weight_avg)]], "kg");
    lineChart(root.querySelector("#wr-food"), labels, [["Calorias médias", "--accent-primary", s.map((x) => x.kcal_avg)],
      ["Proteína média (g)", "--accent-blue", s.map((x) => x.protein_avg)]], "");
    lineChart(root.querySelector("#wr-sleep"), labels, [["Sono médio (h)", "--accent-blue", s.map((x) => x.sleep_avg)],
      ["Energia (1 a 5)", "--accent-primary", s.map((x) => x.energy_avg)]], "");
  };
  const paint = () => {
    root.querySelectorAll("canvas").forEach((c) => window.Chart?.getChart(c)?.destroy());
    const r = state.review;
    root.innerHTML = `<div class="wr-report">${header(r, weeks)}
      <div class="module-grid rc-page"><div class="module-stack">${statsCard(r)}${compareCard(r)}${aiCard(state)}
          ${listCard("Conquistas", r.achievements, "emerald", "Nenhuma conquista verificável nos registros desta semana.")}
          ${listCard("Atenção", r.attention, "amber", "Nenhum ponto de atenção nos registros.")}
          ${listCard("Limitações dos registros", r.limitations, "muted", "Registros suficientes para os indicadores da semana.")}
          ${prioritiesCard(r)}</div>
        <div class="module-stack">${chartsCard()}${exercisesCard(r)}${volumeCard(r)}${routineCard(r)}${habitsCard(r)}${goalsCard(r)}${historyCard(history)}</div></div>
      <p class="bf-note wr-foot">${esc(r.notes.join(" "))}</p></div>`;
    charts();
    root.querySelector("#wr-week").addEventListener("change", (e) => load(e.target.value).catch((err) => showToast(err.message, "error")));
    root.querySelectorAll("[data-week]").forEach((b) => b.addEventListener("click", action(b, () => load(b.dataset.week))));
    root.querySelector("#wr-print").addEventListener("click", () => window.print());
    const ai = root.querySelector("[data-wc-ai]");
    ai?.addEventListener("click", action(ai, async () => {
      await runAi(`${api}/analysis`, state, () => root.isConnected && paint(), { week: r.week.start, time: localTime() });
      history = await apiRequest(`${api}/reports?limit=20`);
      if (root.isConnected) paint();
    }));
    const form = root.querySelector("#wr-prio");
    form?.addEventListener("submit", (event) => {
      event.preventDefault();
      const items = [...form.querySelectorAll("input:checked")].map((i) => i.value);
      if (!window.confirm(items.length ? `Acompanhar estas ${items.length} prioridade(s) na próxima semana?\n\n- ${items.join("\n- ")}` : "Limpar as prioridades da próxima semana?")) return;
      action(form.querySelector("[type=submit]"), async () => {
        const saved = await apiRequest(`${api}/priorities`, { method: "PUT", body: { week: r.week.start, items, confirm: true } });
        showToast(`Prioridades salvas para a semana de ${dateBr(saved.week_start)}.`);
      })();
    });
    root.querySelectorAll("[data-report]").forEach((b) => b.addEventListener("click", action(b, async () => {
      const rep = await apiRequest(`${api}/reports/${b.dataset.report}`);
      openSheet(`Relatório ${dateBr(rep.week_start)} a ${dateBr(rep.week_end)}`, `<p class="muted">${esc(String(rep.generated_at).replace("T", " ").slice(0, 16))} · ${esc(rep.model)} · ${esc(rep.prompt_version)} · validação: ${esc(rep.validation?.final?.status || rep.status)}</p>
        <div class="bf-text ai-md">${markdown(rep.content || "")}</div>
        ${(rep.sources || []).length ? `<details class="bf-sources"><summary>Fontes (${rep.sources.length})</summary><ol>${rep.sources.map((s) => `<li><b>[${esc(s.id)}]</b> ${esc(s.title || "")}${s.year ? ` (${esc(s.year)})` : ""}</li>`).join("")}</ol></details>` : ""}`);
    })));
  };
  paint();
}
