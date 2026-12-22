const DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink&supportsAllDrives=true';
const FOLDER_ID = /^[A-Za-z0-9_-]{10,200}$/;
const SLIP_TYPE = /^(image\/(jpeg|png|webp|gif)|application\/pdf)$/;
const MAX_BYTES = 5 * 1024 * 1024;

// The caller must authenticate the staff session, authorize the entry and
// retain the local original until both the upload and its entry link are saved.
export async function uploadBglSlip({ accessToken, folderId, name, mimeType, bytes, fetchImpl = fetch }) {
  if (typeof accessToken !== 'string' || !accessToken.trim()) throw new Error('Drive authorization required');
  if (!FOLDER_ID.test(String(folderId || ''))) throw new Error('Drive folder is not configured');
  if (!SLIP_TYPE.test(String(mimeType || ''))) throw new Error('Unsupported BGL slip format');
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > MAX_BYTES) throw new Error('BGL slip must be between 1 byte and 5 MB');
  const safeName = String(name || 'BGL-slip').replace(/[\u0000-\u001f/\\]/g, '_').slice(0, 160);
  const metadata = { name: safeName, mimeType, parents: [folderId] };
  const boundary = 'as-desk-' + crypto.randomUUID();
  const body = new Blob([
    '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
    JSON.stringify(metadata),
    '\r\n--' + boundary + '\r\nContent-Type: ' + mimeType + '\r\n\r\n',
    bytes,
    '\r\n--' + boundary + '--\r\n'
  ], { type: 'multipart/related; boundary=' + boundary });
  let response;
  try {
    response = await fetchImpl(DRIVE_UPLOAD_URL, {
      method: 'POST', headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': body.type }, body,
      signal: AbortSignal.timeout(30000)
    });
  } catch (_) { throw new Error('Drive upload failed; retry when online'); }
  if (!response.ok) throw new Error('Drive upload failed (HTTP ' + response.status + ')');
  const data = await response.json();
  if (!data?.id || !/^[A-Za-z0-9_-]+$/.test(data.id)) throw new Error('Drive upload returned no file ID');
  return { fileId: data.id, name: data.name || safeName, mimeType: data.mimeType || mimeType,
    url: 'https://drive.google.com/file/d/' + encodeURIComponent(data.id) + '/view' };
}
