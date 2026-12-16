const DATA_PROPERTY = "AS_AADHAAR_DESK_DATA";
const SPREADSHEET_PROPERTY = "AS_AADHAAR_DESK_SPREADSHEET_ID";
const ADMIN_PIN_PROPERTY = "AS_AADHAAR_DESK_ADMIN_PIN";
const ADMIN_MOBILE_PROPERTY = "AS_AADHAAR_DESK_ADMIN_MOBILE";
const DATA_SHEET_NAME = "AppData";
const DATA_CHUNK_SIZE = 40000;
const SESSION_TTL_SECONDS = 21600;
const LOGIN_ATTEMPT_TTL_SECONDS = 900;
const MAX_LOGIN_ATTEMPTS = 5;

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

    if (action === "load" || action === "adminLoad") {
      const data = loadData_();
      const user = getSessionUser_(request.sessionToken, data);
      if (action === "load") {
        return jsonOutput_({ success: true, data: dataForRole_(data, user) });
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
        saveData_(incoming);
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
  if (!mobileNumber || (requestedRole === "ADMIN" && !pin) || (requestedRole !== "ADMIN" && !staffId)) throw new Error(requestedRole === "ADMIN" ? "Enter admin mobile number and PIN." : "Enter Staff ID and mobile number.");
  if (["STAFF", "ADMIN"].indexOf(requestedRole) === -1) throw new Error("Select a valid login role.");

  const cache = CacheService.getScriptCache();
  const attemptsKey = loginAttemptsKey_(mobileNumber);
  const attempts = Number(cache.get(attemptsKey) || 0);
  if (attempts >= MAX_LOGIN_ATTEMPTS) throw new Error("Too many login attempts. Try again in 15 minutes.");

  const properties = PropertiesService.getScriptProperties();
  const adminMobile = normalizeMobile_(properties.getProperty("AS_AADHAAR_DESK_ADMIN_MOBILE"));
  const adminPin = String(properties.getProperty(ADMIN_PIN_PROPERTY) || "");
  let user;
  if (requestedRole === "ADMIN") {
    if (!adminMobile || !adminPin) throw new Error("Admin login is not configured in Script Properties.");
    if (mobileNumber !== adminMobile || pin !== adminPin) {
      cache.put(attemptsKey, String(attempts + 1), LOGIN_ATTEMPT_TTL_SECONDS);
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
      throw new Error("Staff ID, mobile number or selected role is incorrect, or the account is inactive.");
    }
    user = { id: staff.id, mobileNumber: mobileNumber, name: staff.name, role: storedRole, status: staff.status };
  }

  cache.remove(attemptsKey);
  const sessionToken = Utilities.getUuid() + Utilities.getUuid();
  cache.put("desk_session_" + sessionToken, JSON.stringify({ mobileNumber: user.mobileNumber, role: user.role }), SESSION_TTL_SECONDS);
  const latestData = loadData_();
  return { success: true, sessionToken: sessionToken, role: user.role, profile: { id: user.id, name: user.name, mobileNumber: user.mobileNumber, role: user.role }, data: dataForRole_(latestData, user) };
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
  return { id: staff.id, mobileNumber: mobileNumber, name: staff.name, role: storedRole, status: staff.status };
}

function requireRole_(user, requiredRole) {
  if (!user || user.role !== requiredRole) throw new Error("Access denied. This action is available to Admin only.");
}

function dataForRole_(data, user) {
  const safe = publicData_(data);
  if (user.role === "ADMIN") return safe;
  if (user.role === "STAFF" || user.role === "SUPERVISOR" || user.role === "OPERATOR") {
    // Staff may see the shared staff directory, but never receive PINs.
    // Their own private financial/attendance datasets remain restricted.
    safe.payments = [];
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

function recordBelongsTo_(record, user) {
  const staffId = String(record && record.staffId || "");
  const staffMobile = normalizeMobile_(record && record.staffMobileNumber);
  return staffId === String(user.id || "") || staffId === user.mobileNumber || staffMobile === user.mobileNumber;
}

function syncForRole_(payload, existing, user) {
  const incoming = normalizeData_(payload);
  if (user.role === "ADMIN") {
    incoming.staff = preserveStoredPins_(incoming.staff, existing.staff);
    saveData_(incoming);
    return { success: true, role: user.role, syncedAt: new Date().toISOString() };
  }

  const merged = normalizeData_(existing);
  if (user.role === "STAFF" || user.role === "SUPERVISOR" || user.role === "OPERATOR") {
    // Staff must be able to create new entries in the shared cloud dataset.
    // Accept only records belonging to the authenticated staff member, and
    // preserve the original staff ownership when updating an existing entry.
    const ownIncoming = incoming.entries.filter(function (item) {
      return recordBelongsTo_(item, user);
    });
    merged.entries = upsertOwnRecords_(merged.entries, ownIncoming, user);
  } else {
    const ownIncoming = incoming.entries.filter(function (item) { return recordBelongsTo_(item, user); });
    merged.entries = upsertOwnRecords_(merged.entries, ownIncoming, user);
    const ownPayments = incoming.payments.filter(function (item) { return recordBelongsTo_(item, user); });
    merged.payments = upsertOwnRecords_(merged.payments, ownPayments, user);
  }
  saveData_(merged);
  return { success: true, role: user.role, syncedAt: new Date().toISOString() };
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
