// Peças de interface do Forja Mobile: folhas (bottom sheets), avisos, confirmações, toque háptico e formatação.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ESC[c]);

const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// ------------------------------------------------------------------------------------------ formatação
export const fmt = (n, digits = 1) => (n === null || n === undefined || n === "" ? "—"
  : Number(n).toLocaleString("pt-BR", { maximumFractionDigits: digits }));
export const fmtInt = (n) => Math.round(Number(n) || 0).toLocaleString("pt-BR");

export function dateLabel(iso, { weekday = true } = {}) {
  const d = new Date(iso + "T12:00:00");
  const today = new Date();
  const diff = Math.round((new Date(today.toDateString()) - new Date(d.toDateString())) / 86400000);
  if (diff === 0) return "Hoje";
  if (diff === 1) return "Ontem";
  return d.toLocaleDateString("pt-BR", weekday ? { weekday: "short", day: "numeric", month: "short" }
    : { day: "numeric", month: "short" }).replace(".", "");
}

export function longToday() {
  const s = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const hhmm = (d = new Date()) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

export function normalize(s) {
  return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

// ------------------------------------------------------------------------------------------ háptico
// iOS não expõe vibração na web; o Safari 18+ dá um toque leve ao alternar um <input switch>. Sem suporte, nada acontece.
let hapticEl = null;
export function haptic(kind = "light") {
  try {
    if (navigator.vibrate) { navigator.vibrate(kind === "success" ? [8, 40, 8] : 8); return; }
    if (!hapticEl) {
      hapticEl = document.createElement("label");
      hapticEl.className = "haptic";
      hapticEl.setAttribute("aria-hidden", "true");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.setAttribute("switch", "");
      input.tabIndex = -1;
      hapticEl.append(input);
      document.body.append(hapticEl);
    }
    hapticEl.click();
    if (kind === "success") setTimeout(() => hapticEl.click(), 90);
  } catch { /* sem háptico */ }
}

// ------------------------------------------------------------------------------------------ aviso (toast)
let toastTimer = null;
export function toast(message, { action = null, onAction = null, tone = "ok", ms = 3200 } = {}) {
  const el = $("#toast");
  el.className = `toast show ${tone}`;
  el.innerHTML = `<span>${esc(message)}</span>${action ? `<button type="button">${esc(action)}</button>` : ""}`;
  if (action) {
    el.querySelector("button").onclick = () => { hideToast(); onAction?.(); };
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, ms);
}
export function hideToast() { $("#toast").classList.remove("show"); }

export function errorToast(error) {
  console.error(error);
  haptic("error");
  toast(error?.message || "Não foi possível salvar.", { tone: "error", ms: 4500 });
}

// ------------------------------------------------------------------------------------------ folhas
const stack = [];

// Abre uma folha. render(body, sheet) preenche o conteúdo; sheet.close() fecha. opts: title, left, right, onRight.
export function openSheet({ title = "", left = "Cancelar", right = null, onRight = null, onClose = null,
  tall = true, className = "" } = {}, render) {
  const root = $("#sheets");
  const wrap = document.createElement("div");
  wrap.className = "sheet-wrap";
  wrap.innerHTML = `<div class="backdrop"></div>
    <section class="sheet ${tall ? "tall" : ""} ${className}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="grabber" aria-hidden="true"></div>
      <header class="sheet-head">
        <button type="button" class="link left">${esc(left)}</button>
        <h2>${esc(title)}</h2>
        ${right ? `<button type="button" class="link right strong">${esc(right)}</button>` : "<span class=\"right\"></span>"}
      </header>
      <div class="sheet-body"></div>
    </section>`;
  root.append(wrap);
  const section = wrap.querySelector(".sheet");
  const body = wrap.querySelector(".sheet-body");
  let closed = false;
  const sheet = {
    el: section, body, wrap,
    setTitle(t) { wrap.querySelector("h2").textContent = t; },
    setRight(label, disabled = false) {
      const b = wrap.querySelector(".link.right");
      if (b) { b.textContent = label; b.disabled = disabled; }
    },
    close(result) {
      if (closed) return;
      closed = true;
      stack.splice(stack.indexOf(sheet), 1);
      wrap.classList.remove("open");
      const done = () => { wrap.remove(); onClose?.(result); if (!stack.length) document.body.classList.remove("sheet-open"); };
      if (reduceMotion()) done(); else setTimeout(done, 320);
    },
  };
  wrap.querySelector(".backdrop").onclick = () => sheet.close();
  wrap.querySelector(".link.left").onclick = () => sheet.close();
  if (right) {
    wrap.querySelector(".link.right").onclick = async (e) => {
      const btn = e.currentTarget;
      if (btn.disabled) return;
      btn.disabled = true;
      try { await onRight?.(sheet); } finally { if (!closed) btn.disabled = false; }
    };
  }
  dragToClose(wrap, section, sheet);
  stack.push(sheet);
  document.body.classList.add("sheet-open");
  render(body, sheet);
  requestAnimationFrame(() => requestAnimationFrame(() => wrap.classList.add("open")));
  return sheet;
}

export const closeAllSheets = () => [...stack].reverse().forEach((s) => s.close());
export const topSheet = () => stack[stack.length - 1] || null;

// Arrastar o cabeçalho para baixo fecha a folha (como no iOS).
function dragToClose(wrap, section, sheet) {
  const handle = [section.querySelector(".grabber"), section.querySelector(".sheet-head")];
  let startY = null;
  let dy = 0;
  const start = (e) => {
    if (e.target.closest("button")) return;
    startY = e.touches[0].clientY;
    dy = 0;
    section.style.transition = "none";
  };
  const move = (e) => {
    if (startY === null) return;
    dy = Math.max(0, e.touches[0].clientY - startY);
    section.style.transform = `translateY(${dy}px)`;
  };
  const end = () => {
    if (startY === null) return;
    section.style.transition = "";
    section.style.transform = "";
    if (dy > 110) sheet.close();
    startY = null;
  };
  for (const h of handle) {
    h.addEventListener("touchstart", start, { passive: true });
    h.addEventListener("touchmove", move, { passive: true });
    h.addEventListener("touchend", end);
  }
}

// Pergunta de confirmação no estilo de "action sheet" do iOS. Resolve true/false.
export function confirmSheet({ title, message = "", confirm = "Confirmar", destructive = false, cancel = "Cancelar" }) {
  return new Promise((resolve) => {
    const root = $("#sheets");
    const wrap = document.createElement("div");
    wrap.className = "sheet-wrap action";
    wrap.innerHTML = `<div class="backdrop"></div><div class="action-sheet" role="alertdialog" aria-label="${esc(title)}">
      <div class="action-group"><div class="action-title"><b>${esc(title)}</b>${message ? `<p>${esc(message)}</p>` : ""}</div>
      <button type="button" class="action-btn ${destructive ? "danger" : "strong"}" data-ok>${esc(confirm)}</button></div>
      <div class="action-group"><button type="button" class="action-btn strong" data-cancel>${esc(cancel)}</button></div></div>`;
    root.append(wrap);
    const finish = (value) => {
      wrap.classList.remove("open");
      setTimeout(() => wrap.remove(), reduceMotion() ? 0 : 260);
      resolve(value);
    };
    wrap.querySelector("[data-ok]").onclick = () => { haptic(); finish(true); };
    wrap.querySelector("[data-cancel]").onclick = () => finish(false);
    wrap.querySelector(".backdrop").onclick = () => finish(false);
    requestAnimationFrame(() => requestAnimationFrame(() => wrap.classList.add("open")));
  });
}

// ------------------------------------------------------------------------------------------ controles
export function stepper({ name, value, step = 1, min = 0, max = 99999, digits = 1, unit = "", label = "" }) {
  return `<div class="stepper" data-stepper data-step="${step}" data-min="${min}" data-max="${max}" data-digits="${digits}">
    ${label ? `<span class="stepper-label">${esc(label)}</span>` : ""}
    <button type="button" class="step" data-dir="-1" aria-label="Diminuir">${icon("minus")}</button>
    <label class="step-value"><input name="${esc(name)}" inputmode="decimal" autocomplete="off" placeholder="—" value="${esc(value ?? "")}">
      ${unit ? `<span>${esc(unit)}</span>` : ""}</label>
    <button type="button" class="step" data-dir="1" aria-label="Aumentar">${icon("plus")}</button></div>`;
}

// Liga os botões −/+ de todos os steppers dentro de root (delegação; chama onChange depois).
export function bindSteppers(root, onChange = () => {}) {
  root.addEventListener("click", (e) => {
    const btn = e.target.closest(".step");
    if (!btn) return;
    const box = btn.closest("[data-stepper]");
    const input = box.querySelector("input");
    const step = Number(box.dataset.step);
    const digits = Number(box.dataset.digits);
    const current = parseNum(input.value);
    const base = Number.isFinite(current) ? current : (Number(box.dataset.min) > 0 ? Number(box.dataset.min) : 0);
    const next = Math.min(Number(box.dataset.max), Math.max(Number(box.dataset.min), base + step * Number(btn.dataset.dir)));
    input.value = String(Number(next.toFixed(digits))).replace(".", ",");
    haptic();
    onChange(input);
  });
}

export const parseNum = (v) => {
  if (v === null || v === undefined) return NaN;
  const s = String(v).trim().replace(/\s/g, "").replace(",", ".");
  return s === "" ? NaN : Number(s);
};

// Escala 1–5 (ou 0–10) em botões grandes.
export function scale({ name, value, min = 1, max = 5, low = "", high = "" }) {
  const buttons = [];
  for (let i = min; i <= max; i++) {
    buttons.push(`<button type="button" class="scale-btn ${Number(value) === i ? "on" : ""}" data-scale="${esc(name)}" data-value="${i}">${i}</button>`);
  }
  return `<div class="scale" data-scale-group="${esc(name)}"><div class="scale-row">${buttons.join("")}</div>
    ${low || high ? `<div class="scale-ends"><span>${esc(low)}</span><span>${esc(high)}</span></div>` : ""}</div>`;
}

export function chips(name, options, value, { multi = false } = {}) {
  return `<div class="chips" data-chips="${esc(name)}" ${multi ? "data-multi" : ""}>${options.map(([v, label]) =>
    `<button type="button" class="chip ${value === v ? "on" : ""}" data-value="${esc(v)}">${esc(label)}</button>`).join("")}</div>`;
}

// Escalas e chips: alternância de seleção dentro de root; devolve getter dos valores escolhidos.
export function bindChoices(root, onChange = () => {}) {
  root.addEventListener("click", (e) => {
    const s = e.target.closest("[data-scale]");
    if (s) {
      const group = s.closest("[data-scale-group]");
      const was = s.classList.contains("on");
      group.querySelectorAll(".scale-btn").forEach((b) => b.classList.remove("on"));
      if (!was) s.classList.add("on");
      haptic();
      onChange(group.dataset.scaleGroup);
      return;
    }
    const c = e.target.closest(".chips .chip");
    if (c) {
      const group = c.closest("[data-chips]");
      if (!group.hasAttribute("data-multi")) group.querySelectorAll(".chip").forEach((b) => b !== c && b.classList.remove("on"));
      c.classList.toggle("on");
      haptic();
      onChange(group.dataset.chips);
    }
  });
  return (name) => {
    const scaleOn = root.querySelector(`[data-scale-group="${CSS.escape(name)}"] .scale-btn.on`);
    if (scaleOn) return Number(scaleOn.dataset.value);
    const chip = root.querySelector(`[data-chips="${CSS.escape(name)}"] .chip.on`);
    return chip ? chip.dataset.value : null;
  };
}

// ------------------------------------------------------------------------------------------ ícones (traço, 24px)
const PATHS = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/>',
  swap: '<path d="M7 4v13"/><path d="m3 13 4 4 4-4"/><path d="M17 20V7"/><path d="m21 11-4-4-4 4"/>',
  meal: '<path d="M4 3v7a3 3 0 0 0 6 0V3"/><path d="M7 3v18"/><path d="M17 21V3c-2.5 1.5-4 4.5-4 8h4"/>',
  dumbbell: '<path d="M6.5 6.5v11M17.5 6.5v11M3 9v6M21 9v6M6.5 12h11"/>',
  drop: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11Z"/>',
  moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/>',
  scale: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M8.5 9a5 5 0 0 1 7 0l-2.2 2.5"/>',
  ruler: '<path d="m3 16 13-13 5 5L8 21Z"/><path d="m7 12 2 2M10 9l2 2M13 6l2 2"/>',
  pill: '<rect x="2.5" y="8.5" width="19" height="7" rx="3.5" transform="rotate(-45 12 12)"/><path d="m8.5 8.5 7 7"/>',
  pulse: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8 12.5 3 3 5-6"/>',
  bandage: '<rect x="2" y="8" width="20" height="8" rx="4" transform="rotate(-45 12 12)"/><path d="M10.5 10.5h.01M13.5 13.5h.01M10.5 13.5h.01M13.5 10.5h.01"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13.5" r="3.5"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  cart: '<path d="M3 4h2l2.5 11h10L20 7H6.5"/><circle cx="9" cy="19.5" r="1.5"/><circle cx="17" cy="19.5" r="1.5"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9Z"/>',
  repeat: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="m7 22-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  download: '<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  phone: '<rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/>',
  flame: '<path d="M12 21a7 7 0 0 0 7-7c0-4-3-6.5-4-9.5-1 2-2.5 3-3.5 3C11 5 10 3.5 10 2 7 4.5 5 8.5 5 14a7 7 0 0 0 7 7Z"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16Z"/><path d="m13.5 6.5 4 4"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
};
export function icon(name, cls = "") {
  return `<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] || ""}</svg>`;
}
