import { apiRequest, showToast } from "./api.js";
import { localDay } from "./views/shared.js";

let preference;
let interval;
let working = false;
const openedAt = Date.now();
const key = (name) => `forjalocal-reminder-${name}`;

export function setReminderPreferences(settings) {
  preference = settings;
  if (!interval) {
    interval = setInterval(checkReminders, 60_000);
    document.addEventListener("visibilitychange", checkReminders);
  }
}

async function checkReminders() {
  if (document.hidden || !preference || working) return;
  working = true;
  try {
    const now = new Date();
    const today = localDay(now);
    const clock = now.toTimeString().slice(0, 5);
    const sinceWater = Number(localStorage.getItem(key("water"))) || openedAt;
    if (preference.reminder_water_enabled && now.getTime() - sinceWater >= preference.reminder_water_minutes * 60_000) {
      localStorage.setItem(key("water"), String(now.getTime()));
      showToast("Hora de beber água.", "warn");
    }
    const workout = preference.reminder_workout_time;
    if (workout && clock >= workout && localStorage.getItem(key("workout")) !== today) {
      const sessions = await apiRequest("/api/workout/sessions");
      localStorage.setItem(key("workout"), today);
      if (!sessions.some((row) => row.session_date === today)) showToast("É hora do treino. Confira a rotina de hoje.", "warn");
    }
    const meal = clock >= "19:00" ? "jantar" : clock >= "12:30" ? "almoco" : "";
    if (meal && preference.reminder_meals_enabled && localStorage.getItem(key(meal)) !== today) {
      const diary = await apiRequest(`/api/nutrition/day/${today}`);
      localStorage.setItem(key(meal), today);
      if (!diary.items.some((item) => item.meal_type === meal)) {
        showToast(`Lembrete para registrar o ${meal === "almoco" ? "almoço" : meal}.`, "warn");
      }
    }
    await habitReminders(now, today, clock);
  } catch {
    // Uma rede indisponível ou o bloqueio do armazenamento permite tentar no próximo minuto.
  } finally {
    working = false;
  }
}


// ------------------------------------------------------------------------------ hábitos e suplementos (Fase 9.6)
// Locais e opcionais: só com o app aberto (o navegador não garante avisos com o app fechado). Aviso dentro do app
// sempre; notificação do sistema só se o usuário ativou e o navegador concedeu permissão.
const NOTIFY_KEY = "forjalocal-habit-notify";
let habitCache = { at: 0, items: [] };

export const notificationsSupported = () => "Notification" in window;
export const notificationsEnabled = () => notificationsSupported() && Notification.permission === "granted"
  && localStorage.getItem(NOTIFY_KEY) === "1";

export async function enableNotifications() {
  if (!notificationsSupported()) return "indisponivel";
  const result = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  if (result === "granted") localStorage.setItem(NOTIFY_KEY, "1");
  return result;
}

export function disableNotifications() {
  localStorage.removeItem(NOTIFY_KEY);
}

export function refreshHabitReminders(items) {
  habitCache = { at: Date.now(), items: items || [] };
}

async function habitReminders(now, today, clock) {
  if (now.getTime() - habitCache.at > 10 * 60_000) {
    const data = await apiRequest(`/api/habits/dashboard?time=${clock}`);
    refreshHabitReminders(data.dashboard.reminders);
  }
  for (const r of habitCache.items) {
    const id = key(`${r.kind}-${r.id}-${today}`);
    if (r.time > clock || localStorage.getItem(id)) continue;
    localStorage.setItem(id, "1");
    const text = r.kind === "suplemento" ? `Lembrete: registrar ${r.name} (${r.time}), se você tomou.` : `Lembrete do hábito: ${r.name} (${r.time}).`;
    showToast(text, "warn");
    if (notificationsEnabled()) {
      try { new Notification("Forja", { body: text, tag: id }); } catch { /* alguns navegadores só notificam pelo service worker */ }
    }
  }
}
