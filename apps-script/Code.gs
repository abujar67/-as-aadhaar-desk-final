const DATA_PROPERTY = "AS_AADHAAR_DESK_DATA";
const SPREADSHEET_PROPERTY = "AS_AADHAAR_DESK_SPREADSHEET_ID";
const ADMIN_PIN_PROPERTY = "AS_AADHAAR_DESK_ADMIN_PIN";
const ADMIN_MOBILE_PROPERTY = "AS_AADHAAR_DESK_ADMIN_MOBILE";
const DATA_SHEET_NAME = "AppData";
const DATA_CHUNK_SIZE = 40000;
const SESSION_TTL_SECONDS = 21600;
const LOGIN_ATTEMPT_TTL_SECONDS = 900;
const MAX_LOGIN_ATTEMPTS = 5;
const TELEGRAM_BOT_TOKEN_PROPERTY = "TELEGRAM_BOT_TOKEN";
const TELEGRAM_ADMIN_CHAT_ID_PROPERTY = "TELEGRAM_ADMIN_CHAT_ID";

function doGet() {
  return jsonOutput_({ success: false, message: "Use the staff login in the app to access shared data." });
}

function doPost(event) {
  try {
    const request = JSON.parse(event.postData.contents || "{}");
    const action = String(request.action || "");

    // Login and read-only requests do not write shared data, so they must not
    // wait behind a long-running sync operation.
    if (action === "login") return jsonOutput_(login_(request));

    if (action === "adminBackupStatus" || action === "adminBackupNow") {
      const data = loadData_();
      const user = getSessionUser_(request.sessionToken, data);
      requireRole_(user, "ADMIN");
      if (action === "adminBackupStatus") return jsonOutput_({ success: true, data: getBackupStatus_() });
      const lock = LockService.getScriptLock();
      lock.waitLock(30000);
      try {
        const backup = createDailyDriveBackup_();
        return jsonOutput_({ success: true, data: backup });
      } finally { lock.releaseLock(); }
    }


    if (action === "adminImportSuriDataset") {
      const lock = LockService.getScriptLock();
      lock.waitLock(30000);
      try {
        const current = loadData_();
        const user = getSessionUser_(request.sessionToken, current);
        requireRole_(user, "ADMIN");
        const source = request.data;
        if (!source || typeof source !== "object" || Array.isArray(source)) throw new Error("Invalid Suri dataset.");
        if (Number(source.recordCount) !== 1293 || !Array.isArray(source.entries) || source.entries.length !== 1293) throw new Error("Import stopped: dataset must contain exactly 1,293 entries.");
        if (!Array.isArray(source.associates) || source.associates.length !== 31) throw new Error("Import stopped: dataset must contain exactly 31 Associates.");
        if (String(source.bankName || "").trim() !== "UNION BANK OF INDIA" || String(source.branchName || "").trim() !== "SURI BRANCH") throw new Error("Import stopped: Bank/Branch does not match SURI BRANCH.");
        const counts = { agent: 0, bank: 0, bgl: 0 };
        const ids = {};
        source.entries.forEach(function (item) {
          if (!item || !item.id || ids[String(item.id)]) throw new Error("Import stopped: an entry ID is missing or duplicated.");
          ids[String(item.id)] = true;
          if (String(item.bankName || "").trim() !== "UNION BANK OF INDIA" || String(item.branchName || "").trim() !== "SURI BRANCH") throw new Error("Import stopped: an entry has a different Bank/Branch.");
          if (!Object.prototype.hasOwnProperty.call(counts, item.type)) throw new Error("Import stopped: unsupported entry type.");
          counts[item.type]++;
        });
        if (counts.agent !== 1194 || counts.bank !== 56 || counts.bgl !== 43) throw new Error("Import stopped: entry type totals do not match the verified dataset.");
        const agents = {};
        source.associates.forEach(function (associate) {
          const name = String(associate && associate.name || "").trim();
          const rate = Number(associate && associate.rate);
          const key = name.toLowerCase();
          if (!name || Object.prototype.hasOwnProperty.call(agents, key) || !Number.isFinite(rate) || rate < 0) throw new Error("Import stopped: an Associate name/rate is invalid or duplicated.");
          agents[key] = { name: name, rate: rate, testOnly: false, discountPercent: Math.max(0, (300 - rate) / 300 * 100) };
        });
        // Replace only the test entries and Associate master rates.
        // Preserve existing staff accounts, payments, salary payments, and attendance.
        const replacement = {
          version: 3,
          syncedAt: new Date().toISOString(),
          staff: current.staff || [],
          entries: source.entries,
          agents: agents,
          payments: current.payments || [],
          salaryPayments: current.salaryPayments || [],
          attendance: current.attendance || []
        };
        saveData_(replacement);
        return jsonOutput_({ success: true, data: { counts: counts, totalEntries: replacement.entries.length, associateCount: Object.keys(agents).length, preserved: { staff: replacement.staff.length, payments: replacement.payments.length, salaryPayments: replacement.salaryPayments.length, attendance: replacement.attendance.length } } });
      } finally {
        lock.releaseLock();
      }
    }

    if (action === "weeklyFundAddEvent") {
      const lock = LockService.getScriptLock();
      lock.waitLock(30000);
      try {
        const data = loadData_();
        const user = getSessionUser_(request.sessionToken, data);
        requireRole_(user, "ADMIN");
        return jsonOutput_({ success: true, data: saveWeeklyFundEvent_(request.data || {}, user) });
      } finally { lock.releaseLock(); }
    }
    if (action === "adminReportsLoad") {
      const data = loadData_();
      const user = getSessionUser_(request.sessionToken, data);
      requireRole_(user, "ADMIN");
      return jsonOutput_({ success: true, data: loadAdminReportSheets_() });
    }
    if (action === "saveDailyClosing") {
      const lock = LockService.getScriptLock();
      lock.waitLock(30000);
      try {
        const data = loadData_();
        const user = getSessionUser_(request.sessionToken, data);
        requireRole_(user, "ADMIN");
        return jsonOutput_({ success: true, data: saveDailyClosing_(request.data || {}, user) });
      } finally { lock.releaseLock(); }
    }

    if (action === "load" || action === "adminLoad" || action === "syncError") {
      const data = loadData_();
      const user = getSessionUser_(request.sessionToken, data);
      if (action === "load") {
        return jsonOutput_({ success: true, data: dataForRole_(data, user) });
      }
      if (action === "syncError") {
        const details = request.data && typeof request.data === "object" ? request.data : {};
        sendTelegramSafely_("⚠️ CLOUD SYNC ERROR\nUser: " + user.name + "\nRole: " + user.role + "\nMobile: " + user.mobileNumber + "\nTime: " + telegramNow_() + "\nError: " + safeTelegramText_(details.message || "Unknown sync error", 500));
        return jsonOutput_({ success: true });
      }
      requireRole_(user, "ADMIN");
      return jsonOutput_({ success: true, data: publicData_(data) });
    }

    // Only write operations need the script-wide lock. This protects the
    // read-modify-write sequence while allowing logins and data reads to run.
    if (action === "sync" || action === "adminSync") {
      const lock = LockService.getScriptLock();
      lock.waitLock(30000);
      try {
        const data = loadData_();
        const user = getSessionUser_(request.sessionToken, data);
        if (action === "sync") return jsonOutput_(syncForRole_(request.data, data, user));
        requireRole_(user, "ADMIN");
        const incoming = normalizeData_(request.data);
        incoming.staff = preserveStoredPins_(incoming.staff, data.staff);
        recordEntryAuditChanges_(data.entries, incoming.entries, user, "Entry");
        recordEntryAuditChanges_(data.payments, incoming.payments, user, "Associate Payment");
        saveData_(incoming);
        notifyDataChanges_(data, incoming, user, true);
        return jsonOutput_({ success: true, syncedAt: new Date().toISOString() });
      } finally {
        lock.releaseLock();
      }
    }

    return jsonOutput_({ success: false, message: "Unsupported action." });
  } catch (error) {
    return jsonOutput_({ success: false, message: error && error.message ? error.message : "Request failed." });
  }
}

function login_(request) {
  const mobileNumber = normalizeMobile_(request.mobileNumber);
  const pin = String(request.pin || "").trim();
  const staffId = String(request.staffId || "").trim().toLowerCase();
  const requestedRole = String(request.role || "").toUpperCase();
  if (!mobileNumber || (requestedRole === "ADMIN" && !pin) || (requestedRole !== "ADMIN" && !staffId)) {
    logLoginActivity_({ status:"FAILED", staffId:staffId, mobileNumber:mobileNumber, role:requestedRole, device:request.userAgent, reason:"Required login details missing" });
    throw new Error(requestedRole === "ADMIN" ? "Enter admin mobile number and PIN." : "Enter Staff ID and mobile number.");
  }
  if (["STAFF", "ADMIN"].indexOf(requestedRole) === -1) throw new Error("Select a valid login role.");

  const cache = CacheService.getScriptCache();
  const attemptsKey = loginAttemptsKey_(mobileNumber);
  const attempts = Number(cache.get(attemptsKey) || 0);
  if (attempts >= MAX_LOGIN_ATTEMPTS) {
    logLoginActivity_({ status:"FAILED", staffId:staffId, mobileNumber:mobileNumber, role:requestedRole, device:request.userAgent, reason:"Login temporarily blocked after repeated failures" });
    throw new Error("Too many login attempts. Try again in 15 minutes.");
  }

  const properties = PropertiesService.getScriptProperties();
  const adminMobile = normalizeMobile_(properties.getProperty("AS_AADHAAR_DESK_ADMIN_MOBILE"));
  const adminPin = String(properties.getProperty(ADMIN_PIN_PROPERTY) || "");
  let user;
  if (requestedRole === "ADMIN") {
    if (!adminMobile || !adminPin) throw new Error("Admin login is not configured in Script Properties.");
    if (mobileNumber !== adminMobile || pin !== adminPin) {
      cache.put(attemptsKey, String(attempts + 1), LOGIN_ATTEMPT_TTL_SECONDS);
      logLoginActivity_({ status:"FAILED", staffId:"ADMIN", mobileNumber:mobileNumber, role:"ADMIN", device:request.userAgent, reason:"Incorrect admin mobile number or PIN" });
      sendTelegramSafely_("🚫 FAILED ADMIN LOGIN\nMobile: " + mobileNumber + "\nTime: " + telegramNow_() + "\nDevice: " + safeTelegramText_(request.userAgent || "Not available", 180));
      throw new Error("Admin mobile number or PIN is incorrect.");
    }
    user = { id: adminMobile, mobileNumber: adminMobile, name: "ADMIN", role: "ADMIN", status: "Active" };
  } else {
    const staff = loadData_().staff.find(function (member) {
      return String(member.customId || "").trim().toLowerCase() === staffId && normalizeMobile_(member.mobileNumber || member.id) === mobileNumber;
    });
    const rawStoredRole = String(staff && staff.role || "STAFF").toUpperCase();
    const storedRole = ["OPERATOR", "SUPERVISOR"].includes(rawStoredRole) ? "STAFF" : rawStoredRole;
    if (!staff || staff.status !== "Active" || storedRole !== requestedRole) {
      cache.put(attemptsKey, String(attempts + 1), LOGIN_ATTEMPT_TTL_SECONDS);
      logLoginActivity_({ status:"FAILED", staffId:staffId, staffName:staff ? staff.name : "", mobileNumber:staff ? normalizeMobile_(staff.mobileNumber || staff.id) : mobileNumber, role:requestedRole, device:request.userAgent, reason:"Invalid ID/mobile, role mismatch or inactive account" });
      sendTelegramSafely_("🚫 FAILED STAFF LOGIN\nStaff ID: " + staffId + "\nMobile: " + mobileNumber + "\nSelected role: " + requestedRole + "\nTime: " + telegramNow_() + "\nDevice: " + safeTelegramText_(request.userAgent || "Not available", 180));
      throw new Error("Staff ID, mobile number or selected role is incorrect, or the account is inactive.");
    }
    user = { id: staff.id, mobileNumber: mobileNumber, name: staff.name, role: storedRole, status: staff.status, bankName: String(staff.bankName || staff.bank || "").trim(), branchName: String(staff.branchName || staff.branch || "").trim() };
  }

  cache.remove(attemptsKey);
  const sessionToken = Utilities.getUuid() + Utilities.getUuid();
  cache.put("desk_session_" + sessionToken, JSON.stringify({ mobileNumber: user.mobileNumber, role: user.role }), SESSION_TTL_SECONDS);
  const latestData = loadData_();
  logLoginActivity_({ status:"SUCCESS", staffId:user.role === "ADMIN" ? "ADMIN" : (staffId || user.id), staffName:user.name, mobileNumber:user.mobileNumber, role:user.role, device:request.userAgent, reason:"" });
  sendTelegramSafely_("✅ " + (user.role === "ADMIN" ? "ADMIN LOGIN" : "STAFF LOGIN") + "\nName: " + user.name + "\nStaff ID: " + (user.role === "ADMIN" ? "Admin" : staffId) + "\nMobile: " + user.mobileNumber + "\nTime: " + telegramNow_() + "\nDevice: " + safeTelegramText_(request.userAgent || "Not available", 180));
  return { success: true, sessionToken: sessionToken, role: user.role, profile: { id: user.id, name: user.name, mobileNumber: user.mobileNumber, role: user.role, bankName: user.bankName || "", branchName: user.branchName || "" }, data: dataForRole_(latestData, user) };
}

function getSessionUser_(sessionToken, data) {
  if (!sessionToken) throw new Error("Your session has expired. Log in again.");
  const cached = CacheService.getScriptCache().get("desk_session_" + sessionToken);
  if (!cached) throw new Error("Your session has expired. Log in again.");
  let session;
  try { session = JSON.parse(cached); } catch (_) { throw new Error("Invalid session. Log in again."); }
  const mobileNumber = normalizeMobile_(session.mobileNumber);
  const role = String(session.role || "").toUpperCase();
  if (role === "ADMIN") {
    const properties = PropertiesService.getScriptProperties();
    if (mobileNumber !== normalizeMobile_(properties.getProperty("AS_AADHAAR_DESK_ADMIN_MOBILE"))) {
      throw new Error("Admin session is no longer valid. Log in again.");
    }
    return { id: mobileNumber, mobileNumber: mobileNumber, name: "ADMIN", role: "ADMIN", status: "Active" };
  }
  const staff = data.staff.find(function (member) {
    return normalizeMobile_(member.mobileNumber || member.id) === mobileNumber;
  });
  const storedRole = ["OPERATOR", "SUPERVISOR"].includes(String(staff && staff.role || "OPERATOR").toUpperCase())
    ? "STAFF"
    : String(staff && staff.role || "STAFF").toUpperCase();
  if (!staff || staff.status !== "Active" || storedRole !== role) {
    CacheService.getScriptCache().remove("desk_session_" + sessionToken);
    throw new Error("This staff account is inactive or its role changed. Log in again.");
  }
  return { id: staff.id, mobileNumber: mobileNumber, name: staff.name, role: storedRole, status: staff.status, bankName: String(staff.bankName || staff.bank || "").trim(), branchName: String(staff.branchName || staff.branch || "").trim() };
}

function requireRole_(user, requiredRole) {
  if (!user || user.role !== requiredRole) throw new Error("Access denied. This action is available to Admin only.");
}

function dataForRole_(data, user) {
  const safe = publicData_(data);
  if (user.role === "ADMIN") return safe;
  if (user.role === "STAFF" || user.role === "SUPERVISOR" || user.role === "OPERATOR") {
    // Staff can access all records (Associate, Bank and BGL) belonging to
    // their exact Bank + Branch. This enables branch-wide historical data sharing.
    const bank = normalizeScopeValue_(user.bankName);
    const branch = normalizeScopeValue_(user.branchName);
    function recordScope_(item) {
      let recordBank = item.bankName || item.bank || "";
      let recordBranch = item.branchName || item.branch || "";
      if (!recordBank || !recordBranch) {
        const owner = safe.staff.find(function (member) {
          const mobile = normalizeMobile_(member.mobileNumber || member.id);
          return String(member.id || "") === String(item.staffId || "") ||
            mobile === normalizeMobile_(item.staffMobileNumber || "") ||
            mobile === normalizeMobile_(item.staffId || "");
        });
        if (owner) {
          recordBank = recordBank || owner.bankName || owner.bank || "";
          recordBranch = recordBranch || owner.branchName || owner.branch || "";
        }
      }
      return normalizeScopeValue_(recordBank) === bank && normalizeScopeValue_(recordBranch) === branch;
    }
    safe.entries = safe.entries.filter(function (item) {
      return !!bank && !!branch && recordScope_(item);
    });
    safe.payments = bank && branch ? safe.payments.filter(recordScope_) : [];
    safe.salaryPayments = [];
    safe.attendance = [];
    return safe;
  }
  safe.entries = safe.entries.filter(function (item) { return recordBelongsTo_(item, user); });
  safe.payments = safe.payments.filter(function (item) { return recordBelongsTo_(item, user); });
  safe.salaryPayments = [];
  safe.attendance = [];
  return safe;
}

function normalizeScopeValue_(value) {
  return String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
}

function recordBelongsTo_(record, user) {
  const staffId = String(record && record.staffId || "");
  const staffMobile = normalizeMobile_(record && record.staffMobileNumber);
  return staffId === String(user.id || "") || staffId === user.mobileNumber || staffMobile === user.mobileNumber;
}

// New records may arrive without ownership fields from the app. Accept those
// as new; upsertOwnRecords_ still blocks updates to records owned by others.
function isNewOrOwnedRecord_(record, user) {
  const hasOwner = !!(String(record && record.staffId || "").trim() || String(record && record.staffMobileNumber || "").trim());
  return !hasOwner || recordBelongsTo_(record, user);
}

function syncForRole_(payload, existing, user) {
  const incoming = normalizeData_(payload);
  if (user.role === "ADMIN") {
    incoming.staff = preserveStoredPins_(incoming.staff, existing.staff);
    // Keep Staff-created Associate Payments that are absent from an older
    // Admin browser snapshot. Admin edits to existing IDs still take priority.
    const incomingPaymentIds = new Set(incoming.payments.map(function (item) { return String(item && item.id || ""); }));
    const preservedStaffPayments = existing.payments.filter(function (item) {
      const id = String(item && item.id || "");
      return id && String(item.staffId || "") && String(item.staffId || "") !== String(user.id || "") && !incomingPaymentIds.has(id);
    });
    incoming.payments = incoming.payments.concat(preservedStaffPayments);
    notifyDataChanges_(existing, incoming, user, true);
    recordEntryAuditChanges_(existing.entries, incoming.entries, user, "Entry");
    recordEntryAuditChanges_(existing.payments, incoming.payments, user, "Associate Payment");
    saveData_(incoming);
    return { success: true, role: user.role, syncedAt: new Date().toISOString() };
  }

  const merged = normalizeData_(existing);
  // Keep these snapshots in the outer scope so notifications can compare
  // the saved records after the role-specific merge completes.
  let beforeEntries = merged.entries.slice();
  let beforePayments = merged.payments.slice();
  if (user.role === "STAFF" || user.role === "SUPERVISOR" || user.role === "OPERATOR") {
    // Staff must be able to create new entries in the shared cloud dataset.
    // Accept only records belonging to the authenticated staff member, and
    // preserve the original staff ownership when updating an existing entry.
    const ownIncoming = incoming.entries.filter(function (item) {
      return isNewOrOwnedRecord_(item, user);
    });
    beforeEntries = merged.entries.slice();
    merged.entries = upsertOwnRecords_(merged.entries, ownIncoming, user);
    beforePayments = merged.payments.slice();
    const ownPayments = incoming.payments.filter(function (item) { return isNewOrOwnedRecord_(item, user); }).map(function (item) {
      return Object.assign({}, item, { bankName: user.bankName, branchName: user.branchName });
    });
    merged.payments = upsertOwnRecords_(merged.payments, ownPayments, user);
    // Notifications are sent after the cloud data has been saved.
  } else {
    beforeEntries = merged.entries.slice();
    beforePayments = merged.payments.slice();
    const ownIncoming = incoming.entries.filter(function (item) { return recordBelongsTo_(item, user); });
    merged.entries = upsertOwnRecords_(merged.entries, ownIncoming, user);
    const ownPayments = incoming.payments.filter(function (item) { return recordBelongsTo_(item, user); });
    merged.payments = upsertOwnRecords_(merged.payments, ownPayments, user);
    // Notifications are sent after the cloud data has been saved.
  }
  recordEntryAuditChanges_(existing.entries, merged.entries, user, "Entry");
  recordEntryAuditChanges_(existing.payments, merged.payments, user, "Associate Payment");
  saveData_(merged);
  notifyEntryChanges_(beforeEntries, merged.entries, user, false);
  notifyPaymentChanges_(beforePayments, merged.payments, user, false);
  return { success: true, role: user.role, syncedAt: new Date().toISOString() };
}


function notifyDataChanges_(before, after, user, includeDeletes) {
  notifyEntryChanges_(before.entries || [], after.entries || [], user, includeDeletes);
  notifyPaymentChanges_(before.payments || [], after.payments || [], user, includeDeletes);
  const oldStaff = new Map((before.staff || []).map(function (x) { return [String(x.id || x.mobileNumber || ""), x]; }));
  const newStaff = new Map((after.staff || []).map(function (x) { return [String(x.id || x.mobileNumber || ""), x]; }));
  newStaff.forEach(function (member, id) {
    const prior = oldStaff.get(id);
    if (!prior) {
      sendTelegramSafely_("👤 STAFF ADDED\nName: " + safeTelegramText_(member.name, 100) + "\nStaff ID: " + safeTelegramText_(member.customId || member.id, 60) + "\nMobile: " + safeTelegramText_(member.mobileNumber || member.id, 30) + "\nTime: " + telegramNow_());
    } else if (prior.status !== "Deleted" && member.status === "Deleted") {
      sendTelegramSafely_("🗑 STAFF DELETED / ARCHIVED\nName: " + safeTelegramText_(member.name, 100) + "\nStaff ID: " + safeTelegramText_(member.customId || member.id, 60) + "\nTime: " + telegramNow_());
    }
  });
  if (includeDeletes) oldStaff.forEach(function (member, id) {
    if (!newStaff.has(id)) sendTelegramSafely_("🗑 STAFF PERMANENTLY REMOVED\nName: " + safeTelegramText_(member.name, 100) + "\nStaff ID: " + safeTelegramText_(member.customId || member.id, 60) + "\nTime: " + telegramNow_());
  });
}
function notifyEntryChanges_(before, after, user, includeDeletes) {
  const oldMap = new Map((before || []).map(function (x) { return [String(x.id || ""), x]; }));
  const newMap = new Map((after || []).map(function (x) { return [String(x.id || ""), x]; }));
  console.log("Telegram entry check: staff=" + safeTelegramText_(user && user.name || "Unknown", 80) + ", before=" + oldMap.size + ", after=" + newMap.size);
  newMap.forEach(function (item, id) {
    if (!id) return;
    const prior = oldMap.get(id);
    const who = safeTelegramText_(item.staffName || user.name || "Unknown", 80);
    const isAssociateEntry = item.type === "agent";
    const type = isAssociateEntry ? "Associate Entry" : (item.type === "bank" ? "Bank Entry" : safeTelegramText_(item.type || "Entry", 40));
    const customer = safeTelegramText_(item.customerName || "Not specified", 100);
    const associate = safeTelegramText_(item.agentName || item.associateName || "—", 100);
    const details = Array.isArray(item.workDetails) ? item.workDetails.map(function (x) { return typeof x === "string" ? x : (x && (x.label || x.name || x.value)) || ""; }).filter(Boolean).join(", ") : safeTelegramText_(item.workDetails || "Not specified", 180);
    const status = safeTelegramText_(item.status || "Not specified", 40);
    let entryInfo = "";
    if (item.type === "bgl") {
      entryInfo = "\\nBGL Amount: ₹" + (Number(item.bglAmount) || 0).toFixed(2) + "\\nBGL Deposit: ₹" + (Number(item.bglDeposit) || 0).toFixed(2) + "\\nBGL Slip: " + safeTelegramText_(item.slipName || (item.slipData ? "Attached" : "No Slip Attached"), 120);
    } else if (item.type === "expense") {
      entryInfo = "\\nWelfare: ₹" + (Number(item.welfare) || 0).toFixed(2) + "\\nFuel: ₹" + (Number(item.fuel) || 0).toFixed(2) + "\\nStationery: ₹" + (Number(item.stationery) || 0).toFixed(2) + "\\nTotal: ₹" + (Number(item.total) || 0).toFixed(2);
    } else {
      entryInfo = "\\nCustomer: " + customer + (isAssociateEntry ? "\\nAssociate: " + associate + "\\nStatus: " + status : "") + "\\nType: " + type + "\\nWork: " + safeTelegramText_(details || "Not specified", 180);
    }
    entryInfo += "\\nStaff: " + who;
    const notificationText = (!prior ? "🆕 NEW " + (item.type === "bgl" ? "BGL ENTRY" : item.type === "expense" ? "EXPENSE ENTRY" : "CUSTOMER ENTRY") : "✏️ ENTRY EDITED") + entryInfo + "\\nEntry ID: " + id + "\\nTime: " + telegramNow_();
    if (!prior || JSON.stringify(prior) !== JSON.stringify(item)) {
      if (item.type === "bgl" && item.slipData) sendTelegramSlip_(item.slipData, item.slipName || "BGL-Slip", notificationText);
      else sendTelegramSafely_(notificationText);
    }
  });
  if (includeDeletes) oldMap.forEach(function (item, id) {
    if (id && !newMap.has(id)) sendTelegramSafely_("🗑 ENTRY DELETED\nType: " + safeTelegramText_(item.type || "Entry", 40) + "\nEntry ID: " + id + "\nTime: " + telegramNow_());
  });
}
function notifyPaymentChanges_(before, after, user, includeDeletes) {
  const oldMap = new Map((before || []).map(function (x) { return [String(x.id || ""), x]; }));
  const newMap = new Map((after || []).map(function (x) { return [String(x.id || ""), x]; }));
  newMap.forEach(function (item, id) {
    if (!id) return;
    const prior = oldMap.get(id);
    const amount = Number(item.amount || item.paymentAmount || 0);
    if (!prior) sendTelegramSafely_("💳 ASSOCIATE PAYMENT\nAssociate: " + safeTelegramText_(item.agentName || item.associateName || "Not specified", 100) + "\nAmount: ₹" + amount.toFixed(2) + "\nPayment ID: " + id + "\nRecorded by: " + safeTelegramText_(user.name, 80) + "\nTime: " + telegramNow_());
    else if (JSON.stringify(prior) !== JSON.stringify(item)) sendTelegramSafely_("✏️ ASSOCIATE PAYMENT UPDATED\nAssociate: " + safeTelegramText_(item.agentName || item.associateName || "Not specified", 100) + "\nAmount: ₹" + amount.toFixed(2) + "\nPayment ID: " + id + "\nTime: " + telegramNow_());
  });
  if (includeDeletes) oldMap.forEach(function (item, id) {
    if (id && !newMap.has(id)) sendTelegramSafely_("🗑 ASSOCIATE PAYMENT REMOVED\nPayment ID: " + id + "\nTime: " + telegramNow_());
  });
}
function safeTelegramText_(value, maxLength) {
  return String(value == null ? "" : value).replace(/[<>]/g, "").replace(/[\r\n]+/g, " ").slice(0, maxLength || 200);
}
function telegramNow_() {
  return new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
}
function logTelegramNotification_(status, eventType, messageId, errorText) {
  try {
    const sheet = getOrCreateLogSheet_("TelegramNotificationLog", ["Timestamp", "Status", "Event", "Telegram Message ID", "Error"]);
    sheet.appendRow([new Date(), String(status || ""), String(eventType || "Notification").slice(0, 80), String(messageId || ""), String(errorText || "").slice(0, 500)]);
  } catch (logError) {
    console.error("Telegram notification log failed: " + (logError && logError.message ? logError.message : logError));
  }
}

function telegramEventType_(message) {
  const value = String(message || "");
  const firstLine = value.split(/\\r?\\n/)[0].replace(/[^A-Za-z0-9 _-]/g, "").trim();
  return firstLine.slice(0, 80) || "Notification";
}

function sendTelegramSafely_(message) {
  const text = String(message == null ? "" : message).replace(/\\\\n/g, "\n").trim();
  if (!text) {
    console.warn("Telegram notification skipped: empty message.");
    logTelegramNotification_("SKIPPED", "Empty message", "", "Notification text was empty.");
    return false;
  }
  const eventType = telegramEventType_(text);
  let lastError = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const result = sendTelegramNotification(text);
      const messageId = result && result.result && result.result.message_id || "";
      console.log("Telegram delivered; event=" + eventType + "; attempt=" + attempt + "; message_id=" + messageId);
      logTelegramNotification_("SENT", eventType, messageId, "");
      return true;
    } catch (error) {
      lastError = error && error.message ? error.message : String(error);
      console.error("Telegram notification failed; event=" + eventType + "; attempt=" + attempt + "; " + lastError);
      if (attempt < 2) Utilities.sleep(1000);
    }
  }
  logTelegramNotification_("FAILED", eventType, "", lastError);
  return false;
}
function sendDailyTelegramReport() {
  const data = loadData_();
  const day = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd");
  const entries = data.entries.filter(function (x) { return String(x.dateKey || "").slice(0, 10) === day; });
  const payments = data.payments.filter(function (x) { return String(x.dateKey || x.date || "").slice(0, 10) === day; });
  const total = payments.reduce(function (sum, x) { return sum + Number(x.amount || x.paymentAmount || 0); }, 0);
  sendTelegramSafely_("📊 DAILY AS AADHAAR DESK REPORT\nDate: " + day + "\nTotal Entries: " + entries.length + "\nAssociate Entries: " + entries.filter(function (x) { return x.type === "agent"; }).length + "\nBank Entries: " + entries.filter(function (x) { return x.type === "bank"; }).length + "\nReject Entries: " + entries.filter(function (x) { return x.type === "reject"; }).length + "\nAssociate Payments: " + payments.length + "\nPayment Total: ₹" + total.toFixed(2));
}
function sendWeeklyTelegramReport() {
  const data = loadData_();
  const end = new Date();
  const start = new Date(end); start.setDate(start.getDate() - 6);
  const from = Utilities.formatDate(start, "Asia/Kolkata", "yyyy-MM-dd");
  const to = Utilities.formatDate(end, "Asia/Kolkata", "yyyy-MM-dd");
  const entries = data.entries.filter(function (x) { const d = String(x.dateKey || "").slice(0, 10); return d >= from && d <= to; });
  const payments = data.payments.filter(function (x) { const d = String(x.dateKey || x.date || "").slice(0, 10); return d >= from && d <= to; });
  const total = payments.reduce(function (sum, x) { return sum + Number(x.amount || x.paymentAmount || 0); }, 0);
  sendTelegramSafely_("📈 WEEKLY AS AADHAAR DESK REPORT\nPeriod: " + from + " to " + to + "\nTotal Entries: " + entries.length + "\nAssociate Entries: " + entries.filter(function (x) { return x.type === "agent"; }).length + "\nBank Entries: " + entries.filter(function (x) { return x.type === "bank"; }).length + "\nReject Entries: " + entries.filter(function (x) { return x.type === "reject"; }).length + "\nAssociate Payments: " + payments.length + "\nPayment Total: ₹" + total.toFixed(2));
}
function sendMonthlyTelegramReport() {
  const today = new Date();
  if (Number(Utilities.formatDate(today, "Asia/Kolkata", "d")) !== 1) return;
  const data = loadData_();
  const prev = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const month = Utilities.formatDate(prev, "Asia/Kolkata", "yyyy-MM");
  const entries = data.entries.filter(function (x) { return String(x.dateKey || "").slice(0, 7) === month; });
  const payments = data.payments.filter(function (x) { return String(x.dateKey || x.date || "").slice(0, 7) === month; });
  const total = payments.reduce(function (sum, x) { return sum + Number(x.amount || x.paymentAmount || 0); }, 0);
  sendTelegramSafely_("🗓 MONTHLY AS AADHAAR DESK REPORT\nMonth: " + month + "\nTotal Entries: " + entries.length + "\nAssociate Entries: " + entries.filter(function (x) { return x.type === "agent"; }).length + "\nBank Entries: " + entries.filter(function (x) { return x.type === "bank"; }).length + "\nReject Entries: " + entries.filter(function (x) { return x.type === "reject"; }).length + "\nAssociate Payments: " + payments.length + "\nPayment Total: ₹" + total.toFixed(2));
}
function setupTelegramReportTriggers() {
  const names = ["sendDailyTelegramReport", "sendWeeklyTelegramReport", "sendMonthlyTelegramReport"];
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (names.indexOf(t.getHandlerFunction()) !== -1) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("sendDailyTelegramReport").timeBased().everyDays(1).atHour(20).create();
  ScriptApp.newTrigger("sendWeeklyTelegramReport").timeBased().onWeekDay(ScriptApp.WeekDay.SATURDAY).atHour(20).create();
  ScriptApp.newTrigger("sendMonthlyTelegramReport").timeBased().everyDays(1).atHour(20).create();
  sendTelegramSafely_("✅ Automatic reports scheduled: Daily 8 PM, Saturday weekly, monthly on the 1st around 8 PM. Check Apps Script timezone is Asia/Kolkata.");
}


function getOrCreateLogSheet_(name, headers) {
  const spreadsheetId = PropertiesService.getScriptProperties().getProperty(SPREADSHEET_PROPERTY);
  if (!spreadsheetId) throw new Error("Shared spreadsheet is not configured.");
  const spreadsheet = SpreadsheetApp.openById(spreadsheetId);
  let sheet = spreadsheet.getSheetByName(name);
  if (!sheet) { sheet = spreadsheet.insertSheet(name); sheet.appendRow(headers); }
  else if (sheet.getLastRow() === 0) sheet.appendRow(headers);
  return sheet;
}
function logLoginActivity_(event) {
  try {
    const sheet = getOrCreateLogSheet_("LoginActivity", ["Timestamp","Status","Staff ID","Staff Name","Mobile","Role","Device / Browser","Reason"]);
    sheet.appendRow([new Date(), String(event.status || "FAILED"), String(event.staffId || ""), String(event.staffName || ""), String(event.mobileNumber || ""), String(event.role || ""), String(event.device || "").slice(0,500), String(event.reason || "").slice(0,300)]);
  } catch (error) { console.error("Login activity log failed: " + error); }
}
function recordEntryAuditChanges_(before, after, user, recordLabel) {
  const oldMap = new Map((before || []).map(x => [String(x.id || ""), x]));
  const newMap = new Map((after || []).map(x => [String(x.id || ""), x]));
  const sheet = getOrCreateLogSheet_("EditDeleteHistory", ["Timestamp","Action","Record Type","Record ID","Customer","Associate","Staff Name","Role","Summary"]);
  const rows = [];
  oldMap.forEach((oldItem,id) => {
    if (!id) return;
    if (!newMap.has(id)) rows.push([new Date(),"DELETE",recordLabel || oldItem.type || "Entry",id,oldItem.customerName || "",oldItem.agentName || oldItem.associateName || "",user.name || "",user.role || "", "Record removed from shared data"]);
    else {
      const next = newMap.get(id);
      const a = Object.assign({},oldItem); const b = Object.assign({},next);
      delete a.editHistory; delete b.editHistory;
      if (JSON.stringify(a) !== JSON.stringify(b)) rows.push([new Date(),"EDIT",recordLabel || next.type || oldItem.type || "Entry",id,next.customerName || oldItem.customerName || "",next.agentName || next.associateName || oldItem.agentName || "",user.name || "",user.role || "", "Record details updated"]);
    }
  });
  if (rows.length) sheet.getRange(sheet.getLastRow()+1,1,rows.length,rows[0].length).setValues(rows);
}
function readLoginActivity_() {
  const headers=["Timestamp","Status","Staff ID","Staff Name","Mobile","Role","Device / Browser","Reason"];
  const sheet=getOrCreateLogSheet_("LoginActivity",headers), last=sheet.getLastRow();
  if(last<2) return [];
  const start=Math.max(2,last-499), rows=sheet.getRange(start,1,last-start+1,8).getValues();
  return rows.map(r=>({timestamp:r[0] instanceof Date?Utilities.formatDate(r[0],"Asia/Kolkata","dd MMM yyyy, hh:mm a"):String(r[0]||""),status:String(r[1]||""),staffId:String(r[2]||""),staffName:String(r[3]||""),mobileNumber:String(r[4]||""),role:String(r[5]||""),device:String(r[6]||""),reason:String(r[7]||"")}));
}
function readAuditHistory_() {
  const headers=["Timestamp","Action","Record Type","Record ID","Customer","Associate","Staff Name","Role","Summary"];
  const sheet=getOrCreateLogSheet_("EditDeleteHistory",headers), last=sheet.getLastRow();
  if(last<2) return [];
  const start=Math.max(2,last-499), rows=sheet.getRange(start,1,last-start+1,9).getValues();
  return rows.map(r=>({timestamp:r[0] instanceof Date?Utilities.formatDate(r[0],"Asia/Kolkata","dd MMM yyyy, hh:mm a"):String(r[0]||""),action:String(r[1]||""),recordType:String(r[2]||""),recordId:String(r[3]||""),customerName:String(r[4]||""),associateName:String(r[5]||""),staffName:String(r[6]||""),role:String(r[7]||""),summary:String(r[8]||"")}));
}
function readDailyClosings_() {
  const headers=["Date","Opening Cash","Expected Cash","Actual Cash","Variance","Associate Payments","BGL Deposit","Expenses","Entries","Notes","Closed By","Timestamp","Snapshot"];
  const sheet=getOrCreateLogSheet_("DailyClosings",headers), last=sheet.getLastRow();
  if(last<2) return [];
  const start=Math.max(2,last-499), values=sheet.getRange(start,1,last-start+1,13).getValues();
  return values.map(r=>({dateKey:String(r[0]||""),openingCash:Number(r[1])||0,expectedCash:Number(r[2])||0,actualCash:Number(r[3])||0,variance:Number(r[4])||0,associatePayments:Number(r[5])||0,bglDeposit:Number(r[6])||0,expenses:Number(r[7])||0,totalEntries:Number(r[8])||0,notes:String(r[9]||""),closedBy:String(r[10]||""),timestamp:r[11] instanceof Date?Utilities.formatDate(r[11],"Asia/Kolkata","dd MMM yyyy, hh:mm a"):String(r[11]||"")}));
}
function readWeeklyFundEvents_() {
  const headers=["Date","Kind","Amount","Created By","Role","Timestamp"];
  const sheet=getOrCreateLogSheet_("WeeklyFund",headers), last=sheet.getLastRow();
  if(last<2) return [];
  const start=Math.max(2,last-1999), rows=sheet.getRange(start,1,last-start+1,6).getValues();
  return rows.map(r=>({dateKey:String(r[0]||""),kind:String(r[1]||""),amount:Number(r[2])||0,createdBy:String(r[3]||""),role:String(r[4]||""),timestamp:r[5] instanceof Date?Utilities.formatDate(r[5],"Asia/Kolkata","dd MMM yyyy, hh:mm a"):String(r[5]||"")}));
}
function saveWeeklyFundEvent_(payload,user) {
  const kind=String(payload.kind||"").toUpperCase(), amount=Number(payload.amount), dateKey=String(payload.dateKey||"");
  if(kind!=="OPENING" && kind!=="WITHDRAWAL") throw new Error("Invalid fund transaction type.");
  if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(dateKey) || !Number.isFinite(amount) || amount<=0) throw new Error("Enter a valid date and amount.");
  if(kind==="OPENING" && readWeeklyFundEvents_().some(e=>e.kind==="OPENING")) throw new Error("Opening Balance has already been set. Use the existing balance instead of adding it again.");
  const sheet=getOrCreateLogSheet_("WeeklyFund",["Date","Kind","Amount","Created By","Role","Timestamp"]);
  sheet.appendRow([dateKey,kind,amount,user.name||"Admin",user.role||"ADMIN",new Date()]);
  return {saved:true,kind:kind,amount:amount};
}
function loadAdminReportSheets_() {
  return { loginActivity:readLoginActivity_(), auditHistory:readAuditHistory_(), dailyClosings:readDailyClosings_(), weeklyFundEvents:readWeeklyFundEvents_() };
}
function saveDailyClosing_(payload,user) {
  const dateKey=String(payload.dateKey||"");
  if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(dateKey)) throw new Error("Invalid closing date.");
  const headers=["Date","Opening Cash","Expected Cash","Actual Cash","Variance","Associate Payments","BGL Deposit","Expenses","Entries","Notes","Closed By","Timestamp","Snapshot"];
  const sheet=getOrCreateLogSheet_("DailyClosings",headers), last=sheet.getLastRow();
  const dates=last>1?sheet.getRange(2,1,last-1,1).getDisplayValues().flat():[];
  const index=dates.findIndex(x=>String(x)===dateKey);
  const row=[dateKey,Number(payload.openingCash)||0,Number(payload.expectedCash)||0,Number(payload.actualCash)||0,Number(payload.variance)||0,Number(payload.associatePayments)||0,Number(payload.bglDeposit)||0,Number(payload.expenses)||0,Number(payload.totalEntries)||0,String(payload.notes||"").slice(0,1000),user.name||"Admin",new Date(),JSON.stringify(payload)];
  if(index>=0) sheet.getRange(index+2,1,1,row.length).setValues([row]); else sheet.appendRow(row);
  return {saved:true,dateKey:dateKey};
}

function upsertOwnRecords_(stored, incoming, user) {
  const map = new Map(stored.map(function (item) { return [String(item.id || ""), item]; }));
  incoming.forEach(function (item) {
    const id = String(item && item.id || "");
    if (!id) return;
    const prior = map.get(id);
    if (prior && !recordBelongsTo_(prior, user)) return;
    map.set(id, Object.assign({}, prior || {}, item, { staffId: user.id, staffMobileNumber: user.mobileNumber }));
  });
  return Array.from(map.values());
}

function loginAttemptsKey_(mobileNumber) {
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, mobileNumber);
  return "login_attempts_" + Utilities.base64EncodeWebSafe(digest);
}

function normalizeMobile_(value) {
  return String(value || "").trim().replace(/[\s()-]/g, "");
}

function publicData_(data) {
  const safeData = normalizeData_(data);
  safeData.staff = safeData.staff.map(function (member) {
    const safeMember = Object.assign({}, member);
    delete safeMember.pin;
    return safeMember;
  });
  return safeData;
}

function preserveStoredPins_(incomingStaff, storedStaff) {
  const pinsByMobile = new Map();
  storedStaff.forEach(function (member) {
    const mobile = normalizeMobile_(member.mobileNumber || member.id);
    if (mobile && member.pin) pinsByMobile.set(mobile, member.pin);
  });
  return incomingStaff.map(function (member) {
    const mobile = normalizeMobile_(member.mobileNumber || member.id);
    const storedPin = pinsByMobile.get(mobile);
    if (storedPin && !member.pin) member.pin = storedPin;
    return member;
  });
}

function normalizeData_(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid data payload.");
  return {
    version: Number(data.version) || 3,
    syncedAt: String(data.syncedAt || new Date().toISOString()),
    staff: Array.isArray(data.staff) ? data.staff : [],
    entries: Array.isArray(data.entries) ? data.entries : [],
    agents: data.agents && typeof data.agents === "object" && !Array.isArray(data.agents) ? data.agents : {},
    payments: Array.isArray(data.payments) ? data.payments : [],
    salaryPayments: Array.isArray(data.salaryPayments) ? data.salaryPayments : [],
    attendance: Array.isArray(data.attendance) ? data.attendance : []
  };
}

function loadData_() {
  const sheet = getDataSheet_();
  const rowCount = sheet.getLastRow();
  if (rowCount > 0) {
    const serialized = sheet.getRange(1, 1, rowCount, 1).getValues().map(function (row) {
      const chunk = String(row[0] || "");
      return chunk.indexOf("json:") === 0 ? chunk.slice(5) : chunk;
    }).join("");
    if (serialized) return normalizeData_(JSON.parse(serialized));
  }
  const legacyData = PropertiesService.getScriptProperties().getProperty(DATA_PROPERTY);
  if (!legacyData) return normalizeData_({});
  const data = normalizeData_(JSON.parse(legacyData));
  saveData_(data);
  return data;
}

function saveData_(data) {
  const serialized = JSON.stringify(normalizeData_(data));
  const chunks = splitIntoChunks_(serialized);
  const sheet = getDataSheet_();
  sheet.clearContents();
  sheet.getRange(1, 1, chunks.length, 1).setValues(chunks.map(function (chunk) { return ["json:" + chunk]; }));
  PropertiesService.getScriptProperties().deleteProperty(DATA_PROPERTY);
}

function splitIntoChunks_(value) {
  const chunks = [];
  let start = 0;
  while (start < value.length) {
    let end = Math.min(start + DATA_CHUNK_SIZE, value.length);
    const lastCodeUnit = value.charCodeAt(end - 1);
    if (end < value.length && lastCodeUnit >= 0xD800 && lastCodeUnit <= 0xDBFF) end -= 1;
    chunks.push(value.slice(start, end));
    start = end;
  }
  return chunks.length ? chunks : [""];
}

function getDataSheet_() {
  const properties = PropertiesService.getScriptProperties();
  let spreadsheetId = properties.getProperty(SPREADSHEET_PROPERTY);
  let spreadsheet;
  if (spreadsheetId) spreadsheet = SpreadsheetApp.openById(spreadsheetId);
  else {
    spreadsheet = SpreadsheetApp.create("AS Aadhaar Desk Shared Data");
    properties.setProperty(SPREADSHEET_PROPERTY, spreadsheet.getId());
  }
  let sheet = spreadsheet.getSheetByName(DATA_SHEET_NAME);
  if (!sheet) {
    sheet = spreadsheet.getSheets()[0];
    sheet.setName(DATA_SHEET_NAME);
  }
  return sheet;
}

function initializeStorage() {
  const sheet = getDataSheet_();
  Logger.log("Shared data storage is ready: " + sheet.getParent().getUrl());
}

function jsonOutput_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

function sendTelegramSlip_(dataUrl, fileName, caption) {
  try {
    const token = PropertiesService.getScriptProperties().getProperty(TELEGRAM_BOT_TOKEN_PROPERTY);
    const chatId = PropertiesService.getScriptProperties().getProperty(TELEGRAM_ADMIN_CHAT_ID_PROPERTY);
    if (!token || !chatId) throw new Error("Telegram settings missing");
    const raw = String(dataUrl || "").trim().replace(/^["']|["']$/g, "");
    const comma = raw.indexOf(",");
    if (comma < 0 || raw.slice(0, 5).toLowerCase() !== "data:" || !/;base64$/i.test(raw.slice(0, comma))) {
      throw new Error("Invalid BGL slip data (missing Base64 data URL)");
    }
    const header = raw.slice(5, comma);
    const mimeType = header.split(";")[0].trim().toLowerCase();
    const base64 = raw.slice(comma + 1).replace(/\s/g, "");
    if (!mimeType || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64) || !base64.length) {
      throw new Error("Invalid BGL slip data (bad MIME type or Base64 content)");
    }
    const bytes = Utilities.base64Decode(base64);
    const blob = Utilities.newBlob(bytes, mimeType, fileName || "BGL-Slip");
    const isImage = mimeType.indexOf("image/") === 0;
    const method = isImage ? "sendPhoto" : "sendDocument";
    const field = isImage ? "photo" : "document";
    const response = UrlFetchApp.fetch("https://api.telegram.org/bot" + token + "/" + method, {
      method: "post",
      payload: { chat_id: chatId, [field]: blob, caption: String(caption || "").slice(0, 1000) },
      muteHttpExceptions: true
    });
    const result = JSON.parse(response.getContentText() || "{}");
    if (!result.ok) throw new Error(result.description || "Telegram file upload failed");
  } catch (error) {
    console.error("Telegram BGL slip upload failed: " + (error && error.message ? error.message : error));
    sendTelegramSafely_(String(caption || "") + "\\n⚠️ Slip photo/file could not be sent: " + safeTelegramText_(error && error.message ? error.message : error, 180));
  }
}

function sendTelegramNotification(message) {
  const text = String(message == null ? "" : message).trim();
  if (!text) throw new Error("Telegram message is empty.");
  const token = PropertiesService.getScriptProperties().getProperty(TELEGRAM_BOT_TOKEN_PROPERTY);
  const chatId = PropertiesService.getScriptProperties().getProperty(TELEGRAM_ADMIN_CHAT_ID_PROPERTY);
  if (!token || !chatId) throw new Error("Telegram settings missing");
  const response = UrlFetchApp.fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify({ chat_id: chatId, text: text }),
    muteHttpExceptions: true
  });
  const result = JSON.parse(response.getContentText());
  if (!result.ok) throw new Error("Telegram error: " + (result.description || "Message failed"));
  return result;
}


const BACKUP_FOLDER_PROPERTY = "AS_AADHAAR_DESK_BACKUP_FOLDER_ID";
const BACKUP_LAST_AT_PROPERTY = "AS_AADHAAR_DESK_BACKUP_LAST_AT";
const BACKUP_LAST_FILE_PROPERTY = "AS_AADHAAR_DESK_BACKUP_LAST_FILE";
const BACKUP_LAST_URL_PROPERTY = "AS_AADHAAR_DESK_BACKUP_LAST_URL";

function createDailyDriveBackup_() {
  const data = loadData_();
  const props = PropertiesService.getScriptProperties();
  let folderId = props.getProperty(BACKUP_FOLDER_PROPERTY);
  let folder = folderId ? DriveApp.getFolderById(folderId) : null;
  if (!folder) {
    folder = DriveApp.createFolder("AS Aadhaar Desk Automatic Backups");
    props.setProperty(BACKUP_FOLDER_PROPERTY, folder.getId());
  }
  const now = new Date();
  const stamp = Utilities.formatDate(now, Session.getScriptTimeZone() || "Asia/Kolkata", "yyyy-MM-dd_HH-mm-ss");
  const payload = {
    format: "as-aadhaar-desk-cloud-backup",
    version: 1,
    createdAt: now.toISOString(),
    source: "Google Apps Script",
    data: data
  };
  const file = folder.createFile("AS_Aadhaar_Desk_Backup_" + stamp + ".json", JSON.stringify(payload, null, 2), "application/json");
  props.setProperty(BACKUP_LAST_AT_PROPERTY, now.toISOString());
  props.setProperty(BACKUP_LAST_FILE_PROPERTY, file.getName());
  props.setProperty(BACKUP_LAST_URL_PROPERTY, file.getUrl());
  return { lastBackupAt: now.toISOString(), fileName: file.getName(), fileUrl: file.getUrl() };
}

function getBackupStatus_() {
  const props = PropertiesService.getScriptProperties();
  return {
    lastBackupAt: props.getProperty(BACKUP_LAST_AT_PROPERTY) || "",
    fileName: props.getProperty(BACKUP_LAST_FILE_PROPERTY) || "",
    fileUrl: props.getProperty(BACKUP_LAST_URL_PROPERTY) || "",
    schedule: "Daily at approximately 2:00 AM"
  };
}

function runScheduledDailyBackup() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    createDailyDriveBackup_();
  } finally {
    lock.releaseLock();
  }
}

// Run this function once from the Apps Script editor to install the daily trigger.
function installDailyBackupTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === "runScheduledDailyBackup") ScriptApp.deleteTrigger(trigger);
  });
  ScriptApp.newTrigger("runScheduledDailyBackup").timeBased().everyDays(1).atHour(2).create();
  Logger.log("Daily AS Aadhaar Desk Drive backup trigger installed (around 2 AM).");
}
