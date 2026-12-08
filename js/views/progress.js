import { apiRequest, apiUpload, showToast } from "../api.js";
import { action, bind, btn, card, dateBr, empty, esc, field, format, lineChart, localDay, opt, rings, send, submit } from "./shared.js";

const api = "/api/progress";
const dayInput = (name = "log_date") => `<input type="date" name="${name}" value="${localDay()}" required>`;
const noteInput = (max = 250) => `<textarea name="notes" maxlength="${max}" rows="2"></textarea>`;
const measurementFields = {
  chest_cm: ["Peito",30,250], waist_cm: ["Cintura",30,250], abdomen_cm: ["Abdômen",30,250],
  hip_cm: ["Quadril",30,250], arm_right_cm: ["Braço direito",15,90], arm_left_cm: ["Braço esquerdo",15,90],
  thigh_right_cm: ["Coxa direita",25,130], thigh_left_cm: ["Coxa esquerda",25,130],
  calf_cm: ["Panturrilha",20,80], shoulders_cm: ["Ombros",50,220], body_fat_pct: ["Gordura corporal",2,65],
};
const checkinFields = { sleep_quality: "Qualidade do sono", energy_level: "Energia", soreness_level: "Desconforto muscular", appetite_level: "Apetite" };
const lastDate = (day) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;

function weightChart(canvas, series) {
  lineChart(canvas, series.map((entry) => lastDate(entry.log_date)), [
    ["Peso", "--accent-primary", series.map((entry) => entry.weight_kg)],
    ["Média de 7 dias", "--text-secondary", series.map((entry) => entry.moving_avg_7d)],
    ["Tendência", "--accent-blue", series.map((entry) => entry.trend_line)],
  ], "kg");
}

function volumeRows(volumes) {
  const active = volumes.filter((row) => row.sets);
  return active.length ? active.map((row) => `<div class="volume-row"><span>${esc(row.muscle)}</span>
    <progress value="${row.sets}" max="${Math.max(row.sets, 20)}" aria-label="${esc(row.muscle)}"></progress>
    <small>${row.sets} séries · ${row.frequency_days} dia(s)</small></div>`).join("") : empty("Os grupos aparecem após o primeiro treino.");
}

function bodyMap(volumes) {
  const sets = Object.fromEntries(volumes.map((entry) => [entry.muscle, entry.sets]));
  const region = (muscle, path) => `<path class="body-zone ${sets[muscle] ? "worked" : ""} ${sets[muscle] >= 10 ? "strong" : ""}"
    d="${path}"><title>${muscle} · ${sets[muscle] || 0} séries</title></path>`;
  return `<div class="body-map">
    <svg viewBox="0 0 288 185" role="img" aria-label="Mapa muscular frontal e posterior com destaque de séries registradas">
      <g transform="translate(13,1)"><circle class="body-head" cx="58" cy="17" r="11"/>
      ${region("Ombros","M36 31 19 39 15 56 30 59 40 44Z M80 31 97 39 101 56 86 59 76 44Z")}
      ${region("Peito","M40 34 76 34 84 51 78 65 39 65 32 51Z")}
      ${region("Bíceps","M15 59 30 61 26 80 10 80Z M86 61 101 59 106 80 90 80Z")}
      ${region("Antebraço","M10 82 25 82 18 103 7 110 4 103Z M91 82 106 82 112 103 109 110 98 103Z")}
      ${region("Abdômen","M39 67 77 67 80 91 71 106 45 106 36 91Z")}
      ${region("Quadríceps","M36 94 56 107 54 135 49 145 33 145 28 127Z M80 94 60 107 62 135 67 145 83 145 88 127Z")}
      ${region("Panturrilhas","M34 147 49 147 48 165 40 176 31 176Z M67 147 82 147 85 176 76 176 68 165Z")}</g>
      <g transform="translate(156,1)"><circle class="body-head" cx="58" cy="17" r="11"/>
      ${region("Ombros","M36 31 19 39 15 56 30 59 40 44Z M80 31 97 39 101 56 86 59 76 44Z")}
      ${region("Trapézio","M47 28 69 28 79 35 58 53 37 35Z")}
      ${region("Costas","M37 38 58 56 79 38 85 52 74 79 43 79 31 52Z")}
      ${region("Tríceps","M15 59 30 61 26 80 10 80Z M86 61 101 59 106 80 90 80Z")}
      ${region("Antebraço","M10 82 25 82 18 103 7 110 4 103Z M91 82 106 82 112 103 109 110 98 103Z")}
      ${region("Lombar","M43 81 74 81 79 94 38 94Z")}
      ${region("Glúteos","M38 96 78 96 87 112 76 119 58 112 40 119 29 112Z")}
      ${region("Posterior de Coxa","M29 115 40 121 56 115 54 135 49 145 33 145 28 127Z M87 115 76 121 60 115 62 135 67 145 83 145 88 127Z")}
      ${region("Panturrilhas","M34 147 49 147 48 165 40 176 31 176Z M67 147 82 147 85 176 76 176 68 165Z")}</g>
    </svg><p class="muted">Frente e costas · tons mais fortes indicam 10 ou mais séries.</p></div>`;
}

function heatmap(days) {
  return `<div class="heatmap" role="group" aria-label="Consistência nas últimas 12 semanas">${days.map((day) => {
    const label = `${day.day} · ${day.training} treino(s)${day.nutrition ? " · alimentação registrada" : ""}`;
    return `<span class="${day.training ? "heat-training" : day.nutrition ? "heat-food" : ""}" title="${label}" aria-label="${label}"></span>`;
  }).join("")}</div><div class="heat-legend"><span><i class="heat-training"></i>Treino</span>
    <span><i class="heat-food"></i>Só alimentação</span><span><i style="background:var(--border-subtle)"></i>Sem registro</span></div>`;
}

export async function renderDashboardView(root, navigate) {
  const [report, profile, library] = await Promise.all([
    apiRequest(`${api}/dashboard`), apiRequest("/api/profile"), apiRequest("/api/workout/exercises"),
  ]);
  if (!root.isConnected) return;
  const latest = report.weights.at(-1);
  const weekEnergy = report.week.totals.kcal;
  const today = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long" })
    .format(new Date(`${report.day}T12:00:00`));
  root.innerHTML = `<div class="module-stack">
  <section class="card today-header"><div><p class="today-date">${esc(today)}</p>
    <h2 class="today-title">Evolução corporal</h2></div>
    <div class="module-actions">${btn("Metas", "dash-food")}${btn("Registrar peso e medidas", "dash-workout", true)}</div></section>
  <div class="grid-kpis">
    <div class="kpi-card kpi-accent-brand"><div class="kpi-label">Sequência</div><div class="kpi-value">${report.streak}<span class="kpi-unit">${report.streak === 1 ? "dia" : "dias"}</span></div><div class="kpi-meta">Dias seguidos com treino</div></div>
    <div class="kpi-card kpi-accent-emerald"><div class="kpi-label">Treinos · 7 dias</div><div class="kpi-value">${report.workouts}</div><div class="kpi-meta">${report.training_days} ${report.training_days === 1 ? "dia" : "dias"} com treino</div></div>
    <div class="kpi-card kpi-accent-blue"><div class="kpi-label">Peso atual</div><div class="kpi-value">${latest ? `${format(latest.weight_kg)}<span class="kpi-unit">kg</span>` : "—"}</div><div class="kpi-meta">${latest ? `Pesagem de ${dateBr(latest.log_date)}` : "Registre seu peso em Progresso"}</div></div>
    <div class="kpi-card kpi-accent-amber"><div class="kpi-label">Energia · 7 dias</div><div class="kpi-value">${format(weekEnergy,0)}<span class="kpi-unit">kcal</span></div><div class="kpi-meta">${format(report.week.totals.protein_g,0)} g de proteína</div></div>
  </div>
  <div class="module-grid"><div class="module-stack">
    ${card("Alimentação de hoje", rings(report.nutrition))}
    ${card("Peso corporal", latest ? '<div class="chart-frame"><canvas id="dash-weight" role="img" aria-label="Gráfico do peso e da tendência"></canvas></div>' : empty("O gráfico aparece ao registrar uma pesagem."), "Pesagens, média de 7 dias e tendência")}
    ${card("Evolução de carga", `<form id="dash-load" class="module-row">${field("Exercício", `<select name="exercise_id" required>
       ${opt("", "Selecione")}${library.map((e) => opt(e.id, e.name)).join("")}</select>`)}<button class="btn btn-secondary">Ver gráfico</button></form><div id="dash-load-result"></div>`)}
    ${card("Consistência", heatmap(report.consistency), "Últimas 12 semanas")}
  </div><div class="module-stack">
    ${card("Volume muscular", `${bodyMap(report.volumes)}${volumeRows(report.volumes)}`, "Séries de trabalho nos últimos 7 dias")}
    ${card("Recordes recentes", report.pr.map((row) => `<div class="record-row"><div><strong>${esc(row.exercise_name)}</strong>
      <small>${dateBr(row.session_date)} · ${format(row.weight_kg)} kg × ${row.reps}</small></div>
      <div class="record-value"><b>${format(row.estimated_1rm)} kg</b><small>1RM est.</small></div></div>`).join("")
       || empty("Supere um treino anterior para registrar um novo recorde."))}
    ${card("Análise do dia", `<div id="dash-insight-result" class="muted">Comentário do Coach sobre a alimentação e o treino de hoje.</div><div class="module-actions">${btn("Gerar análise", "dash-insight")}</div>`)}
  </div></div></div>`;
  bind(root, "#dash-food", () => navigate("profile"));
  bind(root, "#dash-workout", () => navigate("progress"));
  weightChart(root.querySelector("#dash-weight"), report.weights);
  bind(root, "#dash-insight", async () => {
    const out = root.querySelector("#dash-insight-result");
    out.textContent = "Analisando registros…";
    try {
      const reply = await send(`${api}/insight`);
      out.innerHTML = reply.analysis ? Object.values(reply.analysis).map((item) => `<p>${esc(item)}</p>`).join("") : empty(reply.notice);
    } catch (err) { out.textContent = err.message; }
  });
  submit(root, "#dash-load", async ({ exercise_id }) => {
    const report = await apiRequest(`/api/workout/exercises/${exercise_id}/progression`);
    const box = root.querySelector("#dash-load-result");
    const old = box.querySelector("canvas");
    if (old) window.Chart?.getChart(old)?.destroy();
    box.innerHTML = report.history.length ? '<div class="chart-frame"><canvas role="img" aria-label="Evolução de carga e 1RM"></canvas></div>' : empty("Nenhuma série de trabalho registrada para este exercício.");
    lineChart(box.querySelector("canvas"), report.history.map((item) => lastDate(item.day)), [
      ["Carga", "--accent-primary", report.history.map((item) => item.weight_kg)],
      ["1RM estimado", "--accent-blue", report.history.map((item) => item.estimated_1rm)],
    ], "kg");
  });
}

export async function renderProgressView(root) {
  const library = await apiRequest("/api/workout/exercises");
  if (!root.isConnected) return;
  root.innerHTML = `<div class="module-grid"><div class="module-stack">
    ${card("Peso corporal", `<form class="module-row" id="progress-weight-form">
      ${field("Data", dayInput())}${field("Peso (kg)", '<input name="weight_kg" type="number" min="25.1" max="349.9" step="0.1" required>')}
      <button class="btn btn-primary">Registrar peso</button></form><div id="progress-weight"></div>`)}
    ${card("Medidas corporais", `<form class="module-stack" id="progress-measures">
      ${field("Data", dayInput())}<div class="module-fields">${Object.entries(measurementFields).map(([key,[label,min,max]]) =>
        field(`${label} (${key.endsWith("_pct") ? "%" : "cm"})`, `<input name="${key}" type="number" min="${min + .1}" max="${max - .1}" step="0.1">`)).join("")}</div>
      ${field("Notas", noteInput())}<div><button class="btn btn-primary">Salvar medidas</button></div>
      </form><div id="progress-measurements-list"></div>`)}
    ${card("Fotos de progresso", `<form class="module-stack" id="progress-photo">
      <div class="module-fields">${field("Data", dayInput())}
      ${field("Pose", '<select name="pose_label"><option>Frente</option><option>Costas</option><option>Lateral</option><option>Livre</option></select>')}</div>
      ${field("Foto JPEG, PNG ou WebP", '<input name="photo" type="file" accept="image/jpeg,image/png,image/webp" required>')}
      <div><button class="btn btn-primary">Guardar foto</button></div></form><div id="progress-photo-list" class="photo-grid"></div>`)}
  </div><div class="module-stack">
    ${card("Check-in diário", `<form class="module-stack" id="progress-checkin">
      <div class="module-fields">${field("Data", dayInput())}${field("Horas de sono", '<input name="sleep_hours" type="number" min="0" max="20" step="0.1" value="7" required>')}
      ${Object.entries(checkinFields).map(([key,label]) => field(label, `<select name="${key}">${[1,2,3,4,5].map((value) => opt(value, `${value} / 5`, value === 3)).join("")}</select>`)).join("")}</div>
      ${field("Notas", noteInput())}<div><button class="btn btn-primary">Salvar check-in</button></div></form><div id="progress-checkin-list"></div>`)}
    ${card("Check-in semanal", `<form class="module-stack" id="progress-week">
      ${field("Dia da semana a consultar", dayInput("week_start"))}<div id="progress-week-summary"></div>
      ${field("Como foi a semana?", noteInput(1500))}<div><button class="btn btn-primary">Salvar reflexão</button></div></form>`)}
    ${card("Metas com prazo", `<form id="progress-goal" class="module-stack">
      ${field("Nome da meta", '<input name="title" minlength="2" maxlength="120" required placeholder="Ex.: supino 100 kg">')}
      <div class="module-fields">${field("Tipo", '<select name="category"><option value="peso">Peso</option><option value="carga">Carga</option><option value="medida">Medida</option><option value="consistencia">Consistência</option></select>')}
      ${field("Prazo", dayInput("deadline_date"))}
      ${field("Valor inicial", '<input name="start_value" type="number" step="any" required>')}
      ${field("Valor desejado", '<input name="target_value" type="number" step="any" required>')}
      ${field("Unidade", '<input name="unit" maxlength="15" value="kg" required>')}</div>
      <div id="progress-goal-exercise" hidden>${field("Exercício para acompanhar automaticamente", `<select name="exercise_id">
      ${opt("", "Acompanhamento manual")}${library.map((row) => opt(row.id, row.name)).join("")}</select>`)}</div>
      <div><button class="btn btn-primary">Criar meta</button></div></form><div id="progress-goal-list"></div>`)}
  </div></div>`;
  const el = (id) => root.querySelector(`#${id}`);
  async function refreshWeek() {
    const form = el("progress-week");
    const day = form.elements.week_start.value;
    if (!day) return;
    const week = await apiRequest(`${api}/weekly/${day}`);
    form.elements.notes.value = week.notes;
    el("progress-week-summary").innerHTML = `<p>${lastDate(week.week_start)}–${lastDate(week.week_end)} · ${week.sessions} treino(s)</p>
      <p class="muted">${week.daily.days ? `${format(week.daily.sleep)} h de sono e energia ${format(week.daily.energy)}/5 em média · ${week.daily.days} check-in(s)` : "Sem check-ins diários na semana."}</p>`;
  }

  async function refresh() {
    const result = await apiRequest(api);
    const canvas = el("progress-weight").querySelector("canvas");
    if (canvas) window.Chart?.getChart(canvas)?.destroy();
    el("progress-weight").innerHTML = result.weights.length ? `<div class="chart-frame"><canvas role="img" aria-label="Peso, média móvel e tendência"></canvas></div>
      <p class="muted">Último peso registrado: ${format(result.weights.at(-1).weight_kg)} kg</p>` : empty("Registre o peso para acompanhar a tendência.");
    weightChart(el("progress-weight").querySelector("canvas"), result.weights);
    el("progress-measurements-list").innerHTML = result.measurements.map((m) => `<details class="exercise-item"><summary>${esc(dateBr(m.log_date))}</summary>
      <ul>${Object.entries(measurementFields).filter(([key]) => m[key] !== null).map(([key,[label]]) =>
        `<li>${label} · ${format(m[key])} ${key.endsWith("_pct") ? "%" : "cm"}</li>`).join("")}</ul>
      ${m.notes ? `<p>${esc(m.notes)}</p>` : ""}</details>`).join("") || empty("Nenhuma medida cadastrada.");
    el("progress-checkin-list").innerHTML = result.checkins.slice(0,10).map((m) => `<div class="record-row"><div>
      <strong>${esc(dateBr(m.log_date))}</strong><small>${[m.sleep_hours != null ? `${format(m.sleep_hours)} h de sono` : "sono não registrado", m.energy_level ? `energia ${m.energy_level}/5` : ""].filter(Boolean).join(" · ")}</small>
      ${m.notes ? `<p>${esc(m.notes)}</p>` : ""}</div></div>`).join("") || empty("Nenhum check-in diário.");
    el("progress-photo-list").innerHTML = result.photos.map((m) => `<figure class="progress-photo">
      <img src="${api}/photos/${m.id}" alt="${esc(m.pose_label)} · ${esc(dateBr(m.log_date))}" loading="lazy">
      <figcaption>${esc(m.pose_label)} · ${esc(dateBr(m.log_date))}</figcaption><button type="button" class="btn btn-secondary" data-delete-photo="${m.id}">Excluir foto</button></figure>`).join("");
    el("progress-goal-list").innerHTML = result.goals.map((m) => {
      const manual = m.category !== "peso" && !(m.category === "carga" && m.exercise_id);
      return `<div class="goal-row">
        <div class="record-row"><div><strong>${esc(m.title)}</strong><small>Prazo ${esc(m.deadline_date)} · ${format(m.current_value)} / ${format(m.target_value)} ${esc(m.unit)}</small></div><strong>${format(m.progress_pct)}%</strong></div>
        <progress value="${m.progress_pct}" max="100" aria-label="${esc(m.title)}"></progress>
        <form data-goal="${m.id}" class="module-row">${manual ? field("Valor atual", `<input name="current_value" type="number" step="any" required value="${esc(m.current_value)}">`)
           : `<input name="current_value" type="hidden" value="${esc(m.current_value)}">`}
          <label class="module-check"><input name="is_completed" type="checkbox" ${m.is_completed ? "checked" : ""}> Concluída</label>
          <button class="btn btn-secondary">Atualizar</button><button class="btn btn-secondary" type="button" data-delete-goal>Excluir</button>
        </form></div>`;
    }).join("") || empty("Nenhuma meta adicionada.");
    root.querySelectorAll("[data-delete-photo]").forEach((b) => b.onclick = action(b, async () => {
      if (!window.confirm("Excluir esta foto de progresso?")) return;
      await send(`${api}/photos/${b.dataset.deletePhoto}`, undefined, "DELETE");
      await refresh();
    }));
    root.querySelectorAll("[data-goal]").forEach((form) => {
      const path = `${api}/goals/${form.dataset.goal}`;
      form.onsubmit = action(null, async () => {
        await send(path, { current_value: form.elements.current_value.value, is_completed: form.elements.is_completed.checked }, "PUT");
        await refresh();
        showToast("Meta atualizada.");
      });
      bind(form, "[data-delete-goal]", async () => {
        if (!window.confirm("Excluir esta meta?")) return;
        await send(path, undefined, "DELETE");
        await refresh();
      });
    });
  }
  submit(root, "#progress-weight-form", async (values) => {
    await send("/api/profile/weights", values);
    await refresh();
    showToast("Peso registrado.");
  });
  submit(root, "#progress-measures", async (values) => {
    await send(`${api}/measurements`, Object.fromEntries(Object.entries(values).filter(([,value]) => value !== "")));
    await refresh();
    showToast("Medidas salvas.");
  });
  submit(root, "#progress-checkin", async (values) => {
    await send(`${api}/checkins`, values);
    await Promise.all([refresh(), refreshWeek()]);
    showToast("Check-in salvo.");
  });
  submit(root, "#progress-week", async (values) => {
    await send(`${api}/weekly`, values);
    await refreshWeek();
    showToast("Check-in semanal salvo.");
  });
  submit(root, "#progress-photo", async (values, form) => {
    await apiUpload(`${api}/photos`, new FormData(form));
    form.reset();
    await refresh();
    showToast("Foto guardada no banco local.");
  });
  const goal = el("progress-goal");
  goal.elements.category.onchange = () => {
    const group = el("progress-goal-exercise");
    group.hidden = goal.elements.category.value !== "carga";
    if (group.hidden) goal.elements.exercise_id.value = "";
    goal.elements.unit.value = ({peso:"kg",carga:"kg",medida:"cm",consistencia:"dias"})[goal.elements.category.value];
  };
  submit(root, "#progress-goal", async (values) => {
    await send(`${api}/goals`, { ...values, exercise_id: values.exercise_id || null, current_value: values.start_value });
    await refresh();
    showToast("Meta criada.");
  });
  el("progress-week").elements.week_start.onchange = action(null, refreshWeek);
  await Promise.all([refresh(), refreshWeek()]);
}

