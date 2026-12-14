const DATA_PROPERTY = "AS_AADHAAR_DESK_DATA";
const SPREADSHEET_PROPERTY = "AS_AADHAAR_DESK_SPREADSHEET_ID";
const CLIENT_ID_PROPERTY = "AS_AADHAAR_DESK_GOOGLE_CLIENT_ID";
const ALLOWED_EMAILS_PROPERTY = "AS_AADHAAR_DESK_ALLOWED_EMAILS";
const DATA_SHEET_NAME = "AppData";
const DATA_CHUNK_SIZE = 40000;

function doGet() {
  return jsonOutput_({
    success: false,
    message: "Use the authenticated app to access shared data."
  });
}

function doPost(event) {
  try {
    const request = JSON.parse(event.postData.contents || "{}");
    const email = verifyGoogleIdToken_(request.idToken);
    const action = String(request.action || "");
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      if (action === "load") {
        return jsonOutput_({ success: true, email: email, data: loadData_() });
      }
      if (action === "sync") {
        const data = normalizeData_(request.data);
        saveData_(data);
        return jsonOutput_({ success: true, email: email, syncedAt: new Date().toISOString() });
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

function verifyGoogleIdToken_(idToken) {
  if (!idToken) throw new Error("Sign in with an authorized Google account.");

  const properties = PropertiesService.getScriptProperties();
  const clientId = properties.getProperty(CLIENT_ID_PROPERTY);
  const allowedEmails = String(properties.getProperty(ALLOWED_EMAILS_PROPERTY) || "")
    .split(",")
    .map(function (email) { return email.trim().toLowerCase(); })
    .filter(Boolean);

  if (!clientId || !allowedEmails.length) {
    throw new Error("The Apps Script OAuth client ID or allowed account list is not configured.");
  }

  const response = UrlFetchApp.fetch(
    "https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(idToken),
    { muteHttpExceptions: true }
  );
  if (response.getResponseCode() !== 200) throw new Error("Google account verification failed.");

  const claims = JSON.parse(response.getContentText());
  const email = String(claims.email || "").trim().toLowerCase();
  if (
    claims.aud !== clientId ||
    !["accounts.google.com", "https://accounts.google.com"].includes(claims.iss) ||
    String(claims.email_verified).toLowerCase() !== "true" ||
    Number(claims.exp) <= Math.floor(Date.now() / 1000) ||
    !allowedEmails.includes(email)
  ) {
    throw new Error("This Google account is not authorized to access the shared data.");
  }
  return email;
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
