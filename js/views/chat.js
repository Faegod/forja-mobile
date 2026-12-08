import { apiRequest, showToast } from "../api.js";
import { action, card, dateBr, empty, esc, field, format, meals, send } from "./shared.js";
import { markdown } from "./ai.js";

const api = "/api/chat";
// Fase 10: eventos reais do backend (SSE). O texto só chega depois da validação; nada aqui simula progresso.
const KIND = { registros: "consulta aos seus registros", cientifica: "pergunta científica", personalizada: "recomendação personalizada",
  mista: "seus dados + ciência", conversa: "conversa", comando: "comando", servico: "geração de serviço" };
const TOOL = {
  get_daily_overview: "panorama do dia", get_nutrition_overview: "alimentação", get_daily_nutrition: "alimentação do dia",
  get_nutrition_history: "histórico alimentar", get_workout_overview: "treinamento", get_training_plan: "treino previsto",
  get_workout_history: "histórico de treinos", get_strength_progress: "progressão de cargas", get_muscle_volume: "volume por músculo",
  get_workout_session_review: "pós-treino", get_recovery_overview: "recuperação", get_sleep_history: "sono",
  get_habits_overview: "hábitos e suplementos", get_weekly_review: "revisão semanal", get_daily_routine: "rotina do dia",
  get_user_profile: "perfil e metas", get_goals: "metas", get_weight_trend: "peso", get_hydration: "hidratação",
  get_dashboard_summary: "resumo de 7 dias", search_scientific_evidence: "biblioteca científica",
  request_tools: "outro módulo do app", resposta_direta: "resposta direta dos registros",
};
const VALIDATION = { aprovada: ["Validada", "emerald"], corrigida: ["Corrigida e validada", "blue"], conservadora: ["Resposta conservadora", "amber"],
  bloqueada: ["Bloqueada por segurança", "rose"], deterministica: ["Calculada pelo app", "emerald"], sem_dados: ["Sem dados", "rose"],
  limite_de_contexto: ["Limite de contexto", "rose"] };
const META_KEY = "forja-chat-meta";
const reduceMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function stageText(e) {
  switch (e.stage) {
    case "recebida": return "Solicitação recebida";
    case "intencao": return `Intenção: ${KIND[e.kind] || e.kind}`;
    case "fila": return `Na fila (posição ${e.position})${e.running ? ` — aguardando: ${e.running}` : ""}`;
    case "memorias": return e.count ? `${e.count} memória(s) pessoal(is) relevante(s)` : "Nenhuma memória pessoal relevante";
    case "registros": return `Consultando: ${TOOL[e.tool] || e.tool}`;
    case "ciencia": return "Buscando na biblioteca científica";
    case "ciencia_ok": return e.sources ? `${e.sources} fonte(s) científica(s) recuperada(s)` : "Nenhuma fonte científica relevante";
    case "carregando_modelo": return `Carregando o modelo ${e.model} na memória (primeiro uso ou após inatividade)`;
    case "modelo_carregado": return `Carga do modelo medida pelo Ollama: ${format(e.load_ms / 1000, 1)} s`;
    case "gerando": return e.tokens ? `Gerando resposta (${e.tokens} trechos recebidos, ainda não exibidos)` : "Gerando resposta";
    case "validando": return "Validando a resposta";
    case "corrigindo": return "Corrigindo o que o validador apontou";
    case "conservadora": return e.blocked ? "Pedido bloqueado pelas proteções" : "Usando resposta conservadora verificada";
    case "concluida": return "Concluída";
    case "cancelada": return "Cancelada — conexão com o Ollama encerrada, nada foi gravado";
    case "erro": return `Erro: ${e.message}`;
    default: return e.stage;
  }
}

function actionDetails({ kind, payload }) {
  if (kind === "meal") {
    return `<p class="muted">${esc(meals[payload.meal_type])} · ${esc(dateBr(payload.log_date))} · ${esc(payload.meal_time)}</p>
      <ul>${payload.items.map((item) => `<li>${esc(item.food_name)} · ${format(item.grams)} g${item.is_estimated ? " estimados" : ""}</li>`).join("")}</ul>`;
  }
  if (kind === "workout") {
    return `<p class="muted">${esc(dateBr(payload.session_date))}</p><ul>${payload.sets.map((s) =>
      `<li>${esc(s.exercise_name)} · série ${s.set_number} · ${format(s.weight_kg)} kg × ${s.reps}</li>`).join("")}</ul>`;
  }
  if (kind === "water") {
    return `<p class="muted">${esc(dateBr(payload.log_date))}</p><ul><li>Água · ${format(payload.amount_ml, 0)} mL</li></ul>`;
  }
  if (kind === "memory") {
    return `<p class="muted">Memória do Coach · ${esc(payload.category_label || payload.category)}</p><ul><li>${esc(payload.content)}</li>
      ${payload.replaces ? `<li class="muted">Substitui: ${esc(payload.replaces)}</li>` : ""}</ul>`;
  }
  return "";
}

const loadMeta = () => { try { return JSON.parse(sessionStorage.getItem(META_KEY)) || {}; } catch { return {}; } };
const saveMeta = (all) => { try { sessionStorage.setItem(META_KEY, JSON.stringify(all)); } catch { /* cota cheia: só perde os detalhes */ } };

function metaHtml(meta) {
  if (!meta) return "";
  const [label, tone] = VALIDATION[meta.validation] || [meta.validation, "muted"];
  const tools = (meta.tools || []).filter((t) => t !== "request_tools");
  return `<div class="chat-meta">
    <span class="badge badge-${tone}">${esc(label)}</span>
    ${meta.model ? `<span class="chat-chip" title="Modelo usado">${esc(meta.model)}</span>` : ""}
    ${meta.latency_s != null ? `<span class="chat-chip" title="Tempo real até a resposta validada">${format(meta.latency_s, 1)} s</span>` : ""}
    ${tools.length ? `<span class="chat-chip" title="Dados consultados">Consultou: ${esc(tools.map((t) => TOOL[t] || t).join(", "))}</span>` : ""}
    ${(meta.citations || []).length ? `<span class="chat-chip" title="Fontes citadas (lista completa no texto)">Fontes: ${esc(meta.citations.join(", "))}</span>` : ""}
  </div>`;
}

export async function renderChatView(root) {
  root.innerHTML = card("Conversa", `<div id="chat-messages" class="chat-log" role="log" aria-live="polite" aria-label="Conversa com o personal"></div>
    <button type="button" class="btn btn-secondary btn-sm chat-jump" id="chat-jump" hidden>Ir para a última mensagem</button>
    <div id="chat-live" class="chat-live" hidden>
      <div class="chat-live-head"><strong id="chat-live-title">Preparando resposta</strong><span id="chat-elapsed" class="chat-chip" aria-label="Tempo decorrido">0,0 s</span>
        <button type="button" class="btn btn-secondary btn-sm" id="chat-cancel">Cancelar</button></div>
      <ol id="chat-steps" class="chat-steps" role="status" aria-live="polite"></ol></div>
    <div class="module-actions chat-examples">
    <button type="button" class="btn btn-secondary" data-prompt="O que eu treino hoje?">Treino de hoje</button>
    <button type="button" class="btn btn-secondary" data-prompt="Como foi minha proteína essa semana?">Proteína da semana</button>
    <button type="button" class="btn btn-secondary" data-prompt="Como estão meus hábitos e suplementos hoje?">Hábitos de hoje</button>
    </div>
    <form id="chat-send" class="module-row">
    ${field("Mensagem", '<textarea name="message" maxlength="1500" rows="2" required placeholder="Pergunte ao Coach ou registre: «registra meu almoço: 200 g de arroz»"></textarea>')}
    <button class="btn btn-primary" id="chat-submit">Enviar</button></form>
    <p class="muted chat-hint">Enter envia · Shift+Enter quebra a linha. O texto aparece só depois de validado.</p>`);
  const messages = root.querySelector("#chat-messages");
  const form = root.querySelector("#chat-send");
  const input = form.elements.message;
  const submitButton = root.querySelector("#chat-submit");
  const live = root.querySelector("#chat-live");
  const steps = root.querySelector("#chat-steps");
  const elapsed = root.querySelector("#chat-elapsed");
  const cancelButton = root.querySelector("#chat-cancel");
  const jump = root.querySelector("#chat-jump");
  const meta = loadMeta();
  let current = null; // { jobId, controller, timer }
  let lastQuestion = "";

  const nearBottom = () => messages.scrollHeight - messages.scrollTop - messages.clientHeight < 80;
  const toBottom = () => { messages.scrollTop = messages.scrollHeight; jump.hidden = true; };
  messages.addEventListener("scroll", () => { if (nearBottom()) jump.hidden = true; });
  jump.onclick = toBottom;

  async function refresh({ follow = true, reveal = null } = {}) {
    const stick = follow || nearBottom();
    const history = await apiRequest(api);
    lastQuestion = [...history].reverse().find((e) => e.role === "user")?.content || "";
    const lastAssistant = [...history].reverse().find((e) => e.role === "assistant")?.id;
    messages.innerHTML = history.map((entry) => `<article class="chat-bubble ${entry.role === "user" ? "mine" : ""}" data-id="${entry.id}">
      <strong>${entry.role === "user" ? "Você" : "Coach"}</strong>${entry.role === "user"
        ? `<p class="chat-text">${esc(entry.content)}</p>` : `<div class="chat-text md">${markdown(entry.content)}</div>`}
      ${entry.role === "assistant" ? metaHtml(meta[entry.id]) : ""}
      ${entry.action_status === "pending" && entry.action ? `<div class="chat-preview">
        ${actionDetails(entry.action)}<div class="module-actions"><button type="button" class="btn btn-primary" data-id="${entry.id}" data-decision="confirm">Confirmar registro</button>
        <button type="button" class="btn btn-secondary" data-id="${entry.id}" data-decision="cancel">Cancelar</button></div></div>`
        : entry.action_status === "confirmed" ? '<span class="muted">Registro confirmado.</span>'
        : entry.action_status === "cancelled" ? '<span class="muted">Registro cancelado.</span>' : ""}
      ${entry.role === "assistant" ? `<div class="chat-tools-row">
        <button type="button" class="chat-tool" data-copy="${entry.id}" aria-label="Copiar resposta">Copiar</button>
        ${entry.id === lastAssistant && lastQuestion && !entry.action ? '<button type="button" class="chat-tool" data-regen aria-label="Gerar a resposta de novo">Regenerar</button>' : ""}</div>` : ""}
      </article>`.replace(/>\s+</g, "><")).join("") || empty("Pergunte sobre seus registros ou envie uma refeição ou treino para conferir antes de salvar.");
    messages.querySelectorAll("[data-decision]").forEach((button) => button.onclick = action(button, async () => {
      const result = await send(`${api}/${button.dataset.id}/decision`, { decision: button.dataset.decision });
      await refresh({ follow: false });
      showToast(result.action_status === "confirmed" ? "Registro confirmado." : "Registro cancelado.");
    }));
    messages.querySelectorAll("[data-copy]").forEach((button) => button.onclick = async () => {
      const text = history.find((e) => String(e.id) === button.dataset.copy)?.content || "";
      try {
        await navigator.clipboard.writeText(text);
        showToast("Resposta copiada.");
      } catch {
        showToast("Não foi possível copiar neste navegador.", "error");
      }
    });
    messages.querySelector("[data-regen]")?.addEventListener("click", () => ask(lastQuestion));
    if (reveal) revealText(messages.querySelector(`[data-id="${reveal}"] .chat-text`));
    if (stick) toBottom(); else if (history.length) jump.hidden = false;
  }

  /** Apresentação progressiva opcional de um texto JÁ validado: blocos aparecem em sequência (só visual; o tempo
   * real já terminou e aparece no selo da resposta). Desligada com "reduzir movimento". */
  function revealText(node) {
    if (!node || reduceMotion()) return;
    [...node.children].forEach((block, index) => {
      block.classList.add("chat-reveal-block");
      block.style.animationDelay = `${Math.min(index, 20) * 70}ms`;
    });
  }

  function addStep(event) {
    const done = ["concluida", "cancelada", "erro"].includes(event.stage);
    const last = steps.lastElementChild;
    if (event.stage === "gerando" && last?.dataset.stage === "gerando") {
      last.querySelector("span").textContent = stageText(event); // mesmo passo: só atualiza a contagem real
      last.querySelector("small").textContent = `${format((event.t_ms || 0) / 1000, 1)} s`;
      return;
    }
    steps.querySelectorAll("li.active").forEach((li) => li.classList.replace("active", "done"));
    const li = document.createElement("li");
    li.dataset.stage = event.stage;
    li.className = done ? `final ${event.stage}` : "active";
    li.innerHTML = `<span>${esc(stageText(event))}</span><small>${format((event.t_ms || 0) / 1000, 1)} s</small>`;
    steps.appendChild(li);
    if (nearBottom()) toBottom();
  }

  function setBusy(busy) {
    submitButton.disabled = busy;
    input.disabled = busy;
    root.querySelectorAll("[data-prompt]").forEach((b) => { b.disabled = busy; });
    cancelButton.hidden = !busy;
    if (busy) {
      const started = performance.now();
      clearInterval(current?.timer);
      current.timer = setInterval(() => { elapsed.textContent = `${format((performance.now() - started) / 1000, 1)} s`; }, 100);
    } else {
      clearInterval(current?.timer);
    }
  }

  async function conventional(message) {
    // Modo convencional (sem streaming): navegadores sem leitura de corpo em fluxo ou falha do SSE.
    root.querySelector("#chat-live-title").textContent = "Preparando resposta";
    await send(api, { message });
    return { done: true, id: null };
  }

  async function streamed(message) {
    const controller = new AbortController();
    current.controller = controller;
    const response = await fetch(`${api}/stream`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message }), signal: controller.signal,
    });
    if (response.status === 409) throw new Error((await response.json().catch(() => ({}))).detail || "Já existe uma resposta em andamento.");
    if (!response.ok || !response.body) return conventional(message);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let final = null;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let cut;
      while ((cut = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        if (!block.startsWith("data: ")) continue; // comentários de keep-alive
        const event = JSON.parse(block.slice(6));
        if (event.stage === "recebida") current.jobId = event.job_id;
        addStep(event);
        if (["concluida", "cancelada", "erro"].includes(event.stage)) final = event;
      }
    }
    if (final?.stage === "concluida") {
      if (final.meta) { meta[final.message.id] = final.meta; saveMeta(meta); }
      return { done: true, id: final.message.id };
    }
    if (final?.stage === "erro") throw new Error(`${final.message} Nada foi gravado; tente de novo.`);
    return { done: false }; // cancelada: o texto digitado continua no campo
  }

  async function ask(message) {
    if (current) return;
    if (!message.trim()) { showToast("Digite uma mensagem.", "error"); return; }
    steps.innerHTML = "";
    current = { jobId: null, controller: null, timer: null };
    root.querySelector("#chat-live-title").textContent = "Processando";
    setBusy(true);
    live.hidden = false;
    try {
      const out = typeof ReadableStream === "function" ? await streamed(message) : await conventional(message);
      if (out.done) {
        form.reset();
        await refresh({ reveal: out.id });
        live.hidden = true;
      }
    } catch (err) {
      if (err.name !== "AbortError") {
        addStep({ stage: "erro", message: err.message, t_ms: 0 });
        showToast(err.message, "error");
      }
    } finally {
      setBusy(false);
      current = null;
      input.focus();
    }
  }

  cancelButton.addEventListener("click", async () => {
    if (!current) return;
    cancelButton.disabled = true;
    try {
      if (current.jobId) await send(`/api/ai/jobs/${current.jobId}/cancel`, {});
      else current.controller?.abort(); // sem id ainda: fechar a conexão também cancela no servidor
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      cancelButton.disabled = false;
    }
  });

  form.addEventListener("submit", (event) => { event.preventDefault(); ask(input.value); });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); ask(input.value); }
  });
  root.querySelectorAll("[data-prompt]").forEach((button) => button.onclick = () => ask(button.dataset.prompt));
  await refresh();
}
