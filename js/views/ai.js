/**
 * Central de IA (Fase 6): visão geral, configurações, memórias, conhecimento científico, laboratório e diagnóstico.
 * Só mostra dados reais das APIs locais; o que ainda não existe aparece marcado como indisponível.
 */
import { apiRequest, showToast } from "../api.js";
import { openSheet, closeSheet } from "../sheet.js";
import { action, card, empty, esc, field, format, opt, send } from "./shared.js";

const TABS = [
  ["overview", "Visão geral"], ["performance", "Desempenho"], ["config", "Modelos e configurações"], ["memories", "Memórias pessoais"], ["briefing", "Briefing"],
  ["science", "Conhecimento científico"], ["lab", "Laboratório de IA"], ["diagnostics", "Diagnóstico"],
];
let activeTab = "overview";

const STATUS = {
  ok: ["Correta", "emerald"], corrigida: ["Corrigida", "blue"], conservadora: ["Conservadora", "amber"],
  bloqueada: ["Bloqueada", "rose"], falha_dados: ["Falha nos dados", "rose"], contexto: ["Limite de contexto", "rose"],
  erro_ollama: ["Falha de comunicação", "rose"], cancelada: ["Cancelada", "muted"], pausada: ["Modo Economia", "muted"],
};
const VERDICT = { approved: "aprovada", warning: "com avisos", correction_required: "precisa de correção", blocked: "bloqueada" };
const RAG_STATUS = { ok: "Encontrou fontes", sem_evidencias: "Sem fontes relevantes", indisponivel: "RAG indisponível" };

const skeleton = (rows = 3) => `<div class="card">${'<div class="skeleton"></div>'.repeat(rows)}</div>`;
const badge = (text, tone = "muted") => `<span class="badge badge-${tone}">${esc(text)}</span>`;
const onOff = (value) => value ? badge("Ligado", "emerald") : badge("Desligado", "muted");
const kpi = (label, value, meta, accent = "brand") => `<div class="kpi-card kpi-accent-${accent}">
  <div class="kpi-label">${esc(label)}</div><div class="kpi-value">${esc(value)}</div><div class="kpi-meta">${esc(meta)}</div></div>`;
const pct = (part, total) => (total ? Math.max(0, Math.min(100, part / total * 100)) : 0);
const fmtDate = (iso) => {
  if (!iso) return "nunca";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? esc(iso)
    : date.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
};
const num = (value, digits = 1, unit = "") => (value === null || value === undefined ? "—" : `${format(value, digits)}${unit}`);

function meter(label, used, total, unit, digits = 1) {
  const value = pct(used, total);
  const level = value >= 90 ? "crit" : value >= 75 ? "warn" : "";
  return `<div class="ai-meter ${level}"><div class="ai-meter-head"><span>${esc(label)}</span>
    <strong>${num(used, digits)} / ${num(total, digits)} ${esc(unit)} · ${format(value, 0)}%</strong></div>
    <div class="ai-meter-bar" role="progressbar" aria-label="${esc(label)}" aria-valuenow="${Math.round(value)}" aria-valuemin="0" aria-valuemax="100"><span style="--value:${value}%"></span></div></div>`;
}

function bars(entries, color = "var(--accent-blue)") {
  const max = Math.max(1, ...entries.map(([, value]) => Number(value) || 0));
  return `<div class="ai-bars">${entries.map(([label, value, tone]) => `<div class="ai-bar"><span title="${esc(label)}">${esc(label)}</span>
    <div class="ai-bar-track"><span style="--value:${pct(Number(value) || 0, max)}%;--bar-color:${tone || color}"></span></div><strong>${esc(value)}</strong></div>`).join("")}</div>`;
}

function toggle(name, label, checked, hint = "", disabled = false) {
  return `<label class="ai-switch ${disabled ? "disabled" : ""}"><input type="checkbox" role="switch" name="${name}" ${checked ? "checked" : ""} ${disabled ? "disabled" : ""}>
    <span class="ai-switch-track" aria-hidden="true"></span><span><strong>${esc(label)}</strong>${hint ? `<small>${esc(hint)}</small>` : ""}</span></label>`;
}

/** Repete `work` enquanto o painel continuar na tela (para ao trocar de aba ou de página). */
function live(alive, work, ms) {
  const timer = setInterval(() => { if (!alive()) clearInterval(timer); else work().catch(() => {}); }, ms);
}

/** POST/PUT que devolve também o corpo de erro (ex.: memória em conflito traz `existing`). */
async function sendRaw(path, body, method = "POST") {
  const response = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
}

// ----------------------------------------------------------------------------------------------- página
export async function renderAiCenterView(root) {
  root.innerHTML = `<div class="ai-center">
    <nav class="ai-tabs" role="tablist" aria-label="Seções da Central de IA">${TABS.map(([key, label]) =>
      `<button type="button" role="tab" id="ai-tab-${key}" data-tab="${key}" aria-controls="ai-panel">${esc(label)}</button>`).join("")}</nav>
    <div id="ai-panel" class="ai-panel" role="tabpanel" tabindex="-1"></div></div>`;
  const panel = root.querySelector("#ai-panel");
  const buttons = [...root.querySelectorAll("[data-tab]")];
  let token = 0;

  async function show(tab) {
    activeTab = tab;
    const mine = ++token;
    const alive = () => mine === token && panel.isConnected;
    buttons.forEach((button) => {
      const selected = button.dataset.tab === tab;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
      if (selected) button.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    panel.setAttribute("aria-labelledby", `ai-tab-${tab}`);
    panel.innerHTML = skeleton(4);
    try {
      await RENDER[tab](panel, alive);
    } catch (err) {
      if (alive()) panel.innerHTML = `<div class="alert-box warning" role="alert">${esc(err.message)}</div>`;
    }
  }
  buttons.forEach((button, index) => {
    button.addEventListener("click", () => show(button.dataset.tab));
    button.addEventListener("keydown", (event) => {
      const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
      if (!step) return;
      const next = buttons[(index + step + buttons.length) % buttons.length];
      next.focus();
      show(next.dataset.tab);
    });
  });
  await show(activeTab);
}

// ----------------------------------------------------------------------------------------------- visão geral
function hardwareHtml(hw) {
  const gpus = hw.gpu.available ? hw.gpu.gpus.map((gpu) => `<p><strong>${esc(gpu.name)}</strong>
    <span class="muted"> · driver ${esc(gpu.driver)} · ${num(gpu.temperature_c, 0, " °C")}</span></p>
    ${meter("VRAM dedicada", gpu.memory_used_mb / 1024, gpu.memory_total_mb / 1024, "GB")}
    ${meter("Uso da GPU", gpu.utilization_pct, 100, "%", 0)}`).join("")
    : `<p class="muted">${esc(hw.gpu.message || "GPU indisponível.")}</p>`;
  const ram = hw.ram.available ? meter("RAM do sistema", hw.ram.used_gb, hw.ram.total_gb, "GB") : '<p class="muted">RAM indisponível.</p>';
  return `<div class="ai-badges"><span class="ai-tag-live"><span class="ai-dot live"></span>Ao vivo</span>
    <span class="muted">medido às ${esc(hw.measured_at || "—")}</span></div>${gpus}${ram}
    <p class="ai-note">Memória compartilhada da GPU: não medida aqui (exige contadores do Windows). Use o Gerenciador de Tarefas.</p>`;
}

async function overviewTab(panel, alive) {
  const data = await apiRequest("/api/ai/overview");
  if (!alive()) return;
  const { settings: s, ollama: o, context: c, telemetry: t } = data;
  const caps = o.capabilities?.list;
  const enabled = data.tools.filter((tool) => tool.enabled).length;
  const bench = data.benchmark;
  panel.innerHTML = `<div><div class="ai-kpis">
    ${kpi("Ollama", o.online ? "Online" : "Offline", o.online ? `versão ${o.version ?? "—"} · ${o.url}` : (o.message || "Abra o Ollama no Windows."), o.online ? "emerald" : "rose")}
    ${kpi("Modelo do Coach", s.coach_model, caps ? `capacidades: ${caps.join(", ")}` : "capacidades indisponíveis (Ollama offline)", "brand")}
    ${kpi("Contexto efetivo", `${format(c.num_ctx, 0)} tokens`, `entrada até ${format(c.input_limit, 0)} · resposta até ${c.num_predict}`, "blue")}
    ${kpi("Referências científicas", data.library.documents ?? "—", data.library.error || `embeddings ${data.library.embedding_model}`, "purple")}
    ${kpi("Memórias pessoais", data.memories.active, `${data.memories.inactive} desativada(s)`, "amber")}
    ${kpi("Ferramentas", `${enabled}/${data.tools.length}`, s.coach_mode === "ferramentas" ? "Coach com ferramentas" : "modo legado: ferramentas desligadas", "emerald")}
  </div>
  <div class="module-grid"><div class="module-stack">
    ${card("Hardware", `<div id="ai-hw">${'<div class="skeleton"></div>'.repeat(3)}</div>`, "Atualiza a cada 5 s enquanto esta aba estiver aberta.")}
    ${card("Modelos carregados agora", o.online ? (o.loaded.length ? `<ul class="ai-list">${o.loaded.map((m) => `<li><span>${esc(m.name)}
      <small>contexto ${m.context_length ? format(m.context_length, 0) : "—"} · expira ${fmtDate(m.expires_at)}</small></span>
      <span>${badge(`${num(m.vram_gb)} GB VRAM`, "blue")}</span></li>`).join("")}</ul>`
      : empty("Nenhum modelo carregado. O Ollama carrega o modelo na primeira pergunta (alguns segundos).")) : empty("Ollama offline."))}
    ${card("Solicitações do Coach", t.total ? `<div class="ai-chips">
      <span class="ai-chip">Solicitações <strong>${t.total}</strong></span>
      <span class="ai-chip">Latência média <strong>${num(t.latency_s.mean, 1, " s")}</strong></span>
      <span class="ai-chip">Mediana <strong>${num(t.latency_s.median, 1, " s")}</strong></span>
      <span class="ai-chip">P95 <strong>${num(t.latency_s.p95, 1, " s")}</strong></span>
      <span class="ai-chip">Tokens gerados (média) <strong>${num(t.generated_tokens_mean, 0)}</strong></span></div>`
      : empty("Ainda não há solicitações medidas. As métricas aparecem depois de usar o Coach no chat."),
      "Medido no chat deste PC (telemetria local, sem conteúdo das conversas).")}
    ${card("Benchmark", bench ? `<p><span class="ai-tag-hist">Histórico</span> <span class="muted">${esc(bench.file)}${bench.date ? ` · ${esc(bench.date)}` : ""}</span></p>
      <div class="ai-table-wrap"><table class="ai-table"><thead><tr><th>Modelo</th><th>Úteis</th><th>Latência média</th><th>P95</th><th>Execuções</th></tr></thead>
      <tbody>${bench.rows.map((r) => `<tr><td>${esc(r.model)}${r.mode && r.mode !== r.model ? ` <small class="muted">${esc(r.mode)}</small>` : ""}</td><td>${r.useful_rate == null ? "—" : `${format(r.useful_rate * 100, 0)}%`}</td>
      <td>${num(r.latency_mean_s, 1, " s")}</td><td>${num(r.latency_p95_s, 1, " s")}</td><td>${esc(r.executions ?? "—")}</td></tr>`).join("")}</tbody></table></div>`
      : empty("Nenhum relatório de Evals encontrado."), "Resultado de Evals já executados. Não é medição ao vivo.")}
  </div><div class="module-stack">
    ${card("Recursos da IA", `<ul class="ai-list">
      <li><span>Modo do Coach</span>${badge(s.coach_mode === "ferramentas" ? "Com ferramentas" : "Legado", s.coach_mode === "ferramentas" ? "emerald" : "amber")}</li>
      <li><span>RAG científico<small>top ${s.rag_top_k} · similaridade ≥ ${format(s.rag_min_similarity, 2)}</small></span>${onOff(s.rag_enabled)}</li>
      <li><span>Memória curta<small>até ${s.memory_max_messages} mensagens</small></span>${onOff(s.memory_enabled)}</li>
      <li><span>Memória longa<small>até ${s.long_term_memory_max_items} memórias por pergunta</small></span>${onOff(s.long_term_memory_enabled)}</li>
      <li><span>Validação avançada</span>${onOff(s.advanced_validation_enabled)}</li>
      <li><span>Correção automática</span>${onOff(s.auto_correction_enabled)}</li>
      <li><span>Thinking</span>${onOff(s.thinking_enabled)}</li>
      <li><span>Saída estruturada</span>${onOff(s.structured_output_enabled)}</li>
      <li><span>Temperatura</span>${badge(format(s.temperature, 2), "muted")}</li>
      <li><span>Modelo dos parsers<small>leitura de refeições e treinos por texto</small></span>${badge(data.parser_model, "muted")}</li></ul>`)}
    ${card("Ferramentas disponíveis", `<ul class="ai-list">${data.tools.map((tool) => `<li><span><code>${esc(tool.name)}</code>
      <small>${esc(tool.description)}</small></span>${tool.enabled ? badge("Ativa", "emerald") : badge("Inativa", "muted")}</li>`).join("")}</ul>`)}
    ${card("Proteções sempre ativas", `<ul class="ai-list">${data.protections.map((p) => `<li><span>${esc(p)}</span>${badge("Fixa", "purple")}</li>`).join("")}</ul>`,
      "Não podem ser desligadas nas configurações.")}
  </div></div></div>`;
  const hwBox = panel.querySelector("#ai-hw");
  const refresh = async () => {
    const hw = await apiRequest("/api/ai/hardware", { timeoutMs: 10_000 });
    if (alive()) hwBox.innerHTML = hardwareHtml(hw);
  };
  await refresh().catch((err) => { hwBox.innerHTML = `<p class="muted">${esc(err.message)}</p>`; });
  live(alive, refresh, 5000);
}

// ----------------------------------------------------------------------------------------------- configurações
const FIELDS = ["coach_mode", "coach_model", "rag_enabled", "embedding_model", "rag_top_k", "rag_min_similarity", "memory_enabled",
  "memory_max_messages", "long_term_memory_enabled", "long_term_memory_max_items", "advanced_validation_enabled",
  "auto_correction_enabled", "thinking_enabled", "structured_output_enabled", "temperature"];
const LABELS = {
  coach_mode: "Modo", coach_model: "Modelo", rag_enabled: "RAG", embedding_model: "Embeddings", rag_top_k: "Top K",
  rag_min_similarity: "Similaridade mínima", memory_enabled: "Memória curta", memory_max_messages: "Mensagens",
  long_term_memory_enabled: "Memória longa", long_term_memory_max_items: "Memórias por pergunta",
  advanced_validation_enabled: "Validação avançada", auto_correction_enabled: "Correção automática",
  thinking_enabled: "Thinking", structured_output_enabled: "Saída estruturada", temperature: "Temperatura",
};
const showValue = (value) => (typeof value === "boolean" ? (value ? "ligado" : "desligado") : String(value));

function readForm(form) {
  const values = {};
  for (const name of FIELDS) {
    const input = form.elements[name];
    if (!input || input.disabled && input.tagName === "SELECT") continue;
    values[name] = input.type === "checkbox" ? input.checked
      : input.type === "number" || input.type === "range" ? Number(input.value) : input.value;
  }
  return values;
}

function fillForm(form, values) {
  for (const name of FIELDS) {
    const input = form.elements[name];
    if (!input || values[name] === undefined || input.disabled) continue;
    if (input.type === "checkbox") input.checked = !!values[name];
    else input.value = values[name];
  }
  form.querySelectorAll("output[data-for]").forEach((out) => { out.value = format(Number(form.elements[out.dataset.for].value), 2); });
}

async function configTab(panel, alive) {
  const [data, previous, hw] = await Promise.all([
    apiRequest("/api/ai/overview"), apiRequest("/api/system/coach/previous"),
    apiRequest("/api/ai/hardware", { timeoutMs: 10_000 }).catch(() => null),
  ]);
  if (!alive()) return;
  const saved = data.settings;
  const models = data.ollama.models || [];
  const chat = models.filter((m) => !m.embedding);
  const embeds = models.filter((m) => m.embedding);
  const vramGb = hw?.gpu?.available ? hw.gpu.gpus[0].memory_total_mb / 1024 : null;
  const offline = !data.ollama.online;
  const base = (name) => String(name).split(":")[0];
  const modelOptions = (chat.some((m) => m.name === saved.coach_model) ? chat : [{ name: saved.coach_model, size_gb: null }, ...chat])
    .map((m) => opt(m.name, `${m.name}${m.size_gb ? ` · ${format(m.size_gb, 1)} GB` : ""}`, m.name === saved.coach_model)).join("");
  const embedList = embeds.some((m) => base(m.name) === base(saved.embedding_model)) ? embeds : [{ name: saved.embedding_model }, ...embeds];
  const embedOptions = embedList.map((m) => {
    const value = base(m.name) === base(saved.embedding_model) ? saved.embedding_model : m.name.replace(/:latest$/, "");
    return opt(value, m.name, value === saved.embedding_model);
  }).join("");
  const prev = previous.previous;
  const diff = prev ? FIELDS.filter((k) => prev[k] !== undefined && prev[k] !== saved[k]) : [];

  panel.innerHTML = `<form id="ai-config" novalidate><div class="module-grid"><div class="module-stack">
    ${card("Modelo principal", `
      ${offline ? '<div class="alert-box warning" role="status">Ollama offline: não dá para listar os modelos instalados. A troca de modelo fica bloqueada até o Ollama abrir.</div>' : ""}
      <div class="module-fields">
      ${field("Modo do Coach", `<select name="coach_mode">${opt("ferramentas", "Com ferramentas (recomendado)", saved.coach_mode === "ferramentas")}${opt("legado", "Legado (sem ferramentas)", saved.coach_mode === "legado")}</select>`)}
      ${field("Modelo do Coach", `<select name="coach_model" ${offline ? "disabled" : ""}>${modelOptions}</select>`)}
      </div>
      <p class="ai-note" id="ai-model-note"></p>
      <p class="ai-note">Modelo dos parsers (texto de refeições e treinos): <strong>${esc(data.parser_model)}</strong>. Ele não é alterado aqui.</p>`,
      "Só aparecem modelos instalados no Ollama deste PC.")}
    ${card("Conhecimento científico (RAG)", `
      ${toggle("rag_enabled", "Buscar evidências na biblioteca local", saved.rag_enabled, "Fontes recuperadas por similaridade; o Coach só pode citar o que foi recuperado.")}
      <div class="module-fields">
      ${field("Modelo de embeddings", `<select name="embedding_model" ${offline ? "disabled" : ""}>${embedOptions}</select>`)}
      ${field("Top K (fontes por busca)", `<input name="rag_top_k" type="number" min="1" max="8" step="1" value="${saved.rag_top_k}">`)}
      </div>
      ${field("Similaridade mínima", `<div class="ai-range"><input name="rag_min_similarity" type="range" min="0" max="1" step="0.05" value="${saved.rag_min_similarity}"><output data-for="rag_min_similarity">${format(saved.rag_min_similarity, 2)}</output></div>`)}
      <p class="ai-note">O modelo de embeddings precisa ser o mesmo usado para gerar a biblioteca (${esc(data.library.embedding_model || "—")}); outro modelo desativa a busca.</p>`)}
    ${card("Geração", `
      ${field("Temperatura", `<div class="ai-range"><input name="temperature" type="range" min="0" max="1" step="0.05" value="${saved.temperature}"><output data-for="temperature">${format(saved.temperature, 2)}</output></div>`)}
      <p class="ai-note">0,3 é o valor recomendado e o usado no benchmark. Valores altos deixam as respostas menos consistentes e aumentam as correções.</p>
      ${field("Contexto (num_ctx)", `<input value="${format(data.context.num_ctx, 0)} tokens (fixo)" readonly>`)}
      <p class="ai-note">O contexto não é configurável: o orçamento de histórico, memórias e ferramentas foi calibrado para 8192 tokens. Valores maiores aumentam o uso de VRAM e a latência.</p>`)}
  </div><div class="module-stack">
    ${card("Memória", `
      ${toggle("memory_enabled", "Memória curta (conversa recente)", saved.memory_enabled, "Últimas mensagens do chat como contexto.")}
      ${field("Limite de mensagens", `<input name="memory_max_messages" type="number" min="0" max="40" value="${saved.memory_max_messages}">`)}
      ${toggle("long_term_memory_enabled", "Memória longa (preferências confirmadas)", saved.long_term_memory_enabled, "Memórias relevantes entram no prompt.")}
      ${field("Memórias por pergunta", `<input name="long_term_memory_max_items" type="number" min="0" max="10" value="${saved.long_term_memory_max_items}">`)}
      <p class="ai-note">Mesmo com a memória longa desligada, alergias e restrições registradas continuam sendo conferidas em toda resposta.</p>`)}
    ${card("Validação", `
      ${toggle("advanced_validation_enabled", "Validação avançada", saved.advanced_validation_enabled, "Confere dados pessoais, exercícios, citações e números.")}
      ${toggle("auto_correction_enabled", "Correção automática", saved.auto_correction_enabled, "Uma tentativa de correção antes da resposta conservadora.")}
      ${toggle("thinking_enabled", "Thinking", saved.thinking_enabled)}
      <p class="ai-note" id="ai-think-note"></p>
      ${toggle("structured_output_enabled", "Saída estruturada obrigatória", saved.structured_output_enabled, "Chamada extra em JSON: mais latência; experimental.")}`)}
    ${card("Proteções fixas", `<ul class="ai-list">${data.protections.map((p) => `<li><span>${esc(p)}</span>${badge("Sempre ativa", "purple")}</li>`).join("")}</ul>`)}
  </div></div>
  <div class="ai-actions-bar"><span class="ai-dirty" id="ai-dirty" role="status"><span class="ai-dot" style="background:var(--accent-amber)"></span>Alterações não salvas</span>
    <div class="module-actions">
      <button type="button" class="btn btn-secondary" id="ai-recommended">Usar recomendadas</button>
      <button type="button" class="btn btn-secondary" id="ai-previous" ${diff.length ? "" : "disabled"} title="${diff.length ? esc(diff.map((k) => `${LABELS[k]}: ${showValue(saved[k])} → ${showValue(prev[k])}`).join("\n")) : "Nenhuma configuração anterior diferente da atual"}">Restaurar anterior</button>
      <button type="button" class="btn btn-secondary" id="ai-cancel">Cancelar</button>
      <button type="submit" class="btn btn-primary" id="ai-save">Salvar</button>
    </div></div></form>`;

  const form = panel.querySelector("#ai-config");
  const dirtyTag = panel.querySelector("#ai-dirty");
  const modelNote = panel.querySelector("#ai-model-note");
  const thinkNote = panel.querySelector("#ai-think-note");
  const changes = () => Object.fromEntries(Object.entries(readForm(form)).filter(([k, v]) => saved[k] !== v));
  const markDirty = () => dirtyTag.classList.toggle("show", Object.keys(changes()).length > 0);
  let capsToken = 0;

  async function describeModel() {
    const name = form.elements.coach_model.value;
    const info = models.find((m) => m.name === name);
    const parts = [];
    const tooBig = !!(info?.size_gb && vramGb && info.size_gb + 1.5 > vramGb);
    if (info?.size_gb) {
      parts.push(`Arquivo de ~${format(info.size_gb, 1)} GB${info.parameters ? ` · ${info.parameters}` : ""}${info.quantization ? ` · ${info.quantization}` : ""}.`);
      if (vramGb) parts.push(tooBig
        ? `Pode não caber inteiro nos ${format(vramGb, 0)} GB de VRAM: partes vão para a RAM e a resposta fica bem mais lenta.`
        : `Cabe nos ${format(vramGb, 0)} GB de VRAM com o contexto de 8192 tokens.`);
    }
    if (name !== saved.coach_model) parts.push("A primeira resposta após a troca leva alguns segundos a mais (carregamento).");
    modelNote.textContent = parts.join(" ");
    modelNote.classList.toggle("warn", tooBig);
    const mine = ++capsToken;
    const think = form.elements.thinking_enabled;
    thinkNote.textContent = "Verificando suporte do modelo…";
    try {
      const caps = offline ? null : (await apiRequest(`/api/ai/capabilities?model=${encodeURIComponent(name)}`)).capabilities;
      if (mine !== capsToken || !alive()) return;
      const supported = caps ? caps.includes("thinking") : null;
      think.disabled = supported === false;
      think.closest(".ai-switch").classList.toggle("disabled", supported === false);
      if (supported === false) think.checked = false;
      thinkNote.textContent = supported === false ? `O modelo ${name} não suporta Thinking.`
        : supported ? "Raciocínio antes de responder: aumenta muito a latência e consome parte do limite de 900 tokens de resposta. Recomendado desligado."
        : "Não foi possível verificar o suporte (Ollama offline).";
      thinkNote.classList.toggle("warn", !!supported);
      markDirty();
    } catch {
      if (mine === capsToken) thinkNote.textContent = "Não foi possível verificar o suporte a Thinking.";
    }
  }
  form.addEventListener("input", (event) => {
    const out = form.querySelector(`output[data-for="${event.target.name}"]`);
    if (out) out.value = format(Number(event.target.value), 2);
    markDirty();
  });
  form.elements.coach_model.addEventListener("change", describeModel);
  describeModel();

  const saveButton = form.querySelector("#ai-save");
  form.addEventListener("submit", action(saveButton, async () => {
    if (!form.reportValidity()) return;
    const body = changes();
    if (!Object.keys(body).length) { showToast("Nada para salvar."); return; }
    await send("/api/system/coach", body, "PUT");
    showToast("Configuração salva. A anterior ficou registrada para restaurar.");
    if (alive()) await configTab(panel, alive);
  }));
  panel.querySelector("#ai-cancel").addEventListener("click", () => {
    form.elements.thinking_enabled.disabled = false;
    fillForm(form, saved);
    markDirty();
    describeModel();
  });
  panel.querySelector("#ai-recommended").addEventListener("click", () => {
    const rec = { ...data.recommended };
    if (!chat.some((m) => m.name === rec.coach_model)) delete rec.coach_model;
    fillForm(form, rec);
    markDirty();
    describeModel();
    showToast("Valores recomendados aplicados ao formulário. Revise e salve.");
  });
  const restore = panel.querySelector("#ai-previous");
  restore.addEventListener("click", action(restore, async () => {
    const lines = diff.map((k) => `• ${LABELS[k]}: ${showValue(saved[k])} → ${showValue(prev[k])}`).join("\n");
    if (!window.confirm(`Restaurar a configuração anterior?\n\n${lines}`)) return;
    await send("/api/system/coach/restore", {});
    showToast("Configuração anterior restaurada.");
    if (alive()) await configTab(panel, alive);
  }));
}

// ----------------------------------------------------------------------------------------------- briefing
async function briefingTab(panel, alive) {
  const [settings, history] = await Promise.all([apiRequest("/api/briefing/settings"), apiRequest("/api/briefing/history?limit=60")]);
  if (!alive()) return;
  const DETAIL = { curto: "Curto (até 120 palavras)", padrao: "Padrão (até 220 palavras)", detalhado: "Detalhado (até 380 palavras)" };
  const STATE = { ok: "gerado", conservador: "versão conservadora", erro: "falhou" };
  panel.innerHTML = `<div class="module-grid"><div class="module-stack">
    ${card("Morning Briefing", `<form id="bf-settings" class="module-stack">
      ${toggle("enabled", "Ativar orientações por IA no briefing", settings.enabled, "Desligado, a tela inicial mostra só o painel com seus registros.")}
      ${toggle("auto", "Gerar automaticamente na primeira abertura do dia", settings.auto, "Uma vez por dia; abrir de novo não repete a análise.")}
      ${field("Nível de detalhe", `<select name="detail">${Object.entries(DETAIL).map(([k, v]) => opt(k, v, k === settings.detail)).join("")}</select>`)}
      <p class="ai-note">Usa o modelo, as memórias, a biblioteca científica e o validador do Coach. Sem notificações externas e sem serviço em segundo plano.</p>
      <div class="module-actions"><button class="btn btn-primary">Salvar</button>
        <button type="button" class="btn btn-secondary" id="bf-generate">Gerar briefing de hoje agora</button></div></form>`)}
    </div><div class="module-stack">
    ${card(`Histórico (${history.items.length})`, history.items.length ? `<ul class="bf-history">${history.items.map((i) => `<li><span><b>${esc(i.day.split("-").reverse().join("/"))}</b>
      <small class="ai-note"> ${esc(STATE[i.status] || i.status)} às ${esc((i.generated_at || "").slice(11, 16))} · ${esc(i.model || "")} · ${esc(i.detail)}</small></span>
      <button type="button" class="btn-link bf-danger" data-del="${esc(i.day)}">Excluir</button></li>`).join("")}</ul>
      <div class="module-actions"><button type="button" class="btn btn-secondary" id="bf-clear">Excluir todo o histórico</button></div>`
      : empty("Nenhum briefing guardado."))}
    </div></div>`;
  const form = panel.querySelector("#bf-settings");
  form.addEventListener("submit", action(form.querySelector(".btn-primary"), async () => {
    await send("/api/briefing/settings", { enabled: form.elements.enabled.checked, auto: form.elements.auto.checked,
      detail: form.elements.detail.value }, "PUT");
    showToast("Configuração do briefing salva.");
  }));
  const gen = panel.querySelector("#bf-generate");
  gen.addEventListener("click", action(gen, async () => {
    gen.textContent = "Gerando…";
    try {
      const data = await apiRequest("/api/briefing/generate", { method: "POST", body: { mode: "manual" }, timeoutMs: 300_000 });
      const b = data.briefing;
      showToast(b?.status === "erro" ? "Não foi possível gerar (modelo local indisponível)." : "Briefing de hoje gerado.", b?.status === "erro" ? "error" : "success");
    } finally {
      if (alive()) await briefingTab(panel, alive);
    }
  }));
  panel.querySelectorAll("[data-del]").forEach((button) => button.addEventListener("click", action(button, async () => {
    if (!window.confirm("Excluir este briefing? Os registros do dia não são afetados.")) return;
    await send(`/api/briefing/history/${button.dataset.del}`, null, "DELETE");
    if (alive()) await briefingTab(panel, alive);
  })));
  const clear = panel.querySelector("#bf-clear");
  if (clear) clear.addEventListener("click", action(clear, async () => {
    if (!window.confirm(`Excluir os ${history.items.length} briefings guardados? Os registros não são afetados.`)) return;
    await send("/api/briefing/history", null, "DELETE");
    showToast("Histórico de briefings excluído.");
    if (alive()) await briefingTab(panel, alive);
  }));
}

// ----------------------------------------------------------------------------------------------- memórias
async function memoriesTab(panel, alive) {
  const [list, analysis] = await Promise.all([
    apiRequest("/api/coach/memories?include_inactive=true"), apiRequest("/api/ai/memories/analysis"),
  ]);
  if (!alive()) return;
  const categories = list.categories;
  const flags = new Map();
  const flag = (pairs, label, tone) => {
    for (const [a, b] of pairs) {
      flags.set(a, [...(flags.get(a) || []), [label, tone, b]]);
      flags.set(b, [...(flags.get(b) || []), [label, tone, a]]);
    }
  };
  flag(analysis.duplicates, "Duplicada", "amber");
  flag(analysis.contradictions, "Contraditória", "rose");
  const catOptions = (selected) => Object.entries(categories).map(([key, label]) => opt(key, label, key === selected)).join("");
  const issues = analysis.duplicates.length + analysis.contradictions.length;

  panel.innerHTML = `<div class="module-grid"><div class="module-stack">
    ${card("Memórias pessoais", `
      ${issues ? `<div class="alert-box warning" role="status">${analysis.duplicates.length} par(es) duplicado(s) e ${analysis.contradictions.length} contraditório(s) entre as memórias ativas. Revise as marcadas abaixo.</div>` : ""}
      <div class="ai-toolbar">
        ${field("Buscar", '<input type="search" id="mem-search" placeholder="Texto da memória">')}
        ${field("Categoria", `<select id="mem-cat"><option value="">Todas</option>${catOptions("")}</select>`)}
        <label class="module-check"><input type="checkbox" id="mem-inactive" checked> Mostrar desativadas</label>
      </div>
      <div id="mem-list" aria-live="polite"></div>`, `${list.items.filter((m) => m.active).length} ativa(s) · ${list.items.filter((m) => !m.active).length} desativada(s)`)}
  </div><div class="module-stack">
    ${card("Nova memória", `<form id="mem-new" class="module-stack">
      ${field("Categoria", `<select name="category">${catOptions("preferences")}</select>`)}
      ${field("Conteúdo", '<textarea name="content" rows="3" minlength="3" maxlength="300" required placeholder="Ex.: Prefiro treinos de até 45 minutos"></textarea>')}
      <div id="mem-new-status" role="status"></div>
      <div class="module-actions"><button class="btn btn-primary" id="mem-new-save">Salvar memória</button></div></form>
      <p class="ai-note">Dados sensíveis (senhas, documentos, diagnósticos) e números que pertencem aos registros do app são recusados.</p>`)}
    ${card("Confirmação pelo chat", `<p>No chat, frases como «lembre que prefiro treinos curtos» geram um card de confirmação. A memória só é gravada quando você confirma.</p>
      <div class="module-actions"><a class="btn btn-secondary" href="#chat">Abrir o chat</a></div>`)}
  </div></div>`;

  const box = panel.querySelector("#mem-list");
  const search = panel.querySelector("#mem-search");
  const catFilter = panel.querySelector("#mem-cat");
  const showInactive = panel.querySelector("#mem-inactive");
  const reload = () => (alive() ? memoriesTab(panel, alive) : null);

  const ACTIONS = {
    async toggle(memory) {
      const result = await sendRaw(`/api/coach/memories/${memory.id}`, { active: !memory.active }, "PUT");
      if (!result.ok) throw new Error(result.data.message_pt || "Não foi possível alterar a memória.");
      showToast(memory.active ? "Memória desativada: o Coach deixa de usá-la." : "Memória reativada.");
      await reload();
    },
    async delete(memory) {
      if (!window.confirm(`Excluir esta memória definitivamente?\n\n«${memory.content}»\n\nO histórico do chat e os backups não são alterados.`)) return;
      await apiRequest(`/api/coach/memories/${memory.id}`, { method: "DELETE" });
      showToast("Memória excluída.");
      await reload();
    },
    async edit(memory) {
      const body = openSheet("Editar memória", `<form id="mem-edit" class="module-stack">
        ${field("Categoria", `<select name="category">${catOptions(memory.category)}</select>`)}
        ${field("Conteúdo", `<textarea name="content" rows="3" minlength="3" maxlength="300" required>${esc(memory.content)}</textarea>`)}
        <div id="mem-edit-status" role="status"></div>
        <div class="module-actions"><button class="btn btn-primary" id="mem-edit-save">Salvar</button><button type="button" class="btn btn-secondary" id="mem-edit-cancel">Cancelar</button></div></form>`);
      body.querySelector("#mem-edit-cancel").addEventListener("click", closeSheet);
      const editForm = body.querySelector("#mem-edit");
      editForm.addEventListener("submit", action(body.querySelector("#mem-edit-save"), async () => {
        if (!editForm.reportValidity()) return;
        const result = await sendRaw(`/api/coach/memories/${memory.id}`, Object.fromEntries(new FormData(editForm)), "PUT");
        if (!result.ok) {
          body.querySelector("#mem-edit-status").innerHTML = `<div class="alert-box warning">${esc(result.data.message_pt || "Não foi possível salvar.")}</div>`;
          return;
        }
        closeSheet();
        showToast("Memória atualizada.");
        await reload();
      }));
    },
  };

  function draw() {
    const term = search.value.trim().toLocaleLowerCase("pt-BR");
    const items = list.items.filter((m) => (!catFilter.value || m.category === catFilter.value)
      && (showInactive.checked || m.active) && (!term || m.content.toLocaleLowerCase("pt-BR").includes(term)));
    box.innerHTML = items.map((m) => `<div class="ai-item ${m.active ? "" : "inactive"}" data-id="${m.id}">
      <div class="ai-item-head"><p>${esc(m.content)}</p><div class="ai-badges">${badge(m.category_label, "blue")}
        ${m.active ? "" : badge("Desativada", "muted")}${(flags.get(m.id) || []).map(([label, tone, other]) => badge(`${label} · #${other}`, tone)).join("")}</div></div>
      <div class="ai-item-meta">#${m.id} · origem: ${m.source === "chat" ? "chat (confirmada)" : "manual"} · criada ${fmtDate(m.created_at)} · atualizada ${fmtDate(m.updated_at)} · último uso: ${fmtDate(m.last_used_at)}</div>
      <div class="module-actions"><button type="button" class="btn btn-secondary" data-act="edit">Editar</button>
        <button type="button" class="btn btn-secondary" data-act="toggle">${m.active ? "Desativar" : "Reativar"}</button>
        <button type="button" class="btn btn-secondary" data-act="delete">Excluir</button></div></div>`).join("")
      || empty(list.items.length ? "Nenhuma memória com esses filtros." : "Nenhuma memória registrada ainda.");
    box.querySelectorAll("[data-act]").forEach((button) => {
      const memory = list.items.find((m) => m.id === Number(button.closest("[data-id]").dataset.id));
      button.addEventListener("click", action(button, () => ACTIONS[button.dataset.act](memory)));
    });
  }
  [search, catFilter, showInactive].forEach((el) => el.addEventListener("input", draw));
  draw();

  const newForm = panel.querySelector("#mem-new");
  const status = panel.querySelector("#mem-new-status");
  async function create(values, replaceId) {
    const result = await sendRaw("/api/coach/memories", replaceId ? { ...values, replace_id: replaceId } : values);
    if (result.ok) {
      showToast("Memória salva.");
      await reload();
      return;
    }
    const existing = result.data.existing;
    status.innerHTML = `<div class="alert-box warning">${esc(result.data.message_pt || "Não foi possível salvar.")}
      ${existing && result.status === 409 && !replaceId ? `<p>Existente: «${esc(existing.content)}»</p>
        <div class="module-actions"><button type="button" class="btn btn-secondary" id="mem-replace">Substituir a existente</button></div>` : ""}</div>`;
    const replace = status.querySelector("#mem-replace");
    if (replace) replace.addEventListener("click", action(replace, () => create(values, existing.id)));
  }
  newForm.addEventListener("submit", action(panel.querySelector("#mem-new-save"), async () => {
    if (!newForm.reportValidity()) return;
    status.innerHTML = "";
    await create(Object.fromEntries(new FormData(newForm)));
  }));
}

// ----------------------------------------------------------------------------------------------- ciência
const SCI = "/api/ai/science";
const INDEX_STATE = {
  pendente: ["Não indexado", "muted"], na_fila: ["Na fila", "blue"], indexando: ["Indexando", "blue"],
  indexado: ["Indexado", "emerald"], erro: ["Erro na indexação", "rose"], sem_texto: ["Sem texto extraível", "amber"],
};
const REVIEW_TONE = { pendente: "amber", revisado: "emerald", rejeitado: "rose" };
const JOB_STATE = {
  na_fila: ["Na fila", "blue"], executando: ["Indexando", "blue"], cancelando: ["Cancelando", "amber"],
  concluido: ["Concluído", "emerald"], cancelado: ["Cancelado", "muted"], erro: ["Erro", "rose"],
};
const IMPORT_STATE = {
  importado: ["Importado", "emerald"], sem_texto: ["Sem texto extraível", "amber"], duplicado: ["Duplicado", "amber"],
  recusado: ["Recusado", "rose"],
};
const OPEN_JOBS = ["na_fila", "executando", "cancelando"];

/** Upload com progresso real de envio (fetch não informa progresso). */
function uploadWithProgress(path, formData, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", path);
    xhr.responseType = "json";
    xhr.timeout = 600_000;
    xhr.upload.addEventListener("progress", (event) => { if (event.lengthComputable) onProgress(event.loaded / event.total); });
    xhr.addEventListener("load", () => {
      const body = xhr.response || {};
      if (xhr.status >= 200 && xhr.status < 300) resolve(body);
      else reject(new Error(body.message_pt || (typeof body.detail === "string" ? body.detail : "") || "Não foi possível enviar os arquivos."));
    });
    xhr.addEventListener("error", () => reject(new Error("Sem conexão com o servidor do Forja.")));
    xhr.addEventListener("timeout", () => reject(new Error("O envio demorou demais.")));
    xhr.send(formData);
  });
}

const progress = (value, label) => `<div class="ai-meter-bar sci-progress" role="progressbar" aria-label="${esc(label)}"
  aria-valuenow="${Math.round(value)}" aria-valuemin="0" aria-valuemax="100"><span style="--value:${value}%"></span></div>`;
const docName = (d) => d.title || (d.source_format === "json_legado" ? `Resumo · ${d.authors || "sem autor"}${d.year ? ` (${d.year})` : ""}` : d.original_filename) || "Sem título";
const indexBadge = (status) => badge(...(INDEX_STATE[status] || [status, "muted"]));
const NOTICE_LABEL = { errata: "Errata", correcao: "Correção", expressao_preocupacao: "Expressão de preocupação", retratacao: "Retratado", comentario: "Comentário" };
const docBadges = (d, review) => `${d.notice_status ? badge(NOTICE_LABEL[d.notice_status] || d.notice_status, d.notice_status === "retratacao" ? "rose" : "amber") : ""}
  ${d.text_scope === "resumo" ? badge("Só resumo", "muted") : ""}${d.version > 1 ? badge(`v${d.version}`, "muted") : ""}
  ${badge(review[d.review_status] || d.review_status, REVIEW_TONE[d.review_status])}
  ${indexBadge(d.index_status)}${d.in_rag ? badge("No RAG", "purple") : badge("Fora do RAG", "muted")}
  ${d.review_status === "revisado" && !d.active ? badge("Desativado", "muted") : ""}`;

async function scienceTab(panel, alive) {
  const st = await apiRequest(`${SCI}/status`);
  if (!alive()) return;
  const reload = () => (alive() ? scienceTab(panel, alive) : null);
  const sqlite = st.migration.source === "sqlite";
  const catOptions = (selected, blank) => `<option value="">${esc(blank)}</option>${
    [...new Set([...st.categories, ...(selected && !st.categories.includes(selected) ? [selected] : [])])]
      .map((c) => opt(c, c, c === selected)).join("")}`;
  const mapOptions = (map, selected, blank) => `${blank === undefined ? "" : `<option value="">${esc(blank)}</option>`}${
    Object.entries(map).map(([key, label]) => opt(key, label, key === selected)).join("")}`;

  panel.innerHTML = `<div id="sci-kpis" class="ai-kpis"></div>
  <div id="sci-source"></div>
  <div class="module-grid"><div class="module-stack">
    ${card("Biblioteca", `<div class="ai-toolbar sci-filters">
        ${field("Buscar", '<input type="search" id="sci-q" maxlength="200" placeholder="Título, autor, DOI, PMID, tag">')}
        ${field("Categoria", `<select id="sci-cat">${catOptions("", "Todas")}</select>`)}
        ${field("Revisão", `<select id="sci-review">${mapOptions(st.review, "", "Todas")}</select>`)}
        ${field("Indexação", `<select id="sci-index"><option value="">Todas</option>${Object.entries(INDEX_STATE).map(([k, [l]]) => opt(k, l)).join("")}</select>`)}
        ${field("RAG", `<select id="sci-rag">${opt("", "Todos")}${opt("1", "No RAG")}${opt("0", "Fora do RAG")}</select>`)}
      </div><div id="sci-docs" class="sci-docs" aria-live="polite"></div>
      <details class="sci-batch"><summary>Revisão em lote</summary><form id="sci-batch" class="module-stack">
        ${field("Ids dos documentos (separados por vírgula)", '<input name="ids" maxlength="600" required placeholder="S007, S008">')}
        <div class="module-fields">${field("Novo status", `<select name="status">${mapOptions(st.review, "revisado")}</select>`)}</div>
        <div class="module-actions"><button type="button" class="btn btn-secondary" id="sci-batch-fill">Usar os documentos filtrados</button>
          <button class="btn btn-primary" id="sci-batch-preview">Ver prévia</button></div>
        <div id="sci-batch-out" aria-live="polite"></div></form></details>`,
      "Só documentos revisados, ativos e indexados entram nas respostas do Coach.")}
  </div><div class="module-stack">
    ${card("Importar documentos", `<label class="sci-drop" id="sci-drop" tabindex="0">
        <input type="file" id="sci-files" multiple accept=".pdf,.txt,.md,.markdown,application/pdf,text/plain,text/markdown" hidden>
        <strong>Arraste PDFs, TXT ou Markdown aqui</strong>
        <span>ou toque para escolher · até ${st.limits.max_file_mb} MB e ${st.limits.max_pages} páginas por arquivo</span></label>
      <div id="sci-upload" aria-live="polite"></div>
      <p class="ai-note">O conteúdo é lido só como texto: nada é executado e nada é baixado da internet. PDFs digitalizados (imagem) não têm OCR.
        Documentos importados ficam fora do RAG até você revisar e aprovar.</p>`)}
    ${card("Fila de indexação", '<div id="sci-queue" aria-live="polite"></div>',
      "BGE-M3 local · um documento por vez · pausa enquanto o Coach responde")}
    ${card("Teste de busca semântica", `<form id="sci-search" class="module-stack">
        ${field("Pergunta", '<input name="query" minlength="3" maxlength="300" required placeholder="Ex.: quanta proteína por dia para hipertrofia?">')}
        <div class="module-fields">
          ${field("Resultados", `<select name="top_k">${[3, 5, 8, 10].map((n) => opt(n, n, n === 5)).join("")}</select>`)}
          ${field("Escopo", `<select name="scope">${opt("producao", "Somente o que o Coach usa", true)}${opt("todos_indexados", "Todos os indexados (inclui não revisados)")}</select>`)}
        </div>
        <div class="module-actions"><button class="btn btn-primary" id="sci-search-run">Buscar</button></div></form>
      <div id="sci-results" aria-live="polite"></div>`, `Limiar do Coach: ${format(st.rag_min_similarity, 2)} · nada é gravado.`)}
    ${card("Manutenção", `<div class="module-stack">
        <ul class="ai-list">
          <li><span>Modelo de embeddings</span>${badge(st.embedding_model, "muted")}</li>
          <li><span>Trechos<small>~${st.chunking.target_tokens} tokens (máx. ${st.chunking.max_tokens}), sobreposição ${st.chunking.overlap_tokens}</small></span>${badge("seções · parágrafos · páginas", "muted")}</li>
          <li><span>Arquivos originais guardados</span><strong>${st.stats.files} · ${num(st.stats.files_mb, 2, " MB")}</strong></li>
        </ul>
        <div class="module-actions">
          <a class="btn btn-secondary" href="${SCI}/export" download>Exportar biblioteca</a>
          <a class="btn btn-secondary" href="${SCI}/export?files=false" download>Exportar sem arquivos</a>
          <label class="btn btn-secondary sci-file-btn">Importar exportação<input type="file" id="sci-import" accept=".json,application/json" hidden></label>
        </div>
        <div id="sci-import-out" aria-live="polite"></div>
        <label class="module-check"><input type="checkbox" id="sci-force"> Forçar mesmo os já atualizados</label>
        <div class="module-actions"><button type="button" class="btn btn-secondary" id="sci-reindex-all">Reindexar tudo…</button></div>
        <p class="ai-note">A importação nunca sobrescreve: duplicatas são ignoradas e tudo entra aguardando revisão. Os backups do app já incluem a biblioteca e os originais.</p>
      </div>`)}
  </div></div>`;

  const $ = (sel) => panel.querySelector(sel);

  // ---- painel e origem da biblioteca
  function drawStats(s) {
    $("#sci-kpis").innerHTML = `
      ${kpi("Documentos", s.documents, `${s.in_rag} no RAG do Coach`, "purple")}
      ${kpi("Trechos indexados", s.chunks, `${s.chunks_in_rag} usados pelo Coach`, "blue")}
      ${kpi("Aguardando revisão", s.by_review.pendente || 0, `${s.by_review.rejeitado || 0} rejeitado(s)`, "amber")}
      ${kpi("Com problema", (s.by_index.erro || 0) + (s.by_index.sem_texto || 0), `${s.by_index.erro || 0} erro(s) · ${s.by_index.sem_texto || 0} sem texto`, "rose")}`;
  }
  drawStats(st.stats);
  const migration = st.migration;
  $("#sci-source").innerHTML = sqlite
    ? `<p class="ai-note sci-source">Fonte do Coach: <strong>biblioteca local (SQLite)</strong>${migration.migrated ? " · referências antigas migradas com os mesmos ids" : ""}.
        <button type="button" class="btn-link" id="sci-use-json">Voltar a usar o JSON antigo</button></p>`
    : `<div class="alert-box warning" role="status">O Coach ainda usa o arquivo JSON antigo (${esc(st.knowledge_base_path)}).
        ${migration.migrated ? "A biblioteca já foi migrada." : "A migração copia as referências com os mesmos ids e embeddings, faz backup e não altera o JSON."}
        <div class="module-actions"><button type="button" class="btn btn-primary" id="sci-migrate">${migration.migrated ? "Usar a biblioteca SQLite" : "Migrar para a biblioteca"}</button></div></div>`;
  const useJson = $("#sci-use-json");
  if (useJson) useJson.addEventListener("click", action(useJson, async () => {
    if (!window.confirm("Voltar a usar o arquivo JSON antigo? Os documentos importados ficam guardados, mas o Coach deixa de usá-los.")) return;
    await send(`${SCI}/source`, { source: "json" }, "PUT");
    showToast("O Coach voltou a usar o JSON antigo.");
    await reload();
  }));
  const migrate = $("#sci-migrate");
  if (migrate) migrate.addEventListener("click", action(migrate, async () => {
    if (migration.migrated) await send(`${SCI}/source`, { source: "sqlite" }, "PUT");
    else await send(`${SCI}/migrate`, {});
    showToast("O Coach passou a usar a biblioteca local.");
    await reload();
  }));

  // ---- documentos
  const docsBox = $("#sci-docs");
  const filters = ["#sci-q", "#sci-cat", "#sci-review", "#sci-index", "#sci-rag"].map((sel) => $(sel));
  async function loadDocs() {
    const [q, category, review, index, inRag] = filters.map((el) => el.value.trim());
    const params = new URLSearchParams({ q, category, review, index, in_rag: inRag });
    const out = await apiRequest(`${SCI}/documents?${params}`);
    if (!alive()) return;
    docsBox.innerHTML = out.documents.map((d) => `<button type="button" class="ai-item sci-doc ${d.review_status === "revisado" && !d.active ? "inactive" : ""}" data-id="${esc(d.id)}">
        <div class="ai-item-head"><p><strong>${esc(d.id)}</strong> · ${esc(docName(d))}</p>
          <div class="ai-badges">${docBadges(d, st.review)}</div></div>
        <div class="ai-item-meta">${esc(d.authors || "autor não informado")}${d.year ? ` (${esc(d.year)})` : ""} · ${esc(d.category || "sem categoria")}
          · ${esc(d.document_kind_label)}${d.study_type_label ? ` · ${esc(d.study_type_label)}` : ""} · ${d.chunks} trecho(s)
          ${d.index_error ? `<br><span class="sci-error">${esc(d.index_error)}</span>` : ""}</div></button>`).join("")
      || empty(out.documents.length || filters.some((el) => el.value) ? "Nenhum documento com esses filtros." : "A biblioteca está vazia. Importe PDFs, TXT ou Markdown ao lado.");
    docsBox.querySelectorAll("[data-id]").forEach((el) => el.addEventListener("click", () =>
      openDocument(el.dataset.id).catch((err) => showToast(err.message, "error"))));
  }
  let debounce;
  filters.forEach((el) => el.addEventListener("input", () => { clearTimeout(debounce); debounce = setTimeout(() => loadDocs().catch(() => {}), 250); }));
  await loadDocs();

  const batch = $("#sci-batch");
  $("#sci-batch-fill").addEventListener("click", () => {
    batch.ids.value = [...docsBox.querySelectorAll("[data-id]")].map((el) => el.dataset.id).slice(0, 50).join(", ");
  });
  batch.addEventListener("submit", action($("#sci-batch-preview"), async () => {
    const ids = batch.ids.value.split(",").map((x) => x.trim().toUpperCase()).filter(Boolean);
    const status = batch.status.value;
    const out = $("#sci-batch-out");
    let preview;
    try {
      preview = await send(`${SCI}/review/batch/preview`, { ids, status });
    } catch (err) {
      out.innerHTML = `<div class="alert-box warning">${esc(err.message)}</div>`;
      return;
    }
    out.innerHTML = `<p><strong>${preview.documents.length} documento(s) → ${esc(st.review[status])}</strong></p>
      <ul class="ai-list">${preview.documents.map((x) => `<li><span>${esc(x.id)} · ${esc(x.title || "sem título")}<small>${esc(x.authors || "")}${x.year ? ` (${x.year})` : ""} · ${x.text_scope === "resumo" ? "só resumo" : "texto completo"} · atual: ${esc(st.review[x.review_status] || x.review_status)}</small></span>
        ${x.warning ? badge(x.warning, x.blocked ? "rose" : "amber") : ""}</li>`).join("")}</ul>
      <p class="ai-note">${esc(preview.method_note)}</p>
      <div class="module-actions"><button type="button" class="btn btn-primary" id="sci-batch-apply">Confirmar para estes ${preview.documents.length}</button></div>`;
    const apply = out.querySelector("#sci-batch-apply");
    apply.addEventListener("click", action(apply, async () => {
      const res = await send(`${SCI}/review/batch/apply`, { ids, status, token: preview.token });
      const refused = res.results.filter((r) => r.status !== "ok");
      out.innerHTML = `<p class="ai-note">${res.results.length - refused.length} atualizado(s)${refused.length ? ` · recusados: ${refused.map((r) => `${esc(r.id)} (${esc(r.message)})`).join(", ")}` : ""}.</p>`;
      await refreshAll();
    }));
  }));

  async function refreshAll() {
    const fresh = await apiRequest(`${SCI}/status`);
    if (!alive()) return;
    drawStats(fresh.stats);
    await loadDocs();
  }

  // ---- detalhe do documento
  async function openDocument(id) {
    const d = await apiRequest(`${SCI}/documents/${encodeURIComponent(id)}`);
    const reviewed = d.review_status === "revisado";
    const path = `${SCI}/documents/${encodeURIComponent(d.id)}`;
    const body = openSheet(`${d.id} · ${docName(d)}`, `<div class="module-stack sci-sheet">
      <div class="ai-badges">${docBadges(d, st.review)}</div>
      <p class="ai-note">Origem: ${esc(d.source_format === "json_legado" ? "biblioteca JSON antiga" : d.original_filename || d.source_format)}${d.pages ? ` · ${d.pages} página(s)` : ""}
        · ${num(d.text_chars, 0)} caracteres · importado ${fmtDate(d.imported_at)} · atualizado ${fmtDate(d.updated_at)}${d.indexed_at ? ` · indexado ${fmtDate(d.indexed_at)}` : ""}</p>
      ${d.index_error ? `<div class="alert-box warning">${esc(d.index_error)}</div>` : ""}
      <div id="sci-review-box" aria-live="polite"><p class="ai-running"><span class="ai-spinner"></span>Carregando revisão…</p></div>
      <div class="module-actions">
        ${reviewed ? "" : '<button type="button" class="btn btn-primary" data-review="revisado">Aprovar</button>'}
        ${d.review_status === "pendente" ? "" : '<button type="button" class="btn btn-secondary" data-review="pendente">Voltar para revisão</button>'}
        ${d.review_status === "rejeitado" ? "" : '<button type="button" class="btn btn-secondary" data-review="rejeitado">Rejeitar</button>'}
        ${reviewed ? `<button type="button" class="btn btn-secondary" id="sci-active">${d.active ? "Desativar no RAG" : "Ativar no RAG"}</button>` : ""}
        ${d.text_chars ? '<button type="button" class="btn btn-secondary" id="sci-reindex">Reindexar</button>' : ""}
        ${d.file ? `<a class="btn btn-secondary" href="${path}/file" target="_blank" rel="noopener">Abrir original</a>` : ""}
        <button type="button" class="btn btn-secondary sci-danger" id="sci-delete">Excluir</button>
      </div>
      <form id="sci-meta" class="module-stack">
        ${field("Título", `<input name="title" maxlength="300" value="${esc(d.title)}">`)}
        <div class="module-fields">
          ${field("Autores", `<input name="authors" maxlength="300" value="${esc(d.authors)}">`)}
          ${field("Ano", `<input name="year" type="number" min="1800" max="2100" value="${esc(d.year ?? "")}">`)}
          ${field("DOI", `<input name="doi" maxlength="300" value="${esc(d.doi)}" placeholder="10.xxxx/...">`)}
          ${field("PMID", `<input name="pmid" maxlength="20" inputmode="numeric" value="${esc(d.pmid)}">`)}
          ${field("URL", `<input name="url" type="url" maxlength="300" value="${esc(d.url)}" placeholder="https://">`)}
          ${field("Categoria", `<select name="category">${catOptions(d.category, "Sem categoria")}</select>`)}
          ${field("Tipo de evidência", `<select name="study_type">${mapOptions(st.study_types, d.study_type, "Não informado")}</select>`)}
          ${field("Documento", `<select name="document_kind">${mapOptions(st.kinds, d.document_kind)}</select>`)}
        </div>
        ${field("Tags (separadas por vírgula)", `<input name="tags" maxlength="600" value="${esc(d.tags.join(", "))}">`)}
        ${field("População", `<textarea name="population" rows="2" maxlength="4000">${esc(d.population)}</textarea>`)}
        ${field("Metodologia", `<textarea name="methodology" rows="2" maxlength="4000">${esc(d.methodology)}</textarea>`)}
        ${field("Conclusões", `<textarea name="conclusions" rows="2" maxlength="4000">${esc(d.conclusions)}</textarea>`)}
        ${field("Limitações", `<textarea name="limitations" rows="2" maxlength="4000">${esc(d.limitations)}</textarea>`)}
        ${field("Notas de qualidade (sua avaliação)", `<textarea name="quality_notes" rows="2" maxlength="4000">${esc(d.quality_notes)}</textarea>`)}
        <div class="module-fields">
          ${field("Conflitos de interesse", `<textarea name="coi" rows="2" maxlength="4000">${esc(d.coi)}</textarea>`)}
          ${field("Licença", `<input name="license" maxlength="300" value="${esc(d.license)}" placeholder="CC BY 4.0">`)}
        </div>
        ${field("Problemas de extração (anotação sua)", `<textarea name="extraction_issues" rows="2" maxlength="4000" placeholder="Ex.: tabela 2 ilegível">${esc(d.extraction_issues)}</textarea>`)}
        <fieldset class="sci-notices"><legend>Errata, correções e retratações</legend>
          <div id="sci-notice-list"></div>
          <div class="module-fields">
            ${field("Tipo", `<select id="sci-notice-type">${Object.entries(NOTICE_LABEL).map(([k, l]) => opt(k, l)).join("")}</select>`)}
            ${field("Referência (PMID/DOI)", '<input id="sci-notice-ref" maxlength="200">')}
            ${field("Nota", '<input id="sci-notice-note" maxlength="500">')}
          </div>
          <div class="module-actions"><button type="button" class="btn btn-secondary" id="sci-notice-add">Adicionar aviso</button></div>
          <p class="ai-note">Retratado sai do RAG e não pode ser aprovado. Os avisos são salvos com os metadados.</p></fieldset>
        <p class="ai-note">A qualidade nunca é atribuída automaticamente pelo tipo de estudo. Campos vazios ficam vazios: nada é inventado.</p>
        <div id="sci-meta-status" role="status"></div>
        <div class="module-actions"><button class="btn btn-primary" id="sci-meta-save">Salvar metadados</button></div>
      </form>
      <details class="sci-version"><summary>Nova versão (ex.: resumo → artigo completo)</summary><div class="module-stack">
        <input type="file" id="sci-version-file" accept=".pdf,.txt,.md,.markdown,application/pdf,text/plain,text/markdown">
        ${field("Motivo", '<input id="sci-version-reason" maxlength="500" placeholder="Texto completo de acesso aberto">')}
        <p class="ai-note">Mantém o id ${esc(d.id)}. A versão atual (texto e trechos citáveis) vai para o histórico; o documento sai do RAG até nova revisão e é reindexado.</p>
        <div class="module-actions"><button type="button" class="btn btn-secondary" id="sci-version-send">Enviar nova versão…</button></div>
        <div id="sci-version-out" aria-live="polite"></div></div></details>
      <h3 class="sci-subtitle">Trechos indexados (${d.chunk_list.length})</h3>
      <div class="sci-chunks">${d.chunk_list.map((c) => `<details class="sci-chunk"><summary><strong>[${esc(c.cite_id)}]</strong>
          <span>${esc(c.location || "sem seção")}</span><small>~${c.tokens} tokens · ${c.dimensions} dim.</small></summary>
          <p class="ai-doc-text">${esc(c.text)}</p></details>`).join("") || empty(d.index_status === "sem_texto"
        ? "Sem texto extraível (PDF digitalizado?). Não há OCR nesta versão." : "Ainda não indexado.")}</div></div>`);

    const after = async (message) => {
      showToast(message);
      closeSheet();
      await refreshAll();
      await refreshQueue();
    };
    body.querySelectorAll("[data-review]").forEach((button) => button.addEventListener("click", action(button, async () => {
      const status = button.dataset.review;
      if (status === "revisado" && !window.confirm(`Aprovar ${d.id} para o RAG do Coach?\n\n«${docName(d)}»\n${d.text_scope === "resumo" ? "Atenção: só o resumo.\n" : ""}${d.notice_status ? `Aviso publicado: ${NOTICE_LABEL[d.notice_status]}.\n` : ""}\nVerificação bibliográfica não é revisão metodológica: confira população, desenho, resultados e limitações.`)) return;
      await send(`${path}/review`, { status });
      await after(status === "revisado" ? (d.index_status === "indexado" ? "Aprovado: o Coach já pode usar este documento." : "Aprovado: entra no RAG quando a indexação terminar.")
        : status === "rejeitado" ? "Documento rejeitado e retirado do RAG." : "Documento voltou para revisão (fora do RAG).");
    })));
    const activeBtn = body.querySelector("#sci-active");
    if (activeBtn) activeBtn.addEventListener("click", action(activeBtn, async () => {
      await send(`${path}/active`, { active: !d.active });
      await after(d.active ? "Documento desativado: o Coach deixa de usá-lo." : "Documento ativado no RAG.");
    }));
    const reindexBtn = body.querySelector("#sci-reindex");
    if (reindexBtn) reindexBtn.addEventListener("click", action(reindexBtn, async () => {
      const out = await send(`${path}/reindex`, { force: true });
      await after(out.duplicate ? "Este documento já está na fila." : "Documento enviado para a fila de indexação.");
    }));
    const delBtn = body.querySelector("#sci-delete");
    delBtn.addEventListener("click", action(delBtn, async () => {
      if (!window.confirm(`Excluir ${d.id} da biblioteca?\n\n«${docName(d)}»\n\nApaga metadados, trechos e o arquivo original guardado. Os backups anteriores continuam com ele.`)) return;
      await apiRequest(path, { method: "DELETE" });
      await after("Documento excluído.");
    }));
    apiRequest(`${path}/review`).then((r) => {
      const box = body.querySelector("#sci-review-box");
      if (!box) return;
      const checks = r.metadata_checks.map((c) => badge(`${c.ok ? "✓" : "✗"} ${c.label}`, c.ok ? "green" : "amber")).join("");
      const item = (label, value) => `<div class="sci-rv"><strong>${esc(label)}</strong><p>${esc(value || "não informado")}</p></div>`;
      box.innerHTML = `<details class="sci-review" open><summary><strong>Revisão científica</strong> · ${r.text_scope === "resumo" ? "só o resumo" : r.text_scope === "completo" ? "texto completo" : "outro"}</summary>
        <div class="ai-badges">${checks}</div>
        <div class="sci-rv-grid">${item("População", r.content.population)}${item("Metodologia", r.content.methodology)}
          ${item("Resultados / conclusões", r.content.conclusions)}${item("Limitações", r.content.limitations)}
          ${item("Conflitos de interesse", r.coi)}${item("Licença", r.license)}</div>
        ${r.extraction_problems.length ? `<div class="alert-box warning"><strong>Problemas de extração</strong><ul>${r.extraction_problems.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : '<p class="ai-note">Nenhum problema de extração detectado automaticamente.</p>'}
        ${r.notices.length ? `<div class="alert-box ${r.notice_status === "retratacao" ? "error" : "warning"}"><strong>Avisos publicados</strong><ul>${r.notices.map((n) => `<li>${esc(NOTICE_LABEL[n.type] || n.type)} ${esc(n.reference)} ${esc(n.note)}</li>`).join("")}</ul></div>` : ""}
        ${r.versions.length ? `<p class="ai-note">Versões anteriores: ${r.versions.map((v) => `v${v.version} (${esc(v.text_scope || v.document_kind)}, ${v.chunks} trecho(s), ${fmtDate(v.archived_at)})`).join(" · ")}. Citações antigas continuam consultáveis.</p>` : ""}
        <p class="ai-note">${esc(r.method_note)}</p></details>`;
    }).catch(() => { const box = body.querySelector("#sci-review-box"); if (box) box.innerHTML = ""; });

    const notices = [...(d.notices || [])];
    const drawNotices = () => {
      body.querySelector("#sci-notice-list").innerHTML = notices.map((n, i) => `<p class="sci-notice">${badge(NOTICE_LABEL[n.type] || n.type, n.type === "retratacao" ? "rose" : "amber")}
        ${esc(n.reference)} ${esc(n.note)} <button type="button" class="btn-link" data-notice="${i}">remover</button></p>`).join("") || '<p class="ai-note">Nenhum aviso registrado.</p>';
      body.querySelectorAll("[data-notice]").forEach((b) => b.addEventListener("click", () => { notices.splice(Number(b.dataset.notice), 1); drawNotices(); }));
    };
    drawNotices();
    body.querySelector("#sci-notice-add").addEventListener("click", () => {
      const ref = body.querySelector("#sci-notice-ref");
      const note = body.querySelector("#sci-notice-note");
      notices.push({ type: body.querySelector("#sci-notice-type").value, reference: ref.value.trim(), note: note.value.trim() });
      ref.value = ""; note.value = "";
      drawNotices();
    });

    const versionBtn = body.querySelector("#sci-version-send");
    versionBtn.addEventListener("click", action(versionBtn, async () => {
      const file = body.querySelector("#sci-version-file").files[0];
      const out = body.querySelector("#sci-version-out");
      if (!file) { out.innerHTML = '<div class="alert-box warning">Escolha o arquivo da nova versão.</div>'; return; }
      if (!window.confirm(`Criar a versão ${d.version + 1} de ${d.id} com «${file.name}»?\n\nA versão atual vai para o histórico, o documento sai do RAG até você aprovar de novo e será reindexado.`)) return;
      const formData = new FormData();
      formData.append("file", file, file.name);
      formData.append("confirm", "true");
      formData.append("reason", body.querySelector("#sci-version-reason").value.trim());
      try {
        const res = await uploadWithProgress(`${path}/version`, formData, () => {});
        await after(`Versão ${res.version} criada: ${d.id} voltou para revisão e está na fila de indexação.`);
      } catch (err) {
        out.innerHTML = `<div class="alert-box warning">${esc(err.message)}</div>`;
      }
    }));

    const form = body.querySelector("#sci-meta");
    form.addEventListener("submit", action(body.querySelector("#sci-meta-save"), async () => {
      if (!form.reportValidity()) return;
      const values = Object.fromEntries(new FormData(form));
      values.notices = notices;
      values.year = values.year === "" ? null : Number(values.year);
      values.tags = values.tags.split(",").map((t) => t.trim()).filter(Boolean);
      const status = body.querySelector("#sci-meta-status");
      try {
        await send(path, values, "PUT");
      } catch (err) {
        status.innerHTML = `<div class="alert-box warning">${esc(err.message)}</div>`;
        return;
      }
      status.innerHTML = '<p class="ai-note">Metadados salvos.</p>';
      showToast("Metadados salvos.");
      await refreshAll();
    }));
  }

  // ---- importação de arquivos
  const drop = $("#sci-drop");
  const picker = $("#sci-files");
  const uploadBox = $("#sci-upload");
  async function upload(files) {
    const list = [...files];
    if (!list.length) return;
    if (list.length > 20) {
      uploadBox.innerHTML = '<div class="alert-box warning">Envie no máximo 20 arquivos por vez.</div>';
      return;
    }
    const formData = new FormData();
    list.forEach((file) => formData.append("files", file, file.name));
    const total = list.reduce((sum, f) => sum + f.size, 0);
    uploadBox.innerHTML = `<p class="ai-running"><span class="ai-spinner"></span><span id="sci-up-label">Enviando ${list.length} arquivo(s) · ${num(total / 1048576, 1, " MB")}</span></p>${progress(0, "Envio")}`;
    const bar = uploadBox.querySelector(".sci-progress");
    try {
      const out = await uploadWithProgress(`${SCI}/upload`, formData, (ratio) => {
        bar.querySelector("span").style.setProperty("--value", `${ratio * 100}%`);
        bar.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
        if (ratio >= 1) uploadBox.querySelector("#sci-up-label").textContent = "Extraindo texto e verificando duplicatas…";
      });
      if (!alive()) return;
      uploadBox.innerHTML = `<div class="sci-import-results">${out.results.map((r) => `<div class="ai-item">
          <div class="ai-item-head"><p>${esc(r.filename)}${r.id ? ` → <strong>${esc(r.id)}</strong>` : ""}</p>
            <div class="ai-badges">${badge(...(IMPORT_STATE[r.status] || [r.status, "muted"]))}${r.job ? badge("Na fila de indexação", "blue") : ""}</div></div>
          ${r.message ? `<p class="ai-note">${esc(r.message)}</p>` : ""}
          ${r.id ? `<div class="ai-item-meta">${r.pages ? `${r.pages} página(s) · ` : ""}${num(r.chars, 0)} caracteres extraídos · ${r.suggested && Object.keys(r.suggested).length
            ? `encontrado no arquivo: ${Object.entries(r.suggested).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join(" · ")}` : "nenhum metadado encontrado no arquivo"}</div>` : ""}
          ${(r.warnings || []).map((w) => `<p class="ai-note warn">${esc(w)}</p>`).join("")}
          ${r.preview ? `<details class="sci-chunk"><summary>Prévia do texto extraído</summary><p class="ai-doc-text">${esc(r.preview)}</p></details>` : ""}
          ${r.id || r.existing ? `<div class="module-actions"><button type="button" class="btn btn-secondary" data-open="${esc(r.id || r.existing)}">${r.id ? "Revisar metadados" : `Ver ${esc(r.existing)}`}</button></div>` : ""}
        </div>`).join("")}</div>`;
      uploadBox.querySelectorAll("[data-open]").forEach((b) => b.addEventListener("click", () => openDocument(b.dataset.open).catch((err) => showToast(err.message, "error"))));
      const imported = out.results.filter((r) => r.id).length;
      showToast(imported ? `${imported} documento(s) importado(s); revise antes de usar no Coach.` : "Nenhum documento novo importado.", imported ? "success" : "warning");
      await refreshAll();
      await refreshQueue();
    } catch (err) {
      uploadBox.innerHTML = `<div class="alert-box warning" role="alert">${esc(err.message)}</div>`;
    } finally {
      picker.value = "";
    }
  }
  picker.addEventListener("change", () => upload(picker.files));
  drop.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); picker.click(); } });
  ["dragenter", "dragover"].forEach((type) => drop.addEventListener(type, (event) => { event.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((type) => drop.addEventListener(type, () => drop.classList.remove("over")));
  drop.addEventListener("drop", (event) => { event.preventDefault(); upload(event.dataTransfer.files); });

  // ---- fila de indexação
  const queueBox = $("#sci-queue");
  let hadActive = false;
  async function refreshQueue() {
    const q = await apiRequest(`${SCI}/queue`);
    if (!alive()) return;
    const active = q.jobs.filter((j) => OPEN_JOBS.includes(j.status));
    const recent = q.jobs.filter((j) => !OPEN_JOBS.includes(j.status)).slice(0, 6);
    const row = (j) => {
      const open = OPEN_JOBS.includes(j.status);
      const value = j.total ? pct(j.done, j.total) : 0;
      return `<div class="ai-item sci-job"><div class="ai-item-head"><p><strong>${esc(j.document_id)}</strong> · ${esc(j.title || j.original_filename || "")}</p>
        <div class="ai-badges">${badge(...(JOB_STATE[j.status] || [j.status, "muted"]))}</div></div>
        ${open ? `${progress(value, `Indexação de ${j.document_id}`)}
          <div class="ai-item-meta">${j.total ? `${j.done} de ${j.total} trecho(s) · ${format(value, 0)}%` : "aguardando"}${j.attempts > 1 ? ` · tentativa ${j.attempts}` : ""}</div>
          ${j.status === "cancelando" ? "" : `<div class="module-actions"><button type="button" class="btn btn-secondary" data-cancel="${j.id}">Cancelar</button></div>`}`
        : `<div class="ai-item-meta">${j.total ? `${j.done}/${j.total} trechos · ` : ""}${fmtDate(j.finished_at || j.created_at)}${j.error ? ` · <span class="sci-error">${esc(j.error)}</span>` : ""}</div>`}</div>`;
    };
    queueBox.innerHTML = `${active.length ? active.map(row).join("") : empty("Nenhuma indexação em andamento.")}
      ${recent.length ? `<details class="sci-chunk"><summary>Últimas tarefas (${recent.length})</summary>${recent.map(row).join("")}</details>` : ""}`;
    queueBox.querySelectorAll("[data-cancel]").forEach((b) => b.addEventListener("click", action(b, async () => {
      await send(`${SCI}/queue/${b.dataset.cancel}/cancel`, {});
      showToast("Cancelamento pedido: os trechos anteriores são mantidos.");
      await refreshQueue();
    })));
    if (hadActive && !active.length) await refreshAll();
    hadActive = active.length > 0;
  }
  await refreshQueue();
  let tick = 0;
  live(alive, async () => { tick += 1; if (hadActive || tick % 8 === 0) await refreshQueue(); }, 1500);

  // ---- busca semântica
  const searchForm = $("#sci-search");
  const results = $("#sci-results");
  searchForm.addEventListener("submit", action($("#sci-search-run"), async () => {
    if (!searchForm.reportValidity()) return;
    const values = Object.fromEntries(new FormData(searchForm));
    results.innerHTML = '<p class="ai-running"><span class="ai-spinner"></span>Gerando embedding da pergunta…</p>';
    const started = performance.now();
    try {
      const out = await send(`${SCI}/search`, { query: values.query, top_k: Number(values.top_k), scope: values.scope });
      results.innerHTML = `<p class="ai-note">Limiar: ${format(out.min_similarity, 2)} · ${num((performance.now() - started) / 1000, 2, " s")}</p>
        ${bars(out.results.map((r) => [r.cite_id, format(r.similarity, 3), r.passes && r.in_rag ? "var(--accent-green)" : "var(--text-muted)"]))}
        <div class="sci-results">${out.results.map((r) => `<div class="ai-item"><div class="ai-item-head"><p><strong>[${esc(r.cite_id)}]</strong> · ${esc(r.title || r.authors)}</p>
          <div class="ai-badges">${r.passes ? badge("Acima do limiar", "emerald") : badge("Abaixo do limiar", "muted")}${r.in_rag ? "" : badge("Fora do RAG", "amber")}</div></div>
          <div class="ai-item-meta">${esc(r.authors || "")}${r.year ? ` (${esc(r.year)})` : ""} · ${esc(r.category || "sem categoria")}${r.location ? ` · ${esc(r.location)}` : ""}</div>
          <p class="ai-doc-text">${esc(r.text)}</p></div>`).join("") || empty("Nenhum trecho encontrado.")}</div>`;
    } catch (err) {
      results.innerHTML = `<div class="alert-box warning" role="alert">${esc(err.message)}</div>`;
    }
  }));

  // ---- exportação portátil e reindexação completa
  const importInput = $("#sci-import");
  importInput.addEventListener("change", async () => {
    const file = importInput.files[0];
    if (!file) return;
    const out = $("#sci-import-out");
    out.innerHTML = '<p class="ai-running"><span class="ai-spinner"></span>Importando…</p>';
    const formData = new FormData();
    formData.append("file", file, file.name);
    try {
      const report = await uploadWithProgress(`${SCI}/import`, formData, () => {});
      const count = (status) => report.results.filter((r) => r.status === status).length;
      out.innerHTML = `<p class="ai-note">${report.imported} importado(s) como pendentes · ${count("duplicado")} duplicado(s) ignorado(s) · ${count("recusado")} recusado(s).</p>
        ${report.results.filter((r) => r.status !== "importado" || r.id !== r.original_id).map((r) => `<p class="ai-note warn">${esc(r.id || "?")}: ${esc(r.message)}</p>`).join("")}`;
      await refreshAll();
    } catch (err) {
      out.innerHTML = `<div class="alert-box warning" role="alert">${esc(err.message)}</div>`;
    } finally {
      importInput.value = "";
    }
  });
  const reindexAll = $("#sci-reindex-all");
  reindexAll.addEventListener("click", action(reindexAll, async () => {
    const force = $("#sci-force").checked;
    if (!window.confirm(force
      ? "Reindexar TODOS os documentos com texto? Isso recalcula todos os embeddings e pode levar vários minutos de GPU."
      : "Reindexar os documentos desatualizados (texto, modelo ou parâmetros mudaram)? Os já atualizados são pulados.")) return;
    const out = await send(`${SCI}/reindex`, { confirm: true, force });
    showToast(`${out.queued.length} documento(s) na fila · ${out.skipped} já atualizado(s) ou em andamento.`);
    await refreshAll();
    await refreshQueue();
  }));
}

// ----------------------------------------------------------------------------------------------- laboratório
export function markdown(text) {
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/`([^`]+)`/g, "<code>$1</code>");
  const lines = text.split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*\|/.test(line)) {
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(lines[i++]);
      i -= 1;
      const cells = (row) => row.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const body = rows.filter((r) => !/^\s*\|[\s:|-]+\|\s*$/.test(r));
      if (!body.length) continue;
      out.push(`<div class="table-wrap"><table><thead><tr>${cells(body[0]).map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${body.slice(1)
        .map((r) => `<tr>${cells(r).map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
    } else if (/^#{1,3}\s/.test(line)) {
      const level = line.match(/^#+/)[0].length;
      out.push(`<h${level}>${inline(line.replace(/^#+\s*/, ""))}</h${level}>`);
    } else if (/^\s*[-*]\s/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*]\s/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*]\s/, ""));
      i -= 1;
      out.push(`<ul>${items.map((item) => `<li>${inline(item)}</li>`).join("")}</ul>`);
    } else if (/^>\s?/.test(line)) {
      out.push(`<blockquote>${inline(line.replace(/^>\s?/, ""))}</blockquote>`);
    } else if (line.trim()) {
      out.push(`<p>${inline(line)}</p>`);
    }
  }
  return out.join("");
}

function labResult(r) {
  if (r.error) return `<div class="alert-box warning" role="alert">${esc(r.error)}</div><p class="ai-note">Modelo: ${esc(r.model || "—")} · ${num(r.latency_s, 1, " s")}</p>`;
  const issues = (v) => (v?.issues || []).map((i) => `<li><span><code>${esc(i.code)}</code><small>${esc(i.message)}</small></span>${badge(i.kind === "deterministic" ? "Determinística" : "Heurística", "muted")}</li>`).join("");
  const outcome = r.guard ? badge("Proteção de saúde (sem modelo)", "purple") : r.blocked ? badge("Bloqueada", "rose")
    : r.conservative ? badge("Resposta conservadora", "amber") : r.corrected ? badge("Corrigida pelo validador", "blue") : badge("Aprovada na 1ª validação", "emerald");
  return `<div class="ai-badges">${outcome}${badge("Configuração temporária", "muted")}${r.context_limited ? badge("Contexto reduzido", "amber") : ""}</div>
    <div class="ai-chips"><span class="ai-chip">Modelo <strong>${esc(r.model || "—")}</strong></span>
      <span class="ai-chip">Latência <strong>${num(r.latency_s, 1, " s")}</strong></span>
      ${r.generated_tokens !== undefined ? `<span class="ai-chip">Tokens gerados <strong>${num(r.generated_tokens, 0)}</strong></span>
      <span class="ai-chip">Chamadas ao modelo <strong>${num(r.model_calls, 0)}</strong></span>
      <span class="ai-chip">Maior prompt <strong>${num(r.prompt_tokens_max, 0)} tokens</strong></span>` : ""}</div>
    <div class="ai-reply">${esc(r.reply)}</div>
    ${r.guard ? "" : `<div class="module-grid" style="margin-top:14px"><div class="module-stack">
      <div><h3 class="module-heading">Ferramentas consultadas</h3>${r.tools_used?.length ? `<div class="ai-badges">${r.tools_used.map((t) => badge(t, "blue")).join("")}</div>` : empty("Nenhuma.")}</div>
      <div><h3 class="module-heading">Fontes recuperadas</h3>${r.sources?.length ? `<ul class="ai-list">${r.sources.map((s) => `<li><span>${esc(s.id)} · ${esc(s.autor)}${s.ano ? ` (${esc(s.ano)})` : ""}<small>${esc(s.categoria)}</small></span>${r.citations?.includes(s.id) ? badge("Citada", "emerald") : badge("Não citada", "muted")}</li>`).join("")}</ul>`
        : empty(r.rag_events?.length ? r.rag_events.map((e) => RAG_STATUS[e.status] || e.status).join(" · ") : "Nenhuma busca científica.")}</div>
      <div><h3 class="module-heading">Memórias utilizadas</h3>${r.memories?.length ? `<ul class="ai-list">${r.memories.map((m) => `<li><span>${esc(m.content)}<small>${esc(m.category)}</small></span></li>`).join("")}</ul>` : empty("Nenhuma.")}</div>
    </div><div class="module-stack">
      <div><h3 class="module-heading">1ª validação · ${esc(VERDICT[r.first_validation?.status] || "—")}</h3>${issues(r.first_validation) ? `<ul class="ai-list">${issues(r.first_validation)}</ul>` : empty("Sem problemas.")}</div>
      <div><h3 class="module-heading">Validação final · ${esc(VERDICT[r.validation?.status] || "—")}</h3>${issues(r.validation) ? `<ul class="ai-list">${issues(r.validation)}</ul>` : empty("Sem problemas.")}</div>
    </div></div>`}`;
}

async function labTab(panel, alive) {
  const [data, evals] = await Promise.all([apiRequest("/api/ai/overview"), apiRequest("/api/ai/evals")]);
  if (!alive()) return;
  const s = data.settings;
  const chat = (data.ollama.models || []).filter((m) => !m.embedding);
  const models = chat.some((m) => m.name === s.coach_model) ? chat : [{ name: s.coach_model }, ...chat];
  panel.innerHTML = `<div class="module-grid"><div class="module-stack">
    ${card("Pergunta de teste", `<form id="lab-form" class="module-stack">
      <div class="alert-box" role="note">Configuração temporária: não altera a produção, não grava a conversa no histórico e não executa registros. Seus dados reais são usados apenas para leitura.</div>
      ${field("Pergunta", '<textarea name="question" rows="3" minlength="2" maxlength="1500" required placeholder="Ex.: Quanta proteína devo comer por dia?"></textarea>')}
      <details><summary>Configuração do teste (começa igual à produção)</summary>
        <div class="module-fields">
        ${field("Modelo", `<select name="coach_model" ${data.ollama.online ? "" : "disabled"}>${models.map((m) => opt(m.name, m.name, m.name === s.coach_model)).join("")}</select>`)}
        ${field("Top K", `<input name="rag_top_k" type="number" min="1" max="8" value="${s.rag_top_k}">`)}
        ${field("Similaridade mínima", `<input name="rag_min_similarity" type="number" min="0" max="1" step="0.05" value="${s.rag_min_similarity}">`)}
        ${field("Temperatura", `<input name="temperature" type="number" min="0" max="1" step="0.05" value="${s.temperature}">`)}
        </div>
        ${toggle("rag_enabled", "RAG", s.rag_enabled)}${toggle("memory_enabled", "Memória curta (lê o histórico do chat)", s.memory_enabled)}
        ${toggle("long_term_memory_enabled", "Memória longa", s.long_term_memory_enabled)}${toggle("advanced_validation_enabled", "Validação avançada", s.advanced_validation_enabled)}
        ${toggle("auto_correction_enabled", "Correção automática", s.auto_correction_enabled)}${toggle("thinking_enabled", "Thinking", s.thinking_enabled)}
        ${toggle("structured_output_enabled", "Saída estruturada", s.structured_output_enabled)}
      </details>
      <div class="module-actions"><button class="btn btn-primary" id="lab-run">Executar teste</button><span id="lab-wait" role="status"></span></div></form>`)}
    <div id="lab-result" aria-live="polite"></div>
  </div><div class="module-stack">
    ${card("Relatórios de Evals", evals.reports.length ? `<ul class="ai-list">${evals.reports.map((r) => `<li><span>${esc(r.name)}<small>${esc(r.modified)} · ${format(r.size_kb, 1)} KB</small></span>
      <span class="ai-badges">${r.final ? badge("Relatório final", "purple") : ""}<button type="button" class="btn btn-secondary" data-report="${esc(r.name)}">Abrir</button></span></li>`).join("")}</ul>`
      : empty("Nenhum relatório disponível nesta instalação."), "Somente leitura. Benchmarks completos não são executados pela interface.")}
  </div></div>`;
  panel.querySelectorAll("[data-report]").forEach((button) => button.addEventListener("click", action(button, async () => {
    const report = await apiRequest(`/api/ai/evals/${encodeURIComponent(button.dataset.report)}`);
    openSheet(report.name, `<div class="ai-md">${markdown(report.markdown)}</div>${report.truncated ? '<p class="ai-note">Relatório truncado para exibição.</p>' : ""}`);
  })));

  const form = panel.querySelector("#lab-form");
  const wait = panel.querySelector("#lab-wait");
  const out = panel.querySelector("#lab-result");
  const button = form.querySelector("#lab-run");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const values = { question: form.elements.question.value.trim() };
    for (const name of ["coach_model", "rag_top_k", "rag_min_similarity", "temperature"]) {
      const input = form.elements[name];
      if (!input.disabled) values[name] = name === "coach_model" ? input.value : Number(input.value);
    }
    for (const name of ["rag_enabled", "memory_enabled", "long_term_memory_enabled", "advanced_validation_enabled",
      "auto_correction_enabled", "thinking_enabled", "structured_output_enabled"]) values[name] = form.elements[name].checked;
    button.disabled = true;
    const started = Date.now();
    const paint = () => { wait.innerHTML = `<span class="ai-running"><span class="ai-spinner"></span>Executando… ${Math.round((Date.now() - started) / 1000)} s</span>`; };
    paint();
    const tick = setInterval(paint, 500);
    try {
      const result = await apiRequest("/api/ai/lab", { method: "POST", body: values, timeoutMs: 200_000 });
      if (alive()) out.innerHTML = card("Resultado", labResult(result));
    } catch (err) {
      if (alive()) out.innerHTML = `<div class="alert-box warning" role="alert">${esc(err.message)}</div>`;
    } finally {
      clearInterval(tick);
      wait.innerHTML = "";
      button.disabled = false;
    }
  });
}

// ----------------------------------------------------------------------------------------------- diagnóstico
async function diagnosticsTab(panel, alive) {
  const [t, overview] = await Promise.all([apiRequest("/api/ai/telemetry?limit=60"), apiRequest("/api/ai/overview")]);
  if (!alive()) return;
  const errors = ["erro_ollama", "falha_dados", "contexto"].reduce((sum, key) => sum + (t.status[key] || 0), 0);
  const ragFail = t.rag.indisponivel || 0;
  const o = overview.ollama;
  const toneVar = { emerald: "green", blue: "blue", amber: "amber", rose: "rose" };
  panel.innerHTML = `<div class="ai-kpis">
    ${kpi("Solicitações registradas", t.total, `retenção: ${t.retention.max_events} eventos ou ${t.retention.max_days} dias`, "blue")}
    ${kpi("Latência P95", num(t.latency_s.p95, 1, " s"), `média ${num(t.latency_s.mean, 1, " s")} · máx. ${num(t.latency_s.max, 1, " s")}`, "brand")}
    ${kpi("Correções / conservadoras", `${t.status.corrigida || 0} / ${t.status.conservadora || 0}`, "respostas corrigidas / conservadoras", "amber")}
    ${kpi("Falhas", errors, `comunicação ${t.status.erro_ollama || 0} · dados ${t.status.falha_dados || 0} · contexto ${t.status.contexto || 0}`, errors ? "rose" : "emerald")}
    ${kpi("RAG", ragFail ? `${ragFail} falha(s)` : "Sem falhas", `com fontes ${t.rag.ok || 0} · sem fontes relevantes ${t.rag.sem_evidencias || 0}`, ragFail ? "rose" : "purple")}
  </div>
  <div class="module-grid"><div class="module-stack">
    ${card("Solicitações recentes", t.recent.length ? `<div class="ai-table-wrap"><table class="ai-table"><thead><tr><th>Quando</th><th>Modelo</th><th>Status</th><th>Latência</th><th>Ferramentas</th><th>Tokens</th><th>Problemas na 1ª validação</th></tr></thead>
      <tbody>${t.recent.map((e) => { const [label, tone] = STATUS[e.status] || [e.status, "muted"]; return `<tr><td>${fmtDate(e.ts)}</td><td>${esc(e.model)}</td><td>${badge(label, tone)}</td>
      <td>${num(e.latency_s, 1, " s")}</td><td>${(e.tools || []).length}</td><td>${num(e.generated_tokens, 0)}</td><td>${esc((e.issues || []).join(", ") || e.error || "—")}</td></tr>`; }).join("")}</tbody></table></div>`
      : empty("Nenhuma solicitação registrada ainda. Cada pergunta respondida pelo Coach no chat gera um evento (sem conteúdo)."),
      "Somente metadados: nada do texto das perguntas, respostas ou memórias é gravado.")}
  </div><div class="module-stack">
    ${card("Conexão com o Ollama", `<ul class="ai-list"><li><span>Status</span>${o.online ? badge("Online", "emerald") : badge("Offline", "rose")}</li>
      <li><span>Endereço</span>${badge(o.url || "—", "muted")}</li><li><span>Versão</span>${badge(o.version || "—", "muted")}</li></ul>
      ${o.online ? "" : `<p class="ai-note warn">${esc(o.message || "Abra o Ollama no Windows.")} Registros e cálculos do app continuam funcionando.</p>`}
      <div class="module-actions"><button type="button" class="btn btn-secondary" id="diag-refresh">Verificar de novo</button></div>`)}
    ${card("Status das solicitações", t.total ? bars(Object.entries(t.status).map(([k, v]) => [STATUS[k]?.[0] || k, v,
      `var(--accent-${toneVar[STATUS[k]?.[1]] || "blue"})`])) : empty("Sem dados."))}
    ${card("Ferramentas mais usadas", Object.keys(t.tools).length ? bars(Object.entries(t.tools).slice(0, 8)) : empty("Sem dados."))}
    ${card("Tempo médio por etapa", Object.keys(t.stages_ms || {}).length ? bars(Object.entries(t.stages_ms).map(([k, v]) => [`${STAGE_LABEL[k] || k} (s)`, Number((v / 1000).toFixed(2))]))
      : empty("Sem medições por etapa ainda."), "Latência real medida no servidor. A apresentação progressiva no chat é só visual e não entra aqui.")}
    ${card("Telemetria local", `<p class="ai-note">Arquivo JSONL na pasta de logs, com no máximo ${t.retention.max_events} eventos e ${t.retention.max_days} dias. O Laboratório e os Evals não registram aqui.</p>
      <div class="module-actions"><button type="button" class="btn btn-secondary" id="diag-clear" ${t.total ? "" : "disabled"}>Apagar telemetria</button></div>`)}
  </div></div>`;
  const refreshButton = panel.querySelector("#diag-refresh");
  refreshButton.addEventListener("click", action(refreshButton, () => diagnosticsTab(panel, alive)));
  const clear = panel.querySelector("#diag-clear");
  clear.addEventListener("click", action(clear, async () => {
    if (!window.confirm("Apagar toda a telemetria local do Coach? As conversas e registros não são afetados.")) return;
    await apiRequest("/api/ai/telemetry", { method: "DELETE" });
    showToast("Telemetria apagada.");
    await diagnosticsTab(panel, alive);
  }));
}

// ----------------------------------------------------------------------------------------------- desempenho (Fase 10)
const PROFILES = [
  ["qualidade", "Qualidade", "Modelo configurado (Gemma4:12b recomendado) com todas as configurações atuais."],
  ["equilibrado", "Equilibrado", "Qwen3.5:9b: mais leve, com as mesmas proteções, validação e ferramentas."],
  ["economia", "Gaming / Economia", "Suspende novas inferências do Forja e descarrega os modelos que só ele usou; os que podem ser de outro programa pedem confirmação. Painéis e registros continuam funcionando."],
];
const AI_JOB_STATE = { na_fila: ["Na fila", "amber"], executando: ["Executando", "blue"], cancelando: ["Cancelando", "amber"],
  concluida: ["Concluída", "emerald"], cancelada: ["Cancelada", "muted"], erro: ["Erro", "rose"] };
const KEEP = [["padrao", "Padrão do Ollama (5 min)"], ["0", "Descarregar logo após responder"], ["1m", "1 minuto"], ["5m", "5 minutos"],
  ["15m", "15 minutos"], ["30m", "30 minutos"], ["60m", "60 minutos"]];

function jobsHtml(jobs) {
  if (!jobs.length) return empty("Nenhuma tarefa de IA nesta sessão do servidor.");
  return `<ul class="ai-list">${jobs.map((j) => { const [label, tone] = AI_JOB_STATE[j.state] || [j.state, "muted"]; return `<li><span>${esc(j.label)}
    <small>${esc(j.model || "—")} · ${format(j.elapsed_s, 1)} s${j.position ? ` · posição ${j.position} na fila` : ""}${j.connection_open ? " · conexão com o Ollama aberta" : ""}${j.error ? ` · ${esc(j.error)}` : ""}</small></span>
    <span>${badge(label, tone)}${j.cancellable ? ` <button type="button" class="btn btn-secondary btn-sm" data-cancel-job="${j.id}">Cancelar</button>` : ""}</span></li>`; }).join("")}</ul>`;
}

function loadedHtml(data) {
  if (!data.ollama_online) return empty("Ollama offline: nenhum modelo carregado para mostrar.");
  if (!data.loaded.length) return empty("Nenhum modelo carregado agora.");
  return `<ul class="ai-list">${data.loaded.map((m) => `<li><span>${esc(m.name)}<small>expira ${fmtDate(m.expires_at)}${m.used_by_forja ? " · usado pelo Forja" : " · não carregado pelo Forja"}</small></span>
    ${badge(`${num(m.vram_gb)} GB VRAM`, "blue")}</li>`).join("")}</ul>`;
}

async function performanceTab(panel, alive) {
  const data = await apiRequest("/api/ai/inference");
  if (!alive()) return;
  const s = data.settings;
  panel.innerHTML = `<div class="module-grid"><div class="module-stack">
    ${card("Perfil de desempenho", `<div class="ai-profiles" role="radiogroup" aria-label="Perfil de desempenho">${PROFILES.map(([key, label, hint]) => `
      <label class="ai-profile ${s.profile === key ? "active" : ""}"><input type="radio" name="ai-profile" value="${key}" ${s.profile === key ? "checked" : ""}>
      <span><strong>${esc(label)}</strong><small>${esc(hint)}</small></span></label>`).join("")}</div>
      <div id="ai-profile-confirm"></div>
      <p class="ai-note">Modelo do Coach agora: <strong>${esc(data.effective_model)}</strong>${data.effective_model !== data.configured_model ? ` (configurado: ${esc(data.configured_model)})` : ""}. Os parsers de refeições e treinos não mudam.</p>`,
      "O Forja nunca encerra o Ollama nem altera configurações globais de hardware.")}
    ${card("Memória dos modelos", `<form id="ai-keep" class="module-stack">${field("Manter o modelo carregado após o uso (keep_alive)",
      `<select name="keep_alive">${KEEP.map(([v, l]) => `<option value="${v}" ${s.keep_alive === v ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`)}
      <div class="module-actions"><button class="btn btn-primary">Salvar</button>
      <button type="button" class="btn btn-secondary" id="ai-unload">Descarregar modelos ociosos agora</button></div></form>
      <div id="ai-unload-out" aria-live="polite"></div>`, "Vale para as próximas respostas. Um modelo que outro programa pode estar usando só é descarregado se você confirmar.")}
  </div><div class="module-stack">
    ${card("Tarefas de IA do Forja", `<div id="ai-jobs" aria-live="polite">${jobsHtml(data.jobs)}</div>`,
      "Uma geração por vez; chat e laboratório passam na frente de gerações automáticas e indexação. Atualiza a cada 2 s.")}
    ${card("Modelos carregados no Ollama", `<div id="ai-loaded">${loadedHtml(data)}</div>`)}
  </div></div>`;

  const refresh = async () => {
    const next = await apiRequest("/api/ai/inference", { timeoutMs: 8000 });
    if (!alive()) return;
    panel.querySelector("#ai-jobs").innerHTML = jobsHtml(next.jobs);
    panel.querySelector("#ai-loaded").innerHTML = loadedHtml(next);
  };
  panel.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-cancel-job]");
    if (!button) return;
    button.disabled = true;
    await send(`/api/ai/jobs/${button.dataset.cancelJob}/cancel`, {}).catch((err) => showToast(err.message, "error"));
    await refresh().catch(() => {});
  });
  live(alive, refresh, 2000);

  const confirmBox = panel.querySelector("#ai-profile-confirm");
  const apply = async (profile, running = "finish") => {
    const out = await send("/api/ai/profile", { profile, running });
    const unload = out.unload;
    const kept = (unload?.models || []).filter((m) => m.confirmable).length;
    showToast(profile === "economia" ? (unload?.deferred ? "Modo Economia ativo. Os modelos serão descarregados ao fim das tarefas."
      : `Modo Economia ativo${out.cancelled ? ` · ${out.cancelled} tarefa(s) cancelada(s)` : ""}.${kept
        ? ` ${kept} modelo(s) mantido(s) por poderem ser de outro programa; use “Descarregar modelos ociosos” para decidir.` : ""}`) : "Perfil atualizado.");
    await performanceTab(panel, alive);
  };
  panel.querySelectorAll('input[name="ai-profile"]').forEach((radio) => radio.addEventListener("change", async () => {
    confirmBox.innerHTML = "";
    const profile = radio.value;
    const open = (await apiRequest("/api/ai/inference")).jobs.filter((j) => ["na_fila", "executando"].includes(j.state));
    if (profile === "economia" && open.length) {
      confirmBox.innerHTML = `<div class="alert-box warning" role="alert"><p>${open.length} tarefa(s) do Forja em andamento. O que fazer com elas?</p>
        <div class="module-actions"><button type="button" class="btn btn-primary" data-run="finish">Deixar concluir</button>
        <button type="button" class="btn btn-secondary" data-run="cancel">Cancelar agora</button>
        <button type="button" class="btn btn-secondary" data-run="back">Voltar</button></div></div>`;
      confirmBox.querySelectorAll("[data-run]").forEach((b) => b.addEventListener("click", action(b, async () => {
        if (b.dataset.run === "back") return performanceTab(panel, alive);
        return apply(profile, b.dataset.run);
      })));
      return;
    }
    try { await apply(profile); } catch (err) { showToast(err.message, "error"); await performanceTab(panel, alive); }
  }));
  panel.querySelector("#ai-keep").addEventListener("submit", action(null, async (event) => {
    event.preventDefault();
    await send("/api/ai/profile", { keep_alive: event.target.elements.keep_alive.value });
    showToast("keep_alive salvo.");
  }));
  const unloadButton = panel.querySelector("#ai-unload");
  const unloadOut = panel.querySelector("#ai-unload-out");
  const ACT = { descarregado: "descarregado (confirmado)", mantido: "mantido", pendente: "pedido enviado", falhou: "falhou" };
  const runUnload = async (confirm = []) => {
    const out = await send("/api/ai/unload", { confirm });
    unloadOut.innerHTML = out.ok ? (out.models.length ? `<ul class="ai-list">${out.models.map((m) => `<li><span>${esc(m.name)}<small>${esc(m.reason || "")}</small></span>${badge(ACT[m.action] || m.action, m.action === "descarregado" ? "emerald" : "muted")}${m.confirmable
      ? `<button type="button" class="btn btn-secondary btn-sm" data-force-unload="${esc(m.name)}">Descarregar mesmo assim</button>` : ""}</li>`).join("")}</ul>`
      : empty("Nenhum modelo carregado.")) : `<p class="ai-note warn">${esc(out.message)}</p>`;
    await refresh().catch(() => {});
  };
  unloadButton.addEventListener("click", action(unloadButton, () => runUnload()));
  unloadOut.addEventListener("click", action(null, async (event) => {
    const button = event.target.closest("[data-force-unload]");
    if (!button) return;
    const name = button.dataset.forceUnload;
    if (!window.confirm(`Descarregar ${name}?\n\nOutro programa pode estar usando este modelo; ele perderá o modelo carregado e terá de carregá-lo de novo.`)) return;
    button.disabled = true;
    await runUnload([name]);
  }));
}

const STAGE_LABEL = { classificacao: "Classificação", ferramentas: "Ferramentas", ciencia: "Busca científica", carga_modelo: "Carga do modelo",
  leitura_prompt: "Leitura do prompt", primeiro_token: "1º token (interno)", geracao: "Geração", validacao: "Validação" };

const RENDER = { overview: overviewTab, performance: performanceTab, config: configTab, memories: memoriesTab, briefing: briefingTab, science: scienceTab, lab: labTab, diagnostics: diagnosticsTab };
