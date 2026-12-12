const GOOGLE_SHEET_WEB_APP_URL = "YOUR_GOOGLE_APPS_SCRIPT_WEB_APP_URL";
const QUEUE_KEY = "as_aadhaar_desk_queue";
const SYNCED_KEY = "as_aadhaar_desk_synced_count";
const STAFF_SESSION_KEY = "as_aadhaar_desk_staff_session";

let currentMode = "agent";
let selectedChips = new Set();
let bglSlipData = null;
let currentStaff = null;

document.addEventListener("DOMContentLoaded", () => {
  const loginScreen = document.getElementById("loginScreen");
  const entryScreen = document.getElementById("entryScreen");
  const loginForm = document.getElementById("loginForm");
  const logoutBtn = document.getElementById("logoutBtn");
  const staffBadgeName = document.getElementById("staffBadgeName");
  const staffBadgeMeta = document.getElementById("staffBadgeMeta");

  const todayDateDisplay = document.getElementById("todayDateDisplay");
  const modeTabs = document.querySelectorAll(".mode-tab");
  const agentNameBox = document.getElementById("agentNameBox");
  const bankBox = document.getElementById("bankBox");
  const bglBox = document.getElementById("bglBox");
  const slipFileInput = document.getElementById("slipFile");
  const slipPreview = document.getElementById("slipPreview");
  const chips = document.querySelectorAll(".chip");
  const workOtherBox = document.getElementById("workOtherBox");
  const workOtherInput = document.getElementById("workOtherInput");
  const entryForm = document.getElementById("entryForm");
  const submitBtn = document.getElementById("submitBtn");
  const statusMsg = document.getElementById("statusMsg");

  // Automatic today date
  const today = new Date().toISOString().split("T")[0];
  if (todayDateDisplay) {
    todayDateDisplay.textContent = today;
  }

  function showEntryScreen(staff) {
    currentStaff = staff;
    if (staffBadgeName) staffBadgeName.textContent = staff.staffName;
    if (staffBadgeMeta) {
      staffBadgeMeta.textContent = `ID: ${staff.staffId} • Branch: ${staff.staffBranch}`;
    }
    loginScreen.classList.add("hidden");
    entryScreen.classList.remove("hidden");
    logoutBtn.classList.remove("hidden");
  }

  function showLoginScreen() {
    currentStaff = null;
    entryScreen.classList.add("hidden");
    logoutBtn.classList.add("hidden");
    loginScreen.classList.remove("hidden");
  }

  // Restore staff session from storage
  try {
    const savedSession = sessionStorage.getItem(STAFF_SESSION_KEY) || localStorage.getItem(STAFF_SESSION_KEY);
    if (savedSession) {
      const parsed = JSON.parse(savedSession);
      if (parsed && parsed.staffName && parsed.staffId && parsed.staffBranch) {
        showEntryScreen(parsed);
      }
    }
  } catch (e) {
    console.error("Failed to restore staff session", e);
  }

  // Handle staff login
  loginForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const staffName = document.getElementById("loginStaffName").value.trim();
    const staffId = document.getElementById("loginStaffId").value.trim();
    const staffBranch = document.getElementById("loginStaffBranch").value.trim();

    if (!staffName || !staffId || !staffBranch) return;

    const staff = {
      staffName,
      staffId,
      staffBranch,
      loggedInBy: `${staffName} (${staffId})`
    };

    sessionStorage.setItem(STAFF_SESSION_KEY, JSON.stringify(staff));
    localStorage.setItem(STAFF_SESSION_KEY, JSON.stringify(staff));
    showEntryScreen(staff);
  });

  // Handle logout
  logoutBtn.addEventListener("click", () => {
    sessionStorage.removeItem(STAFF_SESSION_KEY);
    localStorage.removeItem(STAFF_SESSION_KEY);
    loginForm.reset();
    showLoginScreen();
  });

  // Mode tabs (Agent / Bank / BGL)
  modeTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      modeTabs.forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      currentMode = tab.dataset.mode;

      agentNameBox.classList.toggle("hidden", currentMode !== "agent");
      bankBox.classList.toggle("hidden", currentMode !== "bank");
      bglBox.classList.toggle("hidden", currentMode !== "bgl");
    });
  });

  // Work chips
  chips.forEach((chip) => {
    chip.addEventListener("click", () => {
      const work = chip.dataset.work;
      if (selectedChips.has(work)) {
        selectedChips.delete(work);
        chip.classList.remove("selected");
      } else {
        selectedChips.add(work);
        chip.classList.add("selected");
      }
      workOtherBox.classList.toggle("hidden", !selectedChips.has("Other"));
    });
  });

  // BGL slip file upload -> slipBase64, slipName, slipMimeType
  slipFileInput.addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) {
      bglSlipData = null;
      slipPreview.textContent = "No file selected";
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result || "";
      const base64 = result.includes(",") ? result.split(",")[1] : result;
      bglSlipData = {
        slipBase64: base64,
        slipName: file.name,
        slipMimeType: file.type || "application/octet-stream"
      };
      slipPreview.textContent = `Selected: ${file.name}`;
    };
    reader.readAsDataURL(file);
  });

  function setStatus(msg, isError = false) {
    statusMsg.textContent = msg;
    statusMsg.className = "status-msg " + (isError ? "error" : "success");
  }

  function getQueue() {
    try {
      return JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]");
    } catch {
      return [];
    }
  }

  function saveQueue(queue) {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  }

  async function sendPayload(payload) {
    if (!GOOGLE_SHEET_WEB_APP_URL || GOOGLE_SHEET_WEB_APP_URL.includes("YOUR_GOOGLE_APPS_SCRIPT")) {
      throw new Error("Google Apps Script URL not configured");
    }
    const res = await fetch(GOOGLE_SHEET_WEB_APP_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error("Network error");
    return res.json().catch(() => ({ status: "ok" }));
  }

  // Submit entry
  entryForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentStaff) {
      setStatus("Please log in first.", true);
      return;
    }

    const workList = Array.from(selectedChips);
    if (workList.includes("Other") && workOtherInput.value.trim()) {
      workList.push(workOtherInput.value.trim());
    }

    const payload = {
      date: today,
      mode: currentMode,
      agentName: currentMode === "agent" ? document.getElementById("agentName").value.trim() : "",
      bankName: currentMode === "bank" ? document.getElementById("bankName").value.trim() : "",
      workTypes: workList.join(", "),
      totalWork: Number(document.getElementById("totalWork").value || 0),
      totalCash: Number(document.getElementById("totalCash").value || 0),
      remarks: document.getElementById("remarks").value.trim(),
      slipBase64: currentMode === "bgl" && bglSlipData ? bglSlipData.slipBase64 : "",
      slipName: currentMode === "bgl" && bglSlipData ? bglSlipData.slipName : "",
      slipMimeType: currentMode === "bgl" && bglSlipData ? bglSlipData.slipMimeType : "",
      staffName: currentStaff.staffName,
      staffId: currentStaff.staffId,
      staffBranch: currentStaff.staffBranch,
      loggedInBy: currentStaff.loggedInBy,
      submittedAt: new Date().toISOString()
    };

    submitBtn.disabled = true;
    setStatus("Submitting entry...");

    try {
      await sendPayload(payload);
      const synced = Number(localStorage.getItem(SYNCED_KEY) || 0) + 1;
      localStorage.setItem(SYNCED_KEY, String(synced));
      setStatus("Entry submitted successfully!");
    } catch (err) {
      const queue = getQueue();
      queue.push(payload);
      saveQueue(queue);
      setStatus(`Saved offline (${queue.length} queued).`);
    } finally {
      submitBtn.disabled = false;
      entryForm.reset();
      selectedChips.clear();
      chips.forEach((c) => c.classList.remove("selected"));
      workOtherBox.classList.add("hidden");
      bglSlipData = null;
      slipPreview.textContent = "No file selected";
    }
  });
});
