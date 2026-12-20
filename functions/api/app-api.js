/**
 * A.S Aadhaar Desk — same-origin application API gateway.
 *
 * Keeps browser requests on Cloudflare Pages while delegating authentication,
 * role checks, legacy business rules and Sheet-backed BGL slip handling to the
 * existing Apps Script service. D1 is NOT made primary by this gateway alone.
 * The D1 write-through is enabled separately after record-level validation.
 */
const APPS_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbyAALgizHeo1flWqw0JkfDE2XU_bYkz_mMAQI1ixj_rutOO7dK5lTqb5enG83cf70G4oQ/exec";
const MAX_REQUEST_BYTES = 8 * 1024 * 1024;

const ALLOWED_ACTIONS = new Set([
  "login", "load", "adminLoad", "sync", "adminSync", "syncError",
  "adminMigrationCheck", "adminD1StaffReadTest", "adminD1PrimaryReadiness", "adminBackupStatus",
  "adminBackupNow", "adminImportSuriDataset", "weeklyFundAddEvent", "undoWeeklyClosing", "resetWeeklyClosing",
  "adminReportsLoad", "saveDailyClosing", "saveWeeklyClosing"
]);

function apiJson(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "Pragma": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer"
    }
  });
}

export async function onRequestPost({ request }) {
  if (request.method !== "POST") {
    return apiJson({ success: false, message: "Method not allowed." }, 405);
  }

  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (contentLength > MAX_REQUEST_BYTES) {
    return apiJson({ success: false, message: "Request is too large." }, 413);
  }

  let rawBody = "";
  try {
    rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).length > MAX_REQUEST_BYTES) {
      return apiJson({ success: false, message: "Request is too large." }, 413);
    }
  } catch (_) {
    return apiJson({ success: false, message: "Could not read request." }, 400);
  }

  let body;
  try {
    body = JSON.parse(rawBody || "{}");
  } catch (_) {
    return apiJson({ success: false, message: "Invalid JSON request." }, 400);
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return apiJson({ success: false, message: "Invalid request body." }, 400);
  }

  const action = String(body.action || "");
  if (!ALLOWED_ACTIONS.has(action)) {
    return apiJson({ success: false, message: "Unsupported application action." }, 400);
  }

  // Never log credentials, session tokens, customer records or slip images.
  try {
    const upstream = await fetch(APPS_SCRIPT_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: rawBody,
      redirect: "follow"
    });

    const responseText = await upstream.text();
    let result;
    try {
      result = JSON.parse(responseText || "{}");
    } catch (_) {
      return apiJson({
        success: false,
        message: "Application service returned an unreadable response. Please retry."
      }, 502);
    }

    if (!upstream.ok && result && result.success === true) {
      return apiJson({ success: false, message: "Application service request failed." }, 502);
    }
    return apiJson(result, upstream.ok ? 200 : 502);
  } catch (_) {
    return apiJson({
      success: false,
      message: "Could not reach the application service. Your data has not been confirmed as saved."
    }, 502);
  }
}

export async function onRequestGet() {
  return apiJson({ success: true, service: "AS Aadhaar Desk App API", method: "POST only" });
}
