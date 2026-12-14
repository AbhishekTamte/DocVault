import { CONFIG } from "./config.js";
import { ApiError } from "./utils.js";


// Demo code is loaded only in demo mode, so live mode can never fall back to it.
const demo = CONFIG.DEMO_MODE ? await import("./demo.js") : null;

async function request(method, path, body, query) {
  if (demo) return demo.request(method, path, body, query);
  if (!CONFIG.API_BASE_URL) throw new ApiError("API_BASE_URL is empty. Set it in js/config.js.");
  const search = query ? `?${new URLSearchParams(query)}` : "";
  let response;
  try {
    response = await fetch(`${CONFIG.API_BASE_URL.replace(/\/+$/, "")}${path}${search}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError("Cannot reach the API. Check your connection, API_BASE_URL and CORS settings.");
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.success) {
    throw new ApiError(payload?.message || `Request failed (HTTP ${response.status})`, response.status);
  }
  return payload;
}

const data = async (...args) => (await request(...args)).data;

export const api = {
  get: (path, query) => data("GET", path, undefined, query),
  post: (path, body = {}) => request("POST", path, body),
  patch: (path, body) => request("PATCH", path, body),
  delete: (path) => request("DELETE", path),

  /** PUT a file straight to S3. XHR is used because fetch() cannot report upload progress. */
  putFile(url, file, headers, onProgress) {
    if (demo) return demo.putFile(url, file, onProgress);
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", url);
      for (const [key, value] of Object.entries(headers)) xhr.setRequestHeader(key, value);
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
      xhr.onload = () => (xhr.status < 300
        ? resolve(xhr.getResponseHeader("x-amz-version-id"))
        : reject(new ApiError(`Storage rejected the upload (HTTP ${xhr.status}).`, xhr.status)));
      xhr.onerror = () => reject(new ApiError("Upload failed. Check your connection and the bucket CORS rules."));
      xhr.send(file);
    });
  },

  /** Full upload flow: presigned URL → direct PUT → backend confirmation. */
  async upload(file, { documentId, metadata = {}, onProgress = () => {} }) {
    const base = documentId ? `/documents/${documentId}/versions` : "/documents";
    const info = { fileName: file.name, fileSize: file.size };
    const ticket = (await request("POST", `${base}/upload-url`, info)).data;
    const versionId = await this.putFile(ticket.uploadUrl, file, ticket.headers, onProgress);
    const body = { ...metadata, ...info, ...(versionId ? { versionId } : {}) };
    if (!documentId) Object.assign(body, { documentId: ticket.documentId, objectKey: ticket.objectKey });
    return request("POST", documentId ? `${base}/confirm` : `${base}/confirm-upload`, body);
  },

  resetDemo: () => demo?.reset(),
};
