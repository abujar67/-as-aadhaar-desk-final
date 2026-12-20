const DATA_PROPERTY = "AS_AADHAAR_DESK_DATA";
const SPREADSHEET_PROPERTY = "AS_AADHAAR_DESK_SPREADSHEET_ID";
const ADMIN_PIN_PROPERTY = "AS_AADHAAR_DESK_ADMIN_PIN";
const ADMIN_MOBILE_PROPERTY = "AS_AADHAAR_DESK_ADMIN_MOBILE";
const DATA_SHEET_NAME = "AppData";
const DATA_CHUNK_SIZE = 40000;
const SESSION_TTL_SECONDS = 21600;
const LOGIN_ATTEMPT_TTL_SECONDS = 900;
const MAX_LOGIN_ATTEMPTS = 5;

function notifyLoginSafely_(user,request,status,reason) {
  // Login must never fail because optional Telegram notifications are unavailable.
  try {
    if (typeof telegramNotifyLogin_ === "function") {
      telegramNotifyLogin_(user,request,status,reason);
    }
  } catch (error) {
    console.warn("Telegram login notification skipped: " + error.message);
  }
}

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

    if (action === "adminMigrationCheck") {
      const data = loadData_();
      const user = getSessionUser_(request.sessionToken, data);
      requireRole_(user, "ADMIN");
      return jsonOutput_({ success: true, data: checkD1MigrationConnection_() });
    }

    if (action === "adminD1StaffReadTest") {
      const data = loadData_();
      const user = getSessionUser_(request.sessionToken, data);
      requireRole_(user, "ADMIN");
      return jsonOutput_({ success: true, data: verifyD1StaffDecryption() });
    }

    if (action === "adminD1PrimaryReadiness") {
      const data = loadData_();
      const user = getSessionUser_(request.sessionToken, data);
      requireRole_(user, "ADMIN");
      return jsonOutput_({ success: true, data: checkD1PrimaryReadiness_() });
    }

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
        const loadedCurrent = loadData_();
        // A cleared/empty storage sheet must still produce a safe data object.
        const current = normalizeData_(loadedCurrent || {});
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
          attendance: current.attendance || [],
          investments: current.investments || [],
          weeklyFundEvents: current.weeklyFundEvents || [],
          weeklyClosings: current.weeklyClosings || []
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
    if (action === "saveWeeklyClosing" || action === "undoWeeklyClosing" || action === "resetWeeklyClosing") {
      const lock = LockService.getScriptLock();
      lock.waitLock(30000);
      try {
        const data = loadData_();
        const user = getSessionUser_(request.sessionToken, data);
        requireRole_(user, "ADMIN");
        if (action === "saveWeeklyClosing") return jsonOutput_({ success: true, data: saveWeeklyClosing_(request.data || {}, user, data) });
        if (action === "undoWeeklyClosing") return jsonOutput_({ success: true, data: undoWeeklyClosing_(request.data || {}, user, data) });
        return jsonOutput_({ success: true, data: resetWeeklyClosing_(request.data || {}, user, data) });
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
        telegramSendMessage_("⚠️ CLOUD SYNC ERROR\nUser: " + user.name + "\nRole: " + user.role + "\nMobile: " + user.mobileNumber + "\nError: " + String(details.message || "Unknown sync error").slice(0, 500));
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
        ["investments", "weeklyFundEvents", "weeklyClosings"].forEach(function (key) {
          if (!Object.prototype.hasOwnProperty.call(request.data || {}, key)) incoming[key] = data[key] || [];
        });
        incoming.staff = preserveStoredPins_(incoming.staff, data.staff);
        recordEntryAuditChanges_(data.entries, incoming.entries, user, "Entry");
        recordEntryAuditChanges_(data.payments, incoming.payments, user, "Associate Payment");
        saveData_(incoming);
        const d1Mirror = mirrorD1Changes_(data, incoming);
        telegramNotifyDataChanges_(data, incoming, user, true);
        return jsonOutput_({ success: true, syncedAt: new Date().toISOString(), d1Mirror: d1Mirror });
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
  let latestData = null;
  if (requestedRole === "ADMIN") {
    if (!adminMobile || !adminPin) throw new Error("Admin login is not configured in Script Properties.");
    if (mobileNumber !== adminMobile || pin !== adminPin) {
      cache.put(attemptsKey, String(attempts + 1), LOGIN_ATTEMPT_TTL_SECONDS);
      logLoginActivity_({ status:"FAILED", staffId:"ADMIN", mobileNumber:mobileNumber, role:"ADMIN", device:request.userAgent, reason:"Incorrect admin mobile number or PIN" });
      notifyLoginSafely_({name:"ADMIN",role:"ADMIN",mobileNumber:mobileNumber},request,"FAILED","Incorrect admin mobile number or PIN");
      throw new Error("Admin mobile number or PIN is incorrect.");
    }
    user = { id: adminMobile, mobileNumber: adminMobile, name: "ADMIN", role: "ADMIN", status: "Active" };
  } else {
    // Load the shared dataset once and reuse it for both staff validation and login response.
    latestData = loadData_();
    const staff = latestData.staff.find(function (member) {
      return String(member.customId || "").trim().toLowerCase() === staffId && normalizeMobile_(member.mobileNumber || member.id) === mobileNumber;
    });
    const rawStoredRole = String(staff && staff.role || "STAFF").toUpperCase();
    const storedRole = ["OPERATOR", "SUPERVISOR"].includes(rawStoredRole) ? "STAFF" : rawStoredRole;
    if (!staff || staff.status !== "Active" || storedRole !== requestedRole) {
      cache.put(attemptsKey, String(attempts + 1), LOGIN_ATTEMPT_TTL_SECONDS);
      logLoginActivity_({ status:"FAILED", staffId:staffId, staffName:staff ? staff.name : "", mobileNumber:staff ? normalizeMobile_(staff.mobileNumber || staff.id) : mobileNumber, role:requestedRole, device:request.userAgent, reason:"Invalid ID/mobile, role mismatch or inactive account" });
      notifyLoginSafely_({name:staff ? staff.name : "Unknown",id:staff ? (staff.customId || staff.id) : staffId,role:requestedRole,mobileNumber:staff ? normalizeMobile_(staff.mobileNumber || staff.id) : mobileNumber},request,"FAILED","Invalid ID/mobile, role mismatch or inactive account");
      throw new Error("Staff ID, mobile number or selected role is incorrect, or the account is inactive.");
    }
    user = { id: staff.id, mobileNumber: mobileNumber, name: staff.name, role: storedRole, status: staff.status, bankName: String(staff.bankName || staff.bank || "").trim(), branchName: String(staff.branchName || staff.branch || "").trim() };
  }

  cache.remove(attemptsKey);
  const sessionToken = Utilities.getUuid() + Utilities.getUuid();
  cache.put("desk_session_" + sessionToken, JSON.stringify({ mobileNumber: user.mobileNumber, role: user.role }), SESSION_TTL_SECONDS);
  if (!latestData) latestData = loadData_();
  logLoginActivity_({ status:"SUCCESS", staffId:user.role === "ADMIN" ? "ADMIN" : (staffId || user.id), staffName:user.name, mobileNumber:user.mobileNumber, role:user.role, device:request.userAgent, reason:"" });
  notifyLoginSafely_(user,request,"SUCCESS","");
  return { success: true, sessionToken: sessionToken, role: user.role, profile: { id: user.id, name: user.name, mobileNumber: user.mobileNumber, role: user.role, bankName: user.bankName || "", branchName: user.branchName || "" }, data: dataForRole_(latestData, user) };
}

function getSessionUser_(sessionToken, data) {
  // Always normalize the supplied data before reading staff; this also protects
  // older/empty storage states during the historical Suri import.
  data = normalizeData_(data || {});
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
          const recordStaffId = String(item.staffId || "").trim().toLowerCase();
          const recordStaffName = normalizeScopeValue_(item.staffName || "");
          return String(member.id || "").trim().toLowerCase() === recordStaffId ||
            String(member.customId || "").trim().toLowerCase() === recordStaffId ||
            mobile === normalizeMobile_(item.staffMobileNumber || "") ||
            mobile === normalizeMobile_(item.staffId || "") ||
            (!!recordStaffName && normalizeScopeValue_(member.name || "") === recordStaffName);
        });
        if (owner) {
          recordBank = recordBank || owner.bankName || owner.bank || "";
          recordBranch = recordBranch || owner.branchName || owner.branch || "";
        }
      }
      return normalizeScopeValue_(recordBank) === bank && normalizeBranchScope_(recordBranch) === normalizeBranchScope_(branch);
    }
    safe.entries = safe.entries.filter(function (item) {
      return !!bank && !!branch && recordScope_(item);
    });
    safe.payments = bank && branch ? safe.payments.filter(recordScope_) : [];
    safe.salaryPayments = [];
    safe.attendance = [];
    safe.investments = [];
    safe.weeklyFundEvents = [];
    safe.weeklyClosings = [];
    return safe;
  }
  safe.entries = safe.entries.filter(function (item) { return recordBelongsTo_(item, user); });
  safe.payments = safe.payments.filter(function (item) { return recordBelongsTo_(item, user); });
  safe.salaryPayments = [];
  safe.attendance = [];
  safe.investments = [];
  safe.weeklyFundEvents = [];
  safe.weeklyClosings = [];
  return safe;
}

function normalizeScopeValue_(value) {
  return String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
}

function normalizeBranchScope_(value) {
  return normalizeScopeValue_(value).replace(/[._-]+/g, " ").replace(/\s+branch$/i, "").replace(/\s+/g, " ").trim();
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


/**
 * Encrypted incremental D1 mirror after a successful legacy Sheet save.
 * Apps Script session/role checks happen before this function is called.
 * BGL slipData and staff credentials are deliberately excluded.
 * Sheet remains the source of truth until a separate verified cutover.
 */
function mirrorD1Changes_(beforeData, afterData) {
  const secret = PropertiesService.getScriptProperties().getProperty("MIGRATION_SECRET");
  if (!secret || String(secret).length < 32) return { success: false, pending: true, reason: "D1 mirror secret is not configured." };
  const endpoint = "https://as-aadhaar-desk.pages.dev/api/d1-write";
  const collectionRows = function (data, name) {
    if (name === "agents") return Object.keys(data.agents || {}).map(function (key) {
      const value = data.agents[key];
      return Object.assign({ id: key }, value && typeof value === "object" ? value : { value: value });
    });
    return Array.isArray(data[name]) ? data[name] : [];
  };
  const collections = ["staff","entries","agents","payments","salaryPayments","attendance","investments","weeklyFundEvents","weeklyClosings"];
  const totals = { upserted: 0, deleted: 0, collections: {} };
  try {
    collections.forEach(function (name) {
      const sanitize = function (row) {
        const payload = Object.assign({}, row);
        if (name === "entries") delete payload.slipData;
        if (name === "staff") ["pin","password","passcode","passwordHash","pinHash"].forEach(function (key) { delete payload[key]; });
        return payload;
      };
      const oldRows = collectionRows(beforeData || {}, name);
      const newRows = collectionRows(afterData || {}, name);
      const oldMap = new Map(oldRows.map(function (row) { return [String(row && row.id || ""), row]; }));
      const newMap = new Map(newRows.map(function (row) { return [String(row && row.id || ""), row]; }));
      const upserts = [];
      const deletes = [];
      newMap.forEach(function (row, id) {
        if (!id) throw new Error("A " + name + " record is missing its ID.");
        const next = sanitize(row);
        const prior = oldMap.get(id);
        if (!prior || JSON.stringify(sanitize(prior)) !== JSON.stringify(next)) {
          upserts.push({
            id: id,
            staffId: row.staffId || row.staffMobileNumber || (name === "staff" ? (row.customId || row.id) : ""),
            bankName: row.bankName || row.bank || "",
            branchName: row.branchName || row.branch || "",
            recordType: row.type || row.kind || name,
            createdAt: row.createdAt || row.date || row.timestamp || "",
            payload: next
          });
        }
      });
      oldMap.forEach(function (_row, id) { if (id && !newMap.has(id)) deletes.push(id); });
      let sentUpserts = 0, sentDeletes = 0;
      const batchCount = Math.max(Math.ceil(upserts.length / 20), Math.ceil(deletes.length / 20));
      for (let batchIndex = 0; batchIndex < batchCount; batchIndex++) {
        const records = upserts.slice(batchIndex * 20, (batchIndex + 1) * 20);
        const deleteIds = deletes.slice(batchIndex * 20, (batchIndex + 1) * 20);
        const response = UrlFetchApp.fetch(endpoint, {
          method: "post", contentType: "application/json",
          headers: { "X-Migration-Secret": String(secret) },
          payload: JSON.stringify({ collection: name, records: records, deleteIds: deleteIds }),
          muteHttpExceptions: true, followRedirects: false
        });
        let result = {};
        try { result = JSON.parse(response.getContentText() || "{}"); } catch (_) {}
        if (response.getResponseCode() !== 200 || result.success !== true ||
            Number(result.upserted) !== records.length || Number(result.deleted) !== deleteIds.length) {
          throw new Error("D1 mirror failed for " + name + " batch " + (batchIndex + 1) + ".");
        }
        sentUpserts += records.length;
        sentDeletes += deleteIds.length;
      }
      totals.collections[name] = { upserted: sentUpserts, deleted: sentDeletes };
      totals.upserted += sentUpserts;
      totals.deleted += sentDeletes;
    });
    return { success: true, upserted: totals.upserted, deleted: totals.deleted, collections: totals.collections };
  } catch (error) {
    console.error("D1 mirror pending: " + String(error && error.message || error));
    return { success: false, pending: true, upserted: totals.upserted, deleted: totals.deleted, reason: "Sheet save succeeded; D1 mirror needs retry." };
  }
}

function syncForRole_(payload, existing, user) {
  const incoming = normalizeData_(payload);
  // Backward compatibility: older app builds do not send these collections.
  // Preserve cloud copies rather than silently clearing them on an old-client sync.
  ["investments", "weeklyFundEvents", "weeklyClosings"].forEach(function (key) {
    if (!Object.prototype.hasOwnProperty.call(payload || {}, key)) incoming[key] = existing[key] || [];
  });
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
    recordEntryAuditChanges_(existing.entries, incoming.entries, user, "Entry");
    recordEntryAuditChanges_(existing.payments, incoming.payments, user, "Associate Payment");
    saveData_(incoming);
    const d1Mirror = mirrorD1Changes_(existing, incoming);
    telegramNotifyDataChanges_(existing, incoming, user, true);
    return { success: true, role: user.role, syncedAt: new Date().toISOString(), d1Mirror: d1Mirror };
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
  const d1Mirror = mirrorD1Changes_(existing, merged);
  telegramNotifySyncChanges_(beforeEntries, merged.entries, beforePayments, merged.payments, user, false);
  return { success: true, role: user.role, syncedAt: new Date().toISOString(), d1Mirror: d1Mirror };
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
  const kind=String(payload.kind||payload.type||"").toUpperCase(), amount=Number(payload.amount), dateKey=String(payload.dateKey||"");
  const bank=String(payload.bank||"").trim(), branch=String(payload.branch||"").trim();
  if(kind!=="OPENING" && kind!=="WITHDRAWAL") throw new Error("Invalid fund transaction type.");
  if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(dateKey) || !Number.isFinite(amount) || amount<0 || (kind!=="OPENING"&&amount<=0)) throw new Error("Enter a valid date and amount.");
  if(!bank||!branch) throw new Error("Select Bank and Branch first.");
  const data=normalizeData_(loadData_()), range=weeklyRange_(dateKey);
  if(kind==="OPENING") data.weeklyFundEvents=(data.weeklyFundEvents||[]).filter(function(e){return !(weeklySameScope_(e,bank,branch)&&String(e.type||e.kind).toUpperCase()==="OPENING"&&weeklyInRange_(e.dateKey,range));});
  const event={id:Utilities.getUuid(),type:kind,kind:kind,bank:bank,branch:branch,amount:amount,dateKey:dateKey,timestamp:new Date().toISOString(),recordedBy:user.name||"Admin"};
  data.weeklyFundEvents.unshift(event); saveData_(data);
  const sheet=getOrCreateLogSheet_("WeeklyFund",["Date","Kind","Amount","Created By","Role","Timestamp"]);
  sheet.appendRow([dateKey,kind,amount,user.name||"Admin",user.role||"ADMIN",new Date()]);
  return {saved:true,event:event,weeklyFundEvents:data.weeklyFundEvents};
}

function weeklyRange_(dateKey){const d=new Date(dateKey+"T12:00:00");const day=(d.getDay()+6)%7;const s=new Date(d);s.setDate(d.getDate()-day);const e=new Date(s);e.setDate(s.getDate()+6);const f=function(x){return Utilities.formatDate(x,"Asia/Kolkata","yyyy-MM-dd");};return {start:f(s),end:f(e)};}
function weeklyNorm_(v){return String(v||"").trim().replace(/\\s+/g," ").toLowerCase();}
function weeklyBranchNorm_(v){return weeklyNorm_(v).replace(/[._-]+/g," ").replace(/\\s+branch$/i,"").trim();}
function weeklySameScope_(row,bank,branch){return weeklyNorm_(row.bankName||row.bank)===weeklyNorm_(bank)&&weeklyBranchNorm_(row.branchName||row.branch)===weeklyBranchNorm_(branch);}
function weeklyInRange_(dateKey,range){const d=String(dateKey||"");return d>=range.start&&d<=range.end;}
function weeklyPayload_(payload){const bank=String(payload.bank||"").trim(),branch=String(payload.branch||"").trim(),weekStart=String(payload.weekStart||""),weekEnd=String(payload.weekEnd||"");if(!bank||!branch||!/^\\d{4}-\\d{2}-\\d{2}$/.test(weekStart)||!/^\\d{4}-\\d{2}-\\d{2}$/.test(weekEnd))throw new Error("Invalid Bank, Branch or week.");return {bank:bank,branch:branch,weekStart:weekStart,weekEnd:weekEnd};}
function saveWeeklyClosing_(payload,user,data){const scope=weeklyPayload_(payload);const duplicate=(data.weeklyClosings||[]).some(function(x){return weeklySameScope_(x,scope.bank,scope.branch)&&x.weekStart===scope.weekStart&&x.weekEnd===scope.weekEnd&&String(x.status||"ACTIVE").toUpperCase()!=="CANCELLED";});if(duplicate)throw new Error("This week is already closed for this Branch.");const row={id:String(payload.id||Utilities.getUuid()),bank:scope.bank,branch:scope.branch,weekStart:scope.weekStart,weekEnd:scope.weekEnd,closingBalance:Number(payload.closingBalance)||0,status:"ACTIVE",closedAt:new Date().toLocaleString("en-IN",{timeZone:"Asia/Kolkata"}),timestamp:new Date().toISOString(),closedBy:user.name||"Admin"};data.weeklyClosings.unshift(row);saveData_(data);return {saved:true,closing:row,weeklyClosings:data.weeklyClosings};}
function undoWeeklyClosing_(payload,user,data){const scope=weeklyPayload_(payload);const rows=(data.weeklyClosings||[]).filter(function(x){return weeklySameScope_(x,scope.bank,scope.branch)&&x.weekStart===scope.weekStart&&x.weekEnd===scope.weekEnd&&String(x.status||"ACTIVE").toUpperCase()!=="CANCELLED";}).sort(function(a,b){return String(b.timestamp||"").localeCompare(String(a.timestamp||""));});const target=payload.closingId?(data.weeklyClosings||[]).find(function(x){return String(x.id)===String(payload.closingId)&&rows.some(function(r){return r.id===x.id;});}):rows[0];if(!target)throw new Error("No active Weekly Closing was found.");target.status="CANCELLED";target.cancelledAt=new Date().toISOString();target.cancelledBy=user.name||"Admin";target.cancelReason=String(payload.reason||"Admin undo").slice(0,200);saveData_(data);return {undone:true,closing:target,weeklyClosings:data.weeklyClosings};}
function resetWeeklyClosing_(payload,user,data){const scope=weeklyPayload_(payload),range={start:scope.weekStart,end:scope.weekEnd};let cancelled=0;(data.weeklyClosings||[]).forEach(function(x){if(weeklySameScope_(x,scope.bank,scope.branch)&&x.weekStart===scope.weekStart&&x.weekEnd===scope.weekEnd&&String(x.status||"ACTIVE").toUpperCase()!=="CANCELLED"){x.status="CANCELLED";x.cancelledAt=new Date().toISOString();x.cancelledBy=user.name||"Admin";x.cancelReason="Weekly reset";cancelled++;}});const before=(data.weeklyFundEvents||[]).length;data.weeklyFundEvents=(data.weeklyFundEvents||[]).filter(function(e){return !(weeklySameScope_(e,scope.bank,scope.branch)&&weeklyInRange_(e.dateKey,range));});saveData_(data);return {reset:true,cancelledClosings:cancelled,removedFundEvents:before-data.weeklyFundEvents.length,weeklyClosings:data.weeklyClosings,weeklyFundEvents:data.weeklyFundEvents};}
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
    map.set(id, Object.assign({}, prior || {}, item, {
      staffId: user.id,
      staffMobileNumber: user.mobileNumber,
      bankName: item.bankName || item.bank || (prior && (prior.bankName || prior.bank)) || user.bankName || "",
      branchName: item.branchName || item.branch || (prior && (prior.branchName || prior.branch)) || user.branchName || ""
    }));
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
    attendance: Array.isArray(data.attendance) ? data.attendance : [],
    investments: Array.isArray(data.investments) ? data.investments : [],
    weeklyFundEvents: Array.isArray(data.weeklyFundEvents) ? data.weeklyFundEvents : [],
    weeklyClosings: Array.isArray(data.weeklyClosings) ? data.weeklyClosings : []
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
  const normalized = normalizeData_(data);
  const serialized = JSON.stringify(normalized);
  const chunks = splitIntoChunks_(serialized);
  const sheet = getDataSheet_();
  sheet.clearContents();
  sheet.getRange(1, 1, chunks.length, 1).setValues(chunks.map(function (chunk) { return ["json:" + chunk]; }));
  PropertiesService.getScriptProperties().deleteProperty(DATA_PROPERTY);

  // Keep a human-readable table beside the JSON source of truth.
  // A table refresh failure must never interrupt the main cloud save.
  try {
    updateEntriesTable_(normalized.entries);
  } catch (error) {
    console.warn("Sheet2 table refresh skipped: " + error.message);
  }
}

function refreshEntriesTable() {
  const data = loadData_();
  updateEntriesTable_(data.entries || []);
  Logger.log("Sheet2 updated with " + (data.entries || []).length + " entry records.");
}

function updateEntriesTable_(entries) {
  const spreadsheet = getDataSheet_().getParent();
  let table = spreadsheet.getSheetByName("Sheet2");
  if (!table) table = spreadsheet.insertSheet("Sheet2");

  const records = Array.isArray(entries) ? entries : [];
  const headers = [];
  const seen = {};
  records.forEach(function (record) {
    if (!record || typeof record !== "object" || Array.isArray(record)) return;
    Object.keys(record).forEach(function (key) {
      if (!seen[key]) {
        seen[key] = true;
        headers.push(key);
      }
    });
  });

  table.clearContents();
  if (!headers.length) {
    table.getRange(1, 1).setValue("No entry records");
    return;
  }

  const rows = records.map(function (record) {
    return headers.map(function (key) {
      const value = record && record[key] !== undefined ? record[key] : "";
      if (value === null) return "";
      if (typeof value === "object") return JSON.stringify(value);
      return value;
    });
  });

  table.getRange(1, 1, 1, headers.length).setValues([headers]);
  if (rows.length) {
    const chunkSize = 500;
    for (let start = 0; start < rows.length; start += chunkSize) {
      const batch = rows.slice(start, start + chunkSize);
      table.getRange(start + 2, 1, batch.length, headers.length).setValues(batch);
    }
  }
  table.setFrozenRows(1);
  table.getRange(1, 1, 1, headers.length).setFontWeight("bold");
  table.autoResizeColumns(1, headers.length);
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
  const spreadsheet = sheet.getParent();

  // Recreate required support tabs after accidental sheet-tab deletion.
  getOrCreateLogSheet_("LoginActivity", ["Timestamp","Status","Staff ID","Staff Name","Mobile","Role","Device / Browser","Reason"]);
  getOrCreateLogSheet_("EditDeleteHistory", ["Timestamp","Action","Record Type","Record ID","Customer","Associate","Staff Name","Role","Summary"]);
  getOrCreateLogSheet_("DailyClosings", ["Date","Opening Cash","Expected Cash","Actual Cash","Variance","Associate Payments","BGL Deposit","Expenses","Entries","Notes","Closed By","Timestamp","Snapshot"]);
  getOrCreateLogSheet_("WeeklyFund", ["Date","Kind","Amount","Created By","Role","Timestamp"]);
  getOrCreateLogSheet_("TelegramNotificationLog", ["Timestamp","Status","Event","Telegram Message ID","Error"]);

  Logger.log("AS Aadhaar Desk storage and support tabs are ready: " + spreadsheet.getUrl());
}

function jsonOutput_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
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


/**
 * Read-only server-to-server connectivity check for the D1 migration receiver.
 * The shared secret stays in Apps Script Script Properties and is never sent
 * to the browser or returned in an API response.
 */
/** Run this function from the Apps Script editor to verify D1 connectivity. */
function testD1MigrationConnection() {
  const result = checkD1MigrationConnection_();
  console.log(JSON.stringify(result));
  return result;
}

function checkD1MigrationConnection_() {
  const secret = PropertiesService.getScriptProperties().getProperty("MIGRATION_SECRET");
  if (!secret || String(secret).length < 32) {
    throw new Error("Migration secret is missing or too short in Script Properties.");
  }
  const url = "https://as-aadhaar-desk.pages.dev/api/migration-check";
  const response = UrlFetchApp.fetch(url, {
    method: "get",
    headers: { "X-Migration-Secret": String(secret) },
    muteHttpExceptions: true,
    followRedirects: false
  });
  const status = response.getResponseCode();
  let result = {};
  try { result = JSON.parse(response.getContentText() || "{}"); } catch (_) {}
  if (status !== 200 || result.success !== true || result.database !== "connected" || result.readOnly !== true) {
    throw new Error("D1 migration connectivity check failed (HTTP " + status + ", " + String(result.code || result.message || "unknown") + ").");
  }
  return {
    database: "connected",
    records: Number(result.records) || 0,
    migrationStates: Number(result.migrationStates) || 0,
    readOnly: true
  };
}


/**
 * READ-ONLY migration preflight.
 * Reads the existing Apps Script source and reports aggregate counts only.
 * It does not send data, write to Sheets, or modify D1.
 */
function previewD1Migration() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const data = normalizeData_(loadData_());
    const collections = [
      "staff", "entries", "payments", "salaryPayments",
      "attendance", "investments", "weeklyFundEvents", "weeklyClosings"
    ];
    const report = { source: "Google Apps Script", readOnly: true, collections: {}, totalRecords: 0, missingIds: 0, duplicateIds: 0, agents: 0 };
    collections.forEach(function (name) {
      const rows = Array.isArray(data[name]) ? data[name] : [];
      const seen = {};
      let missing = 0;
      let duplicates = 0;
      rows.forEach(function (row) {
        const id = row && row.id != null ? String(row.id).trim() : "";
        if (!id) missing++;
        else if (seen[id]) duplicates++;
        else seen[id] = true;
      });
      report.collections[name] = { count: rows.length, missingIds: missing, duplicateIds: duplicates };
      report.totalRecords += rows.length;
      report.missingIds += missing;
      report.duplicateIds += duplicates;
    });
    report.agents = data.agents && typeof data.agents === "object" && !Array.isArray(data.agents)
      ? Object.keys(data.agents).length : 0;
    report.totalRecords += report.agents;
    console.log(JSON.stringify(report));
    return report;
  } finally {
    lock.releaseLock();
  }
}


/**
 * Migrates ONLY staff records to D1, using the encrypted receiver.
 * Idempotent by (collection, id); does not touch entries, slips, payments or Sheets.
 */
function migrateD1StaffOnly() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const secret = PropertiesService.getScriptProperties().getProperty("MIGRATION_SECRET");
    if (!secret || String(secret).length < 32) throw new Error("Migration secret is missing or too short in Script Properties.");

    const data = normalizeData_(loadData_());
    const rows = Array.isArray(data.staff) ? data.staff : [];
    if (!rows.length) throw new Error("No staff records found; nothing was sent.");

    const prepared = rows.map(function (row, index) {
      if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error("Invalid staff record at row " + (index + 1) + ".");
      const id = row.id != null && String(row.id).trim() ? String(row.id).trim() : "";
      if (!id) throw new Error("Missing staff record ID at row " + (index + 1) + ".");
      const payload = Object.assign({}, row);
      ["pin", "password", "passcode", "passwordHash", "pinHash"].forEach(function (key) { delete payload[key]; });
      const bytes = Utilities.newBlob(JSON.stringify(payload)).getBytes().length;
      if (bytes > 180000) throw new Error("Staff record at row " + (index + 1) + " exceeds the safe migration size limit.");
      return {
        id: id,
        staffId: row.staffId || row.staffMobileNumber || row.customId || row.id || "",
        bankName: row.bankName || row.bank || "",
        branchName: row.branchName || row.branch || "",
        recordType: row.type || row.kind || "staff",
        createdAt: row.createdAt || row.date || row.timestamp || "",
        payload: payload,
        bytes: bytes
      };
    });

    const batches = [];
    let current = [];
    let currentBytes = 0;
    prepared.forEach(function (record) {
      if (current.length && (current.length >= 20 || currentBytes + record.bytes > 650000)) {
        batches.push(current);
        current = [];
        currentBytes = 0;
      }
      current.push(record);
      currentBytes += record.bytes;
    });
    if (current.length) batches.push(current);

    const endpoint = "https://as-aadhaar-desk.pages.dev/api/migration-batch";
    const migrationName = "as-aadhaar-desk-" + Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyyMMdd");
    let accepted = 0;
    for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
      const batch = batches[batchIndex].map(function (record) {
        return {
          id: record.id, staffId: record.staffId, bankName: record.bankName,
          branchName: record.branchName, recordType: record.recordType,
          createdAt: record.createdAt, payload: record.payload
        };
      });
      const response = UrlFetchApp.fetch(endpoint, {
        method: "post",
        contentType: "application/json",
        headers: { "X-Migration-Secret": String(secret) },
        payload: JSON.stringify({
          migrationName: migrationName, collection: "staff",
          batchIndex: batchIndex, batchCount: batches.length, records: batch
        }),
        muteHttpExceptions: true,
        followRedirects: false
      });
      const status = response.getResponseCode();
      let result = {};
      try { result = JSON.parse(response.getContentText() || "{}"); } catch (_) {}
      if (status !== 200 || result.success !== true || Number(result.acceptedRecords) !== batch.length) {
        throw new Error("Staff-only migration stopped at batch " + (batchIndex + 1) + "/" + batches.length + " (HTTP " + status + "). Check migration status; Google Sheets source was not changed.");
      }
      accepted += Number(result.acceptedRecords);
    }
    const summary = {
      success: true, collection: "staff", sourceRecords: rows.length,
      encryptedRecordsAccepted: accepted, sourceReadOnly: true,
      otherCollectionsTouched: false, slipDataMigrated: false
    };
    console.log(JSON.stringify(summary));
    return summary;
  } finally {
    lock.releaseLock();
  }
}


/**
 * Copies the current Apps Script dataset into D1 in small, repeatable batches.
 * Source Sheets are only read. D1 writes are idempotent by (collection, id).
 * Run manually after reviewing previewD1Migration().
 */
function migrateD1Data() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const secret = PropertiesService.getScriptProperties().getProperty("MIGRATION_SECRET");
    if (!secret || String(secret).length < 32) throw new Error("Migration secret is missing or too short in Script Properties.");

    const data = normalizeData_(loadData_());
    const endpoint = "https://as-aadhaar-desk.pages.dev/api/migration-batch";
    const migrationName = "as-aadhaar-desk-" + Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyyMMdd");
    const collections = [
      { name: "staff", rows: Array.isArray(data.staff) ? data.staff : [] },
      { name: "entries", rows: Array.isArray(data.entries) ? data.entries : [] },
      { name: "agents", rows: Object.keys(data.agents || {}).map(function (key) {
          const value = data.agents[key];
          return Object.assign({ id: key, agentKey: key }, value && typeof value === "object" ? value : { value: value });
        }) },
      { name: "payments", rows: Array.isArray(data.payments) ? data.payments : [] },
      { name: "salaryPayments", rows: Array.isArray(data.salaryPayments) ? data.salaryPayments : [] },
      { name: "attendance", rows: Array.isArray(data.attendance) ? data.attendance : [] },
      { name: "investments", rows: Array.isArray(data.investments) ? data.investments : [] },
      { name: "weeklyFundEvents", rows: Array.isArray(data.weeklyFundEvents) ? data.weeklyFundEvents : [] },
      { name: "weeklyClosings", rows: Array.isArray(data.weeklyClosings) ? data.weeklyClosings : [] }
    ];

    const summary = { migrationName: migrationName, source: "Google Apps Script", sourceReadOnly: true, collections: {}, totalSent: 0 };
    collections.forEach(function (collection) {
      const rows = collection.rows;
      const prepared = rows.map(function (row, index) {
        if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error("Invalid source record in " + collection.name + " at row " + (index + 1) + ".");
        const id = row.id != null && String(row.id).trim() ? String(row.id).trim() : (collection.name === "agents" ? String(row.agentKey || "").trim() : "");
        if (!id) throw new Error("Missing record ID in " + collection.name + " at row " + (index + 1) + ".");
        const payload = Object.assign({}, row);
        delete payload.agentKey;
        // BGL slip images remain in the original Google Sheet (AppData).
        // Never copy their large Base64 data into D1.
        if (collection.name === "entries") delete payload.slipData;
        // Staff authentication credentials must never be migrated as plaintext.
        if (collection.name === "staff") {
          ["pin", "password", "passcode", "passwordHash", "pinHash"].forEach(function (key) {
            delete payload[key];
          });
        }
        const payloadJson = JSON.stringify(payload);
        const byteLength = Utilities.newBlob(payloadJson).getBytes().length;
        if (byteLength > 180000) throw new Error("One record in " + collection.name + " exceeds the safe migration size limit.");
        return {
          id: id,
          staffId: row.staffId || row.staffMobileNumber || (collection.name === "staff" ? (row.customId || row.id) : ""),
          bankName: row.bankName || row.bank || "",
          branchName: row.branchName || row.branch || "",
          recordType: row.type || row.kind || collection.name,
          createdAt: row.createdAt || row.date || row.timestamp || "",
          payload: payload,
          _bytes: byteLength
        };
      });

      const batches = [];
      let current = [];
      let currentBytes = 0;
      prepared.forEach(function (record) {
        if (current.length && (current.length >= 20 || currentBytes + record._bytes > 650000)) {
          batches.push(current);
          current = [];
          currentBytes = 0;
        }
        current.push(record);
        currentBytes += record._bytes;
      });
      if (current.length) batches.push(current);

      let accepted = 0;
      for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
        const batch = batches[batchIndex].map(function (record) {
          return {
            id: record.id,
            staffId: record.staffId,
            bankName: record.bankName,
            branchName: record.branchName,
            recordType: record.recordType,
            createdAt: record.createdAt,
            payload: record.payload
          };
        });
        const response = UrlFetchApp.fetch(endpoint, {
          method: "post",
          contentType: "application/json",
          headers: { "X-Migration-Secret": String(secret) },
          payload: JSON.stringify({
            migrationName: migrationName,
            collection: collection.name,
            batchIndex: batchIndex,
            batchCount: batches.length,
            records: batch
          }),
          muteHttpExceptions: true,
          followRedirects: false
        });
        const status = response.getResponseCode();
        let result = {};
        try { result = JSON.parse(response.getContentText() || "{}"); } catch (_) {}
        if (status !== 200 || result.success !== true || Number(result.acceptedRecords) !== batch.length) {
          throw new Error("D1 migration stopped at " + collection.name + " batch " + (batchIndex + 1) + "/" + batches.length + " (HTTP " + status + "). Check D1 migration status before retrying; source data was not changed.");
        }
        accepted += Number(result.acceptedRecords);
      }
      summary.collections[collection.name] = { source: rows.length, accepted: accepted, batches: batches.length };
      summary.totalSent += accepted;
    });

    console.log(JSON.stringify(summary));
    return summary;
  } finally {
    lock.releaseLock();
  }
}


/**
 * READ-ONLY diagnostic for oversized migration entries.
 * Reports sizes and row positions only; never logs customer data or record IDs.
 */
function diagnoseD1OversizedEntries() {
  const data = normalizeData_(loadData_());
  const rows = Array.isArray(data.entries) ? data.entries : [];
  const oversized = [];
  let largestBytes = 0;
  let largestRow = 0;
  rows.forEach(function (row, index) {
    const bytes = Utilities.newBlob(JSON.stringify(row || {})).getBytes().length;
    if (bytes > largestBytes) {
      largestBytes = bytes;
      largestRow = index + 1;
    }
    if (bytes > 180000) oversized.push({ row: index + 1, bytes: bytes });
  });
  const report = {
    readOnly: true,
    entryCount: rows.length,
    oversizedCount: oversized.length,
    largestRecordBytes: largestBytes,
    largestRecordRow: largestRow,
    oversizedRows: oversized.slice(0, 20)
  };
  console.log(JSON.stringify(report));
  return report;
}


/**
 * READ-ONLY: reports field names, data types and byte sizes for oversized entries.
 * Never logs field values, customer names, IDs, images, or other record contents.
 */
function diagnoseD1OversizedEntryFields() {
  const data = normalizeData_(loadData_());
  const rows = Array.isArray(data.entries) ? data.entries : [];
  const targetRows = [19, 23];
  const report = { readOnly: true, inspectedRows: [] };

  function inspect(value, path, output, depth) {
    if (depth > 4 || value == null || typeof value !== "object" || Array.isArray(value)) {
      const bytes = Utilities.newBlob(JSON.stringify(value === undefined ? null : value)).getBytes().length;
      output.push({ field: path, type: value === null ? "null" : Array.isArray(value) ? "array" : typeof value, bytes: bytes });
      return;
    }
    const keys = Object.keys(value);
    if (!keys.length) {
      output.push({ field: path, type: "object", bytes: 2 });
      return;
    }
    keys.forEach(function (key) {
      const childPath = path ? path + "." + key : key;
      const child = value[key];
      if (child && typeof child === "object" && !Array.isArray(child) && depth < 4) {
        inspect(child, childPath, output, depth + 1);
      } else {
        const bytes = Utilities.newBlob(JSON.stringify(child === undefined ? null : child)).getBytes().length;
        output.push({ field: childPath, type: child === null ? "null" : Array.isArray(child) ? "array" : typeof child, bytes: bytes });
      }
    });
  }

  targetRows.forEach(function (rowNumber) {
    const row = rows[rowNumber - 1];
    if (!row) return;
    const fields = [];
    inspect(row, "", fields, 0);
    fields.sort(function (a, b) { return b.bytes - a.bytes; });
    report.inspectedRows.push({
      row: rowNumber,
      totalBytes: Utilities.newBlob(JSON.stringify(row)).getBytes().length,
      largestFields: fields.slice(0, 15)
    });
  });
  console.log(JSON.stringify(report));
  return report;
}

/**
 * Read-only mirror check: compares the source Staff count with the number
 * of D1 staff records successfully decrypted. No records or payloads returned.
 */
function checkD1StaffMirror() {
  const sourceData = normalizeData_(loadData_());
  const sourceCount = Array.isArray(sourceData.staff) ? sourceData.staff.length : 0;
  const d1 = verifyD1StaffDecryption();
  const d1Count = Number(d1.successfullyDecrypted || 0);
  const result = {
    success: d1.success === true && sourceCount === d1Count,
    sourceStaffCount: sourceCount,
    d1DecryptedStaffCount: d1Count,
    countsMatch: sourceCount === d1Count,
    readOnly: true,
    payloadReturned: false,
    note: sourceCount === d1Count
      ? "Staff counts match; source Sheet and D1 were not changed."
      : "Staff counts differ; do not switch the app to D1."
  };
  console.log(JSON.stringify(result));
  if (!result.success) throw new Error("D1 Staff mirror count check failed. Keep the app on the existing Google Sheets backend.");
  return result;
}

/**
 * Read-only test: decrypt migrated D1 staff records without returning
 * staff payloads to the Apps Script execution log.
 */
function verifyD1StaffDecryption() {
  const secret = PropertiesService.getScriptProperties().getProperty("MIGRATION_SECRET");
  if (!secret || String(secret).length < 32) {
    throw new Error("Migration secret is missing or too short in Script Properties.");
  }
  const response = UrlFetchApp.fetch("https://as-aadhaar-desk.pages.dev/api/migration-read", {
    method: "post",
    contentType: "application/json",
    headers: { "X-Migration-Secret": String(secret) },
    payload: JSON.stringify({ action: "verify" }),
    muteHttpExceptions: true,
    followRedirects: false
  });
  const status = response.getResponseCode();
  let result = {};
  try { result = JSON.parse(response.getContentText() || "{}"); } catch (_) {}
  if (status !== 200 || result.success !== true) {
    throw new Error("D1 staff decryption verification failed (HTTP " + status + "). " +
      String(result.message || "Check Cloudflare deployment and encryption settings."));
  }
  const summary = {
    success: true,
    collection: result.collection,
    encryptedRecordsFound: Number(result.encryptedRecordsFound || 0),
    successfullyDecrypted: Number(result.successfullyDecrypted || 0),
    payloadReturned: false,
    sourceSheetChanged: false,
    note: "Read-only decryption verification completed."
  };
  console.log(JSON.stringify(summary));
  return summary;
}

/**
 * READ-ONLY full D1 audit. Decrypts every D1 record server-side and returns
 * aggregate counts plus safety checks only; never returns customer payloads.
 * Does not write to D1 or modify Google Sheets.
 */
function verifyD1AllRecords() {
  const secret = PropertiesService.getScriptProperties().getProperty("MIGRATION_SECRET");
  if (!secret || String(secret).length < 32) {
    throw new Error("Migration secret is missing or too short in Script Properties.");
  }
  const response = UrlFetchApp.fetch("https://as-aadhaar-desk.pages.dev/api/migration-read", {
    method: "post",
    contentType: "application/json",
    headers: { "X-Migration-Secret": String(secret) },
    payload: JSON.stringify({ action: "verifyAll" }),
    muteHttpExceptions: true,
    followRedirects: false
  });
  const status = response.getResponseCode();
  let result = {};
  try { result = JSON.parse(response.getContentText() || "{}"); } catch (_) {}
  if (status !== 200 || result.success !== true) {
    throw new Error("Full D1 audit failed (HTTP " + status + "). " +
      String(result.message || "Check Cloudflare deployment and encryption settings."));
  }
  const summary = {
    success: true,
    totalFound: Number(result.totalFound || 0),
    totalDecrypted: Number(result.totalDecrypted || 0),
    counts: result.counts || {},
    safetyChecks: result.safetyChecks || {},
    payloadReturned: false,
    sourceSheetChanged: false,
    note: "Read-only full D1 decryption audit completed; no records were changed."
  };
  console.log(JSON.stringify(summary));
  return summary;
}



/**
 * READ-ONLY pre-cutover gate. Confirms every source collection has the same
 * record count in D1, all encrypted D1 rows decrypt, and sensitive fields
 * remain excluded. This does NOT enable D1 Primary or modify either database.
 */
function checkD1PrimaryReadiness_() {
  const source = normalizeData_(loadData_());
  const audit = verifyD1AllRecords();
  const sourceCounts = {
    staff: source.staff.length,
    entries: source.entries.length,
    agents: Object.keys(source.agents || {}).length,
    payments: source.payments.length,
    salaryPayments: source.salaryPayments.length,
    attendance: source.attendance.length,
    investments: source.investments.length,
    weeklyFundEvents: source.weeklyFundEvents.length,
    weeklyClosings: source.weeklyClosings.length
  };
  const collectionChecks = {};
  let countsMatch = true;
  Object.keys(sourceCounts).forEach(function (name) {
    const d1Count = Number(audit.counts && audit.counts[name] && audit.counts[name].decrypted || 0);
    const matches = sourceCounts[name] === d1Count;
    collectionChecks[name] = { source: sourceCounts[name], d1: d1Count, matches: matches };
    if (!matches) countsMatch = false;
  });
  const safety = audit.safetyChecks || {};
  const safetyPassed = safety.entriesWithoutSlipData === true &&
    safety.staffWithoutCredentialFields === true &&
    safety.agentsWithoutAgentKey === true;
  const entryCountPreserved = Number(audit.counts && audit.counts.entries && audit.counts.entries.decrypted || 0) === 1322;
  const ready = audit.success === true && countsMatch && safetyPassed && entryCountPreserved;
  const report = {
    success: ready,
    readyForCutoverReview: ready,
    readOnly: true,
    d1PrimaryEnabled: false,
    entryCountPreserved: entryCountPreserved,
    collectionChecks: collectionChecks,
    safetyChecks: {
      entriesWithoutSlipData: safety.entriesWithoutSlipData === true,
      staffWithoutCredentialFields: safety.staffWithoutCredentialFields === true,
      agentsWithoutAgentKey: safety.agentsWithoutAgentKey === true
    },
    sourceSheetChanged: false,
    d1Changed: false,
    note: ready
      ? "Read-only parity gate passed. This is not the D1 Primary switch; review write-path and BGL Sheet handling before cutover."
      : "Read-only parity gate failed. Keep the existing backend; do not switch to D1."
  };
  console.log(JSON.stringify(report));
  return report;
}
