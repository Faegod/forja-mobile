import { apiRequest, showToast } from "../api.js";
import { action, bind, btn, card, data, dateBr, empty, esc, field, format, lineChart, localDay, opt, prBadge, send, submit } from "./shared.js";
import { assistPanel, openPostWorkout } from "./workout_coach.js";

const api = "/api/workout";
const num = (name, value, min, max, step = 1, required = true) =>
  `<input name="${name}" type="number" min="${min}" max="${max}" step="${step}" value="${esc(value)}" ${required ? "required" : ""}>`;
const input = (name, value = "", max = 120) =>
  `<input name="${name}" value="${esc(value)}" maxlength="${max}" required>`;
const exerciseOptions = (exercises, selected, proposal = "Escolha um exercício") =>
  opt("", proposal, !selected) + exercises.map((item) => opt(item.id, item.name, item.id === selected)).join("");

export async function renderExercisesView(root) {
  const catalog = await apiRequest(`${api}/exercises`);
  const muscleOptions = [...new Set(catalog.map((item) => item.primary_muscle))].sort();
  root.innerHTML = `<div class="module-grid"><div class="module-stack">
    ${card("Biblioteca de exercícios", `<form class="module-row" id="exercise-search">
      ${field("Nome ou sinônimo", '<input name="q" placeholder="Ex.: pulley">')}
      ${field("Grupo muscular", `<select name="muscle">${opt("", "Todos")}${muscleOptions.map((m) => opt(m,m)).join("")}</select>`)}
      <button class="btn btn-primary">Buscar</button></form><div id="exercise-results"></div>`)}
    </div>${card("Novo exercício", `<form id="exercise-new" class="module-stack"><div class="module-fields">
      ${field("Nome", input("name"))}
      ${field("Músculo principal", `<input name="primary_muscle" list="muscle-list" maxlength="50" required>
        <datalist id="muscle-list">${muscleOptions.map((m) => opt(m,m)).join("")}</datalist>`)}
      ${field("Músculos secundários (vírgulas)", '<input name="secondary_muscles" maxlength="150">')}
      ${field("Equipamento", input("equipment", "Halteres", 60))}
      ${field("Nível", '<select name="level"><option>Iniciante</option><option>Intermediário</option><option>Avançado</option></select>')}
      ${field("Outros nomes", '<input name="synonyms" maxlength="200">')}</div>
      <label class="module-check"><input type="checkbox" name="is_compound" checked> Multiarticular</label>
      ${[["instructions", "Passo a passo", 1000], ["tips", "Dicas de técnica", 600], ["common_mistakes", "Erros comuns", 600], ["variations", "Variações", 300]].map(([key,label,max]) =>
        field(label, `<textarea name="${key}" maxlength="${max}" rows="2"></textarea>`)).join("")}
      <div><button class="btn btn-primary">Cadastrar exercício</button></div></form>`)}
    </div>`;
  const box = root.querySelector("#exercise-results");
  function show(list) {
    box.innerHTML = list.length ? list.map((item) => `<details class="exercise-item"><summary>
      <strong>${esc(item.name)}</strong><small>${esc(item.primary_muscle)} · ${esc(item.equipment)} · ${esc(item.level)}</small></summary>
      <div class="module-stack">
      ${[["Secundários", item.secondary_muscles.join(", ")], ["Execução", item.instructions], ["Técnica", item.tips],
         ["Erros comuns", item.common_mistakes], ["Variações", item.variations]].filter(([,value]) => value)
        .map(([label,value]) => `<div><strong>${label}</strong><p>${esc(value)}</p></div>`).join("")}
      </div></details>`).join("") : empty("Nenhum exercício encontrado.");
  }
  show(catalog);
  submit(root, "#exercise-search", async (values) => show(await apiRequest(`${api}/exercises?${new URLSearchParams(values)}`)));
  submit(root, "#exercise-new", async (values, form) => {
    const item = await send(`${api}/exercises`, {
      ...values, is_compound: !!values.is_compound,
      secondary_muscles: values.secondary_muscles.split(",").map((m) => m.trim()).filter(Boolean),
    });
    form.reset();
    show([item]);
    showToast("Exercício cadastrado.");
  });
}

export async function renderWorkoutView(root) {
  const [exercises, firstRoutines, settings] = await Promise.all([
    apiRequest(`${api}/exercises`), apiRequest(`${api}/routines`), apiRequest("/api/system/settings"),
  ]);
  if (!root.isConnected) return;
  let routines = firstRoutines;
  let sets = [];
  let sessionRoutine = null;
  let sessionDay = null;
  let live = false;
  let deadline = null;
  let timerId = null;

  root.innerHTML = `<div class="module-grid"><div class="module-stack">
    ${card("Treino do dia", `<div class="module-stack">
      <div class="module-fields">${field("Rotina", '<select id="work-routine"></select>')}${field("Dia da rotina", '<select id="work-day"></select>')}</div>
      <div id="work-plan" class="plan-list"></div><div class="module-actions">${btn("Treinar agora", "work-live", true)}
      ${btn("Ativar rotina", "work-activate")}${btn("Editar", "work-edit")}${btn("Nova rotina", "work-new")}</div>
      <div id="work-routine-editor"></div></div>`)}
    ${card("Registrar treino", `<form id="work-log" class="module-stack">
      <div class="module-fields">
      ${field("Data", `<input name="session_date" type="date" value="${localDay()}" required>`)}
      ${field("Nome do treino", input("title", "Treino de musculação"))}
      ${field("Duração (min)", num("duration_minutes", 55, 5, 300))}</div>
      ${field("Notas", '<textarea name="notes" rows="1" maxlength="500"></textarea>')}
      <div id="work-live-label"></div><div id="work-timer" hidden>
        <div class="module-row">${field("Descanso (s)", num("rest", settings.rest_timer_seconds, 15, 600))}
        <output id="work-countdown" role="timer" class="rest-countdown">Pronto</output>${btn("Iniciar descanso", "work-start-rest")}
        ${btn("Parar", "work-stop-rest")}</div></div>
      <div id="work-assist"></div><div id="work-sets"></div><div class="module-actions">
      ${btn("Adicionar série", "work-add")}<button class="btn btn-primary">Confirmar e salvar treino</button></div>
      </form><div id="work-result" aria-live="polite"></div>`)}
    ${card("Histórico de treinos", '<div id="work-history"></div><div id="work-detail"></div>')}
  </div><div class="module-stack">
    ${card("Lançamento rápido", `<form id="work-text" class="module-stack">
      ${field("Exercícios, séries, repetições e carga", '<textarea name="text" required minlength="3" maxlength="1500" rows="2" placeholder="Supino reto 4x8 com 60 kg, depois 3x10 de crucifixo com 14 kg"></textarea>')}
      <div><button class="btn btn-secondary">Gerar prévia</button></div></form>`, "Digite o treino e confira as séries antes de salvar")}
    ${card("Progressão por exercício", `<form id="work-analytics" class="module-stack">
      ${field("Exercício", `<select required name="exercise_id">${exerciseOptions(exercises)}</select>`)}
      <div><button class="btn btn-secondary">Ver progressão</button></div>
      </form><div id="work-analytics-result"></div>`)}
    ${card("Séries por músculo", '<div id="work-volume" class="skeleton module-skeleton"></div>', "Últimos 7 dias · referência de 10 a 20 séries")}
  </div></div>`;
  const el = (name) => root.querySelector(`#${name}`);
  const selectedRoutine = () => routines.find((r) => r.id === Number(el("work-routine").value));
  const selectedDay = () => selectedRoutine()?.days.find((d) => d.id === Number(el("work-day").value));
  function fillRoutines(id) {
    el("work-routine").innerHTML = routines.map((r) => opt(r.id,
      `${r.name}${r.is_active ? " · ativa" : r.is_template ? " · modelo" : ""}`, r.id === id)).join("");
    fillDays();
  }
  function fillDays() {
    el("work-day").innerHTML = (selectedRoutine()?.days || []).map((d) => opt(d.id, `${d.day_code} · ${d.name}`)).join("");
    showPlan();
  }
  function showPlan() {
    el("work-plan").innerHTML = selectedDay()?.exercises.map((item, index) => `<div class="record-row">
      <span class="plan-name"><b>${index + 1}</b>${esc(item.exercise_name)}</span>
      <span class="plan-target">${item.sets_target} × ${item.rep_min}–${item.rep_max}</span></div>`).join("")
      || empty("Adicione exercícios ao dia da rotina.");
  }

  function tick() {
    if (!root.isConnected || !deadline) {
      clearInterval(timerId);
      timerId = null;
      return;
    }
    const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    el("work-countdown").textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    if (!seconds) {
      deadline = null;
      showToast("Descanso concluído.");
    }
  }
  function startTimer(seconds) {
    deadline = Date.now() + seconds * 1000;
    tick();
    if (timerId === null) timerId = setInterval(tick, 200);
  }

  function renderSets() {
    el("work-timer").hidden = !live;
    el("work-live-label").innerHTML = live ? empty("Marque cada série concluída para registrá-la. O descanso começa ao marcar.") : "";
    const counts = {};
    el("work-sets").innerHTML = sets.map((entry, index) => {
      const key = entry.exercise_id || entry.proposal || "manual";
      counts[key] = (counts[key] || 0) + 1;
      return `<div class="work-set draft-row" data-set="${index}">
        ${field(`Série ${counts[key]}`, `<select name="exercise_id" required>${exerciseOptions(exercises, entry.exercise_id, entry.proposal)}</select>`)}
        <div class="module-fields compact">
          ${field("Carga (kg)", num("weight_kg", entry.weight_kg, 0, 1000, "any"))}
          ${field("Reps", num("reps", entry.reps, 1, 200))}
          ${field("RPE", num("rpe", entry.rpe, 1, 10, "any", false))}
        </div><div class="module-actions">
          <label class="module-check"><input name="is_warmup" type="checkbox" ${entry.is_warmup ? "checked" : ""}> Aquecimento</label>
          ${live ? `<label class="module-check finished"><input name="done" type="checkbox" ${entry.done ? "checked" : ""}> Feita</label>` : ""}
          <button type="button" class="btn btn-secondary" data-drop>Remover</button></div>
        ${entry.last ? `<small class="set-detail">${esc(entry.last)}</small>` : ""}
      </div>`;
    }).join("") || empty("Adicione séries, carregue uma rotina ou gere uma prévia pelo texto.");
    el("work-sets").querySelectorAll("[data-set]").forEach((row) => {
      const index = Number(row.dataset.set);
      const entry = sets[index];
      row.querySelectorAll("input,select").forEach((control) => {
        const update = () => {
          entry[control.name] = control.type === "checkbox" ? control.checked : control.value === "" ? null : Number(control.value);
          if (control.name === "done" && control.checked) startTimer(Number(el("work-log").elements.rest.value) || entry.rest || 90);
        };
        control.addEventListener(control.type === "checkbox" ? "change" : "input", update);
      });
      row.querySelector("[data-drop]").onclick = () => { sets.splice(index, 1); renderSets(); };
    });
  }

  async function refreshHistory() {
    const recent = await apiRequest(`${api}/sessions`);
    el("work-history").innerHTML = recent.map((entry) => `<div class="record-row">
      <div><strong>${esc(entry.title)}</strong><small>${esc(dateBr(entry.session_date))} · ${entry.total_sets} séries · ${format(entry.total_volume_kg)} kg de volume ${entry.prs_count ? prBadge(entry.prs_count) : ""}</small></div>
      <button type="button" class="btn btn-secondary" data-session="${entry.id}">Ver</button></div>`).join("")
      || empty("Nenhum treino registrado.");
    el("work-history").querySelectorAll("[data-session]").forEach((b) => b.onclick = action(b, async () => showSession(Number(b.dataset.session))));
  }
  async function showSession(id) {
    const result = await apiRequest(`${api}/sessions/${id}`);
    const box = el("work-detail");
    box.innerHTML = `<h3 class="module-heading">${esc(result.title)}</h3>
      ${result.notes ? `<p>${esc(result.notes)}</p>` : ""}
      ${result.sets.map((s) => `<div class="record-row"><span>${esc(s.exercise_name)} · série ${s.set_number}</span>
        <small>${format(s.weight_kg)} kg × ${s.reps} · ${s.is_warmup ? "aquecimento" : `1RM ${format(s.estimated_1rm)} kg`} ${s.is_pr ? prBadge() : ""}</small></div>`).join("")}
      <div class="module-actions">${btn("Pós-treino", "work-post")}${btn("Feedback do treino", "work-feedback")}${btn("Excluir sessão", "work-delete")}</div>
      <div id="work-feedback-result">${result.feedback ? Object.values(result.feedback).map((item) => `<p>${esc(item)}</p>`).join("") : ""}</div>`;
    bind(box, "#work-post", () => openPostWorkout(id));
    bind(box, "#work-feedback", async () => {
      const output = el("work-feedback-result");
      output.textContent = "Analisando treino…";
      try {
        const answer = await send(`${api}/sessions/${id}/feedback`);
        output.innerHTML = answer.feedback ? Object.values(answer.feedback).map((item) => `<p>${esc(item)}</p>`).join("")
          : `${empty(answer.notice)}${answer.computed.exercicios.map((step) =>
              `<div class="record-row"><div><strong>${esc(step.nome)}</strong><p>${esc(step.recomendacao_calculada)}</p></div></div>`).join("")}`;
      } catch (err) { output.textContent = err.message; }
    });
    bind(box, "#work-delete", async () => {
      if (!window.confirm("Excluir esta sessão e recalcular os recordes?")) return;
      await send(`${api}/sessions/${id}`, undefined, "DELETE");
      box.innerHTML = "";
      await Promise.all([refreshHistory(), refreshVolume()]);
    });
  }
  async function refreshVolume() {
    const list = await apiRequest(`${api}/volume`);
    el("work-volume").className = "";
    el("work-volume").innerHTML = list.filter((m) => m.sets).map((m) => `<div class="volume-row">
      <span>${esc(m.muscle)}</span><progress value="${m.sets}" max="${Math.max(20, m.sets)}"></progress>
      <small>${m.sets} séries · ${m.frequency_days} dia(s)</small></div>`).join("") || empty("Registre um treino para ver o volume da semana.");
  }

  function editRoutine(routine) {
    const box = el("work-routine-editor");
    const model = routine ? structuredClone(routine) : {
      name: "", split_type: "ABC", description: "", is_active: 0, days: [{ day_code: "A", name: "Treino A", exercises: [] }],
    };
    box.innerHTML = `<form id="routine-form" class="module-stack">
      ${field("Nome", input("name", model.name, 100))}
      ${field("Divisão", `<select name="split_type">${["ABC","ABCD","PPL","Upper/Lower","Full Body","Personalizada",model.split_type].filter((v,i,a)=>a.indexOf(v)===i)
          .map((name) => opt(name, name, name === model.split_type)).join("")}</select>`)}
      ${field("Descrição", `<textarea name="description" maxlength="300">${esc(model.description)}</textarea>`)}
      <label class="module-check"><input type="checkbox" name="set_active" ${model.is_active ? "checked" : ""}> Rotina ativa</label>
      <div id="routine-days"></div><div class="module-actions">
      ${btn("Adicionar dia", "routine-add-day")}<button class="btn btn-primary">Salvar rotina</button>${btn("Cancelar", "routine-cancel")}</div></form>`;

    function drawDays() {
      const days = box.querySelector("#routine-days");
      days.innerHTML = model.days.map((day, i) => `<div class="routine-day module-stack" data-day="${i}">
        <div class="module-row">${field("Código", input("day_code", day.day_code, 10))}
        ${field("Dia", input("name", day.name, 80))}<button type="button" class="btn btn-secondary" data-remove-day>Remover dia</button></div>
        ${day.exercises.map((entry, j) => `<div data-template-ex="${j}" class="module-stack record-block">
          ${field("Exercício", `<select name="exercise_id" required>${exerciseOptions(exercises,entry.exercise_id)}</select>`)}
          <div class="module-fields compact">${field("Séries", num("sets_target", entry.sets_target, 1, 12))}
          ${field("Reps mín.", num("rep_min", entry.rep_min, 1, 50))}${field("Reps máx.", num("rep_max", entry.rep_max, 1, 60))}
          ${field("Descanso (s)", num("rest_seconds", entry.rest_seconds, 15, 600))}</div>
          ${field("Notas", `<input name="notes" maxlength="200" value="${esc(entry.notes)}">`)}
          <div><button type="button" class="btn btn-secondary" data-remove-ex>Remover exercício</button></div></div>`).join("")}
        <div><button type="button" class="btn btn-secondary" data-add-ex>Adicionar exercício</button></div>
      </div>`).join("");
      days.querySelectorAll("[data-day]").forEach((row) => {
        const i = Number(row.dataset.day);
        const day = model.days[i];
        row.querySelector('[name="day_code"]').oninput = (e) => day.day_code = e.target.value;
        row.querySelector('[name="name"]').oninput = (e) => day.name = e.target.value;
        row.querySelector("[data-remove-day]").onclick = () => { model.days.splice(i, 1); drawDays(); };
        row.querySelector("[data-add-ex]").onclick = () => {
          day.exercises.push({ exercise_id: null, sets_target: 3, rep_min: 8, rep_max: 12, rest_seconds: settings.rest_timer_seconds, notes: "" });
          drawDays();
        };
        row.querySelectorAll("[data-template-ex]").forEach((wrapper) => {
          const j = Number(wrapper.dataset.templateEx);
          wrapper.querySelectorAll("select,input").forEach((control) => control.oninput = () => {
            day.exercises[j][control.name] = control.name === "notes" ? control.value : Number(control.value);
          });
          wrapper.querySelector("[data-remove-ex]").onclick = () => { day.exercises.splice(j, 1); drawDays(); };
        });
      });
    }
    drawDays();
    bind(box, "#routine-add-day", () => {
      const code = String.fromCharCode(65 + model.days.length);
      model.days.push({ day_code: code, name: `Treino ${code}`, exercises: [] });
      drawDays();
    });
    bind(box, "#routine-cancel", () => { box.innerHTML = ""; });
    submit(box, "#routine-form", async (values) => {
      const saved = await send(routine ? `${api}/routines/${routine.id}` : `${api}/routines`,
        { ...values, set_active: !!values.set_active, days: model.days }, routine ? "PUT" : "POST");
      routines = await apiRequest(`${api}/routines`);
      fillRoutines(saved.id);
      box.innerHTML = "";
      showToast("Rotina salva.");
    });
  }

  bind(root, "#work-start-rest", () => startTimer(Number(el("work-log").elements.rest.value) || 90));
  bind(root, "#work-stop-rest", () => { deadline = null; el("work-countdown").textContent = "Pausado"; });
  bind(root, "#work-add", () => {
    const previous = sets.at(-1);
    sets.push({ exercise_id: previous?.exercise_id || null, reps: previous?.reps ?? 10,
      weight_kg: previous?.weight_kg ?? 0, rpe: null, is_warmup: false });
    renderSets();
  });
  bind(root, "#work-new", () => editRoutine());
  bind(root, "#work-edit", () => editRoutine(selectedRoutine()));
  bind(root, "#work-activate", async () => {
    const selected = selectedRoutine();
    if (!selected) return;
    await send(`${api}/routines/${selected.id}/activate`);
    routines = await apiRequest(`${api}/routines`);
    fillRoutines(selected.id);
    showToast("Rotina ativa atualizada.");
  });
  bind(root, "#work-live", async () => {
    const day = selectedDay();
    if (!day?.exercises.length) throw new Error("Selecione um dia com exercícios.");
    if (sets.length && !window.confirm("Substituir as séries da prévia pelo treino da rotina?")) return;
    const details = await Promise.all(day.exercises.map((ex) => apiRequest(`${api}/exercises/${ex.exercise_id}/progression?day_id=${day.id}`)));
    sessionRoutine = day.routine_id;
    sessionDay = day.id;
    live = true;
    el("work-log").elements.title.value = day.name;
    sets = day.exercises.flatMap((ex,i) => {
      const p = details[i];
      return Array.from({ length: ex.sets_target }, () => ({
        exercise_id: ex.exercise_id, exercise_name: ex.exercise_name, weight_kg: p.last_weight_kg ?? 0,
        reps: p.last_sets[0]?.reps ?? ex.rep_min, rpe: null, rest: ex.rest_seconds, last: p.last_summary,
        is_warmup: false, done: false,
      }));
    });
    el("work-log").elements.rest.value = day.exercises[0].rest_seconds;
    renderSets();
    assistPanel(el("work-assist"), day.id).catch(() => { el("work-assist").innerHTML = ""; });  // só leitura, sem IA
    el("work-log").scrollIntoView({ block: "start", behavior: "smooth" });
  });
  submit(root, "#work-text", async ({ text }) => {
    if (sets.length && !window.confirm("Substituir a prévia pelo resultado do texto?")) return;
    const draft = await send(`${api}/parse`, { text });
    sets = draft.sets;
    sessionRoutine = null;
    sessionDay = null;
    live = false;
    deadline = null;
    renderSets();
    el("work-log").scrollIntoView({ block: "start", behavior: "smooth" });
  });
  submit(root, "#work-log", async (values) => {
    const valid = sets.filter((set) => !live || set.done);
    if (!valid.length) throw new Error("Adicione ou conclua pelo menos uma série.");
    const result = await send(`${api}/sessions`, {
      ...values, routine_id: sessionRoutine, routine_day_id: sessionDay, sets: valid.map((set, i) => ({
        ...set, set_number: (i % 30) + 1, exercise_name: exercises.find((e) => e.id === set.exercise_id)?.name || set.proposal || "",
      })),
    });
    sets = [];
    live = false;
    deadline = null;
    sessionRoutine = null;
    sessionDay = null;
    el("work-assist").innerHTML = "";
    renderSets();
    const summary = el("work-result");
    summary.innerHTML = `<div class="alert-box">${result.prs_count ? `${prBadge(result.prs_count)} ${result.prs_count === 1 ? "Novo recorde pessoal." : "Novos recordes pessoais."}` : "Treino salvo."}
      ${result.total_sets} séries · ${format(result.total_volume_kg)} kg de volume.</div>`;
    showToast(result.prs_count ? "Treino registrado · novo recorde pessoal." : "Treino registrado.");
    await Promise.all([refreshHistory(), refreshVolume(), showSession(result.id)]);
  });
  submit(root, "#work-analytics", async ({ exercise_id }) => {
    const selection = await apiRequest(`${api}/exercises/${exercise_id}/progression`);
    const box = el("work-analytics-result");
    window.Chart?.getChart(box.querySelector("canvas"))?.destroy();
    box.innerHTML = `<h3 class="module-heading">${esc(selection.exercise.name)}</h3><p>${esc(selection.last_summary)}</p>
      <p>${esc(selection.recommendation_pt)}</p>
      ${selection.plateau ? `<h4>Platô e deload</h4><ul>${selection.plateau_tips.map((tip) => `<li>${esc(tip)}</li>`).join("")}</ul>` : ""}
      ${selection.history.length ? '<div class="chart-frame"><canvas aria-label="Evolução de carga e 1RM" role="img"></canvas></div>' : ""}`;
    lineChart(box.querySelector("canvas"), selection.history.map((s) => s.day), [
      ["Carga", "--accent-primary", selection.history.map((s) => s.weight_kg)],
      ["1RM estimado", "--accent-blue", selection.history.map((s) => s.estimated_1rm)],
    ], "kg");
  });
  el("work-routine").onchange = fillDays;
  el("work-day").onchange = showPlan;
  fillRoutines();
  renderSets();
  await Promise.all([refreshHistory(), refreshVolume()]);
}

