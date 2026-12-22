const DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink&supportsAllDrives=true';
const DRIVE_LIST_URL = 'https://www.googleapis.com/drive/v3/files';
const FOLDER_ID = /^[A-Za-z0-9_-]{10,200}$/;
const SLIP_TYPE = /^(image\/(jpeg|png|webp|gif)|application\/pdf)$/;
const MAX_BYTES = 5 * 1024 * 1024;

async function findExisting({ accessToken, folderId, entryId, checksum, fetchImpl }) {
  const escapeQuery = value => String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const q = "'" + escapeQuery(folderId) + "' in parents and trashed=false and appProperties has { key='asEntryId' and value='" + escapeQuery(entryId) + "' } and appProperties has { key='asSha256' and value='" + escapeQuery(checksum) + "' }";
  const url = DRIVE_LIST_URL + "?q=" + encodeURIComponent(q) + "&pageSize=10&fields=files(id,name,mimeType,webViewLink)&supportsAllDrives=true&includeItemsFromAllDrives=true";
  const response = await fetchImpl(url, { headers: { Authorization: "Bearer " + accessToken }, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error("Could not check existing Drive upload.");
  const result = await response.json();
  return (result.files || []).find(file => file.id) || null;
}

export async function uploadBglSlip({ accessToken, folderId, entryId, checksum, name, mimeType, bytes, fetchImpl = fetch }) {
  if (typeof accessToken !== "string" || !accessToken.trim()) throw new Error("Drive authorization required");
  if (!FOLDER_ID.test(String(folderId || ""))) throw new Error("Drive folder is not configured");
  if (!/^[A-Za-z0-9_-]{8,200}$/.test(String(entryId || ""))) throw new Error("Invalid BGL entry ID");
  if (!/^[a-f0-9]{64}$/.test(String(checksum || ""))) throw new Error("Invalid BGL checksum");
  if (!SLIP_TYPE.test(String(mimeType || ""))) throw new Error("Unsupported BGL slip format");
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > MAX_BYTES) throw new Error("BGL slip must be between 1 byte and 5 MB");
  const safeName = String(name || "BGL-slip").replace(/[\u0000-\u001f/\\]/g, "_").slice(0, 160);
  const existing = await findExisting({ accessToken, folderId, entryId, checksum, fetchImpl });
  if (existing) return { fileId: existing.id, name: existing.name || safeName, mimeType: existing.mimeType || mimeType, url: "https://drive.google.com/file/d/" + encodeURIComponent(existing.id) + "/view" };
  const metadata = { name: safeName, mimeType, parents: [folderId], appProperties: { asEntryId: String(entryId), asSha256: String(checksum) } };
  const boundary = "as-desk-" + crypto.randomUUID();
  const body = new Blob([
    "--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n",
    JSON.stringify(metadata),
    "\r\n--" + boundary + "\r\nContent-Type: " + mimeType + "\r\n\r\n",
    bytes,
    "\r\n--" + boundary + "--\r\n"
  ], { type: "multipart/related; boundary=" + boundary });
  let response;
  try {
    response = await fetchImpl(DRIVE_UPLOAD_URL, { method: "POST", headers: { Authorization: "Bearer " + accessToken, "Content-Type": body.type }, body, signal: AbortSignal.timeout(30000) });
  } catch (_) { throw new Error("Drive upload failed; retry when online"); }
  if (!response.ok) throw new Error("Drive upload failed (HTTP " + response.status + ")");
  const data = await response.json();
  if (!data?.id || !/^[A-Za-z0-9_-]+$/.test(data.id)) throw new Error("Drive upload returned no file ID");
  return { fileId: data.id, name: data.name || safeName, mimeType: data.mimeType || mimeType, url: "https://drive.google.com/file/d/" + encodeURIComponent(data.id) + "/view" };
}
