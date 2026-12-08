/**
 * Cliente HTTP centralizado + sistema de notificações (Toasts) em português.
 * Todas as chamadas ao backend FastAPI passam por aqui para garantir que
 * nenhum erro técnico feio apareça na tela.
 */

export function showToast(message, type = "success") {
  const stack = document.getElementById("toast-stack");
  if (!stack) return;

  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = message;
  stack.appendChild(toast);
  while (stack.childElementCount > 3) stack.firstElementChild.remove();

  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateX(15px)";
    toast.style.transition = "all 0.2s ease";
    setTimeout(() => toast.remove(), 220);
  }, 4200);
}

// O backend desiste do Ollama em até ~95 s (2 tentativas de 45 s); este limite só pega travamentos.
const REQUEST_TIMEOUT_MS = 120_000;
// Restaurar um arquivo grande pelo Wi-Fi pode levar alguns minutos.
const UPLOAD_TIMEOUT_MS = 600_000;

async function request(path, init, timeoutMs) {
  const controller = new AbortController();
  const timer = timeoutMs ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const response = await fetch(path, { ...init, signal: controller.signal });
    // Respostas sem JSON (proxy, erro do servidor) caem na mensagem padrão abaixo.
    const data = await response.json().catch((err) => {
      if (err.name === "AbortError") throw err;
      return {};
    });

    if (!response.ok) {
      const msg =
        data.message_pt ||
        (typeof data.detail === "string" ? data.detail : "") ||
        "Não foi possível concluir a operação. Verifique os dados informados.";
      throw new Error(msg);
    }

    return data;
  } catch (err) {
    if (err.name === "AbortError") {
      throw new Error(
        "O servidor demorou demais para responder. Se estava usando o Coach, confira a conexão em Configurações e tente de novo."
      );
    }
    if (err instanceof TypeError) {
      throw new Error(
        "Sem conexão com o servidor do Forja. Verifique se a janela do iniciar.bat continua aberta."
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export function apiRequest(path, options = {}) {
  const { headers, body, timeoutMs = REQUEST_TIMEOUT_MS, ...rest } = options;
  const init = { ...rest, headers: { "Content-Type": "application/json", ...(headers || {}) } };
  if (body !== undefined && body !== null) {
    init.body = typeof body === "string" ? body : JSON.stringify(body);
  }
  return request(path, init, timeoutMs);
}

/** Envia um formulário com arquivo (foto, restauração) com o mesmo tratamento de erros. */
export function apiUpload(path, formData, { timeoutMs = UPLOAD_TIMEOUT_MS } = {}) {
  return request(path, { method: "POST", body: formData }, timeoutMs);
}
