/**
 * Morning Briefing na tela inicial (Fase 9.1).
 * O painel vem de registros reais e abre sem o Ollama; o texto da IA é gerado uma vez por dia
 * (ou quando o usuário pede) e guardado com data, horário, modelo e aviso de desatualização.
 */
import { apiRequest, showToast } from "../api.js";
import { closeSheet, openSheet } from "../sheet.js";
import { action, dateBr, esc, field, format, send } from "./shared.js";
import { markdown } from "./ai.js";

const api = "/api/briefing";
const GENERATE_TIMEOUT_MS = 300_000;
const QUALITY_LABEL = { ausente: "sem registro", desatualizado: "desatualizado", incompleto: "incompleto" };
const AREA = { peso: "Peso", sono: "Sono", alimentacao_ontem: "Alimentação de ontem", hidratacao_ontem: "Água de ontem",
  treino: "Treino", metas: "Metas" };

const time = (iso) => (iso ? String(iso).slice(11, 16) : "");
const n = (value, digits = 1) => (value === null || value === undefined ? "—" : format(value, digits));

function tile(label, value, detail, state = "") {
  return `<div class="bf-tile ${state}"><small>${esc(label)}</small><strong>${value}</strong>${detail ? `<span>${esc(detail)}</span>` : ""}</div>`;
}

function tiles(p) {
  const s = p.sleep, w = p.weight, t = p.training;
  const sleep = s.hours !== null ? `${n(s.hours)} h` : "—";
  const sleepDetail = [s.quality ? `qualidade ${s.quality}/5` : "", s.avg7_hours !== null ? `média 7 dias ${n(s.avg7_hours)} h` : ""]
    .filter(Boolean).join(" · ") || "não registrado hoje";
  const weight = w.last_kg !== null ? `${n(w.last_kg)} kg` : "—";
  const weightDetail = w.last_kg === null ? "sem pesagens" : w.today ? "pesado hoje"
    : `há ${w.days_since} dia(s)${w.change_vs_prev7_kg !== null ? ` · ${w.change_vs_prev7_kg > 0 ? "+" : ""}${n(w.change_vs_prev7_kg, 2)} kg vs semana anterior` : ""}`;
  const train = t.done_today ? "Registrado" : t.status === "programado" ? "Previsto" : t.status === "descanso" ? "Descanso" : "Sem agenda";
  const trainDetail = t.label || (t.status === "sem_agenda" ? "nenhum treino na agenda" : "");
  return `<div class="bf-tiles">
    ${tile("Sono", sleep, sleepDetail, s.hours === null ? "is-missing" : "")}
    ${tile("Energia", s.energy ? `${s.energy}/5` : "—", s.energy ? "check-in de hoje" : "não registrada", s.energy ? "" : "is-missing")}
    ${tile("Peso", weight, weightDetail, w.last_kg === null || w.days_since > 7 ? "is-missing" : "")}
    ${tile("Treino", esc(train), trainDetail)}
  </div>`;
}

function goals(p) {
  const y = p.nutrition.yesterday, today = p.nutrition.today, h = p.hydration;
  const prot = today.macros?.protein_g;
  const meter = (label, value, target, unit) => {
    const ratio = target ? Math.min(value / target, 1) : 0;
    return `<div class="bf-meter"><div><span>${esc(label)}</span><b>${n(value, 0)}${target ? ` / ${n(target, 0)}` : ""} ${unit}</b></div>
      <span class="bar" role="progressbar" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(ratio * 100)}"><i style="--to:${Math.round(ratio * 100)}%"></i></span></div>`;
  };
  const yesterday = y.meals ? `Ontem: ${n(y.kcal, 0)} kcal${y.kcal_pct !== null ? ` (${y.kcal_pct}% da meta)` : ""}${y.protein_g !== null ? ` · ${n(y.protein_g, 0)} g de proteína` : ""}`
    : "Ontem: sem refeições registradas (não significa que você não comeu).";
  const water = h.yesterday_ml !== null ? `Água ontem: ${n(h.yesterday_ml / 1000, 2)} L` : "Água ontem: sem registro.";
  return `<div class="bf-goals">
    ${meter("Calorias hoje", today.kcal || 0, today.kcal_target, "kcal")}
    ${prot ? meter("Proteína hoje", prot.value || 0, prot.target, "g") : ""}
    ${h.target_ml ? meter("Água hoje", h.today_ml || 0, h.target_ml, "mL") : ""}
    <p class="bf-note">${esc(yesterday)} ${esc(water)}</p>${weekLine(p.nutrition.week)}${trainingLine(p.training.week)}${recoveryLine(p.sleep.week)}${weeklyLine(p.weekly)}${habitsLine(p.habits)}</div>`;
}

/** Indicadores do Nutrition Coach (mesmo cálculo determinístico, sem nova inferência). */
function weekLine(w) {
  if (!w) return "";
  const text = w.media_kcal_7d === null
    ? `7 dias: nenhum dia com registro alimentar completo${w.dias_incompletos_7d ? ` (${w.dias_incompletos_7d} incompleto(s))` : ""}.`
    : `7 dias (${w.dias_registrados_7d} completo(s)): média ${n(w.media_kcal_7d, 0)} kcal · ${n(w.media_proteina_g_7d, 0)} g de proteína${w.proteina_g_por_kg_7d ? ` (${n(w.proteina_g_por_kg_7d, 2)} g/kg)` : ""}.`;
  return `<p class="bf-note">${esc(text)}</p>`;
}

/** Indicadores do Workout Coach (mesmo cálculo determinístico, sem nova inferência). */
function trainingLine(w) {
  if (!w) return "";
  const parts = [w.sessoes_7d ? `Treino 7 dias: ${w.sessoes_7d} sessão(ões) · ${w.series_7d} séries${w.recordes_7d ? ` · ${w.recordes_7d} recorde(s)` : ""}`
    : "Treino 7 dias: nenhuma sessão registrada"];
  if (w.possivel_estagnacao.length) parts.push(`possível estagnação: ${w.possivel_estagnacao.join(", ")}`);
  if (w.queda.length) parts.push(`queda: ${w.queda.join(", ")}`);
  if (w.dor_registrada) parts.push("dor registrada (sem aumentos de carga sugeridos)");
  return `<p class="bf-note">${esc(parts.join(" · "))}.</p>`;
}

/** Indicadores do Recovery Coach (mesmo cálculo determinístico, sem nova inferência). */
function recoveryLine(w) {
  if (!w) return "";
  const parts = [w.noites_registradas_7d ? `Sono 7 dias: ${n(w.sono_medio_h_7d)} h em média (${w.noites_registradas_7d} noite(s))${w.energia_media_7d_1a5 !== null ? ` · energia ${n(w.energia_media_7d_1a5)} de 5` : ""}`
    : "Sono 7 dias: nenhuma noite registrada"];
  if (w.desconforto_ativo.length) parts.push(`desconforto: ${w.desconforto_ativo.join(", ")}`);
  if (w.avaliacao_profissional.length) parts.push(`procure avaliação profissional: ${w.avaliacao_profissional.join(", ")}`);
  return `<p class="bf-note">${esc(parts.join(" · "))}.</p>`;
}

/** Prioridades escolhidas na revisão semanal e atalho para ela (sem inferência). */
function habitsLine(h) {
  if (!h || (!h.habitos_hoje.length && !h.suplementos_planejados.length)) return "";
  const p = h.progresso;
  const supp = h.suplementos_planejados;
  const left = supp.filter((s) => !s.registrado).map((s) => s.nome);
  return `<p class="bf-note">Hábitos hoje: ${p.done} de ${p.scheduled} concluído(s)${p.pending.length ? ` · pendentes: ${esc(p.pending.slice(0, 4).join(", "))}` : ""}.
    ${supp.length ? ` Suplementação planejada: ${supp.length - left.length} de ${supp.length} registrada(s)${left.length ? ` (falta registrar: ${esc(left.join(", "))})` : ""}.` : ""}
    <a class="btn-link" href="#habitos">Registrar hábitos</a></p>`;
}

function weeklyLine(w) {
  if (!w) return "";
  const prio = w.prioridades_da_semana.length ? `Prioridades da semana: ${esc(w.prioridades_da_semana.map((x) => x.replace(/[.\s]+$/, "")).join(" · "))}. ` : "";
  return `<p class="bf-note">${prio}<a class="btn-link" href="#semana">${w.revisar_semana_anterior ? "Revisar a semana passada" : "Revisão semanal"}</a></p>`;
}

function checklist(p) {
  return `<ul class="bf-check">${p.checklist.map((i) => {
    const state = i.verifiable ? (i.done ? "done" : "todo") : "info";
    const mark = state === "done" ? "✓" : state === "todo" ? "" : "•";
    const go = i.action && !i.done ? `<button type="button" class="btn-link" data-bf-go="${esc(i.action)}">Registrar</button>` : "";
    return `<li class="bf-item ${state}"><span class="bf-mark" aria-hidden="true">${mark}</span>
      <span class="bf-label">${esc(i.label)}${i.detail ? `<small>${esc(i.detail)}</small>` : ""}</span>
      <span class="bf-sr">${state === "done" ? "concluído" : state === "todo" ? "pendente" : "lembrete da agenda, sem registro automático"}</span>${go}</li>`;
  }).join("")}</ul>`;
}

function quality(p) {
  const gaps = Object.entries(p.quality).filter(([, q]) => q.status !== "disponivel");
  if (!gaps.length) return "";
  return `<details class="bf-quality"><summary>Dados ausentes ou desatualizados (${gaps.length})</summary><ul>${gaps.map(([key, q]) =>
    `<li><b>${esc(AREA[key] || key)}</b> · ${esc(QUALITY_LABEL[q.status] || q.status)} — ${esc(q.note)}</li>`).join("")}</ul></details>`;
}

function sources(list) {
  if (!list?.length) return "";
  return `<details class="bf-sources"><summary>Fontes científicas (${list.length})</summary><ol>${list.map((s) =>
    `<li><b>[${esc(s.id)}]</b> ${esc(s.title || "")}${s.authors ? ` — ${esc(s.authors)}` : ""}${s.year ? ` (${esc(s.year)})` : ""}${s.text_scope === "resumo" ? " · só o resumo" : ""}</li>`).join("")}</ol></details>`;
}

function aiBlock(state) {
  const { briefing: b, settings, generating } = state.data;
  if (!settings.enabled) {
    return `<p class="bf-note">Orientações por IA desativadas. Ative em Central de IA › Briefing. O painel acima usa só seus registros.</p>`;
  }
  if (generating || state.busy) {
    return `<div class="bf-ai is-loading" aria-live="polite"><span class="bf-spinner" aria-hidden="true"></span>
      Analisando seus registros com o modelo local… o painel acima já está atualizado.</div>`;
  }
  if (!b) {
    return `<div class="bf-ai"><p class="bf-note">Nenhuma análise da IA hoje${settings.auto ? "" : " (geração automática desligada)"}.</p>
      <button type="button" class="btn btn-primary" data-bf="generate">Gerar briefing</button></div>`;
  }
  if (b.status === "erro") {
    return `<div class="bf-ai"><div class="alert-box warning" role="alert">Não foi possível gerar a análise às ${esc(time(b.generated_at))}
      (modelo local indisponível ou sem resposta). Os dados acima continuam válidos.</div>
      <button type="button" class="btn btn-secondary" data-bf="generate">Tentar de novo</button></div>`;
  }
  const chip = b.stale ? `<span class="badge badge-amber">Desatualizado: mudou ${esc(b.changed.join(", "))}</span>`
    : b.status === "conservador" ? `<span class="badge badge-blue">Versão conservadora (validador)</span>` : `<span class="badge badge-emerald">Atual</span>`;
  return `<div class="bf-ai">
    <div class="bf-ai-head">${chip}<small>Análise de hoje às ${esc(time(b.generated_at))} · ${esc(b.model || "")}${b.latency_s ? ` · ${n(b.latency_s, 0)} s` : ""}</small></div>
    <div class="bf-text ai-md">${markdown(b.content)}</div>
    ${sources(b.sources)}
    <p class="bf-disclaimer">Gerado pela IA local a partir dos seus registros. Sugestões não alteram metas, dieta, cargas nem a rotina.</p>
    <div class="bf-actions"><button type="button" class="btn btn-${b.stale ? "primary" : "secondary"}" data-bf="generate">${b.stale ? "Atualizar análise" : "Regenerar"}</button></div>
  </div>`;
}

function render(state) {
  const p = state.data.panel;
  const pain = p.sleep.pain_reported ? `<div class="alert-box warning bf-pain" role="note">Você registrou dor ou desconforto.
    O app não faz diagnóstico: se persistir ou piorar, procure um profissional de saúde.</div>` : "";
  state.root.innerHTML = `<section class="card bf-card" aria-labelledby="bf-title">
    <div class="card-header bf-head"><div><h2 class="card-title" id="bf-title">Briefing do dia</h2>
      <p class="card-subtitle">${esc(dateBr(p.day))} · seus registros às ${esc(p.time)}</p></div>
      <div class="bf-head-actions"><button type="button" class="btn btn-primary" data-bf="checkin">Check-in matinal</button>
      <button type="button" class="btn btn-secondary" data-bf="history">Histórico</button></div></div>
    ${pain}${tiles(p)}
    <div class="bf-grid"><div><h3 class="module-heading">Metas de hoje</h3>${goals(p)}</div>
      <div><h3 class="module-heading">Checklist</h3>${checklist(p)}</div></div>
    ${quality(p)}
    <h3 class="module-heading">Orientações</h3>${aiBlock(state)}
  </section>`;
  bindAll(state);
}

function bindAll(state) {
  const { root } = state;
  root.querySelector('[data-bf="checkin"]').addEventListener("click", () => checkinSheet(state));
  root.querySelector('[data-bf="history"]').addEventListener("click", () => historySheet(state));
  const gen = root.querySelector('[data-bf="generate"]');
  if (gen) gen.addEventListener("click", () => generate(state, "manual"));
  root.querySelectorAll("[data-bf-go]").forEach((button) => button.addEventListener("click", () => {
    const go = button.dataset.bfGo;
    if (go === "peso" || go === "checkin") return checkinSheet(state);
    state.openModule(go === "agua" ? "hidratacao" : go);
  }));
}

async function load(state) {
  state.data = await apiRequest(`${api}/today`);
  if (state.root.isConnected) render(state);
}

async function generate(state, mode) {
  if (state.busy) return;
  state.busy = true;
  render(state);
  try {
    const data = await apiRequest(`${api}/generate`, { method: "POST", body: { mode }, timeoutMs: GENERATE_TIMEOUT_MS });
    if (!data.skipped) state.data = data;
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    state.busy = false;
    if (state.root.isConnected) await load(state).catch(() => render(state));
  }
}

function scale(name, current, label) {
  return `<fieldset class="scale-field"><legend>${esc(label)}</legend><div class="scale" role="radiogroup">${[1, 2, 3, 4, 5].map((v) =>
    `<label><input type="radio" name="${name}" value="${v}" ${Number(current) === v ? "checked" : ""}><span>${v}</span></label>`).join("")}</div></fieldset>`;
}

function checkinSheet(state) {
  const p = state.data.panel, s = p.sleep;
  const body = openSheet("Check-in matinal", `<form id="bf-checkin" class="module-stack" novalidate>
    <p class="muted">Preencha o que quiser; campos em branco ficam como estão e podem ser preenchidos depois.</p>
    <div class="module-fields">
      ${field("Horas dormidas", `<input name="sleep_hours" type="number" min="0" max="20" step="0.25" inputmode="decimal" value="${s.hours ?? ""}">`)}
      ${field("Peso (kg)", `<input name="weight_kg" type="number" min="25.1" max="349" step="0.05" inputmode="decimal" value="${p.weight.today ? p.weight.last_kg : ""}">`)}
    </div>
    ${scale("sleep_quality", s.quality, "Qualidade do sono (1 a 5)")}
    ${scale("energy_level", s.energy, "Energia ao acordar (1 a 5)")}
    ${scale("soreness_level", s.soreness, "Dor ou desconforto muscular (1 = nenhum, 5 = forte)")}
    ${field("Observações", `<textarea name="notes" maxlength="250" rows="2" placeholder="Opcional">${esc(s.notes || "")}</textarea>`)}
    <p class="muted">Registro de ${esc(dateBr(p.day))}. As observações ficam só no app (não vão para a IA).</p>
    <div class="module-actions"><button class="btn btn-primary">Salvar</button></div></form>`);
  const form = body.querySelector("#bf-checkin");
  form.addEventListener("submit", action(null, async () => {
    const values = Object.fromEntries(new FormData(form));
    const payload = { log_date: p.day };
    for (const key of ["sleep_hours", "weight_kg"]) if (values[key] !== undefined && values[key] !== "") payload[key] = Number(values[key]);
    for (const key of ["sleep_quality", "energy_level", "soreness_level"]) if (values[key]) payload[key] = Number(values[key]);
    if ((values.notes || "") !== (s.notes || "")) payload.notes = values.notes || "";
    if (Object.keys(payload).length === 1) { showToast("Nada preenchido."); return; }
    state.data = await send(`${api}/checkin`, payload);
    closeSheet();
    showToast("Check-in salvo.");
    render(state);
    state.onRecord?.();
  }));
}

async function historySheet(state) {
  const { items } = await apiRequest(`${api}/history`);
  const body = openSheet("Histórico de briefings", items.length ? `<ul class="bf-history">${items.map((i) => `<li>
      <button type="button" class="bf-history-open" data-day="${esc(i.day)}"><b>${esc(dateBr(i.day))}</b>
      <small>${esc(i.status === "erro" ? "falhou" : i.status === "conservador" ? "versão conservadora" : "gerado")} às ${esc(time(i.generated_at))} · ${esc(i.model || "")}</small></button>
      <button type="button" class="btn-link bf-danger" data-del="${esc(i.day)}" aria-label="Excluir briefing de ${esc(dateBr(i.day))}">Excluir</button></li>`).join("")}</ul>`
    : `<p class="muted">Nenhum briefing guardado.</p>`);
  body.querySelectorAll("[data-day]").forEach((button) => button.addEventListener("click", action(button, async () => {
    const b = await apiRequest(`${api}/history/${button.dataset.day}`);
    const today = b.day === state.data.panel.day;
    openSheet(`Briefing de ${dateBr(b.day)}`, `${today ? "" : `<div class="alert-box highlight-adjust">Briefing de ${esc(dateBr(b.day))}, não é o de hoje.</div>`}
      <p class="muted">Gerado às ${esc(time(b.generated_at))} · ${esc(b.model || "")} · ${esc(b.prompt_version || "")}</p>
      ${b.status === "erro" ? `<p>Falhou: ${esc(b.error || "")}</p>` : `<div class="ai-md">${markdown(b.content)}</div>${sources(b.sources)}`}`);
  })));
  body.querySelectorAll("[data-del]").forEach((button) => button.addEventListener("click", action(button, async () => {
    if (!window.confirm(`Excluir o briefing de ${dateBr(button.dataset.del)}? Os registros do dia não são afetados.`)) return;
    await send(`${api}/history/${button.dataset.del}`, null, "DELETE");
    showToast("Briefing excluído.");
    await load(state);
    historySheet(state);
  })));
}

/** Monta o briefing num contêiner da tela inicial. `openModule(key)` abre o registro rápido existente.
 * Devolve o estado na hora (a carga é assíncrona); `reload()` relê o painel sem gerar de novo. */
export function mountBriefing(root, { openModule, onRecord } = {}) {
  const state = { root, data: null, busy: false, openModule, onRecord };
  state.reload = () => (state.data ? load(state).catch(() => {}) : Promise.resolve());
  root.innerHTML = `<section class="card bf-card"><p class="muted">Carregando o briefing do dia…</p></section>`;
  load(state).then(() => {
    const { settings, briefing: b, generating } = state.data;
    if (generating) generate(state, "manual");  // outra aba já está gerando: junta-se à mesma geração
    else if (settings.enabled && settings.auto && (!b || b.status === "erro")) generate(state, "auto");
  }).catch((err) => {
    root.innerHTML = `<section class="card bf-card"><div class="alert-box warning" role="alert">Briefing indisponível: ${esc(err.message)}</div></section>`;
  });
  return state;
}
