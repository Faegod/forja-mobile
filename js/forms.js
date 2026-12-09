// Telas de registro simples (cada uma numa folha): água, sono, check-in, peso, medidas, suplementos, hábitos,
// desconforto, foto, check-in semanal, compras e metas. Campos essenciais, valores do último registro já
// preenchidos e salvamento em um toque.
import { today, nowIso } from "./store.js";
import { Actions } from "./actions.js";
import {
  $, $$, esc, fmt, fmtInt, dateLabel, hhmm, haptic, toast, errorToast, openSheet, confirmSheet, stepper, bindSteppers,
  parseNum, scale, chips, bindChoices, icon,
} from "./ui.js";

// ------------------------------------------------------------------------------------------ peças comuns
export function dateChip(value = today(), { name = "date", max = today() } = {}) {
  return `<label class="date-chip">${icon("calendar")}<span>${esc(dateLabel(value))}</span>
    <input type="date" name="${name}" value="${esc(value)}" ${max ? `max="${max}"` : ""} required></label>`;
}

export function bindDateChip(root, onChange = () => {}) {
  root.addEventListener("change", (e) => {
    const input = e.target.closest(".date-chip input");
    if (!input) return;
    if (!input.value) input.value = today();
    input.parentElement.querySelector("span").textContent = dateLabel(input.value);
    onChange(input.value);
  });
}

const field = (body, name) => body.querySelector(`[name="${name}"]`);
const val = (body, name) => field(body, name)?.value ?? "";
const numOrNull = (v) => { const n = parseNum(v); return Number.isFinite(n) ? n : null; };

async function saveAndClose(sheet, ctx, fn, message) {
  try {
    await fn();
    haptic("success");
    sheet.close(true);
    toast(message);
    ctx.refresh();
  } catch (error) {
    errorToast(error);
  }
}

function deleteButton(label = "Excluir registro") {
  return `<button type="button" class="btn danger block" data-delete>${icon("trash")} ${esc(label)}</button>`;
}

export async function removeRecord(ctx, table, key, sheet, what = "este registro") {
  const sent = ctx.actions.wasSent(table, key);
  const ok = await confirmSheet({ title: `Excluir ${what}?`, destructive: true, confirm: "Excluir",
    message: sent ? "Ele já foi enviado ao PC e continuará lá. Exclua também no PC, se quiser." : "" });
  if (!ok) return;
  try {
    await ctx.actions.remove(table, key);
    sheet?.close(true);
    toast("Registro excluído.");
    ctx.refresh();
  } catch (error) { errorToast(error); }
}

// ------------------------------------------------------------------------------------------ água
export function openWater(ctx) {
  const st = ctx.st;
  const target = st.get("user_profile", "k.user_profile.1")?.water_ml_target || 0;
  openSheet({ title: "Água", left: "Fechar" }, (body, sheet) => {
    let date = today();
    const draw = () => {
      const total = ctx.actions.waterTotal(date);
      const pct = target ? Math.min(1, total / target) : 0;
      const entries = st.filter("water_logs", (r) => r.log_date === date).sort((a, b) => b[1].created_at.localeCompare(a[1].created_at));
      body.querySelector("[data-total]").textContent = fmtInt(total);
      body.querySelector("[data-goal]").textContent = target ? `de ${fmtInt(target)} mL` : "mL hoje";
      body.querySelector(".ring").style.setProperty("--p", pct);
      body.querySelector("[data-entries]").innerHTML = entries.length ? entries.map(([key, r]) => `
        <li><span>${icon("drop", "tint-blue")}<b>${r.amount_ml > 0 ? "+" : ""}${fmtInt(r.amount_ml)} mL</b></span>
        <small>${esc(r.created_at.slice(11, 16))}</small>
        <button type="button" class="icon-btn" data-del="${esc(key)}" aria-label="Excluir">${icon("close")}</button></li>`).join("")
        : `<li class="empty">Nenhum registro neste dia.</li>`;
    };
    body.innerHTML = `<div class="center-stack">${dateChip(date)}
      <div class="ring" aria-hidden="true"><div class="ring-inner"><b data-total>0</b><small data-goal></small></div></div></div>
      <div class="quick-grid">
        <button type="button" class="quick" data-add="250">${icon("drop")}<b>250 mL</b><small>copo</small></button>
        <button type="button" class="quick" data-add="500">${icon("drop")}<b>500 mL</b><small>garrafa</small></button>
      </div>
      <div class="card row-card">${stepper({ name: "custom", value: 300, step: 50, min: -2000, max: 3000, digits: 0, unit: "mL" })}
        <button type="button" class="btn primary" data-custom>Adicionar</button></div>
      <h3 class="section-title">Registros do dia</h3><ul class="plain-list" data-entries></ul>`;
    bindSteppers(body);
    bindDateChip(body, (d) => { date = d; draw(); });
    const add = async (ml) => {
      try {
        const key = await ctx.actions.addWater(ml, date);
        haptic("success");
        draw();
        ctx.refresh();
        toast(`${ml > 0 ? "+" : ""}${fmtInt(ml)} mL registrados`, { action: "Desfazer", onAction: async () => {
          await ctx.actions.remove("water_logs", key); draw(); ctx.refresh();
        } });
      } catch (error) { errorToast(error); }
    };
    body.addEventListener("click", async (e) => {
      const quick = e.target.closest("[data-add]");
      if (quick) return add(Number(quick.dataset.add));
      if (e.target.closest("[data-custom]")) return add(Math.round(parseNum(val(body, "custom"))));
      const del = e.target.closest("[data-del]");
      if (del) { await removeRecord(ctx, "water_logs", del.dataset.del, null, "este registro de água"); draw(); }
    });
    draw();
  });
}

// ------------------------------------------------------------------------------------------ sono
const minutesBetween = (bed, wake) => {
  const [bh, bm] = bed.split(":").map(Number);
  const [wh, wm] = wake.split(":").map(Number);
  let m = wh * 60 + wm - (bh * 60 + bm);
  if (m <= 0) m += 24 * 60;
  return m;
};

export function openSleep(ctx, { date = today() } = {}) {
  const st = ctx.st;
  openSheet({ title: "Sono", right: "Salvar", onRight: (sheet) => sheet.save(sheet) }, (body, sheet) => {
    sheet.save = save;
    const fill = (d) => {
      const rec = st.find("daily_checkins", (r) => r.log_date === d)?.[1] || {};
      const last = st.filter("daily_checkins", (r) => r.bed_time && r.wake_time && r.log_date < d)
        .sort((a, b) => b[1].log_date.localeCompare(a[1].log_date))[0]?.[1] || {};
      const bed = rec.bed_time || last.bed_time || "23:00";
      const wake = rec.wake_time || last.wake_time || "07:00";
      body.innerHTML = `<div class="center-stack">${dateChip(d)}<p class="hint">Noite que terminou nesta data.</p></div>
        <div class="time-pair">
          <label class="time-card">${icon("moon")}<small>Deitou</small><input type="time" name="bed_time" value="${esc(bed)}"></label>
          <label class="time-card">${icon("clock")}<small>Acordou</small><input type="time" name="wake_time" value="${esc(wake)}"></label>
        </div>
        <div class="card">${stepper({ name: "sleep_hours", label: "Horas dormidas", value: fmt(rec.sleep_hours ?? 0, 2), step: 0.25, min: 0, max: 20, digits: 2, unit: "h" })}
          <p class="hint" data-calc></p></div>
        <h3 class="section-title">Qualidade do sono</h3>
        ${scale({ name: "sleep_quality", value: rec.sleep_quality, low: "Péssima", high: "Ótima" })}
        <h3 class="section-title">Como acordou</h3>
        ${scale({ name: "wake_feeling", value: rec.wake_feeling, low: "Cansado", high: "Descansado" })}
        <div class="card stack">
          ${stepper({ name: "awakenings", label: "Despertares", value: rec.awakenings ?? 0, step: 1, min: 0, max: 30, digits: 0 })}
          ${stepper({ name: "sleep_latency_min", label: "Tempo para dormir", value: rec.sleep_latency_min ?? "", step: 5, min: 0, max: 300, digits: 0, unit: "min" })}
          ${stepper({ name: "nap_minutes", label: "Cochilo", value: rec.nap_minutes ?? "", step: 10, min: 0, max: 600, digits: 0, unit: "min" })}
        </div>
        <label class="field"><span>Observações</span><textarea name="sleep_notes" rows="2" maxlength="250" placeholder="Opcional">${esc(rec.sleep_notes || "")}</textarea></label>`;
      if (rec.sleep_hours === null || rec.sleep_hours === undefined) recalc(true);
      else recalc(false);
    };
    const recalc = (apply) => {
      const bed = val(body, "bed_time");
      const wake = val(body, "wake_time");
      if (!bed || !wake) return;
      const minutes = minutesBetween(bed, wake);
      const latency = numOrNull(val(body, "sleep_latency_min")) || 0;
      const hours = Math.max(0, (minutes - latency) / 60);
      body.querySelector("[data-calc]").textContent = `Pelos horários: ${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, "0")} na cama`;
      if (apply) field(body, "sleep_hours").value = String(Number(hours.toFixed(2))).replace(".", ",");
    };
    fill(date);
    bindSteppers(body, (input) => { if (input.name === "sleep_latency_min") recalc(true); });
    const choice = bindChoices(body);
    bindDateChip(body, (d) => fill(d));
    body.addEventListener("change", (e) => { if (["bed_time", "wake_time", "sleep_latency_min"].includes(e.target.name)) recalc(true); });
    async function save(sheet) {
      await saveAndClose(sheet, ctx, () => ctx.actions.saveSleep({
        date: val(body, "date"), bed_time: val(body, "bed_time"), wake_time: val(body, "wake_time"),
        sleep_hours: numOrNull(val(body, "sleep_hours")), sleep_quality: choice("sleep_quality"),
        wake_feeling: choice("wake_feeling"), awakenings: numOrNull(val(body, "awakenings")),
        sleep_latency_min: numOrNull(val(body, "sleep_latency_min")), nap_minutes: numOrNull(val(body, "nap_minutes")),
        sleep_notes: val(body, "sleep_notes"),
      }), "Sono registrado");
    }
  });
}

// ------------------------------------------------------------------------------------------ check-in diário
export function openCheckin(ctx, { date = today() } = {}) {
  openSheet({ title: "Check-in do dia", right: "Salvar", onRight: (sheet) => sheet.save(sheet) }, (body, sheet) => {
    sheet.save = save;
    const fill = (d) => {
      const rec = ctx.st.find("daily_checkins", (r) => r.log_date === d)?.[1] || {};
      body.innerHTML = `<div class="center-stack">${dateChip(d)}</div>
        <h3 class="section-title">Disposição</h3>${scale({ name: "energy_level", value: rec.energy_level, low: "Sem energia", high: "Com energia" })}
        <h3 class="section-title">Fadiga</h3>${scale({ name: "fatigue_level", value: rec.fatigue_level, low: "Nenhuma", high: "Exausto" })}
        <h3 class="section-title">Dor muscular</h3>${scale({ name: "soreness_level", value: rec.soreness_level, low: "Nenhuma", high: "Muita" })}
        <h3 class="section-title">Apetite</h3>${scale({ name: "appetite_level", value: rec.appetite_level, low: "Pouco", high: "Muito" })}
        <label class="field"><span>Como está o humor e o dia?</span><textarea name="notes" rows="3" maxlength="250" placeholder="Opcional">${esc(rec.notes || "")}</textarea></label>`;
    };
    fill(date);
    const choice = bindChoices(body);
    bindDateChip(body, (d) => fill(d));
    async function save(sheet) {
      await saveAndClose(sheet, ctx, () => ctx.actions.saveCheckin({ date: val(body, "date"),
        energy_level: choice("energy_level"), fatigue_level: choice("fatigue_level"),
        soreness_level: choice("soreness_level"), appetite_level: choice("appetite_level"), notes: val(body, "notes") }),
      "Check-in registrado");
    }
  });
}

// ------------------------------------------------------------------------------------------ peso
export function openWeight(ctx, { date = today() } = {}) {
  const st = ctx.st;
  openSheet({ title: "Peso", right: "Salvar", onRight: (sheet) => sheet.save(sheet) }, (body, sheet) => {
    sheet.save = save;
    const fill = (d) => {
      const found = st.find("weight_logs", (r) => r.log_date === d);
      const last = st.filter("weight_logs", (r) => r.log_date <= d).sort((a, b) => b[1].log_date.localeCompare(a[1].log_date))[0]?.[1];
      const value = found?.[1].weight_kg ?? last?.weight_kg ?? st.get("user_profile", "k.user_profile.1")?.weight_kg ?? 70;
      body.innerHTML = `<div class="center-stack">${dateChip(d)}</div>
        <div class="big-number">${stepper({ name: "weight", value: fmt(value, 2), step: 0.1, min: 25.1, max: 349.9, digits: 2, unit: "kg" })}</div>
        ${last && !found ? `<p class="hint center">Último: ${fmt(last.weight_kg, 2)} kg · ${esc(dateLabel(last.log_date))}</p>` : ""}
        <label class="field"><span>Observação</span><input name="notes" maxlength="200" placeholder="Opcional (ex.: em jejum)" value="${esc(found?.[1].notes || "")}"></label>
        ${found ? deleteButton() : ""}`;
      body.querySelector("[data-delete]")?.addEventListener("click", () => removeRecord(ctx, "weight_logs", found[0], sheet, "esta pesagem"));
    };
    fill(date);
    bindSteppers(body);
    bindDateChip(body, (d) => fill(d));
    async function save(s) {
      await saveAndClose(s, ctx, () => ctx.actions.saveWeight({ date: val(body, "date"), weight: val(body, "weight"),
        notes: val(body, "notes") }), "Peso registrado");
    }
  });
}

// ------------------------------------------------------------------------------------------ medidas
export function openMeasures(ctx, { date = today() } = {}) {
  const st = ctx.st;
  openSheet({ title: "Medidas", right: "Salvar", onRight: (sheet) => sheet.save(sheet) }, (body, sheet) => {
    sheet.save = save;
    const fill = (d) => {
      const found = st.find("body_measurements", (r) => r.log_date === d);
      const last = st.filter("body_measurements", (r) => r.log_date < d).sort((a, b) => b[1].log_date.localeCompare(a[1].log_date))[0]?.[1] || {};
      const rec = found?.[1] || {};
      body.innerHTML = `<div class="center-stack">${dateChip(d)}<p class="hint">Preencha só o que mediu. Em cinza, a última medida.</p></div>
        <div class="card form-list">${Object.entries(Actions.MEASURES).map(([k, [label]]) => `
          <label class="form-row"><span>${esc(label)}</span><input name="${k}" inputmode="decimal" autocomplete="off"
            placeholder="${last[k] != null ? esc(fmt(last[k], 1)) : "—"}" value="${rec[k] != null ? esc(fmt(rec[k], 1)) : ""}">
            <small>${k === "body_fat_pct" ? "%" : "cm"}</small></label>`).join("")}</div>
        <label class="field"><span>Observação</span><input name="notes" maxlength="250" placeholder="Opcional" value="${esc(rec.notes || "")}"></label>
        ${found ? deleteButton() : ""}`;
      body.querySelector("[data-delete]")?.addEventListener("click", () => removeRecord(ctx, "body_measurements", found[0], sheet, "estas medidas"));
    };
    fill(date);
    bindDateChip(body, (d) => fill(d));
    async function save(s) {
      const input = { date: val(body, "date"), notes: val(body, "notes") };
      for (const k of Object.keys(Actions.MEASURES)) input[k] = numOrNull(val(body, k));
      await saveAndClose(s, ctx, () => ctx.actions.saveMeasurements(input), "Medidas registradas");
    }
  });
}

// ------------------------------------------------------------------------------------------ suplementos
export function openSupplements(ctx) {
  const st = ctx.st;
  openSheet({ title: "Suplementos", left: "Fechar" }, (body) => {
    let date = today();
    const draw = () => {
      const all = st.filter("supplements", (s) => s.status === "ativo").sort((a, b) => (a[1].time || "99").localeCompare(b[1].time || "99"));
      const due = all.filter(([, s]) => ctx.actions.suppDue(s, date));
      const others = all.filter(([, s]) => !ctx.actions.suppDue(s, date));
      const addMeals = st.getMeta("pref:supp_meals", false);
      const row = ([key, s]) => {
        const logs = st.filter("supplement_logs", (r) => r.supplement_id === key && r.log_date === date);
        const done = logs.length > 0;
        return `<li class="supp ${done ? "done" : ""}">
          <div><b>${esc(s.name)}</b><small>${fmt(s.serving, 2)} ${esc(s.unit)}${s.time ? ` · ${esc(s.time)}` : ""}${s.instructions ? ` · ${esc(s.instructions)}` : ""}</small>
          ${logs.map(([lk, l]) => `<span class="taken">${icon("check")} ${esc(l.log_time)} <button type="button" class="link small" data-undo="${esc(lk)}">desfazer</button></span>`).join("")}</div>
          <button type="button" class="btn ${done ? "ghost" : "primary"}" data-take="${esc(key)}">${done ? "+ Dose" : "Tomei"}</button></li>`;
      };
      body.querySelector("[data-list]").innerHTML = !all.length
        ? `<div class="empty-card">${icon("pill")}<p>Nenhum suplemento cadastrado. Cadastre no PC e importe aqui.</p></div>`
        : `${due.length ? `<ul class="plain-list supp-list">${due.map(row).join("")}</ul>` : `<p class="hint">Nada previsto para este dia.</p>`}
           ${others.length ? `<h3 class="section-title">Outros</h3><ul class="plain-list supp-list">${others.map(row).join("")}</ul>` : ""}`;
      field(body, "meals").checked = addMeals;
    };
    body.innerHTML = `<div class="center-stack">${dateChip(date)}</div><div data-list></div>
      <label class="switch-row"><span>Lançar na alimentação<small>Quando o suplemento está ligado a um alimento (g ou mL)</small></span>
        <input type="checkbox" switch name="meals"></label>`;
    bindDateChip(body, (d) => { date = d; draw(); });
    body.addEventListener("change", async (e) => {
      if (e.target.name === "meals") await st.transaction(() => st.setMeta("pref:supp_meals", e.target.checked));
    });
    body.addEventListener("click", async (e) => {
      const take = e.target.closest("[data-take]");
      if (take) {
        try {
          const s = st.get("supplements", take.dataset.take);
          const wantMeals = st.getMeta("pref:supp_meals", false) && s.food_id && ["g", "ml"].includes(s.unit);
          const time = date === today() ? hhmm() : (s.time || "12:00");
          await ctx.actions.logSupplement({ supplement: take.dataset.take, date, time, addToMeals: Boolean(wantMeals) });
          haptic("success");
          toast(`${s.name} registrado`);
          draw();
          ctx.refresh();
        } catch (error) { errorToast(error); }
      }
      const undo = e.target.closest("[data-undo]");
      if (undo) {
        try { await ctx.actions.remove("supplement_logs", undo.dataset.undo); draw(); ctx.refresh(); } catch (error) { errorToast(error); }
      }
    });
    draw();
  });
}

// ------------------------------------------------------------------------------------------ hábitos
export function openHabits(ctx) {
  const st = ctx.st;
  openSheet({ title: "Hábitos", left: "Fechar" }, (body) => {
    let date = today();
    const draw = () => {
      const habits = st.filter("habits", (h) => h.source === "manual" && h.status === "ativo")
        .filter(([k, h]) => ctx.actions.habitDue(k, h, date))
        .sort((a, b) => (a[1].time || "99").localeCompare(b[1].time || "99"));
      body.querySelector("[data-list]").innerHTML = habits.length ? habits.map(([key, h]) => {
        const log = st.find("habit_logs", (r) => r.habit_id === key && r.log_date === date)?.[1];
        if (h.tracking === "conclusao") {
          const done = log && log.value === 1;
          const missed = log && log.declared_missed;
          return `<li class="habit ${done ? "done" : ""} ${missed ? "missed" : ""}">
            <button type="button" class="check-btn" data-done="${esc(key)}" aria-pressed="${done}">${icon("check")}</button>
            <div><b>${esc(h.name)}</b><small>${h.time ? esc(h.time) + " · " : ""}${missed ? "Não feito hoje" : done ? "Concluído" : "Toque para concluir"}</small></div>
            <button type="button" class="link small" data-miss="${esc(key)}">${missed ? "desfazer" : "não fiz"}</button></li>`;
        }
        const unit = h.unit || (h.tracking === "duracao" ? "min" : "");
        return `<li class="habit qty"><div><b>${esc(h.name)}</b><small>Meta: ${h.target ? fmt(h.target, 1) : "—"} ${esc(unit)}${log?.value != null ? ` · registrado ${fmt(log.value, 1)}` : ""}</small></div>
          <div class="qty-row">${stepper({ name: "h:" + key, value: log?.value ?? "", step: h.tracking === "quantidade" && (h.target || 0) >= 1000 ? 500 : 1, min: 0, max: 100000, digits: 1, unit })}
          <button type="button" class="btn primary" data-value="${esc(key)}">Salvar</button></div></li>`;
      }).join("") : `<div class="empty-card">${icon("checkCircle")}<p>Nenhum hábito manual para este dia. Hábitos são criados no PC.</p></div>`;
    };
    body.innerHTML = `<div class="center-stack">${dateChip(date)}</div><ul class="plain-list habit-list" data-list></ul>
      <p class="hint">Hábitos ligados a água, treino, sono e refeições se completam sozinhos com esses registros.</p>`;
    bindSteppers(body);
    bindDateChip(body, (d) => { date = d; draw(); });
    const log = async (args, message) => {
      try { await ctx.actions.logHabit({ date, ...args }); haptic("success"); if (message) toast(message); draw(); ctx.refresh(); }
      catch (error) { errorToast(error); }
    };
    body.addEventListener("click", async (e) => {
      const done = e.target.closest("[data-done]");
      if (done) {
        const key = done.dataset.done;
        const current = st.find("habit_logs", (r) => r.habit_id === key && r.log_date === date);
        if (current && current[1].value === 1) {
          try { await ctx.actions.remove("habit_logs", current[0]); draw(); ctx.refresh(); } catch (error) { errorToast(error); }
        } else await log({ habit: key, done: true });
      }
      const miss = e.target.closest("[data-miss]");
      if (miss) {
        const key = miss.dataset.miss;
        const current = st.find("habit_logs", (r) => r.habit_id === key && r.log_date === date);
        if (current && current[1].declared_missed) {
          try { await ctx.actions.remove("habit_logs", current[0]); draw(); ctx.refresh(); } catch (error) { errorToast(error); }
        } else await log({ habit: key, missed: true });
      }
      const value = e.target.closest("[data-value]");
      if (value) await log({ habit: value.dataset.value, value: parseNum(val(body, "h:" + value.dataset.value)) }, "Hábito registrado");
    });
    draw();
  });
}

// ------------------------------------------------------------------------------------------ desconforto
const REGIONS = ["Lombar", "Ombro", "Joelho", "Cotovelo", "Punho", "Pescoço", "Quadril", "Tornozelo", "Costas"];
export function openDiscomfort(ctx, { key = null } = {}) {
  const rec = key ? ctx.st.get("discomfort_logs", key) : null;
  openSheet({ title: "Dor ou desconforto", right: "Salvar", onRight: (sheet) => sheet.save(sheet) }, (body, sheet) => {
    const region = rec?.region || "";
    body.innerHTML = `<div class="center-stack">${dateChip(rec?.log_date || today())}</div>
      <h3 class="section-title">Onde?</h3>
      ${chips("region_pick", REGIONS.map((r) => [r, r]), REGIONS.includes(region) ? region : null)}
      <label class="field"><span>Região (detalhe)</span><input name="region" maxlength="60" placeholder="Ex.: ombro direito" value="${esc(region)}"></label>
      <h3 class="section-title">Tipo</h3>
      ${chips("kind", [["muscular", "Muscular"], ["articular", "Articular"], ["aguda", "Aguda"], ["formigamento", "Formigamento"], ["inchaco", "Inchaço"], ["outro", "Outro"]], rec?.kind || "muscular")}
      <h3 class="section-title">Intensidade <b data-int>${rec?.intensity ?? 3}</b>/10</h3>
      <input type="range" name="intensity" min="0" max="10" step="1" value="${rec?.intensity ?? 3}" class="range">
      <h3 class="section-title">Atrapalha o treino?</h3>
      ${chips("impact", [["nenhum", "Não"], ["leve", "Pouco"], ["moderado", "Moderado"], ["impede", "Impede"]], rec?.impact || "nenhum")}
      <label class="field"><span>Observação</span><textarea name="notes" rows="2" maxlength="250" placeholder="Opcional">${esc(rec?.notes || "")}</textarea></label>
      ${key ? deleteButton() : ""}`;
    const choice = bindChoices(body, (name) => {
      if (name === "region_pick") {
        const pick = choice("region_pick");
        if (pick) field(body, "region").value = pick;
      }
    });
    bindDateChip(body);
    field(body, "intensity").addEventListener("input", (e) => { body.querySelector("[data-int]").textContent = e.target.value; });
    field(body, "intensity").addEventListener("change", () => haptic());
    body.querySelector("[data-delete]")?.addEventListener("click", () => removeRecord(ctx, "discomfort_logs", key, sheet));
    async function saveFn() {
      return ctx.actions.saveDiscomfort({ key, date: val(body, "date"), region: val(body, "region") || choice("region_pick") || "",
        kind: choice("kind") || "muscular", intensity: Number(val(body, "intensity")), impact: choice("impact") || "nenhum",
        notes: val(body, "notes") });
    }
    sheet.save = (s) => saveAndClose(s, ctx, saveFn, "Desconforto registrado");
  });
}

// ------------------------------------------------------------------------------------------ foto de progresso
async function toJpeg(file) {
  const bitmap = await createImageBitmap(file);
  const scaleBy = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scaleBy);
  canvas.height = Math.round(bitmap.height * scaleBy);
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  return new Uint8Array(await blob.arrayBuffer());
}

export function openPhoto(ctx) {
  let bytes = null;
  openSheet({ title: "Foto de progresso", right: "Salvar", onRight: (sheet) => sheet.save(sheet) }, (body, sheet) => {
    body.innerHTML = `<div class="center-stack">${dateChip(today())}</div>
      <h3 class="section-title">Pose</h3>${chips("pose", [["Frente", "Frente"], ["Costas", "Costas"], ["Lateral", "Lateral"], ["Livre", "Livre"]], "Frente")}
      <div class="photo-box" data-preview>${icon("camera")}<p>Nenhuma foto escolhida</p></div>
      <div class="quick-grid">
        <label class="quick">${icon("camera")}<b>Câmera</b><input type="file" accept="image/*" capture="environment" hidden></label>
        <label class="quick">${icon("upload")}<b>Galeria</b><input type="file" accept="image/*" hidden></label>
      </div>
      <p class="hint">A foto fica só no celular até você exportar; ela segue para o PC dentro do arquivo.</p>`;
    bindChoices(body);
    bindDateChip(body);
    body.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        bytes = await toJpeg(file);
        const url = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
        body.querySelector("[data-preview]").innerHTML = `<img alt="Prévia da foto" src="${url}">`;
        haptic();
      } catch (error) { errorToast(new Error("Não foi possível ler esta foto.")); }
    });
    async function saveImpl(sheet) {
      if (!bytes) { errorToast(new Error("Escolha ou tire uma foto.")); return; }
      const pose = body.querySelector('[data-chips="pose"] .chip.on')?.dataset.value || "Frente";
      await saveAndClose(sheet, ctx, () => ctx.actions.savePhoto({ date: val(body, "date"), pose, bytes }), "Foto salva");
    }
    sheet.save = saveImpl;
  });
}

// ------------------------------------------------------------------------------------------ check-in semanal
export function openWeekly(ctx) {
  openSheet({ title: "Check-in da semana", right: "Salvar", onRight: (sheet) => save(sheet) }, (body) => {
    const d = new Date();
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    const monday = today(d);
    const rec = ctx.st.get("weekly_checkins", "k.weekly_checkins." + monday);
    body.innerHTML = `<p class="hint">Semana que começou em ${esc(dateLabel(monday, { weekday: false }))}.</p>
      <label class="field"><span>Como foi a semana?</span><textarea name="notes" rows="8" maxlength="1500"
        placeholder="O que foi bem, o que atrapalhou, o que quer mudar na próxima semana…">${esc(rec?.notes || "")}</textarea></label>`;
  });
  async function save(sheet) {
    await saveAndClose(sheet, ctx, () => ctx.actions.saveWeekly({ date: today(), notes: val(sheet.body, "notes") }),
      "Check-in semanal salvo");
  }
}

// ------------------------------------------------------------------------------------------ compras
export function openShopping(ctx) {
  const st = ctx.st;
  openSheet({ title: "Lista de compras", left: "Fechar" }, (body) => {
    const draw = () => {
      const items = st.filter("shopping_items").sort((a, b) => a[1].checked - b[1].checked || a[1].item_name.localeCompare(b[1].item_name));
      body.querySelector("[data-list]").innerHTML = items.length ? items.map(([key, it]) => `
        <li class="shop ${it.checked ? "done" : ""}"><button type="button" class="check-btn" data-toggle="${esc(key)}" aria-pressed="${Boolean(it.checked)}">${icon("check")}</button>
        <div><b>${esc(it.item_name)}</b><small>${esc([it.quantity_label, it.category].filter(Boolean).join(" · "))}</small></div></li>`).join("")
        : `<li class="empty">Lista vazia.</li>`;
    };
    body.innerHTML = `<form class="add-row" data-add><input name="item" maxlength="120" placeholder="Adicionar item" autocomplete="off">
      <button type="submit" class="btn primary" aria-label="Adicionar">${icon("plus")}</button></form>
      <ul class="plain-list shop-list" data-list></ul>`;
    body.querySelector("[data-add]").addEventListener("submit", async (e) => {
      e.preventDefault();
      try { await ctx.actions.addShopping({ name: val(body, "item") }); field(body, "item").value = ""; haptic(); draw(); ctx.refresh(); }
      catch (error) { errorToast(error); }
    });
    body.addEventListener("click", async (e) => {
      const t = e.target.closest("[data-toggle]");
      if (!t) return;
      const item = st.get("shopping_items", t.dataset.toggle);
      try { await ctx.actions.toggleShopping(t.dataset.toggle, !item.checked); haptic(); draw(); ctx.refresh(); } catch (error) { errorToast(error); }
    });
    draw();
  });
}

// ------------------------------------------------------------------------------------------ metas
export function openGoals(ctx) {
  const st = ctx.st;
  openSheet({ title: "Metas", left: "Fechar" }, (body) => {
    const draw = () => {
      const goals = st.filter("user_goals").sort((a, b) => a[1].is_completed - b[1].is_completed || a[1].deadline_date.localeCompare(b[1].deadline_date));
      body.innerHTML = goals.length ? `<ul class="plain-list goal-list">${goals.map(([key, g]) => {
        const span = g.target_value - g.start_value;
        const pct = span ? Math.max(0, Math.min(1, (g.current_value - g.start_value) / span)) : 0;
        return `<li class="goal ${g.is_completed ? "done" : ""}"><div class="goal-head"><b>${esc(g.title)}</b><small>até ${esc(dateLabel(g.deadline_date, { weekday: false }))}</small></div>
          <div class="bar" data-pct="${pct}"><i></i></div>
          <div class="qty-row">${stepper({ name: "g:" + key, value: fmt(g.current_value, 2), step: g.unit === "kg" ? 0.5 : 1, min: -100000, max: 100000, digits: 2, unit: g.unit })}
          <button type="button" class="btn primary" data-save="${esc(key)}">Salvar</button></div>
          <label class="switch-row compact"><span>Concluída</span><input type="checkbox" switch data-done="${esc(key)}" ${g.is_completed ? "checked" : ""}></label></li>`;
      }).join("")}</ul>` : `<div class="empty-card">${icon("target")}<p>Nenhuma meta. Metas são criadas no PC; aqui você atualiza o progresso.</p></div>`;
      $$(".bar", body).forEach((b) => b.style.setProperty("--p", b.dataset.pct));
    };
    bindSteppers(body);
    const update = async (key, extra = {}) => {
      const g = st.get("user_goals", key);
      try {
        await ctx.actions.updateGoal(key, { current: parseNum(val(body, "g:" + key)), completed: g.is_completed, ...extra });
        haptic("success"); toast("Meta atualizada"); ctx.refresh(); draw();
      } catch (error) { errorToast(error); }
    };
    body.addEventListener("click", (e) => { const s = e.target.closest("[data-save]"); if (s) update(s.dataset.save); });
    body.addEventListener("change", (e) => { const d = e.target.closest("[data-done]"); if (d) update(d.dataset.done, { completed: d.checked }); });
    draw();
  });
}

export { nowIso };
