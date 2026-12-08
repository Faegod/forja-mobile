import { apiRequest, apiUpload, showToast } from "../api.js";
import { bind, btn, card, empty, esc, field, format, opt, send, submit } from "./shared.js";
import { downloadFrom, renderSyncCard } from "./sync.js";

export async function renderSettingsView(root, onSettingsChanged) {
  const api = "/api/system";
  const [settings, info, backups] = await Promise.all([
    apiRequest(`${api}/settings`), apiRequest(`${api}/info`), apiRequest(`${api}/backups`),
  ]);
  if (!root.isConnected) return;
  const mobile = !!info.mobile; // Forja Mobile: sem Ollama e sem rede; a IA fica no PC
  root.innerHTML = `<div class="module-grid"><div class="module-stack">
    ${card(mobile ? "Preferências" : "Coach e preferências", `<form id="settings-form" class="module-stack">
      ${mobile ? `<input type="hidden" name="ollama_url" value="${esc(settings.ollama_url)}"><input type="hidden" name="ollama_model" value="${esc(settings.ollama_model)}">` : `
      ${field("Endereço do Ollama neste PC",`<input id="s-ollama-url" name="ollama_url" type="url" maxlength="200" value="${esc(settings.ollama_url)}" required>`)}
      ${field("Modelo dos parsers de texto", `<input id="s-ollama-model" name="ollama_model" list="model-options" maxlength="100" value="${esc(settings.ollama_model)}" required>
      <datalist id="model-options">${(info.ollama.available_models || []).map((model) => opt(model, model)).join("")}</datalist>`)}`}
      <div class="module-fields">
      ${field("Tema", `<select name="theme">${opt("dark","Escuro",settings.theme === "dark")}${opt("light","Claro",settings.theme === "light")}</select>`)}
      ${field("Unidades", '<select name="units"><option value="metric">Métricas (kg, cm, mL)</option></select>')}
      ${field("Descanso padrão (s)", `<input name="rest_timer_seconds" type="number" min="15" max="600" value="${settings.rest_timer_seconds}" required>`)}
      </div>
      <h3 class="module-heading">Lembretes com o app aberto</h3>
      <label class="module-check"><input type="checkbox" name="reminder_water_enabled" ${settings.reminder_water_enabled ? "checked" : ""}> Beber água</label>
      <div class="module-fields">
      ${field("Intervalo para água (min)", `<input name="reminder_water_minutes" type="number" min="15" max="360" value="${settings.reminder_water_minutes}" required>`)}
      ${field("Horário do treino (vazio desativa)", `<input name="reminder_workout_time" type="time" value="${esc(settings.reminder_workout_time)}">`)}
      </div><label class="module-check"><input type="checkbox" name="reminder_meals_enabled" ${settings.reminder_meals_enabled ? "checked" : ""}> Registrar almoço e jantar</label>
      <div id="settings-status" class="alert-box" role="status">${esc(info.ollama.message_pt)}</div>
      <div class="module-actions"><button class="btn btn-primary">Salvar configurações</button>${mobile ? "" : btn("Testar conexão","settings-test")}</div>
    </form>`)}
    ${mobile ? card("Inteligência artificial", "<p>O Coach, a Central de IA e a leitura de texto por IA rodam só no PC, com o Ollama. No celular, registros, painéis, gráficos e cálculos funcionam sem IA.</p>")
    : card("Central de IA", `<p>Modelo do Coach, RAG, memórias, laboratório e diagnóstico ficam na Central de IA. O modelo acima é o dos parsers de texto.</p>
      <div class="module-actions"><a class="btn btn-secondary" href="#ia">Abrir a Central de IA</a></div>`)}
    ${card(mobile ? "Sincronizar com o PC" : "Sincronizar com o celular", '<div id="settings-sync" class="module-stack"></div>')}
    ${card("Exportar e restaurar", `<div class="module-actions">
      <a class="btn btn-secondary" href="/api/data/export/json" download>Baixar JSON</a>
      <a class="btn btn-secondary" href="/api/data/export/csv" download>Baixar CSVs (ZIP)</a></div>
      <form class="module-stack" id="settings-restore">
      ${field("Arquivo exportado pelo Forja", '<input type="file" name="file" accept=".json,.zip,application/json,application/zip" required>')}
      <p class="muted">A restauração substitui os dados atuais e cria um backup antes de aplicar o arquivo.</p>
      <div><button class="btn btn-primary">Restaurar arquivo</button></div></form>`)}
  </div><div class="module-stack">
    ${mobile ? "" : card("Acesso pelo celular", info.lan_access ? `<p>Na mesma rede Wi-Fi, abra este endereço no navegador do celular.</p><div class="module-row">
      ${field("Endereço na rede", `<input id="settings-wifi" value="${esc(info.wifi_url)}" readonly>`)}${btn("Copiar","settings-copy")}</div>
      <p class="muted">Prossiga em uma rede de confiança e mantenha o servidor aberto no PC.</p>`
      : `<p>Desativado. O Forja aceita conexões só deste PC (127.0.0.1), porque ainda não tem senha.</p>
      <p class="muted">O acesso pelo celular volta quando houver autenticação e uma rede protegida configurada.</p>`)}
    ${card("Backup do SQLite", `<p>Banco atual: ${format(info.db_size_kb)} KB.</p><div class="module-actions">${btn("Criar backup agora","settings-backup",true)}</div>
      <div id="settings-backups"></div>`, "Um backup automático por dia, ao iniciar.")}
    ${card("Instalação", mobile ? `<div id="settings-install"></div><p class="muted">No iPhone, abra no Safari, toque em Compartilhar e depois em Adicionar à Tela de Início. Depois da primeira abertura, o Forja Mobile funciona sem internet e os dados ficam só neste aparelho.</p>`
      : `<div id="settings-install"></div><p class="muted">O Forja Mobile (iPhone) é instalado à parte e troca dados com este PC por arquivo, em Sincronizar com o celular.</p>`)}
  </div></div>`;
  const form = root.querySelector("#settings-form");
  const status = root.querySelector("#settings-status");

  function showBackups(rows) {
    root.querySelector("#settings-backups").innerHTML = rows.slice(0, 14).map((row) => `<div class="record-row">
      <div><strong>${esc(row.modified_at)}</strong><small>${esc(row.filename)}</small></div><small>${format(row.size_kb)} KB</small></div>`).join("")
      || empty("Nenhum backup disponível.");
  }
  showBackups(backups.backups);
  renderSyncCard(root.querySelector("#settings-sync"), info);
  // Os links de exportação passam pelo mesmo caminho da sincronização (no celular, abre o compartilhamento).
  root.querySelectorAll('a[href^="/api/data/export/"]').forEach((link) => link.addEventListener("click", async (event) => {
    event.preventDefault();
    try {
      await downloadFrom(link.getAttribute("href"));
    } catch (err) {
      showToast(err.message, "error");
    }
  }));
  if (info.lan_access) bind(root, "#settings-copy", async () => {
    const input = root.querySelector("#settings-wifi");
    try {
      if (navigator.clipboard) await navigator.clipboard.writeText(input.value);
      else {
        input.select();
        if (!document.execCommand("copy")) throw new Error();
      }
      showToast("Endereço copiado.");
    } catch {
      input.select();
      showToast("Endereço selecionado. Copie pelo navegador.", "warn");
    }
  });
  if (!mobile) bind(root, "#settings-test", async () => {
    const { ollama_url, ollama_model } = form.elements;
    if (!form.reportValidity()) return;
    const query = new URLSearchParams({ url: ollama_url.value, model: ollama_model.value });
    const result = await apiRequest(`${api}/ollama-status?${query}`);
    status.textContent = result.message_pt;
  });
  submit(root, "#settings-form", async (values) => {
    const result = await send(`${api}/settings`, {
      ...values, reminder_water_enabled: !!values.reminder_water_enabled,
      reminder_meals_enabled: !!values.reminder_meals_enabled,
    }, "PUT");
    status.textContent = result.ollama.message_pt;
    onSettingsChanged(result.settings, result.ollama);
    showToast(result.message_pt);
  });
  bind(root, "#settings-backup", async () => {
    const result = await send(`${api}/backups`);
    showBackups(result.backups);
    showToast(result.message_pt);
  });
  submit(root, "#settings-restore", async (_values, upload) => {
    const file = upload.elements.file.files[0];
    if (!file) return;
    if (!window.confirm("Substituir o banco atual pelos dados deste arquivo? Uma cópia do banco atual será criada antes da restauração.")) return;
    const result = await apiUpload("/api/data/import", new FormData(upload));
    upload.reset();
    onSettingsChanged(await apiRequest(`${api}/settings`), null);
    showBackups((await apiRequest(`${api}/backups`)).backups);
    showToast(`Dados restaurados. Backup anterior: ${result.backup}`);
    const updated = await apiRequest(`${api}/info`);
    onSettingsChanged(await apiRequest(`${api}/settings`), updated.ollama);
    await renderSettingsView(root, onSettingsChanged);
  });
  const install = root.querySelector("#settings-install");
  install.innerHTML = mobile ? empty(window.navigator.standalone || window.matchMedia?.("(display-mode: standalone)").matches
    ? "Instalado na tela inicial." : "Aberto no navegador. Instale pela opção Adicionar à Tela de Início.")
    : window.isSecureContext
    ? empty("Use a opção de instalar aplicativo no menu do Chrome ou Edge.")
    : empty("Abra pelo endereço localhost no PC para instalar pelo navegador.");
}

