const GOOGLE_SHEET_WEB_APP_URL = "YOUR_GOOGLE_APPS_SCRIPT_WEB_APP_URL";
const QUEUE_KEY = "as_aadhaar_desk_queue";
const SYNCED_KEY = "as_aadhaar_desk_synced_count";
const STAFF_SESSION_KEY = "as_aadhaar_desk_staff_session";
const STAFF_DB_KEY = "as_aadhaar_staff_directory";
const ADMIN_PIN = "202699";

const DEFAULT_STAFF_LIST = [
  { id: "AS101", name: "Staff Member 1", branch: "SURI BRANCH", blocked: false },
  { id: "AS102", name: "Staff Member 2", branch: "SURI BRANCH", blocked: false }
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
const previewStaffBranch = document.getElementById("previewStaffBranch");
const previewStaffStatus = document.getElementById("previewStaffStatus");
const loginError = document.getElementById("loginError");
const openAdminBtn = document.getElementById("openAdminBtn");

const staffBadgeName = document.getElementById("staffBadgeName");
const staffBadgeMeta = document.getElementById("staffBadgeMeta");
const todayDateDisplay = document.getElementById("todayDateDisplay");

const modeTabs = document.querySelectorAll(".mode-tab");
const agentNameBox = document.getElementById("agentNameBox");
const bankBox = document.getElementById("bankBox");
const bglBox = document.getElementById("bglBox");
const agentNameInput = document.getElementById("agentName");
const bankNameInput = document.getElementById("bankName");
const slipFileInput = document.getElementById("slipFile");
const slipPreview = document.getElementById("slipPreview");

const workChips = document.querySelectorAll(".chip");
const workOtherBox = document.getElementById("workOtherBox");
const workOtherInput = document.getElementById("workOtherInput");
const totalWorkInput = document.getElementById("totalWork");
const totalCashInput = document.getElementById("totalCash");
const remarksInput = document.getElementById("remarks");
const entryForm = document.getElementById("entryForm");
const submitBtn = document.getElementById("submitBtn");
const statusMsg = document.getElementById("statusMsg");

const queueCountEl = document.getElementById("queueCount");
const syncedCountEl = document.getElementById("syncedCount");
const syncNowBtn = document.getElementById("syncNowBtn");

// Admin Modals
const adminPinModal = document.getElementById("adminPinModal");
const closePinModalBtn = document.getElementById("closePinModalBtn");
const adminPinForm = document.getElementById("adminPinForm");
const adminPinInput = document.getElementById("adminPinInput");
const pinError = document.getElementById("pinError");

const adminPanelModal = document.getElementById("adminPanelModal");
const closeAdminPanelBtn = document.getElementById("closeAdminPanelBtn");
const adminStaffForm = document.getElementById("adminStaffForm");
const editOriginalIdInput = document.getElementById("editOriginalId");
const adminStaffIdInput = document.getElementById("adminStaffId");
const adminStaffNameInput = document.getElementById("adminStaffName");
const adminStaffBranchInput = document.getElementById("adminStaffBranch");
const saveStaffBtn = document.getElementById("saveStaffBtn");
const cancelEditBtn = document.getElementById("cancelEditBtn");
const adminFormMsg = document.getElementById("adminFormMsg");
const staffCountEl = document.getElementById("staffCount");
const adminStaffListEl = document.getElementById("adminStaffList");

let currentMode = "Agent";
let selectedWorkTypes = [];
let bglSlipData = "";
let bglSlipName = "";
let logoTapCount = 0;
let logoTapTimer = null;

// --- STAFF DIRECTORY HELPERS ---
function getStaffList() {
  try {
    const raw = localStorage.getItem(STAFF_DB_KEY);
    if (!raw) {
      localStorage.setItem(STAFF_DB_KEY, JSON.stringify(DEFAULT_STAFF_LIST));
      return [...DEFAULT_STAFF_LIST];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [...DEFAULT_STAFF_LIST];
  } catch {
    return [...DEFAULT_STAFF_LIST];
  }
}

function saveStaffList(list) {
  localStorage.setItem(STAFF_DB_KEY, JSON.stringify(list));
}

function findStaffById(id) {
  const cleanId = (id || "").trim().toUpperCase();
  if (!cleanId) return null;
  return getStaffList().find((s) => s.id.toUpperCase() === cleanId) || null;
}

// --- LOGIN & SESSION ---
function updateStaffPreview() {
  loginError.textContent = "";
  const staff = findStaffById(staffIdInput.value);
  if (!staff) {
    staffPreviewBox.classList.add("hidden");
    return;
  }
  previewStaffName.textContent = staff.name;
  previewStaffBranch.textContent = staff.branch || "SURI BRANCH";
  if (staff.blocked) {
    previewStaffStatus.textContent = "Blocked";
    previewStaffStatus.className = "preview-badge blocked";
  } else {
    previewStaffStatus.textContent = "Active";
    previewStaffStatus.className = "preview-badge active";
  }
  staffPreviewBox.classList.remove("hidden");
}

staffIdInput.addEventListener("input", updateStaffPreview);

function applySession(session) {
  staffBadgeName.textContent = session.staffName;
  staffBadgeMeta.textContent = `ID: ${session.staffId} | Branch: ${session.branch}`;
  headerBranch.textContent = session.branch || "SURI BRANCH";
  todayDateDisplay.textContent = new Date().toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric"
  });
  loginScreen.classList.add("hidden");
  entryScreen.classList.remove("hidden");
  logoutBtn.classList.remove("hidden");
  updateQueueUI();
}

function logoutStaff() {
  localStorage.removeItem(STAFF_SESSION_KEY);
  entryScreen.classList.add("hidden");
  loginScreen.classList.remove("hidden");
  logoutBtn.classList.add("hidden");
  headerBranch.textContent = "SURI BRANCH";
  staffIdInput.value = "";
  staffPreviewBox.classList.add("hidden");
  loginError.textContent = "";
}

loginForm.addEventListener("submit", (e) => {
  e.preventDefault();
  loginError.textContent = "";
  const idVal = staffIdInput.value.trim().toUpperCase();
  if (!idVal) {
    loginError.textContent = "Please enter your Staff ID.";
    return;
  }
  const staff = findStaffById(idVal);
  if (!staff) {
    loginError.textContent = "Invalid Staff ID. Please check or contact Admin.";
    return;
  }
  if (staff.blocked) {
    loginError.textContent = "Access Denied: This Staff ID is blocked. Contact Admin.";
    return;
  }
  const session = {
    staffId: staff.id,
    staffName: staff.name,
    branch: staff.branch || "SURI BRANCH",
    loginTime: new Date().toISOString()
  };
  localStorage.setItem(STAFF_SESSION_KEY, JSON.stringify(session));
  applySession(session);
});

logoutBtn.addEventListener("click", logoutStaff);

// Restore session on load
(function restoreSession() {
  getStaffList();
  try {
    const raw = localStorage.getItem(STAFF_SESSION_KEY);
    if (!raw) return;
    const session = JSON.parse(raw);
    const staff = findStaffById(session.staffId);
    if (!staff || staff.blocked) {
      localStorage.removeItem(STAFF_SESSION_KEY);
      return;
    }
    session.staffName = staff.name;
    session.branch = staff.branch || "SURI BRANCH";
    localStorage.setItem(STAFF_SESSION_KEY, JSON.stringify(session));
    applySession(session);
  } catch {
    localStorage.removeItem(STAFF_SESSION_KEY);
  }
})();

// --- SECRET ADMIN PANEL ---
function openPinModal() {
  adminPinInput.value = "";
  pinError.textContent = "";
  adminPinModal.classList.remove("hidden");
  setTimeout(() => adminPinInput.focus(), 50);
}

openAdminBtn.addEventListener("click", openPinModal);

aadhaarLogo.addEventListener("click", () => {
  logoTapCount += 1;
  clearTimeout(logoTapTimer);
  logoTapTimer = setTimeout(() => {
    logoTapCount = 0;
  }, 2500);
  if (logoTapCount >= 5) {
    logoTapCount = 0;
    openPinModal();
  }
});

closePinModalBtn.addEventListener("click", () => {
  adminPinModal.classList.add("hidden");
});

adminPinForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const pin = adminPinInput.value.trim();
  if (pin !== ADMIN_PIN) {
    pinError.textContent = "Invalid Admin PIN.";
    return;
  }
  adminPinModal.classList.add("hidden");
  openAdminPanel();
});

function openAdminPanel() {
  resetAdminForm();
  renderAdminStaffList();
  adminPanelModal.classList.remove("hidden");
}

closeAdminPanelBtn.addEventListener("click", () => {
  adminPanelModal.classList.add("hidden");
  updateStaffPreview();
});

function resetAdminForm() {
  editOriginalIdInput.value = "";
  adminStaffIdInput.value = "";
  adminStaffNameInput.value = "";
  adminStaffBranchInput.value = "SURI BRANCH";
  saveStaffBtn.textContent = "Add Staff";
  cancelEditBtn.classList.add("hidden");
  adminFormMsg.textContent = "";
  adminFormMsg.className = "status-msg";
}

cancelEditBtn.addEventListener("click", resetAdminForm);

adminStaffForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const originalId = editOriginalIdInput.value.trim().toUpperCase();
  const newId = adminStaffIdInput.value.trim().toUpperCase();
  const newName = adminStaffNameInput.value.trim();
  const newBranch = adminStaffBranchInput.value.trim() || "SURI BRANCH";

  if (!newId || !newName) {
    adminFormMsg.textContent = "Staff ID and Name are required.";
    adminFormMsg.className = "status-msg error";
    return;
  }

  const list = getStaffList();

  if (originalId) {
    if (newId !== originalId && list.some((s) => s.id.toUpperCase() === newId)) {
      adminFormMsg.textContent = "Another staff already has this ID.";
      adminFormMsg.className = "status-msg error";
      return;
    }
    const idx = list.findIndex((s) => s.id.toUpperCase() === originalId);
    if (idx !== -1) {
      list[idx] = { ...list[idx], id: newId, name: newName, branch: newBranch };
      saveStaffList(list);
      // Sync active session if editing currently logged-in staff
      const rawSession = localStorage.getItem(STAFF_SESSION_KEY);
      if (rawSession) {
        const sess = JSON.parse(rawSession);
        if (sess.staffId.toUpperCase() === originalId) {
          sess.staffId = newId;
          sess.staffName = newName;
          sess.branch = newBranch;
          localStorage.setItem(STAFF_SESSION_KEY, JSON.stringify(sess));
          applySession(sess);
        }
      }
      resetAdminForm();
      adminFormMsg.textContent = "Staff updated successfully.";
      adminFormMsg.className = "status-msg success";
    }
  } else {
    if (list.some((s) => s.id.toUpperCase() === newId)) {
      adminFormMsg.textContent = "Staff ID already exists.";
      adminFormMsg.className = "status-msg error";
      return;
    }
    list.push({ id: newId, name: newName, branch: newBranch, blocked: false });
    saveStaffList(list);
    resetAdminForm();
    adminFormMsg.textContent = "Staff added successfully.";
    adminFormMsg.className = "status-msg success";
  }

  renderAdminStaffList();
});

function renderAdminStaffList() {
  const list = getStaffList();
  staffCountEl.textContent = list.length;
  adminStaffListEl.innerHTML = "";

  if (list.length === 0) {
    adminStaffListEl.innerHTML = "<p class='section-subtitle'>No staff registered.</p>";
    return;
  }

  list.forEach((staff) => {
    const item = document.createElement("div");
    item.className = `staff-item ${staff.blocked ? "is-blocked" : ""}`;

    const info = document.createElement("div");
    info.className = "staff-item-info";
    info.innerHTML = `
      <strong>${staff.id} — ${staff.name}</strong>
      <small>${staff.branch} | ${staff.blocked ? "BLOCKED" : "Active"}</small>
    `;

    const actions = document.createElement("div");
    actions.className = "staff-item-actions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "btn-sm btn-edit";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", () => {
      editOriginalIdInput.value = staff.id;
      adminStaffIdInput.value = staff.id;
      adminStaffNameInput.value = staff.name;
      adminStaffBranchInput.value = staff.branch || "SURI BRANCH";
      saveStaffBtn.textContent = "Update Staff";
      cancelEditBtn.classList.remove("hidden");
      adminFormMsg.textContent = "";
    });

    const blockBtn = document.createElement("button");
    blockBtn.type = "button";
    blockBtn.className = `btn-sm ${staff.blocked ? "btn-unblock" : "btn-block"}`;
    blockBtn.textContent = staff.blocked ? "Unblock" : "Block";
    blockBtn.addEventListener("click", () => {
      const updated = getStaffList().map((s) =>
        s.id.toUpperCase() === staff.id.toUpperCase() ? { ...s, blocked: !s.blocked } : s
      );
      saveStaffList(updated);
      renderAdminStaffList();
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn-sm btn-delete";
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", () => {
      const updated = getStaffList().filter(
        (s) => s.id.toUpperCase() !== staff.id.toUpperCase()
      );
      saveStaffList(updated);
      renderAdminStaffList();
    });

    actions.append(editBtn, blockBtn, delBtn);
    item.append(info, actions);
    adminStaffListEl.appendChild(item);
  });
}

// --- MODE & WORK TYPE CONTROLS ---
modeTabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    modeTabs.forEach((t) => t.classList.remove("active"));
    tab.classList.add("active");
    currentMode = tab.dataset.mode;

    agentNameBox.classList.toggle("hidden", currentMode !== "Agent");
    bankBox.classList.toggle("hidden", currentMode !== "Bank");
    bglBox.classList.toggle("hidden", currentMode !== "BGL");
  });
});

slipFileInput.addEventListener("change", () => {
  const file = slipFileInput.files[0];
  if (!file) {
    bglSlipData = "";
    bglSlipName = "";
    slipPreview.textContent = "No file selected";
    return;
  }
  bglSlipName = file.name;
  slipPreview.textContent = `Selected: ${file.name} (${Math.round(file.size / 1024)} KB)`;
  const reader = new FileReader();
  reader.onload = () => {
    bglSlipData = reader.result;
  };
  reader.readAsDataURL(file);
});

workChips.forEach((chip) => {
  chip.addEventListener("click", () => {
    const work = chip.dataset.work;
    chip.classList.toggle("active");
    if (selectedWorkTypes.includes(work)) {
      selectedWorkTypes = selectedWorkTypes.filter((w) => w !== work);
    } else {
      selectedWorkTypes.push(work);
    }
    workOtherBox.classList.toggle("hidden", !selectedWorkTypes.includes("Other"));
  });
});

// --- OFFLINE QUEUE & SUBMISSION ---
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
  return parseInt(localStorage.getItem(SYNCED_KEY) || "0", 10);
}

function incrementSyncedCount() {
  localStorage.setItem(SYNCED_KEY, String(getSyncedCount() + 1));
  updateQueueUI();
}

function updateQueueUI() {
  const q = getQueue();
  queueCountEl.textContent = q.length;
  syncedCountEl.textContent = getSyncedCount();
  syncNowBtn.classList.toggle("hidden", q.length === 0);
}

async function sendToSheet(payload) {
  if (!GOOGLE_SHEET_WEB_APP_URL || GOOGLE_SHEET_WEB_APP_URL === "YOUR_GOOGLE_APPS_SCRIPT_WEB_APP_URL") {
    return false;
  }
  const res = await fetch(GOOGLE_SHEET_WEB_APP_URL, {
    method: "POST",
    mode: "no-cors",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  return Boolean(res);
}

async function syncQueue() {
  const q = getQueue();
  if (q.length === 0 || !navigator.onLine) return;
  const remaining = [];
  for (const item of q) {
    try {
      const ok = await sendToSheet(item);
      if (ok) {
        incrementSyncedCount();
      } else {
        remaining.push(item);
      }
    } catch {
      remaining.push(item);
    }
  }
  saveQueue(remaining);
}

syncNowBtn.addEventListener("click", syncQueue);
window.addEventListener("online", syncQueue);

entryForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  statusMsg.textContent = "";
  statusMsg.className = "status-msg";

  const session = JSON.parse(localStorage.getItem(STAFF_SESSION_KEY) || "null");
  if (!session) {
    logoutStaff();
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
  if (selectedWorkTypes.length === 0) {
    statusMsg.textContent = "Please select at least one Work Type.";
    statusMsg.className = "status-msg error";
    return;
  }
  if (selectedWorkTypes.includes("Other") && !workOtherInput.value.trim()) {
    statusMsg.textContent = "Please specify Other work details.";
    statusMsg.className = "status-msg error";
    return;
  }

  const finalWorkTypes = selectedWorkTypes.map((w) =>
    w === "Other" ? `Other: ${workOtherInput.value.trim()}` : w
  );

  const payload = {
    staffId: session.staffId,
    staffName: session.staffName,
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
    bankNameInput.value = "Union Bank of India";
    slipPreview.textContent = "No file selected";
    bglSlipData = "";
    bglSlipName = "";
    selectedWorkTypes = [];
    workChips.forEach((c) => c.classList.remove("active"));
    workOtherBox.classList.add("hidden");
  } catch {
    const q = getQueue();
    q.push(payload);
    saveQueue(q);
    statusMsg.textContent = "Network error: Entry saved to offline queue.";
    statusMsg.className = "status-msg success";
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Submit Entry";
  }
});
