import { apiRequest, showToast } from "./api.js";
import { renderProfileView } from "./views/profile.js";
import { renderSettingsView } from "./views/settings.js";
import { renderNutritionView } from "./views/nutrition.js";
import { renderExercisesView } from "./views/workout.js";
import { renderDashboardView, renderProgressView } from "./views/progress.js";
import { renderHistoryView, renderRoutineView } from "./views/routine.js";
import { renderMealsView } from "./views/meals.js";
import { renderTrainingView } from "./views/workout_coach.js";
import { renderRecoveryView } from "./views/recovery.js";
import { renderWeeklyView } from "./views/weekly.js";
import { renderHabitsView } from "./views/habits.js";

import { renderChatView } from "./views/chat.js";
import { renderAiCenterView } from "./views/ai.js";

import { setReminderPreferences } from "./reminders.js";

const routes = {
  rotina: ["Minha Rotina", "Seu dia em um só lugar.", renderRoutineView],
  corpo: ["Meu Corpo", "Peso, medidas, treinos e evolução corporal.", renderDashboardView],
  historico: ["Histórico", "Todos os registros de cada dia.", renderHistoryView],
  alimentacao: ["Alimentação", "Refeições do plano, metas, semana e alimentos.", renderMealsView],
  nutrition: ["Diário e catálogo", "Diário detalhado, texto livre, favoritos, catálogo e lista de compras.", renderNutritionView],
  workout: ["Treinos", "Registro de séries, rotinas, progressão e Coach de treino.", renderTrainingView],
  recuperacao: ["Recuperação", "Sono, energia, desconforto e descanso a partir dos seus registros.", renderRecoveryView],
  habitos: ["Hábitos e Rotina", "Checklist do dia, hábitos, suplementação registrada, agenda e consistência.", renderHabitsView],
  semana: ["Revisão semanal", "Semana de segunda a domingo: corpo, alimentação, treino, recuperação e prioridades.", renderWeeklyView],
  exercises: ["Exercícios", "Biblioteca de movimentos e execução.", renderExercisesView],
  progress: ["Progresso", "Peso, medidas, check-ins e metas com prazo.", renderProgressView],
  chat: ["Coach", "Pergunte sobre seus registros e confirme lançamentos.", renderChatView],
  ia: ["Central de IA", "Modelos, memórias, conhecimento científico, laboratório e diagnóstico.", renderAiCenterView],
  profile: ["Metas", "Perfil, calorias e macros.", renderProfileView],
  settings: ["Configurações", "Coach, aparência, lembretes e backups.", (root) => renderSettingsView(root, updateSettings)],
};

function updateSettings(settings, ollama) {
  document.documentElement.dataset.theme = settings.theme || "dark";
  setReminderPreferences(settings);
  if (ollama) refreshSystemStatus(); // o indicador mostra o Coach, não o modelo dos parsers salvo nas Configurações
}

const COACH_LABEL = { ativo: "Coach ativo", economia: "Coach em Economia", offline: "Coach offline",
  sem_resposta: "Coach sem resposta", modelo_ausente: "Coach: modelo ausente", mobile: "IA só no PC" };

/** Indicador do topo: estado do Coach (modelo efetivo) e, no título, o dos parsers de texto. */
function updateOllamaBadge(info) {
  const pill = document.getElementById("ollama-status-pill");
  const coach = info?.coach;
  const state = coach?.state || "offline";
  pill.classList.toggle("online", state === "ativo");
  pill.classList.toggle("paused", state === "economia");
  pill.classList.toggle("offline", !["ativo", "economia"].includes(state));
  document.getElementById("ollama-status-text").textContent = coach ? COACH_LABEL[state] || "Coach offline" : "Coach: verificando";
  const parsers = info?.parsers;
  pill.title = coach ? `${coach.message}
Leitura de refeições e treinos por texto: ${parsers?.model || "—"} (${parsers?.ready
    ? "pronto" : "indisponível"}).
Clique para abrir a Central de IA.` : "Abrir a Central de IA";
}

async function refreshSystemStatus() {
  try {
    const settings = await apiRequest("/api/system/settings");
    updateSettings(settings);
    const info = await apiRequest("/api/system/info");
    updateOllamaBadge(info);
    document.getElementById("sidebar-wifi-url").textContent = info.mobile ? "Este é o Forja Mobile"
      : info.lan_access ? info.wifi_url : "Desativado (só neste PC)";
  } catch {
    updateOllamaBadge();
  }
}

async function renderRoute() {
  const key = location.hash.slice(1);
  // O antigo "Início" agora é Meu Corpo; links salvos para #dashboard continuam funcionando.
  if (key === "dashboard") { location.replace("#corpo"); return; }
  const route = Object.hasOwn(routes, key) ? key : "rotina";
  const [title, subtitle, render] = routes[route];
  document.querySelectorAll("[data-route]").forEach((button) => {
    const selected = button.dataset.route === route;
    button.classList.toggle("active", selected);
    if (selected) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  const [titleEl, subtitleEl, container] = ["page-title", "page-subtitle", "view-container"].map((id) => document.getElementById(id));
  titleEl.textContent = title;
  subtitleEl.textContent = subtitle;
  document.title = `${title} · Forja`;
  // No celular, destaca "Mais" quando a tela aberta fica dentro desse menu.
  document.getElementById("mobile-more-toggle")?.classList.toggle(
    "active", !!document.querySelector(`.mobile-more-panel [data-route="${route}"]`),
  );
  for (const canvas of container.querySelectorAll("canvas")) window.Chart?.getChart(canvas)?.destroy();
  const view = document.createElement("div");
  view.innerHTML = '<div class="card skeleton module-skeleton" role="status" aria-label="Carregando"></div>';
  container.replaceChildren(view);
  window.scrollTo(0, 0);
  try {
    await render(view, navigate);
  } catch (err) {
    const message = document.createElement("div");
    message.className = "alert-box warning";
    message.textContent = err.message;
    view.replaceChildren(message);
  }
}

function navigate(route) {
  if (location.hash === `#${route}`) return;
  location.hash = route;
}

async function showLegacyServerNotice() {
  if (location.port !== "8000") return false;
  try {
    const api = await apiRequest("/openapi.json");
    if (api.info?.title !== "ForjaLocal IA" || api.paths?.["/api/progress/dashboard"]) return false;
  } catch {
    return false;
  }

  const current = new URL(location.href);
  current.port = "8001";
  const notice = document.createElement("section");
  notice.className = "card module-stack";
  const heading = document.createElement("h2");
  heading.textContent = "Esta porta está servindo a versão antiga";
  const instructions = document.createElement("p");
  instructions.textContent = "Use a versão completa na porta 8001. O iniciar.bat atualizado também encontra o servidor disponível.";
  const link = document.createElement("a");
  link.className = "btn btn-primary";
  link.href = current.href;
  link.textContent = "Abrir a versão atual";
  notice.append(heading, instructions, link);
  document.getElementById("page-title").textContent = "Forja";
  document.getElementById("page-subtitle").textContent = "Abra o endereço da versão atual.";
  document.getElementById("view-container").replaceChildren(notice);
  document.querySelectorAll("[data-route]").forEach((button) => { button.disabled = true; });
  updateOllamaBadge();
  return true;
}

async function initApp() {
  if (await showLegacyServerNotice()) return;
  document.querySelectorAll("[data-route]").forEach((button) => button.addEventListener("click", () => {
    navigate(button.dataset.route);
    const menu = button.closest("details");
    if (menu) menu.open = false;
  }));
  document.getElementById("ollama-status-pill").addEventListener("click", () => navigate("ia"));
  // Fecha o menu "Mais" do celular ao tocar fora dele ou apertar Esc.
  const moreMenu = document.querySelector(".mobile-more");
  document.addEventListener("click", (event) => { if (moreMenu?.open && !moreMenu.contains(event.target)) moreMenu.open = false; });
  document.addEventListener("keydown", (event) => { if (event.key === "Escape" && moreMenu) moreMenu.open = false; });
  const toggle = document.getElementById("btn-toggle-theme");
  toggle.addEventListener("click", async () => {
    if (toggle.disabled) return;
    toggle.disabled = true;
    try {
      const settings = await apiRequest("/api/system/settings");
      const theme = settings.theme === "light" ? "dark" : "light";
      const result = await apiRequest("/api/system/settings", { method: "PUT", body: { ...settings, theme } });
      updateSettings(result.settings, result.ollama);
      showToast(theme === "dark" ? "Tema escuro ativado." : "Tema claro ativado.");
    } catch (err) { showToast(err.message, "error"); }
    finally { toggle.disabled = false; }
  });
  window.addEventListener("hashchange", renderRoute);
  renderRoute();
  refreshSystemStatus();
}

document.addEventListener("DOMContentLoaded", initApp);


if (window.isSecureContext && "serviceWorker" in navigator) {
  // Relativo à página: no PC resolve para /sw.js; no Forja Mobile (GitHub Pages), para o sw.js do próprio site.
  navigator.serviceWorker.register(new URL("sw.js", document.baseURI)).catch(() => {});
}
