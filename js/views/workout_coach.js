/**
 * Treinamento › Coach (Fase 9.3): painel determinístico de treino, evolução de força por exercício, volume muscular
 * (séries diretas e participação secundária separadas), recordes, progressão, possíveis estagnações, substituições,
 * pós-treino e análise da IA sob demanda. Nada aqui grava séries nem altera a rotina.
 */
import { apiRequest, showToast } from "../api.js";
import { openSheet } from "../sheet.js";
import { markdown } from "./ai.js";
import { renderWorkoutView } from "./workout.js";
import { recoverySummaryCard } from "./recovery.js";
import { action, dateBr, empty, esc, format, lineChart, localTime, prBadge } from "./shared.js";

const api = "/api/workout-coach";
const AI_TIMEOUT_MS = 300_000;
const n = (value, digits = 1) => (value === null || value === undefined ? "—" : format(value, digits));
const badge = (label, color) => `<span class="badge badge-${color}">${esc(label)}</span>`;
const hhmm = (iso) => (iso ? String(iso).slice(11, 16) : "");
const TREND = { progressao: "emerald", estavel: "blue", possivel_estagnacao: "amber", queda: "red", dados_insuficientes: "muted" };
const DAY = { treino: "Treino", descanso: "Descanso", nao_realizado: "Previsto não realizado", sem_registro: "Sem registro",
  sem_treino: "Sem treino", previsto: "Previsto hoje" };
const ACTION = { aumentar_carga: "emerald", confirmar_topo: "blue", aumentar_repeticoes: "blue", manter: "muted",
  reduzir_carga: "amber", cautela_dor: "red", definir_base: "muted", progredir_variacao: "blue", equipamento_indisponivel: "amber" };
const TABS = [["treino", "Treino"], ["coach", "Coach"]];

/** Seção Treinamento com abas: o fluxo de registro existente fica intacto na aba "Treino". */
export async function renderTrainingView(root, navigate) {
  let tab = "treino";
  const draw = async () => {
    root.innerHTML = `<div class="module-stack"><div class="segmented page-tabs" role="tablist">${TABS.map(([key, label]) =>
      `<button type="button" role="tab" aria-selected="${key === tab}" class="${key === tab ? "active" : ""}" data-tab="${key}">${label}</button>`).join("")}</div>
      <div id="training-tab"><div class="skeleton module-skeleton"></div></div></div>`;
    root.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { tab = b.dataset.tab; draw(); }));
    const box = root.querySelector("#training-tab");
    try {
      await (tab === "coach" ? workoutCoachTab(box, draw) : renderWorkoutView(box, navigate));
    } catch (err) {
      box.innerHTML = `<div class="alert-box warning">${esc(err.message)}</div>`;
    }
  };
  await draw();
}

// ------------------------------------------------------------------------------ peças reaproveitadas
function bindSubs(root) {
  root.querySelectorAll("[data-step-subs]").forEach((b) => b.addEventListener("click", action(b, () => substitutesSheet(Number(b.dataset.stepSubs)))));
}

function setsLine(loads, reps) {
  return reps.map((r, i) => `${n(loads[i], 2)}×${r}`).join(" · ");
}

function stepHtml(step, name) {
  const pain = step.pain?.length ? `<small class="wc-pain">Dor registrada: ${esc(step.pain.map((p) => p.text).join(" · "))}</small>` : "";
  return `<div class="wc-step"><div class="wc-step-head">${name ? `<b>${esc(name)}</b>` : ""}${badge(step.label, ACTION[step.action] || "muted")}
      ${step.conditional ? badge("Condicional", "muted") : ""}</div>
    <small>${esc(step.text)}</small>${step.notes?.length ? `<small class="muted">${esc(step.notes.join(" "))}</small>` : ""}${pain}
    ${step.action === "equipamento_indisponivel" ? `<button type="button" class="btn-link" data-step-subs="${step.exercise_id}">Ver substituições</button>` : ""}</div>`;
}

export function aiBlock(state, label) {
  const a = state.analysis;
  if (state.generating) {
    return `<div class="bf-ai is-loading" aria-live="polite"><span class="bf-spinner" aria-hidden="true"></span>Analisando com o modelo local… os números acima já estão atualizados.</div>`;
  }
  if (!a) {
    return `<p class="bf-note">Análise complementar da IA local, só quando você pedir. Usa seus registros, rotina, objetivo, restrições e a biblioteca científica.</p>
      <button type="button" class="btn btn-primary" data-wc-ai>${esc(label)}</button>`;
  }
  if (a.status === "erro") {
    return `<div class="alert-box warning" role="alert">Não foi possível gerar a análise às ${esc(hhmm(a.generated_at))} (modelo local indisponível). Os indicadores calculados continuam válidos.</div>
      <button type="button" class="btn btn-secondary" data-wc-ai>Tentar de novo</button>`;
  }
  const chip = a.stale ? badge("Desatualizada: registros, rotina, objetivo, restrições ou fontes mudaram", "amber")
    : a.status === "conservador" ? badge("Versão conservadora (validador)", "blue") : badge("Atual", "emerald");
  const sources = a.payload.sources || [];
  return `<div class="bf-ai-head">${chip}<small>${esc(hhmm(a.generated_at))} · ${esc(a.model)}${a.latency_s ? ` · ${n(a.latency_s, 0)} s` : ""}</small></div>
    <div class="bf-text ai-md">${markdown(a.payload.content || "")}</div>
    ${sources.length ? `<details class="bf-sources"><summary>Fontes científicas (${sources.length})</summary><ol>${sources.map((s) =>
      `<li><b>[${esc(s.id)}]</b> ${esc(s.title || "")}${s.authors ? ` — ${esc(s.authors)}` : ""}${s.year ? ` (${esc(s.year)})` : ""}</li>`).join("")}</ol></details>` : ""}
    <p class="bf-disclaimer">Gerada pela IA local e conferida pelo validador. Não altera rotina, cargas nem registros.</p>
    <button type="button" class="btn btn-${a.stale ? "primary" : "secondary"}" data-wc-ai>${a.stale ? "Atualizar análise" : "Regenerar"}</button>`;
}

export async function runAi(url, state, paint, extra = {}) {
  const force = !!state.analysis && !state.analysis.stale && state.analysis.status !== "erro";
  state.generating = true;
  paint();
  try {
    const result = await apiRequest(url, { method: "POST", timeoutMs: AI_TIMEOUT_MS, body: { force, time: localTime(), ...extra } });
    Object.assign(state, result, { generating: false });
    if (result.reused) showToast("Análise reaproveitada: os dados não mudaram.");
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    state.generating = false;
    paint();
  }
}

// ------------------------------------------------------------------------------ pós-treino
export async function openPostWorkout(sessionId) {
  const state = await apiRequest(`${api}/sessions/${sessionId}`);
  const paint = () => {
    const p = state.post;
    const s = p.session;
    const c = p.completion;
    const body = openSheet(`Pós-treino · ${s.title}`, `
      <div class="nc-stats">
        <div><small>Data</small><b>${esc(dateBr(s.session_date))}</b></div>
        <div><small>Séries de trabalho</small><b>${s.total_sets}</b>${c ? `<span>${c.done_sets} de ${c.planned_sets} do plano (${c.pct}%)</span>` : ""}</div>
        <div><small>Volume registrado</small><b>${n(s.total_volume_kg, 0)} kg</b>${p.previous_equivalent ? `<span>sessão equivalente anterior: ${n(p.previous_equivalent.total_volume_kg, 0)} kg</span>` : ""}</div>
        <div><small>Recordes</small><b>${p.records.length ? prBadge(p.records.length) : "0"}</b></div>
      </div>
      ${p.pain_notes.length ? `<div class="alert-box warning">Dor registrada nas notas: ${esc(p.pain_notes.map((x) => x.text).join(" · "))}. Não treine com dor; se persistir, procure um profissional de saúde.</div>` : ""}
      ${p.observations.length ? `<ul class="wc-obs">${p.observations.map((o) => `<li>${esc(o)}</li>`).join("")}</ul>` : ""}
      <ul class="nc-options">${p.exercises.map((x) => {
        const cmp = x.comparison;
        const work = x.sets.filter((st) => !st.warmup);
        return `<li class="wc-ex"><div><b>${esc(x.name)}</b>${x.sets.some((st) => st.pr) ? " " + prBadge() : ""}
          <small>${work.map((st) => `${n(st.kg, 2)} kg × ${st.reps}${st.rpe ? ` @RPE ${n(st.rpe)}` : ""}`).join(" · ") || "só aquecimento"}</small>
          <small>Volume ${n(x.summary.volume_kg, 0)} kg${x.summary.e1rm ? ` · 1RM estimado ${n(x.summary.e1rm)} kg` : ""}${x.target ? ` · faixa ${x.target.rep_min}-${x.target.rep_max}` : ""}</small>
          ${cmp ? `<small class="muted">vs ${esc(dateBr(cmp.date))}${cmp.same_routine_day ? " (mesmo dia da rotina)" : ""}: carga ${n(cmp.top_kg[0], 2)} → ${n(cmp.top_kg[1], 2)} kg · reps ${cmp.total_reps[0]} → ${cmp.total_reps[1]}${cmp.different_sets ? ` · séries ${cmp.sets[0]} → ${cmp.sets[1]}` : ""}</small>` : '<small class="muted">Primeira sessão registrada deste exercício.</small>'}
          ${x.next ? stepHtml(x.next) : ""}</div></li>`;
      }).join("")}</ul>
      <p class="bf-note">${esc(p.note)}</p>
      <h3 class="module-heading">Análise da IA</h3><div class="bf-ai">${aiBlock(state, "Analisar esta sessão com IA")}</div>`);
    const button = body.querySelector("[data-wc-ai]");
    button?.addEventListener("click", action(button, () => runAi(`${api}/sessions/${sessionId}/analysis`, state, paint)));
  };
  paint();
}

// ------------------------------------------------------------------------------ assistente durante o treino
/** Indicadores instantâneos (sem IA) para o dia da rotina; usado pelo fluxo "Treinar agora". */
export async function assistPanel(box, dayId) {
  const data = await apiRequest(`${api}/assist?day_id=${dayId}`);
  box.innerHTML = `<details class="wc-assist" open><summary>Assistente do treino · ${data.exercises.length} exercício(s)</summary>
    <ul class="nc-options">${data.exercises.map((x) => {
      const r = x.records;
      return `<li class="wc-ex"><div><b>${esc(x.name)}</b> <small>${x.sets_target ? `${x.sets_target} séries · ` : ""}${x.rep_range ? `faixa ${esc(x.rep_range)} · ` : ""}descanso ${x.rest_seconds} s</small>
        <small>${x.last ? `Última (${esc(dateBr(x.last.date))}): ${esc(setsLine(x.last.loads, x.last.reps))}${x.last.rpe_avg ? ` · RPE médio ${n(x.last.rpe_avg)}` : ""}` : "Sem registro anterior."}</small>
        ${r.max_load || r.e1rm ? `<small>Recordes: ${r.max_load ? `${n(r.max_load.value, 2)} kg × ${r.max_load.reps}` : ""}${r.e1rm ? ` · 1RM estimado ${n(r.e1rm.value)} kg` : ""}</small>` : ""}
        ${x.history.length > 1 ? `<small class="muted">Histórico: ${x.history.map((h) => `${esc(dateBr(h.date))} ${n(h.top_kg, 2)} kg×${Math.max(...h.reps)}`).join(" → ")}</small>` : ""}
        ${stepHtml(x.progression)}</div></li>`;
    }).join("") || `<li>${empty("Nenhum exercício neste dia da rotina.")}</li>`}</ul>
    <p class="bf-note">${esc(data.note)} Sugestões não alteram a carga preenchida.</p></details>`;
  bindSubs(box);
}

// ------------------------------------------------------------------------------ aba Coach
function dashboardCard(d, period) {
  const p = d.periods[period];
  const cal = d.calendar.map((c) => `<span class="wc-day ${c.status}" title="${esc(dateBr(c.date))}: ${esc(DAY[c.status])}${c.sessions.length ? ` · ${esc(c.sessions.join(", "))}` : ""}"></span>`).join("");
  return `<section class="card nc-card"><div class="card-header"><div><h2 class="card-title">Treinamento</h2>
      <p class="card-subtitle">Calculado dos seus registros · sem IA</p></div>
      <div class="nc-chips" role="group" aria-label="Período">${[7, 14, 30, 60, 90].map((k) =>
        `<button type="button" class="btn ${k === period ? "btn-primary" : "btn-secondary"}" data-period="${k}">${k} d</button>`).join("")}</div></div>
    <div class="nc-stats">
      <div><small>Sessões</small><b>${p.sessions}</b><span>${p.training_days} dia(s) com treino</span></div>
      <div><small>Séries de trabalho</small><b>${p.work_sets}</b><span>${n(p.volume_kg, 0)} kg de volume</span></div>
      <div><small>Recordes</small><b>${p.prs}</b><span>recordes pessoais no período</span></div>
      <div><small>Cumprimento da agenda</small><b>${p.adherence_pct === null ? "—" : `${p.adherence_pct}%`}</b>
        <span>${p.planned_days ? `${p.days.nao_realizado} previsto(s) não realizado(s) · ${p.days.sem_registro} sem registro` : "sem treino na agenda para comparar"}</span></div>
    </div>
    <div><div class="wc-cal" aria-label="Últimos 28 dias">${cal}</div>
      <p class="wc-legend">${["treino", "descanso", "nao_realizado", "sem_registro"].map((k) => `<span><i class="wc-day ${k}"></i>${DAY[k]}</span>`).join("")}</p></div>
    ${d.last_session ? `<p class="bf-note">Último treino: <b>${esc(d.last_session.title)}</b> em ${esc(dateBr(d.last_session.date))} · ${d.last_session.work_sets} séries${d.last_session.completion ? ` · ${d.last_session.completion.pct}% das séries do plano` : ""}
      <button type="button" class="btn-link" data-post="${d.last_session.id}">Pós-treino</button></p>` : ""}
    <p class="bf-note">${esc(d.notes.join(" "))}</p></section>`;
}

function nextCard(d) {
  if (!d.plan) return `<section class="card nc-card"><h2 class="card-title">Próximo treino</h2>${empty("Nenhuma rotina ativa.")}</section>`;
  return `<section class="card nc-card"><div class="card-header"><div><h2 class="card-title">Progressão · próximo treino</h2>
      <p class="card-subtitle">${esc(d.plan.day_code)} · ${esc(d.plan.day_name)}</p></div></div>
    <div class="wc-steps">${d.next_steps.map((s) => stepHtml(s, s.name)).join("")}</div>
    <p class="bf-note">Progressão dupla: a carga só sobe depois de 2 sessões seguidas no topo da faixa. Sugestões não alteram a rotina nem as cargas.</p></section>`;
}

function trendsCard(d) {
  const groups = ["queda", "possivel_estagnacao", "progressao", "estavel"];
  const items = d.exercises.filter((x) => x.status !== "dados_insuficientes");
  return `<section class="card nc-card"><h2 class="card-title">Desempenho por exercício</h2>
    <div class="nc-chips">${groups.map((g) => badge(`${{ queda: "Queda", possivel_estagnacao: "Possível estagnação", progressao: "Progressão", estavel: "Estável" }[g]}: ${d.trend_counts[g]}`, TREND[g])).join("")}
      ${badge(`Dados insuficientes: ${d.trend_counts.dados_insuficientes}`, "muted")}</div>
    <ul class="nc-meals">${items.map((x) => `<li><span><b>${esc(x.name)}</b><small>${esc(x.note)}${x.factors.length ? ` Mudanças: ${esc(x.factors.join("; "))}.` : ""}</small></span>
      <span class="nc-meal-side">${badge(x.label, TREND[x.status])}<small>${x.sessions} sessões${x.change_pct !== null && x.change_pct !== undefined ? ` · ${x.change_pct > 0 ? "+" : ""}${n(x.change_pct)}%` : ""}</small>
      <button type="button" class="btn-link" data-ex="${x.exercise_id}">Ver</button></span></li>`).join("") || `<li>${empty("Registre pelo menos 3 sessões de um exercício para ver tendências.")}</li>`}</ul>
    <p class="bf-note">Tendência só entre sessões do mesmo exercício (até 6 mais recentes, mínimo 3). Uma sessão ruim não é regressão; os dados não indicam causas.</p></section>`;
}

function volumeCard(v) {
  const rows = v.muscles.filter((m) => m.direct_sets || m.indirect_sets || m.previous_direct_sets || m.planned_direct);
  const max = Math.max(1, ...rows.map((m) => m.direct_sets + m.indirect_sets));
  return `<section class="card nc-card"><div class="card-header"><div><h2 class="card-title">Volume muscular</h2>
      <p class="card-subtitle">${esc(dateBr(v.first))} a ${esc(dateBr(v.last))}</p></div>
      <div class="nc-chips" role="group" aria-label="Período do volume">${[7, 14, 30].map((k) =>
        `<button type="button" class="btn ${k === v.days ? "btn-primary" : "btn-secondary"}" data-vol="${k}">${k} d</button>`).join("")}</div></div>
    <ul class="wc-vol">${rows.map((m) => `<li><span class="wc-vol-name">${esc(m.muscle)}${m.representation !== "representado" && v.has_routine ? ` ${badge(m.representation === "sem_series_diretas" ? "Sem séries diretas na rotina" : "Pouco representado", "amber")}` : ""}</span>
      <span class="wc-vol-bar" aria-hidden="true"><i class="d" style="--w:${m.direct_sets / max * 100}%"></i><i class="s" style="--w:${m.indirect_sets / max * 100}%"></i></span>
      <small>${m.direct_sets} diretas · ${m.indirect_sets} secundárias · ${m.direct_days} dia(s)${m.changed ? ` · <b class="${m.delta_direct > 0 ? "nc-up" : "nc-down"}">${m.delta_direct > 0 ? "+" : ""}${m.delta_direct} vs período anterior</b>` : ""}</small></li>`).join("")}</ul>
    <p class="wc-legend"><span><i class="wc-sw d"></i>Séries diretas</span><span><i class="wc-sw s"></i>Participação secundária (não equivale a série direta)</span></p>
    <p class="bf-note">${esc(v.note)}</p></section>`;
}

function recordsCard(d) {
  return `<section class="card nc-card"><h2 class="card-title">Recordes recentes (30 dias)</h2>
    <ul class="nc-meals">${d.recent_prs.map((r) => `<li><span><b>${esc(r.exercise_name)}</b><small>${n(r.weight_kg, 2)} kg × ${r.reps} · 1RM estimado ${n(r.estimated_1rm)} kg</small></span>
      <span class="nc-meal-side">${prBadge()}<small>${esc(dateBr(r.session_date))}</small></span></li>`).join("") || `<li>${empty("Nenhum recorde nos últimos 30 dias.")}</li>`}</ul></section>`;
}

function sessionsCard(d) {
  return `<section class="card nc-card"><h2 class="card-title">Pós-treino</h2>
    <ul class="nc-meals">${d.recent_sessions.map((s) => `<li><span><b>${esc(s.title)}</b><small>${esc(dateBr(s.session_date))} · ${s.total_sets} séries · ${n(s.total_volume_kg, 0)} kg</small></span>
      <span class="nc-meal-side">${s.prs_count ? prBadge(s.prs_count) : ""}<button type="button" class="btn btn-secondary" data-post="${s.id}">Analisar</button></span></li>`).join("") || `<li>${empty("Nenhum treino registrado.")}</li>`}</ul></section>`;
}

function evolutionCard(d) {
  const opts = d.exercises.map((x) => `<option value="${x.exercise_id}">${esc(x.name)}</option>`).join("");
  return `<section class="card nc-card"><h2 class="card-title">Evolução de força</h2>
    ${opts ? `<label class="module-field"><span>Exercício</span><select id="wc-ex">${opts}</select></label><div id="wc-ex-box"><div class="skeleton module-skeleton"></div></div>`
      : empty("Registre treinos para ver a evolução por exercício.")}</section>`;
}

function restrictionsCard(d) {
  const r = d.restrictions;
  const parts = [];
  if (r.equipment_blocked.length) parts.push(`Equipamentos indisponíveis (memórias): ${r.equipment_blocked.map(esc).join(", ")}`);
  if (r.pains.length) parts.push(`Dor registrada: ${r.pains.map((p) => `${esc(p.text)}${p.date ? ` (${esc(dateBr(p.date))})` : ""}`).join(" · ")}. Sem aumentos de carga nos exercícios envolvidos; não treine com dor e, se persistir, procure um profissional.`);
  return parts.length ? `<div class="alert-box highlight-adjust nc-restrict">${parts.join("<br>")}</div>` : "";
}

function incrementsCard(d) {
  const eq = ["Barra", "Halteres", "Máquina", "Polia / Cabo", "Barra Guiada (Smith)"];
  return `<details class="card nc-card wc-inc"><summary class="card-title">Incrementos de carga disponíveis</summary>
    <p class="bf-note">Opcional. Sem incremento informado, a sugestão diz "menor incremento disponível" em vez de inventar um valor.</p>
    <form id="wc-inc" class="nc-stats">${eq.map((e) => `<label class="module-field"><span>${esc(e)} (kg)</span>
      <input name="${esc(e)}" type="number" min="0" max="20" step="0.25" value="${d.increments[e] ?? ""}"></label>`).join("")}
      <div><button class="btn btn-secondary">Salvar incrementos</button></div></form></details>`;
}

async function exerciseBox(box, id) {
  const x = await apiRequest(`${api}/exercises/${id}`);
  window.Chart?.getChart(box.querySelector("canvas"))?.destroy();
  const s = x.sessions;
  const r = x.records;
  box.innerHTML = `<p class="muted">${esc(x.exercise.primary_muscle)} · ${esc(x.exercise.equipment)} · ${esc(x.pattern)}${x.target ? ` · faixa ${x.target.rep_min}-${x.target.rep_max}` : " · fora da rotina ativa"}</p>
    ${s.length > 1 ? '<div class="chart-frame"><canvas aria-label="Evolução de carga e 1RM estimado" role="img"></canvas></div>' : ""}
    <div class="nc-stats">
      <div><small>Tendência</small><b>${badge(x.trend.label, TREND[x.trend.status])}</b><span>${esc(x.trend.note)}</span></div>
      <div><small>1RM estimado (recorde)</small><b>${r.e1rm ? `${n(r.e1rm.value)} kg` : "—"}</b><span>${r.e1rm ? esc(dateBr(r.e1rm.date)) : "não aplicável"}</span></div>
      <div><small>Maior carga</small><b>${r.max_load ? `${n(r.max_load.value, 2)} kg × ${r.max_load.reps}` : r.max_reps ? `${r.max_reps.value} reps` : "—"}</b><span>${r.max_load ? esc(dateBr(r.max_load.date)) : ""}</span></div>
    </div>
    <ul class="nc-avg">${Object.entries(x.windows).map(([k, w]) => `<li><span><b>${k} dias</b> · ${w.sessions} sessão(ões) · ${w.work_sets} séries · ${n(w.volume_kg, 0)} kg${w.best_e1rm ? ` · melhor 1RM est. ${n(w.best_e1rm)} kg` : ""}</span>
      <small>${badge({ progressao: "Progressão", estavel: "Estável", possivel_estagnacao: "Possível estagnação", queda: "Queda", dados_insuficientes: "Dados insuficientes" }[w.trend], TREND[w.trend])}</small></li>`).join("")}</ul>
    ${stepHtml(x.progression, "Próxima sessão")}
    <p class="bf-note">${esc(r.note)} ${esc(x.note)}</p>
    <div class="nc-actions"><button type="button" class="btn btn-secondary" data-subs="${x.exercise.id}">Substituições</button></div>`;
  lineChart(box.querySelector("canvas"), s.map((v) => dateBr(v.date)), [
    ["1RM estimado", "--accent-blue", s.map((v) => v.e1rm)],
    ["Maior carga", "--accent-primary", s.map((v) => v.top_kg)],
  ], "kg");
  const subs = box.querySelector("[data-subs]");
  subs.addEventListener("click", action(subs, () => substitutesSheet(x.exercise.id)));
}

async function substitutesSheet(id) {
  const d = await apiRequest(`${api}/exercises/${id}/substitutes`);
  openSheet(`Substituir ${d.base.name}`, `<p class="muted">${esc(d.base.primary_muscle)} · ${esc(d.base.equipment)} · ${esc(d.base.pattern)}</p>
    ${d.restrictions.equipment_blocked.length ? `<div class="alert-box highlight-adjust nc-restrict">Equipamentos indisponíveis conferidos: ${d.restrictions.equipment_blocked.map(esc).join(", ")}</div>` : ""}
    <ul class="nc-options">${d.alternatives.map((a) => `<li class="nc-option"><div><b>${esc(a.name)}</b>
      ${a.similar ? badge("Semelhante", "emerald") : badge("Diferenças relevantes", "amber")}${a.disliked ? " " + badge("Você prefere evitar", "muted") : ""}${a.pain ? " " + badge("Envolve região com dor", "red") : ""}
      <small>${esc(a.equipment)} · ${esc(a.pattern)}${a.secondary_muscles.length ? ` · secundários: ${esc(a.secondary_muscles.join(", "))}` : ""}</small>
      ${a.differences.length ? `<small class="muted">${esc(a.differences.join(" · "))}</small>` : ""}</div></li>`).join("") || `<li>${empty("Nenhuma alternativa compatível no catálogo.")}</li>`}</ul>
    ${d.hidden.length ? `<p class="bf-note">${d.hidden.length} exercício(s) ocultado(s): ${esc(d.hidden.map((h) => `${h.name} — ${h.reason}`).join("; "))}.</p>` : ""}
    <p class="bf-note">${esc(d.note)}</p>`);
}

export async function workoutCoachTab(box) {
  const [state, recovery] = await Promise.all([apiRequest(`${api}/dashboard?time=${localTime()}`),
    recoverySummaryCard().catch(() => "")]);  // registros do Recovery Coach, sem inferência
  let period = 7;
  let volume = state.dashboard.volume;
  let exerciseId = state.dashboard.exercises[0]?.exercise_id;
  const paint = () => {
    const d = state.dashboard;
    box.innerHTML = `<div class="module-grid"><div class="module-stack">${dashboardCard(d, period)}${nextCard(d)}${evolutionCard(d)}
        <section class="card nc-card"><h2 class="card-title">Análise da IA</h2><div class="bf-ai">${aiBlock(state, "Analisar meu treinamento")}</div></section></div>
      <div class="module-stack">${recovery}${restrictionsCard(d)}${trendsCard(d)}${volumeCard(volume)}${recordsCard(d)}${sessionsCard(d)}${incrementsCard(d)}</div></div>`;
    bindSubs(box);
    box.querySelectorAll("[data-period]").forEach((b) => b.addEventListener("click", () => { period = Number(b.dataset.period); paint(); }));
    box.querySelectorAll("[data-vol]").forEach((b) => b.addEventListener("click", action(b, async () => {
      volume = await apiRequest(`${api}/volume?days=${b.dataset.vol}`);
      paint();
    })));
    box.querySelectorAll("[data-post]").forEach((b) => b.addEventListener("click", action(b, () => openPostWorkout(Number(b.dataset.post)))));
    const select = box.querySelector("#wc-ex");
    if (select) {
      select.value = String(exerciseId);
      const load = () => exerciseBox(box.querySelector("#wc-ex-box"), Number(select.value)).catch((err) => showToast(err.message, "error"));
      select.addEventListener("change", () => { exerciseId = Number(select.value); load(); });
      load();
    }
    box.querySelectorAll("[data-ex]").forEach((b) => b.addEventListener("click", () => {
      exerciseId = Number(b.dataset.ex);
      if (select) {
        select.value = String(exerciseId);
        select.dispatchEvent(new Event("change"));
        select.scrollIntoView({ block: "center", behavior: "smooth" });
      }
    }));
    const ai = box.querySelector("[data-wc-ai]");
    ai?.addEventListener("click", action(ai, () => runAi(`${api}/analysis`, state, () => box.isConnected && paint())));
    const inc = box.querySelector("#wc-inc");
    inc.addEventListener("submit", action(null, async () => {
      const values = {};
      for (const [k, v] of new FormData(inc)) if (v !== "" && Number(v) > 0) values[k] = Number(v);
      await apiRequest(`${api}/increments`, { method: "PUT", body: { values } });
      Object.assign(state, await apiRequest(`${api}/dashboard?time=${localTime()}`));
      showToast("Incrementos salvos.");
      paint();
    }));
  };
  paint();
}
