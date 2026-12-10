// Registro de refeição: escolher a refeição do plano, tocar numa opção do plano (ou repetir uma recente), ajustar
// quantidades e salvar. Alimentos vêm do catálogo importado do PC; dá para criar um alimento na hora.
import { today } from "./store.js";
import { Actions, computeItem, UNITS, UNIT_LABELS, MEAL_TYPES } from "./actions.js";
import { esc, fmt, fmtInt, dateLabel, hhmm, haptic, toast, errorToast, openSheet, normalize, icon, parseNum } from "./ui.js";
import { dateChip, bindDateChip, removeRecord } from "./forms.js";

const sum = (items, f) => items.reduce((s, it) => s + (it[f] || 0), 0);

function currentSlot(st, time) {
  const slots = st.filter("meal_plan_slots", (s) => s.is_active).sort((a, b) => a[1].sort_order - b[1].sort_order);
  if (!slots.length) return null;
  const [h, m] = time.split(":").map(Number);
  const now = h * 60 + m;
  let best = slots[0][0];
  let bestDiff = Infinity;
  for (const [key, s] of slots) {
    const [sh, sm] = (s.plan_time || "12:00").split(":").map(Number);
    const diff = Math.abs(sh * 60 + sm - now);
    if (diff < bestDiff) { bestDiff = diff; best = key; }
  }
  return best;
}

function typeByHour(time) {
  const h = Number(time.slice(0, 2));
  return h < 10 ? "cafe_da_manha" : h < 15 ? "almoco" : h < 18 ? "lanche" : "jantar";
}

function itemMacros(st, item) {
  const food = st.get("foods", item.food);
  const q = parseNum(item.quantity);
  if (!food || !Number.isFinite(q) || q <= 0) return { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, grams: 0 };
  try { return computeItem(food, q, item.unit); } catch { return { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, grams: 0 }; }
}

// Opção marcada no planejamento da semana (PC → meal_week_plan) para esta data e refeição.
function plannedOption(st, date, slot) {
  if (!slot) return null;
  const key = st.find("meal_week_plan", (p) => p.plan_date === date && p.slot_id === slot)?.[1].option_id;
  return key && st.get("meal_options", key) ? key : null;
}

function optionItems(st, optionKey) {
  return st.filter("meal_option_items", (i) => i.option_id === optionKey && i.food_id && st.get("foods", i.food_id))
    .sort((a, b) => a[1].sort_order - b[1].sort_order)
    .map(([, i]) => ({ food: i.food_id, quantity: i.quantity, unit: UNITS.includes(i.unit) ? i.unit : "g", log: null }));
}

function entryItems(st, entryKey) {
  return new Actions(st).mealItems(entryKey).filter(([, l]) => l.food_id && st.get("foods", l.food_id))
    .map(([key, l]) => ({ food: l.food_id, quantity: l.quantity, unit: Actions.unitFromLabel(l.unit_label), log: key }));
}

// Itens de um favorito do PC (items_json guarda ids do PC): pelo uid de origem ou, na falta, pelo nome.
function favoriteItems(st, favKey) {
  const fav = st.get("favorite_meals", favKey);
  let raw = [];
  try { raw = JSON.parse(fav.items_json || "[]"); } catch { raw = []; }
  const device = st.uidOf("favorite_meals", favKey).split(".")[0];
  const out = [];
  for (const it of Array.isArray(raw) ? raw : []) {
    let food = it.food_id != null ? st.localFor("foods", `${device}.foods.${it.food_id}`) : null;
    if (!food || !st.get("foods", food)) food = st.find("foods", (f) => f.name === it.food_name)?.[0] || null;
    if (food) {
      const unit = Actions.unitFromLabel(it.unit_label || "g");
      out.push({ food, quantity: unit === "g" ? it.grams || it.quantity : it.quantity, unit, log: null });
    }
  }
  return out;
}

export function openMeal(ctx, { entry = null } = {}) {
  const st = ctx.st;
  const existing = entry ? st.get("meal_entries", entry) : null;
  const time0 = existing?.meal_time || hhmm();
  const m = existing ? {
    date: existing.log_date, time: existing.meal_time, slot: existing.slot_id, mealType: existing.meal_type,
    option: existing.option_id, kind: existing.kind, title: existing.title, price: existing.price, items: entryItems(st, entry),
  } : { date: today(), time: time0, slot: currentSlot(st, time0), mealType: typeByHour(time0), option: null,
    kind: "personalizada", title: "", price: null, items: [] };

  const sheet = openSheet({ title: existing ? "Editar refeição" : "Refeição", right: "Salvar",
    onRight: (s) => save(s) }, (body) => {
    body.classList.add("meal-body");
    body.innerHTML = `<div class="row-chips">${dateChip(m.date)}
        <label class="date-chip">${icon("clock")}<span data-time>${esc(m.time)}</span><input type="time" name="time" value="${esc(m.time)}"></label></div>
      <div data-slots></div><div data-suggest></div>
      <h3 class="section-title">Itens <small data-count></small></h3>
      <ul class="items" data-items></ul>
      <button type="button" class="btn ghost block" data-add-food>${icon("plus")} Adicionar alimento</button>
      ${existing ? `<button type="button" class="btn danger block" data-delete>${icon("trash")} Excluir refeição</button>` : ""}
      <div class="totals-bar" data-totals></div>`;
    bindDateChip(body, (d) => { m.date = d; applyPlan(); drawSuggest(); });
    body.addEventListener("change", (e) => {
      if (e.target.name === "time") {
        m.time = e.target.value || m.time;
        body.querySelector("[data-time]").textContent = m.time;
      }
      const unit = e.target.closest("[data-unit]");
      if (unit) { m.auto = false; m.items[Number(unit.dataset.unit)].unit = unit.value; drawItems(); }
    });
    body.addEventListener("input", (e) => {
      const q = e.target.closest("[data-qty]");
      if (q) { m.auto = false; m.items[Number(q.dataset.qty)].quantity = q.value; drawTotals(); drawRowKcal(Number(q.dataset.qty)); }
    });
    body.addEventListener("click", (e) => {
      const slot = e.target.closest("[data-slot]");
      if (slot) { m.slot = slot.dataset.slot; haptic(); applyPlan(); drawSlots(); drawSuggest(); return; }
      const type = e.target.closest("[data-type]");
      if (type) { m.mealType = type.dataset.type; haptic(); drawSlots(); drawSuggest(); return; }
      const opt = e.target.closest("[data-option]");
      if (opt) { useOption(opt.dataset.option); haptic("success"); drawItems(); drawSuggest(); return; }
      const rep = e.target.closest("[data-repeat]");
      if (rep) {
        const src = st.get("meal_entries", rep.dataset.repeat);
        m.items = entryItems(st, rep.dataset.repeat).map((i) => ({ ...i, log: null }));
        Object.assign(m, { option: src.option_id, kind: src.kind, price: src.price, title: src.title, auto: false });
        haptic("success"); drawItems(); drawSuggest(); return;
      }
      const fav = e.target.closest("[data-fav]");
      if (fav) {
        m.items = favoriteItems(st, fav.dataset.fav);
        Object.assign(m, { option: null, kind: "personalizada", price: null, title: st.get("favorite_meals", fav.dataset.fav).name, auto: false });
        haptic("success"); drawItems(); drawSuggest(); return;
      }
      const step = e.target.closest("[data-step]");
      if (step) {
        const i = Number(step.dataset.i);
        const it = m.items[i];
        const q = parseNum(it.quantity) || 0;
        const delta = it.unit === "g" || it.unit === "ml" ? (q >= 100 ? 10 : 5) : (it.unit === "porcao" || it.unit === "un" ? 1 : 0.5);
        m.auto = false;
        it.quantity = String(Math.max(delta, +(q + delta * Number(step.dataset.step)).toFixed(2)));
        haptic(); drawItems(); return;
      }
      const rm = e.target.closest("[data-remove]");
      if (rm) { m.auto = false; m.items.splice(Number(rm.dataset.remove), 1); haptic(); drawItems(); drawSuggest(); return; }
      if (e.target.closest("[data-add-food]")) {
        openFoodPicker(ctx, (food) => {
          const f = st.get("foods", food);
          const unit = f.unit_weight_g ? "un" : "g";
          m.auto = false;
          m.items.push({ food, quantity: unit === "un" ? 1 : (f.default_portion_g || 100), unit, log: null });
          drawItems(); drawSuggest();
        });
      }
      if (e.target.closest("[data-delete]")) removeRecord(ctx, "meal_entries", entry, sheet, "esta refeição");
    });
    applyPlan();
    drawSlots(); drawSuggest(); drawItems();

    function useOption(key, auto = false) {
      const o = st.get("meal_options", key);
      m.items = optionItems(st, key);
      Object.assign(m, { option: key, kind: o.kind, price: o.price, title: o.code ? `${o.code} · ${o.name}` : o.name, auto });
    }

    // Refeição nova: já vem com a opção planejada para o dia (se houver). Troca enquanto o usuário não mexer nos itens.
    function applyPlan() {
      if (entry || (m.items.length && !m.auto)) return;
      const planned = plannedOption(st, m.date, m.slot);
      if (planned) useOption(planned, true);
      else if (m.auto) Object.assign(m, { items: [], option: null, kind: "personalizada", price: null, title: "", auto: false });
      drawItems?.();
    }

    function drawSlots() {
      const slots = st.filter("meal_plan_slots", (s) => s.is_active).sort((a, b) => a[1].sort_order - b[1].sort_order);
      body.querySelector("[data-slots]").innerHTML = slots.length
        ? `<div class="chips scroll">${slots.map(([k, s]) => `<button type="button" class="chip ${m.slot === k ? "on" : ""}" data-slot="${esc(k)}">${esc(s.name)}<small>${esc(s.plan_time || "")}</small></button>`).join("")}</div>`
        : `<div class="chips scroll">${Object.entries(MEAL_TYPES).map(([k, label]) => `<button type="button" class="chip ${m.mealType === k ? "on" : ""}" data-type="${k}">${esc(label)}</button>`).join("")}</div>`;
    }

    function drawSuggest() {
      const box = body.querySelector("[data-suggest]");
      const planned = plannedOption(st, m.date, m.slot);
      const options = m.slot ? st.filter("meal_options", (o, k) => o.slot_id === m.slot && (o.is_active || k === planned))
        .sort((a, b) => (b[0] === planned) - (a[0] === planned) || a[1].sort_order - b[1].sort_order) : [];
      const sameMeal = (e) => (m.slot ? e.slot_id === m.slot : e.meal_type === m.mealType);
      const seen = new Set();
      const recent = st.filter("meal_entries", (e, k) => k !== entry && sameMeal(e))
        .sort((a, b) => (b[1].log_date + b[1].meal_time).localeCompare(a[1].log_date + a[1].meal_time))
        .filter(([k, e]) => {
          const sig = (e.title || "") + "|" + new Actions(st).mealItems(k).map(([, l]) => l.food_name + l.quantity).join(",");
          if (seen.has(sig) || !new Actions(st).mealItems(k).length) return false;
          seen.add(sig);
          return true;
        }).slice(0, 4);
      const favs = st.filter("favorite_meals").slice(0, 8);
      const card = (attr, key, label, sub, kcal, on) => `<button type="button" class="sug ${on ? "on" : ""}" ${attr}="${esc(key)}">
        <b>${esc(label)}</b><small>${esc(sub)}</small><span>${fmtInt(kcal)} kcal</span></button>`;
      const optKcal = (k) => sum(optionItems(st, k).map((i) => itemMacros(st, i)), "kcal");
      const recKcal = (k) => sum(new Actions(st).mealItems(k).map(([, l]) => l), "kcal");
      const parts = [];
      if (options.length) {
        parts.push(`<h3 class="section-title">Do plano</h3><div class="sug-row">${options.map(([k, o]) =>
          card("data-option", k, o.code ? `${o.code} · ${o.name}` : o.name, k === planned ? "Planejada para o dia" : o.kind === "marmita" ? "Marmita" : "Opção do plano", optKcal(k), m.option === k)).join("")}</div>`);
      }
      if (recent.length) {
        parts.push(`<h3 class="section-title">Repetir</h3><div class="sug-row">${recent.map(([k, e]) =>
          card("data-repeat", k, e.title || MEAL_TYPES[e.meal_type] || "Refeição", dateLabel(e.log_date), recKcal(k), false)).join("")}</div>`);
      }
      if (favs.length) {
        parts.push(`<h3 class="section-title">Favoritos</h3><div class="chips scroll">${favs.map(([k, f]) =>
          `<button type="button" class="chip" data-fav="${esc(k)}">${icon("star")} ${esc(f.name)}</button>`).join("")}</div>`);
      }
      box.innerHTML = parts.join("");
    }

    function drawItems() {
      const list = body.querySelector("[data-items]");
      list.innerHTML = m.items.length ? m.items.map((it, i) => {
        const food = st.get("foods", it.food);
        return `<li class="item"><div class="item-top"><b>${esc(food?.name || "?")}</b>
            <button type="button" class="icon-btn" data-remove="${i}" aria-label="Remover">${icon("close")}</button></div>
          <div class="item-ctl"><div class="mini-stepper"><button type="button" data-step="-1" data-i="${i}" aria-label="Menos">${icon("minus")}</button>
            <input inputmode="decimal" data-qty="${i}" value="${esc(String(it.quantity).replace(".", ","))}" aria-label="Quantidade">
            <button type="button" data-step="1" data-i="${i}" aria-label="Mais">${icon("plus")}</button></div>
            <select data-unit="${i}" aria-label="Unidade">${UNITS.map((u) => `<option value="${u}" ${u === it.unit ? "selected" : ""}>${UNIT_LABELS[u]}</option>`).join("")}</select>
            <span class="kcal" data-row-kcal="${i}"></span></div></li>`;
      }).join("") : `<li class="empty">Toque numa opção acima ou adicione alimentos.</li>`;
      m.items.forEach((_, i) => drawRowKcal(i));
      body.querySelector("[data-count]").textContent = m.items.length ? `· ${m.items.length}` : "";
      drawTotals();
    }

    function drawRowKcal(i) {
      const el = body.querySelector(`[data-row-kcal="${i}"]`);
      if (!el) return;
      const mac = itemMacros(st, m.items[i]);
      el.textContent = `${fmtInt(mac.kcal)} kcal${mac.is_estimated ? " ≈" : ""}`;
    }

    function drawTotals() {
      const macs = m.items.map((it) => itemMacros(st, it));
      body.querySelector("[data-totals]").innerHTML = `<b>${fmtInt(sum(macs, "kcal"))} kcal</b>
        <span>P ${fmt(sum(macs, "protein_g"), 0)} g</span><span>C ${fmt(sum(macs, "carbs_g"), 0)} g</span><span>G ${fmt(sum(macs, "fat_g"), 0)} g</span>`;
    }
  });

  async function save(s) {
    try {
      await ctx.actions.saveMeal({ ...m, entry, items: m.items.map((it) => ({ ...it, quantity: parseNum(it.quantity) })) });
      haptic("success");
      s.close(true);
      const label = m.slot ? st.get("meal_plan_slots", m.slot)?.name : MEAL_TYPES[m.mealType];
      toast(label ? `Refeição salva · ${label}` : "Refeição salva");
      ctx.refresh();
    } catch (error) { errorToast(error); }
  }
}

// ------------------------------------------------------------------------------------------ busca de alimentos
export function openFoodPicker(ctx, onPick) {
  const st = ctx.st;
  const usage = new Map();
  for (const [, l] of st.rows("meal_logs")) if (l.food_id) usage.set(l.food_id, (usage.get(l.food_id) || 0) + 1);
  const foods = st.filter("foods").map(([k, f]) => ({ key: k, f, n: normalize(f.name), syn: normalize(f.synonyms) }));
  openSheet({ title: "Adicionar alimento", left: "Voltar" }, (body, sheet) => {
    body.innerHTML = `<label class="search">${icon("search")}<input type="search" name="q" placeholder="Buscar no catálogo" autocomplete="off" enterkeyhint="search"></label>
      <ul class="plain-list food-list" data-results></ul>
      <button type="button" class="btn ghost block" data-new>${icon("plus")} Criar alimento</button>`;
    const draw = () => {
      const q = normalize(body.querySelector("[name=q]").value);
      const tokens = q.split(/\s+/).filter(Boolean);
      let list;
      if (!tokens.length) {
        list = foods.filter((x) => usage.has(x.key)).sort((a, b) => usage.get(b.key) - usage.get(a.key)).slice(0, 30);
        if (!list.length) list = foods.slice().sort((a, b) => a.n.localeCompare(b.n)).slice(0, 30);
      } else {
        list = foods.filter((x) => tokens.every((t) => x.n.includes(t) || x.syn.includes(t))).map((x) => {
          const score = (x.n.startsWith(q) ? 0 : x.n.split(/[\s,]+/).some((w) => w.startsWith(tokens[0])) ? 1 : 2) - Math.min(0.9, (usage.get(x.key) || 0) / 10);
          return { ...x, score };
        }).sort((a, b) => a.score - b.score || a.n.length - b.n.length).slice(0, 50);
      }
      body.querySelector("[data-results]").innerHTML = list.length ? list.map((x) => `
        <li><button type="button" class="row-btn" data-food="${esc(x.key)}"><span><b>${esc(x.f.name)}</b>
        <small>${x.f.is_recipe ? "Receita · " : ""}${fmtInt(x.f.kcal_100g)} kcal · P ${fmt(x.f.protein_100g)} · C ${fmt(x.f.carbs_100g)} · G ${fmt(x.f.fat_100g)} /100 g</small></span>${icon("plus")}</button></li>`).join("")
        : `<li class="empty">${foods.length ? "Nada encontrado. Crie o alimento abaixo." : "Catálogo vazio: importe os dados do PC ou crie o alimento."}</li>`;
    };
    body.querySelector("[name=q]").addEventListener("input", draw);
    body.addEventListener("click", (e) => {
      const f = e.target.closest("[data-food]");
      if (f) { haptic(); sheet.close(); onPick(f.dataset.food); }
      if (e.target.closest("[data-new]")) {
        openNewFood(ctx, body.querySelector("[name=q]").value, (key) => { sheet.close(); onPick(key); });
      }
    });
    draw();
  });
}

function openNewFood(ctx, name, onCreated) {
  openSheet({ title: "Novo alimento", right: "Criar", onRight: (s) => s.save(s) }, (body, sheet) => {
    const row = (n, label, unit = "g") => `<label class="form-row"><span>${label}</span><input name="${n}" inputmode="decimal" autocomplete="off" placeholder="0"><small>${unit}</small></label>`;
    body.innerHTML = `<label class="field"><span>Nome</span><input name="name" maxlength="120" value="${esc(name)}" placeholder="Ex.: Pão de queijo da padaria"></label>
      <p class="hint">Valores por 100 g (como no rótulo ou na tabela TACO).</p>
      <div class="card form-list">${row("kcal", "Calorias", "kcal")}${row("protein", "Proteínas")}${row("carbs", "Carboidratos")}${row("fat", "Gorduras")}${row("fiber", "Fibras")}</div>
      <div class="card form-list">${row("portion", "Porção padrão")}</div>
      <p class="hint">O alimento vai para o PC na próxima exportação e entra no catálogo de lá.</p>`;
    sheet.save = async (s) => {
      const v = (n) => body.querySelector(`[name=${n}]`).value;
      try {
        const key = await ctx.actions.createFood({ name: v("name"), kcal: parseNum(v("kcal")), protein: parseNum(v("protein")),
          carbs: parseNum(v("carbs")), fat: parseNum(v("fat")), fiber: parseNum(v("fiber")) || 0, portion: parseNum(v("portion")) || 100 });
        haptic("success");
        s.close(true);
        toast("Alimento criado");
        onCreated(key);
      } catch (error) { errorToast(error); }
    };
  });
}
