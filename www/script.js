const GOOGLE_SHEET_WEB_APP_URL = "YOUR_GOOGLE_APPS_SCRIPT_WEB_APP_URL";
const QUEUE_KEY = "as_aadhaar_desk_queue";
const SYNCED_KEY = "as_aadhaar_desk_synced_count";

let currentMode = "agent";
let selectedChips = new Set();
let bglSlipData = null;

document.addEventListener("DOMContentLoaded", () => {
  const autoDateInput = document.getElementById("autoDate");
  const modeTabs = document.querySelectorAll(".mode-tab");
  const chips = document.querySelectorAll(".chip");
  const bglSlipAttach = document.getElementById("bglSlipAttach");
  const form = document.getElementById("workEntryForm");

  // Set automatic today date
  const today = new Date().toISOString().split("T")[0];
  if (autoDateInput) {
    autoDateInput.value = today;
  }

  // Mode switching
  modeTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      modeTabs.forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      currentMode = tab.dataset.mode;
      updateModeVisibility();
    });
  });

  // Chip selection
  chips.forEach((chip) => {
    chip.addEventListener("click", () => {
      const val = chip.dataset.value;
      if (selectedChips.has(val)) {
        selectedChips.delete(val);
        chip.classList.remove("selected");
      } else {
        selectedChips.add(val);
        chip.classList.add("selected");
      }
    });
  });

  // File reader for BGL slip attachment
  if (bglSlipAttach) {
    bglSlipAttach.addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (!file) {
        bglSlipData = null;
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
      };
      reader.readAsDataURL(file);
    });
  }

  // Form submit
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const entry = {
      id: Date.now().toString(),
      mode: currentMode,
      date: document.getElementById("autoDate").value,
      customerName: document.getElementById("customerName").value.trim(),
      agentName: document.getElementById("agentName").value.trim(),
      workDetails: Array.from(selectedChips).join(", "),
      taskStatus: document.getElementById("taskStatus").value,
      bankAmount: document.getElementById("bankAmount").value || "0",
      bglAmount: document.getElementById("bglAmount").value || "0",
      bglDeposit: document.getElementById("bglDeposit").value || "0",
      expenses: document.getElementById("expenses").value || "0",
      slipBase64: bglSlipData ? bglSlipData.slipBase64 : "",
      slipName: bglSlipData ? bglSlipData.slipName : "",
      slipMimeType: bglSlipData ? bglSlipData.slipMimeType : ""
    };

    enqueueEntry(entry);
    showStatus("Saved to queue. Syncing...", "success");
    resetFormFields(today);
    await syncQueue();
  });

  window.addEventListener("online", syncQueue);
  updateModeVisibility();
  updateCounts();
  syncQueue();
});

function updateModeVisibility() {
  const fields = document.querySelectorAll(".mode-field");
  fields.forEach((field) => {
    if (field.classList.contains(`mode-${currentMode}`)) {
      field.classList.remove("hidden");
    } else {
      field.classList.add("hidden");
    }
  });
}

function resetFormFields(today) {
  document.getElementById("customerName").value = "";
  document.getElementById("agentName").value = "";
  document.getElementById("bankAmount").value = "";
  document.getElementById("bglAmount").value = "";
  document.getElementById("bglDeposit").value = "";
  document.getElementById("expenses").value = "";
  document.getElementById("bglSlipAttach").value = "";
  document.getElementById("autoDate").value = today;
  selectedChips.clear();
  document.querySelectorAll(".chip").forEach((c) => c.classList.remove("selected"));
  bglSlipData = null;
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
  updateCounts();
}

function enqueueEntry(entry) {
  const queue = getQueue();
  queue.push(entry);
  saveQueue(queue);
}

function getSyncedCount() {
  return parseInt(localStorage.getItem(SYNCED_KEY) || "0", 10);
}

function incrementSyncedCount() {
  localStorage.setItem(SYNCED_KEY, String(getSyncedCount() + 1));
}

function updateCounts() {
  const syncedEl = document.getElementById("syncedCount");
  const unuploadedEl = document.getElementById("unuploadedCount");
  if (syncedEl) syncedEl.textContent = String(getSyncedCount());
  if (unuploadedEl) unuploadedEl.textContent = String(getQueue().length);
}

function showStatus(msg, type) {
  const statusEl = document.getElementById("statusMsg");
  if (!statusEl) return;
  statusEl.textContent = msg;
  statusEl.className = `status-msg ${type || ""}`;
}

async function syncQueue() {
  const queue = getQueue();
  if (!queue.length) return;
  if (!navigator.onLine) {
    showStatus("Offline: queued for sync.", "error");
    return;
  }
  if (!GOOGLE_SHEET_WEB_APP_URL || GOOGLE_SHEET_WEB_APP_URL === "YOUR_GOOGLE_APPS_SCRIPT_WEB_APP_URL") {
    showStatus("Queued locally (configure Web App URL to sync).", "success");
    return;
  }

  const remaining = [];
  for (const item of queue) {
    try {
      const res = await fetch(GOOGLE_SHEET_WEB_APP_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(item)
      });
      if (res.ok) {
        incrementSyncedCount();
      } else {
        remaining.push(item);
      }
    } catch {
      remaining.push(item);
    }
  }
  saveQueue(remaining);
  if (remaining.length === 0) {
    showStatus("All entries synced!", "success");
  } else {
    showStatus(`${remaining.length} entry(s) pending sync.`, "error");
  }
}
