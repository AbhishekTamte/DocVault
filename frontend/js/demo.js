// Demo mode only: an in-browser imitation of the API, stored in localStorage.
import { CATEGORIES, FOLDER_COLORS, FILE_TYPES, extensionOf, todayUTC, daysBetween, isSafeUrl,
  ApiError } from "./utils.js";

const KEY = "docvault-demo-v1";
const uploads = new Map();
let memory = null; // used when localStorage is full or blocked

const uuid = () => "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
  (+c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (+c / 4)))).toString(16));
const now = () => new Date().toISOString();
const offset = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const fail = (message, status = 400) => { throw new ApiError(message, status); };

function load() {
  if (memory) return memory;
  try {
    memory = JSON.parse(localStorage.getItem(KEY));
  } catch { /* storage unavailable */ }
  memory ||= seed();
  return memory;
}

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(memory));
  } catch { /* quota exceeded: keep working in memory until reload */ }
}

export function reset() {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
  memory = null;
}

function samplePdf(title) {
  const stream = `BT /F1 20 Tf 60 760 Td (${title}) Tj 0 -30 Td /F1 12 Tf (DocVault demo file - not a real document) Tj ET`;
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  return `${pdf}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
}

function seed() {
  const db = { folders: [], documents: [], links: [], "credential-references": [], activity: [] };
  const stamp = (daysAgo) => new Date(Date.now() - daysAgo * 86400000).toISOString();
  CATEGORIES.forEach((name, i) => db.folders.push({
    id: uuid(), name, parentId: null, color: FOLDER_COLORS[i], isDefault: true,
    createdAt: stamp(60), updatedAt: stamp(60),
  }));
  const folder = (name) => db.folders.find((f) => f.name === name).id;
  const add = (name, category, age, extra) => {
    const content = samplePdf(name);
    const versionId = uuid();
    db.documents.push({
      id: uuid(), name: `${name}.pdf`, fileName: `${name}.pdf`, extension: "pdf", mimeType: FILE_TYPES.pdf,
      size: content.length, category, folderId: folder(category), description: "", documentNumber: "",
      issuer: "", validFrom: "", expiryDate: "", noExpiry: false, websiteUrl: "", tags: [], notes: "",
      reminderDays: null, starred: false, createdAt: stamp(age), updatedAt: stamp(age),
      currentVersionId: versionId,
      versions: [{ versionId, size: content.length, fileName: `${name}.pdf`, note: "Original upload",
        createdAt: stamp(age), url: `data:application/pdf;base64,${btoa(content)}` }],
      ...extra,
    });
  };
  add("Sample Passport", "Identity", 20, { documentNumber: "DEMO-P123", issuer: "Sample Authority",
    expiryDate: offset(900), reminderDays: 30, starred: true, tags: ["travel", "id"] });
  add("Laptop Warranty", "Warranty", 9, { issuer: "Sample Electronics", expiryDate: offset(12),
    reminderDays: 15, tags: ["laptop"] });
  add("Vehicle Insurance", "Insurance", 4, { issuer: "Demo Insurance Co", expiryDate: offset(-5),
    reminderDays: 7 });
  add("Degree Certificate", "Education", 2, { issuer: "Sample University", noExpiry: true, starred: true });
  db.links.push({ id: uuid(), name: "AWS Documentation", url: "https://docs.aws.amazon.com/",
    category: "Education", description: "Reference for this project", tags: ["aws"], notes: "",
    relatedDocumentId: null, createdAt: stamp(3), updatedAt: stamp(3) });
  db["credential-references"].push({ id: uuid(), serviceName: "Example Student Portal",
    url: "https://example.com/", username: "student@example.com", category: "Education",
    notes: "Reference only - no password stored", createdAt: stamp(3), updatedAt: stamp(3) });
  db.activity.push({ id: uuid(), action: "uploaded", entityType: "document",
    name: "Degree Certificate.pdf", createdAt: stamp(2) });
  memory = db;
  persist();
  return db;
}

export async function putFile(url, file, onProgress) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new ApiError("Could not read the file."));
    reader.readAsDataURL(file);
  });
  onProgress(100);
  uploads.set(url, { url: dataUrl.replace(/^data:[^;,]*/, `data:${FILE_TYPES[extensionOf(file.name)]}`),
    size: file.size });
  return null;
}

function view(doc) {
  const { versions, ...rest } = doc;
  const days = doc.noExpiry || !doc.expiryDate ? null : daysBetween(todayUTC(), doc.expiryDate);
  const expiryStatus = days === null ? "none" : days < 0 ? "expired" : days <= 30 ? "expiring" : "valid";
  return { ...rest, versionCount: versions.length, expiryStatus, daysToExpiry: days };
}

const newest = (list, key = "updatedAt") => [...list].sort((a, b) => (b[key] || "").localeCompare(a[key] || ""));

export async function request(method, path, body = {}, query = {}) {
  const db = load();
  const input = structuredClone(body || {});
  const result = handle(db, method, path.split("/").filter(Boolean), input, query || {});
  if (method !== "GET") persist();
  return { success: true, message: result.message || "OK", data: structuredClone(result.data) };
}

function log(db, action, entityType, name) {
  db.activity.unshift({ id: uuid(), action, entityType, name, createdAt: now() });
  db.activity.length = Math.min(db.activity.length, 50);
}

function handle(db, method, [root, id, action, sub], body, query) {
  const live = db.documents.filter((d) => !d.deletedAt);
  const folders = db.folders.filter((f) => !f.deletedAt);
  const alerts = () => live.map(view).filter((d) => ["expired", "expiring"].includes(d.expiryStatus))
    .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
  if (root === "health") return { data: { status: "ok", time: now() } };
  if (root === "notifications") return { data: alerts() };
  if (root === "activity") return { data: newest(db.activity, "createdAt") };
  if (root === "dashboard") {
    const due = alerts();
    return { data: {
      totalDocuments: live.length, totalFolders: folders.length,
      expiringSoon: due.filter((d) => d.expiryStatus === "expiring").length,
      expired: due.filter((d) => d.expiryStatus === "expired").length,
      storageUsed: db.documents.flatMap((d) => d.versions).reduce((sum, v) => sum + v.size, 0),
      recentDocuments: newest(live).slice(0, 6).map(view), expiringDocuments: due.slice(0, 6),
      recentActivity: newest(db.activity, "createdAt").slice(0, 8),
    } };
  }
  if (root === "trash") {
    if (method === "GET") {
      return { data: { documents: newest(db.documents.filter((d) => d.deletedAt), "deletedAt").map(view),
        folders: newest(db.folders.filter((f) => f.deletedAt), "deletedAt") } };
    }
    for (const list of [db.documents, db.folders]) {
      const index = list.findIndex((x) => x.id === id && x.deletedAt);
      if (index >= 0) {
        list.splice(index, 1);
        return { data: { id }, message: "Permanently deleted" };
      }
    }
    fail("Item not found in Trash", 404);
  }
  if (root === "folders") return folderRoutes(db, folders, method, id, action, body);
  if (root === "documents") return documentRoutes(db, folders, method, id, action, sub, body, query);
  if (root === "links" || root === "credential-references") return recordRoutes(db, root, method, id, body);
  return fail("Route not found", 404);
}

function folderRoutes(db, folders, method, id, action, body) {
  if (method === "GET") return { data: [...folders].sort((a, b) => a.name.localeCompare(b.name)) };
  const taken = (name, parentId, skip) => folders.some((f) => f.id !== skip && f.parentId === parentId
    && f.name.toLowerCase() === name.toLowerCase());
  const checkName = (name) => {
    const value = (name || "").trim();
    if (!value || value.length > 80 || /[/\\]/.test(value)) fail("Enter a folder name without slashes (max 80).");
    return value;
  };
  if (method === "POST" && !id) {
    const name = checkName(body.name);
    const parentId = body.parentId || null;
    if (taken(name, parentId)) fail("A folder with this name already exists here", 409);
    const folder = { id: uuid(), name, parentId, color: body.color || "blue", isDefault: false,
      createdAt: now(), updatedAt: now() };
    db.folders.push(folder);
    log(db, "created", "folder", name);
    return { data: folder, message: "Folder created" };
  }
  const folder = db.folders.find((f) => f.id === id) || fail("Folder not found", 404);
  if (action === "restore") {
    if (!folders.some((f) => f.id === folder.parentId)) folder.parentId = null;
    const base = folder.name;
    for (let n = 2; taken(folder.name, folder.parentId); n += 1) folder.name = `${base} (${n})`;
    delete folder.deletedAt;
    log(db, "restored", "folder", folder.name);
    return { data: folder, message: "Folder restored" };
  }
  if (method === "DELETE") {
    if (folder.isDefault) fail("Default folders cannot be deleted", 409);
    const subfolders = folders.filter((f) => f.parentId === id).length;
    const documents = db.documents.filter((d) => !d.deletedAt && d.folderId === id).length;
    if (subfolders || documents) {
      fail(`This folder is not empty (${documents} document(s), ${subfolders} subfolder(s)). Move or delete its contents first.`, 409);
    }
    folder.deletedAt = now();
    log(db, "trashed", "folder", folder.name);
    return { data: folder, message: "Folder moved to Trash" };
  }
  const name = "name" in body ? checkName(body.name) : folder.name;
  const parentId = "parentId" in body ? body.parentId || null : folder.parentId;
  for (let cursor = parentId; cursor; cursor = folders.find((f) => f.id === cursor)?.parentId) {
    if (cursor === id) fail("A folder cannot be moved into itself or one of its subfolders", 409);
  }
  if (taken(name, parentId, id)) fail("A folder with this name already exists here", 409);
  Object.assign(folder, { name, parentId, color: body.color || folder.color, updatedAt: now() });
  log(db, "updated", "folder", name);
  return { data: folder, message: "Folder updated" };
}

function checkDocument(doc) {
  doc.name = (doc.name || "").trim();
  if (!doc.name || /[/\\]/.test(doc.name)) fail("Enter a document name without slashes.");
  if (doc.websiteUrl && !isSafeUrl(doc.websiteUrl)) fail("websiteUrl must be an http:// or https:// address");
  if (doc.noExpiry) doc.expiryDate = "";
  if (!doc.expiryDate) doc.reminderDays = null;
  if (doc.validFrom && doc.expiryDate && doc.expiryDate < doc.validFrom) {
    fail("Expiry date cannot be before the valid-from date");
  }
}

function documentRoutes(db, folders, method, id, action, sub, body, query) {
  const addVersion = (doc, version, note) => {
    const entry = { ...version, versionId: uuid(), note, createdAt: now() };
    doc.versions.push(entry);
    Object.assign(doc, { currentVersionId: entry.versionId, size: entry.size, fileName: entry.fileName,
      updatedAt: now() });
  };
  if (method === "GET" && !id) return { data: newest(db.documents.filter((d) => !d.deletedAt)).map(view) };
  if (id === "upload-url" || action === "versions" && sub === "upload-url") {
    const key = `demo://${uuid()}`;
    return { data: { documentId: uuid(), objectKey: key, uploadUrl: key, headers: {} } };
  }
  const pending = () => [...uploads.values()].pop() || fail("Uploaded file was not found. Please upload again.");
  if (id === "confirm-upload") {
    const file = pending();
    uploads.clear();
    const { documentId, objectKey, fileName, fileSize, versionId, ...metadata } = body;
    const extension = extensionOf(fileName);
    const doc = { name: fileName, description: "", category: "Other", folderId: null, documentNumber: "",
      issuer: "", validFrom: "", expiryDate: "", noExpiry: false, websiteUrl: "", tags: [], notes: "",
      reminderDays: null, starred: false, ...metadata, id: documentId, fileName, extension,
      mimeType: FILE_TYPES[extension], versions: [], createdAt: now() };
    checkDocument(doc);
    addVersion(doc, { ...file, fileName }, "Original upload");
    db.documents.push(doc);
    log(db, "uploaded", "document", doc.name);
    return { data: view(doc), message: "Document uploaded" };
  }
  const doc = db.documents.find((d) => d.id === id) || fail("Document not found", 404);
  if (action === "download") {
    const version = doc.versions.find((v) => v.versionId === (query.versionId || doc.currentVersionId))
      || fail("Version not found", 404);
    const suffix = `.${doc.extension}`;
    return { data: { url: version.url, previewable: !["docx", "xlsx"].includes(doc.extension),
      fileName: doc.name.toLowerCase().endsWith(suffix) ? doc.name : doc.name + suffix } };
  }
  if (action === "versions") {
    if (method === "GET") {
      return { data: doc.versions.map(({ url, ...v }, i) => ({ ...v, number: i + 1,
        isCurrent: v.versionId === doc.currentVersionId })).reverse() };
    }
    if (sub === "confirm") {
      if (extensionOf(body.fileName) !== doc.extension) fail(`A new version must also be a .${doc.extension} file`);
      addVersion(doc, { ...pending(), fileName: body.fileName }, body.note || "New version");
      uploads.clear();
      log(db, "new version", "document", doc.name);
      return { data: view(doc), message: "New version saved" };
    }
    const index = doc.versions.findIndex((v) => v.versionId === body.versionId);
    if (index < 0) fail("Version not found", 404);
    if (body.versionId === doc.currentVersionId) fail("That version is already current", 409);
    addVersion(doc, doc.versions[index], `Restored from version ${index + 1}`);
    log(db, "restored version", "document", doc.name);
    return { data: view(doc), message: `Version ${index + 1} restored as the current version` };
  }
  if (action === "copy") {
    const copy = { ...structuredClone(doc), id: uuid(), starred: false, createdAt: now(), updatedAt: now(),
      name: doc.name.replace(/(\.[^.]+)?$/, " (copy)$1") };
    db.documents.push(copy);
    log(db, "copied", "document", copy.name);
    return { data: view(copy), message: "Copy created" };
  }
  if (action === "restore") {
    delete doc.deletedAt;
    if (!folders.some((f) => f.id === doc.folderId)) doc.folderId = null;
    log(db, "restored", "document", doc.name);
    return { data: view(doc), message: "Document restored" };
  }
  if (method === "DELETE") {
    doc.deletedAt = now();
    log(db, "trashed", "document", doc.name);
    return { data: view(doc), message: "Document moved to Trash" };
  }
  if (method === "PATCH") {
    const draft = { ...doc, ...body };
    checkDocument(draft);
    Object.assign(doc, draft);
    if (Object.keys(body).join() !== "starred") doc.updatedAt = now();
    log(db, "updated", "document", doc.name);
    return { data: view(doc), message: "Document updated" };
  }
  return { data: view(doc) };
}

function recordRoutes(db, root, method, id, body) {
  const list = db[root];
  const title = root === "links" ? "name" : "serviceName";
  if (method === "GET") return { data: newest(list) };
  const index = list.findIndex((r) => r.id === id);
  if (id && index < 0) fail("Record not found", 404);
  if (method === "DELETE") {
    log(db, "deleted", "record", list.splice(index, 1)[0][title]);
    return { data: { id }, message: "Deleted" };
  }
  const record = { ...(list[index] || { id: uuid(), createdAt: now() }), ...body, updatedAt: now() };
  if (!record[title]?.trim()) fail("Name is required");
  if ((root === "links" || record.url) && !isSafeUrl(record.url)) fail("url must be an http:// or https:// address");
  if (index < 0) list.push(record);
  else list[index] = record;
  log(db, id ? "updated" : "created", "record", record[title]);
  return { data: record, message: "Saved" };
}
