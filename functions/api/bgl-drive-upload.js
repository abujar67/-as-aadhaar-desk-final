import { sessionFor, decryptPayload } from "./auth.js";
import { driveAccessToken } from "../../lib/google-drive-auth.js";
import { uploadBglSlip } from "../../lib/google-drive-upload.js";
import { deliverEntries } from "./sheets-delivery.js";
import { notifyPersonalTelegram } from "./telegram-notify.js";

const json = (data, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" } });
const norm = value => String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
const branchNorm = value => norm(value).replace(/[._-]+/g, " ").replace(/\s+branch$/i, "").replace(/\s+/g, " ").trim();
const mobile = value => String(value || "").replace(/\D/g, "").slice(-10);
async function init(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS app_bgl_drive_uploads (
    entry_id TEXT PRIMARY KEY, checksum TEXT NOT NULL, status TEXT NOT NULL,
    file_id TEXT, file_url TEXT, file_name TEXT, mime_type TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`).run();
}
function b64(bytes) { let s = ""; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); }
async function encrypt(env, object) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(env.DATA_ENCRYPTION_KEY)));
  const key = await crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(object)));
  return JSON.stringify({ _encryption: "A256GCM", iv: b64(iv), ciphertext: b64(new Uint8Array(cipher)) });
}
export async function onRequestPost({ request, env }) {
  const session = await sessionFor(request, env);
  if (!session) return json({ success: false, message: "Login required. Staff account must be active." }, 401);
  if (!env.DB || !env.DATA_ENCRYPTION_KEY || !env.GOOGLE_DRIVE_FOLDER_ID || !env.GOOGLE_DRIVE_ACCOUNT_EMAIL) return json({ success: false, message: "Google Drive upload is not configured." }, 503);
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > 5 * 1024 * 1024 + 100000) return json({ success: false, message: "BGL slip exceeds 5 MB." }, 413);
  let form;
  try { form = await request.formData(); } catch (_) { return json({ success: false, message: "Invalid multipart upload." }, 400); }
  const entryId = String(form.get("entryId") || "");
  const file = form.get("file");
  if (!/^[A-Za-z0-9_-]{8,200}$/.test(entryId) || !(file instanceof File)) return json({ success: false, message: "BGL entry ID and slip file are required." }, 400);
  if (file.size < 1 || file.size > 5 * 1024 * 1024) return json({ success: false, message: "BGL slip must be between 1 byte and 5 MB." }, 413);
  const mime = String(file.type || "");
  if (!/^(image\/(jpeg|png|webp|gif)|application\/pdf)$/.test(mime)) return json({ success: false, message: "Unsupported BGL slip format." }, 415);
  try {
    await init(env.DB);
    const row = await env.DB.prepare("SELECT payload_json FROM app_records WHERE collection='entries' AND record_id=?").bind(entryId).first();
    if (!row) return json({ success: false, message: "Entry is not yet synced to D1. Keep the offline slip queued and retry after Sync." }, 409);
    const entry = await decryptPayload(env, row.payload_json);
    if (String(entry.type || "").toLowerCase() !== "bgl") return json({ success: false, message: "The selected entry is not a BGL entry." }, 400);
    if (session.profile.role !== "ADMIN") {
      const sameStaff = String(entry.staffId || "") === String(session.profile.id || "") ||
        mobile(entry.staffMobileNumber || entry.staffId) === mobile(session.profile.mobileNumber);
      const sameBank = norm(entry.bankName || entry.bank) === norm(session.profile.bankName);
      const sameBranch = branchNorm(entry.branchName || entry.branch) === branchNorm(session.profile.branchName);
      if (!sameStaff || !sameBank || !sameBranch || !session.profile.bankName || !session.profile.branchName) return json({ success: false, message: "You are not authorized to upload a slip for this Bank and Branch entry." }, 403);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const validSignature = mime === "application/pdf" ? String.fromCharCode(...bytes.slice(0, 4)) === "%PDF" : mime === "image/jpeg" ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 : mime === "image/png" ? bytes.slice(0, 8).join(",") === "137,80,78,71,13,10,26,10" : mime === "image/gif" ? String.fromCharCode(...bytes.slice(0, 3)) === "GIF" : mime === "image/webp" ? String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP" : false;
    if (!validSignature) return json({ success: false, message: "The uploaded file content does not match its declared type." }, 415);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const checksum = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    const old = await env.DB.prepare("SELECT * FROM app_bgl_drive_uploads WHERE entry_id=?").bind(entryId).first();
    if (old && old.checksum !== checksum) return json({ success: false, message: "A different slip is already registered for this BGL entry. Contact Admin before replacing it." }, 409);
    if (old?.status === "DONE" && old.file_id) return json({ success: true, fileId: old.file_id, url: old.file_url, name: old.file_name, duplicate: true });
    if (old?.status === "UPLOADING") return json({ success: false, message: "This slip is already being uploaded. It will be checked again shortly." }, 409);
    const claim = await env.DB.prepare(`INSERT INTO app_bgl_drive_uploads(entry_id,checksum,status) VALUES(?,?,'UPLOADING')
      ON CONFLICT(entry_id) DO UPDATE SET status='UPLOADING',updated_at=datetime('now')
      WHERE app_bgl_drive_uploads.checksum=excluded.checksum AND (app_bgl_drive_uploads.status='FAILED' OR (app_bgl_drive_uploads.status='UPLOADING' AND app_bgl_drive_uploads.updated_at < datetime('now','-5 minutes')))
      RETURNING entry_id`).bind(entryId, checksum).first();
    if (!claim) return json({ success: false, message: "Upload is already in progress. Retry shortly." }, 409);
    try {
      const accessToken = await driveAccessToken(env);
      const uploaded = await uploadBglSlip({ accessToken, folderId: env.GOOGLE_DRIVE_FOLDER_ID, entryId, checksum, name: file.name, mimeType: mime, bytes });
      const updatedEntry = { ...entry, bglPhotoFileId: uploaded.fileId, bglPhotoLink: uploaded.url, bglSlipUrl: uploaded.url, slipName: uploaded.name };
      delete updatedEntry.slipData;
      const envelope = await encrypt(env, updatedEntry);
      await env.DB.batch([
        env.DB.prepare(`UPDATE app_records SET payload_json=?,updated_at=datetime('now') WHERE collection='entries' AND record_id=?`).bind(envelope, entryId),
        env.DB.prepare(`INSERT INTO app_sheet_sync_outbox(outbox_id,collection,record_id,payload_json,status)
          VALUES(?,?,?,?,'PENDING')
          ON CONFLICT(collection,record_id) DO UPDATE SET payload_json=excluded.payload_json,status='PENDING',attempts=0,next_attempt_at=datetime('now'),last_error=NULL,updated_at=datetime('now'),sent_at=NULL`).bind(crypto.randomUUID(), "entries", entryId, envelope),
        env.DB.prepare(`UPDATE app_bgl_drive_uploads SET status='DONE',file_id=?,file_url=?,file_name=?,mime_type=?,updated_at=datetime('now') WHERE entry_id=? AND checksum=?`).bind(uploaded.fileId, uploaded.url, uploaded.name, uploaded.mimeType, entryId, checksum),
        env.DB.prepare("INSERT INTO app_audit_log(actor_staff_id,actor_role,action,collection,record_id,details_json) VALUES(?,?,?,?,?,?)").bind(session.profile.id, session.profile.role, "BGL_DRIVE_UPLOAD", "entries", entryId, JSON.stringify({ checksum, fileId: uploaded.fileId }))
      ]);
      let sheetSync;
      try { sheetSync = await deliverEntries(env); } catch (_) { sheetSync = { pending: true }; }
      // Personal alert only; group receives the slip with the scheduled daily report.
      try {
        await notifyPersonalTelegram(env, "BGL SLIP UPLOADED", [
          "Staff: " + String(session.profile.name || session.profile.id || ""),
          "Bank: " + String(entry.bankName || entry.bank || ""),
          "Branch: " + String(entry.branchName || entry.branch || ""),
          "BGL Amount: ₹" + Number(entry.bglAmount || 0),
          "Deposit: ₹" + Number(entry.bglDeposit || 0),
          "Slip: " + String(uploaded.name || "")
        ]);
      } catch (_) { /* Upload success must not depend on Telegram. */ }
      return json({ success: true, fileId: uploaded.fileId, url: uploaded.url, name: uploaded.name, sheetSync });
    } catch (error) {
      await env.DB.prepare("UPDATE app_bgl_drive_uploads SET status='FAILED',updated_at=datetime('now') WHERE entry_id=? AND checksum=?").bind(entryId, checksum).run();
      throw error;
    }
  } catch (error) {
    return json({ success: false, message: String(error?.message || "BGL Drive upload failed").slice(0, 240) }, 502);
  }
}
