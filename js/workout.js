// Treino: escolher a ficha importada do PC e o dia; cada exercício já vem com as cargas e repetições da última
// vez. Marcar a série dispara o descanso. O progresso é salvo a cada toque (rascunho) e sobrevive ao fechar o app.
import { today } from "./store.js";
import { esc, fmt, dateLabel, haptic, toast, errorToast, openSheet, confirmSheet, normalize, icon, parseNum } from "./ui.js";
import { dateChip, bindDateChip, removeRecord } from "./forms.js";

const DRAFT = "draft:workout";
let restTimer = null;

export function hasDraft(st) { return Boolean(st.getMeta(DRAFT)); }

async function saveDraft(st, draft) {
  await st.transaction(() => st.setMeta(DRAFT, draft ? structuredClone(draft) : undefined));
}

function exerciseBlock(ctx, exercise, template = null, previousSession = null) {
  const last = ctx.actions.lastSets(exercise, previousSession).filter((s) => !s.is_warmup);
  const count = Math.max(template?.sets_target || 0, last.length, template ? 0 : 3) || 3;
  const sets = [];
  for (let i = 0; i < count; i++) {
    const ref = last[i] || last[last.length - 1];
    sets.push({ weight: ref ? ref.weight_kg : "", reps: ref ? ref.reps : "", rir: ref?.rpe != null ? Math.max(0, Math.round(10 - ref.rpe)) : "",
      warmup: false, done: false, set: null });
  }
  return { exercise, target: template ? `${template.sets_target} × ${template.rep_min}–${template.rep_max}` : "",
    rest: template?.rest_seconds || 90, repMax: template?.rep_max || 10, sets };
}

export function openWorkout(ctx, { session = null } = {}) {
  const st = ctx.st;
  if (session) return openSession(ctx, fromSession(ctx, session));
  const draft = st.getMeta(DRAFT);
  if (draft) return openSession(ctx, draft);
  const routines = st.filter("routines").sort((a, b) => b[1].is_active - a[1].is_active || a[1].name.localeCompare(b[1].name));
  openSheet({ title: "Treino", left: "Fechar" }, (body, sheet) => {
    const dayList = (rk) => st.filter("routine_days", (d) => d.routine_id === rk).sort((a, b) => a[1].sort_order - b[1].sort_order);
    body.innerHTML = (routines.length ? routines.map(([rk, r]) => `
      <section class="routine ${r.is_active ? "active" : ""}"><h3 class="section-title">${esc(r.name)}${r.is_active ? ' <span class="badge">Ativa</span>' : ""}</h3>
      <div class="day-grid">${dayList(rk).map(([dk, d]) => {
        const n = st.filter("routine_exercises", (e) => e.routine_day_id === dk).length;
        return `<button type="button" class="day-card" data-day="${esc(dk)}"><b>${esc(d.day_code)}</b><span>${esc(d.name)}</span><small>${n} exercícios</small></button>`;
      }).join("")}</div></section>`).join("")
      : `<div class="empty-card">${icon("dumbbell")}<p>Nenhuma ficha ainda. Importe do PC suas fichas ou comece um treino livre.</p></div>`)
      + `<button type="button" class="btn ghost block" data-free>${icon("plus")} Treino livre</button>`;
    body.addEventListener("click", async (e) => {
      const day = e.target.closest("[data-day]");
      if (day) {
        const d = st.get("routine_days", day.dataset.day);
        const template = st.filter("routine_exercises", (x) => x.routine_day_id === day.dataset.day)
          .sort((a, b) => a[1].sort_order - b[1].sort_order).map(([, x]) => x).filter((x) => st.get("exercises", x.exercise_id));
        const draftNew = { session: null, routine: d.routine_id, day: day.dataset.day, title: `${d.day_code} · ${d.name}`,
          date: today(), started_at: Date.now(), notes: "", duration: null,
          exercises: template.map((x) => exerciseBlock(ctx, x.exercise_id, x)) };
        await saveDraft(st, draftNew);
        haptic("success");
        sheet.close();
        openSession(ctx, draftNew);
        ctx.refresh();
      }
      if (e.target.closest("[data-free]")) {
        const draftNew = { session: null, routine: null, day: null, title: "Treino livre", date: today(), started_at: Date.now(),
          notes: "", duration: null, exercises: [] };
        await saveDraft(st, draftNew);
        sheet.close();
        openSession(ctx, draftNew);
        ctx.refresh();
      }
    });
  });
}

function fromSession(ctx, key) {
  const st = ctx.st;
  const s = st.get("workout_sessions", key);
  const sets = st.filter("workout_sets", (r) => r.session_id === key).sort((a, b) => a[0].localeCompare(b[0], "en", { numeric: true }));
  const blocks = [];
  for (const [sk, r] of sets) {
    let block = blocks.find((b) => b.exercise === r.exercise_id);
    if (!block) { block = { exercise: r.exercise_id, target: "", rest: 90, repMax: r.reps, sets: [] }; blocks.push(block); }
    block.sets.push({ weight: r.weight_kg, reps: r.reps, rir: r.rpe != null ? Math.max(0, Math.round(10 - r.rpe)) : "",
      warmup: Boolean(r.is_warmup), done: true, set: sk });
  }
  return { session: key, routine: s.routine_id, day: s.routine_day_id, title: s.title, date: s.session_date,
    started_at: null, notes: s.notes, duration: s.duration_minutes, exercises: blocks.filter((b) => b.exercise) };
}

function openSession(ctx, d) {
  const st = ctx.st;
  const editing = Boolean(d.session);
  let persist = null;
  const queueSave = () => {
    if (editing) return;
    clearTimeout(persist);
    persist = setTimeout(() => saveDraft(st, d).catch(errorToast), 250);
  };
  const sheet = openSheet({ title: d.title, left: editing ? "Cancelar" : "Fechar", right: "Finalizar",
    onRight: (s) => finish(s), onClose: () => { clearInterval(tick); stopRest(); } }, (body) => {
    body.classList.add("workout-body");
    body.innerHTML = `<div class="row-chips">${dateChip(d.date)}<span class="date-chip static">${icon("timer")}<span data-elapsed></span></span></div>
      <div data-exercises></div>
      <button type="button" class="btn ghost block" data-add-ex>${icon("plus")} Adicionar exercício</button>
      <label class="field"><span>Observações do treino</span><textarea name="notes" rows="2" maxlength="500" placeholder="Opcional">${esc(d.notes || "")}</textarea></label>
      ${editing ? `<label class="form-row card"><span>Duração</span><input name="duration" inputmode="numeric" value="${esc(d.duration ?? "")}"><small>min</small></label>
        <button type="button" class="btn danger block" data-delete>${icon("trash")} Excluir treino</button>`
        : `<button type="button" class="btn danger-ghost block" data-discard>Descartar treino</button>`}
      <div class="rest-bar" data-rest hidden></div>`;
    bindDateChip(body, (v) => { d.date = v; queueSave(); });
    body.addEventListener("input", (e) => {
      const t = e.target;
      if (t.name === "notes") { d.notes = t.value; queueSave(); return; }
      if (t.name === "duration") { d.duration = t.value; return; }
      const cell = t.closest("[data-cell]");
      if (cell) {
        const [ei, si, f] = cell.dataset.cell.split(":");
        d.exercises[ei].sets[si][f] = t.value;
        queueSave();
      }
    });
    body.addEventListener("change", (e) => {
      const cell = e.target.closest("select[data-cell]");
      if (cell) {
        const [ei, si] = cell.dataset.cell.split(":");
        d.exercises[ei].sets[si].rir = cell.value;
        queueSave();
      }
    });
    body.addEventListener("click", async (e) => {
      const done = e.target.closest("[data-done]");
      if (done) {
        const [ei, si] = done.dataset.done.split(":").map(Number);
        const block = d.exercises[ei];
        const set = block.sets[si];
        if (!set.done) {
          if (set.reps === "" || set.reps === null) set.reps = block.repMax || 10;
          if (set.weight === "" || set.weight === null) set.weight = 0;
          set.done = true;
          haptic("success");
          if (!editing) startRest(block.rest);
        } else {
          set.done = false;
          haptic();
        }
        drawExercises();
        queueSave();
        return;
      }
      const add = e.target.closest("[data-add-set]");
      if (add) {
        const block = d.exercises[Number(add.dataset.addSet)];
        const prev = block.sets[block.sets.length - 1];
        block.sets.push({ weight: prev?.weight ?? "", reps: prev?.reps ?? "", rir: prev?.rir ?? "", warmup: false, done: false, set: null });
        haptic(); drawExercises(); queueSave(); return;
      }
      const del = e.target.closest("[data-del-set]");
      if (del) {
        const [ei, si] = del.dataset.delSet.split(":").map(Number);
        d.exercises[ei].sets.splice(si, 1);
        if (!d.exercises[ei].sets.length) d.exercises.splice(ei, 1);
        haptic(); drawExercises(); queueSave(); return;
      }
      const warm = e.target.closest("[data-warm]");
      if (warm) {
        const [ei, si] = warm.dataset.warm.split(":").map(Number);
        d.exercises[ei].sets[si].warmup = !d.exercises[ei].sets[si].warmup;
        haptic(); drawExercises(); queueSave(); return;
      }
      const rm = e.target.closest("[data-remove-ex]");
      if (rm) {
        if (await confirmSheet({ title: "Remover exercício deste treino?", confirm: "Remover", destructive: true })) {
          d.exercises.splice(Number(rm.dataset.removeEx), 1);
          drawExercises(); queueSave();
        }
        return;
      }
      if (e.target.closest("[data-add-ex]")) {
        openExercisePicker(ctx, (ex) => { d.exercises.push(exerciseBlock(ctx, ex, null, d.session)); drawExercises(); queueSave(); });
      }
      if (e.target.closest("[data-rest-skip]")) stopRest();
      const adj = e.target.closest("[data-rest-adj]");
      if (adj && restTimer) restTimer.end += Number(adj.dataset.restAdj) * 1000;
      if (e.target.closest("[data-discard]")) {
        if (await confirmSheet({ title: "Descartar este treino?", message: "As séries anotadas serão perdidas.", confirm: "Descartar", destructive: true })) {
          clearTimeout(persist);
          await saveDraft(st, null);
          sheet.close();
          ctx.refresh();
        }
      }
      if (e.target.closest("[data-delete]")) removeRecord(ctx, "workout_sessions", d.session, sheet, "este treino");
    });
    drawExercises();

    function drawExercises() {
      const box = body.querySelector("[data-exercises]");
      box.innerHTML = d.exercises.length ? d.exercises.map((b, ei) => {
        const ex = st.get("exercises", b.exercise);
        const last = ctx.actions.lastSets(b.exercise, d.session).filter((s) => !s.is_warmup);
        const lastText = last.length ? `Última: ${last.map((s) => `${fmt(s.weight_kg, 2)}×${s.reps}`).join(" · ")}` : "Primeira vez";
        return `<article class="ex-card"><header><div><b>${esc(ex?.name || "Exercício")}</b>
          <small>${esc([b.target, ex?.primary_muscle, `descanso ${b.rest}s`].filter(Boolean).join(" · "))}</small>
          <small class="last">${esc(lastText)}</small></div>
          <button type="button" class="icon-btn" data-remove-ex="${ei}" aria-label="Remover exercício">${icon("close")}</button></header>
          <div class="set-grid head"><span>Série</span><span>kg</span><span>reps</span><span>RIR</span><span></span></div>
          ${b.sets.map((s, si) => `<div class="set-grid ${s.done ? "done" : ""} ${s.warmup ? "warm" : ""}">
            <button type="button" class="set-n" data-warm="${ei}:${si}" aria-label="Alternar aquecimento">${s.warmup ? "A" : si + 1 - b.sets.slice(0, si).filter((x) => x.warmup).length}</button>
            <input inputmode="decimal" data-cell="${ei}:${si}:weight" value="${esc(String(s.weight ?? "").replace(".", ","))}" aria-label="Carga em kg" placeholder="0">
            <input inputmode="numeric" data-cell="${ei}:${si}:reps" value="${esc(s.reps ?? "")}" aria-label="Repetições" placeholder="${b.repMax || ""}">
            <select data-cell="${ei}:${si}:rir" aria-label="Repetições em reserva"><option value="">—</option>${[0, 1, 2, 3, 4, 5].map((n) => `<option value="${n}" ${String(s.rir) === String(n) ? "selected" : ""}>${n}</option>`).join("")}</select>
            <button type="button" class="done-btn" data-done="${ei}:${si}" aria-pressed="${s.done}" aria-label="Série feita">${icon("check")}</button>
          </div>`).join("")}
          <div class="ex-actions"><button type="button" class="link" data-add-set="${ei}">${icon("plus")} Série</button>
          ${b.sets.length ? `<button type="button" class="link muted" data-del-set="${ei}:${b.sets.length - 1}">Remover última</button>` : ""}</div></article>`;
      }).join("") : `<div class="empty-card">${icon("dumbbell")}<p>Adicione o primeiro exercício.</p></div>`;
    }
  });

  const tick = setInterval(drawElapsed, 15000);
  drawElapsed();
  function drawElapsed() {
    const el = sheet.body.querySelector("[data-elapsed]");
    if (!el) return;
    if (!d.started_at) { el.textContent = `${d.duration || "—"} min`; return; }
    const min = Math.floor((Date.now() - d.started_at) / 60000);
    el.textContent = min < 60 ? `${min} min` : `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}`;
  }

  function startRest(seconds) {
    stopRest();
    const bar = sheet.body.querySelector("[data-rest]");
    restTimer = { end: Date.now() + seconds * 1000, id: null };
    bar.hidden = false;
    const draw = () => {
      const left = Math.max(0, Math.round((restTimer.end - Date.now()) / 1000));
      bar.innerHTML = `<span>${icon("timer")} Descanso <b>${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}</b></span>
        <button type="button" data-rest-adj="-15">−15</button><button type="button" data-rest-adj="15">+15</button>
        <button type="button" class="strong" data-rest-skip>Pular</button>`;
      if (left <= 0) { haptic("success"); stopRest(); }
    };
    draw();
    restTimer.id = setInterval(draw, 1000);
  }

  function stopRest() {
    if (restTimer) clearInterval(restTimer.id);
    restTimer = null;
    const bar = sheet.body?.querySelector("[data-rest]");
    if (bar) bar.hidden = true;
  }

  async function finish(s) {
    const all = d.exercises.flatMap((b) => b.sets.map((x) => ({ ...x, exercise: b.exercise })));
    let sets = all.filter((x) => x.done);
    if (!sets.length) {
      const filled = all.filter((x) => String(x.reps ?? "") !== "");
      if (!filled.length) { errorToast(new Error("Marque ao menos uma série feita.")); return; }
      if (!(await confirmSheet({ title: "Nenhuma série marcada", message: `Salvar as ${filled.length} séries preenchidas?`, confirm: "Salvar" }))) return;
      sets = filled;
    }
    const duration = editing ? parseNum(d.duration) || 50
      : Math.min(300, Math.max(5, Math.round((Date.now() - d.started_at) / 60000)));
    try {
      await ctx.actions.saveWorkout({ session: d.session, date: d.date, routine: d.routine, day: d.day, title: d.title,
        duration, notes: d.notes, sets: sets.map((x) => ({ exercise: x.exercise, weight: parseNum(x.weight) || 0,
          reps: parseNum(x.reps), rir: x.rir === "" || x.rir === null ? null : Number(x.rir), warmup: x.warmup, set: x.set })) });
      clearTimeout(persist);
      if (!editing) await saveDraft(st, null);
      haptic("success");
      s.close(true);
      toast(editing ? "Treino atualizado" : `Treino salvo · ${sets.filter((x) => !x.warmup).length} séries`);
      ctx.refresh();
    } catch (error) { errorToast(error); }
  }
  return sheet;
}

// ------------------------------------------------------------------------------------------ busca de exercícios
export function openExercisePicker(ctx, onPick) {
  const st = ctx.st;
  const list = st.filter("exercises").map(([k, e]) => ({ key: k, e, n: normalize(`${e.name} ${e.synonyms} ${e.primary_muscle}`) }));
  openSheet({ title: "Adicionar exercício", left: "Voltar" }, (body, sheet) => {
    body.innerHTML = `<label class="search">${icon("search")}<input type="search" name="q" placeholder="Buscar exercício ou músculo" autocomplete="off"></label>
      <ul class="plain-list food-list" data-results></ul>`;
    const draw = () => {
      const tokens = normalize(body.querySelector("[name=q]").value).split(/\s+/).filter(Boolean);
      const found = list.filter((x) => tokens.every((t) => x.n.includes(t))).sort((a, b) => a.e.name.localeCompare(b.e.name)).slice(0, 60);
      body.querySelector("[data-results]").innerHTML = found.length ? found.map((x) => `<li><button type="button" class="row-btn" data-ex="${esc(x.key)}">
        <span><b>${esc(x.e.name)}</b><small>${esc([x.e.primary_muscle, x.e.equipment].filter(Boolean).join(" · "))}</small></span>${icon("plus")}</button></li>`).join("")
        : `<li class="empty">${list.length ? "Nada encontrado." : "Catálogo de exercícios vazio: importe os dados do PC."}</li>`;
    };
    body.querySelector("[name=q]").addEventListener("input", draw);
    body.addEventListener("click", (e) => {
      const x = e.target.closest("[data-ex]");
      if (x) { haptic(); sheet.close(); onPick(x.dataset.ex); }
    });
    draw();
  });
}

export { dateLabel };
