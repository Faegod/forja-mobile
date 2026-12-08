/**
 * Alimentação › Coach (Fase 9.2): painel nutricional determinístico, análise da IA sob demanda,
 * sugestões do plano (e combinações escolhidas pela IA), substituições e tendências.
 * Nada é registrado aqui: o editor de refeição existente abre com a sugestão e só grava ao tocar em "Registrar".
 */
import { apiRequest, showToast } from "../api.js";
import { openSheet } from "../sheet.js";
import { markdown } from "./ai.js";
import { editor, toDraft, openMealFlow } from "./meals.js";
import { action, dateBr, empty, esc, field, format, localDay, localTime, rings } from "./shared.js";

const api = "/api/nutrition-coach";
const AI_TIMEOUT_MS = 300_000;
const STATUS = { em_andamento: ["Em andamento", "blue"], registrado: ["Registrado", "emerald"],
  incompleto: ["Registro incompleto", "amber"], sem_registro: ["Sem registro", "muted"] };
const MEALS = [["cafe_da_manha", "Café da manhã"], ["almoco", "Almoço"], ["lanche", "Lanche"], ["jantar", "Jantar"]];
const MACROS = [["kcal", "kcal", ""], ["protein_g", "Proteína", "g"], ["carbs_g", "Carbo", "g"], ["fat_g", "Gordura", "g"]];
const n = (value, digits = 0) => (value === null || value === undefined ? "—" : format(value, digits));
const badge = ([label, color]) => `<span class="badge badge-${color}">${esc(label)}</span>`;
const hhmm = (iso) => (iso ? String(iso).slice(11, 16) : "");

function macroLine(t) {
  return `${n(t.kcal)} kcal · ${n(t.protein_g)} g prot · ${n(t.carbs_g)} g carbo · ${n(t.fat_g)} g gord`;
}

function restrictionNote(r) {
  if (!r) return "";
  const parts = [];
  if (r.strict.length) parts.push(`Restrições conferidas: ${r.strict.map(esc).join(" · ")}`);
  if (r.notice) parts.push(esc(r.notice));
  return parts.length ? `<div class="alert-box highlight-adjust nc-restrict">${parts.join("<br>")}</div>` : "";
}

// ------------------------------------------------------------------------------ painel
function dashboardCard(d) {
  const over = Object.entries(d.exceeded);
  const w = d.weight;
  return `<section class="card nc-card"><div class="card-header"><div><h2 class="card-title">Hoje</h2>
      <p class="card-subtitle">${esc(dateBr(d.day))} · ${d.meals_logged} de ${d.meals_planned || "—"} refeições do plano registradas</p></div>
      ${badge(STATUS[d.status] || [d.status, "muted"])}</div>
    ${rings({ totals: { ...d.totals, water_ml: d.hydration.today_ml }, targets: { ...d.targets, water_ml: d.hydration.target_ml } })}
    <div class="nc-stats">
      <div><small>Restante até a meta</small><b>${n(d.remaining.kcal)} kcal · ${n(d.remaining.protein_g)} g prot</b></div>
      <div><small>Proteína por kg</small><b>${d.protein_per_kg === null ? "peso desconhecido" : `${n(d.protein_per_kg, 2)} de ${n(d.protein_target_per_kg, 2)} g/kg`}</b>
        <span>${w.kg ? `${w.source === "pesagem" ? "última pesagem" : "peso do cadastro (sem pesagem recente)"}: ${n(w.kg, 1)} kg` : ""}</span></div>
      <div><small>Água</small><b>${n(d.hydration.today_ml)} / ${n(d.hydration.target_ml)} mL</b>
        <span>${d.hydration.avg7_ml ? `média ${n(d.hydration.avg7_ml)} mL em ${d.hydration.days_with_records_7d} dia(s) com registro` : "sem registros nos últimos 7 dias"}</span></div>
    </div>
    ${over.length ? `<p class="nc-over">Acima da meta: ${over.map(([k, v]) => `${esc(MACROS.find((m) => m[0] === k)?.[1] || k)} +${n(v)}`).join(" · ")}</p>` : ""}
    <p class="bf-note">${esc(d.notes[0])} ${d.status !== "registrado" ? esc(d.notes[1]) : ""}</p>
    ${(d.supplements || []).length ? `<p class="bf-note">Suplementos registrados hoje: ${d.supplements.map((s) => `${esc(s.name)} (${n(s.quantity)} ${esc(s.unit)}${s.macros ? (s.counted_in_meals ? ", já nas calorias do dia" : ", calorias não lançadas na alimentação") : ""})`).join(" · ")}. <a class="btn-link" href="#habitos">Suplementação</a></p>` : ""}
    <div class="nc-actions"><button type="button" class="btn btn-primary" data-nc="log">Registrar refeição</button>
      <button type="button" class="btn btn-secondary" data-nc="diary">Diário e água</button></div>
  </section>`;
}

function mealsCard(d) {
  const plan = d.remaining_plan;
  const next = new Map((plan.slots || []).map((s) => [s.slot_id, s]));
  return `<section class="card nc-card"><h2 class="card-title">Refeições do plano</h2>
    <ul class="nc-meals">${d.distribution.map((s) => {
      const alloc = next.get(s.slot_id);
      const state = s.status === "registrada" ? badge(["Consumida", "emerald"]) : s.status === "pendente" ? badge(["Planejada", "blue"]) : badge(["Sem registro", "muted"]);
      return `<li><span><b>${esc(s.plan_time)} · ${esc(s.name)}</b>
        <small>${s.status === "registrada" ? `${n(s.kcal)} kcal · ${n(s.protein_g)} g prot registrados`
          : alloc ? `Sugestão para fechar o dia: ~${n(alloc.suggested_kcal)} kcal · ${n(alloc.suggested_protein_g)} g prot (meta da refeição ${n(s.kcal_target)} kcal)`
          : `Meta da refeição ${n(s.kcal_target)} kcal`}</small></span>
        <span class="nc-meal-side">${state}${s.status !== "registrada" ? `<button type="button" class="btn-link" data-suggest="${s.slot_id}">Sugestões</button>` : ""}</span></li>`;
    }).join("") || `<li>${empty("Nenhuma refeição no plano. Cadastre em Alimentação › Plano.")}</li>`}</ul>
    ${plan.note ? `<p class="bf-note ${plan.capped ? "nc-warn" : ""}">${esc(plan.note)}</p>` : ""}
  </section>`;
}

function analysisCard(state) {
  const a = state.analysis;
  let body;
  if (state.generating) {
    body = `<div class="bf-ai is-loading" aria-live="polite"><span class="bf-spinner" aria-hidden="true"></span>Analisando com o modelo local… o painel já está atualizado.</div>`;
  } else if (!a) {
    body = `<p class="bf-note">Nenhuma análise hoje. A análise usa seus registros, metas, plano, preferências, restrições e a biblioteca científica.</p>
      <button type="button" class="btn btn-primary" data-nc="analyze">Analisar meu dia</button>`;
  } else if (a.status === "erro") {
    body = `<div class="alert-box warning" role="alert">Não foi possível gerar a análise às ${esc(hhmm(a.generated_at))} (modelo local indisponível). O painel continua válido.</div>
      <button type="button" class="btn btn-secondary" data-nc="analyze">Tentar de novo</button>`;
  } else {
    const chip = a.stale ? badge(["Desatualizada: registros, metas, peso, restrições ou plano mudaram", "amber"])
      : a.status === "conservador" ? badge(["Versão conservadora (validador)", "blue"]) : badge(["Atual", "emerald"]);
    const sources = a.payload.sources || [];
    body = `<div class="bf-ai-head">${chip}<small>Análise às ${esc(hhmm(a.generated_at))} · ${esc(a.model)}${a.latency_s ? ` · ${n(a.latency_s)} s` : ""}</small></div>
      <div class="bf-text ai-md">${markdown(a.payload.content || "")}</div>
      ${sources.length ? `<details class="bf-sources"><summary>Fontes científicas (${sources.length})</summary><ol>${sources.map((s) =>
        `<li><b>[${esc(s.id)}]</b> ${esc(s.title || "")}${s.authors ? ` — ${esc(s.authors)}` : ""}${s.year ? ` (${esc(s.year)})` : ""}</li>`).join("")}</ol></details>` : ""}
      <p class="bf-disclaimer">Gerada pela IA local e conferida pelo validador. Sugestões não alteram metas, dieta nem o plano.</p>
      <button type="button" class="btn btn-${a.stale ? "primary" : "secondary"}" data-nc="analyze">${a.stale ? "Atualizar análise" : "Regenerar"}</button>`;
  }
  return `<section class="card nc-card"><h2 class="card-title">Análise da IA</h2><div class="bf-ai">${body}</div></section>`;
}

function suggestCard() {
  return `<section class="card nc-card"><h2 class="card-title">Sugestões de refeição</h2>
    <p class="bf-note">Opções do seu plano, conferidas contra restrições e alergias. Planejadas — só viram consumo quando você registrar.</p>
    <div class="nc-chips">${MEALS.map(([key, label]) => `<button type="button" class="btn btn-secondary" data-meal="${key}">${esc(label)}</button>`).join("")}</div>
    <h3 class="module-heading">Substituir um alimento</h3>
    <form id="nc-sub" class="module-row">${field("Alimento", '<input name="q" placeholder="Ex.: frango, arroz" autocomplete="off">')}
      ${field("Gramas", '<input name="g" type="number" min="1" max="1000" value="100" inputmode="decimal">')}
      <button class="btn btn-secondary">Buscar</button></form><div id="nc-sub-results"></div>
  </section>`;
}

function trendsCard(d, trends) {
  const max = Math.max(d.targets.kcal || 0, ...trends.days.map((x) => x.kcal || 0)) || 1;
  return `<section class="card nc-card"><h2 class="card-title">Tendências</h2>
    <ul class="nc-avg">${["7", "14", "30"].map((k) => { const a = d.averages[k]; return `<li><b>${k} dias</b><span>${a.averages
      ? `${macroLine(a.averages)}${a.protein_per_kg ? ` · ${n(a.protein_per_kg, 2)} g/kg` : ""}` : "Sem dias com registro completo"}</span>
      <small>${a.registered_days} completo(s) · ${a.incomplete_days} incompleto(s) · ${a.empty_days} sem registro</small></li>`; }).join("")}</ul>
    <div class="nc-bars" role="img" aria-label="Energia registrada por dia nos últimos 30 dias" style="--goal:${Math.round((d.targets.kcal || 0) / max * 100)}%">${trends.days.map((x) => `<span class="nc-bar ${x.status}"
      title="${esc(dateBr(x.day))}: ${x.kcal === null ? "sem registro" : `${n(x.kcal)} kcal (${(STATUS[x.status] || [x.status])[0].toLowerCase()})`}"
      style="--h:${x.kcal === null ? 4 : Math.max(4, Math.round(x.kcal / max * 100))}%"></span>`).join("")}</div>
    <p class="bf-note">Barras cheias: dias completos · claras: incompletos · tracejadas: sem registro (não é zero). Linha: meta de ${n(d.targets.kcal)} kcal.</p>
    <p class="bf-note">Peso: ${d.weight.kg ? `${n(d.weight.kg, 1)} kg${d.weight.change_vs_prev7_kg !== null ? ` · ${d.weight.change_vs_prev7_kg > 0 ? "+" : ""}${n(d.weight.change_vs_prev7_kg, 2)} kg vs semana anterior` : " · sem pesagens suficientes para tendência"}` : "desconhecido"}</p>
  </section>`;
}

// ------------------------------------------------------------------------------ sugestões e substituições
function optionHtml(o, index) {
  return `<li class="nc-option"><div><b>${esc(o.title)}</b>${o.source === "ia" ? ' <span class="badge badge-purple">IA escolheu, app calculou</span>' : ' <span class="badge badge-muted">Plano</span>'}
    <small>${macroLine(o.totals)}</small>
    <small class="option-items">${o.items.map((i) => `${esc(i.food_name)} ${n(i.quantity, 1)} ${esc(i.unit_label)}${i.is_estimated ? "*" : ""}`).join(", ")}</small>
    ${o.reason ? `<small><i>${esc(o.reason)}</i></small>` : ""}</div>
    <div class="nc-option-actions"><button type="button" class="btn btn-secondary" data-use="${index}">Ajustar e registrar</button></div></li>`;
}

function openEditor(option, slotId, ctx) {
  const slot = ctx.dashboard.distribution.find((s) => s.slot_id === slotId);
  editor({ mode: "entry", day: ctx.day, done: ctx.done, slot: slot ? { id: slot.slot_id, name: slot.name, kcal_target: slot.kcal_target } : null,
    optionId: option.option_id ?? null, kind: option.option_id ? "plano" : "personalizada", title: option.title,
    time: localTime(), items: toDraft(option.items) });
}

async function suggestionsSheet(ctx, query) {
  const params = query.slot_id ? `slot_id=${query.slot_id}` : `meal_type=${query.meal_type}`;
  const data = await apiRequest(`${api}/suggestions?${params}&time=${localTime()}`);
  let ai = null;
  const render = () => {
    const options = [...(ai?.payload?.options || []), ...data.options];
    const body = openSheet(`Sugestões · ${data.label}`, `
      ${data.target_kcal ? `<p class="muted">Alvo desta refeição: ~${n(data.target_kcal)} kcal${data.target_protein_g ? ` · ${n(data.target_protein_g)} g de proteína` : ""} (sem compensar o dia inteiro).</p>` : ""}
      ${restrictionNote(data.restrictions)}
      ${data.hidden ? `<p class="bf-note">${data.hidden} opção(ões) do plano ocultada(s): ${esc(data.hidden_reasons.join("; "))}.</p>` : ""}
      <ul class="nc-options">${options.map(optionHtml).join("") || `<li>${empty("Nenhuma opção compatível no plano para esta refeição.")}</li>`}</ul>
      ${ai?.status === "erro" ? `<div class="alert-box warning">IA indisponível: ${esc(ai.error || "")}. As opções do plano continuam válidas.</div>` : ""}
      ${ai?.payload?.rejected?.length ? `<p class="bf-note">${ai.payload.rejected.length} combinação(ões) da IA descartada(s) pela verificação (alimento fora do catálogo, restrito, quantidade inválida ou energia excessiva).</p>` : ""}
      <p class="bf-note">${esc(data.note)} * quantidade estimada (peso da unidade não cadastrado).</p>
      <div class="module-actions"><button type="button" class="btn btn-secondary" data-ai>${ai ? "Gerar outras combinações com IA" : "Combinar alimentos com IA"}</button></div>`);
    body.querySelectorAll("[data-use]").forEach((button) => button.addEventListener("click", () =>
      openEditor(options[Number(button.dataset.use)], query.slot_id ? Number(query.slot_id) : null, ctx)));
    const aiButton = body.querySelector("[data-ai]");
    aiButton.addEventListener("click", action(aiButton, async () => {
      aiButton.textContent = "Combinando… (modelo local)";
      const result = await apiRequest(`${api}/suggestions/ai`, { method: "POST", timeoutMs: AI_TIMEOUT_MS,
        body: { slot_id: query.slot_id ? Number(query.slot_id) : null, meal_type: query.meal_type || null, force: !!ai, time: localTime() } });
      ai = result.ai;
      render();
    }));
  };
  render();
}

async function substitutesSheet(foodId, grams, ctx) {
  const data = await apiRequest(`${api}/substitutes?food_id=${foodId}&quantity=${grams}`);
  const b = data.base;
  const delta = (v, unit = "g") => `<span class="${Math.abs(v) < 0.5 ? "" : v > 0 ? "nc-up" : "nc-down"}">${v > 0 ? "+" : ""}${n(v, 1)}${unit}</span>`;
  const body = openSheet(`Substituir ${b.food_name}`, `<p class="muted">${n(b.grams)} g: ${macroLine(b)}</p>
    ${restrictionNote(data.restrictions)}
    <ul class="nc-options">${data.alternatives.map((a, index) => `<li class="nc-option"><div>
      <b>${esc(a.food_name)}</b> ${a.equivalent ? badge(["Semelhante", "emerald"]) : badge(["Diferenças relevantes", "amber"])}${a.in_plan ? " " + badge(["No seu plano", "blue"]) : ""}
      <small>${n(a.grams)} g · ${macroLine(a)}</small>
      <small>Diferença: ${delta(a.difference.kcal, " kcal")} · prot ${delta(a.difference.protein_g)} · carbo ${delta(a.difference.carbs_g)} · gord ${delta(a.difference.fat_g)}</small>
      ${a.disliked.length ? `<small>Você registrou que prefere evitar: ${esc(a.disliked.join(", "))}</small>` : ""}</div>
      <div class="nc-option-actions"><button type="button" class="btn btn-secondary" data-pick="${index}">Usar e registrar</button></div></li>`).join("")
      || `<li>${empty("Nenhuma alternativa compatível na mesma categoria.")}</li>`}</ul>
    ${data.hidden ? `<p class="bf-note">${data.hidden} alimento(s) da categoria ocultado(s) pelas restrições registradas.</p>` : ""}
    <p class="bf-note">${esc(data.note)}</p>`);
  body.querySelectorAll("[data-pick]").forEach((button) => button.addEventListener("click", action(button, async () => {
    const alt = data.alternatives[Number(button.dataset.pick)];
    const calc = await apiRequest(`${api}/calculate`, { method: "POST", body: { items: [{ food_id: alt.food_id, quantity: alt.grams, unit: "g" }] } });
    editor({ mode: "entry", day: ctx.day, done: ctx.done, slot: null, kind: "personalizada", title: `Substituição: ${alt.food_name}`,
      time: localTime(), items: toDraft(calc.items) });
  })));
}

// ------------------------------------------------------------------------------ aba
export async function nutritionCoachTab(box, redraw, navigate) {
  const [first, trends] = await Promise.all([apiRequest(`${api}/dashboard?time=${localTime()}`), apiRequest(`${api}/trends?days=30`)]);
  const state = { ...first };
  const ctx = { day: localDay(), done: async () => { await redraw(); }, dashboard: first.dashboard };
  const paint = () => {
    const d = state.dashboard;
    ctx.dashboard = d;
    box.innerHTML = `<div class="module-grid"><div class="module-stack">${dashboardCard(d)}${mealsCard(d)}${analysisCard(state)}</div>
      <div class="module-stack">${restrictionNote(d.restrictions)}${suggestCard()}${trendsCard(d, trends)}</div></div>`;
    box.querySelector('[data-nc="log"]').addEventListener("click", () => openMealFlow({ onDone: redraw }));
    box.querySelector('[data-nc="diary"]').addEventListener("click", () => navigate("nutrition"));
    const analyze = box.querySelector('[data-nc="analyze"]');
    analyze?.addEventListener("click", action(analyze, async () => {
      const force = !!state.analysis && !state.analysis.stale && state.analysis.status !== "erro";
      state.generating = true;
      paint();
      try {
        const result = await apiRequest(`${api}/analysis`, { method: "POST", timeoutMs: AI_TIMEOUT_MS, body: { force, time: localTime() } });
        Object.assign(state, { dashboard: result.dashboard, analysis: result.analysis });
        if (result.reused) showToast("Análise reaproveitada: os dados não mudaram.");
      } catch (err) {
        showToast(err.message, "error");
      } finally {
        state.generating = false;
        if (box.isConnected) paint();
      }
    }));
    box.querySelectorAll("[data-suggest]").forEach((button) => button.addEventListener("click", action(button, () =>
      suggestionsSheet(ctx, { slot_id: button.dataset.suggest }))));
    box.querySelectorAll("[data-meal]").forEach((button) => button.addEventListener("click", action(button, () => {
      const slot = d.distribution.find((s) => s.meal_type === button.dataset.meal && s.status !== "registrada")
        || d.distribution.find((s) => s.meal_type === button.dataset.meal);
      return suggestionsSheet(ctx, slot ? { slot_id: slot.slot_id } : { meal_type: button.dataset.meal });
    })));
    const form = box.querySelector("#nc-sub");
    form.addEventListener("submit", action(null, async () => {
      const q = form.elements.q.value.trim();
      const grams = Number(form.elements.g.value) || 100;
      if (q.length < 2) throw new Error("Digite pelo menos 2 letras.");
      const foods = (await apiRequest(`/api/nutrition/foods?q=${encodeURIComponent(q)}`)).slice(0, 6);
      const list = box.querySelector("#nc-sub-results");
      list.innerHTML = foods.length ? `<ul class="entry-list">${foods.map((f) => `<li><span><b>${esc(f.name)}</b><small>${esc(f.category || "")}</small></span>
        <button type="button" class="btn btn-secondary" data-sub="${f.id}">Alternativas</button></li>`).join("")}</ul>` : empty("Nenhum alimento encontrado.");
      list.querySelectorAll("[data-sub]").forEach((button) => button.addEventListener("click", action(button, () =>
        substitutesSheet(Number(button.dataset.sub), grams, ctx))));
    }));
  };
  paint();
}
