const GOOGLE_SHEET_WEB_APP_URL = "YOUR_GOOGLE_APPS_SCRIPT_WEB_APP_URL";
const QUEUE_KEY = "as_aadhaar_desk_queue";
const SYNCED_KEY = "as_aadhaar_desk_synced_count";
const STAFF_SESSION_KEY = "as_aadhaar_desk_staff_session";
const STAFF_DB_KEY = "as_aadhaar_staff_directory";
const BANKS_DB_KEY = "as_aadhaar_banks_db";
const AGENT_RATES_KEY = "as_aadhaar_agent_rates";
const WORK_ENTRIES_KEY = "as_aadhaar_work_entries";
const DAILY_PAYMENTS_KEY = "as_aadhaar_daily_payments";
const ADMIN_PIN = "342939";

const DEFAULT_STAFF_LIST = [
  { id: "AS101", name: "Staff Member 1", role: "Agent", bank: "Union Bank of India", branch: "SURI BRANCH", blocked: false },
  { id: "AS102", name: "Staff Member 2", role: "Agent", bank: "Union Bank of India", branch: "SURI BRANCH", blocked: false }
];

const DEFAULT_BANKS_DB = {
  "Union Bank of India": ["SURI BRANCH", "BOLPUR BRANCH", "RAMPURHAT BRANCH"],
  "State Bank of India": ["SURI MAIN", "SAINTHIA BRANCH"],
  "Punjab National Bank": ["SURI BRANCH"]
};

// State
let currentStaff = null;
let isAdminUnlocked = false;
let currentMode = "branch";
let selectedWorkType = "New Enrolment";
let bglSlipBase64 = "";
let logoTapCount = 0;
let logoTapTimer = null;

// DOM Elements
const headerBranch = document.getElementById("headerBranch");
const logoutBtn = document.getElementById("logoutBtn");
const aadhaarLogo = document.getElementById("aadhaarLogo");
const toastBanner = document.getElementById("toastBanner");

const loginCard = document.getElementById("loginCard");
const loginForm = document.getElementById("loginForm");
const staffIdInput = document.getElementById("staffIdInput");
const staffPreview = document.getElementById("staffPreview");
const loginError = document.getElementById("loginError");

const adminPanel = document.getElementById("adminPanel");
const lockAdminBtn = document.getElementById("lockAdminBtn");
const adminAgentRateList = document.getElementById("adminAgentRateList");
const adminPaymentList = document.getElementById("adminPaymentList");
const newBankInput = document.getElementById("newBankInput");
const addBankBtn = document.getElementById("addBankBtn");
const adminBankList = document.getElementById("adminBankList");
const adminBankSelectForBranch = document.getElementById("adminBankSelectForBranch");
const newBranchInput = document.getElementById("newBranchInput");
const addBranchBtn = document.getElementById("addBranchBtn");
const adminBranchList = document.getElementById("adminBranchList");
const newStaffId = document.getElementById("newStaffId");
const newStaffName = document.getElementById("newStaffName");
const newStaffRole = document.getElementById("newStaffRole");
const addStaffBtn = document.getElementById("addStaffBtn");
const adminStaffList = document.getElementById("adminStaffList");

const mainApp = document.getElementById("mainApp");
const offlineBanner = document.getElementById("offlineBanner");
const queueCount = document.getElementById("queueCount");
const syncNowBtn = document.getElementById("syncNowBtn");
const activeStaffLabel = document.getElementById("activeStaffLabel");
const onlineStatusBadge = document.getElementById("onlineStatusBadge");

const modeTabs = document.getElementById("modeTabs");
const entryForm = document.getElementById("entryForm");
const branchFields = document.getElementById("branchFields");
const bankSelect = document.getElementById("bankSelect");
const branchSelect = document.getElementById("branchSelect");
const campFields = document.getElementById("campFields");
const campLocationInput = document.getElementById("campLocationInput");
const clientNameInput = document.getElementById("clientNameInput");
const workChips = document.getElementById("workChips");
const otherWorkGroup = document.getElementById("otherWorkGroup");
const otherWorkInput = document.getElementById("otherWorkInput");
const totalWorkInput = document.getElementById("totalWorkInput");
const totalCashInput = document.getElementById("totalCashInput");
const bglSlipInput = document.getElementById("bglSlipInput");
const bglPreviewWrap = document.getElementById("bglPreviewWrap");
const bglPreviewImg = document.getElementById("bglPreviewImg");
const removeBglBtn = document.getElementById("removeBglBtn");
const remarksInput = document.getElementById("remarksInput");

const todayDateLabel = document.getElementById("todayDateLabel");
const downloadPdfBtn = document.getElementById("downloadPdfBtn");
const kpiEntries = document.getElementById("kpiEntries");
const kpiPieces = document.getElementById("kpiPieces");
const kpiCash = document.getElementById("kpiCash");
const kpiPayable = document.getElementById("kpiPayable");
const kpiPaid = document.getElementById("kpiPaid");
const kpiDue = document.getElementById("kpiDue");
const agentSummaryList = document.getElementById("agentSummaryList");
const todayWorkList = document.getElementById("todayWorkList");

const adminPinModal = document.getElementById("adminPinModal");
const adminPinInput = document.getElementById("adminPinInput");
const adminPinError = document.getElementById("adminPinError");
const cancelAdminPinBtn = document.getElementById("cancelAdminPinBtn");
const verifyAdminPinBtn = document.getElementById("verifyAdminPinBtn");

const editEntryModal = document.getElementById("editEntryModal");
const editEntryForm = document.getElementById("editEntryForm");
const editEntryId = document.getElementById("editEntryId");
const editClientName = document.getElementById("editClientName");
const editWorkType = document.getElementById("editWorkType");
const editPieces = document.getElementById("editPieces");
const editCash = document.getElementById("editCash");
const editRemarks = document.getElementById("editRemarks");
const cancelEditEntryBtn = document.getElementById("cancelEditEntryBtn");

// Storage Helpers
function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (err) {
    console.error("Storage read error:", key, err);
    return fallback;
  }
}

function writeJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.error("Storage write error:", key, err);
    showToast("Storage full or unavailable.", true);
  }
}

function getTodayDateKey() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatTime(isoStr) {
  try {
    return new Date(isoStr).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function escapeHTML(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showToast(msg, isError = false) {
  toastBanner.textContent = msg;
  toastBanner.className = isError ? "toast-banner error" : "toast-banner";
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    toastBanner.classList.add("hidden");
  }, 3200);
}

// Data Accessors
function getStaffList() {
  const list = readJSON(STAFF_DB_KEY, null);
  if (!Array.isArray(list) || list.length === 0) {
    writeJSON(STAFF_DB_KEY, DEFAULT_STAFF_LIST);
    return [...DEFAULT_STAFF_LIST];
  }
  return list;
}

function saveStaffList(list) {
  writeJSON(STAFF_DB_KEY, list);
}

function getBanksDB() {
  const db = readJSON(BANKS_DB_KEY, null);
  if (!db || typeof db !== "object" || Object.keys(db).length === 0) {
    writeJSON(BANKS_DB_KEY, DEFAULT_BANKS_DB);
    return { ...DEFAULT_BANKS_DB };
  }
  return db;
}

function saveBanksDB(db) {
  writeJSON(BANKS_DB_KEY, db);
}

function getAgentRates() {
  return readJSON(AGENT_RATES_KEY, {});
}

function saveAgentRates(rates) {
  writeJSON(AGENT_RATES_KEY, rates);
}

function getWorkEntries() {
  const entries = readJSON(WORK_ENTRIES_KEY, []);
  return Array.isArray(entries) ? entries : [];
}

function saveWorkEntries(entries) {
  writeJSON(WORK_ENTRIES_KEY, entries);
}

function getDailyPayments() {
  return readJSON(DAILY_PAYMENTS_KEY, {});
}

function saveDailyPayments(payments) {
  writeJSON(DAILY_PAYMENTS_KEY, payments);
}

function getOfflineQueue() {
  const q = readJSON(QUEUE_KEY, []);
  return Array.isArray(q) ? q : [];
}

function saveOfflineQueue(q) {
  writeJSON(QUEUE_KEY, q);
}

// Initialization
function init() {
  populateBankDropdowns();
  restoreSession();
  updateOnlineStatus();
  updateOfflineBanner();
  bindEvents();
  renderTodayDashboard();
}

function bindEvents() {
  // Staff ID auto-preview
  staffIdInput.addEventListener("input", () => {
    const id = staffIdInput.value.trim().toUpperCase();
    loginError.classList.add("hidden");
    if (!id) {
      staffPreview.classList.add("hidden");
      return;
    }
    const staff = getStaffList().find((s) => s.id.toUpperCase() === id);
    if (!staff) {
      staffPreview.innerHTML = `<span class="error-text">Staff ID "${escapeHTML(id)}" not found.</span>`;
      staffPreview.classList.remove("hidden");
      return;
    }
    if (staff.blocked) {
      staffPreview.innerHTML = `<span class="error-text">${escapeHTML(staff.name)} (${escapeHTML(staff.id)}) is BLOCKED.</span>`;
      staffPreview.classList.remove("hidden");
      return;
    }
    staffPreview.innerHTML = `<strong>${escapeHTML(staff.name)}</strong> (${escapeHTML(staff.id)}) • ${escapeHTML(staff.role || "Agent")}`;
    staffPreview.classList.remove("hidden");
  });

  // Login submit
  loginForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const id = staffIdInput.value.trim().toUpperCase();
    const staff = getStaffList().find((s) => s.id.toUpperCase() === id);
    if (!staff) {
      loginError.textContent = "Invalid Staff ID. Please check with Admin.";
      loginError.classList.remove("hidden");
      return;
    }
    if (staff.blocked) {
      loginError.textContent = "Your Staff ID is blocked. Contact Admin.";
      loginError.classList.remove("hidden");
      return;
    }
    currentStaff = staff;
    writeJSON(STAFF_SESSION_KEY, staff);
    applyLoggedInState();
    showToast(`Welcome, ${staff.name}!`);
  });

  // Logout
  logoutBtn.addEventListener("click", () => {
    currentStaff = null;
    localStorage.removeItem(STAFF_SESSION_KEY);
    isAdminUnlocked = false;
    adminPanel.classList.add("hidden");
    mainApp.classList.add("hidden");
    logoutBtn.classList.add("hidden");
    loginCard.classList.remove("hidden");
    headerBranch.textContent = "AADHAAR DATA ENTRY PORTAL";
    staffIdInput.value = "";
    staffPreview.classList.add("hidden");
    showToast("Logged out successfully.");
  });

  // Logo 5-tap Admin unlock
  aadhaarLogo.addEventListener("click", () => {
    logoTapCount++;
    clearTimeout(logoTapTimer);
    logoTapTimer = setTimeout(() => {
      logoTapCount = 0;
    }, 2500);

    if (logoTapCount >= 5) {
      logoTapCount = 0;
      if (isAdminUnlocked) {
        adminPanel.scrollIntoView({ behavior: "smooth" });
        return;
      }
      adminPinInput.value = "";
      adminPinError.classList.add("hidden");
      adminPinModal.classList.remove("hidden");
      adminPinInput.focus();
    }
  });

  cancelAdminPinBtn.addEventListener("click", () => {
    adminPinModal.classList.add("hidden");
  });

  verifyAdminPinBtn.addEventListener("click", handleAdminUnlock);
  adminPinInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleAdminUnlock();
    }
  });

  lockAdminBtn.addEventListener("click", () => {
    isAdminUnlocked = false;
    adminPanel.classList.add("hidden");
    showToast("Admin panel locked.");
  });

  // Admin: Bank & Branch
  addBankBtn.addEventListener("click", () => {
    const name = newBankInput.value.trim();
    if (!name) return;
    const db = getBanksDB();
    if (!db[name]) {
      db[name] = [];
      saveBanksDB(db);
      newBankInput.value = "";
      populateBankDropdowns();
      renderAdminPanel();
      showToast(`Bank "${name}" added.`);
    }
  });

  addBranchBtn.addEventListener("click", () => {
    const bank = adminBankSelectForBranch.value;
    const branch = newBranchInput.value.trim().toUpperCase();
    if (!bank || !branch) return;
    const db = getBanksDB();
    db[bank] = db[bank] || [];
    if (!db[bank].includes(branch)) {
      db[bank].push(branch);
      saveBanksDB(db);
      newBranchInput.value = "";
      populateBankDropdowns();
      renderAdminPanel();
      showToast(`Branch "${branch}" added.`);
    }
  });

  // Admin: Add Staff
  addStaffBtn.addEventListener("click", () => {
    const id = newStaffId.value.trim().toUpperCase();
    const name = newStaffName.value.trim();
    const role = newStaffRole.value || "Agent";
    if (!id || !name) {
      showToast("Enter both Staff ID and Name.", true);
      return;
    }
    const list = getStaffList();
    if (list.some((s) => s.id.toUpperCase() === id)) {
      showToast("Staff ID already exists.", true);
      return;
    }
    list.push({
      id,
      name,
      role,
      bank: bankSelect.value || "Union Bank of India",
      branch: branchSelect.value || "SURI BRANCH",
      blocked: false
    });
    saveStaffList(list);
    newStaffId.value = "";
    newStaffName.value = "";
    renderAdminPanel();
    renderTodayDashboard();
    showToast(`Staff ${name} (${id}) added.`);
  });

  // Mode Tabs
  modeTabs.addEventListener("click", (e) => {
    const btn = e.target.closest(".mode-tab");
    if (!btn) return;
    currentMode = btn.dataset.mode;
    modeTabs.querySelectorAll(".mode-tab").forEach((t) => t.classList.remove("active"));
    btn.classList.add("active");
    if (currentMode === "branch") {
      branchFields.classList.remove("hidden");
      campFields.classList.add("hidden");
    } else {
      branchFields.classList.add("hidden");
      campFields.classList.remove("hidden");
    }
  });

  bankSelect.addEventListener("change", () => {
    populateBranchSelect(bankSelect.value);
  });

  // Work Chips
  workChips.addEventListener("click", (e) => {
    const chip = e.target.closest(".work-chip");
    if (!chip) return;
    workChips.querySelectorAll(".work-chip").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    selectedWorkType = chip.dataset.work;
    if (selectedWorkType === "Other") {
      otherWorkGroup.classList.remove("hidden");
    } else {
      otherWorkGroup.classList.add("hidden");
    }
  });

  // BGL Slip Upload
  bglSlipInput.addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      bglSlipBase64 = reader.result;
      bglPreviewImg.src = bglSlipBase64;
      bglPreviewWrap.classList.remove("hidden");
    };
    reader.readAsDataURL(file);
  });

  removeBglBtn.addEventListener("click", () => {
    bglSlipBase64 = "";
    bglSlipInput.value = "";
    bglPreviewWrap.classList.add("hidden");
  });

  // Work Entry Submit
  entryForm.addEventListener("submit", handleEntrySubmit);

  // Sync Queue
  syncNowBtn.addEventListener("click", syncOfflineQueue);
  window.addEventListener("online", () => {
    updateOnlineStatus();
    syncOfflineQueue();
  });
  window.addEventListener("offline", updateOnlineStatus);

  // Edit Entry Modal
  cancelEditEntryBtn.addEventListener("click", () => {
    editEntryModal.classList.add("hidden");
  });
  editEntryForm.addEventListener("submit", handleEditEntrySave);

  // PDF Download
  downloadPdfBtn.addEventListener("click", generateTodayPDF);
}

function restoreSession() {
  const saved = readJSON(STAFF_SESSION_KEY, null);
  if (saved && saved.id) {
    const fresh = getStaffList().find((s) => s.id === saved.id);
    if (fresh && !fresh.blocked) {
      currentStaff = fresh;
      applyLoggedInState();
    } else {
      localStorage.removeItem(STAFF_SESSION_KEY);
    }
  }
}

function applyLoggedInState() {
  loginCard.classList.add("hidden");
  mainApp.classList.remove("hidden");
  logoutBtn.classList.remove("hidden");
  activeStaffLabel.textContent = `${currentStaff.name} (${currentStaff.id})`;
  headerBranch.textContent = `${currentStaff.branch || "AADHAAR"} • ${currentStaff.name}`;
  renderTodayDashboard();
}

function handleAdminUnlock() {
  if (adminPinInput.value.trim() === ADMIN_PIN) {
    isAdminUnlocked = true;
    adminPinModal.classList.add("hidden");
    adminPanel.classList.remove("hidden");
    renderAdminPanel();
    adminPanel.scrollIntoView({ behavior: "smooth" });
    showToast("Admin Panel unlocked.");
  } else {
    adminPinError.textContent = "Incorrect PIN. Please try again.";
    adminPinError.classList.remove("hidden");
  }
}

function populateBankDropdowns() {
  const db = getBanksDB();
  const banks = Object.keys(db);
  bankSelect.innerHTML = banks.map((b) => `<option value="${escapeHTML(b)}">${escapeHTML(b)}</option>`).join("");
  adminBankSelectForBranch.innerHTML = bankSelect.innerHTML;
  populateBranchSelect(bankSelect.value);
}

function populateBranchSelect(bank) {
  const db = getBanksDB();
  const branches = db[bank] || [];
  branchSelect.innerHTML = branches.length
    ? branches.map((br) => `<option value="${escapeHTML(br)}">${escapeHTML(br)}</option>`).join("")
    : `<option value="MAIN">MAIN</option>`;
}

// Entry Submission
async function handleEntrySubmit(e) {
  e.preventDefault();
  if (!currentStaff) {
    showToast("Please login first.", true);
    return;
  }

  const clientName = clientNameInput.value.trim();
  if (!clientName) {
    showToast("Client / Customer Name is required.", true);
    return;
  }

  const workType = selectedWorkType === "Other"
    ? (otherWorkInput.value.trim() || "Other")
    : selectedWorkType;

  const pieces = Math.max(1, parseInt(totalWorkInput.value, 10) || 1);
  const cash = Math.max(0, parseFloat(totalCashInput.value) || 0);
  const nowIso = new Date().toISOString();

  const entry = {
    id: `ENT_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    date_key: getTodayDateKey(),
    timestamp: nowIso,
    agent_id: currentStaff.id,
    agent_name: currentStaff.name,
    mode: currentMode,
    bank: currentMode === "branch" ? bankSelect.value : "CAMP",
    branch: currentMode === "branch" ? branchSelect.value : (campLocationInput.value.trim() || "Camp"),
    camp_location: currentMode === "camp" ? campLocationInput.value.trim() : "",
    client_name: clientName,
    work_type: workType,
    pieces,
    cash,
    remarks: remarksInput.value.trim(),
    bgl_slip: bglSlipBase64 ? "Attached" : "None"
  };

  const entries = getWorkEntries();
  entries.unshift(entry);
  saveWorkEntries(entries);

  if (navigator.onLine && GOOGLE_SHEET_WEB_APP_URL && !GOOGLE_SHEET_WEB_APP_URL.startsWith("YOUR_")) {
    try {
      await fetch(GOOGLE_SHEET_WEB_APP_URL, {
        method: "POST",
        mode: "no-cors",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(entry)
      });
      const synced = parseInt(localStorage.getItem(SYNCED_KEY) || "0", 10) + 1;
      localStorage.setItem(SYNCED_KEY, String(synced));
    } catch {
      enqueueOffline(entry);
    }
  } else if (!navigator.onLine) {
    enqueueOffline(entry);
  }

  clientNameInput.value = "";
  totalWorkInput.value = "1";
  totalCashInput.value = "0";
  remarksInput.value = "";
  otherWorkInput.value = "";
  bglSlipBase64 = "";
  bglSlipInput.value = "";
  bglPreviewWrap.classList.add("hidden");

  renderTodayDashboard();
  if (isAdminUnlocked) renderAdminPanel();
  showToast("Work entry saved!");
}

function enqueueOffline(entry) {
  const q = getOfflineQueue();
  q.push(entry);
  saveOfflineQueue(q);
  updateOfflineBanner();
}

function updateOfflineBanner() {
  const q = getOfflineQueue();
  queueCount.textContent = String(q.length);
  if (q.length > 0) {
    offlineBanner.classList.remove("hidden");
  } else {
    offlineBanner.classList.add("hidden");
  }
}

function updateOnlineStatus() {
  if (navigator.onLine) {
    onlineStatusBadge.textContent = "Online";
    onlineStatusBadge.className = "badge badge-success";
  } else {
    onlineStatusBadge.textContent = "Offline";
    onlineStatusBadge.className = "badge badge-warning";
  }
}

async function syncOfflineQueue() {
  const q = getOfflineQueue();
  if (q.length === 0) return;
  if (!navigator.onLine) {
    showToast("You are offline. Connect to internet to sync.", true);
    return;
  }
  if (!GOOGLE_SHEET_WEB_APP_URL || GOOGLE_SHEET_WEB_APP_URL.startsWith("YOUR_")) {
    saveOfflineQueue([]);
    updateOfflineBanner();
    showToast("Local entries verified (Sheet URL not configured).");
    return;
  }
  const remaining = [];
  for (const item of q) {
    try {
      await fetch(GOOGLE_SHEET_WEB_APP_URL, {
        method: "POST",
        mode: "no-cors",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(item)
      });
    } catch {
      remaining.push(item);
    }
  }
  saveOfflineQueue(remaining);
  updateOfflineBanner();
  showToast(remaining.length === 0 ? "All offline entries synced!" : `${remaining.length} entries still pending.`);
}

// Compute Today's Aggregated Data
function getTodaySummaryData() {
  const todayKey = getTodayDateKey();
  const todayEntries = getWorkEntries().filter((e) => e.date_key === todayKey);
  const staffList = getStaffList();
  const rates = getAgentRates();
  const allPayments = getDailyPayments();
  const todayPayments = allPayments[todayKey] || {};

  const agentMap = {};

  todayEntries.forEach((entry) => {
    const aid = entry.agent_id;
    if (!agentMap[aid]) {
      const rateObj = rates[aid];
      const perPieceRate = rateObj ? Number(rateObj.per_piece_rate) || 0 : 0;
      const paidObj = todayPayments[aid];
      const paidAmount = paidObj ? Number(paidObj.paid_amount) || 0 : 0;
      agentMap[aid] = {
        agent_id: aid,
        agent_name: entry.agent_name,
        completed_pieces: 0,
        cash_collected: 0,
        per_piece_rate: perPieceRate,
        paid_amount: paidAmount,
        total_amount: 0,
        due_amount: 0,
        entries: []
      };
    }
    agentMap[aid].completed_pieces += Number(entry.pieces) || 0;
    agentMap[aid].cash_collected += Number(entry.cash) || 0;
    agentMap[aid].entries.push(entry);
  });

  staffList.forEach((s) => {
    if (!agentMap[s.id] && (rates[s.id] || todayPayments[s.id])) {
      const perPieceRate = rates[s.id] ? Number(rates[s.id].per_piece_rate) || 0 : 0;
      const paidAmount = todayPayments[s.id] ? Number(todayPayments[s.id].paid_amount) || 0 : 0;
      agentMap[s.id] = {
        agent_id: s.id,
        agent_name: s.name,
        completed_pieces: 0,
        cash_collected: 0,
        per_piece_rate: perPieceRate,
        paid_amount: paidAmount,
        total_amount: 0,
        due_amount: 0,
        entries: []
      };
    }
  });

  let totalPieces = 0;
  let totalCash = 0;
  let totalPayable = 0;
  let totalPaid = 0;
  let totalDue = 0;

  const agentSummaries = Object.values(agentMap).map((ag) => {
    ag.total_amount = ag.completed_pieces * ag.per_piece_rate;
    ag.due_amount = Math.max(0, ag.total_amount - ag.paid_amount);
    totalPieces += ag.completed_pieces;
    totalCash += ag.cash_collected;
    totalPayable += ag.total_amount;
    totalPaid += ag.paid_amount;
    totalDue += ag.due_amount;
    return ag;
  });

  return {
    todayKey,
    todayEntries,
    agentSummaries,
    totals: {
      entries: todayEntries.length,
      pieces: totalPieces,
      cash: totalCash,
      payable: totalPayable,
      paid: totalPaid,
      due: totalDue
    }
  };
}

// Render Today's Work Dashboard
function renderTodayDashboard() {
  const { todayKey, todayEntries, agentSummaries, totals } = getTodaySummaryData();
  todayDateLabel.textContent = `Date: ${todayKey}`;

  kpiEntries.textContent = String(totals.entries);
  kpiPieces.textContent = String(totals.pieces);
  kpiCash.textContent = `₹${totals.cash}`;
  kpiPayable.textContent = `₹${totals.payable}`;
  kpiPaid.textContent = `₹${totals.paid}`;
  kpiDue.textContent = `₹${totals.due}`;

  if (agentSummaries.length === 0) {
    agentSummaryList.innerHTML = `<div class="empty-state">No work recorded for today yet.</div>`;
  } else {
    agentSummaryList.innerHTML = agentSummaries
      .map((ag) => {
        const clientItems = ag.entries.length
          ? ag.entries
              .map(
                (ent) =>
                  `<li><strong>${escapeHTML(ent.client_name)}</strong> — ${escapeHTML(ent.work_type)} (${ent.pieces} pc, ₹${ent.cash}) <span class="work-log-meta">[${formatTime(ent.timestamp)}]</span></li>`
              )
              .join("")
          : `<li>No entries recorded today.</li>`;

        return `
          <div class="agent-card">
            <div class="agent-card-top">
              <span class="agent-card-title">${escapeHTML(ag.agent_name)} (${escapeHTML(ag.agent_id)})</span>
              <span class="badge badge-primary">${ag.completed_pieces} Pieces</span>
            </div>
            <div class="agent-metrics">
              <span class="agent-metric-pill">Rate: ₹${ag.per_piece_rate}/pc</span>
              <span class="agent-metric-pill">Total: <strong>₹${ag.total_amount}</strong></span>
              <span class="agent-metric-pill kpi-success">Paid: <strong>₹${ag.paid_amount}</strong></span>
              <span class="agent-metric-pill kpi-danger">Due: <strong>₹${ag.due_amount}</strong></span>
            </div>
            <details class="agent-clients-details">
              <summary>Clients Completed Today (${ag.entries.length})</summary>
              <ul class="agent-clients-ul">${clientItems}</ul>
            </details>
          </div>
        `;
      })
      .join("");
  }

  if (todayEntries.length === 0) {
    todayWorkList.innerHTML = `<div class="empty-state">No entries created today. Submit an entry above to see it here.</div>`;
  } else {
    todayWorkList.innerHTML = todayEntries
      .map(
        (ent) => `
        <div class="work-log-row">
          <div class="work-log-main">
            <div class="work-log-client">${escapeHTML(ent.client_name)}</div>
            <div>${escapeHTML(ent.work_type)} • <strong>${ent.pieces} pc</strong> • Cash: <strong>₹${ent.cash}</strong></div>
            <div class="work-log-meta">
              Agent: ${escapeHTML(ent.agent_name)} (${escapeHTML(ent.agent_id)}) • ${escapeHTML(ent.branch || ent.camp_location || ent.mode)} • ${formatTime(ent.timestamp)}
              ${ent.remarks ? ` • Note: ${escapeHTML(ent.remarks)}` : ""}
            </div>
          </div>
          <button type="button" class="btn btn-sm btn-outline edit-entry-btn" data-id="${escapeHTML(ent.id)}">Edit</button>
        </div>
      `
      )
      .join("");

    todayWorkList.querySelectorAll(".edit-entry-btn").forEach((btn) => {
      btn.addEventListener("click", () => openEditEntryModal(btn.dataset.id));
    });
  }
}

function openEditEntryModal(entryId) {
  const entry = getWorkEntries().find((e) => e.id === entryId);
  if (!entry) return;
  editEntryId.value = entry.id;
  editClientName.value = entry.client_name || "";
  editWorkType.value = entry.work_type || "";
  editPieces.value = entry.pieces || 1;
  editCash.value = entry.cash || 0;
  editRemarks.value = entry.remarks || "";
  editEntryModal.classList.remove("hidden");
}

function handleEditEntrySave(e) {
  e.preventDefault();
  const id = editEntryId.value;
  const entries = getWorkEntries();
  const idx = entries.findIndex((item) => item.id === id);
  if (idx === -1) return;

  entries[idx] = {
    ...entries[idx],
    client_name: editClientName.value.trim(),
    work_type: editWorkType.value.trim(),
    pieces: Math.max(1, parseInt(editPieces.value, 10) || 1),
    cash: Math.max(0, parseFloat(editCash.value) || 0),
    remarks: editRemarks.value.trim()
  };

  saveWorkEntries(entries);
  editEntryModal.classList.add("hidden");
  renderTodayDashboard();
  if (isAdminUnlocked) renderAdminPanel();
  showToast("Entry updated & totals recalculated.");
}

// Render Admin Panel
function renderAdminPanel() {
  if (!isAdminUnlocked) return;

  const staffList = getStaffList();
  const rates = getAgentRates();

  // 1. Agent Per-Piece Rate Setup
  adminAgentRateList.innerHTML = staffList
    .map((s) => {
      const existing = rates[s.id];
      const hasRate = existing && existing.per_piece_rate !== undefined && existing.per_piece_rate !== null;
      return `
        <div class="admin-row" data-rate-row="${escapeHTML(s.id)}">
          <div class="admin-row-info">
            <strong>${escapeHTML(s.name)}</strong> (${escapeHTML(s.id)})
            ${hasRate ? `<span class="badge badge-primary">₹${existing.per_piece_rate}/pc</span>` : `<span class="badge badge-warning">Rate Not Set</span>`}
          </div>
          <div class="admin-row-actions">
            ${
              hasRate
                ? `<button type="button" class="btn btn-sm btn-outline edit-rate-btn" data-id="${escapeHTML(s.id)}">Edit Rate</button>`
                : `<input type="number" min="0" step="0.5" class="rate-input" id="rateInput_${escapeHTML(s.id)}" placeholder="₹/pc" />
                   <button type="button" class="btn btn-sm btn-primary save-rate-btn" data-id="${escapeHTML(s.id)}" data-name="${escapeHTML(s.name)}">Save Rate</button>`
            }
          </div>
        </div>
      `;
    })
    .join("");

  adminAgentRateList.querySelectorAll(".save-rate-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const aid = btn.dataset.id;
      const aname = btn.dataset.name;
      const input = document.getElementById(`rateInput_${aid}`);
      const val = Math.max(0, parseFloat(input.value) || 0);
      const currentRates = getAgentRates();
      currentRates[aid] = {
        agent_id: aid,
        agent_name: aname,
        per_piece_rate: val
      };
      saveAgentRates(currentRates);
      renderAdminPanel();
      renderTodayDashboard();
      showToast(`Rate ₹${val}/pc saved for ${aname}.`);
    });
  });

  adminAgentRateList.querySelectorAll(".edit-rate-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const aid = btn.dataset.id;
      const staff = staffList.find((s) => s.id === aid);
      const currentVal = rates[aid] ? rates[aid].per_piece_rate : 0;
      const row = adminAgentRateList.querySelector(`[data-rate-row="${aid}"]`);
      if (!row) return;
      const actions = row.querySelector(".admin-row-actions");
      actions.innerHTML = `
        <input type="number" min="0" step="0.5" class="rate-input" id="rateInput_${escapeHTML(aid)}" value="${currentVal}" />
        <button type="button" class="btn btn-sm btn-success save-edited-rate-btn">Save</button>
      `;
      actions.querySelector(".save-edited-rate-btn").addEventListener("click", () => {
        const val = Math.max(0, parseFloat(document.getElementById(`rateInput_${aid}`).value) || 0);
        const currentRates = getAgentRates();
        currentRates[aid] = {
          agent_id: aid,
          agent_name: staff ? staff.name : aid,
          per_piece_rate: val
        };
        saveAgentRates(currentRates);
        renderAdminPanel();
        renderTodayDashboard();
        showToast(`Updated rate for ${staff ? staff.name : aid} to ₹${val}/pc.`);
      });
    });
  });

  // 2. Today's Payment & Due Tracker
  const { todayKey, agentSummaries } = getTodaySummaryData();
  if (agentSummaries.length === 0) {
    adminPaymentList.innerHTML = `<div class="empty-state">No agent activity today yet.</div>`;
  } else {
    adminPaymentList.innerHTML = agentSummaries
      .map(
        (ag) => `
        <div class="admin-row">
          <div class="admin-row-info">
            <strong>${escapeHTML(ag.agent_name)}</strong> (${escapeHTML(ag.agent_id)})<br />
            Pieces: <strong>${ag.completed_pieces}</strong> × ₹${ag.per_piece_rate} = <strong>₹${ag.total_amount}</strong>
            • Due: <strong class="kpi-danger">₹${ag.due_amount}</strong>
          </div>
          <div class="admin-row-actions">
            <input type="number" min="0" step="1" class="paid-input" id="paidInput_${escapeHTML(ag.agent_id)}" value="${ag.paid_amount}" placeholder="Paid ₹" />
            <button type="button" class="btn btn-sm btn-success save-paid-btn" data-id="${escapeHTML(ag.agent_id)}" data-name="${escapeHTML(ag.agent_name)}">Save Paid</button>
          </div>
        </div>
      `
      )
      .join("");

    adminPaymentList.querySelectorAll(".save-paid-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const aid = btn.dataset.id;
        const aname = btn.dataset.name;
        const paidVal = Math.max(0, parseFloat(document.getElementById(`paidInput_${aid}`).value) || 0);
        const allPayments = getDailyPayments();
        allPayments[todayKey] = allPayments[todayKey] || {};
        allPayments[todayKey][aid] = {
          paid_amount: paidVal,
          updated_at: new Date().toISOString()
        };
        saveDailyPayments(allPayments);
        renderAdminPanel();
        renderTodayDashboard();
        showToast(`Recorded ₹${paidVal} paid to ${aname} for today.`);
      });
    });
  }

  // 3. Bank & Branch Chips
  const db = getBanksDB();
  adminBankList.innerHTML = Object.keys(db)
    .map(
      (bank) => `
      <span class="chip-item">
        ${escapeHTML(bank)}
        <button type="button" class="chip-remove remove-bank-btn" data-bank="${escapeHTML(bank)}">×</button>
      </span>
    `
    )
    .join("");

  adminBankList.querySelectorAll(".remove-bank-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const currentDb = getBanksDB();
      delete currentDb[btn.dataset.bank];
      saveBanksDB(currentDb);
      populateBankDropdowns();
      renderAdminPanel();
    });
  });

  const selectedBank = adminBankSelectForBranch.value;
  const branches = db[selectedBank] || [];
  adminBranchList.innerHTML = branches
    .map(
      (br) => `
      <span class="chip-item">
        ${escapeHTML(br)}
        <button type="button" class="chip-remove remove-branch-btn" data-branch="${escapeHTML(br)}">×</button>
      </span>
    `
    )
    .join("");

  adminBranchList.querySelectorAll(".remove-branch-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const currentDb = getBanksDB();
      currentDb[selectedBank] = (currentDb[selectedBank] || []).filter((x) => x !== btn.dataset.branch);
      saveBanksDB(currentDb);
      populateBankDropdowns();
      renderAdminPanel();
    });
  });

  // 4. Staff List
  adminStaffList.innerHTML = staffList
    .map(
      (s) => `
      <div class="admin-row">
        <div class="admin-row-info">
          <strong>${escapeHTML(s.name)}</strong> (${escapeHTML(s.id)}) • ${escapeHTML(s.role || "Agent")}
          ${s.blocked ? `<span class="badge badge-danger">Blocked</span>` : `<span class="badge badge-success">Active</span>`}
        </div>
        <div class="admin-row-actions">
          <button type="button" class="btn btn-sm ${s.blocked ? "btn-success" : "btn-warning"} toggle-block-btn" data-id="${escapeHTML(s.id)}">
            ${s.blocked ? "Unblock" : "Block"}
          </button>
        </div>
      </div>
    `
    )
    .join("");

  adminStaffList.querySelectorAll(".toggle-block-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const list = getStaffList();
      const target = list.find((s) => s.id === btn.dataset.id);
      if (target) {
        target.blocked = !target.blocked;
        saveStaffList(list);
        renderAdminPanel();
      }
    });
  });
}

// PDF Report Generation
function generateTodayPDF() {
  try {
    if (!window.jspdf || !window.jspdf.jsPDF) {
      showToast("PDF library failed to load. Check internet connection.", true);
      return;
    }

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    const { todayKey, todayEntries, agentSummaries, totals } = getTodaySummaryData();

    doc.setFillColor(0, 51, 102);
    doc.rect(0, 0, 210, 26, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(16);
    doc.text("AS INFOTECH - AADHAAR DATA ENTRY PORTAL", 14, 12);
    doc.setFontSize(10);
    doc.text(`Daily Work & Payment Report  |  Date: ${todayKey}`, 14, 20);

    doc.setTextColor(30, 41, 59);
    doc.setFontSize(11);
    doc.text("Today's Summary KPIs", 14, 35);

    doc.autoTable({
      startY: 38,
      head: [["Entries", "Total Pieces", "Total Cash", "Total Payable", "Total Paid", "Total Due"]],
      body: [[
        String(totals.entries),
        String(totals.pieces),
        `Rs. ${totals.cash}`,
        `Rs. ${totals.payable}`,
        `Rs. ${totals.paid}`,
        `Rs. ${totals.due}`
      ]],
      headStyles: { fillColor: [0, 85, 165] },
      styles: { fontSize: 9, halign: "center" }
    });

    let nextY = doc.lastAutoTable.finalY + 10;
    doc.setFontSize(11);
    doc.text("Agent-wise Work, Payment & Client Summary", 14, nextY);

    const agentRows = agentSummaries.map((ag) => {
      const clientNames = ag.entries.map((e) => `${e.client_name} (${e.pieces})`).join(", ") || "None";
      return [
        `${ag.agent_name} (${ag.agent_id})`,
        String(ag.completed_pieces),
        `Rs. ${ag.per_piece_rate}`,
        `Rs. ${ag.total_amount}`,
        `Rs. ${ag.paid_amount}`,
        `Rs. ${ag.due_amount}`,
        clientNames
      ];
    });

    doc.autoTable({
      startY: nextY + 3,
      head: [["Agent", "Pieces", "Rate", "Payable", "Paid", "Due", "Clients"]],
      body: agentRows.length ? agentRows : [["No agent data today", "-", "-", "-", "-", "-", "-"]],
      headStyles: { fillColor: [0, 51, 102] },
      styles: { fontSize: 8, cellPadding: 2 },
      columnStyles: { 6: { cellWidth: 52 } }
    });

    nextY = doc.lastAutoTable.finalY + 10;
    doc.setFontSize(11);
    doc.text("Today's Complete Work Log", 14, nextY);

    const logRows = todayEntries.map((ent) => [
      formatTime(ent.timestamp),
      ent.client_name,
      `${ent.agent_name} (${ent.agent_id})`,
      ent.work_type,
      String(ent.pieces),
      `Rs. ${ent.cash}`,
      ent.remarks || "-"
    ]);

    doc.autoTable({
      startY: nextY + 3,
      head: [["Time", "Client Name", "Agent", "Work Type", "Pieces", "Cash", "Remarks"]],
      body: logRows.length ? logRows : [["-", "No work entries recorded today", "-", "-", "-", "-", "-"]],
      headStyles: { fillColor: [0, 85, 165] },
      styles: { fontSize: 8, cellPadding: 2 }
    });

    doc.save(`AS_Aadhaar_Report_${todayKey}.pdf`);
    showToast("Today's PDF report downloaded!");
  } catch (err) {
    console.error("PDF generation failed:", err);
    showToast("Failed to generate PDF report.", true);
  }
}

document.addEventListener("DOMContentLoaded", init);
