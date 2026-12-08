/**
 * Sincronização manual por arquivo JSON entre o Forja (PC) e o Forja Mobile. A mesma tela roda nos dois lados.
 * Exportar → levar o arquivo ao outro aparelho → prévia (nada é gravado) → confirmar.
 */
import { apiUpload, showToast } from "../api.js";
import { esc, field } from "./shared.js";

const ACTION_LABEL = {
  novo: "Novos", atualizacao: "Atualizados", igual: "Iguais", duplicata: "Duplicatas", local_mais_novo: "Mais novos aqui",
  conflito: "Conflitos", excluido_aqui: "Excluídos aqui", dependente: "Ignorados",
};
const SHOWN = ["novo", "atualizacao", "igual", "duplicata", "conflito", "excluido_aqui", "local_mais_novo", "dependente"];
const touch = () => !!window.matchMedia?.("(pointer: coarse)").matches;

/** Salva um arquivo: no celular abre a folha de compartilhamento (Arquivos, AirDrop); no PC baixa. */
export async function saveBlob(blob, filename) {
  const file = new File([blob], filename, { type: blob.type || "application/octet-stream" });
  if (touch() && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename });
      return;
    } catch (err) {
      if (err.name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Baixa uma rota que devolve arquivo (exportações) e entrega com saveBlob. */
export async function downloadFrom(path) {
  const response = await fetch(path);
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.message_pt || "Não foi possível gerar o arquivo.");
  }
  const disposition = response.headers.get("content-disposition") || "";
  const filename = /filename="([^"]+)"/.exec(disposition)?.[1] || "forja.json";
  await saveBlob(await response.blob(), filename);
}

export function renderSyncCard(container, info) {
  const other = info.mobile ? "PC" : "celular";
  const today = new Date().toISOString().slice(0, 10);
  container.innerHTML = `<p>Leve seus dados entre este Forja e o do ${other} por arquivo, sem rede. Antes de gravar,
      o Forja mostra uma prévia; nada é apagado e registros repetidos são reconhecidos.</p>
    <form id="sync-export" class="module-stack">
      <div class="module-fields">
      ${field("O que exportar", '<select name="scope"><option value="completo">Tudo</option><option value="periodo">Só um período</option></select>')}
      ${field("De", `<input type="date" name="start" value="${today}" disabled>`)}
      ${field("Até", `<input type="date" name="end" value="${today}" disabled>`)}
      </div>
      <div class="module-actions"><button class="btn btn-primary">Exportar para o ${other}</button></div>
    </form>
    <form id="sync-import" class="module-stack">
      ${field(`Arquivo exportado pelo Forja do ${other}`, '<input type="file" name="file" accept=".json,application/json" required>')}
      <div class="module-actions"><button class="btn btn-secondary">Ver prévia</button></div>
    </form>
    <div id="sync-preview" class="module-stack" aria-live="polite"></div>`;

  const exportForm = container.querySelector("#sync-export");
  exportForm.elements.scope.addEventListener("change", () => {
    const period = exportForm.elements.scope.value === "periodo";
    exportForm.elements.start.disabled = exportForm.elements.end.disabled = !period;
  });
  exportForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = exportForm.querySelector("button");
    button.disabled = true;
    try {
      const { scope, start, end } = exportForm.elements;
      const query = new URLSearchParams({ scope: scope.value });
      if (scope.value === "periodo") {
        query.set("start", start.value);
        query.set("end", end.value);
      }
      await downloadFrom(`/api/sync/export?${query}`);
      showToast(`Arquivo pronto. Importe-o no Forja do ${other}.`);
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      button.disabled = false;
    }
  });

  const importForm = container.querySelector("#sync-import");
  const box = container.querySelector("#sync-preview");
  let current = null;

  function showPreview() {
    const { result } = current;
    const src = result.source;
    const period = src.scope.kind === "periodo" ? `de ${src.scope.start} a ${src.scope.end}` : "completo";
    const rows = result.tables.filter((t) => SHOWN.some((a) => t[a]));
    const conflicts = result.conflicts.map((c) => `<fieldset class="record-row sync-conflict">
        <legend><strong>${esc(c.label)}</strong> · ${c.action === "conflito" ? "diferente nos dois aparelhos" : "você excluiu aqui"}</legend>
        <label class="module-check"><input type="radio" name="${esc(c.key)}" value="local" ${current.decisions[c.key] !== "arquivo" ? "checked" : ""}>
          Manter o daqui${c.local_summary ? `: ${esc(c.local_summary)}` : " (continua excluído)"}</label>
        <label class="module-check"><input type="radio" name="${esc(c.key)}" value="arquivo" ${current.decisions[c.key] === "arquivo" ? "checked" : ""}>
          Usar o do arquivo: ${esc(c.summary)}</label></fieldset>`).join("");
    const again = result.already_imported_at
      ? ` Este arquivo já foi importado em ${esc(result.already_imported_at.replace("T", " "))}; importar de novo não duplica nada.` : "";
    box.innerHTML = `<div class="alert-box ${again ? "warning" : ""}" role="status">
        Arquivo do ${src.device_kind === "pc" ? "PC" : "celular"} (${esc(period)}), exportado em ${esc(src.exported_at.replace("T", " "))}.${again}</div>
      <div class="ai-table-wrap"><table class="ai-table"><thead><tr><th>Dados</th>${SHOWN.map((a) => `<th>${ACTION_LABEL[a]}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((t) => `<tr><td>${esc(t.label)}</td>${SHOWN.map((a) => `<td>${t[a] || ""}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
      ${result.conflicts.length ? `<h3 class="module-heading">Escolha o que fica (${result.conflicts.length})</h3><div class="module-stack">${conflicts}</div>` : ""}
      <p class="muted">Uma cópia de segurança é criada antes de gravar. Exclusões não são copiadas entre aparelhos.</p>
      <div class="module-actions"><button class="btn btn-primary" id="sync-apply" type="button">Confirmar importação</button>
      <button class="btn btn-secondary" id="sync-cancel" type="button">Cancelar</button></div>`;
    box.querySelectorAll(".sync-conflict input[type=radio]").forEach((input) => input.addEventListener("change", () => {
      current.decisions[input.name] = input.value;
    }));
    box.querySelector("#sync-cancel").addEventListener("click", () => {
      current = null;
      box.innerHTML = "";
      importForm.reset();
    });
    box.querySelector("#sync-apply").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const form = new FormData();
        form.append("file", current.file);
        form.append("plan_hash", current.result.plan_hash);
        form.append("decisions", JSON.stringify(current.decisions));
        const a = (await apiUpload("/api/sync/apply", form)).applied;
        box.innerHTML = `<div class="alert-box" role="status">Importação concluída: ${a.inseridos} novos, ${a.atualizados} atualizados,
          ${a.vinculados} duplicatas reconhecidas, ${a.mantidos} mantidos como estavam${a.ignorados ? `, ${a.ignorados} ignorados` : ""}.</div>`;
        importForm.reset();
        current = null;
        showToast("Dados importados.");
      } catch (err) {
        button.disabled = false;
        showToast(err.message, "error");
      }
    });
  }

  importForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const file = importForm.elements.file.files[0];
    if (!file) return;
    const button = importForm.querySelector("button");
    button.disabled = true;
    box.innerHTML = '<div class="card skeleton module-skeleton" role="status" aria-label="Lendo o arquivo"></div>';
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("decisions", "{}");
      current = { file, decisions: {}, result: await apiUpload("/api/sync/preview", form) };
      showPreview();
    } catch (err) {
      current = null;
      box.innerHTML = `<div class="alert-box warning" role="alert">${esc(err.message)}</div>`;
    } finally {
      button.disabled = false;
    }
  });
}
