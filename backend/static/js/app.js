/* ==========================================================================
   Huchas · Niveles por área
   ========================================================================== */

(() => {
  "use strict";

  const CFG = window.APP_CONFIG || { currency: "EUR", locale: "es-ES" };

  const PALETTE = [
    "#6366f1", "#06b6d4", "#10b981", "#f59e0b",
    "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6",
  ];
  const EMOJIS = ["🐷", "💰", "🏠", "💻", "📈", "🎓", "🚗", "✈️", "🔧", "🍽️", "🎁", "🌱"];

  const MONTHS_SHORT = ["Ene", "Feb", "Mar", "Abr", "May", "Jun",
                        "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

  const INCOME = "income";
  const EXPENSE = "expense";

  const state = {
    view: "dashboard",
    areas: [],
    movements: [],
    stats: null,
    filters: { q: "", area_id: "", kind: "", from: "", to: "" },
    confirmAction: null,
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  // ── Formatting ─────────────────────────────────────────────────────────

  const money = new Intl.NumberFormat(CFG.locale, {
    style: "currency",
    currency: CFG.currency,
    maximumFractionDigits: 2,
  });

  const moneyCompact = new Intl.NumberFormat(CFG.locale, {
    style: "currency",
    currency: CFG.currency,
    notation: "compact",
    maximumFractionDigits: 1,
  });

  const fmt = (n) => money.format(Number(n) || 0);
  const fmtShort = (n) => (Math.abs(Number(n) || 0) >= 10000 ? moneyCompact : money).format(Number(n) || 0);

  /** Always show the sign, so a balance never reads ambiguously. */
  const fmtSigned = (n) => (Number(n) > 0 ? "+" : "") + fmt(n);

  const escapeHtml = (str) =>
    String(str ?? "").replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function fmtDate(iso) {
    const [y, m, d] = String(iso).split("-").map(Number);
    return `${String(d).padStart(2, "0")} ${MONTHS_SHORT[m - 1]} ${y}`;
  }

  function fmtMonthKey(key) {
    const [y, m] = key.split("-").map(Number);
    return { label: MONTHS_SHORT[m - 1], year: y };
  }

  function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  /** Translate a hex color into an rgba() string so tints stay theme-agnostic. */
  function tint(hex, alpha) {
    let h = String(hex || "#6366f1").replace("#", "");
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    const num = parseInt(h, 16);
    if (Number.isNaN(num)) return `rgba(99, 102, 241, ${alpha})`;
    return `rgba(${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}, ${alpha})`;
  }

  // ── API layer ──────────────────────────────────────────────────────────

  async function api(path, options = {}) {
    const res = await fetch(`/api${path}`, {
      headers: { "Content-Type": "application/json" },
      ...options,
    });
    let data = null;
    try { data = await res.json(); } catch { /* empty body */ }
    if (!res.ok) throw new Error((data && data.error) || `Error ${res.status}`);
    return data;
  }

  // ── Toasts ─────────────────────────────────────────────────────────────

  function toast(message, kind = "ok") {
    const el = document.createElement("div");
    el.className = `toast ${kind}`;
    el.innerHTML = `<span class="dot"></span><span>${escapeHtml(message)}</span>`;
    $("#toasts").appendChild(el);
    setTimeout(() => {
      el.classList.add("out");
      el.addEventListener("animationend", () => el.remove());
    }, 3200);
  }

  function emptyState(glyph, title, text, action = "") {
    return `<div class="empty">
      <div class="empty-glyph">${glyph}</div>
      <h3>${escapeHtml(title)}</h3>
      <p>${escapeHtml(text)}</p>
      ${action}
    </div>`;
  }

  // ── Hero: global balance ───────────────────────────────────────────────

  function renderHero(s) {
    const hero = $("#balanceHero");
    const negative = s.balance < 0;
    hero.classList.toggle("is-negative", negative);

    $("#heroBalance").textContent = fmtSigned(s.balance);
    $("#heroIncome").textContent = fmt(s.total_income);
    $("#heroExpense").textContent = fmt(s.total_expense);

    let state_text;
    if (!s.movement_count) {
      state_text = "Sin movimientos todavía";
    } else if (negative) {
      state_text = s.negative_areas === 1
        ? "En negativo · 1 área bajo cero"
        : `En negativo · ${s.negative_areas} áreas bajo cero`;
    } else if (s.negative_areas) {
      state_text = s.negative_areas === 1
        ? "En positivo, pero 1 área está bajo cero"
        : `En positivo, pero ${s.negative_areas} áreas están bajo cero`;
    } else {
      state_text = "En positivo · todas las huchas por encima de cero";
    }
    $("#heroState").innerHTML = `<i class="dot ${negative ? "out" : "in"}"></i>${escapeHtml(state_text)}`;

    const flow = s.total_income + s.total_expense;
    $("#heroBarIn").style.width = flow ? `${(s.total_income / flow) * 100}%` : "0%";
    $("#heroBarOut").style.width = flow ? `${(s.total_expense / flow) * 100}%` : "0%";

    $(".mini-value").textContent = fmtShort(s.balance);
    $(".mini-value").style.color = negative ? "var(--danger)" : "";
  }

  // ── Levels: the piggy banks ────────────────────────────────────────────

  function renderLevels(levels) {
    const host = $("#levelsChart");
    const hint = $("#levelsHint");

    if (!levels || !levels.length) {
      hint.textContent = "Crea un área para ver su nivel";
      host.innerHTML = emptyState("🐷", "Aún no hay huchas",
        "Crea tu primera área y empieza a meter y sacar dinero de ella.",
        `<button class="primary-btn" data-open-area><span class="sign">+</span><span>Crear área</span></button>`);
      return;
    }

    const anyTarget = levels.some((l) => l.target);
    hint.textContent = anyTarget
      ? "Con objetivo, el nivel es el % alcanzado; sin él, se compara con la hucha más llena"
      : "Altura proporcional al saldo · rojo = en negativo";

    host.innerHTML = levels.map((l) => {
      const negative = l.balance < 0;
      // `fill` measures against the area's own target when it has one;
      // `scaled` keeps every jar comparable when they don't.
      const height = l.target ? l.fill : l.scaled;
      const label = l.target
        ? `${Math.round((l.balance / l.target) * 100)}% de ${fmtShort(l.target)}`
        : `${l.movement_count} mov.`;

      return `<div class="level-col" title="${escapeHtml(l.name)}: ${escapeHtml(fmtSigned(l.balance))}">
        <div class="jar ${negative ? "is-negative" : ""}" style="--jar-color:${escapeHtml(l.color)}">
          ${l.balance === 0
            ? `<span class="jar-empty">vacía</span>`
            : `<div class="jar-fill" style="height:${Math.max(height, 4)}%"></div>`}
          ${l.target && l.balance > 0
            ? `<span class="jar-pct">${Math.round(Math.min((l.balance / l.target) * 100, 999))}%</span>`
            : ""}
        </div>
        <div class="level-amount ${negative ? "is-negative" : ""}">${escapeHtml(fmtSigned(l.balance))}</div>
        <div class="level-name">
          <span>${escapeHtml(l.icon)} ${escapeHtml(l.name)}</span>
        </div>
        <div class="level-sub">${escapeHtml(label)}</div>
      </div>`;
    }).join("");
  }

  // ── Breakdown per area ─────────────────────────────────────────────────

  function renderBreakdown(levels) {
    const host = $("#areaBreakdown");
    if (!levels || !levels.length) {
      host.innerHTML = emptyState("🗂️", "Aún no hay áreas",
        "Crea tu primera área para empezar a repartir el dinero.",
        `<button class="primary-btn" data-open-area><span class="sign">+</span><span>Crear área</span></button>`);
      return;
    }

    host.innerHTML = levels.map((l) => {
      const flow = l.income_total + l.expense_total;
      const inPct = flow ? (l.income_total / flow) * 100 : 0;
      const outPct = flow ? (l.expense_total / flow) * 100 : 0;
      const negative = l.balance < 0;

      return `<div class="perf-row">
        <div class="perf-top">
          <span class="perf-icon" style="background:${tint(l.color, 0.16)};color:${escapeHtml(l.color)}">${escapeHtml(l.icon)}</span>
          <span class="perf-name">${escapeHtml(l.name)}</span>
          <span class="perf-amount ${negative ? "is-negative" : "is-positive"}">${escapeHtml(fmtSigned(l.balance))}</span>
        </div>
        <div class="flow-bar">
          <div class="flow-seg in" style="width:${inPct}%"></div>
          <div class="flow-seg out" style="width:${outPct}%"></div>
        </div>
        <div class="perf-meta">
          <span>Entradas ${escapeHtml(fmtShort(l.income_total))}</span>
          <span>Salidas ${escapeHtml(fmtShort(l.expense_total))}</span>
        </div>
      </div>`;
    }).join("");
  }

  // ── Recent movements ───────────────────────────────────────────────────

  function renderRecent() {
    const host = $("#recentMovements");
    const items = state.movements.slice(0, 8);

    if (!items.length) {
      host.innerHTML = emptyState("💸", "Sin movimientos",
        "Registra un ingreso o un gasto y aparecerá aquí al instante.",
        `<button class="primary-btn" data-open-income><span class="sign">+</span><span>Nuevo ingreso</span></button>`);
      return;
    }

    host.innerHTML = items.map((m) => {
      const expense = m.kind === EXPENSE;
      return `<div class="tl-item">
        <span class="tl-icon" style="background:${tint(m.area_color, 0.16)};color:${escapeHtml(m.area_color || "#6366f1")}">${escapeHtml(m.area_icon || "🐷")}</span>
        <div class="tl-body">
          <div class="tl-concept">${escapeHtml(m.concept)}</div>
          <div class="tl-meta">${escapeHtml(m.area_name || "—")} · ${fmtDate(m.occurred_on)}</div>
        </div>
        <span class="tl-amount ${expense ? "is-expense" : ""}">${escapeHtml(fmtSigned(m.signed_amount))}</span>
      </div>`;
    }).join("");
  }

  // ── Monthly chart: income vs expense ───────────────────────────────────

  function renderBarChart(monthly) {
    const host = $("#barChart");
    if (!monthly || !monthly.length) {
      host.innerHTML = emptyState("📊", "Sin datos aún", "Registra movimientos para ver la evolución mensual.");
      return;
    }

    const W = 900, H = 260;
    const padL = 58, padR = 12, padT = 18, padB = 34;
    const innerW = W - padL - padR;
    const innerH = H - padT - padB;

    const max = Math.max(...monthly.flatMap((m) => [m.income, m.expense]), 1);
    const magnitude = Math.pow(10, Math.floor(Math.log10(max)));
    const ceiling = Math.ceil(max / magnitude) * magnitude;

    const slot = innerW / monthly.length;
    const pairW = Math.min(slot * 0.62, 40);
    const barW = pairW / 2 - 1.5;

    const ticks = 4;
    let grid = "";
    for (let i = 0; i <= ticks; i++) {
      const value = (ceiling / ticks) * i;
      const y = padT + innerH - (innerH * i) / ticks;
      grid += `<line class="grid-line" x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}"/>`;
      grid += `<text class="axis-y" x="${padL - 9}" y="${y + 3.5}">${escapeHtml(fmtShort(value))}</text>`;
    }

    let bars = "";
    monthly.forEach((m, i) => {
      const cx = padL + slot * i + slot / 2;
      const { label, year } = fmtMonthKey(m.month);

      const draw = (value, offsetX, cls) => {
        if (value <= 0) return "";
        const h = Math.max((value / ceiling) * innerH, 2.5);
        const x = cx + offsetX;
        const y = padT + innerH - h;
        return `<rect class="bar-rect ${cls}" x="${x}" y="${y}" width="${barW}" height="${h}" rx="4"
          style="transform-origin:${x + barW / 2}px ${padT + innerH}px; animation:growBar .7s cubic-bezier(.22,1,.36,1) ${i * 0.03}s both"/>`;
      };

      const net = m.net;
      bars += `<g class="bar-group">
        <rect x="${padL + slot * i}" y="${padT}" width="${slot}" height="${innerH}" fill="transparent"/>
        ${draw(m.income, -pairW / 2, "in")}
        ${draw(m.expense, 1.5, "out")}
        <text class="bar-value" x="${cx}" y="${padT + 9}">${escapeHtml(fmtSigned(net))}</text>
        <text class="axis-label" x="${cx}" y="${H - 12}">${label}${label === "Ene" || i === 0 ? ` <tspan opacity=".55">'${String(year).slice(2)}</tspan>` : ""}</text>
      </g>`;
    });

    host.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Ingresos y gastos por mes">
        ${grid}
        ${bars}
      </svg>`;
  }

  // ── Dashboard ──────────────────────────────────────────────────────────

  function renderDashboard() {
    const s = state.stats;
    if (!s) return;

    renderHero(s);
    renderLevels(s.levels);
    renderBreakdown(s.levels);
    renderRecent();
    renderBarChart(s.monthly);

    $("#navAreasCount").textContent = s.areas_count;
    $("#navMovementsCount").textContent = s.movement_count;
  }

  // ── Areas view ─────────────────────────────────────────────────────────

  function renderAreas() {
    const host = $("#areaGrid");
    const summary = $("#areasSummary");

    if (!state.areas.length) {
      summary.textContent = "Ninguna hucha creada";
      host.innerHTML = emptyState("🐷", "Empieza creando una hucha",
        "Un área agrupa entradas y salidas de un mismo sitio: ahorro, un cliente, el coche, un hobby…",
        `<button class="primary-btn" data-open-area><span class="sign">+</span><span>Crear primera área</span></button>`);
      return;
    }

    const balance = state.areas.reduce((acc, a) => acc + (a.balance || 0), 0);
    summary.innerHTML =
      `<strong>${state.areas.length}</strong> hucha${state.areas.length === 1 ? "" : "s"} · saldo total ` +
      `<strong style="color:${balance < 0 ? "var(--danger)" : "var(--success)"}">${escapeHtml(fmtSigned(balance))}</strong>`;

    host.innerHTML = state.areas.map((a) => {
      const negative = (a.balance || 0) < 0;
      const hasTarget = a.target && a.target > 0;
      const pct = hasTarget ? Math.min(Math.max(a.balance / a.target, 0) * 100, 100) : 0;

      return `<article class="area-card" style="--area-color:${escapeHtml(a.color)}">
        <div class="area-head">
          <span class="area-icon" style="background:${tint(a.color, 0.16)};color:${escapeHtml(a.color)}">${escapeHtml(a.icon)}</span>
          <div class="area-title">
            <h3>${escapeHtml(a.name)}</h3>
            <p>${escapeHtml(a.description || "Sin descripción")}</p>
          </div>
          <div class="area-menu">
            <button class="icon-btn" data-edit-area="${a.id}" title="Editar">✎</button>
            <button class="icon-btn" data-del-area="${a.id}" title="Eliminar">🗑</button>
          </div>
        </div>

        <div>
          <div class="area-total ${negative ? "is-negative" : ""}">
            <strong>${escapeHtml(fmtSigned(a.balance || 0))}</strong>
            <span>${a.movement_count || 0} mov.</span>
          </div>
          <div class="area-flows">
            <span><i class="dot in"></i>Entradas <b class="in">${escapeHtml(fmtShort(a.income_total || 0))}</b></span>
            <span><i class="dot out"></i>Salidas <b class="out">${escapeHtml(fmtShort(a.expense_total || 0))}</b></span>
          </div>
          ${hasTarget ? `
            <div class="bar-track" style="margin-top:12px">
              <div class="bar-fill" style="width:${pct}%;background:linear-gradient(90deg,${tint(a.color, 0.55)},${escapeHtml(a.color)})"></div>
            </div>
            <div class="perf-meta" style="margin-top:6px">
              <span>${Math.round((a.balance / a.target) * 100)}% del objetivo</span>
              <span>${escapeHtml(fmt(a.target))}</span>
            </div>` : ""}
        </div>

        <div class="area-foot">
          <button class="ghost-btn" data-add-income="${a.id}"><span class="sign">+</span><span>Ingreso</span></button>
          <button class="expense-btn" data-add-expense="${a.id}"><span class="sign">−</span><span>Gasto</span></button>
          <button class="ghost-btn" data-filter-area="${a.id}">Ver</button>
        </div>
      </article>`;
    }).join("");
  }

  // ── Movements view ─────────────────────────────────────────────────────

  function renderMovements() {
    const body = $("#movementTableBody");
    const summary = $("#tableSummary");

    if (!state.movements.length) {
      summary.innerHTML = "";
      const message = state.areas.length
        ? "No hay movimientos que coincidan con los filtros aplicados."
        : "Primero crea un área; después podrás registrar ingresos y gastos sobre ella.";
      const action = state.areas.length
        ? `<button class="primary-btn" data-open-income><span class="sign">+</span><span>Registrar ingreso</span></button>`
        : `<button class="primary-btn" data-open-area><span class="sign">+</span><span>Crear área</span></button>`;
      body.innerHTML = `<tr><td colspan="5" class="empty-cell">${emptyState("🔍", "Nada por aquí", message, action)}</td></tr>`;
      return;
    }

    const income = state.movements.filter((m) => m.kind === INCOME).reduce((a, m) => a + m.amount, 0);
    const expense = state.movements.filter((m) => m.kind === EXPENSE).reduce((a, m) => a + m.amount, 0);
    const net = income - expense;

    summary.innerHTML = `
      <span><strong>${state.movements.length}</strong> movimientos</span>
      <span>Entradas: <strong style="color:var(--success)">${escapeHtml(fmt(income))}</strong></span>
      <span>Salidas: <strong style="color:var(--danger)">${escapeHtml(fmt(expense))}</strong></span>
      <span>Neto: <strong style="color:${net < 0 ? "var(--danger)" : "var(--success)"}">${escapeHtml(fmtSigned(net))}</strong></span>`;

    body.innerHTML = state.movements.map((m) => {
      const expenseRow = m.kind === EXPENSE;
      return `<tr>
        <td class="cell-date">${fmtDate(m.occurred_on)}</td>
        <td>
          <span class="area-tag" style="background:${tint(m.area_color, 0.14)};color:${escapeHtml(m.area_color || "#6366f1")}">
            <span class="dot" style="background:${escapeHtml(m.area_color || "#6366f1")}"></span>${escapeHtml(m.area_name || "—")}
          </span>
        </td>
        <td>
          <span class="cell-concept">${escapeHtml(m.concept)}</span>
          ${m.note ? `<span class="cell-note">${escapeHtml(m.note)}</span>` : ""}
        </td>
        <td class="right cell-amount ${expenseRow ? "is-expense" : ""}">${escapeHtml(fmtSigned(m.signed_amount))}</td>
        <td class="right">
          <div class="row-actions">
            <button class="icon-btn" data-edit-movement="${m.id}" title="Editar">✎</button>
            <button class="icon-btn" data-del-movement="${m.id}" title="Eliminar">🗑</button>
          </div>
        </td>
      </tr>`;
    }).join("");
  }

  // ── Data loading ───────────────────────────────────────────────────────

  function movementQuery() {
    const p = new URLSearchParams();
    const { q, area_id, kind, from, to } = state.filters;
    if (q) p.set("q", q);
    if (area_id) p.set("area_id", area_id);
    if (kind) p.set("kind", kind);
    if (from) p.set("from", from);
    if (to) p.set("to", to);
    return p.toString() ? `?${p}` : "";
  }

  async function refresh({ silent = false } = {}) {
    try {
      const [areas, movements, stats] = await Promise.all([
        api("/areas"),
        api(`/movements${movementQuery()}`),
        api("/stats/summary"),
      ]);
      state.areas = areas;
      state.movements = movements;
      state.stats = stats;

      syncAreaSelects();
      renderDashboard();
      renderAreas();
      renderMovements();
      $("#exportBtn").href = `/api/export.csv${movementQuery()}`;
    } catch (err) {
      if (!silent) toast(err.message, "err");
    }
  }

  function syncAreaSelects() {
    const options = state.areas
      .map((a) => `<option value="${a.id}">${escapeHtml(a.icon)} ${escapeHtml(a.name)}</option>`)
      .join("");

    const filterSel = $("#filterArea");
    const current = filterSel.value;
    filterSel.innerHTML = `<option value="">Todas las áreas</option>${options}`;
    filterSel.value = current;

    const formSel = $("#movementArea");
    const formCurrent = formSel.value;
    formSel.innerHTML = state.areas.length
      ? options
      : `<option value="">— Crea un área primero —</option>`;
    if (formCurrent) formSel.value = formCurrent;
  }

  /** Show the running balance of the selected area inside the movement form. */
  function updateAreaBalanceHint() {
    const hint = $("#areaBalanceHint");
    const area = state.areas.find((a) => String(a.id) === $("#movementArea").value);
    if (!area) { hint.textContent = ""; return; }
    const negative = (area.balance || 0) < 0;
    hint.innerHTML = `Saldo actual: <b style="color:${negative ? "var(--danger)" : "var(--success)"}">${escapeHtml(fmtSigned(area.balance || 0))}</b>`;
  }

  // ── Navigation ─────────────────────────────────────────────────────────

  const VIEW_META = {
    dashboard: ["Niveles", "Cuánto queda en cada hucha"],
    areas: ["Áreas", "Crea y organiza tus huchas"],
    movements: ["Movimientos", "Ingresos y gastos, con filtros y exportación"],
  };

  function setView(view) {
    state.view = view;
    $$(".nav-item").forEach((b) => b.classList.toggle("is-active", b.dataset.view === view));
    $$(".view").forEach((v) => v.classList.toggle("is-active", v.dataset.view === view));
    const [title, subtitle] = VIEW_META[view];
    $("#viewTitle").textContent = title;
    $("#viewSubtitle").textContent = subtitle;
    $("#sidebar").classList.remove("open");
    $(".main").scrollTop = 0;
  }

  // ── Modals ─────────────────────────────────────────────────────────────

  function openModal(id) {
    $(`#${id}`).hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeModal(id) {
    $(`#${id}`).hidden = true;
    document.body.style.overflow = "";
  }

  function closeAllModals() {
    $$(".modal-backdrop").forEach((m) => (m.hidden = true));
    document.body.style.overflow = "";
  }

  function showError(id, message) {
    const el = $(`#${id}`);
    el.textContent = message;
    el.hidden = false;
  }

  // ── Area modal ─────────────────────────────────────────────────────────

  function openAreaModal(area = null) {
    $("#areaError").hidden = true;
    $("#areaModalTitle").textContent = area ? "Editar área" : "Nueva área";
    $("#areaSubmit").textContent = area ? "Guardar cambios" : "Crear área";
    $("#areaId").value = area ? area.id : "";
    $("#areaName").value = area ? area.name : "";
    $("#areaDescription").value = area ? area.description : "";
    $("#areaTarget").value = area && area.target ? area.target : "";
    $("#areaIcon").value = area ? area.icon : EMOJIS[state.areas.length % EMOJIS.length];

    const color = area ? area.color : PALETTE[state.areas.length % PALETTE.length];
    $("#areaColor").value = color.length === 7 ? color : "#6366f1";
    markSwatch(color);

    openModal("areaModal");
    setTimeout(() => $("#areaName").focus(), 60);
  }

  function markSwatch(color) {
    $$(".swatch").forEach((s) =>
      s.classList.toggle("is-selected", s.dataset.color.toLowerCase() === color.toLowerCase()));
  }

  async function submitArea(event) {
    event.preventDefault();
    $("#areaError").hidden = true;

    const id = $("#areaId").value;
    const payload = {
      name: $("#areaName").value.trim(),
      description: $("#areaDescription").value.trim(),
      color: $("#areaColor").value,
      icon: $("#areaIcon").value.trim() || "🐷",
      target: $("#areaTarget").value === "" ? null : $("#areaTarget").value,
    };

    const btn = $("#areaSubmit");
    btn.disabled = true;
    try {
      await api(id ? `/areas/${id}` : "/areas", {
        method: id ? "PUT" : "POST",
        body: JSON.stringify(payload),
      });
      closeModal("areaModal");
      toast(id ? "Área actualizada" : `Área «${payload.name}» creada`);
      await refresh();
    } catch (err) {
      showError("areaError", err.message);
    } finally {
      btn.disabled = false;
    }
  }

  // ── Movement modal ─────────────────────────────────────────────────────

  function setKind(kind) {
    $("#movementKind").value = kind;
    $$(".kind-opt").forEach((b) => b.classList.toggle("is-active", b.dataset.kind === kind));

    const editing = Boolean($("#movementId").value);
    const noun = kind === EXPENSE ? "gasto" : "ingreso";
    $("#movementModalTitle").textContent = editing
      ? `Editar ${noun}`
      : `Nuevo ${noun}`;
    $("#movementSubmit").textContent = editing
      ? "Guardar cambios"
      : `Registrar ${noun}`;

    const submit = $("#movementSubmit");
    submit.classList.toggle("primary-btn", kind === INCOME);
    submit.classList.toggle("danger-btn", kind === EXPENSE);
  }

  function openMovementModal(movement = null, { areaId = null, kind = INCOME } = {}) {
    if (!state.areas.length) {
      toast("Crea un área antes de registrar movimientos", "err");
      openAreaModal();
      return;
    }

    $("#movementError").hidden = true;
    $("#movementId").value = movement ? movement.id : "";
    $("#movementConcept").value = movement ? movement.concept : "";
    $("#movementAmount").value = movement ? movement.amount : "";
    $("#movementDate").value = movement ? movement.occurred_on : todayISO();
    $("#movementNote").value = movement ? movement.note : "";
    $("#movementArea").value = String(movement ? movement.area_id : (areaId || state.areas[0].id));

    setKind(movement ? movement.kind : kind);
    updateAreaBalanceHint();

    openModal("movementModal");
    setTimeout(() => $("#movementConcept").focus(), 60);
  }

  async function submitMovement(event) {
    event.preventDefault();
    $("#movementError").hidden = true;

    const id = $("#movementId").value;
    const kind = $("#movementKind").value;
    const payload = {
      area_id: $("#movementArea").value,
      kind,
      concept: $("#movementConcept").value.trim(),
      amount: $("#movementAmount").value,
      occurred_on: $("#movementDate").value,
      note: $("#movementNote").value.trim(),
    };

    const btn = $("#movementSubmit");
    btn.disabled = true;
    try {
      await api(id ? `/movements/${id}` : "/movements", {
        method: id ? "PUT" : "POST",
        body: JSON.stringify(payload),
      });
      closeModal("movementModal");
      const noun = kind === EXPENSE ? "Gasto" : "Ingreso";
      toast(id ? `${noun} actualizado` : `${noun} de ${fmt(payload.amount)} registrado`);
      await refresh();
    } catch (err) {
      showError("movementError", err.message);
    } finally {
      btn.disabled = false;
    }
  }

  // ── Confirm modal ──────────────────────────────────────────────────────

  function confirmAction(title, html, action) {
    $("#confirmTitle").textContent = title;
    $("#confirmText").innerHTML = html;
    state.confirmAction = action;
    openModal("confirmModal");
  }

  // ── Wiring ─────────────────────────────────────────────────────────────

  function buildPickers() {
    $("#swatchRow").innerHTML = PALETTE.map((c) =>
      `<button type="button" class="swatch" data-color="${c}" style="background:${c}" title="${c}"></button>`).join("");
    $("#emojiRow").innerHTML = EMOJIS.map((e) =>
      `<button type="button" class="emoji-btn" data-emoji="${e}">${e}</button>`).join("");
  }

  function bindEvents() {
    $$(".nav-item").forEach((btn) => btn.addEventListener("click", () => setView(btn.dataset.view)));
    $("#menuToggle").addEventListener("click", () => $("#sidebar").classList.toggle("open"));

    $("#themeToggle").addEventListener("click", () => {
      const root = document.documentElement;
      const next = root.dataset.theme === "dark" ? "light" : "dark";
      root.dataset.theme = next;
      try { localStorage.setItem("huchas-theme", next); } catch { /* private mode */ }
    });

    $("#quickIncomeBtn").addEventListener("click", () => openMovementModal(null, { kind: INCOME }));
    $("#quickExpenseBtn").addEventListener("click", () => openMovementModal(null, { kind: EXPENSE }));
    $("#addAreaBtn").addEventListener("click", () => openAreaModal());

    $("#areaForm").addEventListener("submit", submitArea);
    $("#movementForm").addEventListener("submit", submitMovement);

    $("#kindToggle").addEventListener("click", (e) => {
      const btn = e.target.closest(".kind-opt");
      if (btn) setKind(btn.dataset.kind);
    });
    $("#movementArea").addEventListener("change", updateAreaBalanceHint);

    $$("[data-close]").forEach((btn) => btn.addEventListener("click", () => closeAllModals()));
    $$(".modal-backdrop").forEach((backdrop) =>
      backdrop.addEventListener("click", (e) => { if (e.target === backdrop) closeAllModals(); }));

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeAllModals();
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.metaKey || e.ctrlKey) return;
      // Quick-add shortcuts, but never while the user is typing.
      if (e.key === "i") { e.preventDefault(); openMovementModal(null, { kind: INCOME }); }
      if (e.key === "g") { e.preventDefault(); openMovementModal(null, { kind: EXPENSE }); }
    });

    $("#confirmOk").addEventListener("click", async () => {
      const action = state.confirmAction;
      closeModal("confirmModal");
      state.confirmAction = null;
      if (action) await action();
    });

    $("#swatchRow").addEventListener("click", (e) => {
      const btn = e.target.closest(".swatch");
      if (!btn) return;
      $("#areaColor").value = btn.dataset.color;
      markSwatch(btn.dataset.color);
    });
    $("#areaColor").addEventListener("input", (e) => markSwatch(e.target.value));
    $("#emojiRow").addEventListener("click", (e) => {
      const btn = e.target.closest(".emoji-btn");
      if (btn) $("#areaIcon").value = btn.dataset.emoji;
    });

    // Filters
    let debounce;
    $("#filterQuery").addEventListener("input", (e) => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        state.filters.q = e.target.value.trim();
        refresh();
      }, 280);
    });
    const filterMap = { filterArea: "area_id", filterKind: "kind", filterFrom: "from", filterTo: "to" };
    Object.keys(filterMap).forEach((id) => {
      $(`#${id}`).addEventListener("change", (e) => {
        state.filters[filterMap[id]] = e.target.value;
        refresh();
      });
    });
    $("#clearFilters").addEventListener("click", () => {
      state.filters = { q: "", area_id: "", kind: "", from: "", to: "" };
      ["filterQuery", "filterArea", "filterKind", "filterFrom", "filterTo"]
        .forEach((id) => ($(`#${id}`).value = ""));
      refresh();
    });

    // Delegated actions across all rendered lists
    document.addEventListener("click", async (e) => {
      const target = (sel) => e.target.closest(sel);

      if (target("[data-open-area]")) return openAreaModal();
      if (target("[data-open-income]")) return openMovementModal(null, { kind: INCOME });

      const goto = target("[data-goto]");
      if (goto) return setView(goto.dataset.goto);

      const addIncome = target("[data-add-income]");
      if (addIncome) return openMovementModal(null, { areaId: addIncome.dataset.addIncome, kind: INCOME });

      const addExpense = target("[data-add-expense]");
      if (addExpense) return openMovementModal(null, { areaId: addExpense.dataset.addExpense, kind: EXPENSE });

      const filterBy = target("[data-filter-area]");
      if (filterBy) {
        state.filters.area_id = filterBy.dataset.filterArea;
        $("#filterArea").value = filterBy.dataset.filterArea;
        setView("movements");
        return refresh();
      }

      const editArea = target("[data-edit-area]");
      if (editArea) {
        const area = state.areas.find((a) => a.id === Number(editArea.dataset.editArea));
        return openAreaModal(area);
      }

      const delArea = target("[data-del-area]");
      if (delArea) {
        const area = state.areas.find((a) => a.id === Number(delArea.dataset.delArea));
        if (!area) return;
        return confirmAction(
          "Eliminar área",
          `Se eliminará <strong>${escapeHtml(area.name)}</strong> y sus <strong>${area.movement_count || 0}</strong> movimiento(s), con un saldo de ${escapeHtml(fmtSigned(area.balance || 0))}. Esta acción no se puede deshacer.`,
          async () => {
            try {
              await api(`/areas/${area.id}`, { method: "DELETE" });
              toast(`Área «${area.name}» eliminada`);
              await refresh();
            } catch (err) { toast(err.message, "err"); }
          });
      }

      const editMovement = target("[data-edit-movement]");
      if (editMovement) {
        const movement = state.movements.find((m) => m.id === Number(editMovement.dataset.editMovement));
        return openMovementModal(movement);
      }

      const delMovement = target("[data-del-movement]");
      if (delMovement) {
        const movement = state.movements.find((m) => m.id === Number(delMovement.dataset.delMovement));
        if (!movement) return;
        const noun = movement.kind === EXPENSE ? "gasto" : "ingreso";
        return confirmAction(
          `Eliminar ${noun}`,
          `Se eliminará <strong>${escapeHtml(movement.concept)}</strong> (${escapeHtml(fmtSigned(movement.signed_amount))}) del área ${escapeHtml(movement.area_name)}.`,
          async () => {
            try {
              await api(`/movements/${movement.id}`, { method: "DELETE" });
              toast(`${noun[0].toUpperCase()}${noun.slice(1)} eliminado`);
              await refresh();
            } catch (err) { toast(err.message, "err"); }
          });
      }
    });
  }

  // ── Boot ───────────────────────────────────────────────────────────────

  function init() {
    try {
      const saved = localStorage.getItem("huchas-theme");
      if (saved) document.documentElement.dataset.theme = saved;
    } catch { /* private mode */ }

    try {
      $("#currencyAffix").textContent =
        (0).toLocaleString(CFG.locale, { style: "currency", currency: CFG.currency })
          .replace(/[\d.,\s]/g, "") || CFG.currency;
    } catch { /* exotic currency */ }

    $("#movementDate").value = todayISO();

    buildPickers();
    bindEvents();
    setView("dashboard");
    refresh();

    let resizeTimer;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => { if (state.stats) renderBarChart(state.stats.monthly); }, 200);
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
