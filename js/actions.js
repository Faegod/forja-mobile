// Registros do celular: as mesmas regras de gravação das rotas do PC (backend/routers), sem servidor.
// Cada função grava numa única transação e devolve a chave local do que criou/alterou.
import { nowIso, today } from "./store.js";
import { encodeB64, imageType } from "./sync.js";
import { randomHex } from "./store.js";

export class InputError extends Error {}
const fail = (msg) => { throw new InputError(msg); };

// round() do Python (meio para o par quando o valor é exatamente meio).
export function pyRound(x, digits = 0) {
  const m = 10 ** digits;
  const y = x * m;
  const r = Math.round(y);
  if (Math.abs(y % 1) === 0.5 && r % 2 !== 0) return (r - Math.sign(y)) / m;
  return Number((r / m).toFixed(digits));
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const checkDate = (d) => { if (!DATE.test(d || "")) fail("Data inválida."); return d; };
const checkTime = (t) => { if (!TIME.test(t || "")) fail("Horário inválido."); return t; };
const num = (v, label, min, max) => {
  const n = typeof v === "string" ? Number(v.replace(",", ".")) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) fail(`Informe ${label}.`);
  if ((min !== undefined && n < min) || (max !== undefined && n > max)) fail(`${label} fora do intervalo permitido.`);
  return n;
};
const optInt = (v, label, min, max) => (v === null || v === undefined || v === "" ? null : Math.round(num(v, label, min, max)));
const text = (v, max) => String(v ?? "").trim().slice(0, max);

// ------------------------------------------------------------------------------ porções (backend/services/portions)
export const UNITS = ["g", "ml", "un", "fatia", "colher", "dose", "porcao"];
export const UNIT_LABELS = { g: "g", ml: "mL", un: "un", fatia: "fatia", colher: "colher", dose: "dose", porcao: "porção" };
const GENERIC = { colher: 15.0, dose: 30.0 };

function measures(food) {
  try {
    const data = JSON.parse(food.household_measures_json || "{}");
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch { return {}; }
}

export function gramsFor(food, quantity, unit) {
  if (!UNITS.includes(unit)) fail(`Unidade desconhecida: ${unit}`);
  const household = measures(food);
  if (unit === "g") return [pyRound(quantity, 2), false];
  if (unit === "ml") return [pyRound(quantity * (food.ml_density || 1.0), 2), !food.ml_density];
  if (unit === "un" || unit === "fatia") {
    const weight = food.unit_weight_g || household[unit];
    if (weight) return [pyRound(quantity * Number(weight), 2), false];
    return [pyRound(quantity * Number(food.default_portion_g || 100), 2), true];
  }
  if (unit === "colher") {
    const weight = household.colher_sopa;
    return [pyRound(quantity * Number(weight || GENERIC.colher), 2), !weight];
  }
  if (unit === "dose") {
    const weight = household.dose || household.scoop;
    return [pyRound(quantity * Number(weight || GENERIC.dose), 2), !weight];
  }
  const weight = household.porcao || food.default_portion_g;
  return [pyRound(quantity * Number(weight || 100), 2), !household.porcao];
}

export function macrosFor(food, grams) {
  const f = Math.max(0, grams) / 100;
  return { grams: pyRound(grams, 1), kcal: pyRound(food.kcal_100g * f, 1), protein_g: pyRound(food.protein_100g * f, 1),
    carbs_g: pyRound(food.carbs_100g * f, 1), fat_g: pyRound(food.fat_100g * f, 1),
    fiber_g: pyRound((food.fiber_100g || 0) * f, 1) };
}

export function computeItem(food, quantity, unit, estimated = false) {
  const [grams, approximate] = gramsFor(food, quantity, unit);
  return { quantity, unit, unit_label: UNIT_LABELS[unit], is_estimated: estimated || approximate, ...macrosFor(food, grams) };
}

export function epley(weight, reps) {
  if (weight <= 0 || reps <= 0) return 0.0;
  if (reps === 1) return pyRound(weight, 1);
  return pyRound(weight * (1.0 + reps / 30.0), 1);
}

export const MEAL_TYPES = { cafe_da_manha: "Café da manhã", almoco: "Almoço", lanche: "Lanche", jantar: "Jantar",
  pre_treino: "Pré-treino", pos_treino: "Pós-treino" };

// ------------------------------------------------------------------------------------------------- domínio
export class Actions {
  constructor(state) { this.st = state; }

  // ---------------------------------------------------------------------------------------- água
  async addWater(amount, date = today()) {
    const ml = Math.round(num(amount, "a quantidade", -2000, 3000));
    checkDate(date);
    const total = this.waterTotal(date);
    if (ml === 0 || total + ml < 0) fail("A correção deve deixar o total de água igual ou maior que zero.");
    return this.st.transaction(() => this.st.insert("water_logs", { log_date: date, amount_ml: ml }));
  }

  waterTotal(date = today()) {
    return this.st.filter("water_logs", (r) => r.log_date === date).reduce((s, [, r]) => s + r.amount_ml, 0);
  }

  // ---------------------------------------------------------------------------------------- refeições
  // input: { date, time, slot, mealType, option, kind, title, price, items: [{food, quantity, unit, log?}] , entry? }
  async saveMeal(input) {
    const st = this.st;
    const date = checkDate(input.date);
    const time = checkTime(input.time);
    if (!input.items?.length) fail("Adicione ao menos um alimento.");
    if (input.items.length > 60) fail("Muitos itens numa refeição.");
    const slot = input.slot ? st.get("meal_plan_slots", input.slot) : null;
    if (input.slot && !slot) fail("Refeição do plano não encontrada.");
    const mealType = slot ? slot.meal_type : (input.mealType in MEAL_TYPES ? input.mealType : "lanche");
    const kind = ["plano", "personalizada", "marmita"].includes(input.kind) ? input.kind : "personalizada";
    const items = input.items.map((item) => {
      const food = st.get("foods", item.food);
      if (!food) fail("Alimento não encontrado no catálogo.");
      const quantity = num(item.quantity, "a quantidade", 0.01, 100000);
      return { log: item.log || null, food: item.food, name: food.name, ...computeItem(food, quantity, item.unit || "g") };
    });
    for (const it of items) if (it.grams <= 0 || it.grams > 5000) fail(`Quantidade inválida para «${it.name}».`);
    const price = input.price === null || input.price === undefined || input.price === "" ? null
      : num(input.price, "o preço", 0, 10000);
    return st.transaction(() => {
      const fields = { log_date: date, slot_id: input.slot || null, meal_type: mealType, meal_time: time,
        option_id: input.option || null, kind, title: text(input.title, 120), price };
      let entry = input.entry;
      if (entry) st.update("meal_entries", entry, fields);
      else entry = st.insert("meal_entries", fields);
      const keep = new Set();
      for (const it of items) {
        const values = { log_date: date, meal_type: mealType, meal_time: time, food_id: it.food, food_name: it.name,
          quantity: it.quantity, unit_label: it.unit_label, grams: it.grams, is_estimated: it.is_estimated ? 1 : 0,
          kcal: it.kcal, protein_g: it.protein_g, carbs_g: it.carbs_g, fat_g: it.fat_g, fiber_g: it.fiber_g,
          entry_id: entry };
        if (it.log && st.get("meal_logs", it.log)?.entry_id === entry) {
          st.update("meal_logs", it.log, values);
          keep.add(it.log);
        } else {
          keep.add(st.insert("meal_logs", values));
        }
      }
      for (const [key] of st.filter("meal_logs", (r) => r.entry_id === entry)) if (!keep.has(key)) st.del("meal_logs", key);
      return entry;
    });
  }

  mealItems(entry) {
    return this.st.filter("meal_logs", (r) => r.entry_id === entry).sort((a, b) => a[0].localeCompare(b[0], "en", { numeric: true }));
  }

  // Unidade original de um item salvo (o PC guarda o rótulo): volta para a chave da unidade.
  static unitFromLabel(label) {
    return Object.entries(UNIT_LABELS).find(([, l]) => l === label)?.[0] || "g";
  }

  async createFood({ name, kcal, protein, carbs, fat, fiber = 0, portion = 100 }) {
    const n = text(name, 120);
    if (n.length < 2) fail("Informe o nome do alimento.");
    const values = { name: n, category: "Personalizado", kcal_100g: num(kcal, "as calorias", 0, 1000),
      protein_100g: num(protein, "a proteína", 0, 100), carbs_100g: num(carbs, "os carboidratos", 0, 100),
      fat_100g: num(fat, "a gordura", 0, 100), fiber_100g: num(fiber || 0, "as fibras", 0, 100),
      default_portion_g: num(portion || 100, "a porção", 1, 5000), is_custom: 1 };
    return this.st.transaction(() => this.st.insert("foods", values));
  }

  // ---------------------------------------------------------------------------------------- treino
  // input: { date, routine, day, title, duration, notes, sets: [{exercise, weight, reps, rir, warmup, set?}], session? }
  async saveWorkout(input) {
    const st = this.st;
    const date = checkDate(input.date);
    if (input.day) {
      const day = st.get("routine_days", input.day);
      if (!day || day.routine_id !== input.routine) fail("O dia escolhido não pertence à ficha selecionada.");
    } else if (input.routine && !st.get("routines", input.routine)) fail("Escolha uma ficha cadastrada.");
    const done = (input.sets || []).filter((s) => s.exercise);
    if (!done.length) fail("Registre ao menos uma série.");
    const sequence = new Map();
    const series = done.map((s) => {
      const ex = st.get("exercises", s.exercise);
      if (!ex) fail("Exercício não encontrado.");
      const weight = num(s.weight ?? 0, "a carga", 0, 1000);
      const reps = Math.round(num(s.reps, "as repetições", 1, 200));
      const rir = s.rir === null || s.rir === undefined || s.rir === "" ? null : num(s.rir, "o RIR", 0, 9);
      sequence.set(s.exercise, (sequence.get(s.exercise) || 0) + 1);
      const warmup = s.warmup ? 1 : 0;
      return { set: s.set || null, exercise_id: s.exercise, exercise_name: ex.name, primary_muscle: ex.primary_muscle,
        set_number: sequence.get(s.exercise), weight_kg: weight, reps, rpe: rir === null ? null : Math.max(1, 10 - rir),
        is_warmup: warmup, estimated_1rm: warmup ? 0.0 : epley(weight, reps), is_pr: 0 };
    });
    const work = series.filter((s) => !s.is_warmup);
    const volume = pyRound(work.reduce((sum, s) => sum + s.weight_kg * s.reps, 0), 2);
    const duration = Math.round(num(input.duration ?? 50, "a duração", 5, 300));
    this.markRecords(series, date, input.session);
    return st.transaction(() => {
      const fields = { session_date: date, routine_id: input.routine || null, routine_day_id: input.day || null,
        title: text(input.title, 120) || "Treino de Musculação", duration_minutes: duration,
        notes: text(input.notes, 500), total_volume_kg: volume, total_sets: work.length,
        prs_count: series.filter((s) => s.is_pr).length };
      let session = input.session;
      if (session) st.update("workout_sessions", session, fields, { touch: false });
      else session = st.insert("workout_sessions", fields);
      const keep = new Set();
      for (const { set, ...values } of series) {
        if (set && st.get("workout_sets", set)?.session_id === session) {
          st.update("workout_sets", set, { ...values, session_id: session }, { touch: false });
          keep.add(set);
        } else {
          keep.add(st.insert("workout_sets", { ...values, session_id: session }));
        }
      }
      for (const [key] of st.filter("workout_sets", (r) => r.session_id === session)) {
        if (!keep.has(key)) st.del("workout_sets", key);
      }
      return session;
    });
  }

  // Recorde pessoal só nas séries deste treino (as dos outros ficam como estão; o PC recalcula tudo ao salvar lá).
  markRecords(series, date, session) {
    const best = new Map();
    const sessions = this.st.rows("workout_sessions");
    for (const [, s] of this.st.filter("workout_sets", (r) => r.session_id !== session && !r.is_warmup && r.estimated_1rm > 0)) {
      const parent = sessions.get(s.session_id);
      if (!parent || parent.session_date > date) continue;
      best.set(s.exercise_id, Math.max(best.get(s.exercise_id) || 0, s.estimated_1rm));
    }
    const top = new Map();
    for (const s of series) {
      if (s.is_warmup || s.estimated_1rm <= 0) continue;
      if (!top.has(s.exercise_id) || s.estimated_1rm > top.get(s.exercise_id).estimated_1rm) top.set(s.exercise_id, s);
    }
    for (const [exercise, s] of top) {
      const previous = best.get(exercise);
      if (previous !== undefined && s.estimated_1rm > previous) s.is_pr = 1;
    }
  }

  // Últimas séries de cada exercício (para preencher o treino com os valores de antes).
  lastSets(exercise, beforeSession = null) {
    const sessions = this.st.rows("workout_sessions");
    let bestKey = null;
    let bestOrder = "";
    for (const [, s] of this.st.filter("workout_sets", (r) => r.exercise_id === exercise && r.session_id !== beforeSession)) {
      const parent = sessions.get(s.session_id);
      if (!parent) continue;
      const order = parent.session_date + "|" + parent.created_at;
      if (order > bestOrder) { bestOrder = order; bestKey = s.session_id; }
    }
    if (!bestKey) return [];
    return this.st.filter("workout_sets", (r) => r.session_id === bestKey && r.exercise_id === exercise)
      .map(([, r]) => r).sort((a, b) => a.set_number - b.set_number);
  }

  // ---------------------------------------------------------------------------------------- registros por data
  upsertDated(table, date, fields) {
    const st = this.st;
    const found = st.find(table, (r) => r.log_date === date);
    if (found) return st.update(table, found[0], fields, { touch: false });
    return st.insert(table, { log_date: date, ...fields });
  }

  async saveSleep(input) {
    const date = checkDate(input.date);
    if (date > today()) fail("A data não pode estar no futuro.");
    const fields = {};
    if (input.bed_time) fields.bed_time = checkTime(input.bed_time);
    if (input.wake_time) fields.wake_time = checkTime(input.wake_time);
    if (input.sleep_hours !== null && input.sleep_hours !== undefined && input.sleep_hours !== "") {
      fields.sleep_hours = pyRound(num(input.sleep_hours, "as horas de sono", 0, 20), 2);
    }
    for (const [k, label, min, max] of [["sleep_quality", "a qualidade", 1, 5], ["sleep_latency_min", "o tempo para dormir", 0, 300],
      ["awakenings", "os despertares", 0, 30], ["wake_feeling", "como acordou", 1, 5], ["nap_minutes", "o cochilo", 0, 600]]) {
      const v = optInt(input[k], label, min, max);
      if (v !== null) fields[k] = v;
    }
    if (input.sleep_notes) fields.sleep_notes = text(input.sleep_notes, 250);
    if (!Object.keys(fields).length) fail("Nenhum campo preenchido.");
    return this.st.transaction(() => this.upsertDated("daily_checkins", date, fields));
  }

  async saveCheckin(input) {
    const date = checkDate(input.date);
    if (date > today()) fail("A data não pode estar no futuro.");
    const fields = {};
    for (const [k, label] of [["energy_level", "a disposição"], ["fatigue_level", "a fadiga"],
      ["soreness_level", "a dor muscular"], ["appetite_level", "o apetite"]]) {
      const v = optInt(input[k], label, 1, 5);
      if (v !== null) fields[k] = v;
    }
    if (input.notes !== undefined && String(input.notes).trim()) fields.notes = text(input.notes, 250);
    if (!Object.keys(fields).length) fail("Nenhum campo preenchido.");
    return this.st.transaction(() => this.upsertDated("daily_checkins", date, fields));
  }

  async saveWeight({ date, weight, notes = "" }) {
    checkDate(date);
    const kg = pyRound(num(weight, "o peso", 25.01, 349.99), 2);
    return this.st.transaction(() => this.upsertDated("weight_logs", date,
      { weight_kg: kg, notes: text(notes, 200), created_at: nowIso() }));
  }

  static MEASURES = {
    chest_cm: ["Peito", 30, 250], waist_cm: ["Cintura", 30, 250], abdomen_cm: ["Abdômen", 30, 250],
    hip_cm: ["Quadril", 30, 250], shoulders_cm: ["Ombros", 50, 220], arm_right_cm: ["Braço direito", 15, 90],
    arm_left_cm: ["Braço esquerdo", 15, 90], thigh_right_cm: ["Coxa direita", 25, 130],
    thigh_left_cm: ["Coxa esquerda", 25, 130], calf_cm: ["Panturrilha", 20, 80], body_fat_pct: ["Gordura corporal (%)", 2, 65],
  };

  async saveMeasurements(input) {
    const date = checkDate(input.date);
    const fields = {};
    for (const [k, [label, min, max]] of Object.entries(Actions.MEASURES)) {
      const v = input[k];
      if (v === null || v === undefined || v === "") continue;
      const n = num(v, label, min, max);
      if (n <= min || n >= max) fail(`${label} fora do intervalo permitido.`);
      fields[k] = n;
    }
    if (!Object.keys(fields).length) fail("Preencha pelo menos uma medida corporal.");
    if (input.notes) fields.notes = text(input.notes, 250);
    return this.st.transaction(() => this.upsertDated("body_measurements", date, fields));
  }

  async saveDiscomfort({ date, region, kind = "muscular", intensity, impact = "nenhum", notes = "", key = null }) {
    checkDate(date);
    if (date > today()) fail("A data não pode estar no futuro.");
    const r = text(region, 60);
    if (r.length < 2) fail("Informe a região.");
    if (!["muscular", "articular", "aguda", "formigamento", "inchaco", "outro"].includes(kind)) fail("Tipo inválido.");
    if (!["nenhum", "leve", "moderado", "impede"].includes(impact)) fail("Impacto inválido.");
    const values = { log_date: date, region: r, kind, intensity: Math.round(num(intensity, "a intensidade", 0, 10)),
      impact, notes: text(notes, 250) };
    return this.st.transaction(() => (key ? this.st.update("discomfort_logs", key, values, { touch: false })
      : this.st.insert("discomfort_logs", values)));
  }

  async saveWeekly({ date, notes }) {
    checkDate(date);
    const n = text(notes, 1500);
    if (n.length < 2) fail("Escreva ao menos uma linha.");
    const d = new Date(date + "T12:00:00");
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    const monday = today(d);
    const key = "k.weekly_checkins." + monday;
    return this.st.transaction(() => (this.st.get("weekly_checkins", key)
      ? this.st.update("weekly_checkins", key, { notes: n }, { touch: false })
      : this.st.insert("weekly_checkins", { week_start: monday, notes: n })));
  }

  // ---------------------------------------------------------------------------------------- suplementos
  suppDue(supp, date) {
    if (supp.status !== "ativo" || supp.start_date > date || (supp.end_date && supp.end_date < date)) return false;
    const weekday = String((new Date(date + "T12:00:00").getDay() + 6) % 7);
    return supp.frequency === "diaria" || (supp.frequency === "dias" && supp.weekdays.includes(weekday));
  }

  async logSupplement({ supplement, date, time, quantity = null, note = "", addToMeals = false }) {
    const st = this.st;
    checkDate(date);
    checkTime(time);
    if (date > today()) fail("A data não pode estar no futuro.");
    const s = st.get("supplements", supplement);
    if (!s) fail("Suplemento não encontrado.");
    if (s.status === "arquivado") fail("Suplemento arquivado: reative no PC para registrar.");
    const qty = quantity === null || quantity === "" ? s.serving : num(quantity, "a quantidade", 0.000001, 5000);
    const existing = st.find("supplement_logs", (r) => r.supplement_id === supplement && r.log_date === date && r.log_time === time);
    if (existing) return existing[0];
    let mealEntry = null;
    if (addToMeals) {
      if (!s.food_id || !["g", "ml"].includes(s.unit) || !st.get("foods", s.food_id)) {
        fail("Só suplementos ligados ao catálogo alimentar, em g ou ml, entram na alimentação.");
      }
      const supplementEntries = new Set(st.filter("supplement_logs", (r) => r.meal_entry_id).map(([, r]) => r.meal_entry_id));
      const inMeals = st.find("meal_logs", (r) => r.log_date === date && r.food_id === s.food_id
        && (r.entry_id === null || !supplementEntries.has(r.entry_id)));
      if (!inMeals) mealEntry = true;
    }
    return st.transaction(() => {
      if (mealEntry) {
        const food = st.get("foods", s.food_id);
        const item = computeItem(food, qty, s.unit);
        mealEntry = st.insert("meal_entries", { log_date: date, slot_id: null, meal_type: "lanche", meal_time: time,
          option_id: null, kind: "personalizada", title: `Suplemento: ${s.name}`.slice(0, 120), price: null });
        st.insert("meal_logs", { log_date: date, meal_type: "lanche", meal_time: time, food_id: s.food_id,
          food_name: food.name, quantity: qty, unit_label: item.unit_label, grams: item.grams,
          is_estimated: item.is_estimated ? 1 : 0, kcal: item.kcal, protein_g: item.protein_g, carbs_g: item.carbs_g,
          fat_g: item.fat_g, fiber_g: item.fiber_g, entry_id: mealEntry });
      }
      return st.insert("supplement_logs", { supplement_id: supplement, log_date: date, log_time: time, quantity: qty,
        unit: s.unit, meal_entry_id: mealEntry || null, note: text(note, 200) });
    });
  }

  // ---------------------------------------------------------------------------------------- hábitos
  habitDue(key, h, date) {
    if (h.status !== "ativo" || h.source !== "manual" || h.start_date > date) return false;
    const paused = this.st.find("habit_pauses", (p) => p.habit_id === key && p.start_date <= date && (!p.end_date || p.end_date >= date));
    if (paused) return false;
    const weekday = String((new Date(date + "T12:00:00").getDay() + 6) % 7);
    return h.frequency !== "dias" || h.weekdays.includes(weekday);
  }

  async logHabit({ habit, date, done = null, value = null, missed = false, note = "" }) {
    const st = this.st;
    checkDate(date);
    if (date > today()) fail("A data não pode estar no futuro.");
    const h = st.get("habits", habit);
    if (!h) fail("Hábito não encontrado.");
    if (h.source !== "manual") fail("Este hábito usa os registros do app (água, treino, sono ou refeições).");
    if (h.status === "arquivado") fail("Hábito arquivado: reative no PC para registrar.");
    if (date < h.start_date) fail("Data anterior ao início do hábito.");
    const given = [done, value].filter((x) => x !== null && x !== undefined && x !== "").length + (missed ? 1 : 0);
    if (given !== 1) fail("Informe só um: concluído, valor ou não realizado.");
    let v = missed ? null : done !== null && done !== undefined ? (done ? 1.0 : 0.0) : num(value, "o valor", 0, 100000);
    if (h.tracking === "conclusao" && ![null, 0, 1].includes(v)) fail("Hábito de conclusão simples: use concluído ou não realizado.");
    return st.transaction(() => {
      const found = st.find("habit_logs", (r) => r.habit_id === habit && r.log_date === date);
      const values = { value: v, declared_missed: missed ? 1 : 0, note: text(note, 200) };
      if (found) return st.update("habit_logs", found[0], values);
      return st.insert("habit_logs", { habit_id: habit, log_date: date, ...values });
    });
  }

  // ---------------------------------------------------------------------------------------- foto
  async savePhoto({ date, pose, bytes }) {
    checkDate(date);
    const mime = imageType(bytes);
    if (!mime) fail("Use uma foto JPEG, PNG ou WebP.");
    if (bytes.length > this.st.schema.photo_limit) fail("A foto deve ter até 8 MB.");
    const label = text(pose, 80) || "Frente";
    return this.st.transaction(() => {
      const photo = this.st.insert("progress_photos", { log_date: date, pose_label: label, filename: randomHex(16) });
      this.st.insert("photo_files", { photo_id: photo, mime, content: encodeB64(bytes) });
      return photo;
    });
  }

  // ---------------------------------------------------------------------------------------- compras e metas
  async toggleShopping(key, checked) {
    return this.st.transaction(() => this.st.update("shopping_items", key, { checked: checked ? 1 : 0 }, { touch: false }));
  }

  async addShopping({ name, quantity = "1 un", category = "Geral" }) {
    const n = text(name, 120);
    if (n.length < 2) fail("Informe o item.");
    return this.st.transaction(() => this.st.insert("shopping_items",
      { item_name: n, category: text(category, 50) || "Geral", quantity_label: text(quantity, 50) }));
  }

  async updateGoal(key, { current, completed }) {
    const goal = this.st.get("user_goals", key);
    if (!goal) fail("Meta não encontrada.");
    return this.st.transaction(() => this.st.update("user_goals", key,
      { current_value: num(current, "o valor atual"), is_completed: completed ? 1 : 0 }, { touch: false }));
  }

  // ---------------------------------------------------------------------------------------- exclusão
  // Exclusões não se propagam: o que já foi para o PC continua lá (apague lá também, se quiser).
  async remove(table, key) {
    const st = this.st;
    return st.transaction(() => {
      if (table === "meal_entries") {
        for (const [k] of st.filter("meal_logs", (r) => r.entry_id === key)) st.del("meal_logs", k);
        for (const [k, r] of st.filter("supplement_logs", (r) => r.meal_entry_id === key)) {
          st.update("supplement_logs", k, { ...r, meal_entry_id: null }, { touch: false });
        }
      }
      if (table === "workout_sessions") {
        for (const [k] of st.filter("workout_sets", (r) => r.session_id === key)) st.del("workout_sets", k);
      }
      if (table === "supplement_logs") {
        const log = st.get(table, key);
        if (log?.meal_entry_id) {
          for (const [k] of st.filter("meal_logs", (r) => r.entry_id === log.meal_entry_id)) st.del("meal_logs", k);
          st.del("meal_entries", log.meal_entry_id);
        }
      }
      if (table === "progress_photos") st.del("photo_files", "k.photo_files." + key);
      if (!st.del(table, key)) fail("Registro não encontrado.");
    });
  }

  wasSent(table, key) {
    return this.st.baseOf(table, key) !== null || this.exportedSince(table, key);
  }

  exportedSince(table, key) {
    const last = this.st.getMeta("last_export");
    const rec = this.st.get(table, key);
    return Boolean(last && rec && (rec.created_at || "") <= last.at);
  }
}
