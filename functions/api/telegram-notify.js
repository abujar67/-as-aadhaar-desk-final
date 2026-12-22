/**
 * Separate Telegram destinations for A.S. Aadhaar Desk.
 * Secrets are configured only in Cloudflare: TELEGRAM_BOT_TOKEN,
 * TELEGRAM_PERSONAL_CHAT_ID and TELEGRAM_GROUP_CHAT_ID.
 */
function clean(value) {
  return String(value == null ? "" : value).replace(/[<>]/g, "").slice(0, 250);
}
function messageText(event, lines = []) {
  return ["AS AADHAAR DESK", clean(event), ...lines.map(clean)]
    .filter(Boolean).join("\n").slice(0, 3500);
}
async function sendMessage(env, chatVariable, event, lines = []) {
  const token = String(env?.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = String(env?.[chatVariable] || "").trim();
  if (!token || !chatId) return { configured: false, sent: false };
  const text = messageText(event, lines);
  if (!text.trim()) return { configured: true, sent: false };
  try {
    const response = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(8000)
    });
    let data = {};
    try { data = await response.json(); } catch (_) {}
    return { configured: true, sent: response.ok && data.ok === true, error: data.ok === true ? "" : String(data.description || ("HTTP " + response.status)).slice(0, 220), errorCode: data.error_code || response.status || 0 };
  } catch (error) {
    return { configured: true, sent: false, error: String(error?.message || "Network error").slice(0, 220), errorCode: 0 };
  }
}
export async function notifyPersonalTelegram(env, event, lines = []) {
  return sendMessage(env, "TELEGRAM_PERSONAL_CHAT_ID", event, lines);
}
export async function notifyGroupTelegram(env, event, lines = []) {
  return sendMessage(env, "TELEGRAM_GROUP_CHAT_ID", event, lines);
}
// Legacy import compatibility: app activity must always route to Personal.
export async function notifyTelegram(env, event, lines = []) {
  return notifyPersonalTelegram(env, event, lines);
}
export async function sendTelegramFile(env, chatVariable, file, caption = "", fileName = "bgl-slip") {
  const token = String(env?.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = String(env?.[chatVariable] || "").trim();
  if (!token || !chatId) return { configured: false, sent: false };
  try {
    const form = new FormData();
    form.append("chat_id", chatId);
    if (caption) form.append("caption", String(caption).slice(0, 900));
    const mime = String(file?.mimeType || "application/octet-stream");
    const isPhoto = mime.startsWith("image/");
    form.append(isPhoto ? "photo" : "document", new Blob([file.bytes], { type: mime }), String(fileName || "bgl-slip").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100));
    const response = await fetch("https://api.telegram.org/bot" + token + "/" + (isPhoto ? "sendPhoto" : "sendDocument"), {
      method: "POST", body: form, signal: AbortSignal.timeout(20000)
    });
    let data = {};
    try { data = await response.json(); } catch (_) {}
    return { configured: true, sent: response.ok && data.ok === true };
  } catch (_) {
    return { configured: true, sent: false };
  }
}
