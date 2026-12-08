/**
 * Recuperação (Fase 9.4): sono, energia, fadiga, desconforto, treino x descanso, tendências e correlações pessoais,
 * todos calculados dos registros (sem IA), mais a análise da IA local sob demanda. Escalas preservadas: check-in de
 * 1 a 5 e desconforto de 0 a 10. Nada aqui altera treinos, dieta ou metas.
 */
import { apiRequest, showToast } from "../api.js";
import { action, dateBr, empty, esc, format, lineChart, localDay } from "./shared.js";
import { aiBlock, runAi } from "./workout_coach.js";

const api = "/api/recovery";
const n = (value, digits = 1) => (value === null || value === undefined ? "—" : format(value, digits));
const badge = (label, color) => `<span class="badge badge-${color}">${esc(label)}</span>`;
const DIR = { subiu: ["Subiu", "blue"], caiu: ["Caiu", "amber"], estavel: ["Estável", "muted"], dados_insuficientes: ["Dados insuficientes", "muted"] };
const CAT = { avaliacao_profissional: ["Procure avaliação profissional", "red"], atencao: ["Atenção", "amber"], desconforto_muscular: ["Desconforto muscular", "blue"] };
const CORR = { ok: ["Calculada", "blue"], amostra_insuficiente: ["Amostra insuficiente", "muted"], sem_variacao: ["Sem variação", "muted"] };
const LEVEL = { alta: "red", media: "amber", info: "muted" };
const DAY = { treino: "Treino", descanso: "Descanso", nao_realizado: "Previsto não realizado", sem_registro: "Sem registro", sem_treino: "Sem treino", previsto: "Previsto hoje" };
const hours = (h) => {
  if (h === null || h === undefined) return "—";
  const total = Math.round(h * 60);
  return `${Math.floor(total / 60)} h ${String(total % 60).padStart(2, "0")}`;
};

function scale(name, value, label, max = 5, min = 1) {
  const opts = [];
  for (let i = min; i <= max; i += 1) opts.push(`<label class="rc-pill"><input type="radio" name="${name}" value="${i}" ${Number(value) === i ? "checked" : ""}><span>${i}</span></label>`);
  return `<fieldset class="rc-scale"><legend>${esc(label)}</legend><div>${opts.join("")}</div></fieldset>`;
}

const num = (name, label, value, attrs) => `<label class="module-field"><span>${esc(label)}</span><input type="number" name="${name}" value="${value ?? ""}" ${attrs}></label>`;
const time = (name, label, value) => `<label class="module-field"><span>${esc(label)}</span><input type="time" name="${name}" value="${value ?? ""}"></label>`;

// ------------------------------------------------------------------------------ cards
function checkinCard(d) {
  const t = d.today || {};
  return `<section class="card nc-card" id="rc-checkin"><div class="card-header"><div><h2 class="card-title">Check-in de hoje</h2>
      <p class="card-subtitle">Tudo opcional · campos vazios não apagam o que já foi registrado</p></div></div>
    <form id="rc-form" class="rc-form">
      <div class="rc-grid">${time("bed_time", "Dormiu", t.bed_time)}${time("wake_time", "Acordou", t.wake_time)}
        ${num("sleep_hours", "Duração do sono (h)", t.sleep_source === "informada" ? t.sleep_h : "", 'min="0" max="20" step="0.25" placeholder="estimada se vazio"')}
        ${num("sleep_latency_min", "Para adormecer (min)", t.latency_min, 'min="0" max="300" step="5"')}
        ${num("awakenings", "Despertares", t.awakenings, 'min="0" max="30"')}${num("nap_minutes", "Cochilo (min)", t.nap_minutes, 'min="0" max="600" step="5"')}</div>
      <p class="bf-note" id="rc-inbed"></p>
      ${scale("sleep_quality", t.quality, "Qualidade do sono (1 a 5)")}${scale("wake_feeling", t.wake_feeling, "Sensação ao acordar (1 a 5)")}
      ${scale("energy_level", t.energy, "Energia pela manhã (1 a 5)")}${scale("fatigue_level", t.fatigue, "Fadiga (1 a 5)")}
      ${scale("soreness_level", t.soreness, "Dor muscular geral (1 a 5)")}
      <label class="module-field"><span>Observações do sono</span><input name="sleep_notes" maxlength="250" value="${esc(t.notes || "")}"></label>
      <div class="nc-actions"><button class="btn btn-primary" type="submit">Salvar check-in</button>
        <button type="button" class="btn-link" data-goto="rc-disc">Registrar desconforto</button></div>
    </form></section>`;
}

function dashboardCard(d, period) {
  const p = d.periods[period];
  const s = p.stats;
  const t = p.training;
  const c = p.completeness;
  const sd = (x) => (x.sd_min === null ? "" : ` ±${x.sd_min} min`);
  return `<section class="card nc-card"><div class="card-header"><div><h2 class="card-title">Recuperação</h2>
      <p class="card-subtitle">Calculado dos seus registros · sem IA · sem pontuação de recuperação</p></div>
      <div class="nc-chips" role="group" aria-label="Período">${[7, 14, 30].map((k) =>
        `<button type="button" class="btn ${k === period ? "btn-primary" : "btn-secondary"}" data-period="${k}">${k} d</button>`).join("")}</div></div>
    <div class="nc-stats">
      <div><small>Sono médio</small><b>${hours(s.sleep_h.mean)}</b><span>mediana ${hours(s.sleep_h.median)} · ${s.sleep_h.n} noite(s)${s.sleep_h_estimated_nights ? ` · ${s.sleep_h_estimated_nights} estimada(s)` : ""}</span></div>
      <div><small>Tempo na cama</small><b>${hours(s.time_in_bed_h.mean)}</b><span>${s.time_in_bed_h.n ? `${s.time_in_bed_h.n} noite(s) com horários` : "registre os horários"}</span></div>
      <div><small>Qualidade do sono</small><b>${n(s.quality.mean)} <i class="rc-unit">de 5</i></b><span>${s.quality.n} registro(s)</span></div>
      <div><small>Energia pela manhã</small><b>${n(s.energy.mean)} <i class="rc-unit">de 5</i></b><span>fadiga ${n(s.fatigue.mean)} de 5 (${s.fatigue.n} registro(s))</span></div>
      <div><small>Horários médios</small><b>${s.bed_time.mean || "—"} → ${s.wake_time.mean || "—"}</b><span>${s.bed_time.sd_min !== null ? `dormir${sd(s.bed_time)}` : "variação com 3+ registros"}${s.wake_time.sd_min !== null ? ` · acordar${sd(s.wake_time)}` : ""}</span></div>
      <div><small>Treino e descanso</small><b>${t.training_days} treino · ${t.rest_days} descanso</b><span>${t.work_sets} séries${t.rpe_avg !== null ? ` · RPE médio ${n(t.rpe_avg)}` : " · sem RPE"}${t.no_record ? ` · ${t.no_record} dia(s) sem registro` : ""}</span></div>
    </div>
    <p class="bf-note">Completude (${c.days} dias): ${c.checkins} check-in(s) · duração do sono ${c.sleep_duration} · horários ${c.sleep_times} · energia ${c.energy} · fadiga ${c.fatigue} · desconforto ${c.discomfort_days} dia(s) · alimentação completa ${c.nutrition_registered} · água ${c.water_days}.</p>
    <p class="bf-note">${esc(d.notes.join(" "))}</p></section>`;
}

function attentionCard(d) {
  return `<section class="card nc-card"><h2 class="card-title">Pontos de atenção e recomendações</h2>
    ${d.attention.length ? `<ul class="rc-list">${d.attention.map((a) => `<li>${badge(a.level === "alta" ? "Importante" : a.level === "media" ? "Atenção" : "Dados", LEVEL[a.level])}<span>${esc(a.text)}${a.tip ? `<small>${esc(a.tip)}</small>` : ""}</span></li>`).join("")}</ul>`
      : empty("Nenhum ponto de atenção nos registros dos últimos 7 dias.")}
    <p class="bf-note">Limiares simples e explícitos, sem diagnóstico. Sintomas persistentes ou fortes devem ser avaliados por um profissional de saúde.</p></section>`;
}

function sleepCard(d) {
  return `<section class="card nc-card"><h2 class="card-title">Histórico de sono</h2>
    ${d.history.length > 1 ? '<div class="chart-frame"><canvas id="rc-sleep" role="img" aria-label="Duração do sono e tempo na cama"></canvas></div>' : ""}
    <ul class="nc-meals">${d.history.slice(0, 10).map((x) => `<li><span><b>${esc(dateBr(x.date))}</b><small>${x.bed_time && x.wake_time ? `${esc(x.bed_time)} → ${esc(x.wake_time)} · na cama ${hours(x.time_in_bed_h)}` : "sem horários"}${x.latency_min !== null ? ` · ${x.latency_min} min para adormecer` : ""}${x.awakenings !== null ? ` · ${x.awakenings} despertar(es)` : ""}${x.nap_minutes ? ` · cochilo ${x.nap_minutes} min` : ""}</small>
      ${x.flags.filter((f) => !f.startsWith("estimada")).map((f) => `<small class="muted">${esc(f)}</small>`).join("")}${x.notes ? `<small class="muted">${esc(x.notes)}</small>` : ""}</span>
      <span class="nc-meal-side"><b>${hours(x.sleep_h)}</b><small>${x.sleep_source ? esc(x.sleep_source) : "sem duração"}${x.quality ? ` · qualidade ${x.quality} de 5` : ""}</small></span></li>`).join("") || `<li>${empty("Nenhum check-in nos últimos 30 dias.")}</li>`}</ul></section>`;
}

function energyCard(d) {
  return `<section class="card nc-card"><h2 class="card-title">Energia, fadiga e qualidade do sono</h2>
    ${d.history.length > 1 ? '<div class="chart-frame"><canvas id="rc-energy" role="img" aria-label="Energia, fadiga e qualidade (1 a 5)"></canvas></div>' : empty("Registre ao menos dois check-ins para ver o gráfico.")}
    <p class="bf-note">Escala de 1 a 5 em todas as linhas; dias sem registro ficam em branco.</p></section>`;
}

function calendarCard(d) {
  const cal = d.calendar.map((c) => `<span class="wc-day ${c.status}" title="${esc(dateBr(c.date))}: ${esc(DAY[c.status])}${c.sleep_h !== null && c.sleep_h !== undefined ? ` · sono ${hours(c.sleep_h)}` : ""}${c.energy ? ` · energia ${c.energy} de 5` : ""}"></span>`).join("");
  return `<section class="card nc-card"><h2 class="card-title">Treino e descanso · 28 dias</h2>
    <div class="wc-cal">${cal}</div>
    <p class="wc-legend">${["treino", "descanso", "nao_realizado", "sem_registro"].map((k) => `<span><i class="wc-day ${k}"></i>${DAY[k]}</span>`).join("")}</p>
    <p class="bf-note">Dia sem nenhum registro não é contado como descanso nem como treino perdido.</p></section>`;
}

function discomfortCard(d) {
  const disc = d.discomfort;
  return `<section class="card nc-card" id="rc-disc"><h2 class="card-title">Desconforto e dor</h2>
    <form id="rc-disc-form" class="rc-form">
      <div class="rc-grid">
        <label class="module-field"><span>Data</span><input type="date" name="log_date" value="${esc(d.day)}" max="${esc(d.day)}" required></label>
        <label class="module-field"><span>Região</span><select name="region" required>${d.regions.map((r) => `<option>${esc(r)}</option>`).join("")}</select></label>
        <label class="module-field"><span>Tipo</span><select name="kind">${Object.entries(d.kinds).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join("")}</select></label>
        <label class="module-field"><span>Impacto nas atividades</span><select name="impact">${Object.entries(d.impacts).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join("")}</select></label>
      </div>
      <label class="module-field"><span>Intensidade (0 a 10): <b id="rc-int-val">3</b></span><input type="range" name="intensity" min="0" max="10" value="3"></label>
      <label class="module-field"><span>Observações</span><input name="notes" maxlength="250"></label>
      <div class="nc-actions"><button class="btn btn-secondary" type="submit">Registrar desconforto</button></div>
    </form>
    <ul class="rc-list">${disc.regions.map((r) => `<li>${badge(CAT[r.category][0], CAT[r.category][1])}<span><b>${esc(r.region)}</b> · ${r.days} dia(s) · última ${r.last_intensity} de 10 (${esc(dateBr(r.last))}) · ${esc(r.last_kind_label)} · ${esc(r.last_impact_label)}
      <small>${esc(r.text)}</small></span></li>`).join("") || `<li>${empty("Nenhum desconforto registrado nos últimos 21 dias.")}</li>`}</ul>
    ${disc.logs.length ? `<details class="bf-sources"><summary>Registros (${disc.logs.length})</summary><ul class="nc-meals">${disc.logs.map((l) => `<li><span><b>${esc(dateBr(l.log_date))} · ${esc(l.region)}</b><small>${esc(d.kinds[l.kind] || l.kind)} · ${l.intensity} de 10 · ${esc(d.impacts[l.impact] || l.impact)}${l.notes ? ` · ${esc(l.notes)}` : ""}</small></span>
      <span class="nc-meal-side"><button type="button" class="btn-link" data-del="${l.id}">Excluir</button></span></li>`).join("")}</ul></details>` : ""}
    ${d.pains.length ? `<p class="bf-note">Também considerados: ${esc(d.pains.map((p) => `${p.source}: ${p.text}`).join(" · "))}</p>` : ""}
    <p class="bf-note">Desconforto muscular depois do treino é comum. Dor aguda, formigamento, inchaço, intensidade 7 ou mais, impedimento ou persistência merecem avaliação profissional. O app não diagnostica, e o Workout Coach não sugere aumento de carga para músculos de uma região com desconforto registrado.</p></section>`;
}

function trendsCard(d, period) {
  return `<section class="card nc-card"><div class="card-header"><div><h2 class="card-title">Tendências</h2>
      <p class="card-subtitle">Últimos ${period} dias x ${period} dias anteriores (mínimo 3 registros em cada)</p></div></div>
    <ul class="nc-meals">${d.trends[period].map((t) => `<li><span><b>${esc(t.label)}</b><small>${n(t.mean, 2)} agora (${t.n}) · ${n(t.previous_mean, 2)} antes (${t.n_previous})</small></span>
      <span class="nc-meal-side">${badge(DIR[t.direction][0], DIR[t.direction][1])}</span></li>`).join("")}</ul>
    <p class="bf-note">Mostra só a direção dos números registrados; não indica causa.</p></section>`;
}

function correlationsCard(c) {
  return `<section class="card nc-card"><div class="card-header"><div><h2 class="card-title">Correlações pessoais</h2>
      <p class="card-subtitle">${esc(dateBr(c.first))} a ${esc(dateBr(c.last))} · Spearman · mínimo ${c.min_pairs} dias pareados</p></div></div>
    <ul class="rc-list">${c.items.map((x) => `<li>${badge(CORR[x.status][0], CORR[x.status][1])}<span><b>${esc(x.label)}</b>${x.rho !== null ? ` · ρ ${n(x.rho, 2)} (${esc(x.strength)})` : ""}
      <small>${esc(x.text)}</small><small class="muted">${x.n} par(es) · ${x.missing} dia(s) com só uma das medidas · ${esc(x.x)} × ${esc(x.y)}</small></span></li>`).join("")}</ul>
    <p class="bf-note">${esc(c.notes.join(" "))}</p></section>`;
}

// ------------------------------------------------------------------------------ view
export async function renderRecoveryView(root) {
  const [first, firstCorr] = await Promise.all([apiRequest(`${api}/dashboard`), apiRequest(`${api}/correlations`)]);
  const state = first;
  let corr = firstCorr;
  let period = 7;
  const reload = async () => {
    const [d, c] = await Promise.all([apiRequest(`${api}/dashboard`), apiRequest(`${api}/correlations`)]);
    Object.assign(state, d);
    corr = c;
    paint();
  };
  const charts = () => {
    const h = [...state.dashboard.history].reverse();
    const labels = h.map((x) => dateBr(x.date));
    lineChart(root.querySelector("#rc-sleep"), labels, [
      ["Duração do sono", "--accent-blue", h.map((x) => x.sleep_h)],
      ["Tempo na cama", "--accent-primary", h.map((x) => x.time_in_bed_h)],
    ], "h");
    lineChart(root.querySelector("#rc-energy"), labels, [
      ["Energia", "--accent-primary", h.map((x) => x.energy)],
      ["Qualidade do sono", "--accent-blue", h.map((x) => x.quality)],
      ["Fadiga", "--accent-amber", h.map((x) => x.fatigue)],
    ], "");
  };
  const paint = () => {
    root.querySelectorAll("canvas").forEach((c) => window.Chart?.getChart(c)?.destroy());
    const d = state.dashboard;
    root.innerHTML = `<div class="module-grid rc-page"><div class="module-stack">${checkinCard(d)}${dashboardCard(d, period)}${attentionCard(d)}
        <section class="card nc-card"><h2 class="card-title">Análise da IA</h2><div class="bf-ai">${aiBlock(state, "Analisar minha recuperação")}</div></section>
        ${correlationsCard(corr)}</div>
      <div class="module-stack">${sleepCard(d)}${energyCard(d)}${discomfortCard(d)}${calendarCard(d)}${trendsCard(d, period)}</div></div>`;
    charts();
    root.querySelectorAll("[data-period]").forEach((b) => b.addEventListener("click", () => { period = Number(b.dataset.period); paint(); }));
    root.querySelectorAll("[data-goto]").forEach((b) => b.addEventListener("click", () => root.querySelector(`#${b.dataset.goto}`)?.scrollIntoView({ behavior: "smooth" })));
    const form = root.querySelector("#rc-form");
    const inBed = () => {
      const out = root.querySelector("#rc-inbed");
      const bed = form.bed_time.value;
      const wake = form.wake_time.value;
      if (!bed || !wake) { out.textContent = "Informe quando dormiu e acordou para calcular o tempo na cama (passa da meia-noite sem problema)."; return; }
      const toMin = (v) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
      const diff = (toMin(wake) - toMin(bed) + 1440) % 1440;
      const lat = Number(form.sleep_latency_min.value || 0);
      out.textContent = `Tempo na cama: ${hours(diff / 60)}${form.sleep_hours.value ? "" : ` · duração estimada ${hours(Math.max(diff - lat, 0) / 60)} (despertares não descontados)`}.`;
    };
    ["bed_time", "wake_time", "sleep_latency_min", "sleep_hours"].forEach((k) => form[k].addEventListener("input", inBed));
    inBed();
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const body = { log_date: localDay() };
      for (const [k, v] of new FormData(form)) {
        if (v === "") continue;
        body[k] = ["bed_time", "wake_time", "sleep_notes"].includes(k) ? v : Number(v);
      }
      const button = form.querySelector("[type=submit]");
      action(button, async () => {
        await apiRequest(`${api}/checkin`, { method: "POST", body });
        showToast("Check-in salvo.");
        await reload();
      })();
    });
    const disc = root.querySelector("#rc-disc-form");
    disc.intensity.addEventListener("input", () => { root.querySelector("#rc-int-val").textContent = disc.intensity.value; });
    disc.addEventListener("submit", (event) => {
      event.preventDefault();
      const body = Object.fromEntries(new FormData(disc));
      body.intensity = Number(body.intensity);
      action(disc.querySelector("[type=submit]"), async () => {
        await apiRequest(`${api}/discomfort`, { method: "POST", body });
        showToast("Desconforto registrado.");
        await reload();
      })();
    });
    root.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", action(b, async () => {
      if (!window.confirm("Excluir este registro de desconforto?")) return;
      await apiRequest(`${api}/discomfort/${b.dataset.del}`, { method: "DELETE" });
      await reload();
    })));
    const ai = root.querySelector("[data-wc-ai]");
    ai?.addEventListener("click", action(ai, () => runAi(`${api}/analysis`, state, () => root.isConnected && paint())));
  };
  paint();
}

/** Resumo para o Workout Coach (mesmos registros, sem inferência). */
export async function recoverySummaryCard() {
  const s = await apiRequest(`${api}/summary`);
  const last = s.last_night;
  return `<section class="card nc-card"><div class="card-header"><div><h2 class="card-title">Recuperação registrada</h2>
      <p class="card-subtitle">Check-ins e desconfortos · sem IA</p></div><a class="btn-link" href="#recuperacao">Abrir</a></div>
    <div class="nc-stats">
      <div><small>Última noite</small><b>${last ? hours(last.sleep_h) : "—"}</b><span>${last ? `${last.sleep_source || "sem duração"}${last.quality ? ` · qualidade ${last.quality} de 5` : ""}` : "sem check-in hoje"}</span></div>
      <div><small>Sono 7 dias</small><b>${hours(s.sleep_mean_7d)}</b><span>${s.nights_7d} noite(s) · energia ${n(s.energy_mean_7d)} de 5</span></div>
    </div>
    ${s.active_discomfort.length ? `<ul class="rc-list">${s.active_discomfort.map((x) => `<li>${badge(CAT[x.category][0], CAT[x.category][1])}<span><b>${esc(x.region)}</b> · ${x.intensity} de 10<small>${esc(x.text)}</small></span></li>`).join("")}</ul>` : `<p class="bf-note">Nenhum desconforto registrado nos últimos 7 dias.</p>`}</section>`;
}
