import { apiRequest, showToast } from "../api.js";

export const esc = (value = "") => String(value ?? "").replace(/[&<>"']/g, (ch) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[ch]);

export const format = (value, digits = 1) => Number(value ?? 0).toLocaleString("pt-BR", { maximumFractionDigits: digits });
export const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** "2026-12-01" -> "01/12" (ano atual) ou "01/12/25" (outros anos). */
export function dateBr(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ""));
  if (!match) return esc(iso);
  const [, year, month, day] = match;
  return Number(year) === new Date().getFullYear() ? `${day}/${month}` : `${day}/${month}/${year.slice(2)}`;
}

/** Selo "PR" para recordes pessoais (substitui o emoji de troféu). */
export const prBadge = (count) => `<span class="badge badge-pr">${count && count > 1 ? `${count} PRs` : "PR"}</span>`;
export const localDay = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
export const localTime = () => new Date().toTimeString().slice(0, 5);
export const send = (path, body, method = "POST") => apiRequest(path, { method, body });
export const empty = (message) => `<p class="muted">${esc(message)}</p>`;
export const card = (title, body, subtitle = "") => `<section class="card module-card"><div class="card-header">
  <div><h2 class="card-title">${esc(title)}</h2>${subtitle ? `<p class="card-subtitle">${esc(subtitle)}</p>` : ""}</div>
  </div>${body}</section>`;
export const btn = (label, id = "", primary = false) =>
  `<button type="button" class="btn ${primary ? "btn-primary" : "btn-secondary"}" ${id ? `id="${id}"` : ""}>${esc(label)}</button>`;
export const field = (label, input) => `<label class="module-field"><span>${esc(label)}</span>${input}</label>`;
export const opt = (value, text, selected = false) => `<option value="${esc(value)}" ${selected ? "selected" : ""}>${esc(text)}</option>`;
export const data = (form) => Object.fromEntries(new FormData(form));
export const meals = {
  cafe_da_manha: "Café da manhã", almoco: "Almoço", lanche: "Lanche", jantar: "Jantar",
  pre_treino: "Pré-treino", pos_treino: "Pós-treino",
};
export const mealOptions = (selected) => Object.entries(meals).map(([key, label]) => opt(key, label, key === selected)).join("");
const metrics = {
  kcal: ["Energia", "kcal", "var(--accent-primary)"], protein_g: ["Proteína", "g", "var(--accent-green)"],
  carbs_g: ["Carboidratos", "g", "var(--accent-blue)"], fat_g: ["Gordura", "g", "var(--accent-amber)"],
  fiber_g: ["Fibras", "g", "var(--accent-purple)"], water_ml: ["Água", "mL", "var(--accent-cyan)"],
};

export function rings({ totals, targets }) {
  return `<div class="nutrition-rings">${Object.entries(metrics).map(([key, [label, unit, color]]) => {
    const percent = targets[key] ? Math.min(100, Math.max(0, totals[key] / targets[key] * 100)) : 0;
    return `<div class="nutrition-ring"><div class="ring-wheel" style="--ring-color:${color};--ring-progress:${percent}%">
        <strong>${format(totals[key], 0)}<small>${unit}</small></strong></div>
        <span>${label}</span><small>Meta ${format(targets[key], 0)} ${unit}</small></div>`;
  }).join("")}</div>`;
}

export function action(button, work) {
  return async (event) => {
    event?.preventDefault();
    const target = button || event?.submitter;
    if (target?.disabled) return;
    if (target) target.disabled = true;
    try {
      await work(event);
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      if (target) target.disabled = false;
    }
  };
}

export function bind(root, selector, work) {
  const element = root.querySelector(selector);
  element.addEventListener("click", action(element, work));
}

export function submit(root, selector, work) {
  const form = root.querySelector(selector);
  form.addEventListener("submit", action(null, () => work(data(form), form)));
}

export function lineChart(canvas, labels, lines, unit) {
  if (!canvas || !window.Chart || !labels.length) return;
  // Cores podem vir como variável do tema ("--accent-primary") para acompanhar o modo claro/escuro.
  const resolve = (value) => (value.startsWith("--") ? cssVar(value) : value);
  const color = cssVar("--text-secondary");
  const grid = cssVar("--border-subtle");
  const font = { family: cssVar("--font-body"), size: 11 };
  new window.Chart(canvas, {
    type: "line",
    data: { labels, datasets: lines.map(([label, lineColor, entries], index) => ({
      label, data: entries, borderColor: resolve(lineColor), backgroundColor: resolve(lineColor),
      borderWidth: index === 0 ? 2.5 : 1.75, borderDash: index === 2 ? [5, 4] : [],
      pointRadius: labels.length > 18 ? 0 : 3, pointHoverRadius: 4, tension: 0.25, spanGaps: true,
    })) },
    options: { responsive: true, maintainAspectRatio: false, animation: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? false : undefined, interaction: { intersect: false, mode: "index" },
      plugins: {
        legend: { align: "start", labels: { color, font, usePointStyle: true, pointStyle: "rectRounded", boxWidth: 8, boxHeight: 8, padding: 14 } },
        tooltip: { backgroundColor: cssVar("--bg-card"), borderColor: cssVar("--border-strong"), borderWidth: 1,
          titleColor: cssVar("--text-primary"), bodyColor: color, titleFont: font, bodyFont: font, padding: 10 },
      },
      scales: {
        x: { ticks: { color, font, maxTicksLimit: 8 }, grid: { display: false }, border: { color: grid } },
        y: { ticks: { color, font }, grid: { color: grid }, border: { display: false }, title: { display: true, text: unit, color, font } },
      },
    },
  });
}

