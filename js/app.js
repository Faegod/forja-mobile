// Forja Mobile: diário de registros rápidos. Três abas (Início, Registros, Transferência), dados só no aparelho,
// troca com o PC por arquivo JSON (forja-sync). Sem IA, sem servidor, sem rede.
import schema from "./schema.js";
import { State, today } from "./store.js";
import { IdbAdapter } from "./idb.js";
import { Sync, SyncError } from "./sync.js";
import { Actions, MEAL_TYPES } from "./actions.js";
import { $, $$, esc, fmt, fmtInt, dateLabel, longToday, haptic, toast, errorToast, openSheet, confirmSheet, icon,
  closeAllSheets } from "./ui.js";
import { openWater, openSleep, openCheckin, openWeight, openMeasures, openSupplements, openHabits, openDiscomfort,
  openPhoto, openWeekly, openShopping, openGoals, dateChip, bindDateChip, removeRecord } from "./forms.js";
import { openMeal } from "./meal.js";
import { openWorkout, hasDraft } from "./workout.js";

const ctx = { st: null, actions: null, sync: null, refresh: () => render() };
let tab = "inicio";
let recordsFilter = "tudo";
let recordsDays = 21;

// ------------------------------------------------------------------------------------------ início
function homeStatus() {
  const st = ctx.st;
  const d = today();
  const profile = st.get("user_profile", "k.user_profile.1");
  const water = ctx.actions.waterTotal(d);
  const meals = st.filter("meal_entries", (e) => e.log_date === d);
  const kcal = st.filter("meal_logs", (l) => l.log_date === d).reduce((s, [, l]) => s + l.kcal, 0);
  const sessions = st.filter("workout_sessions", (s) => s.session_date === d);
  const checkin = st.find("daily_checkins", (r) => r.log_date === d)?.[1];
  const weight = st.find("weight_logs", (r) => r.log_date === d)?.[1];
  const lastWeight = st.filter("weight_logs").sort((a, b) => b[1].log_date.localeCompare(a[1].log_date))[0]?.[1];
  const supps = st.filter("supplements", (s) => ctx.actions.suppDue(s, d));
  const suppDone = supps.filter(([k]) => st.find("supplement_logs", (l) => l.supplement_id === k && l.log_date === d)).length;
  const habits = st.filter("habits", (h) => h.source === "manual").filter(([k, h]) => ctx.actions.habitDue(k, h, d));
  const habitDone = habits.filter(([k]) => st.find("habit_logs", (l) => l.habit_id === k && l.log_date === d && !l.declared_missed)).length;
  const shopping = st.filter("shopping_items", (i) => !i.checked).length;
  const measures = st.find("body_measurements", (r) => r.log_date === d);
  const discomfort = st.filter("discomfort_logs", (r) => r.log_date === d).length;
  const photos = st.filter("progress_photos", (r) => r.log_date === d).length;
  const goals = st.filter("user_goals", (g) => !g.is_completed).length;
  const monday = (() => { const x = new Date(); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return today(x); })();
  const weekly = st.get("weekly_checkins", "k.weekly_checkins." + monday);
  return {
    meal: [meals.length ? `${fmtInt(kcal)} kcal` : "Nada hoje", meals.length ? (meals.length === 1 ? "1 refeição" : `${meals.length} refeições`)
      : (profile ? `meta ${fmtInt(profile.calories_target)} kcal` : ""), meals.length > 0],
    workout: hasDraft(st) ? ["Em andamento", "toque para continuar", "live"]
      : sessions.length ? ["Feito", sessions.map(([, s]) => s.title).join(", "), true] : ["Não treinou", "escolha a ficha", false],
    water: [`${fmtInt(water)} mL`, profile?.water_ml_target ? `de ${fmtInt(profile.water_ml_target)} mL` : "hoje", water > 0,
      profile?.water_ml_target ? Math.min(1, water / profile.water_ml_target) : null],
    sleep: checkin?.sleep_hours != null ? [`${fmt(checkin.sleep_hours, 1)} h`, checkin.sleep_quality ? `qualidade ${checkin.sleep_quality}/5` : "", true]
      : ["Registrar", "noite passada", false],
    checkin: checkin?.energy_level ? [`Energia ${checkin.energy_level}/5`, checkin.fatigue_level ? `fadiga ${checkin.fatigue_level}/5` : "", true]
      : ["Como está?", "disposição e fadiga", false],
    weight: weight ? [`${fmt(weight.weight_kg, 1)} kg`, "hoje", true] : [lastWeight ? `${fmt(lastWeight.weight_kg, 1)} kg` : "—",
      lastWeight ? dateLabel(lastWeight.log_date) : "sem pesagens", false],
    supps: supps.length ? [`${suppDone}/${supps.length}`, "tomados hoje", suppDone === supps.length] : ["—", "nada previsto", false],
    habits: habits.length ? [`${habitDone}/${habits.length}`, "concluídos", habitDone === habits.length] : ["—", "nada previsto", false],
    measures: [measures ? "Hoje" : "Medidas", measures ? "registradas" : "cintura, braço…", Boolean(measures)],
    discomfort: [discomfort ? `${discomfort} hoje` : "Dor", discomfort ? "registrado" : "ou desconforto", discomfort > 0],
    photo: [photos ? `${photos} hoje` : "Foto", "de progresso", photos > 0],
    weekly: [weekly ? "Feito" : "Semana", weekly ? "check-in salvo" : "como foi?", Boolean(weekly)],
    shopping: [shopping ? `${shopping} itens` : "Lista", shopping ? "a comprar" : "de compras", false],
    goals: [goals ? `${goals} ativas` : "Metas", "atualizar progresso", false],
  };
}

const TILES = [
  ["meal", "Refeição", "meal", "orange", () => openMeal(ctx), "big"],
  ["workout", "Treino", "dumbbell", "green", () => openWorkout(ctx), "big"],
  ["water", "Água", "drop", "blue", () => openWater(ctx), "big"],
  ["sleep", "Sono", "moon", "purple", () => openSleep(ctx)],
  ["checkin", "Check-in", "pulse", "amber", () => openCheckin(ctx)],
  ["weight", "Peso", "scale", "cyan", () => openWeight(ctx)],
  ["supps", "Suplementos", "pill", "green", () => openSupplements(ctx)],
  ["habits", "Hábitos", "checkCircle", "blue", () => openHabits(ctx)],
  ["measures", "Medidas", "ruler", "cyan", () => openMeasures(ctx)],
  ["discomfort", "Desconforto", "bandage", "rose", () => openDiscomfort(ctx)],
  ["photo", "Foto", "camera", "purple", () => openPhoto(ctx)],
  ["weekly", "Semana", "calendar", "amber", () => openWeekly(ctx)],
  ["shopping", "Compras", "cart", "orange", () => openShopping(ctx)],
  ["goals", "Metas", "target", "rose", () => openGoals(ctx)],
];

function renderHome(view) {
  const status = homeStatus();
  const pending = pendingCount();
  const empty = !ctx.st.rows("foods").size && !ctx.st.rows("routines").size;
  view.innerHTML = `<header class="large-title"><p>${esc(longToday())}</p><h1>Hoje</h1></header>
    ${empty ? `<button type="button" class="banner" data-go="transferencia">${icon("download")}<span><b>Traga seus dados do PC</b>
      <small>Plano alimentar, fichas de treino, suplementos e hábitos chegam num arquivo.</small></span>${icon("chevron")}</button>` : ""}
    <div class="tiles big">${TILES.filter((t) => t[5]).map(tileHtml(status)).join("")}</div>
    <div class="tiles">${TILES.filter((t) => !t[5]).map(tileHtml(status)).join("")}</div>
    ${pending ? `<button type="button" class="banner subtle" data-go="transferencia">${icon("upload")}<span><b>${pending} registro${pending > 1 ? "s" : ""} para enviar ao PC</b>
      <small>Exporte quando quiser; nada sai do celular sozinho.</small></span>${icon("chevron")}</button>` : ""}`;
  for (const el of $$("[data-p]", view)) el.style.setProperty("--p", el.dataset.p);
}

const tileHtml = (status) => ([key, label, ico, color]) => {
  const [value, sub, done, progress] = status[key];
  return `<button type="button" class="tile ${color} ${done === true ? "done" : ""} ${done === "live" ? "live" : ""}" data-tile="${key}">
    <span class="tile-ico">${icon(ico)}</span><span class="tile-label">${esc(label)}</span>
    <b class="tile-value">${esc(value)}</b><small class="tile-sub">${esc(sub)}</small>
    ${progress != null ? `<span class="tile-bar" data-p="${progress}"><i></i></span>` : ""}
    ${key === "water" ? `<span class="tile-quick" role="button" tabindex="0" data-quick-water aria-label="Adicionar 250 mL">+250</span>` : ""}</button>`;
};

// ------------------------------------------------------------------------------------------ registros
const FILTERS = [["tudo", "Tudo"], ["refeicoes", "Refeições"], ["treinos", "Treinos"], ["agua", "Água"], ["sono", "Sono e check-in"],
  ["corpo", "Peso e medidas"], ["suplementos", "Suplementos"], ["habitos", "Hábitos"], ["outros", "Outros"]];

function recordItems(since) {
  const st = ctx.st;
  const out = [];
  const push = (group, table, key, date, time, ico, color, title, sub, open) => out.push({ group, table, key, date, time, ico, color, title, sub, open });
  for (const [k, e] of st.filter("meal_entries", (e) => e.log_date >= since)) {
    const logs = ctx.actions.mealItems(k).map(([, l]) => l);
    const label = (e.slot_id && st.get("meal_plan_slots", e.slot_id)?.name) || MEAL_TYPES[e.meal_type] || "Refeição";
    push("refeicoes", "meal_entries", k, e.log_date, e.meal_time, "meal", "orange", label + (e.title ? ` · ${e.title}` : ""),
      `${fmtInt(logs.reduce((s, l) => s + l.kcal, 0))} kcal · ${logs.map((l) => l.food_name).slice(0, 3).join(", ")}${logs.length > 3 ? "…" : ""}`,
      () => openMeal(ctx, { entry: k }));
  }
  for (const [k, l] of st.filter("meal_logs", (l) => l.log_date >= since && !l.entry_id)) {
    push("refeicoes", "meal_logs", k, l.log_date, l.meal_time, "meal", "orange", `${MEAL_TYPES[l.meal_type] || "Refeição"} · ${l.food_name}`,
      `${fmtInt(l.kcal)} kcal · ${fmt(l.grams, 0)} g`, null);
  }
  for (const [k, s] of st.filter("workout_sessions", (s) => s.session_date >= since)) {
    push("treinos", "workout_sessions", k, s.session_date, s.created_at.slice(11, 16), "dumbbell", "green", s.title,
      `${s.total_sets} séries · ${fmtInt(s.total_volume_kg)} kg · ${s.duration_minutes} min${s.prs_count ? ` · ${s.prs_count} recorde${s.prs_count > 1 ? "s" : ""}` : ""}`,
      () => openWorkout(ctx, { session: k }));
  }
  for (const [k, w] of st.filter("water_logs", (w) => w.log_date >= since)) {
    push("agua", "water_logs", k, w.log_date, w.created_at.slice(11, 16), "drop", "blue", `${w.amount_ml > 0 ? "+" : ""}${fmtInt(w.amount_ml)} mL de água`, "", null);
  }
  for (const [, c] of st.filter("daily_checkins", (c) => c.log_date >= since)) {
    if (c.sleep_hours != null || c.bed_time) {
      push("sono", "daily_checkins", null, c.log_date, c.wake_time || "", "moon", "purple", `Sono · ${fmt(c.sleep_hours, 2)} h`,
        [c.bed_time && c.wake_time ? `${c.bed_time} → ${c.wake_time}` : "", c.sleep_quality ? `qualidade ${c.sleep_quality}/5` : "",
          c.awakenings != null ? `${c.awakenings} despertar${c.awakenings === 1 ? "" : "es"}` : ""].filter(Boolean).join(" · "),
        () => openSleep(ctx, { date: c.log_date }));
    }
    if (c.energy_level || c.fatigue_level || c.soreness_level || c.appetite_level) {
      push("sono", "daily_checkins", null, c.log_date, "", "pulse", "amber", "Check-in do dia",
        [c.energy_level && `energia ${c.energy_level}`, c.fatigue_level && `fadiga ${c.fatigue_level}`, c.soreness_level && `dor ${c.soreness_level}`,
          c.appetite_level && `apetite ${c.appetite_level}`].filter(Boolean).join(" · "), () => openCheckin(ctx, { date: c.log_date }));
    }
  }
  for (const [, w] of st.filter("weight_logs", (w) => w.log_date >= since)) {
    push("corpo", "weight_logs", null, w.log_date, "", "scale", "cyan", `Peso · ${fmt(w.weight_kg, 2)} kg`, w.notes || "", () => openWeight(ctx, { date: w.log_date }));
  }
  for (const [, m] of st.filter("body_measurements", (m) => m.log_date >= since)) {
    const parts = Object.entries(Actions.MEASURES).filter(([k2]) => m[k2] != null).map(([k2, [label]]) => `${label.toLowerCase()} ${fmt(m[k2], 1)}`);
    push("corpo", "body_measurements", null, m.log_date, "", "ruler", "cyan", "Medidas", parts.slice(0, 3).join(" · "), () => openMeasures(ctx, { date: m.log_date }));
  }
  for (const [k, l] of st.filter("supplement_logs", (l) => l.log_date >= since)) {
    const s = st.get("supplements", l.supplement_id);
    push("suplementos", "supplement_logs", k, l.log_date, l.log_time, "pill", "green", s?.name || "Suplemento",
      `${fmt(l.quantity, 2)} ${l.unit}${l.meal_entry_id ? " · lançado na alimentação" : ""}`, null);
  }
  for (const [k, l] of st.filter("habit_logs", (l) => l.log_date >= since)) {
    const h = st.get("habits", l.habit_id);
    push("habitos", "habit_logs", k, l.log_date, "", "checkCircle", "blue", h?.name || "Hábito",
      l.declared_missed ? "não feito" : h?.tracking === "conclusao" ? (l.value ? "concluído" : "não concluído") : `${fmt(l.value, 1)} ${h?.unit || ""}`, null);
  }
  for (const [k, l] of st.filter("discomfort_logs", (l) => l.log_date >= since)) {
    push("outros", "discomfort_logs", k, l.log_date, "", "bandage", "rose", `Desconforto · ${l.region}`, `intensidade ${l.intensity}/10 · ${l.kind}`,
      () => openDiscomfort(ctx, { key: k }));
  }
  for (const [k, p] of st.filter("progress_photos", (p) => p.log_date >= since)) {
    push("outros", "progress_photos", k, p.log_date, p.created_at.slice(11, 16), "camera", "purple", `Foto · ${p.pose_label}`, "", null);
  }
  for (const [k, w] of st.filter("weekly_checkins", (w) => w.week_start >= since)) {
    push("outros", "weekly_checkins", k, w.week_start, "", "calendar", "amber", "Check-in da semana", w.notes.slice(0, 80), () => openWeekly(ctx));
  }
  return out.sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
}

function renderRecords(view) {
  const since = (() => { const d = new Date(); d.setDate(d.getDate() - recordsDays); return today(d); })();
  const items = recordItems(since).filter((r) => recordsFilter === "tudo" || r.group === recordsFilter);
  const byDay = new Map();
  for (const it of items) { if (!byDay.has(it.date)) byDay.set(it.date, []); byDay.get(it.date).push(it); }
  view.innerHTML = `<header class="large-title"><p>Últimos ${recordsDays} dias</p><h1>Registros</h1></header>
    <div class="chips scroll filters">${FILTERS.map(([k, l]) => `<button type="button" class="chip ${recordsFilter === k ? "on" : ""}" data-filter="${k}">${esc(l)}</button>`).join("")}</div>
    ${byDay.size ? [...byDay].map(([day, rows]) => `<section class="day-group"><h3 class="section-title">${esc(dateLabel(day))}</h3>
      <ul class="record-list">${rows.map((r, i) => `<li><button type="button" class="record" data-rec="${esc(day)}|${i}">
        <span class="rec-ico ${r.color}">${icon(r.ico)}</span><span class="rec-text"><b>${esc(r.title)}</b>${r.sub ? `<small>${esc(r.sub)}</small>` : ""}</span>
        ${r.time ? `<time>${esc(r.time)}</time>` : ""}${icon("chevron", "chev")}</button></li>`).join("")}</ul></section>`).join("")
      : `<div class="empty-card">${icon("list")}<p>Nenhum registro neste período.</p></div>`}
    <button type="button" class="btn ghost block" data-more>Mostrar mais dias</button>`;
  view._records = byDay;
}

function openRecord(r) {
  if (r.open) return r.open();
  // Registros sem tela própria de edição: detalhes e exclusão.
  openSheet({ title: r.title, left: "Fechar", tall: false }, (body, sheet) => {
    body.innerHTML = `<div class="card detail"><span class="rec-ico ${r.color}">${icon(r.ico)}</span><div><b>${esc(r.title)}</b>
      <small>${esc([dateLabel(r.date), r.time, r.sub].filter(Boolean).join(" · "))}</small></div></div>
      ${r.key ? `<button type="button" class="btn danger block" data-delete>${icon("trash")} Excluir registro</button>` : ""}`;
    body.querySelector("[data-delete]")?.addEventListener("click", () => removeRecord(ctx, r.table, r.key, sheet));
  });
}

// ------------------------------------------------------------------------------------------ transferência
function pendingCount() {
  // Registros criados ou alterados aqui desde a última exportação completa (importações não contam).
  return ctx.st.dirtyCount;
}

async function renderTransfer(view) {
  const st = ctx.st;
  const last = st.getMeta("last_export");
  const imports = st.getMeta("imports", []);
  const lastImport = imports[imports.length - 1];
  const pending = pendingCount();
  let storage = "";
  try {
    const est = await navigator.storage?.estimate?.();
    if (est) storage = `${fmt(est.usage / 1048576, 1)} MB em uso`;
  } catch { /* sem estimativa */ }
  let persisted = null;
  try { persisted = await navigator.storage?.persisted?.(); } catch { persisted = null; }
  view.innerHTML = `<header class="large-title"><p>Celular ⇄ PC por arquivo</p><h1>Transferência</h1></header>
    <section class="card transfer">
      <div class="transfer-head"><span class="rec-ico orange">${icon("upload")}</span><div><b>Enviar ao PC</b>
        <small>${pending ? `${pending} registro${pending > 1 ? "s" : ""} novo${pending > 1 ? "s" : ""} ou alterado${pending > 1 ? "s" : ""}` : "Tudo enviado"}${last ? ` · última exportação ${esc(dateLabel(last.at.slice(0, 10)))} ${esc(last.at.slice(11, 16))}` : ""}</small></div></div>
      <button type="button" class="btn primary block" data-export>${icon("upload")} Exportar arquivo</button>
      <details><summary>Exportar só um período</summary>
        <div class="row-chips">${dateChip(today(), { name: "start" })}<span class="muted">até</span>${dateChip(today(), { name: "end" })}</div>
        <button type="button" class="btn ghost block" data-export-period>Exportar período</button></details>
      <p class="hint">No PC: Configurações → Sincronizar com o celular → escolha o arquivo → confira a prévia → confirmar.</p>
    </section>
    <section class="card transfer">
      <div class="transfer-head"><span class="rec-ico blue">${icon("download")}</span><div><b>Receber do PC</b>
        <small>${lastImport ? `Última importação ${esc(dateLabel(lastImport.imported_at.slice(0, 10)))} ${esc(lastImport.imported_at.slice(11, 16))}` : "Plano, fichas, catálogo, suplementos e hábitos"}</small></div></div>
      <label class="btn ghost block">${icon("download")} Importar arquivo do PC<input type="file" accept="application/json,.json" hidden data-import></label>
      <p class="hint">Você vê uma prévia antes; nada é apagado e conflitos são decididos por você.</p>
    </section>
    <section class="card device">
      <h3 class="section-title">Este aparelho</h3>
      <dl><div><dt>Dados</dt><dd>${esc(storage || "—")}</dd></div>
        <div><dt>Armazenamento</dt><dd>${persisted ? "Protegido" : `<button type="button" class="link" data-persist>Proteger contra limpeza</button>`}</dd></div>
        <div><dt>Identificador</dt><dd>${esc(st.device.slice(0, 8))}…</dd></div>
        <div><dt>Versão</dt><dd>${esc(schema.mobile_version)}</dd></div></dl>
      <p class="hint">Os registros ficam só neste celular. Abra o Forja pelo ícone da Tela de Início para o iOS não apagar dados de sites pouco usados, e exporte com frequência como cópia de segurança.</p>
    </section>`;
  for (const name of ["start", "end"]) bindDateChip(view.querySelector(`[name=${name}]`).closest(".row-chips"));
}

async function doExport(scope = "completo", start = null, end = null) {
  try {
    const file = ctx.sync.exportFile(scope, start, end);
    const blob = new Blob([file.text], { type: "application/json" });
    const shareFile = new File([blob], file.filename, { type: "application/json" });
    let shared = false;
    if (navigator.canShare?.({ files: [shareFile] })) {
      try {
        await navigator.share({ files: [shareFile], title: file.filename });
        shared = true;
      } catch (error) {
        if (error?.name === "AbortError") return;
      }
    }
    if (!shared) {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = file.filename;
      document.body.append(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    }
    await ctx.st.transaction(() => {
      ctx.st.setMeta("last_export", { at: file.payload.exported_at, count: file.count });
      if (scope === "completo") ctx.st.setMeta("dirty", []);
    }, { track: false });
    haptic("success");
    toast(`Arquivo pronto · ${fmtInt(file.count)} registros`);
    render();
  } catch (error) { errorToast(error); }
}

const ACTION_LABELS = { novo: ["novo", "novos"], atualizacao: ["atualizado", "atualizados"], igual: ["igual", "iguais"],
  duplicata: ["já existia", "já existiam"], local_mais_novo: ["mais novo aqui", "mais novos aqui"], conflito: ["conflito", "conflitos"],
  excluido_aqui: ["excluído aqui", "excluídos aqui"], dependente: ["ignorado", "ignorados"] };

async function doImport(file) {
  let text;
  try {
    if (file.size > schema.import_limit) throw new SyncError("O arquivo passa do limite de importação.");
    text = await file.text();
  } catch (error) { errorToast(error); return; }
  const decisions = {};
  let preview;
  try { preview = ctx.sync.preview(text, decisions); } catch (error) { errorToast(error); return; }
  const src = preview.payload;
  openSheet({ title: "Prévia da importação", right: "Importar", onRight: async (sheet) => {
    try {
      const fresh = ctx.sync.preview(text, decisions);
      const counts = await ctx.sync.commit(text, fresh.plan_hash, decisions);
      haptic("success");
      sheet.close(true);
      toast(`Importado · ${fmtInt(counts.inseridos)} novos, ${fmtInt(counts.atualizados)} atualizados`);
      render();
    } catch (error) { errorToast(error); }
  } }, (body) => {
    const tables = Object.entries(preview.counts).map(([t, c]) => {
      const parts = Object.entries(c).filter(([a, n]) => n && a !== "igual").map(([a, n]) => `${fmtInt(n)} ${ACTION_LABELS[a][n === 1 ? 0 : 1]}`);
      return parts.length ? `<li><b>${esc(schema.labels[t] || t)}</b><small>${esc(parts.join(" · "))}</small></li>` : "";
    }).filter(Boolean);
    const same = Object.values(preview.counts).reduce((s, c) => s + c.igual, 0);
    const conflicts = preview.items.filter((i) => i.action === "conflito" || i.action === "excluido_aqui");
    body.innerHTML = `<div class="card detail"><span class="rec-ico blue">${icon(src.device_kind === "pc" ? "home" : "phone")}</span>
      <div><b>${src.device_kind === "pc" ? "Arquivo do PC" : "Arquivo de outro celular"}</b>
      <small>Exportado em ${esc(dateLabel(src.exported_at.slice(0, 10)))} ${esc(src.exported_at.slice(11, 16))}${src.scope.kind === "periodo" ? ` · período ${esc(src.scope.start)} a ${esc(src.scope.end)}` : ""}</small></div></div>
      ${preview.already_imported_at ? `<p class="warn">${icon("info")} Este arquivo já foi importado em ${esc(dateLabel(preview.already_imported_at.slice(0, 10)))}. Importar de novo não duplica nada.</p>` : ""}
      ${tables.length ? `<ul class="plain-list summary">${tables.join("")}</ul>` : `<p class="hint">Nada novo: tudo igual ao que já está no celular.</p>`}
      ${same ? `<p class="hint">${fmtInt(same)} registros já iguais aqui.</p>` : ""}
      ${preview.skipped.length ? `<p class="hint">Ficam só no PC: ${esc(preview.skipped.map((s) => s.label.toLowerCase()).join(", "))}.</p>` : ""}
      ${conflicts.length ? `<h3 class="section-title">Decida (${conflicts.length})</h3><ul class="plain-list conflicts">${conflicts.slice(0, 200).map((c) => {
        const key = `${c.table}:${c.uid}`;
        return `<li><b>${esc(schema.labels[c.table] || c.table)}</b>
          <small>${c.action === "excluido_aqui" ? "Você excluiu aqui; o arquivo ainda tem:" : "Mudou nos dois aparelhos."}</small>
          <small>Arquivo: ${esc(c.summary)}</small>${c.local_summary ? `<small>Aqui: ${esc(c.local_summary)}</small>` : ""}
          <div class="segmented" data-decision="${esc(key)}"><button type="button" class="on" data-v="local">${c.action === "excluido_aqui" ? "Manter excluído" : "Manter o daqui"}</button>
          <button type="button" data-v="arquivo">${c.action === "excluido_aqui" ? "Restaurar" : "Usar o do arquivo"}</button></div></li>`;
      }).join("")}</ul>` : ""}`;
    body.addEventListener("click", (e) => {
      const b = e.target.closest("[data-decision] button");
      if (!b) return;
      const group = b.closest("[data-decision]");
      group.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
      decisions[group.dataset.decision] = b.dataset.v;
      haptic();
    });
  });
}

// ------------------------------------------------------------------------------------------ navegação
function render() {
  const view = $("#view");
  const scroll = view.scrollTop;
  if (tab === "inicio") renderHome(view);
  else if (tab === "registros") renderRecords(view);
  else renderTransfer(view);
  view.scrollTop = scroll;
  for (const b of $$(".tabbar button")) b.setAttribute("aria-current", b.dataset.tab === tab ? "page" : "false");
}

function go(next) {
  if (next === tab) { $("#view").scrollTo({ top: 0, behavior: "smooth" }); return; }
  tab = next;
  $("#view").scrollTop = 0;
  render();
}

function bindShell() {
  $(".tabbar").addEventListener("click", (e) => {
    const b = e.target.closest("[data-tab]");
    if (b) { haptic(); go(b.dataset.tab); }
  });
  const view = $("#view");
  view.addEventListener("click", async (e) => {
    const quick = e.target.closest("[data-quick-water]");
    if (quick) {
      e.stopPropagation();
      try {
        const key = await ctx.actions.addWater(250);
        haptic("success");
        render();
        toast("+250 mL de água", { action: "Desfazer", onAction: async () => { await ctx.actions.remove("water_logs", key); render(); } });
      } catch (error) { errorToast(error); }
      return;
    }
    const tile = e.target.closest("[data-tile]");
    if (tile) { haptic(); TILES.find((t) => t[0] === tile.dataset.tile)[4](); return; }
    const goTo = e.target.closest("[data-go]");
    if (goTo) { go(goTo.dataset.go); return; }
    const filter = e.target.closest("[data-filter]");
    if (filter) { recordsFilter = filter.dataset.filter; haptic(); render(); return; }
    if (e.target.closest("[data-more]")) { recordsDays += 30; render(); return; }
    const rec = e.target.closest("[data-rec]");
    if (rec) {
      const [day, i] = rec.dataset.rec.split("|");
      openRecord(view._records.get(day)[Number(i)]);
      return;
    }
    if (e.target.closest("[data-export]")) return doExport();
    if (e.target.closest("[data-export-period]")) {
      return doExport("periodo", view.querySelector("[name=start]").value, view.querySelector("[name=end]").value);
    }
    if (e.target.closest("[data-persist]")) {
      const ok = await navigator.storage?.persist?.();
      toast(ok ? "Armazenamento protegido." : "O iOS decide sozinho: instale o app na Tela de Início para proteger os dados.");
      render();
    }
  });
  view.addEventListener("change", (e) => {
    const input = e.target.closest("[data-import]");
    if (input?.files?.[0]) { doImport(input.files[0]); input.value = ""; }
  });
}

async function boot() {
  try {
    const adapter = await IdbAdapter.open();
    ctx.st = await State.open(schema, adapter);
    ctx.actions = new Actions(ctx.st);
    ctx.sync = new Sync(ctx.st);
    bindShell();
    render();
    document.body.classList.add("ready");
    if (hasDraft(ctx.st)) toast("Treino em andamento", { action: "Continuar", onAction: () => openWorkout(ctx), ms: 6000 });
    navigator.storage?.persist?.().catch(() => {});
    window.__forja = { ready: true, build: document.documentElement.dataset.build };
    document.addEventListener("visibilitychange", () => { if (!document.hidden) render(); });
  } catch (error) {
    console.error(error);
    $("#view").innerHTML = `<div class="empty-card">${icon("info")}<p>Não foi possível abrir os dados do aparelho.<br>${esc(error.message)}</p>
      <p class="hint">No modo de navegação privada o Safari não guarda dados. Abra o Forja normalmente.</p></div>`;
    window.__forja = { ready: false, error: error.message };
  }
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    navigator.serviceWorker.register("./sw.js").catch((error) => console.warn("service worker", error));
  }
}

window.addEventListener("pageshow", (e) => { if (e.persisted) closeAllSheets(); });
boot();

export { confirmSheet };
