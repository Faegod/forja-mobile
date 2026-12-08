/**
 * Tela da Fase 1: Perfil Corporal, Metas (Mifflin-St Jeor),
 * Tendência de Peso (Média Móvel de 7 dias), Ajuste Semanal Automático e Análise da IA.
 */

import { apiRequest, showToast } from "../api.js";
import { localDay } from "./shared.js";

let weightChartInstance = null;

const GOAL_LABELS = {
  bulking: "Bulking Limpo (+10% kcal)",
  cutting: "Cutting (-15% kcal)",
  manutencao: "Manutenção (100% TDEE)",
};

export async function renderProfileView(container) {
  container.innerHTML = `
    <div class="card">
      <div class="skeleton" style="width: 45%; height: 24px;"></div>
      <div class="skeleton" style="width: 80%;"></div>
      <div class="skeleton" style="width: 65%;"></div>
    </div>
  `;

  try {
    const [profile, weightsData] = await Promise.all([
      apiRequest("/api/profile"),
      apiRequest("/api/profile/weights"),
    ]);

    drawProfileContent(container, profile, weightsData);
  } catch (err) {
    container.innerHTML = `<div class="alert-box warning">${escapeHtml(err.message)}</div>`;
  }
}

function drawProfileContent(container, profile, weightsData) {
  if (!container.isConnected) return;
  const protKcal = profile.protein_g_target * 4;
  const carbKcal = profile.carbs_g_target * 4;
  const fatKcal = profile.fat_g_target * 9;
  const totalMacroKcal = Math.max(1, protKcal + carbKcal + fatKcal);

  const protPct = Math.round((protKcal / totalMacroKcal) * 100);
  const carbPct = Math.round((carbKcal / totalMacroKcal) * 100);
  const fatPct = Math.max(0, 100 - protPct - carbPct);

  const todayIso = localDay();
  const isManual = profile.macro_mode === "manual";

  container.innerHTML = `
    <!-- 1. Cartões de Metas Ativas -->
    <div class="grid-kpis">
      <div class="kpi-card kpi-accent-brand">
        <div class="kpi-label">Meta Diária (${escapeHtml(GOAL_LABELS[profile.goal] || profile.goal)})</div>
        <div class="kpi-value" id="kpi-kcal">${profile.calories_target} <span class="kpi-unit">kcal</span></div>
        <div class="kpi-meta">TMB: ${profile.bmr_kcal} kcal · Gasto (TDEE): ${profile.tdee_kcal} kcal</div>
      </div>

      <div class="kpi-card kpi-accent-emerald">
        <div class="kpi-label">Proteínas (Construção)</div>
        <div class="kpi-value" id="kpi-prot">${profile.protein_g_target} <span class="kpi-unit">g</span></div>
        <div class="kpi-meta">${profile.protein_per_kg} g/kg · ${protKcal} kcal (${protPct}%)</div>
      </div>

      <div class="kpi-card kpi-accent-blue">
        <div class="kpi-label">Carboidratos (Energia)</div>
        <div class="kpi-value" id="kpi-carb">${profile.carbs_g_target} <span class="kpi-unit">g</span></div>
        <div class="kpi-meta">${profile.carbs_per_kg} g/kg · ${carbKcal} kcal (${carbPct}%)</div>
      </div>

      <div class="kpi-card kpi-accent-amber">
        <div class="kpi-label">Gorduras (Hormônios)</div>
        <div class="kpi-value" id="kpi-fat">${profile.fat_g_target} <span class="kpi-unit">g</span></div>
        <div class="kpi-meta">${profile.fat_per_kg} g/kg · ${fatKcal} kcal (${fatPct}%)</div>
      </div>

      <div class="kpi-card kpi-accent-purple">
        <div class="kpi-label">Hidratação & Fibras</div>
        <div class="kpi-value" id="kpi-water">${(profile.water_ml_target / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} <span class="kpi-unit">L</span></div>
        <div class="kpi-meta">${profile.water_ml_target} ml água · ${profile.fiber_g_target} g fibras/dia</div>
      </div>
    </div>

    <!-- Barra Visual de Proporção Energética -->
    <div class="card" style="margin-bottom: 20px; padding: 16px 20px;">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
        <span class="card-title">Divisão das calorias</span>
        <span class="badge ${isManual ? "badge-amber" : "badge-emerald"}">
          ${isManual ? "Modo Manual Personalizado" : "Modo Automático (Mifflin-St Jeor)"}
        </span>
      </div>
      <div class="macro-split-bar">
        <div class="macro-seg-prot" style="width:${protPct}%"></div>
        <div class="macro-seg-carb" style="width:${carbPct}%"></div>
        <div class="macro-seg-fat" style="width:${fatPct}%"></div>
      </div>
      <div class="macro-legend">
        <span><i class="legend-dot" style="background:var(--accent-green)"></i>Proteína: ${protPct}% (${profile.protein_g_target}g)</span>
        <span><i class="legend-dot" style="background:var(--accent-blue)"></i>Carboidrato: ${carbPct}% (${profile.carbs_g_target}g)</span>
        <span><i class="legend-dot" style="background:var(--accent-amber)"></i>Gordura: ${fatPct}% (${profile.fat_g_target}g)</span>
      </div>
    </div>

    <!-- 2. Grade Principal: Formulário de Perfil + Tendência Semanal de Peso -->
    <div class="grid-2col">
      <!-- Coluna Esquerda: Perfil e Metas -->
      <div class="card">
        <div class="card-header">
          <div>
            <div class="card-title">Dados corporais e metas</div>
            <div class="card-subtitle">Fórmula Mifflin-St Jeor, com macros editáveis</div>
          </div>
          <div class="mode-switch" id="macro-mode-switch">
            <button type="button" data-mode="auto" class="${!isManual ? "active" : ""}">Automático</button>
            <button type="button" data-mode="manual" class="${isManual ? "active" : ""}">Manual</button>
          </div>
        </div>

        <form id="profile-form">
          <input type="hidden" id="f-macro-mode" value="${profile.macro_mode}" />
          <div class="form-grid">
            <div class="form-group">
              <label for="f-name">Como quer ser chamado</label>
              <input id="f-name" class="form-control" type="text" value="${escapeHtml(profile.name)}" required />
            </div>

            <div class="form-group">
              <label for="f-goal">Objetivo Principal</label>
              <select id="f-goal" class="form-control">
                <option value="bulking" ${profile.goal === "bulking" ? "selected" : ""}>Ganhar Massa (Bulking +10%)</option>
                <option value="manutencao" ${profile.goal === "manutencao" ? "selected" : ""}>Manutenção Corporal</option>
                <option value="cutting" ${profile.goal === "cutting" ? "selected" : ""}>Secar / Definição (Cutting -15%)</option>
              </select>
            </div>

            <div class="form-group">
              <label for="f-weight">Peso Atual (kg)</label>
              <input id="f-weight" class="form-control" type="number" step="0.1" min="30" max="300" value="${profile.weight_kg}" required />
            </div>

            <div class="form-group">
              <label for="f-height">Altura (cm)</label>
              <input id="f-height" class="form-control" type="number" step="0.5" min="110" max="240" value="${profile.height_cm}" required />
            </div>

            <div class="form-group">
              <label for="f-age">Idade (anos)</label>
              <input id="f-age" class="form-control" type="number" min="12" max="100" value="${profile.age}" required />
            </div>

            <div class="form-group">
              <label for="f-sex">Sexo Biológico (fórmula TMB)</label>
              <select id="f-sex" class="form-control">
                <option value="M" ${profile.sex === "M" ? "selected" : ""}>Masculino</option>
                <option value="F" ${profile.sex === "F" ? "selected" : ""}>Feminino</option>
              </select>
            </div>

            <div class="form-group">
              <label for="f-activity">Nível de Atividade Diária</label>
              <select id="f-activity" class="form-control">
                <option value="sedentario" ${profile.activity_level === "sedentario" ? "selected" : ""}>Sedentário (trabalho em mesa, pouco movimento)</option>
                <option value="leve" ${profile.activity_level === "leve" ? "selected" : ""}>Leve (1–3 treinos/sem ou caminhadas)</option>
                <option value="moderado" ${profile.activity_level === "moderado" ? "selected" : ""}>Moderado (3–5 treinos intensos/sem)</option>
                <option value="intenso" ${profile.activity_level === "intenso" ? "selected" : ""}>Intenso (6–7 treinos/sem ou rotina ativa)</option>
                <option value="muito_intenso" ${profile.activity_level === "muito_intenso" ? "selected" : ""}>Muito Intenso (trabalho braçal + treino pesado)</option>
              </select>
            </div>

            <div class="form-group">
              <label for="f-days">Dias de Treino por Semana</label>
              <input id="f-days" class="form-control" type="number" min="1" max="7" value="${profile.training_days_per_week}" required />
            </div>
          </div>

          <hr style="border:none; border-top:1px solid var(--border-subtle); margin: 18px 0;" />

          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
            <span style="font-size:0.86rem; font-weight:700;">Metas Nutricionais Diárias</span>
            <span id="live-preview-hint" style="font-size:0.76rem; color:var(--text-secondary);">
              ${isManual ? "Edição livre ativada" : "Calculado automaticamente (2g/kg prot, 1g/kg gord)"}
            </span>
          </div>

          <div class="form-grid">
            <div class="form-group">
              <label for="f-kcal">Calorias (kcal)</label>
              <input id="f-kcal" class="form-control manual-field" type="number" value="${profile.calories_target}" ${!isManual ? "disabled" : ""} />
            </div>
            <div class="form-group">
              <label for="f-prot">Proteína (g)</label>
              <input id="f-prot" class="form-control manual-field" type="number" value="${profile.protein_g_target}" ${!isManual ? "disabled" : ""} />
            </div>
            <div class="form-group">
              <label for="f-carb">Carboidrato (g)</label>
              <input id="f-carb" class="form-control manual-field" type="number" value="${profile.carbs_g_target}" ${!isManual ? "disabled" : ""} />
            </div>
            <div class="form-group">
              <label for="f-fat">Gordura (g)</label>
              <input id="f-fat" class="form-control manual-field" type="number" value="${profile.fat_g_target}" ${!isManual ? "disabled" : ""} />
            </div>
            <div class="form-group">
              <label for="f-fiber">Fibras (g)</label>
              <input id="f-fiber" class="form-control manual-field" type="number" value="${profile.fiber_g_target}" ${!isManual ? "disabled" : ""} />
            </div>
            <div class="form-group">
              <label for="f-water">Água (ml)</label>
              <input id="f-water" class="form-control manual-field" type="number" step="100" value="${profile.water_ml_target}" ${!isManual ? "disabled" : ""} />
            </div>
          </div>

          <div class="btn-row">
            <button type="submit" class="btn btn-primary" id="btn-save-profile">
              Salvar Perfil e Metas
            </button>
          </div>
        </form>
      </div>

      <!-- Coluna Direita: Pesagem + Ajuste Semanal Inteligente -->
      <div class="card">
        <div class="card-header">
          <div>
            <div class="card-title">Peso e ajuste semanal</div>
            <div class="card-subtitle">Média móvel de 7 dias filtra retenção de água e guia seu bulking</div>
          </div>
        </div>

        <div id="weekly-eval-container">
          ${renderWeeklyAdjustmentBanner(weightsData.weekly_evaluation)}
        </div>

        <form id="weight-log-form" style="margin-bottom: 14px;">
          <div class="form-grid" style="grid-template-columns: 1fr 1fr;">
            <div class="form-group">
              <label for="w-date">Data da Pesagem</label>
              <input id="w-date" class="form-control" type="date" value="${todayIso}" required />
            </div>
            <div class="form-group">
              <label for="w-kg">Peso em Jejum (kg)</label>
              <input id="w-kg" class="form-control" type="number" step="0.1" min="30" max="300" value="${profile.weight_kg}" required />
            </div>
          </div>
          <div class="btn-row" style="margin-top: 10px;">
            <button type="submit" class="btn btn-primary">Registrar Peso</button>
            ${weightsData.sample_weights_enabled ? `<button type="button" class="btn btn-secondary" id="btn-seed-weights" title="Preenche 14 dias realistas para você testar a sugestão automática">
              Simular 14 Dias (Teste)
            </button>` : ""}
          </div>
        </form>

        <div class="chart-wrap">
          <canvas id="weight-trend-chart"></canvas>
        </div>

        ${renderWeightLogsTable(weightsData.logs)}
      </div>
    </div>

    <!-- 3. Análise do plano pelo Coach (Ollama local, opcional) -->
    <div class="card">
      <div class="card-header">
        <div>
          <div class="card-title">Análise do plano</div>
          <div class="card-subtitle">
            Comentários do Coach sobre a sua estratégia. Os números vêm sempre dos cálculos do app.
          </div>
        </div>
        <button type="button" class="btn btn-secondary" id="btn-ask-coach">
          Analisar meu plano
        </button>
      </div>

      <div id="coach-analysis-box">
        <p style="font-size:0.88rem; color:var(--text-secondary);">
          Dicas práticas para organizar refeições e treinos e bater <strong>${profile.calories_target} kcal</strong> e <strong>${profile.protein_g_target} g de proteína</strong> por dia.
        </p>
      </div>
    </div>
  `;

  attachProfileEvents(container);
  renderWeightChart(weightsData.logs);
}

function renderWeeklyAdjustmentBanner(evalInfo) {
  if (!evalInfo || !evalInfo.ready) {
    return `
      <div class="alert-box">
        <div style="font-weight:700; margin-bottom:4px;">Coletando linha de base semanal</div>
        <div style="color:var(--text-secondary); font-size:0.84rem;">
          ${escapeHtml(evalInfo?.message_pt || "Registre pesagens para acompanhar a tendência real.")}
        </div>
      </div>
    `;
  }

  if (evalInfo.next_adjustment_date && !evalInfo.already_decided_today) {
    return '<div class="alert-box">Próxima avaliação disponível em ' + escapeHtml(evalInfo.next_adjustment_date) + '.</div>';
  }

  if (evalInfo.already_decided_today) {
    const label = evalInfo.today_decision_status === "accepted" ? "Ajuste aceito hoje" : "Ajuste recusado hoje";
    return `
      <div class="alert-box">
        <span class="badge badge-emerald" style="margin-bottom:6px;">${label}</span>
        <div style="font-size:0.85rem; color:var(--text-secondary);">
          Média anterior: <strong>${evalInfo.prev_week_avg_kg} kg</strong> → Semana atual: <strong>${evalInfo.curr_week_avg_kg} kg</strong>
          (${evalInfo.weekly_change_kg >= 0 ? "+" : ""}${evalInfo.weekly_change_kg} kg/sem).
        </div>
      </div>
    `;
  }

  if (!evalInfo.needs_adjustment) {
    return `
      <div class="alert-box highlight-adjust">
        <span class="badge badge-emerald" style="margin-bottom:6px;">Ritmo Ideal na Semana</span>
        <div style="font-size:0.86rem;">${escapeHtml(evalInfo.message_pt)}</div>
      </div>
    `;
  }

  const sign = evalInfo.suggested_delta_kcal > 0 ? "+" : "";
  return `
    <div class="alert-box highlight-adjust">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
        <span class="badge badge-amber">Sugestão Automática de Ajuste Semanal</span>
        <strong style="font-size:0.86rem;">${sign}${evalInfo.suggested_delta_kcal} kcal/dia</strong>
      </div>
      <p style="font-size:0.86rem; margin-bottom:10px;">${escapeHtml(evalInfo.message_pt)}</p>
      <div style="font-size:0.8rem; color:var(--text-secondary); margin-bottom:10px;">
        Meta atual: <strong>${evalInfo.previous_kcal} kcal</strong> → Nova meta sugerida: <strong>${evalInfo.suggested_kcal} kcal</strong>
      </div>
      <div class="btn-row" style="margin-top:6px;">
        <button type="button" class="btn btn-primary btn-decide-adj" data-action="accept">
          Aceitar (${evalInfo.suggested_kcal} kcal)
        </button>
        <button type="button" class="btn btn-secondary btn-decide-adj" data-action="reject">
          Recusar e Manter
        </button>
      </div>
    </div>
  `;
}

function renderWeightLogsTable(logs) {
  if (!logs || logs.length === 0) {
    return `<p style="font-size:0.82rem; color:var(--text-muted); margin-top:10px;">Nenhuma pesagem registrada ainda.</p>`;
  }

  const recent = [...logs].reverse().slice(0, 10);
  const rowsHtml = recent
    .map(
      (item) => `
      <tr>
        <td>${formatDateBr(item.log_date)}</td>
        <td><strong>${item.weight_kg.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kg</strong></td>
        <td>${item.moving_avg_7d.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kg</td>
        <td style="text-align:right;">
          <button type="button" class="btn btn-ghost-danger btn-del-weight" data-id="${item.id}" title="Excluir registro">
            Excluir
          </button>
        </td>
      </tr>
    `
    )
    .join("");

  return `
    <div class="table-scroll">
      <table class="clean-table">
        <thead>
          <tr>
            <th>Data</th>
            <th>Peso</th>
            <th>Média 7d</th>
            <th></th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  `;
}

function renderWeightChart(logs) {
  const canvas = document.getElementById("weight-trend-chart");
  if (!canvas || typeof window.Chart === "undefined") return;

  if (weightChartInstance) {
    weightChartInstance.destroy();
    weightChartInstance = null;
  }

  if (!logs || logs.length === 0) {
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    return;
  }

  const labels = logs.map((l) => formatDateShort(l.log_date));
  const rawWeights = logs.map((l) => l.weight_kg);
  const avgWeights = logs.map((l) => l.moving_avg_7d);

  // Cores lidas do tema para acompanhar o modo claro/escuro.
  const theme = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const font = { family: theme("--font-body"), size: 11 };
  weightChartInstance = new window.Chart(canvas, {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "Média de 7 dias",
          data: avgWeights,
          borderColor: theme("--accent-primary"),
          backgroundColor: theme("--accent-primary-soft"),
          borderWidth: 2.5,
          tension: 0.35,
          fill: true,
          pointRadius: 0,
        },
        {
          label: "Peso diário",
          data: rawWeights,
          borderColor: theme("--text-muted"),
          borderDash: [4, 4],
          borderWidth: 1.5,
          tension: 0.15,
          fill: false,
          pointRadius: 3,
          pointBackgroundColor: theme("--text-secondary"),
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: {
          align: "start",
          labels: { color: theme("--text-secondary"), usePointStyle: true, pointStyle: "rectRounded", boxWidth: 8, boxHeight: 8, font },
        },
      },
      scales: {
        x: {
          ticks: { color: theme("--text-secondary"), font },
          grid: { display: false },
        },
        y: {
          ticks: {
            color: theme("--text-secondary"),
            font,
            callback: (val) => `${val} kg`,
          },
          grid: { color: theme("--border-subtle") },
          border: { display: false },
        },
      },
    },
  });
}

function attachProfileEvents(container) {
  const modeSwitch = document.getElementById("macro-mode-switch");
  const modeInput = document.getElementById("f-macro-mode");
  const manualFields = container.querySelectorAll(".manual-field");
  const hint = document.getElementById("live-preview-hint");

  // Alternar modo Automático vs Manual
  modeSwitch?.addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-mode]");
    if (!btn) return;
    const mode = btn.dataset.mode;
    modeInput.value = mode;

    modeSwitch.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b === btn));
    const isMan = mode === "manual";
    manualFields.forEach((inp) => {
      inp.disabled = !isMan;
    });
    if (hint) {
      hint.textContent = isMan
        ? "Edição livre ativada — digite suas próprias metas"
        : "Calculado automaticamente (Mifflin-St Jeor)";
    }

    if (!isMan) {
      await updateLiveAutoPreview();
    }
  });

  // Atualização em tempo real dos campos automáticos quando o usuário altera peso/objetivo/atividade
  ["f-weight", "f-height", "f-age", "f-sex", "f-activity", "f-goal"].forEach((id) => {
    document.getElementById(id)?.addEventListener("change", () => {
      if (modeInput.value === "auto") {
        updateLiveAutoPreview();
      }
    });
  });

  // Salvar Perfil
  document.getElementById("profile-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const saveBtn = document.getElementById("btn-save-profile");
    saveBtn.disabled = true;

    try {
      const payload = buildProfilePayload();
      await apiRequest("/api/profile", { method: "PUT", body: payload });
      showToast("Perfil e metas atualizados com sucesso!");
      await renderProfileView(container);
    } catch (err) {
      showToast(err.message, "error");
      saveBtn.disabled = false;
    }
  });

  // Registrar Peso
  document.getElementById("weight-log-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const logDate = document.getElementById("w-date").value;
      const weightKg = parseFloat(document.getElementById("w-kg").value);
      const res = await apiRequest("/api/profile/weights", {
        method: "POST",
        body: { log_date: logDate, weight_kg: weightKg, update_profile_weight: true },
      });
      showToast(res.message_pt);
      await renderProfileView(container);
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // Botão Simular 14 Dias
  document.getElementById("btn-seed-weights")?.addEventListener("click", async () => {
    try {
      const res = await apiRequest("/api/profile/weights/seed-demo", { method: "POST" });
      showToast(res.message_pt);
      await renderProfileView(container);
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // Excluir Pesagem
  container.querySelectorAll(".btn-del-weight").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        const res = await apiRequest(`/api/profile/weights/${btn.dataset.id}`, {
          method: "DELETE",
        });
        showToast(res.message_pt);
        await renderProfileView(container);
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  });

  // Aceitar ou Recusar Ajuste Semanal
  container.querySelectorAll(".btn-decide-adj").forEach((btn) => {
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        const res = await apiRequest("/api/profile/weekly-adjustment", {
          method: "POST",
          body: { action: btn.dataset.action },
        });
        showToast(res.message_pt);
        await renderProfileView(container);
      } catch (err) {
        showToast(err.message, "error");
        btn.disabled = false;
      }
    });
  });

  // Analisar Plano com IA Local (Ollama)
  document.getElementById("btn-ask-coach")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const box = document.getElementById("coach-analysis-box");
    btn.disabled = true;
    btn.textContent = "Analisando…";

    box.innerHTML = `
      <div class="skeleton" style="width: 60%; height: 22px;"></div>
      <div class="skeleton" style="width: 92%;"></div>
      <div class="skeleton" style="width: 85%;"></div>
    `;

    try {
      const res = await apiRequest("/api/profile/ai-analysis", { method: "POST" });
      if (!res.ok) {
        box.innerHTML = `
          <div class="alert-box warning">
            <strong>Coach offline.</strong> ${escapeHtml(res.offline_warning)}
          </div>
        `;
        showToast("Coach offline. Cálculos e registros continuam funcionando.", "warn");
      } else {
        const a = res.analysis;
        const tipsHtml = (a.practical_tips || [])
          .map((t) => `<li>${escapeHtml(t)}</li>`)
          .join("");
        box.innerHTML = `
          <div class="alert-box highlight-adjust" style="margin-bottom:0;">
            <div style="font-size:1.02rem; font-weight:800; color:var(--accent-primary); margin-bottom:6px;">
              ${escapeHtml(a.headline)}
            </div>
            <p style="margin-bottom:10px;">${escapeHtml(a.strategy_summary)}</p>
            <ul class="coach-tips">${tipsHtml}</ul>
            <div style="font-size:0.83rem; color:var(--text-secondary); margin-top:8px;">
              <strong>Ponto de atenção:</strong> ${escapeHtml(a.attention_point)}
            </div>
          </div>
        `;
        showToast("Análise pronta.");
      }
    } catch (err) {
      box.innerHTML = `<div class="alert-box warning">${escapeHtml(err.message)}</div>`;
    } finally {
      btn.disabled = false;
      btn.textContent = "Analisar meu plano";
    }
  });
}

function buildProfilePayload() {
  return {
    name: document.getElementById("f-name").value.trim() || "Atleta",
    goal: document.getElementById("f-goal").value,
    weight_kg: parseFloat(document.getElementById("f-weight").value),
    height_cm: parseFloat(document.getElementById("f-height").value),
    age: parseInt(document.getElementById("f-age").value, 10),
    sex: document.getElementById("f-sex").value,
    activity_level: document.getElementById("f-activity").value,
    training_days_per_week: parseInt(document.getElementById("f-days").value, 10),
    macro_mode: document.getElementById("f-macro-mode").value,
    calories_target: parseInt(document.getElementById("f-kcal").value, 10),
    protein_g_target: parseInt(document.getElementById("f-prot").value, 10),
    carbs_g_target: parseInt(document.getElementById("f-carb").value, 10),
    fat_g_target: parseInt(document.getElementById("f-fat").value, 10),
    fiber_g_target: parseInt(document.getElementById("f-fiber").value, 10),
    water_ml_target: parseInt(document.getElementById("f-water").value, 10),
  };
}

async function updateLiveAutoPreview() {
  try {
    const payload = buildProfilePayload();
    const preview = await apiRequest("/api/profile/preview-targets", {
      method: "POST",
      body: payload,
    });
    document.getElementById("f-kcal").value = preview.calories_target;
    document.getElementById("f-prot").value = preview.protein_g_target;
    document.getElementById("f-carb").value = preview.carbs_g_target;
    document.getElementById("f-fat").value = preview.fat_g_target;
    document.getElementById("f-fiber").value = preview.fiber_g_target;
    document.getElementById("f-water").value = preview.water_ml_target;
  } catch {
    // Ignora silenciosamente enquanto o usuário ainda está digitando um número parcial
  }
}

function formatDateBr(isoStr) {
  if (!isoStr) return "";
  const [y, m, d] = isoStr.split("-");
  return `${d}/${m}/${y}`;
}

function formatDateShort(isoStr) {
  if (!isoStr) return "";
  const [, m, d] = isoStr.split("-");
  return `${d}/${m}`;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
