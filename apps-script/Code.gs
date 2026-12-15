const DATA_PROPERTY = "AS_AADHAAR_DESK_DATA";
const SPREADSHEET_PROPERTY = "AS_AADHAAR_DESK_SPREADSHEET_ID";
const ADMIN_PIN_PROPERTY = "AS_AADHAAR_DESK_ADMIN_PIN";
const DATA_SHEET_NAME = "AppData";
const DATA_CHUNK_SIZE = 40000;
const SESSION_TTL_SECONDS = 21600;
const LOGIN_ATTEMPT_TTL_SECONDS = 900;
const MAX_LOGIN_ATTEMPTS = 5;

function doGet() {
  return jsonOutput_({
    success: false,
    message: "Use the staff login in the app to access shared data."
  });
}

function doPost(event) {
  try {
    const request = JSON.parse(event.postData.contents || "{}");
    const action = String(request.action || "");
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);

    try {
      if (action === "login") return jsonOutput_(login_(request));
      if (action === "adminSync") return jsonOutput_(adminSync_(request));
      if (action === "adminLoad") return jsonOutput_(adminLoad_(request));

      const data = loadData_();
      const staff = getSessionStaff_(request.sessionToken, data);
      if (action === "load") {
        return jsonOutput_({ success: true, data: publicData_(data) });
      }
      if (action === "sync") {
        const incoming = normalizeData_(request.data);
        incoming.staff = preserveStoredPins_(incoming.staff, data.staff);
        saveData_(incoming);
        return jsonOutput_({ success: true, staffId: staff.id, syncedAt: new Date().toISOString() });
      }
      return jsonOutput_({ success: false, message: "Unsupported action." });
    } finally {
      lock.releaseLock();
    }
  } catch (error) {
    return jsonOutput_({
      success: false,
      message: error && error.message ? error.message : "Request failed."
    });
  }
}

function adminLoad_(request) {
  const configuredPin = PropertiesService.getScriptProperties().getProperty(ADMIN_PIN_PROPERTY);
  if (!configuredPin) throw new Error("Admin cloud access is not configured. Set AS_AADHAAR_DESK_ADMIN_PIN in Script properties.");
  if (String(request.adminPin || "") !== configuredPin) throw new Error("Admin PIN does not match the server configuration.");
  return { success: true, data: publicData_(loadData_()) };
}

function adminSync_(request) {
  const properties = PropertiesService.getScriptProperties();
  const configuredPin = properties.getProperty(ADMIN_PIN_PROPERTY);
  if (!configuredPin) {
    throw new Error("Admin sync is not configured. Set AS_AADHAAR_DESK_ADMIN_PIN in Script properties.");
  }

  const cache = CacheService.getScriptCache();
  const attempts = Number(cache.get("admin_sync_attempts") || 0);
  if (attempts >= MAX_LOGIN_ATTEMPTS) {
    throw new Error("Too many admin sync attempts. Try again in 15 minutes.");
  }
  if (String(request.adminPin || "") !== configuredPin) {
    cache.put("admin_sync_attempts", String(attempts + 1), LOGIN_ATTEMPT_TTL_SECONDS);
    throw new Error("Admin PIN does not match the server configuration.");
  }
  cache.remove("admin_sync_attempts");

  const existing = loadData_();
  const incoming = normalizeData_(request.data);
  incoming.staff = preserveStoredPins_(incoming.staff, existing.staff);
  saveData_(incoming);
  return { success: true, syncedAt: new Date().toISOString() };
}

function login_(request) {
  const mobileNumber = normalizeMobile_(request.mobileNumber);
  const pin = String(request.pin || "").trim();
  if (!mobileNumber || !pin) throw new Error("Enter your staff mobile number and PIN.");

  const cache = CacheService.getScriptCache();
  const attemptsKey = loginAttemptsKey_(mobileNumber);
  const attempts = Number(cache.get(attemptsKey) || 0);
  if (attempts >= MAX_LOGIN_ATTEMPTS) {
    throw new Error("Too many login attempts. Try again in 15 minutes.");
  }

  const staffList = loadData_().staff;
  const staff = staffList.find(function (member) {
    return normalizeMobile_(member.mobileNumber || member.id) === mobileNumber;
  });
  if (!staff || staff.status !== "Active" || String(staff.pin || "") !== pin) {
    cache.put(attemptsKey, String(attempts + 1), LOGIN_ATTEMPT_TTL_SECONDS);
    throw new Error("Mobile number or PIN is incorrect, or the account is inactive.");
  }

  cache.remove(attemptsKey);
  const sessionToken = Utilities.getUuid() + Utilities.getUuid();
  cache.put("staff_session_" + sessionToken, mobileNumber, SESSION_TTL_SECONDS);
  return {
    success: true,
    sessionToken: sessionToken,
    data: publicData_(loadData_())
  };
}

function getSessionStaff_(sessionToken, data) {
  if (!sessionToken) throw new Error("Your session has expired. Log in again.");
  const mobileNumber = CacheService.getScriptCache().get("staff_session_" + sessionToken);
  if (!mobileNumber) throw new Error("Your session has expired. Log in again.");
  const staff = data.staff.find(function (member) {
    return normalizeMobile_(member.mobileNumber || member.id) === mobileNumber;
  });
  if (!staff || staff.status !== "Active") {
    CacheService.getScriptCache().remove("staff_session_" + sessionToken);
    throw new Error("This staff account is inactive. Contact Admin.");
  }
  return staff;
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
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Invalid data payload.");
  }
  return {
    version: Number(data.version) || 3,
    syncedAt: String(data.syncedAt || new Date().toISOString()),
    staff: Array.isArray(data.staff) ? data.staff : [],
    entries: Array.isArray(data.entries) ? data.entries : [],
    agents: data.agents && typeof data.agents === "object" && !Array.isArray(data.agents)
      ? data.agents : {},
    payments: Array.isArray(data.payments) ? data.payments : [],
    salaryPayments: Array.isArray(data.salaryPayments) ? data.salaryPayments : [],
    attendance: Array.isArray(data.attendance) ? data.attendance : []
  };
}

function loadData_() {
  const sheet = getDataSheet_();
  const rowCount = sheet.getLastRow();
  if (rowCount > 0) {
    const serialized = sheet.getRange(1, 1, rowCount, 1).getValues()
      .map(function (row) {
        const chunk = String(row[0] || "");
        return chunk.indexOf("json:") === 0 ? chunk.slice(5) : chunk;
      })
      .join("");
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
  sheet.getRange(1, 1, chunks.length, 1)
    .setValues(chunks.map(function (chunk) { return ["json:" + chunk]; }));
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
  if (spreadsheetId) {
    spreadsheet = SpreadsheetApp.openById(spreadsheetId);
  } else {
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
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}
