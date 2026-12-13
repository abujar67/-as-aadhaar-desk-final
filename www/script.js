(() => {
  "use strict";

  const STORAGE_KEYS = {
    ADMIN_PIN: "as_admin_pin",
    BANKS: "as_banks_list",
    BRANCHES: "as_branches_list",
    STAFF: "as_staff_list",
    CURRENT_STAFF: "as_current_staff",
    ENTRIES: "as_entries",
    AGENTS: "as_agents",
    PAYMENTS: "as_payments",
    SALARY_PAYMENTS: "as_salary_payments"
  };

  const DEFAULT_ADMIN_PIN = "02042021";
  const DEFAULT_BANKS = ["Union Bank", "UCO Bank"];
  const DEFAULT_BRANCHES = ["SURI", "MDBAZAR"];

  // ---------- Storage Helpers ----------
  function readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }
  if ((e.key === STORAGE_KEYS.SALARY_PAYMENTS || e.key === null) &&
      !document.getElementById("adminTabSalary").classList.contains("hidden")) {
    renderStaffSalaryTab();
  }

  function writeJSON(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  function initDefaults() {
    if (!localStorage.getItem(STORAGE_KEYS.ADMIN_PIN)) {
      localStorage.setItem(STORAGE_KEYS.ADMIN_PIN, DEFAULT_ADMIN_PIN);
    }
    const banks = readJSON(STORAGE_KEYS.BANKS, null);
    if (!Array.isArray(banks) || banks.length === 0) {
      writeJSON(STORAGE_KEYS.BANKS, DEFAULT_BANKS.slice());
    }
    const branches = readJSON(STORAGE_KEYS.BRANCHES, null);
    if (!Array.isArray(branches) || branches.length === 0) {
      writeJSON(STORAGE_KEYS.BRANCHES, DEFAULT_BRANCHES.slice());
    }
    if (!Array.isArray(readJSON(STORAGE_KEYS.STAFF, null))) {
      writeJSON(STORAGE_KEYS.STAFF, []);
    }
    if (!Array.isArray(readJSON(STORAGE_KEYS.ENTRIES, null))) {
      writeJSON(STORAGE_KEYS.ENTRIES, []);
    }
    if (!readJSON(STORAGE_KEYS.AGENTS, null) || typeof readJSON(STORAGE_KEYS.AGENTS, null) !== "object") {
      writeJSON(STORAGE_KEYS.AGENTS, {});
    }
    if (!Array.isArray(readJSON(STORAGE_KEYS.PAYMENTS, null))) {
      writeJSON(STORAGE_KEYS.PAYMENTS, []);
    }
    if (!Array.isArray(readJSON(STORAGE_KEYS.SALARY_PAYMENTS, null))) {
      writeJSON(STORAGE_KEYS.SALARY_PAYMENTS, []);
    }
  }

  // ---------- Utility Helpers ----------
  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function normalizeKey(str) {
    return String(str || "").trim().toLowerCase();
  }

  function formatMoney(num) {
    const n = Number(num) || 0;
    return "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }

  function todayDateKey() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function formatDateTime(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
  }

  function uid() {
    return "id_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
  }

  // ---------- Toast & Confirm Modal ----------
  let toastTimer = null;
  let adminUnlocked = false;
  function showToast(msg, type = "success") {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.className = `toast toast-${type}`;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.add("hidden");
    }, 2800);
  }

  let confirmCallback = null;
  function openConfirm(message, onConfirm) {
    document.getElementById("confirmMessage").textContent = message;
    confirmCallback = onConfirm;
    document.getElementById("confirmModal").classList.remove("hidden");
  }

  function closeConfirm() {
    confirmCallback = null;
    document.getElementById("confirmModal").classList.add("hidden");
  }

  // ---------- Core Calculations ----------
  function ensureAgentRegistered(agentName) {
    const cleanName = String(agentName || "").trim();
    if (!cleanName) return false;
    const key = normalizeKey(cleanName);
    const agents = readJSON(STORAGE_KEYS.AGENTS, {});
    if (Object.values(agents).some((agent) => agent && normalizeKey(agent.name) === key)) return false;

    agents[key] = { name: cleanName, rate: 0 };
    writeJSON(STORAGE_KEYS.AGENTS, agents);
    return true;
  }

  function getRegisteredAgentName(agentName) {
    const cleanName = String(agentName || "").trim();
    const key = normalizeKey(cleanName);
    const agents = readJSON(STORAGE_KEYS.AGENTS, {});
    const registered = Object.values(agents).find((agent) => agent && normalizeKey(agent.name) === key);
    return registered ? String(registered.name).trim() : cleanName;
  }

  function getAgentStatsMap() {
    const agents = readJSON(STORAGE_KEYS.AGENTS, {});
    const entries = readJSON(STORAGE_KEYS.ENTRIES, []);
    const payments = readJSON(STORAGE_KEYS.PAYMENTS, []);

    const stats = {};
    Object.keys(agents).forEach((key) => {
      stats[key] = {
        key,
        name: agents[key].name,
        rate: Number(agents[key].rate) || 0,
        totalEntries: 0,
        rejectedCount: 0,
        validCount: 0,
        totalAmount: 0,
        paidAmount: 0,
        dueAmount: 0,
        entries: []
      };
    });

    entries.forEach((entry) => {
      if (entry.type !== "agent") return;
      const key = normalizeKey(entry.agentName);
      if (!key) return;
      if (!stats[key]) {
        stats[key] = {
          key,
          name: entry.agentName,
          rate: 0,
          totalEntries: 0,
          rejectedCount: 0,
          validCount: 0,
          totalAmount: 0,
          paidAmount: 0,
          dueAmount: 0,
          entries: []
        };
      }
      stats[key].totalEntries += 1;
      if (entry.status === "Rejected") {
        stats[key].rejectedCount += 1;
      }
      stats[key].entries.push(entry);
    });

    payments.forEach((p) => {
      const key = p.agentKey || normalizeKey(p.agentName);
      if (!stats[key]) return;
      stats[key].paidAmount += Number(p.amount) || 0;
    });

    Object.keys(stats).forEach((key) => {
      const s = stats[key];
      s.validCount = Math.max(0, s.totalEntries - s.rejectedCount);
      s.totalAmount = s.validCount * s.rate;
      s.dueAmount = s.totalAmount - s.paidAmount;
    });

    return stats;
  }

  function getEntryAmount(entry, statsMap = getAgentStatsMap()) {
    if (entry.type === "agent") {
      if (entry.status === "Rejected") return 0;
      const agent = statsMap[normalizeKey(entry.agentName)];
      return agent ? agent.rate : 0;
    }
    if (entry.type === "bank") return Number(entry.amount) || 0;
    if (entry.type === "bgl") return Number(entry.bglAmount) || 0;
    return 0;
  }

  function dateInRange(dateKey, start, end) {
    return (!start || dateKey >= start) && (!end || dateKey <= end);
  }

  function accountingRecords(start, end) {
    const statsMap = getAgentStatsMap();
    const entries = readJSON(STORAGE_KEYS.ENTRIES, [])
      .filter((entry) => dateInRange(entry.dateKey || "", start, end));
    const payments = readJSON(STORAGE_KEYS.PAYMENTS, [])
      .filter((payment) => dateInRange(payment.dateKey || "", start, end));
    const amount = entries.reduce((sum, entry) => sum + getEntryAmount(entry, statsMap), 0);
    const paid = payments.reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0);
    return { entries, payments, amount, paid, statsMap };
  }

  function dateKeyForDate(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  function monthRange(year, month) {
    const start = `${year}-${String(month + 1).padStart(2, "0")}-01`;
    const end = dateKeyForDate(new Date(year, month + 1, 0));
    return { start, end };
  }

  function getCurrentDueTotal(statsMap = getAgentStatsMap()) {
    return Object.values(statsMap).reduce((sum, agent) => sum + Math.max(0, agent.dueAmount), 0);
  }

  function renderAccountingCard(label, value, detail = "") {
    return `<div class="accounting-card"><span class="accounting-label">${escapeHtml(label)}</span><strong>${escapeHtml(String(value))}</strong>${detail ? `<span class="accounting-detail">${escapeHtml(detail)}</span>` : ""}</div>`;
  }

  function populateAccountingPeriodSelectors() {
    const monthSelect = document.getElementById("dashboardMonth");
    const yearSelect = document.getElementById("dashboardYear");
    const now = new Date();
    const months = Array.from({ length: 12 }, (_, index) =>
      new Date(2000, index, 1).toLocaleString("en-IN", { month: "long" })
    );
    monthSelect.innerHTML = months.map((month, index) =>
      `<option value="${index}">${month}</option>`
    ).join("");
    const currentYear = now.getFullYear();
    const years = Array.from({ length: 11 }, (_, index) => currentYear - 5 + index);
    yearSelect.innerHTML = years.map((year) => `<option value="${year}">${year}</option>`).join("");
    monthSelect.value = String(now.getMonth());
    yearSelect.value = String(currentYear);
  }

  function renderDashboard() {
    const today = todayDateKey();
    const todayRecords = accountingRecords(today, today);
    const allStats = getAgentStatsMap();
    const month = Number(document.getElementById("dashboardMonth").value);
    const year = Number(document.getElementById("dashboardYear").value);
    const selectedRange = monthRange(year, month);
    const monthRecords = accountingRecords(selectedRange.start, selectedRange.end);
    const monthName = new Date(year, month, 1).toLocaleString("en-IN", { month: "long" });

    document.getElementById("dailyAccountingCards").innerHTML = [
      renderAccountingCard("Today's entries", todayRecords.entries.length),
      renderAccountingCard("Today's total amount", formatMoney(todayRecords.amount)),
      renderAccountingCard("Payments recorded today", formatMoney(todayRecords.paid)),
      renderAccountingCard("Outstanding agent due", formatMoney(getCurrentDueTotal(allStats)), "Current portfolio balance")
    ].join("");

    document.getElementById("monthlyAccountingCards").innerHTML = [
      renderAccountingCard(`${monthName} entries`, monthRecords.entries.length, String(year)),
      renderAccountingCard(`${monthName} total amount`, formatMoney(monthRecords.amount)),
      renderAccountingCard(`${monthName} payments`, formatMoney(monthRecords.paid)),
      renderAccountingCard(`${monthName} net balance`, formatMoney(monthRecords.amount - monthRecords.paid), "Work amount less payments recorded"),
      renderAccountingCard("Current outstanding due", formatMoney(getCurrentDueTotal(allStats)))
    ].join("");

    const chart = document.getElementById("dailyActivityChart");
    const days = Array.from({ length: 7 }, (_, index) => {
      const date = new Date();
      date.setDate(date.getDate() - (6 - index));
      const key = dateKeyForDate(date);
      return { key, label: date.toLocaleString("en-IN", { weekday: "short" }), ...accountingRecords(key, key) };
    });
    const max = Math.max(1, ...days.map((day) => day.amount), ...days.map((day) => day.paid));
    chart.innerHTML = days.map((day) => `
      <div class="chart-day" title="${escapeHtml(day.key)} · Work ${formatMoney(day.amount)} · Paid ${formatMoney(day.paid)}">
        <div class="chart-bars">
          <span class="chart-bar chart-work" style="height:${Math.max(3, day.amount / max * 100)}%"></span>
          <span class="chart-bar chart-paid" style="height:${Math.max(3, day.paid / max * 100)}%"></span>
        </div>
        <span>${escapeHtml(day.label)}</span>
      </div>
    `).join("") + `<div class="chart-legend"><span><i class="legend-work"></i> Work amount</span><span><i class="legend-paid"></i> Payments recorded</span></div>`;

    const previousDate = new Date(year, month - 1, 1);
    const previousRange = monthRange(previousDate.getFullYear(), previousDate.getMonth());
    const previousRecords = accountingRecords(previousRange.start, previousRange.end);
    const comparisonRows = [
      ["Work amount", monthRecords.amount, previousRecords.amount],
      ["Payments", monthRecords.paid, previousRecords.paid],
      ["Entries", monthRecords.entries.length, previousRecords.entries.length]
    ];
    document.getElementById("monthlyComparison").innerHTML = comparisonRows.map(([label, current, previous]) => {
      const scale = Math.max(1, current, previous);
      return `<div class="comparison-row"><span>${label}</span><div class="comparison-bars"><span class="comparison-current" style="width:${current / scale * 100}%"></span><span class="comparison-previous" style="width:${previous / scale * 100}%"></span></div><strong>${typeof current === "number" && label === "Entries" ? current : formatMoney(current)}</strong><small>Prev: ${label === "Entries" ? previous : formatMoney(previous)}</small></div>`;
    }).join("") + `<div class="chart-legend"><span><i class="legend-current"></i>${escapeHtml(monthName)} ${year}</span><span><i class="legend-previous"></i>${previousDate.toLocaleString("en-IN", { month: "short", year: "numeric" })}</span></div>`;
  }

  // ---------- Session & Auth ----------
  function getCurrentStaff() {
    const session = readJSON(STORAGE_KEYS.CURRENT_STAFF, null);
    if (!session) return null;

    const staff = readJSON(STORAGE_KEYS.STAFF, []).find(
      (member) => normalizeKey(member.id) === normalizeKey(session.id)
    );
    if (!staff || staff.status === "Blocked") {
      localStorage.removeItem(STORAGE_KEYS.CURRENT_STAFF);
      return null;
    }

    const current = { id: staff.id, name: staff.name, bank: staff.bank, branch: staff.branch };
    if (
      current.id !== session.id ||
      current.name !== session.name ||
      current.bank !== session.bank ||
      current.branch !== session.branch
    ) {
      writeJSON(STORAGE_KEYS.CURRENT_STAFF, current);
    }
    return current;
  }

  function updateAuthUI() {
    const current = getCurrentStaff();
    const loginSection = document.getElementById("loginSection");
    const mainApp = document.getElementById("mainApp");
    const bottomNav = document.getElementById("bottomNav");
    const logoutBtn = document.getElementById("logoutBtn");
    const badge = document.getElementById("headerStaffBadge");
    const headerBranch = document.getElementById("headerBranch");
    const syncFooter = document.getElementById("deskSyncFooter");

    if (current) {
      loginSection.classList.add("hidden");
      mainApp.classList.remove("hidden");
      bottomNav.classList.remove("hidden");
      logoutBtn.classList.remove("hidden");
      badge.classList.remove("hidden");
      badge.textContent = `${current.name} (${current.id})`;
      headerBranch.textContent = `${current.bank} - ${current.branch}`;
      syncFooter.classList.toggle(
        "hidden",
        document.querySelector(".nav-item.active")?.dataset.tab !== "entry"
      );
      refreshAllViews();
    } else {
      loginSection.classList.remove("hidden");
      mainApp.classList.add("hidden");
      bottomNav.classList.add("hidden");
      logoutBtn.classList.add("hidden");
      badge.classList.add("hidden");
      syncFooter.classList.add("hidden");
      headerBranch.textContent = "AADHAAR DATA ENTRY PORTAL";
    }
  }

  function handleLogin(e) {
    e.preventDefault();
    const staffId = document.getElementById("loginStaffId").value.trim();
    const pin = document.getElementById("loginPin").value.trim();
    const errEl = document.getElementById("loginError");
    errEl.classList.add("hidden");

    if (!staffId || !pin) {
      errEl.textContent = "Please enter both Staff ID and PIN.";
      errEl.classList.remove("hidden");
      return;
    }

    const staffList = readJSON(STORAGE_KEYS.STAFF, []);
    const matched = staffList.find((s) => normalizeKey(s.id) === normalizeKey(staffId));
    if (!matched) {
      errEl.textContent = "Staff account not found or deleted. Check your Staff ID.";
      errEl.classList.remove("hidden");
      return;
    }

    if (matched.status === "Blocked") {
      errEl.textContent = "Your account is blocked by Admin. Please contact Administrator.";
      errEl.classList.remove("hidden");
      return;
    }
    if (matched.pin !== pin) {
      errEl.textContent = "Incorrect PIN for this Staff ID.";
      errEl.classList.remove("hidden");
      return;
    }

    writeJSON(STORAGE_KEYS.CURRENT_STAFF, {
      id: matched.id,
      name: matched.name,
      bank: matched.bank,
      branch: matched.branch
    });

    document.getElementById("loginForm").reset();
    showToast(`Welcome, ${matched.name}!`);
    switchMainTab("entry");
    updateAuthUI();
  }

  function handleLogout() {
    localStorage.removeItem(STORAGE_KEYS.CURRENT_STAFF);
    adminUnlocked = false;
    document.getElementById("adminPanelModal").classList.add("hidden");
    document.getElementById("adminPinModal").classList.add("hidden");
    updateAuthUI();
    showToast("Logged out successfully.");
  }

  // ---------- Navigation ----------
  function switchMainTab(tabName) {
    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === tabName);
    });
    document.getElementById("tabDashboard").classList.toggle("hidden", tabName !== "dashboard");
    document.getElementById("tabEntry").classList.toggle("hidden", tabName !== "entry");
    document.getElementById("tabView").classList.toggle("hidden", tabName !== "view");
    document.getElementById("tabPayment").classList.toggle("hidden", tabName !== "payment");
    document.getElementById("tabDue").classList.add("hidden");
    document.getElementById("tabLedger").classList.toggle("hidden", tabName !== "ledger");
    document.getElementById("tabReports").classList.toggle("hidden", tabName !== "reports");
    document.getElementById("deskSyncFooter").classList.toggle("hidden", tabName !== "entry" || !getCurrentStaff());

    if (tabName === "dashboard") {
      renderDashboard();
    } else if (tabName === "view") {
      renderViewTab();
    } else if (tabName === "payment") {
      renderPaymentTab();
    } else if (tabName === "ledger") {
      renderLedgerTab();
    } else if (tabName === "reports") {
      renderReportsTab();
    } else {
      updateCounters();
    }
  }

  function switchEntryMode(mode) {
    document.querySelectorAll(".mode-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mode === mode);
    });
    document.getElementById("formAgentEntry").classList.toggle("hidden", mode !== "agent");
    document.getElementById("formBankEntry").classList.toggle("hidden", mode !== "bank");
    document.getElementById("formBglEntry").classList.toggle("hidden", mode !== "bgl");
  }

  function switchViewSubtab(viewName) {
    document.querySelectorAll(".subtab-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });
    document.getElementById("viewTotalPanel").classList.toggle("hidden", viewName !== "total");
    document.getElementById("viewAgentPanel").classList.toggle("hidden", viewName !== "agent");
    renderViewTab();
  }

  // ---------- Entry Tab Logic ----------
  function updateCounters() {
    const entries = readJSON(STORAGE_KEYS.ENTRIES, []);
    document.getElementById("syncedCount").textContent = "0";
    document.getElementById("unuploadedCount").textContent = entries.length;
  }

  function populateAgentDatalist() {
    const agents = readJSON(STORAGE_KEYS.AGENTS, {});
    const dl = document.getElementById("agentNameDatalist");
    const uniqueAgents = new Map();
    Object.values(agents).forEach((agent) => {
      if (!agent || !String(agent.name || "").trim()) return;
      const name = String(agent.name).trim();
      const key = normalizeKey(name);
      if (!uniqueAgents.has(key)) uniqueAgents.set(key, name);
    });
    dl.innerHTML = Array.from(uniqueAgents.values())
      .sort((a, b) => a.localeCompare(b))
      .map((name) => `<option value="${escapeHtml(name)}"></option>`)
      .join("");
  }

  function getSelectedWorkChips(containerId) {
    const chips = document.querySelectorAll(`#${containerId} .chip-btn.selected`);
    return Array.from(chips).map((c) => c.dataset.work);
  }

  function clearWorkChips(containerId) {
    document.querySelectorAll(`#${containerId} .chip-btn`).forEach((c) => {
      c.classList.remove("selected");
    });
  }

  function handleAgentEntrySubmit(e) {
    e.preventDefault();
    const staff = getCurrentStaff();
    if (!staff) return;

    const customerName = document.getElementById("agentCustomerName").value.trim();
    const workDetails = getSelectedWorkChips("agentWorkChips");
    const agentName = document.getElementById("agentNameInput").value.trim();
    const activeStatusBtn = document.querySelector("#agentStatusGroup .status-btn.active");
    const status = activeStatusBtn ? activeStatusBtn.dataset.status : "Executed";

    if (!customerName) {
      showToast("Please enter Customer Name.", "error");
      return;
    }
    if (workDetails.length === 0) {
      showToast("Please select at least one Work Detail.", "error");
      return;
    }
    if (!agentName) {
      showToast("Please enter Agent Name.", "error");
      return;
    }

    const registeredAgentName = getRegisteredAgentName(agentName);
    const now = new Date();
    const entry = {
      id: uid(),
      type: "agent",
      customerName,
      workDetails,
      agentName: registeredAgentName,
      status,
      timestamp: now.toISOString(),
      dateKey: todayDateKey(),
      staffId: staff.id,
      staffName: staff.name,
      bankName: staff.bank,
      branchName: staff.branch
    };

    const entries = readJSON(STORAGE_KEYS.ENTRIES, []);
    entries.unshift(entry);
    writeJSON(STORAGE_KEYS.ENTRIES, entries);
    ensureAgentRegistered(agentName);

    document.getElementById("formAgentEntry").reset();
    clearWorkChips("agentWorkChips");
    document.querySelectorAll("#agentStatusGroup .status-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.status === "Executed");
    });

    updateCounters();
    populateAgentDatalist();
    showToast("Agent Entry saved!");
  }

  function handleBankEntrySubmit(e) {
    e.preventDefault();
    const staff = getCurrentStaff();
    if (!staff) return;

    const customerName = document.getElementById("bankCustomerName").value.trim();
    const workDetails = getSelectedWorkChips("bankWorkChips");
    const amountRaw = document.getElementById("bankAmount").value;
    const amount = Number(amountRaw);

    if (!customerName) {
      showToast("Please enter Customer Name.", "error");
      return;
    }
    if (workDetails.length === 0) {
      showToast("Please select at least one Work Detail.", "error");
      return;
    }
    if (amountRaw === "" || Number.isNaN(amount) || amount < 0) {
      showToast("Please enter a valid Amount.", "error");
      return;
    }

    const now = new Date();
    const entry = {
      id: uid(),
      type: "bank",
      customerName,
      workDetails,
      amount,
      timestamp: now.toISOString(),
      dateKey: todayDateKey(),
      staffId: staff.id,
      staffName: staff.name,
      bankName: staff.bank,
      branchName: staff.branch
    };

    const entries = readJSON(STORAGE_KEYS.ENTRIES, []);
    entries.unshift(entry);
    writeJSON(STORAGE_KEYS.ENTRIES, entries);

    document.getElementById("formBankEntry").reset();
    clearWorkChips("bankWorkChips");
    updateCounters();
    showToast("Bank Entry saved!");
  }

  let currentBglSlipName = "";
  let currentBglSlipData = "";

  function handleBglFileChange(e) {
    const file = e.target.files && e.target.files[0];
    const preview = document.getElementById("bglSlipPreview");
    if (!file) {
      currentBglSlipName = "";
      currentBglSlipData = "";
      preview.classList.add("hidden");
      preview.textContent = "";
      return;
    }
    currentBglSlipName = file.name;
    preview.textContent = `Attached: ${file.name}`;
    preview.classList.remove("hidden");

    if (file.size <= 300 * 1024 && file.type.startsWith("image/")) {
      const reader = new FileReader();
      reader.onload = () => {
        currentBglSlipData = reader.result || "";
      };
      reader.readAsDataURL(file);
    } else {
      currentBglSlipData = "";
    }
  }

  function handleBglEntrySubmit(e) {
    e.preventDefault();
    const staff = getCurrentStaff();
    if (!staff) return;

    const bglAmountRaw = document.getElementById("bglAmount").value;
    const bglDepositRaw = document.getElementById("bglDeposit").value;
    const expensesRaw = document.getElementById("bglExpenses").value;

    const bglAmount = Number(bglAmountRaw);
    const bglDeposit = Number(bglDepositRaw);
    const expenses = Number(expensesRaw);

    if (bglAmountRaw === "" || Number.isNaN(bglAmount) || bglAmount < 0) {
      showToast("Please enter a valid BGL Amount.", "error");
      return;
    }
    if (bglDepositRaw === "" || Number.isNaN(bglDeposit) || bglDeposit < 0) {
      showToast("Please enter a valid BGL Deposit.", "error");
      return;
    }
    if (expensesRaw === "" || Number.isNaN(expenses) || expenses < 0) {
      showToast("Please enter valid Expenses.", "error");
      return;
    }

    const now = new Date();
    const entry = {
      id: uid(),
      type: "bgl",
      bglAmount,
      bglDeposit,
      expenses,
      slipName: currentBglSlipName || "No Slip Attached",
      slipData: currentBglSlipData || "",
      timestamp: now.toISOString(),
      dateKey: todayDateKey(),
      staffId: staff.id,
      staffName: staff.name,
      bankName: staff.bank,
      branchName: staff.branch
    };

    const entries = readJSON(STORAGE_KEYS.ENTRIES, []);
    entries.unshift(entry);
    try {
      writeJSON(STORAGE_KEYS.ENTRIES, entries);
    } catch (err) {
      entry.slipData = "";
      writeJSON(STORAGE_KEYS.ENTRIES, entries);
    }

    document.getElementById("formBglEntry").reset();
    currentBglSlipName = "";
    currentBglSlipData = "";
    document.getElementById("bglSlipPreview").classList.add("hidden");
    updateCounters();
    showToast("BGL Entry saved!");
  }

  // ---------- View Tab Logic ----------
  function getFilteredTotalEntries() {
    const entries = readJSON(STORAGE_KEYS.ENTRIES, []);
    const typeFilter = document.getElementById("filterEntryType").value;
    const dateFilter = document.getElementById("filterEntryDate").value;
    const search = document.getElementById("filterEntrySearch").value.trim().toLowerCase();

    return entries.filter((e) => {
      if (typeFilter !== "ALL" && e.type !== typeFilter) return false;
      if (dateFilter && e.dateKey !== dateFilter) return false;
      if (search) {
        const hay = [
          e.customerName,
          e.agentName,
          e.staffName,
          e.staffId,
          e.bankName,
          e.branchName,
          (e.workDetails || []).join(" "),
          e.status
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });
  }

  function renderEntryCardHTML(e) {
    const badgeClass =
      e.type === "agent" ? "badge-agent" : e.type === "bank" ? "badge-bank" : "badge-bgl";
    const typeLabel =
      e.type === "agent" ? "Agent Entry" : e.type === "bank" ? "Bank Entry" : "BGL Entry";

    let bodyHtml = "";
    if (e.type === "agent") {
      const stClass = e.status === "Rejected" ? "badge-rejected" : "badge-executed";
      bodyHtml = `
        <div><strong>Customer:</strong> ${escapeHtml(e.customerName)}</div>
        <div><strong>Agent:</strong> ${escapeHtml(e.agentName)} &nbsp;|&nbsp; <span class="badge ${stClass}">${escapeHtml(e.status)}</span></div>
        <div><strong>Work:</strong> ${escapeHtml((e.workDetails || []).join(", "))}</div>
      `;
    } else if (e.type === "bank") {
      bodyHtml = `
        <div><strong>Customer:</strong> ${escapeHtml(e.customerName)}</div>
        <div><strong>Work:</strong> ${escapeHtml((e.workDetails || []).join(", "))}</div>
        <div><strong>Amount:</strong> ${formatMoney(e.amount)}</div>
      `;
    } else {
      bodyHtml = `
        <div><strong>BGL Amount:</strong> ${formatMoney(e.bglAmount)} &nbsp;|&nbsp; <strong>Deposit:</strong> ${formatMoney(e.bglDeposit)}</div>
        <div><strong>Expenses:</strong> ${formatMoney(e.expenses)} &nbsp;|&nbsp; <strong>Slip:</strong> ${escapeHtml(e.slipName || "None")}</div>
      `;
    }

    return `
      <div class="entry-item">
        <div class="entry-top">
          <span class="badge ${badgeClass}">${typeLabel}</span>
          <span class="entry-meta">${escapeHtml(formatDateTime(e.timestamp))}</span>
        </div>
        <div class="entry-body">
          ${bodyHtml}
          <div class="entry-meta">By: ${escapeHtml(e.staffName)} (${escapeHtml(e.staffId)}) &bull; ${escapeHtml(e.bankName)} - ${escapeHtml(e.branchName)}</div>
        </div>
      </div>
    `;
  }

  function renderTotalView() {
    const filtered = getFilteredTotalEntries();
    const statsMap = getAgentStatsMap();
    let agentTotal = 0;
    let agentExec = 0;
    let agentRej = 0;
    let agentAmount = 0;
    let bankTotal = 0;
    let bankAmt = 0;
    let bglTotal = 0;
    let bglAmt = 0;
    let bglDep = 0;
    let bglExp = 0;

    filtered.forEach((e) => {
      if (e.type === "agent") {
        agentTotal += 1;
        if (e.status === "Rejected") agentRej += 1;
        else {
          agentExec += 1;
          agentAmount += statsMap[normalizeKey(e.agentName)]?.rate || 0;
        }
      } else if (e.type === "bank") {
        bankTotal += 1;
        bankAmt += Number(e.amount) || 0;
      } else if (e.type === "bgl") {
        bglTotal += 1;
        bglAmt += Number(e.bglAmount) || 0;
        bglDep += Number(e.bglDeposit) || 0;
        bglExp += Number(e.expenses) || 0;
      }
    });

    document.getElementById("totalSummaryCards").innerHTML = `
      <div class="summary-card"><span class="s-label">Total Records</span><span class="s-val">${filtered.length}</span></div>
      <div class="summary-card"><span class="s-label">Agent Entries (Valid / Rejected)</span><span class="s-val">${agentTotal} (${agentExec} / ${agentRej})</span></div>
      <div class="summary-card"><span class="s-label">Agent Payable Amount</span><span class="s-val">${formatMoney(agentAmount)}</span></div>
      <div class="summary-card"><span class="s-label">Bank (${bankTotal})</span><span class="s-val">${formatMoney(bankAmt)}</span></div>
      <div class="summary-card"><span class="s-label">BGL (${bglTotal}) Amt / Dep / Exp</span><span class="s-val">${formatMoney(bglAmt)} / ${formatMoney(bglDep)} / ${formatMoney(bglExp)}</span></div>
    `;

    const container = document.getElementById("totalEntriesContainer");
    if (filtered.length === 0) {
      container.innerHTML = `<div class="empty-state">No entries found for the selected filter.</div>`;
    } else {
      container.innerHTML = filtered.map(renderEntryCardHTML).join("");
    }
  }

  function renderAgentWiseView() {
    const statsMap = getAgentStatsMap();
    const filterEl = document.getElementById("viewAgentFilter");
    const prevSelected = filterEl.value || "ALL";

    const sortedAgents = Object.values(statsMap).sort((a, b) => a.name.localeCompare(b.name));
    filterEl.innerHTML = `<option value="ALL">All Agents</option>` +
      sortedAgents.map((a) => `<option value="${escapeHtml(a.key)}">${escapeHtml(a.name)}</option>`).join("");
    if (prevSelected === "ALL" || statsMap[prevSelected]) {
      filterEl.value = prevSelected;
    }

    const selectedKey = filterEl.value;
    const displayAgents = selectedKey === "ALL" ? sortedAgents : (statsMap[selectedKey] ? [statsMap[selectedKey]] : []);

    const summaryContainer = document.getElementById("agentWiseSummaryContainer");
    const entriesContainer = document.getElementById("agentWiseEntriesContainer");

    if (displayAgents.length === 0) {
      summaryContainer.innerHTML = `<div class="empty-state">No agent entries recorded yet.</div>`;
      entriesContainer.innerHTML = "";
      return;
    }

    summaryContainer.innerHTML = displayAgents
      .map((a) => `
        <div class="agent-card">
          <div class="entry-top">
            <strong>${escapeHtml(a.name)}</strong>
            <span class="badge badge-agent">Rate: ${formatMoney(a.rate)}/work</span>
          </div>
          <div class="agent-metrics">
            <div class="metric-pill"><span>Total Entries</span><strong>${a.totalEntries}</strong></div>
            <div class="metric-pill"><span>Rejected Count</span><strong>${a.rejectedCount}</strong></div>
            <div class="metric-pill"><span>Valid / Payable</span><strong>${a.validCount}</strong></div>
            <div class="metric-pill"><span>Total Amount</span><strong>${formatMoney(a.totalAmount)}</strong></div>
            <div class="metric-pill"><span>Payment Paid</span><strong>${formatMoney(a.paidAmount)}</strong></div>
            <div class="metric-pill"><span>Remaining Due</span><strong class="due-highlight">${formatMoney(a.dueAmount)}</strong></div>
          </div>
        </div>
      `)
      .join("");

    const matchingEntries = [];
    displayAgents.forEach((a) => {
      a.entries.forEach((entry) => matchingEntries.push(entry));
    });
    matchingEntries.sort((x, y) => new Date(y.timestamp) - new Date(x.timestamp));

    if (matchingEntries.length === 0) {
      entriesContainer.innerHTML = `<div class="empty-state">No work entries for this agent yet.</div>`;
    } else {
      entriesContainer.innerHTML = matchingEntries.map(renderEntryCardHTML).join("");
    }
  }

  function renderViewTab() {
    const isTotal = !document.getElementById("viewTotalPanel").classList.contains("hidden");
    if (isTotal) {
      renderTotalView();
    } else {
      renderAgentWiseView();
    }
  }

  // ---------- JPG Export for WhatsApp ----------
  function canvasToBlob(canvas, type, quality) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("The report image could not be generated."));
      }, type, quality);
    });
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || "");
        const separator = dataUrl.indexOf(",");
        if (separator < 0) reject(new Error("The report file could not be encoded."));
        else resolve(dataUrl.slice(separator + 1));
      };
      reader.onerror = () => reject(new Error("The report file could not be read."));
      reader.readAsDataURL(blob);
    });
  }

  function createPdfBlob(canvas) {
    const JsPDF = window.jspdf && window.jspdf.jsPDF;
    if (!JsPDF) throw new Error("The bundled PDF library could not be loaded.");

    const pdf = new JsPDF({ orientation: "portrait", unit: "pt", format: "a4", compress: true });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const margin = 24;
    const contentWidth = pageWidth - margin * 2;
    const scale = contentWidth / canvas.width;
    const sourcePageHeight = Math.floor((pageHeight - margin * 2) / scale);

    for (let sourceY = 0, page = 0; sourceY < canvas.height; sourceY += sourcePageHeight, page += 1) {
      const sliceHeight = Math.min(sourcePageHeight, canvas.height - sourceY);
      const pageCanvas = document.createElement("canvas");
      pageCanvas.width = canvas.width;
      pageCanvas.height = sliceHeight;
      const pageContext = pageCanvas.getContext("2d");
      if (!pageContext) throw new Error("The PDF page could not be prepared.");
      pageContext.fillStyle = "#ffffff";
      pageContext.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
      pageContext.drawImage(canvas, 0, sourceY, canvas.width, sliceHeight, 0, 0, canvas.width, sliceHeight);

      if (page > 0) pdf.addPage();
      pdf.addImage(
        pageCanvas.toDataURL("image/jpeg", 0.94),
        "JPEG",
        margin,
        margin,
        contentWidth,
        sliceHeight * scale,
        undefined,
        "FAST"
      );
    }

    return pdf.output("blob");
  }

  async function saveOrShareExport(blob, filename, title) {
    const capacitor = window.Capacitor;
    const isNative = Boolean(capacitor && typeof capacitor.isNativePlatform === "function" && capacitor.isNativePlatform());
    if (isNative) {
      const filesystem = capacitor.Plugins && capacitor.Plugins.Filesystem;
      const share = capacitor.Plugins && capacitor.Plugins.Share;
      if (!filesystem || typeof filesystem.writeFile !== "function" || !share || typeof share.share !== "function") {
        throw new Error("Capacitor Filesystem and Share plugins are unavailable in this Android app.");
      }

      const file = await filesystem.writeFile({
        path: filename,
        data: await blobToBase64(blob),
        directory: "CACHE",
        recursive: true
      });
      if (!file || !file.uri) throw new Error("The report was saved but no shareable file URI was returned.");
      await share.share({ title, text: title, url: file.uri, dialogTitle: title });
      showToast(`${title} ready to share.`);
      return;
    }

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.download = filename;
    link.href = url;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`${title} downloaded.`);
  }

  async function exportCanvas(canvas, filename, format) {
    try {
      const pdf = format === "pdf";
      const blob = pdf
        ? createPdfBlob(canvas)
        : await canvasToBlob(canvas, "image/jpeg", 0.95);
      const baseName = filename.replace(/\.jpg$/i, "");
      const exportName = `${baseName}.${pdf ? "pdf" : "jpg"}`;
      await saveOrShareExport(blob, exportName, `${pdf ? "PDF" : "JPG"} report`);
    } catch (error) {
      const detail = error && error.message ? ` ${error.message}` : "";
      showToast(`Export failed.${detail}`, "error");
    }
  }

  async function exportHtmlCanvas(element, filename, format) {
    try {
      if (typeof window.html2canvas !== "function") {
        throw new Error("The bundled report image library could not be loaded.");
      }
      const canvas = await window.html2canvas(element, {
        backgroundColor: "#ffffff",
        scale: 2,
        useCORS: false,
        allowTaint: false,
        logging: false
      });
      await exportCanvas(canvas, filename, format);
    } catch (error) {
      const detail = error && error.message ? ` ${error.message}` : "";
      showToast(`Export failed.${detail}`, "error");
    }
  }

  function drawReportHeader(ctx, width, title, subtitle) {
    ctx.fillStyle = "#003366";
    ctx.fillRect(0, 0, width, 95);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 26px sans-serif";
    ctx.fillText("AS INFOTECH - AADHAAR DESK", 24, 38);
    ctx.font = "bold 18px sans-serif";
    ctx.fillText(title, 24, 65);
    ctx.font = "13px sans-serif";
    ctx.fillStyle = "#dbeafe";
    ctx.fillText(subtitle, 24, 85);
  }

  function exportTotalEntryJpg(format = "jpg") {
    const filtered = getFilteredTotalEntries();
    const statsMap = getAgentStatsMap();
    const staff = getCurrentStaff();
    const maxRows = Math.min(filtered.length, 35);
    const width = 920;
    const height = 232 + maxRows * 34 + 60;

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);

    const branchText = staff ? `${staff.bank} - ${staff.branch} | Staff: ${staff.name}` : "AS Aadhaar Desk";
    drawReportHeader(ctx, width, "TOTAL ENTRY REPORT", `${branchText} | Generated: ${new Date().toLocaleString("en-IN")}`);

    let agentCnt = 0, agentValid = 0, agentRejected = 0, agentAmount = 0;
    let bankCnt = 0, bankAmt = 0, bglCnt = 0, bglAmt = 0, bglDep = 0, bglExp = 0;
    filtered.forEach((e) => {
      if (e.type === "agent") {
        agentCnt++;
        if (e.status === "Rejected") agentRejected++;
        else {
          agentValid++;
          agentAmount += statsMap[normalizeKey(e.agentName)]?.rate || 0;
        }
      }
      else if (e.type === "bank") { bankCnt++; bankAmt += Number(e.amount) || 0; }
      else if (e.type === "bgl") {
        bglCnt++;
        bglAmt += Number(e.bglAmount) || 0;
        bglDep += Number(e.bglDeposit) || 0;
        bglExp += Number(e.expenses) || 0;
      }
    });

    ctx.fillStyle = "#f1f5f9";
    ctx.fillRect(20, 110, width - 40, 64);
    ctx.fillStyle = "#0f172a";
    ctx.font = "bold 15px sans-serif";
    ctx.fillText(
      `Total: ${filtered.length}   |   Agent: ${agentCnt} (${agentValid} valid / ${agentRejected} rejected)   |   Payable: ${formatMoney(agentAmount)}`,
      34, 136
    );
    ctx.font = "13px sans-serif";
    ctx.fillText(
      `Bank: ${bankCnt} (${formatMoney(bankAmt)})   |   BGL: ${bglCnt} · Amount ${formatMoney(bglAmt)} · Deposit ${formatMoney(bglDep)} · Expenses ${formatMoney(bglExp)}`,
      34, 158
    );

    let y = 182;
    ctx.fillStyle = "#0055a5";
    ctx.fillRect(20, y, width - 40, 32);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 14px sans-serif";
    ctx.fillText("Type", 30, y + 21);
    ctx.fillText("Details", 125, y + 21);
    ctx.fillText("Work / Info", 450, y + 21);
    ctx.fillText("Status / Amt", 690, y + 21);
    y += 32;

    ctx.font = "13px sans-serif";
    for (let i = 0; i < maxRows; i++) {
      const e = filtered[i];
      ctx.fillStyle = i % 2 === 0 ? "#ffffff" : "#f8fafc";
      ctx.fillRect(20, y, width - 40, 34);
      ctx.strokeStyle = "#e2e8f0";
      ctx.strokeRect(20, y, width - 40, 34);

      ctx.fillStyle = "#1e293b";
      ctx.fillText(e.type.toUpperCase(), 30, y + 22);
      if (e.type === "agent") {
        ctx.fillText(`${e.customerName} (Ag: ${e.agentName})`.slice(0, 36), 125, y + 22);
        ctx.fillText((e.workDetails || []).join(",").slice(0, 26), 450, y + 22);
        ctx.fillText(e.status, 690, y + 22);
      } else if (e.type === "bank") {
        ctx.fillText(`${e.customerName}`.slice(0, 36), 125, y + 22);
        ctx.fillText((e.workDetails || []).join(",").slice(0, 26), 450, y + 22);
        ctx.fillText(formatMoney(e.amount), 690, y + 22);
      } else {
        ctx.fillText(`BGL Amt: ${formatMoney(e.bglAmount)}`, 125, y + 22);
        ctx.fillText(`Dep: ${formatMoney(e.bglDeposit)}`, 450, y + 22);
        ctx.fillText(`Exp: ${formatMoney(e.expenses)}`, 690, y + 22);
      }
      y += 34;
    }

    if (filtered.length > maxRows) {
      ctx.fillStyle = "#64748b";
      ctx.font = "italic 13px sans-serif";
      ctx.fillText(`...and ${filtered.length - maxRows} more entries.`, 24, y + 24);
    }

    exportCanvas(canvas, `AS_Total_Entry_${todayDateKey()}.jpg`, format);
  }

  function exportAgentWiseJpg(format = "jpg") {
    const statsMap = getAgentStatsMap();
    const selectedKey = document.getElementById("viewAgentFilter").value || "ALL";
    const sorted = Object.values(statsMap).sort((a, b) => a.name.localeCompare(b.name));
    const list = selectedKey === "ALL" ? sorted : (statsMap[selectedKey] ? [statsMap[selectedKey]] : []);

    if (list.length === 0) {
      showToast("No agent data to export.", "error");
      return;
    }

    const staff = getCurrentStaff();
    const width = 940;
    const height = 190 + list.length * 42 + 70;

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);

    const title = list.length === 1 ? `AGENT REPORT: ${list[0].name.toUpperCase()}` : "AGENT WISE SUMMARY REPORT";
    const sub = `${staff ? staff.bank + " - " + staff.branch : ""} | Date: ${new Date().toLocaleDateString("en-IN")}`;
    drawReportHeader(ctx, width, title, sub);

    let y = 120;
    ctx.fillStyle = "#0055a5";
    ctx.fillRect(20, y, width - 40, 36);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 14px sans-serif";
    ctx.fillText("Agent Name", 30, y + 23);
    ctx.fillText("Total", 250, y + 23);
    ctx.fillText("Rej", 325, y + 23);
    ctx.fillText("Valid", 390, y + 23);
    ctx.fillText("Rate", 465, y + 23);
    ctx.fillText("Amount", 555, y + 23);
    ctx.fillText("Paid", 685, y + 23);
    ctx.fillText("Due", 805, y + 23);
    y += 36;

    ctx.font = "14px sans-serif";
    list.forEach((a, i) => {
      ctx.fillStyle = i % 2 === 0 ? "#ffffff" : "#f8fafc";
      ctx.fillRect(20, y, width - 40, 42);
      ctx.strokeStyle = "#cbd5e1";
      ctx.strokeRect(20, y, width - 40, 42);

      ctx.fillStyle = "#0f172a";
      ctx.font = "bold 14px sans-serif";
      ctx.fillText(a.name.slice(0, 22), 30, y + 26);
      ctx.font = "14px sans-serif";
      ctx.fillText(String(a.totalEntries), 255, y + 26);
      ctx.fillText(String(a.rejectedCount), 330, y + 26);
      ctx.fillText(String(a.validCount), 395, y + 26);
      ctx.fillText(formatMoney(a.rate), 465, y + 26);
      ctx.fillText(formatMoney(a.totalAmount), 555, y + 26);
      ctx.fillText(formatMoney(a.paidAmount), 685, y + 26);
      ctx.fillStyle = a.dueAmount > 0 ? "#dc2626" : "#16a34a";
      ctx.font = "bold 14px sans-serif";
      ctx.fillText(formatMoney(a.dueAmount), 805, y + 26);
      y += 42;
    });

    const fname = list.length === 1
      ? `AS_Agent_${list[0].name.replace(/\s+/g, "_")}_${todayDateKey()}.jpg`
      : `AS_Agent_Wise_Report_${todayDateKey()}.jpg`;
    exportCanvas(canvas, fname, format);
  }

  // ---------- Payment Tab Logic ----------
  function renderPaymentSnapshot() {
    const key = document.getElementById("payAgentSelect").value;
    const box = document.getElementById("payAgentSnapshot");
    if (!key) {
      box.classList.add("hidden");
      box.innerHTML = "";
      return;
    }
    const statsMap = getAgentStatsMap();
    const s = statsMap[key];
    if (!s) {
      box.classList.add("hidden");
      return;
    }
    box.classList.remove("hidden");
    box.innerHTML = `
      <div><strong>${escapeHtml(s.name)}</strong> &bull; Rate: ${formatMoney(s.rate)}/work</div>
      <div>Total: ${s.totalEntries} | Rejected: ${s.rejectedCount} | Valid: ${s.validCount}</div>
      <div>Total Amount: <strong>${formatMoney(s.totalAmount)}</strong> | Paid: <strong>${formatMoney(s.paidAmount)}</strong></div>
      <div>Remaining Due: <strong class="due-highlight">${formatMoney(s.dueAmount)}</strong></div>
    `;
  }

  function renderPaymentTab() {
    const statsMap = getAgentStatsMap();
    const sorted = Object.values(statsMap).sort((a, b) => a.name.localeCompare(b.name));

    const select = document.getElementById("payAgentSelect");
    const prev = select.value;
    select.innerHTML = `<option value="">-- Select Agent --</option>` +
      sorted.map((a) => `<option value="${escapeHtml(a.key)}">${escapeHtml(a.name)}</option>`).join("");
    if (prev && statsMap[prev]) {
      select.value = prev;
    }
    renderPaymentSnapshot();

    const summaryEl = document.getElementById("paymentAgentsSummary");
    if (sorted.length === 0) {
      summaryEl.innerHTML = `<div class="empty-state">No agents registered yet.</div>`;
    } else {
      summaryEl.innerHTML = sorted
        .map((a) => `
          <div class="entry-item">
            <div class="entry-top">
              <strong>${escapeHtml(a.name)}</strong>
              <span class="due-highlight">Due: ${formatMoney(a.dueAmount)}</span>
            </div>
            <div class="entry-meta">
              Valid: ${a.validCount} &times; ${formatMoney(a.rate)} = ${formatMoney(a.totalAmount)} &nbsp;|&nbsp; Paid: ${formatMoney(a.paidAmount)}
            </div>
          </div>
        `)
        .join("");
    }

    const payments = readJSON(STORAGE_KEYS.PAYMENTS, []);
    const historyEl = document.getElementById("paymentHistoryList");
    if (payments.length === 0) {
      historyEl.innerHTML = `<div class="empty-state">No payments recorded yet.</div>`;
    } else {
      historyEl.innerHTML = payments
        .map((p) => `
          <div class="entry-item">
            <div class="entry-top">
              <strong>${escapeHtml(p.agentName)}</strong>
              <span class="badge badge-executed">${formatMoney(p.amount)}</span>
            </div>
            <div class="entry-meta">${escapeHtml(formatDateTime(p.timestamp))} &bull; By: ${escapeHtml(p.staffName || "-")}</div>
            ${p.note ? `<div class="entry-meta">Note: ${escapeHtml(p.note)}</div>` : ""}
          </div>
        `)
        .join("");
    }
  }

  function getAgentBranchBreakdown(statsMap = getAgentStatsMap()) {
    const entries = readJSON(STORAGE_KEYS.ENTRIES, []);
    const payments = readJSON(STORAGE_KEYS.PAYMENTS, []);
    const grouped = new Map();
    const agentEntries = new Map();
    entries.forEach((entry) => {
      const bank = entry.bankName || "Unknown bank";
      const branch = entry.branchName || "Unknown branch";
      const key = `${normalizeKey(bank)}|${normalizeKey(branch)}`;
      if (!grouped.has(key)) grouped.set(key, { bank, branch, entries: 0, amount: 0, due: 0, paid: 0 });
      const group = grouped.get(key);
      group.entries += 1;
      group.amount += getEntryAmount(entry, statsMap);
      if (entry.type === "agent" && entry.status !== "Rejected") {
        const agentKey = normalizeKey(entry.agentName);
        if (!agentEntries.has(agentKey)) agentEntries.set(agentKey, []);
        agentEntries.get(agentKey).push({ entry, group });
      }
    });

    agentEntries.forEach((agentWork, agentKey) => {
      const agentPayments = payments
        .filter((payment) => (payment.agentKey || normalizeKey(payment.agentName)) === agentKey)
        .reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0);
      agentWork.sort((a, b) => new Date(a.entry.timestamp) - new Date(b.entry.timestamp));
      let remainingPayments = agentPayments;
      agentWork.forEach(({ entry, group }) => {
        const workAmount = getEntryAmount(entry, statsMap);
        const allocated = Math.min(workAmount, remainingPayments);
        group.paid += allocated;
        group.due += workAmount - allocated;
        remainingPayments -= allocated;
      });
    });
    return Array.from(grouped.values()).sort((a, b) =>
      `${a.bank} ${a.branch}`.localeCompare(`${b.bank} ${b.branch}`)
    );
  }

  function renderDueTab() {
    const statsMap = getAgentStatsMap();
    const agents = Object.values(statsMap).sort((a, b) => a.name.localeCompare(b.name));
    const totalDue = agents.reduce((sum, agent) => sum + Math.max(0, agent.dueAmount), 0);
    const totalWork = agents.reduce((sum, agent) => sum + agent.totalAmount, 0);
    const totalPaid = agents.reduce((sum, agent) => sum + agent.paidAmount, 0);
    document.getElementById("dueTotals").innerHTML = [
      renderAccountingCard("Agent work amount", formatMoney(totalWork)),
      renderAccountingCard("Paid to agents", formatMoney(totalPaid)),
      renderAccountingCard("Outstanding due", formatMoney(totalDue)),
      renderAccountingCard("Unpaid accounts", agents.filter((agent) => agent.dueAmount > 0).length)
    ].join("");

    const search = document.getElementById("dueAgentSearch").value.trim().toLowerCase();
    const status = document.getElementById("dueStatusFilter").value;
    const filtered = agents.filter((agent) => {
      if (!agent.name.toLowerCase().includes(search)) return false;
      if (status === "unpaid" && agent.dueAmount <= 0) return false;
      if (status === "paid" && agent.dueAmount > 0) return false;
      return true;
    });
    const container = document.getElementById("dueAgentList");
    container.innerHTML = filtered.length ? filtered.map((agent) => `
      <article class="entry-item due-agent-item ${agent.dueAmount > 0 ? "has-due" : "is-paid"}">
        <div class="entry-top">
          <strong>${escapeHtml(agent.name)}</strong>
          <span class="badge ${agent.dueAmount > 0 ? "badge-rejected" : "badge-executed"}">${agent.dueAmount > 0 ? "Outstanding" : "Fully paid"}</span>
        </div>
        <div class="agent-metrics">
          <div class="metric-pill"><span>Work amount</span><strong>${formatMoney(agent.totalAmount)}</strong></div>
          <div class="metric-pill"><span>Payments</span><strong>${formatMoney(agent.paidAmount)}</strong></div>
          <div class="metric-pill"><span>Remaining due</span><strong class="${agent.dueAmount > 0 ? "due-highlight" : ""}">${formatMoney(Math.max(0, agent.dueAmount))}</strong></div>
          <div class="metric-pill"><span>Valid work</span><strong>${agent.validCount}</strong></div>
        </div>
        <div class="report-actions"><button type="button" class="btn btn-outline btn-xs" data-ledger-agent="${escapeHtml(agent.key)}">Open ledger</button></div>
      </article>
    `).join("") : `<div class="empty-state">No accounts match this filter.</div>`;

    const branchContainer = document.getElementById("bankBranchDueList");
    const branchGroups = getAgentBranchBreakdown(statsMap);
    branchContainer.innerHTML = branchGroups.length ? branchGroups.map((group) => `
      <div class="entry-item">
        <div class="entry-top"><strong>${escapeHtml(group.bank)} · ${escapeHtml(group.branch)}</strong><span>${group.entries} entries</span></div>
        <div class="agent-metrics">
          <div class="metric-pill"><span>Work amount</span><strong>${formatMoney(group.amount)}</strong></div>
          <div class="metric-pill"><span>Agent due (oldest work first)</span><strong class="${group.due > 0 ? "due-highlight" : ""}">${formatMoney(group.due)}</strong></div>
        </div>
      </div>
    `).join("") : `<div class="empty-state">No bank or branch entries recorded yet.</div>`;
  }

  function renderLedgerAgentOptions() {
    const select = document.getElementById("ledgerAgentSelect");
    const previous = select.value;
    const search = document.getElementById("ledgerAgentSearch").value.trim().toLowerCase();
    const agents = Object.values(getAgentStatsMap())
      .filter((agent) => agent.name.toLowerCase().includes(search))
      .sort((a, b) => a.name.localeCompare(b.name));
    select.innerHTML = `<option value="">Select an agent</option>` +
      agents.map((agent) => `<option value="${escapeHtml(agent.key)}">${escapeHtml(agent.name)}</option>`).join("");
    if (agents.some((agent) => agent.key === previous)) select.value = previous;
    return select.value;
  }

  function renderLedgerTab() {
    const selectedKey = renderLedgerAgentOptions();
    const summary = document.getElementById("ledgerSummary");
    const transactions = document.getElementById("ledgerTransactions");
    if (!selectedKey) {
      summary.innerHTML = "";
      transactions.innerHTML = `<div class="empty-state">Search for and select an agent to view their ledger.</div>`;
      return;
    }

    const stats = getAgentStatsMap()[selectedKey];
    if (!stats) {
      summary.innerHTML = "";
      transactions.innerHTML = `<div class="empty-state">This agent has no account data.</div>`;
      return;
    }
    summary.innerHTML = `<div class="accounting-cards ledger-summary">
      ${renderAccountingCard("Total work amount", formatMoney(stats.totalAmount))}
      ${renderAccountingCard("Total paid", formatMoney(stats.paidAmount))}
      ${renderAccountingCard("Remaining due", formatMoney(Math.max(0, stats.dueAmount)))}
    </div>`;

    const items = [
      ...stats.entries.map((entry) => ({
        timestamp: entry.timestamp,
        dateKey: entry.dateKey,
        label: entry.status === "Rejected" ? "Rejected work (not payable)" : "Work entry",
        detail: `${entry.customerName || "Customer"} · ${(entry.workDetails || []).join(", ")} · ${entry.bankName || "Unknown bank"} / ${entry.branchName || "Unknown branch"}`,
        amount: getEntryAmount(entry, getAgentStatsMap()),
        kind: "work"
      })),
      ...readJSON(STORAGE_KEYS.PAYMENTS, [])
        .filter((payment) => (payment.agentKey || normalizeKey(payment.agentName)) === selectedKey)
        .map((payment) => ({
          timestamp: payment.timestamp,
          dateKey: payment.dateKey,
          label: "Payment recorded",
          detail: [payment.note, payment.staffName ? `By ${payment.staffName}` : ""].filter(Boolean).join(" · "),
          amount: -(Number(payment.amount) || 0),
          kind: "payment"
        }))
    ].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

    let balance = 0;
    transactions.innerHTML = items.length ? items.map((item) => {
      balance += item.amount;
      return `<div class="entry-item ledger-transaction">
        <div class="entry-top"><strong>${escapeHtml(item.label)}</strong><span class="${item.amount < 0 ? "ledger-credit" : item.kind === "work" ? "ledger-debit" : ""}">${item.amount < 0 ? "−" : item.amount > 0 ? "+" : ""}${formatMoney(Math.abs(item.amount))}</span></div>
        <div class="entry-meta">${escapeHtml(item.dateKey || formatDateTime(item.timestamp))}${item.timestamp ? ` · ${escapeHtml(formatDateTime(item.timestamp))}` : ""}</div>
        <div class="entry-meta">${escapeHtml(item.detail || "—")}</div>
        <div class="ledger-running">Balance: ${formatMoney(balance)}</div>
      </div>`;
    }).join("") : `<div class="empty-state">No work or payments recorded for this agent yet.</div>`;
  }

  function getReportData() {
    const start = document.getElementById("reportStartDate").value;
    const end = document.getElementById("reportEndDate").value;
    if (start && end && start > end) {
      showToast("The start date must be on or before the end date.", "error");
      return null;
    }
    const records = accountingRecords(start, end);
    const groupBy = document.getElementById("reportGroupBy").value;
    const groups = new Map();
    const groupFor = (entry) => {
      if (groupBy === "agent") return entry.agentName || "Non-agent entry";
      if (groupBy === "bankBranch") return `${entry.bankName || "Unknown bank"} · ${entry.branchName || "Unknown branch"}`;
      if (groupBy === "monthly") return (entry.dateKey || "").slice(0, 7) || "Unknown date";
      return entry.dateKey || "Unknown date";
    };
    const ensureGroup = (key) => {
      if (!groups.has(key)) groups.set(key, { label: key, entries: 0, amount: 0, paid: 0 });
      return groups.get(key);
    };
    records.entries.forEach((entry) => {
      const group = ensureGroup(groupFor(entry));
      group.entries += 1;
      group.amount += getEntryAmount(entry, records.statsMap);
    });
    records.payments.forEach((payment) => {
      const key = groupBy === "agent"
        ? payment.agentName || "Unknown agent"
        : groupBy === "bankBranch"
          ? `${payment.bankName || "Payment location not recorded"} · ${payment.branchName || "Unassigned"}`
          : groupBy === "monthly"
            ? (payment.dateKey || "").slice(0, 7) || "Unknown date"
            : payment.dateKey || "Unknown date";
      ensureGroup(key).paid += Number(payment.amount) || 0;
    });
    return { ...records, groups: Array.from(groups.values()).sort((a, b) => a.label.localeCompare(b.label)), start, end, groupBy };
  }

  function renderReportsTab() {
    const data = getReportData();
    if (!data) return;
    document.getElementById("reportSummaryCards").innerHTML = [
      renderAccountingCard("Entries", data.entries.length),
      renderAccountingCard("Work amount", formatMoney(data.amount)),
      renderAccountingCard("Payments recorded", formatMoney(data.paid)),
      renderAccountingCard("Current agent due", formatMoney(getCurrentDueTotal(data.statsMap)))
    ].join("");
    const container = document.getElementById("reportResults");
    container.innerHTML = data.groups.length ? data.groups.map((group) => `
      <div class="entry-item">
        <div class="entry-top"><strong>${escapeHtml(group.label)}</strong><span>${group.entries} entries</span></div>
        <div class="agent-metrics">
          <div class="metric-pill"><span>Work amount</span><strong>${formatMoney(group.amount)}</strong></div>
          <div class="metric-pill"><span>Payments recorded</span><strong>${formatMoney(group.paid)}</strong></div>
          <div class="metric-pill"><span>Period net</span><strong class="${group.amount - group.paid > 0 ? "due-highlight" : ""}">${formatMoney(group.amount - group.paid)}</strong></div>
        </div>
      </div>
    `).join("") : `<div class="empty-state">No entries or payments in the selected date range.</div>`;
  }

  function downloadCsv(filename, rows) {
    const csv = rows.map((row) => row.map((value) =>
      `"${String(value ?? "").replace(/"/g, '""')}"`
    ).join(",")).join("\r\n");
    const blob = new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast("Excel-compatible CSV downloaded.");
  }

  function exportReportCsv() {
    const data = getReportData();
    if (!data) return;
    const rows = [
      ["Group", "Entries", "Work amount (INR)", "Payments recorded (INR)", "Period net (INR)"],
      ...data.groups.map((group) => [group.label, group.entries, group.amount, group.paid, group.amount - group.paid]),
      ["TOTAL", data.entries.length, data.amount, data.paid, data.amount - data.paid]
    ];
    downloadCsv(`AS_Accounting_Report_${data.start || "all"}_${data.end || "all"}.csv`, rows);
  }

  function exportLedgerCsv() {
    const key = document.getElementById("ledgerAgentSelect").value;
    const stats = getAgentStatsMap()[key];
    if (!stats) {
      showToast("Select an agent before exporting the ledger.", "error");
      return;
    }
    const rows = [["Date", "Transaction", "Details", "Debit (INR)", "Credit (INR)", "Running balance (INR)"]];
    const items = [
      ...stats.entries.map((entry) => ({
        date: entry.dateKey || "",
        timestamp: entry.timestamp,
        label: entry.status === "Rejected" ? "Rejected work" : "Work entry",
        details: `${entry.customerName || ""} ${(entry.workDetails || []).join(" ")}`.trim(),
        debit: getEntryAmount(entry),
        credit: 0
      })),
      ...readJSON(STORAGE_KEYS.PAYMENTS, [])
        .filter((payment) => (payment.agentKey || normalizeKey(payment.agentName)) === key)
        .map((payment) => ({
          date: payment.dateKey || "",
          timestamp: payment.timestamp,
          label: "Payment",
          details: payment.note || "",
          debit: 0,
          credit: Number(payment.amount) || 0
        }))
    ].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
    let balance = 0;
    items.forEach((item) => {
      balance += item.debit - item.credit;
      rows.push([item.date, item.label, item.details, item.debit, item.credit, balance]);
    });
    downloadCsv(`AS_Ledger_${stats.name.replace(/[^a-z0-9_-]+/gi, "_")}_${todayDateKey()}.csv`, rows);
  }

  function printAccountingView(view) {
    document.body.dataset.printView = view;
    window.print();
    window.setTimeout(() => delete document.body.dataset.printView, 1000);
  }

  function handlePaymentSubmit(e) {
    e.preventDefault();
    const staff = getCurrentStaff();
    if (!staff) return;

    const agentKey = document.getElementById("payAgentSelect").value;
    const amountRaw = document.getElementById("payAmount").value;
    const amount = Number(amountRaw);
    const note = document.getElementById("payNote").value.trim();

    if (!agentKey) {
      showToast("Please select an Agent.", "error");
      return;
    }
    if (amountRaw === "" || Number.isNaN(amount) || amount <= 0) {
      showToast("Please enter a valid payment amount (> 0).", "error");
      return;
    }

    const agents = readJSON(STORAGE_KEYS.AGENTS, {});
    const agentName = agents[agentKey] ? agents[agentKey].name : agentKey;

    const payments = readJSON(STORAGE_KEYS.PAYMENTS, []);
    payments.unshift({
      id: uid(),
      agentKey,
      agentName,
      amount,
      note,
      timestamp: new Date().toISOString(),
      dateKey: todayDateKey(),
      staffId: staff.id,
      staffName: staff.name,
      bankName: staff.bank,
      branchName: staff.branch
    });
    writeJSON(STORAGE_KEYS.PAYMENTS, payments);

    document.getElementById("payAmount").value = "";
    document.getElementById("payNote").value = "";
    refreshAllViews();
    showToast("Payment recorded!");
  }

  // ---------- Admin Panel Logic ----------
  function populateBankBranchSelects() {
    const banks = readJSON(STORAGE_KEYS.BANKS, DEFAULT_BANKS);
    const branches = readJSON(STORAGE_KEYS.BRANCHES, DEFAULT_BRANCHES);

    const bankSel = document.getElementById("staffBankSelect");
    const branchSel = document.getElementById("staffBranchSelect");
    const prevBank = bankSel.value;
    const prevBranch = branchSel.value;

    bankSel.innerHTML = banks.map((b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join("");
    branchSel.innerHTML = branches.map((b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join("");

    if (prevBank && banks.includes(prevBank)) bankSel.value = prevBank;
    if (prevBranch && branches.includes(prevBranch)) branchSel.value = prevBranch;
  }

  function addBankName(name) {
    const clean = String(name || "").trim();
    if (!clean) {
      showToast("Enter a bank name.", "error");
      return false;
    }
    const banks = readJSON(STORAGE_KEYS.BANKS, DEFAULT_BANKS);
    if (banks.some((b) => normalizeKey(b) === normalizeKey(clean))) {
      showToast("Bank already exists.", "error");
      return false;
    }
    banks.push(clean);
    writeJSON(STORAGE_KEYS.BANKS, banks);
    populateBankBranchSelects();
    document.getElementById("staffBankSelect").value = clean;
    renderAdminBanksTab();
    showToast(`Added bank: ${clean}`);
    return true;
  }

  function addBranchName(name) {
    const clean = String(name || "").trim();
    if (!clean) {
      showToast("Enter a branch name.", "error");
      return false;
    }
    const branches = readJSON(STORAGE_KEYS.BRANCHES, DEFAULT_BRANCHES);
    if (branches.some((b) => normalizeKey(b) === normalizeKey(clean))) {
      showToast("Branch already exists.", "error");
      return false;
    }
    branches.push(clean);
    writeJSON(STORAGE_KEYS.BRANCHES, branches);
    populateBankBranchSelects();
    document.getElementById("staffBranchSelect").value = clean;
    renderAdminBanksTab();
    showToast(`Added branch: ${clean}`);
    return true;
  }

  function renderAdminBanksTab() {
    const banks = readJSON(STORAGE_KEYS.BANKS, DEFAULT_BANKS);
    const branches = readJSON(STORAGE_KEYS.BRANCHES, DEFAULT_BRANCHES);

    document.getElementById("adminBankList").innerHTML = banks
      .map((b, idx) => `<span class="tag-chip">${escapeHtml(b)} <button type="button" data-del-bank="${idx}" title="Remove">&times;</button></span>`)
      .join("");

    document.getElementById("adminBranchList").innerHTML = branches
      .map((b, idx) => `<span class="tag-chip">${escapeHtml(b)} <button type="button" data-del-branch="${idx}" title="Remove">&times;</button></span>`)
      .join("");
  }

  function resetStaffForm() {
    document.getElementById("adminStaffForm").reset();
    document.getElementById("editStaffOriginalId").value = "";
    document.getElementById("staffFormHeading").textContent = "Add New Staff";
    document.getElementById("saveStaffBtn").textContent = "Add Staff";
    document.getElementById("cancelEditStaffBtn").classList.add("hidden");
    document.getElementById("staffStatusSelect").value = "Active";
    document.getElementById("adminStaffError").classList.add("hidden");
  }

  function renderStaffSalaryTab() {
    const staffList = readJSON(STORAGE_KEYS.STAFF, []);
    const staffSelect = document.getElementById("salaryStaffSelect");
    const selectedId = staffSelect.value;
    staffSelect.innerHTML = `<option value="">-- Select Staff --</option>` +
      staffList.map((staff) =>
        `<option value="${escapeHtml(staff.id)}">${escapeHtml(staff.name)} (${escapeHtml(staff.id)})</option>`
      ).join("");
    if (staffList.some((staff) => staff.id === selectedId)) {
      staffSelect.value = selectedId;
    } else if (staffList.length > 0) {
      staffSelect.value = staffList[0].id;
    }

    const monthInput = document.getElementById("salaryMonth");
    if (!monthInput.value) monthInput.value = todayDateKey().slice(0, 7);
    const monthKey = monthInput.value;
    const selectedStaff = staffList.find((staff) => normalizeKey(staff.id) === normalizeKey(staffSelect.value));
    const allSalaryPayments = readJSON(STORAGE_KEYS.SALARY_PAYMENTS, []);
    const summaryList = document.getElementById("salaryStaffSummaryList");
    summaryList.innerHTML = staffList.length ? staffList.map((staff) => {
      const staffPayments = allSalaryPayments.filter((payment) =>
        normalizeKey(payment.staffId) === normalizeKey(staff.id) &&
        (payment.monthKey || String(payment.dateKey || "").slice(0, 7)) === monthKey
      );
      const salary = Number(staff.salaryMonthly) || 0;
      const paid = staffPayments.reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0);
      return `
        <div class="admin-item salary-overview-item">
          <div class="entry-top">
            <strong>${escapeHtml(staff.name)} (${escapeHtml(staff.id)})</strong>
            <button type="button" class="btn btn-outline btn-xs" data-salary-staff="${escapeHtml(staff.id)}">Manage</button>
          </div>
          <div class="salary-overview-grid">
            <div><span>Base Monthly Salary</span><strong>${formatMoney(salary)}</strong></div>
            <div><span>Salary Paid / Advances</span><strong>${formatMoney(paid)}</strong></div>
            <div><span>Remaining Salary Due</span><strong>${formatMoney(salary - paid)}</strong></div>
          </div>
        </div>
      `;
    }).join("") : `<div class="empty-state">No staff members added yet.</div>`;

    const salaryInput = document.getElementById("staffMonthlySalary");
    const paymentDate = document.getElementById("salaryPaymentDate");
    if (!paymentDate.value) paymentDate.value = todayDateKey();
    salaryInput.value = selectedStaff && Number(selectedStaff.salaryMonthly) > 0
      ? String(Number(selectedStaff.salaryMonthly))
      : selectedStaff && selectedStaff.salaryMonthly === 0 ? "0" : "";

    const buttons = [
      document.getElementById("saveStaffSalaryBtn"),
      document.querySelector("#salaryPaymentForm button[type='submit']"),
      document.getElementById("downloadSalaryJpgBtn"),
      document.getElementById("downloadSalaryPdfBtn")
    ];
    buttons.forEach((button) => { button.disabled = !selectedStaff; });

    const capture = document.getElementById("salarySlipCapture");
    if (!selectedStaff) {
      capture.innerHTML = `<div class="empty-state">Create a staff account to manage salary details.</div>`;
      return;
    }

    const salaryPayments = allSalaryPayments
      .filter((payment) =>
        normalizeKey(payment.staffId) === normalizeKey(selectedStaff.id) &&
        (payment.monthKey || String(payment.dateKey || "").slice(0, 7)) === monthKey
      )
      .sort((a, b) => String(b.timestamp || "").localeCompare(String(a.timestamp || "")));
    const totalPaid = salaryPayments.reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0);
    const monthlySalary = Number(selectedStaff.salaryMonthly) || 0;
    const remainingDue = monthlySalary - totalPaid;

    capture.innerHTML = `
      <header class="salary-slip-header">
        <div><span class="eyebrow">AS INFOTECH · AADHAAR DESK</span><h3>STAFF SALARY STATEMENT</h3></div>
        <strong>${escapeHtml(monthKey)}</strong>
      </header>
      <div class="salary-slip-staff">
        <strong>${escapeHtml(selectedStaff.name)}</strong>
        <span>Staff ID: ${escapeHtml(selectedStaff.id)}</span>
        <span>${escapeHtml(selectedStaff.bank)} · ${escapeHtml(selectedStaff.branch)}</span>
      </div>
      <div class="salary-slip-totals">
        <div><span>Base Monthly Salary</span><strong>${formatMoney(monthlySalary)}</strong></div>
        <div><span>Salary Paid / Advances</span><strong>${formatMoney(totalPaid)}</strong></div>
        <div><span>Remaining Salary Due</span><strong>${formatMoney(remainingDue)}</strong></div>
      </div>
      <h4>Payments &amp; Advances · ${escapeHtml(monthKey)}</h4>
      ${salaryPayments.length ? `<div class="salary-slip-ledger">
        <div class="salary-slip-ledger-row salary-slip-ledger-heading"><strong>Date</strong><strong>Mode / Note</strong><strong>Amount</strong></div>
        ${salaryPayments.map((payment) => `
          <div class="salary-slip-ledger-row">
            <span>${escapeHtml(payment.dateKey || "-")}</span>
            <span>${escapeHtml(payment.paymentMode || "Other")}${payment.note ? ` · ${escapeHtml(payment.note)}` : ""}<small>Recorded ${escapeHtml(formatDateTime(payment.timestamp))}</small></span>
            <strong>${formatMoney(payment.amount)}</strong>
          </div>
        `).join("")}
      </div>` : `<p class="salary-slip-empty">No salary payments or advances recorded for this month.</p>`}
      <footer>Generated ${escapeHtml(new Date().toLocaleString("en-IN"))}</footer>
    `;
  }

  function handleStaffSalarySave() {
    if (!adminUnlocked) {
      showToast("Unlock Admin before changing salary rates.", "error");
      return;
    }
    const staffId = document.getElementById("salaryStaffSelect").value;
    const rawSalary = document.getElementById("staffMonthlySalary").value;
    const salary = Number(rawSalary);
    if (!staffId || rawSalary === "" || !Number.isFinite(salary) || salary < 0) {
      showToast("Select a staff member and enter a valid monthly salary (0 or more).", "error");
      return;
    }

    const staffList = readJSON(STORAGE_KEYS.STAFF, []);
    const staff = staffList.find((member) => normalizeKey(member.id) === normalizeKey(staffId));
    if (!staff) {
      showToast("That staff account no longer exists.", "error");
      renderStaffSalaryTab();
      return;
    }
    staff.salaryMonthly = salary;
    try {
      writeJSON(STORAGE_KEYS.STAFF, staffList);
    } catch (error) {
      showToast(`Could not save the salary rate: ${error && error.message ? error.message : String(error)}`, "error");
      return;
    }
    renderAdminStaffList();
    renderStaffSalaryTab();
    showToast(`Monthly salary updated for ${staff.name}.`);
  }

  function handleStaffSalaryPaymentSubmit(event) {
    event.preventDefault();
    if (!adminUnlocked) {
      showToast("Unlock Admin before recording salary payments.", "error");
      return;
    }

    const staffId = document.getElementById("salaryStaffSelect").value;
    const amountRaw = document.getElementById("salaryPaymentAmount").value;
    const amount = Number(amountRaw);
    const dateKey = document.getElementById("salaryPaymentDate").value;
    const paymentMode = document.getElementById("salaryPaymentMode").value;
    const note = document.getElementById("salaryPaymentNote").value.trim();
    if (!staffId || amountRaw === "" || !Number.isFinite(amount) || amount <= 0 || !dateKey || !paymentMode) {
      showToast("Select a staff member and enter a valid amount, date, and payment mode.", "error");
      return;
    }

    const staff = readJSON(STORAGE_KEYS.STAFF, [])
      .find((member) => normalizeKey(member.id) === normalizeKey(staffId));
    if (!staff) {
      showToast("That staff account no longer exists.", "error");
      renderStaffSalaryTab();
      return;
    }

    const payments = readJSON(STORAGE_KEYS.SALARY_PAYMENTS, []);
    payments.unshift({
      id: uid(),
      staffId: staff.id,
      staffName: staff.name,
      amount,
      dateKey,
      monthKey: dateKey.slice(0, 7),
      paymentMode,
      note,
      timestamp: new Date().toISOString()
    });
    try {
      writeJSON(STORAGE_KEYS.SALARY_PAYMENTS, payments);
    } catch (error) {
      showToast(`Could not save the salary payment: ${error && error.message ? error.message : String(error)}`, "error");
      return;
    }
    document.getElementById("salaryPaymentAmount").value = "";
    document.getElementById("salaryPaymentNote").value = "";
    renderStaffSalaryTab();
    showToast(`Salary payment recorded for ${staff.name}.`);
  }

  function exportStaffSalary(format) {
    if (!adminUnlocked) {
      showToast("Unlock Admin before exporting staff salary details.", "error");
      return;
    }
    const staff = readJSON(STORAGE_KEYS.STAFF, []).find(
      (member) => normalizeKey(member.id) === normalizeKey(document.getElementById("salaryStaffSelect").value)
    );
    if (!staff) {
      showToast("Select an existing staff member before exporting.", "error");
      return;
    }
    const monthKey = document.getElementById("salaryMonth").value;
    const safeStaffId = staff.id.replace(/[^a-z0-9_-]/gi, "_");
    exportHtmlCanvas(
      document.getElementById("salarySlipCapture"),
      `AS_Staff_Salary_${safeStaffId}_${monthKey}.jpg`,
      format
    );
  }

  function renderAdminStaffList() {
    const staffList = readJSON(STORAGE_KEYS.STAFF, []);
    const container = document.getElementById("adminStaffList");
    if (staffList.length === 0) {
      container.innerHTML = `<div class="empty-state">No staff members added yet.</div>`;
      return;
    }

    container.innerHTML = staffList
      .map((s) => {
        const isBlocked = s.status === "Blocked";
        const badgeClass = isBlocked ? "badge-blocked" : "badge-active";
        return `
          <div class="admin-item">
            <div class="entry-top">
              <strong>${escapeHtml(s.name)} (${escapeHtml(s.id)})</strong>
              <span class="badge ${badgeClass}">${escapeHtml(s.status)}</span>
            </div>
            <div class="entry-meta">Bank: ${escapeHtml(s.bank)} &bull; Branch: ${escapeHtml(s.branch)}</div>
            <div class="entry-meta">Monthly salary: ${formatMoney(s.salaryMonthly)}</div>
            <div class="admin-item-actions">
              <button type="button" class="btn btn-outline btn-xs" data-edit-staff="${escapeHtml(s.id)}">Edit</button>
              <button type="button" class="btn ${isBlocked ? "btn-success" : "btn-warning"} btn-xs" data-toggle-staff="${escapeHtml(s.id)}">${isBlocked ? "Unblock" : "Block"}</button>
              <button type="button" class="btn btn-danger btn-xs" data-del-staff="${escapeHtml(s.id)}">Delete</button>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function handleAdminStaffSubmit(e) {
    e.preventDefault();
    const errEl = document.getElementById("adminStaffError");
    errEl.classList.add("hidden");

    const originalId = document.getElementById("editStaffOriginalId").value.trim();
    const name = document.getElementById("staffNameInput").value.trim();
    const id = document.getElementById("staffIdInput").value.trim();
    const bank = document.getElementById("staffBankSelect").value.trim();
    const branch = document.getElementById("staffBranchSelect").value.trim();
    const pin = document.getElementById("staffPinInput").value.trim();
    const status = document.getElementById("staffStatusSelect").value || "Active";

    if (!name || !id || !bank || !branch || !pin) {
      errEl.textContent = "All required staff fields (Name, Staff ID, Bank, Branch, PIN) must be filled.";
      errEl.classList.remove("hidden");
      return;
    }

    const currentBeforeSave = getCurrentStaff();
    const staffList = readJSON(STORAGE_KEYS.STAFF, []);
    const originalIndex = originalId
      ? staffList.findIndex((s) => normalizeKey(s.id) === normalizeKey(originalId))
      : -1;
    if (originalId && originalIndex === -1) {
      errEl.textContent = "This staff account no longer exists. Refresh the staff list and try again.";
      errEl.classList.remove("hidden");
      return;
    }
    const duplicate = staffList.some(
      (s, index) => index !== originalIndex && normalizeKey(s.id) === normalizeKey(id)
    );
    if (duplicate) {
      errEl.textContent = `Staff ID "${id}" already exists. Please use a unique Staff ID.`;
      errEl.classList.remove("hidden");
      return;
    }

    if (originalId) {
      staffList[originalIndex] = { ...staffList[originalIndex], name, id, bank, branch, pin, status };
      writeJSON(STORAGE_KEYS.STAFF, staffList);

      if (currentBeforeSave && normalizeKey(currentBeforeSave.id) === normalizeKey(originalId)) {
        if (status === "Blocked") {
          localStorage.removeItem(STORAGE_KEYS.CURRENT_STAFF);
        } else {
          writeJSON(STORAGE_KEYS.CURRENT_STAFF, { id, name, bank, branch });
        }
        updateAuthUI();
      }
      showToast("Staff updated successfully!");
    } else {
      staffList.push({
        name,
        id,
        bank,
        branch,
        pin,
        status: status || "Active",
        createdAt: new Date().toISOString()
      });
      writeJSON(STORAGE_KEYS.STAFF, staffList);
      showToast("New staff created!");
    }

    resetStaffForm();
    renderAdminStaffList();
  }

  function renderAdminAgentRatesTab() {
    const statsMap = getAgentStatsMap();
    const sorted = Object.values(statsMap).sort((a, b) => a.name.localeCompare(b.name));
    const container = document.getElementById("adminAgentRatesList");

    if (sorted.length === 0) {
      container.innerHTML = `<div class="empty-state">No agents yet. Agents appear automatically when staff submit Agent Entries.</div>`;
      return;
    }

    container.innerHTML = sorted
      .map((a) => `
        <div class="admin-item">
          <div class="entry-top">
            <strong>${escapeHtml(a.name)}</strong>
            <span class="entry-meta">Total: ${a.totalEntries} | Rej: ${a.rejectedCount} | Valid: ${a.validCount}</span>
          </div>
          <div class="rate-row">
            <label>Rate (&#8377;):</label>
            <input type="number" min="0" step="0.01" value="${a.rate}" data-rate-input="${escapeHtml(a.key)}" />
            <button type="button" class="btn btn-primary btn-xs" data-save-rate="${escapeHtml(a.key)}">Save Rate</button>
          </div>
        </div>
      `)
      .join("");
  }

  function switchAdminTab(tabName) {
    document.querySelectorAll(".admin-tab-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.admintab === tabName);
    });
    document.getElementById("adminTabStaff").classList.toggle("hidden", tabName !== "staff");
    document.getElementById("adminTabSalary").classList.toggle("hidden", tabName !== "salary");
    document.getElementById("adminTabBanks").classList.toggle("hidden", tabName !== "banks");
    document.getElementById("adminTabRates").classList.toggle("hidden", tabName !== "rates");

    if (tabName === "staff") {
      populateBankBranchSelects();
      renderAdminStaffList();
    } else if (tabName === "banks") {
      renderAdminBanksTab();
    } else if (tabName === "salary") {
      renderStaffSalaryTab();
    } else if (tabName === "rates") {
      renderAdminAgentRatesTab();
    }
  }

  function openAdminPinModal() {
    document.getElementById("adminPinError").classList.add("hidden");
    document.getElementById("adminPinInput").value = "";
    document.getElementById("adminPinModal").classList.remove("hidden");
    document.getElementById("adminPinInput").focus();
  }

  function handleAdminPinSubmit(e) {
    e.preventDefault();
    const entered = document.getElementById("adminPinInput").value.trim();
    const storedPin = localStorage.getItem(STORAGE_KEYS.ADMIN_PIN) || DEFAULT_ADMIN_PIN;
    const errEl = document.getElementById("adminPinError");

    if (entered !== storedPin) {
      errEl.textContent = "Incorrect Admin PIN.";
      errEl.classList.remove("hidden");
      return;
    }

    document.getElementById("adminPinModal").classList.add("hidden");
    document.getElementById("adminPanelModal").classList.remove("hidden");
    adminUnlocked = true;
    switchAdminTab("staff");
  }

  function refreshAllViews() {
    updateCounters();
    populateAgentDatalist();
    renderViewTab();
    renderPaymentTab();
    renderDashboard();
    renderDueTab();
    renderLedgerTab();
    renderReportsTab();
  }

  // ---------- Event Wiring ----------
  document.addEventListener("DOMContentLoaded", () => {
    initDefaults();
    populateBankBranchSelects();
    populateAccountingPeriodSelectors();
    document.querySelectorAll(".nav-item").forEach((btn) => btn.classList.toggle("active", btn.dataset.tab === "entry"));
    updateAuthUI();

    document.getElementById("loginForm").addEventListener("submit", handleLogin);
    document.getElementById("logoutBtn").addEventListener("click", handleLogout);
    document.getElementById("syncNowBtn").addEventListener("click", () => {
      showToast("External sync is not configured. Entries remain saved on this device.");
    });

    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.addEventListener("click", () => switchMainTab(btn.dataset.tab));
    });

    document.querySelectorAll(".mode-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchEntryMode(btn.dataset.mode));
    });

    document.querySelectorAll(".chips-group .chip-btn").forEach((chip) => {
      chip.addEventListener("click", () => chip.classList.toggle("selected"));
    });

    document.querySelectorAll("#agentStatusGroup .status-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#agentStatusGroup .status-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
      });
    });

    document.getElementById("formAgentEntry").addEventListener("submit", handleAgentEntrySubmit);
    document.getElementById("formBankEntry").addEventListener("submit", handleBankEntrySubmit);
    document.getElementById("bglSlipFile").addEventListener("change", handleBglFileChange);
    document.getElementById("formBglEntry").addEventListener("submit", handleBglEntrySubmit);

    document.querySelectorAll(".subtab-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchViewSubtab(btn.dataset.view));
    });
    document.getElementById("filterEntryType").addEventListener("change", renderTotalView);
    document.getElementById("filterEntryDate").addEventListener("change", renderTotalView);
    document.getElementById("filterEntrySearch").addEventListener("input", renderTotalView);
    document.getElementById("clearViewFiltersBtn").addEventListener("click", () => {
      document.getElementById("filterEntryType").value = "ALL";
      document.getElementById("filterEntryDate").value = "";
      document.getElementById("filterEntrySearch").value = "";
      renderTotalView();
    });
    document.getElementById("viewAgentFilter").addEventListener("change", renderAgentWiseView);
    document.getElementById("downloadTotalJpgBtn").addEventListener("click", () => exportTotalEntryJpg("jpg"));
    document.getElementById("downloadTotalPdfBtn").addEventListener("click", () => exportTotalEntryJpg("pdf"));
    document.getElementById("downloadAgentJpgBtn").addEventListener("click", () => exportAgentWiseJpg("jpg"));
    document.getElementById("downloadAgentPdfBtn").addEventListener("click", () => exportAgentWiseJpg("pdf"));

    document.getElementById("payAgentSelect").addEventListener("change", renderPaymentSnapshot);
    document.getElementById("paymentForm").addEventListener("submit", handlePaymentSubmit);
    document.getElementById("dashboardMonth").addEventListener("change", renderDashboard);
    document.getElementById("dashboardYear").addEventListener("change", renderDashboard);
    document.getElementById("dueAgentSearch").addEventListener("input", renderDueTab);
    document.getElementById("dueStatusFilter").addEventListener("change", renderDueTab);
    document.getElementById("dueAgentList").addEventListener("click", (event) => {
      const button = event.target.closest("[data-ledger-agent]");
      if (!button) return;
      document.getElementById("ledgerAgentSearch").value = "";
      renderLedgerAgentOptions();
      document.getElementById("ledgerAgentSelect").value = button.dataset.ledgerAgent;
      switchMainTab("ledger");
    });
    document.getElementById("ledgerAgentSearch").addEventListener("input", () => {
      renderLedgerAgentOptions();
      renderLedgerTab();
    });
    document.getElementById("ledgerAgentSelect").addEventListener("change", renderLedgerTab);
    document.getElementById("exportLedgerBtn").addEventListener("click", exportLedgerCsv);
    document.getElementById("printLedgerBtn").addEventListener("click", () => printAccountingView("ledger"));
    ["reportStartDate", "reportEndDate", "reportGroupBy"].forEach((id) =>
      document.getElementById(id).addEventListener("change", renderReportsTab)
    );
    document.getElementById("clearReportDatesBtn").addEventListener("click", () => {
      document.getElementById("reportStartDate").value = "";
      document.getElementById("reportEndDate").value = "";
      renderReportsTab();
    });
    document.getElementById("exportReportBtn").addEventListener("click", exportReportCsv);
    document.getElementById("printReportBtn").addEventListener("click", () => printAccountingView("reports"));

  const openAdminBtn = document.getElementById("openAdminBtn");
if (openAdminBtn) {
  openAdminBtn.addEventListener("click", openAdminPinModal);
}

const brandLogo = document.getElementById("brandLogo");
if (brandLogo) {
  brandLogo.addEventListener("click", openAdminPinModal);
}
    document.getElementById("closeAdminPinBtn").addEventListener("click", () => {
      document.getElementById("adminPinModal").classList.add("hidden");
    });
    document.getElementById("adminPinForm").addEventListener("submit", handleAdminPinSubmit);
    document.getElementById("closeAdminPanelBtn").addEventListener("click", () => {
      document.getElementById("adminPanelModal").classList.add("hidden");
      adminUnlocked = false;
      refreshAllViews();
    });

    document.querySelectorAll(".admin-tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchAdminTab(btn.dataset.admintab));
    });

    document.getElementById("adminStaffForm").addEventListener("submit", handleAdminStaffSubmit);
    document.getElementById("saveStaffSalaryBtn").addEventListener("click", handleStaffSalarySave);
    document.getElementById("salaryPaymentForm").addEventListener("submit", handleStaffSalaryPaymentSubmit);
    document.getElementById("salaryStaffSelect").addEventListener("change", renderStaffSalaryTab);
    document.getElementById("salaryStaffSummaryList").addEventListener("click", (event) => {
      const button = event.target.closest("[data-salary-staff]");
      if (!button) return;
      document.getElementById("salaryStaffSelect").value = button.dataset.salaryStaff;
      renderStaffSalaryTab();
    });
    document.getElementById("salaryMonth").addEventListener("change", (event) => {
      if (event.target.value) {
        document.getElementById("salaryPaymentDate").value = `${event.target.value}-01`;
      }
      renderStaffSalaryTab();
    });
    document.getElementById("salaryPaymentDate").addEventListener("change", (event) => {
      if (event.target.value) {
        document.getElementById("salaryMonth").value = event.target.value.slice(0, 7);
        renderStaffSalaryTab();
      }
    });
    document.getElementById("downloadSalaryJpgBtn").addEventListener("click", () => exportStaffSalary("jpg"));
    document.getElementById("downloadSalaryPdfBtn").addEventListener("click", () => exportStaffSalary("pdf"));
    document.getElementById("cancelEditStaffBtn").addEventListener("click", resetStaffForm);
    document.getElementById("inlineAddBankBtn").addEventListener("click", () => {
      const val = document.getElementById("inlineNewBank").value;
      if (addBankName(val)) document.getElementById("inlineNewBank").value = "";
    });
    document.getElementById("inlineAddBranchBtn").addEventListener("click", () => {
      const val = document.getElementById("inlineNewBranch").value;
      if (addBranchName(val)) document.getElementById("inlineNewBranch").value = "";
    });

    document.getElementById("adminStaffList").addEventListener("click", (e) => {
      const target = e.target.closest("[data-edit-staff], [data-toggle-staff], [data-del-staff]");
      if (!target) return;
      const editId = target.getAttribute("data-edit-staff");
      const toggleId = target.getAttribute("data-toggle-staff");
      const delId = target.getAttribute("data-del-staff");

      if (editId) {
        const staffList = readJSON(STORAGE_KEYS.STAFF, []);
        const s = staffList.find((x) => normalizeKey(x.id) === normalizeKey(editId));
        if (!s) return;
        populateBankBranchSelects();
        document.getElementById("editStaffOriginalId").value = s.id;
        document.getElementById("staffNameInput").value = s.name;
        document.getElementById("staffIdInput").value = s.id;
        document.getElementById("staffBankSelect").value = s.bank;
        document.getElementById("staffBranchSelect").value = s.branch;
        document.getElementById("staffPinInput").value = s.pin;
        document.getElementById("staffStatusSelect").value = s.status || "Active";
        document.getElementById("staffFormHeading").textContent = `Edit Staff (${s.id})`;
        document.getElementById("saveStaffBtn").textContent = "Update Staff";
        document.getElementById("cancelEditStaffBtn").classList.remove("hidden");
      } else if (toggleId) {
        const staffList = readJSON(STORAGE_KEYS.STAFF, []);
        const idx = staffList.findIndex((x) => normalizeKey(x.id) === normalizeKey(toggleId));
        if (idx === -1) return;
        const newStatus = staffList[idx].status === "Blocked" ? "Active" : "Blocked";
        staffList[idx].status = newStatus;
        writeJSON(STORAGE_KEYS.STAFF, staffList);
        updateAuthUI();
        renderAdminStaffList();
        showToast(`Staff ${staffList[idx].name} is now ${newStatus}.`);
      } else if (delId) {
        openConfirm(`Permanently delete staff "${delId}"? This cannot be undone.`, () => {
          let staffList = readJSON(STORAGE_KEYS.STAFF, []);
          staffList = staffList.filter((x) => normalizeKey(x.id) !== normalizeKey(delId));
          writeJSON(STORAGE_KEYS.STAFF, staffList);

          if (normalizeKey(document.getElementById("editStaffOriginalId").value) === normalizeKey(delId)) {
            resetStaffForm();
          }
          updateAuthUI();
          renderAdminStaffList();
          showToast(`Staff "${delId}" deleted.`);
        });
      }
    });

    document.getElementById("addBankBtn").addEventListener("click", () => {
      const val = document.getElementById("newBankInput").value;
      if (addBankName(val)) document.getElementById("newBankInput").value = "";
    });
    document.getElementById("addBranchBtn").addEventListener("click", () => {
      const val = document.getElementById("newBranchInput").value;
      if (addBranchName(val)) document.getElementById("newBranchInput").value = "";
    });
    document.getElementById("adminBankList").addEventListener("click", (e) => {
      const idx = e.target.getAttribute("data-del-bank");
      if (idx === null) return;
      const banks = readJSON(STORAGE_KEYS.BANKS, DEFAULT_BANKS);
      if (banks.length <= 1) {
        showToast("At least one bank must remain.", "error");
        return;
      }
      banks.splice(Number(idx), 1);
      writeJSON(STORAGE_KEYS.BANKS, banks);
      populateBankBranchSelects();
      renderAdminBanksTab();
    });
    document.getElementById("adminBranchList").addEventListener("click", (e) => {
      const idx = e.target.getAttribute("data-del-branch");
      if (idx === null) return;
      const branches = readJSON(STORAGE_KEYS.BRANCHES, DEFAULT_BRANCHES);
      if (branches.length <= 1) {
        showToast("At least one branch must remain.", "error");
        return;
      }
      branches.splice(Number(idx), 1);
      writeJSON(STORAGE_KEYS.BRANCHES, branches);
      populateBankBranchSelects();
      renderAdminBanksTab();
    });

    document.getElementById("adminAgentRatesList").addEventListener("click", (e) => {
      const button = e.target.closest("[data-save-rate]");
      const key = button && button.getAttribute("data-save-rate");
      if (!key) return;
      const input = document.querySelector(`[data-rate-input="${key}"]`);
      const rate = Number(input ? input.value : 0);
      if (Number.isNaN(rate) || rate < 0) {
        showToast("Enter a valid rate (>= 0).", "error");
        return;
      }
      const agents = readJSON(STORAGE_KEYS.AGENTS, {});
      if (agents[key]) {
        agents[key].rate = rate;
        writeJSON(STORAGE_KEYS.AGENTS, agents);
        showToast(`Rate updated for ${agents[key].name}: ${formatMoney(rate)}`);
        refreshAllViews();
      }
    });

    document.getElementById("confirmYesBtn").addEventListener("click", () => {
      if (typeof confirmCallback === "function") {
        confirmCallback();
      }
      closeConfirm();
    });
    document.getElementById("confirmNoBtn").addEventListener("click", closeConfirm);

    window.addEventListener("storage", (e) => {
      if (e.key === STORAGE_KEYS.STAFF || e.key === STORAGE_KEYS.CURRENT_STAFF || e.key === null) {
        updateAuthUI();
        renderAdminStaffList();
        if (!document.getElementById("adminTabSalary").classList.contains("hidden")) {
          renderStaffSalaryTab();
        }
      }
      if (e.key === STORAGE_KEYS.BANKS || e.key === STORAGE_KEYS.BRANCHES || e.key === null) {
        populateBankBranchSelects();
        renderAdminBanksTab();
      }
      if (e.key === STORAGE_KEYS.AGENTS || e.key === STORAGE_KEYS.ENTRIES || e.key === STORAGE_KEYS.PAYMENTS || e.key === null) {
        refreshAllViews();
        if (!document.getElementById("adminTabRates").classList.contains("hidden")) {
          renderAdminAgentRatesTab();
        }
      }
    });
  });
})();
