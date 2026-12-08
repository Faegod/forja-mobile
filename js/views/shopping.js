import { apiRequest } from "../api.js";
import { action, bind, btn, card, empty, esc, field, send, submit } from "./shared.js";

const api = "/api/shopping";

export async function renderShopping(root) {
  root.innerHTML = card("Lista de compras", `<div class="module-actions">${btn("Sugerir pela meta semanal", "shop-generate")}</div>
    <form id="shop-create" class="module-row">${field("Item", '<input name="item_name" maxlength="120" minlength="2" required>')}
    ${field("Quantidade", '<input name="quantity_label" maxlength="50" required placeholder="Ex.: 500 g">')}
    <button class="btn btn-secondary">Adicionar</button></form><div id="shop-items"></div>`);
  const output = root.querySelector("#shop-items");
  function show(list) {
    output.innerHTML = list.map((row) => `<div class="record-row"><label class="module-check">
      <input type="checkbox" data-check="${row.id}" ${row.checked ? "checked" : ""}><span><strong>${esc(row.item_name)}</strong>
      <small>${esc(row.quantity_label)} · ${esc(row.category)}</small></span></label>
      <button type="button" class="btn btn-secondary" data-delete="${row.id}">Remover</button></div>`).join("") || empty("Sua lista está vazia.");
    output.querySelectorAll("[data-check]").forEach((box) => box.onchange = action(box, async () => {
      try { await send(`${api}/${box.dataset.check}`, { checked: box.checked }, "PUT"); }
      catch (err) { box.checked = !box.checked; throw err; }
    }));
    output.querySelectorAll("[data-delete]").forEach((button) => button.onclick = action(button, async () => {
      await send(`${api}/${button.dataset.delete}`, undefined, "DELETE");
      show(await apiRequest(api));
    }));
  }
  bind(root, "#shop-generate", async () => show(await send(`${api}/generate`)));
  submit(root, "#shop-create", async (values, form) => {
    await send(api, values);
    form.reset();
    show(await apiRequest(api));
  });
  show(await apiRequest(api));
}

