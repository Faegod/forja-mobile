/**
 * Janela de registro rápido: sobe de baixo no celular e aparece como modal no PC.
 * Usa o <dialog> nativo (foco preso, Esc fecha) definido em index.html.
 */

let ready = false;

function dialog() {
  return document.getElementById("quick-sheet");
}

function init() {
  const sheet = dialog();
  if (ready || !sheet) return;
  ready = true;
  sheet.querySelector(".sheet-close").addEventListener("click", closeSheet);
  // Toque fora do painel fecha a janela.
  sheet.addEventListener("click", (event) => { if (event.target === sheet) closeSheet(); });
  // Com a janela aberta, os avisos (toasts) vão para dentro dela; senão ficariam atrás do fundo escuro.
  sheet.addEventListener("close", () => document.body.append(document.getElementById("toast-stack")));
  window.addEventListener("hashchange", closeSheet);
}

/** Abre (ou atualiza, se já estiver aberta) a janela e devolve o corpo para ligar os eventos. */
export function openSheet(title, html) {
  init();
  const sheet = dialog();
  sheet.querySelector("#quick-sheet-title").textContent = title;
  const body = sheet.querySelector("#quick-sheet-body");
  body.innerHTML = html;
  if (!sheet.open) {
    sheet.showModal();
    sheet.append(document.getElementById("toast-stack"));
  }
  return body;
}

export function closeSheet() {
  const sheet = dialog();
  if (sheet?.open) sheet.close();
}
