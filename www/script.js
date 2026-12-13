const GOOGLE_SHEET_WEB_APP_URL = "YOUR_GOOGLE_APPS_SCRIPT_WEB_APP_URL";
const QUEUE_KEY = "as_aadhaar_desk_queue";
const SYNCED_KEY = "as_aadhaar_desk_synced_count";
const STAFF_SESSION_KEY = "as_aadhaar_desk_staff_session";
const STAFF_DB_KEY = "as_aadhaar_staff_directory";
const ADMIN_PIN = "342939";

const DEFAULT_STAFF_LIST = [
  { id: "AS101", name: "Staff Member 1", bank: "Union Bank of India", branch: "SURI BRANCH", blocked: false },
  { id: "AS102", name: "Staff Member 2", bank: "Union Bank of India", branch: "SURI BRANCH", blocked: false }
];

// DOM Elements
const headerBranch = document.getElementById("headerBranch");
const logoutBtn = document.getElementById("logoutBtn");
const aadhaarLogo = document.getElementById("aadhaarLogo");

const loginScreen = document.getElementById("loginScreen");
const entryScreen = document.getElementById("entryScreen");
const loginForm = document.getElementById("loginForm");
const staffIdInput = document.getElementById("staffIdInput");
const staffPreviewBox = document.getElementById("staffPreviewBox");
const previewStaffName = document.getElementById("previewStaffName");
const previewStaffBank = document.getElementById("previewStaffBank");
const previewStaffBranch = document.getElementById("previewStaffBranch");
const previewStaffStatus = document.getElementById("previewStaffStatus");
const loginBtn = document.getElementById("loginBtn");
const loginError = document.getElementById("loginError");

const staffBadgeName = document.getElementById("staffBadgeName");
const staffBadgeMeta = document.getElementById("staffBadgeMeta");
const todayDateDisplay = document.getElementById("todayDateDisplay");

const modeTabs = document.querySelectorAll(".mode-tab");
const entryForm = document.getElementById("entryForm");
const agentNameBox = document.getElementById("agentNameBox");
const agentNameInput = document.getElementById("agentName");
const bankBox = document.getElementById("bankBox");
const bankNameInput = document.getElementById("bankName");
const bglBox = document.getElementById("bglBox");
const slipFileInput = document.getElementById("slipFile");
const slipPreview = document.getElementById("slipPreview");

const workChips = document.querySelectorAll("#workChips .chip");
const workOtherBox = document.getElementById("workOtherBox");
const workOtherInput = document.getElementById("workOtherInput");
const totalWorkInput = document.getElementById("totalWork");
const totalCashInput = document.getElementById("totalCash");
const remarksInput = document.getElementById("remarks");
const submitBtn = document.getElementById("submitBtn");
const statusMsg = document.getElementById("statusMsg");

const syncedCountEl = document.getElementById("syncedCount");
const queueCountEl = document.getElementById("queueCount");
const syncNowBtn = document.getElementById("syncNowBtn");

// Admin DOM
const openAdminBtn = document.getElementById("openAdminBtn");
const adminPinModal = document.getElementById("adminPinModal");
const closePinModalBtn = document.getElementById("closePinModalBtn");
const adminPinForm = document.getElementById("adminPinForm");
const adminPinInput = document.getElementById("adminPinInput");
const pinError = document.getElementById("pinError");

const adminPanelModal = document.getElementById("adminPanelModal");
const closeAdminPanelBtn = document.getElementById("closeAdminPanelBtn");
const adminStaffForm = document.getElementById("adminStaffForm");
const editOriginalId = document.getElementById("editOriginalId");
const adminStaffId = document.getElementById("adminStaffId");
const adminStaffName = document.getElementById("adminStaffName");
const adminStaffBank = document.getElementById("adminStaffBank");
const adminStaffBranch = document.getElementById("adminStaffBranch");
const saveStaffBtn = document.getElementById("saveStaffBtn");
const cancelEditBtn = document.getElementById("cancelEditBtn");
const adminFormMsg = document.getElementById("adminFormMsg");
const staffCountEl = document.getElementById("staffCount");
const adminStaffList = document.getElementById("adminStaffList");
const quickPickBtns = document.querySelectorAll(".quick-pick-btn");

let currentMode = "Agent";
let bglSlipData = "";
let bglSlipName = "";

// Staff Directory Helpers
function getStaffDirectory() {
  try {
    const raw = localStorage.getItem(STAFF_DB_KEY);
    if (!raw) {
      localStorage.setItem(STAFF_DB_KEY, JSON.stringify(DEFAULT_STAFF_LIST));
      return [...DEFAULT_STAFF_LIST];
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((s) => ({
        ...s,
        bank: s.bank || "Union Bank of India",
        branch: s.branch || "SURI BRANCH",
        blocked: Boolean(s.blocked)
      }));
    }
    return [...DEFAULT_STAFF_LIST];
  } catch {
    return [...DEFAULT_STAFF_LIST];
  }
}

function saveStaffDirectory(list) {
  localStorage.setItem(STAFF_DB_KEY, JSON.stringify(list));
}

function findStaffById(id) {
  const cleanId = (id || "").trim().toUpperCase();
  if (!cleanId) return null;
  const list = getStaffDirectory();
  return list.find((s) => s.id.toUpperCase() === cleanId) || null;
}

// Session Helpers
function getSession() {
  try {
    const raw = localStorage.getItem(STAFF_SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveSession(session) {
  localStorage.setItem(STAFF_SESSION_KEY, JSON.stringify(session));
}

function clearSession() {
  localStorage.removeItem(STAFF_SESSION_KEY);
}

function formatTodayDate() {
  const now = new Date();
  return now.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric"
  });
}

function applySession(session) {
  if (!session) {
    headerBranch.textContent = "AADHAAR DATA ENTRY PORTAL";
    loginScreen.classList.remove("hidden");
    entryScreen.classList.add("hidden");
    logoutBtn.classList.add("hidden");
    return;
  }

  const bank = session.bank || "Union Bank of India";
  const branch = session.branch || "SURI BRANCH";

  headerBranch.textContent = "AADHAAR DATA ENTRY PORTAL";
  staffBadgeName.textContent = session.staffName;
  staffBadgeMeta.textContent = `ID: ${session.staffId} | Bank: ${bank} | Branch: ${branch}`;
  todayDateDisplay.textContent = formatTodayDate();
  bankNameInput.value = bank;

  loginScreen.classList.add("hidden");
  entryScreen.classList.remove("hidden");
  logoutBtn.classList.remove("hidden");
}

// Login Preview & Submit
function updateStaffPreview() {
  const staff = findStaffById(staffIdInput.value);
  loginError.textContent = "";

  if (!staff) {
    staffPreviewBox.classList.add("hidden");
    previewStaffName.textContent = "-";
    previewStaffBank.textContent = "-";
    previewStaffBranch.textContent = "-";
    previewStaffStatus.textContent = "-";
    previewStaffStatus.className = "preview-badge";
    loginBtn.disabled = false;
    return;
  }

  staffPreviewBox.classList.remove("hidden");
  previewStaffName.textContent = staff.name;
  previewStaffBank.textContent = staff.bank || "Union Bank of India";
  previewStaffBranch.textContent = staff.branch || "SURI BRANCH";

  if (staff.blocked) {
    previewStaffStatus.textContent = "Blocked";
    previewStaffStatus.className = "preview-badge blocked";
    loginBtn.disabled = true;
    loginError.textContent = "This Staff ID is blocked. Please contact Admin.";
  } else {
    previewStaffStatus.textContent = "Active";
    previewStaffStatus.className = "preview-badge active";
    loginBtn.disabled = false;
  }
}

staffIdInput.addEventListener("input", updateStaffPreview);

loginForm.addEventListener("submit", (e) => {
  e.preventDefault();
  loginError.textContent = "";

  const cleanId = staffIdInput.value.trim().toUpperCase();
  if (!cleanId) {
    loginError.textContent = "Please enter your Staff ID.";
    return;
  }

  const staff = findStaffById(cleanId);
  if (!staff) {
    loginError.textContent = "Staff ID not found. Please contact Admin.";
    return;
  }

  if (staff.blocked) {
    loginError.textContent = "This Staff ID is blocked. Login not allowed.";
    return;
  }

  const session = {
    staffId: staff.id,
    staffName: staff.name,
    bank: staff.bank || "Union Bank of India",
    branch: staff.branch || "SURI BRANCH"
  };

  saveSession(session);
  applySession(session);
  staffIdInput.value = "";
  updateStaffPreview();
});

logoutBtn.addEventListener("click", () => {
  clearSession();
  applySession(null);
});

// Quick Picks in Admin Panel
function syncQuickPickHighlights() {
  quickPickBtns.forEach((btn) => {
    const targetInput = document.getElementById(btn.dataset.target);
    if (!targetInput) return;
    const isMatch = targetInput.value.trim().toUpperCase() === btn.dataset.value.trim().toUpperCase();
    btn.classList.toggle("active", isMatch);
  });
}

quickPickBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    const targetInput = document.getElementById(btn.dataset.target);
    if (!targetInput) return;
    targetInput.value = btn.dataset.value;
    syncQuickPickHighlights();
  });
});

adminStaffBank.addEventListener("input", syncQuickPickHighlights);
adminStaffBranch.addEventListener("input", syncQuickPickHighlights);

// Admin Modals & Staff Management
function openPinModal() {
  adminPinInput.value = "";
  pinError.textContent = "";
  adminPinModal.classList.remove("hidden");
  adminPinInput.focus();
}

openAdminBtn.addEventListener("click", openPinModal);
aadhaarLogo.addEventListener("dblclick", openPinModal);

closePinModalBtn.addEventListener("click", () => {
  adminPinModal.classList.add("hidden");
});

adminPinForm.addEventListener("submit", (e) => {
  e.preventDefault();
  if (adminPinInput.value.trim() === ADMIN_PIN) {
    adminPinModal.classList.add("hidden");
    resetAdminForm();
    renderAdminStaffList();
    adminPanelModal.classList.remove("hidden");
  } else {
    pinError.textContent = "Invalid Admin PIN.";
  }
});

closeAdminPanelBtn.addEventListener("click", () => {
  adminPanelModal.classList.add("hidden");
});

function resetAdminForm() {
  editOriginalId.value = "";
  adminStaffId.value = "";
  adminStaffName.value = "";
  adminStaffBank.value = "";
  adminStaffBranch.value = "";
  saveStaffBtn.textContent = "Add Staff";
  cancelEditBtn.classList.add("hidden");
  adminFormMsg.textContent = "";
  adminFormMsg.className = "status-msg";
  syncQuickPickHighlights();
}

cancelEditBtn.addEventListener("click", resetAdminForm);

adminStaffForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const id = adminStaffId.value.trim().toUpperCase();
  const name = adminStaffName.value.trim();
  const bank = adminStaffBank.value.trim();
  const branch = adminStaffBranch.value.trim();
  const originalId = editOriginalId.value.trim().toUpperCase();

  if (!id || !name || !bank || !branch) {
    adminFormMsg.textContent = "Please fill Staff ID, Name, Bank Name, and Branch Name.";
    adminFormMsg.className = "status-msg error";
    return;
  }

  const list = getStaffDirectory();

  if (originalId) {
    const duplicate = list.find((s) => s.id.toUpperCase() === id && s.id.toUpperCase() !== originalId);
    if (duplicate) {
      adminFormMsg.textContent = `Staff ID ${id} already exists.`;
      adminFormMsg.className = "status-msg error";
      return;
    }

    const idx = list.findIndex((s) => s.id.toUpperCase() === originalId);
    if (idx !== -1) {
      list[idx] = { ...list[idx], id, name, bank, branch };
      saveStaffDirectory(list);

      const sess = getSession();
      if (sess && sess.staffId.toUpperCase() === originalId) {
        sess.staffId = id;
        sess.staffName = name;
        sess.bank = bank;
        sess.branch = branch;
        saveSession(sess);
        applySession(sess);
      }

      adminFormMsg.textContent = "Staff updated successfully!";
      adminFormMsg.className = "status-msg success";
      resetAdminForm();
      renderAdminStaffList();
    }
  } else {
    if (list.some((s) => s.id.toUpperCase() === id)) {
      adminFormMsg.textContent = `Staff ID ${id} already exists.`;
      adminFormMsg.className = "status-msg error";
      return;
    }

    list.push({ id, name, bank, branch, blocked: false });
    saveStaffDirectory(list);
    resetAdminForm();
    adminFormMsg.textContent = "Staff added successfully!";
    adminFormMsg.className = "status-msg success";
    renderAdminStaffList();
  }
});

function renderAdminStaffList() {
  const list = getStaffDirectory();
  staffCountEl.textContent = list.length;
  adminStaffList.innerHTML = "";

  if (list.length === 0) {
    adminStaffList.innerHTML = '<p class="empty-list">No staff found.</p>';
    return;
  }

  list.forEach((staff) => {
    const item = document.createElement("div");
    item.className = `staff-list-item ${staff.blocked ? "is-blocked" : ""}`;

    const info = document.createElement("div");
    info.className = "staff-list-info";
    info.innerHTML = `
      <strong>${staff.name}</strong>
      <span>ID: ${staff.id} &bull; ${staff.bank || "Union Bank of India"} &bull; ${staff.branch || "SURI BRANCH"}</span>
      <span class="preview-badge ${staff.blocked ? "blocked" : "active"}">${staff.blocked ? "Blocked" : "Active"}</span>
    `;

    const actions = document.createElement("div");
    actions.className = "staff-list-actions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "btn-mini btn-edit";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", () => {
      editOriginalId.value = staff.id;
      adminStaffId.value = staff.id;
      adminStaffName.value = staff.name;
      adminStaffBank.value = staff.bank || "Union Bank of India";
      adminStaffBranch.value = staff.branch || "SURI BRANCH";
      saveStaffBtn.textContent = "Update Staff";
      cancelEditBtn.classList.remove("hidden");
      adminFormMsg.textContent = "";
      syncQuickPickHighlights();
    });

    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = `btn-mini ${staff.blocked ? "btn-unblock" : "btn-block"}`;
    toggleBtn.textContent = staff.blocked ? "Unblock" : "Block";
    toggleBtn.addEventListener("click", () => {
      const updated = getStaffDirectory().map((s) =>
        s.id.toUpperCase() === staff.id.toUpperCase() ? { ...s, blocked: !s.blocked } : s
      );
      saveStaffDirectory(updated);
      const sess = getSession();
      if (sess && sess.staffId.toUpperCase() === staff.id.toUpperCase() && !staff.blocked) {
        clearSession();
        applySession(null);
      }
      renderAdminStaffList();
      updateStaffPreview();
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn-mini btn-delete";
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", () => {
      const updated = getStaffDirectory().filter((s) => s.id.toUpperCase() !== staff.id.toUpperCase());
      saveStaffDirectory(updated);
      renderAdminStaffList();
      updateStaffPreview();
    });

    actions.append(editBtn, toggleBtn, delBtn);
    item.append(info, actions);
    adminStaffList.appendChild(item);
  });
}

// Mode Tabs (Agent / Bank / BGL)
modeTabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    modeTabs.forEach((t) => t.classList.remove("active"));
    tab.classList.add("active");
    currentMode = tab.dataset.mode;

    agentNameBox.classList.toggle("hidden", currentMode !== "Agent");
    bankBox.classList.toggle("hidden", currentMode !== "Bank");
    bglBox.classList.toggle("hidden", currentMode !== "BGL");

    if (currentMode === "Bank" && !bankNameInput.value.trim()) {
      const sess = getSession();
      bankNameInput.value = (sess && sess.bank) || "Union Bank of India";
    }
  });
});

// BGL Slip Upload
slipFileInput.addEventListener("change", () => {
  const file = slipFileInput.files && slipFileInput.files[0];
  if (!file) {
    bglSlipData = "";
    bglSlipName = "";
    slipPreview.textContent = "No file selected";
    return;
  }

  bglSlipName = file.name;
  slipPreview.textContent = `Selected: ${file.name}`;

  const reader = new FileReader();
  reader.onload = () => {
    bglSlipData = typeof reader.result === "string" ? reader.result : "";
  };
  reader.readAsDataURL(file);
});

// Work Type Chips
workChips.forEach((chip) => {
  chip.addEventListener("click", () => {
    chip.classList.toggle("active");
    if (chip.dataset.work === "Other") {
      workOtherBox.classList.toggle("hidden", !chip.classList.contains("active"));
    }
  });
});

// Offline Queue Helpers
function getQueue() {
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]");
  } catch {
    return [];
  }
}

function saveQueue(q) {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
  updateQueueUI();
}

function getSyncedCount() {
  return Number(localStorage.getItem(SYNCED_KEY) || 0);
}

function incrementSyncedCount() {
  localStorage.setItem(SYNCED_KEY, String(getSyncedCount() + 1));
  updateQueueUI();
}

function updateQueueUI() {
  const q = getQueue();
  syncedCountEl.textContent = getSyncedCount();
  queueCountEl.textContent = q.length;
  syncNowBtn.classList.toggle("hidden", q.length === 0);
}

async function sendToSheet(payload) {
  if (!GOOGLE_SHEET_WEB_APP_URL || GOOGLE_SHEET_WEB_APP_URL.includes("YOUR_GOOGLE_APPS_SCRIPT")) {
    return false;
  }

  try {
    await fetch(GOOGLE_SHEET_WEB_APP_URL, {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    return true;
  } catch {
    return false;
  }
}

// Entry Form Submit
entryForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  statusMsg.textContent = "";
  statusMsg.className = "status-msg";

  const session = getSession();
  if (!session) {
    applySession(null);
    return;
  }

  if (currentMode === "Agent" && !agentNameInput.value.trim()) {
    statusMsg.textContent = "Please enter Agent Name.";
    statusMsg.className = "status-msg error";
    return;
  }

  if (currentMode === "Bank" && !bankNameInput.value.trim()) {
    statusMsg.textContent = "Please enter Bank Name.";
    statusMsg.className = "status-msg error";
    return;
  }

  if (currentMode === "BGL" && !bglSlipName) {
    statusMsg.textContent = "Please upload BGL Slip.";
    statusMsg.className = "status-msg error";
    return;
  }

  const selectedChips = Array.from(workChips).filter((c) => c.classList.contains("active"));
  if (selectedChips.length === 0) {
    statusMsg.textContent = "Please select at least one Work Type.";
    statusMsg.className = "status-msg error";
    return;
  }

  const finalWorkTypes = selectedChips.map((c) => c.dataset.work);
  if (finalWorkTypes.includes("Other")) {
    const otherText = workOtherInput.value.trim();
    if (!otherText) {
      statusMsg.textContent = "Please specify Other Work details.";
      statusMsg.className = "status-msg error";
      return;
    }
    const idx = finalWorkTypes.indexOf("Other");
    finalWorkTypes[idx] = `Other: ${otherText}`;
  }

  const payload = {
    staffId: session.staffId,
    staffName: session.staffName,
    staffBank: session.bank || "Union Bank of India",
    branch: session.branch,
    date: new Date().toISOString().split("T")[0],
    mode: currentMode,
    agentName: currentMode === "Agent" ? agentNameInput.value.trim() : "",
    bankName: currentMode === "Bank" ? bankNameInput.value.trim() : "",
    bglSlipName: currentMode === "BGL" ? bglSlipName : "",
    bglSlipData: currentMode === "BGL" ? bglSlipData : "",
    workTypes: finalWorkTypes.join(", "),
    totalWork: Number(totalWorkInput.value),
    totalCash: Number(totalCashInput.value || 0),
    remarks: remarksInput.value.trim(),
    timestamp: new Date().toISOString()
  };

  submitBtn.disabled = true;
  submitBtn.textContent = "Submitting...";

  try {
    if (navigator.onLine) {
      const sent = await sendToSheet(payload);
      if (sent) {
        incrementSyncedCount();
        statusMsg.textContent = "Entry submitted and synced!";
        statusMsg.className = "status-msg success";
      } else {
        const q = getQueue();
        q.push(payload);
        saveQueue(q);
        statusMsg.textContent = "Saved to offline queue (Sheet URL not configured).";
        statusMsg.className = "status-msg success";
      }
    } else {
      const q = getQueue();
      q.push(payload);
      saveQueue(q);
      statusMsg.textContent = "Offline: Entry saved to queue.";
      statusMsg.className = "status-msg success";
    }

    entryForm.reset();
    bankNameInput.value = session.bank || "Union Bank of India";
    bglSlipData = "";
    bglSlipName = "";
    slipPreview.textContent = "No file selected";
    workChips.forEach((c) => c.classList.remove("active"));
    workOtherBox.classList.add("hidden");
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Submit Entry";
  }
});

// Sync Queue
syncNowBtn.addEventListener("click", async () => {
  if (!navigator.onLine) {
    statusMsg.textContent = "You are offline. Cannot sync right now.";
    statusMsg.className = "status-msg error";
    return;
  }

  const queue = getQueue();
  if (queue.length === 0) return;

  syncNowBtn.disabled = true;
  syncNowBtn.textContent = "Syncing...";

  const remaining = [];
  for (const item of queue) {
    const ok = await sendToSheet(item);
    if (ok) {
      incrementSyncedCount();
    } else {
      remaining.push(item);
    }
  }

  saveQueue(remaining);
  syncNowBtn.disabled = false;
  syncNowBtn.textContent = "Sync Queue";

  if (remaining.length === 0) {
    statusMsg.textContent = "All queued entries synced!";
    statusMsg.className = "status-msg success";
  } else {
    statusMsg.textContent = `${remaining.length} entries still pending.`;
    statusMsg.className = "status-msg error";
  }
});

// Init
getStaffDirectory();
applySession(getSession());
updateQueueUI();
