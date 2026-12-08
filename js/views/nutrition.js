import { apiRequest, showToast } from "../api.js";
import { action, bind, btn, card, data, empty, esc, field, format, localDay, localTime, mealOptions, meals, opt, rings, send, submit } from "./shared.js";

import { renderShopping } from "./shopping.js";

const api = "/api/nutrition";
const measures = { colher_sopa: "Colher de sopa", colher_cha: "Colher de chá", concha: "Concha", copo: "Copo", xicara: "Xícara", fatia: "Fatia", scoop: "Scoop" };

function catalogOptions(list) {
  return list.map((food) => opt(food.id, `${food.name} · ${format(food.kcal_100g)} kcal/100 g`)).join("");
}

export async function renderNutritionView(root) {
  let draft = [];
  let catalog = [];
  root.innerHTML = `<div class="module-grid"><div class="module-stack">
    ${card("Diário alimentar", `<div class="module-row">${field("Data", `<input type="date" id="food-day" value="${localDay()}" required>`)}</div>
      <div id="food-rings" class="skeleton module-skeleton" aria-label="Carregando resumo"></div><div id="food-logged"></div>`)}
    ${card("Registrar refeição", `<div class="module-row">${field("Refeição", `<select id="food-meal">${mealOptions("almoco")}</select>`)}
      ${field("Horário", `<input id="food-time" type="time" value="${localTime()}" required>`)}</div>
      <form id="food-text" class="module-stack">${field("Descreva o que comeu", '<textarea name="text" rows="2" minlength="2" maxlength="1000" required placeholder="3 ovos, 200 g de arroz cozido e alface"></textarea>')}
      <div><button class="btn btn-primary">Gerar prévia</button></div></form>
      <div class="module-divider"></div>
      <form id="food-search" class="module-row">
        ${field("Buscar no catálogo", '<input name="q" placeholder="Ex.: arroz integral">')}<button class="btn btn-secondary">Buscar</button>
      </form><div id="food-found"></div><div id="food-preview" aria-live="polite"></div>`)}
    ${card("Análise da alimentação", `<div class="module-actions">${btn("Analisar dia", "food-feedback-day")}${btn("Analisar semana", "food-feedback-week")}</div><div id="food-feedback"></div>`)}
    </div><div class="module-stack">
    ${card("Água", `<form id="food-water" class="module-row">${field("Quantidade (mL)", '<input name="amount_ml" type="number" min="-2000" max="3000" step="1" value="250" required>')}
       <button class="btn btn-primary">Registrar água</button></form><p class="muted">Use um valor negativo para corrigir o total.</p>`)}
    ${card("Favoritos", `<div id="food-favorites"></div><form id="food-copy" class="module-stack">
      ${field("Copiar refeição de", '<input name="source_date" type="date" required>')}
      <div><button class="btn btn-secondary">Copiar tipo selecionado</button></div></form>`)}
    ${card("Alimento ou receita", `<details id="food-custom"><summary>Cadastrar no catálogo</summary>
      <form id="food-new" class="module-stack">
      ${field("Nome", '<input name="name" maxlength="120" required>')}
      <div class="module-fields">
      ${[["kcal_100g", "Energia (kcal)"], ["protein_100g", "Proteína (g)"], ["carbs_100g", "Carboidratos (g)"], ["fat_100g", "Gordura (g)"], ["fiber_100g", "Fibras (g)"]].map(([key, label]) =>
        field(`${label} por 100 g`, `<input name="${key}" type="number" min="0" max="${key === "kcal_100g" ? 950 : 100}" step="0.01" value="0" required>`)).join("")}
      ${field("Porção média (g)", '<input name="default_portion_g" type="number" min="1" max="2000" value="100" required>')}
      ${field("Peso de uma unidade (g)", '<input name="unit_weight_g" type="number" min="1" max="2000" step="0.1">')}
      </div>${field("Sinônimos", '<input name="synonyms" maxlength="250">')}
      <label class="module-check"><input type="checkbox" name="is_recipe"> Receita</label>
      ${field("Ingredientes e preparo", '<textarea name="recipe_notes" maxlength="500"></textarea>')}
      <details><summary>Medidas caseiras em gramas</summary><div class="module-fields">${Object.entries(measures).map(([key, label]) =>
        field(label, `<input name="${key}" type="number" min="0.1" max="2000" step="0.1">`)).join("")}</div></details>
      <div><button class="btn btn-primary">Cadastrar</button></div></form></details>`)}
    <div id="food-shopping"></div></div></div>`;

  const el = (id) => root.querySelector(`#${id}`);
  const date = () => el("food-day").value;
  const type = () => el("food-meal").value;
  const time = () => el("food-time").value;
  const draftItem = (food) => ({
    food_id: food.id, food_name: food.name, grams: food.default_portion_g, quantity: 1,
    unit_label: "porcao", is_estimated: true, matches: [food],
  });

  async function refreshDiary() {
    if (!date()) return;
    const day = await apiRequest(`${api}/day/${date()}`);
    el("food-rings").className = "";
    el("food-rings").innerHTML = rings(day);
    el("food-logged").innerHTML = day.items.length ? day.items.map((item) => `<div class="record-row">
      <div><strong>${esc(item.food_name)}</strong><small>${meals[item.meal_type] || ""} · ${esc(item.meal_time)} · ${format(item.grams)} g${item.is_estimated ? " estimados" : ""} · ${format(item.kcal)} kcal</small></div>
      <button class="btn btn-secondary" type="button" data-remove="${item.id}" aria-label="Remover ${esc(item.food_name)}">Remover</button>
    </div>`).join("") : empty("Nenhuma refeição registrada nesse dia.");
    el("food-logged").querySelectorAll("[data-remove]").forEach((b) => b.onclick = action(b, async () => {
      await send(`${api}/meals/${b.dataset.remove}`, undefined, "DELETE");
      await refreshDiary();
      showToast("Item removido.");
    }));
  }

  async function refreshFavorites() {
    const list = await apiRequest(`${api}/favorites`);
    el("food-favorites").innerHTML = list.length ? list.map((item) => `<div class="record-row"><span>${esc(item.name)}</span>
      <button class="btn btn-secondary" type="button" data-favorite="${item.id}">Repetir</button></div>`).join("") : empty("Salve um favorito a partir da prévia de uma refeição.");
    el("food-favorites").querySelectorAll("[data-favorite]").forEach((b) => b.onclick = action(b, async () => {
      await send(`${api}/favorites/${b.dataset.favorite}/apply`, { log_date: date(), meal_time: time() });
      await refreshDiary();
      showToast("Favorito registrado.");
    }));
  }

  function renderDraft() {
    const preview = el("food-preview");
    if (!draft.length) {
      preview.innerHTML = "";
      return;
    }
    preview.innerHTML = `<h3 class="module-heading">Prévia da refeição</h3>
      <p class="muted">Confira o alimento, o preparo e o peso em gramas.</p>
      ${draft.map((item, idx) => {
        const choices = [...new Map([...item.matches, ...catalog].map((food) => [food.id, food])).values()];
        return `<div class="draft-row" data-row="${idx}">
          ${field(item.query || item.food_name, `<select data-food>${opt("", "Escolha um alimento", !item.food_id)}
            ${choices.map((food) => opt(food.id, food.name, food.id === item.food_id)).join("")}</select>`)}
          ${field("Gramas", `<input data-grams type="number" step="0.1" min="0.1" max="5000" value="${esc(item.grams)}">`)}
          <div class="module-actions"><button type="button" class="btn btn-secondary" data-drop>Remover</button>
          ${item.food_id ? "" : '<button type="button" class="btn btn-secondary" data-custom>Cadastrar</button>'}</div>
          ${item.is_estimated ? '<small data-estimate>Porção estimada</small>' : ""}
        </div>`;
      }).join("")}
      <div class="module-actions">${btn("Confirmar e registrar", "food-save", true)}</div>
      <form id="food-favorite-save" class="module-row">${field("Nome do favorito", '<input name="name" minlength="2" maxlength="100" required>')}
      <button class="btn btn-secondary">Salvar como favorito</button></form>`;
    preview.querySelectorAll("[data-row]").forEach((row) => {
      const index = Number(row.dataset.row);
      const item = draft[index];
      row.querySelector("[data-food]").onchange = (e) => {
        item.food_id = e.target.value ? Number(e.target.value) : null;
        item.food_name = e.target.selectedOptions[0].textContent;
        renderDraft();
      };
      row.querySelector("[data-grams]").oninput = (e) => {
        item.grams = Number(e.target.value);
        item.quantity = item.grams;
        item.unit_label = "g";
        item.is_estimated = false;
        row.querySelector("[data-estimate]")?.remove();
      };
      row.querySelector("[data-drop]").onclick = () => { draft.splice(index, 1); renderDraft(); };
      const custom = row.querySelector("[data-custom]");
      if (custom) custom.onclick = () => {
        el("food-custom").open = true;
        el("food-new").dataset.row = index;
        el("food-new").elements.name.value = item.query || item.food_name;
        el("food-new").elements.name.focus();
      };
    });
    bind(preview, "#food-save", async () => {
      await send(`${api}/meals`, { log_date: date(), meal_time: time(), meal_type: type(), items: draft });
      draft = [];
      renderDraft();
      await refreshDiary();
      showToast("Refeição registrada.");
    });
    submit(preview, "#food-favorite-save", async ({ name }) => {
      await send(`${api}/favorites`, { name, meal_type: type(), items: draft });
      await refreshFavorites();
      showToast("Favorito salvo.");
    });
  }

  el("food-day").onchange = action(null, refreshDiary);
  submit(root, "#food-search", async ({ q }) => {
    catalog = await apiRequest(`${api}/foods?q=${encodeURIComponent(q)}`);
    el("food-found").innerHTML = catalog.length ? `<div class="module-row">
      ${field("Resultados", `<select id="food-choose">${catalogOptions(catalog)}</select>`)}${btn("Adicionar à prévia", "food-add")}
      </div>` : empty("Alimento não encontrado. Você pode cadastrá-lo no catálogo.");
    if (catalog.length) bind(root, "#food-add", () => {
      const food = catalog.find((entry) => entry.id === Number(el("food-choose").value));
      if (food) draft.push(draftItem(food));
      renderDraft();
    });
    renderDraft();
  });
  submit(root, "#food-text", async ({ text }) => {
    const out = await send(`${api}/parse`, { text, meal_type: type() });
    draft = out.items;
    renderDraft();
    if (out.source === "local") showToast("Prévia criada pelo analisador local. Confira as quantidades.");
  });
  submit(root, "#food-new", async (values, form) => {
    const household_measures = Object.fromEntries(Object.keys(measures).filter((key) => values[key]).map((key) => [key, Number(values[key])]));
    const saved = await send(`${api}/foods`, {
      ...values, unit_weight_g: values.unit_weight_g || null, is_recipe: !!values.is_recipe, household_measures,
    });
    const linked = draft[form.dataset.row];
    if (linked) {
      Object.assign(linked, { food_id: saved.id, food_name: saved.name, matches: [saved] });
      if (linked.is_estimated && linked.unit_label.startsWith("porcao")) linked.grams = saved.default_portion_g;
    } else draft.push(draftItem(saved));
    delete form.dataset.row;
    form.reset();
    renderDraft();
    showToast("Alimento cadastrado.");
  });
  submit(root, "#food-water", async ({ amount_ml }) => {
    await send(`${api}/water`, { log_date: date(), amount_ml });
    await refreshDiary();
    showToast("Total de água atualizado.");
  });
  submit(root, "#food-copy", async ({ source_date }) => {
    const result = await send(`${api}/copy`, { source_date, target_date: date(), meal_type: type() });
    await refreshDiary();
    showToast(`${result.saved} item(ns) copiado(s).`);
  });
  for (const [suffix, days] of [["day", 1], ["week", 7]]) {
    bind(root, `#food-feedback-${suffix}`, async () => {
      const out = el("food-feedback");
      out.textContent = "Analisando registros…";
      try {
        const result = await send(`${api}/feedback/${date()}?days=${days}`);
        out.innerHTML = `<p class="muted">Período de ${days} dia(s), encerrado em ${esc(date())}.</p>
          ${rings(result)}${result.analysis ? `<p>${esc(result.analysis.summary_good)}</p><p>${esc(result.analysis.gaps_and_excess)}</p>` : empty(result.notice)}
          <ul>${(result.analysis?.cheap_food_suggestions || result.suggestions).map((item) => `<li>${esc(item)}</li>`).join("")}</ul>`;
      } catch (err) {
        out.textContent = err.message;
      }
    });
  }

  await Promise.all([refreshDiary(), refreshFavorites(), renderShopping(el("food-shopping"))]);
}

