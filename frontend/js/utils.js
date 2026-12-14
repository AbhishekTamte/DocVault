export const CATEGORIES = ["Education", "Identity", "Finance", "Medical", "Warranty", "Insurance",
  "Employment", "Personal", "Other"];
export const FOLDER_COLORS = ["blue", "indigo", "green", "red", "amber", "teal", "purple", "pink", "slate"];
export const REMINDERS = [1, 7, 15, 30];
export const FILE_TYPES = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", txt: "text/plain",
};

export class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

/** Safe DOM builder: strings become text nodes, never HTML. */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key === "class") el.className = value;
    else if (key === "value") el.value = value;
    else if (key === "checked") el.checked = Boolean(value);
    else el.setAttribute(key, value === true ? "" : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  if (tag === "select" && attrs && "value" in attrs) el.value = attrs.value ?? "";
  return el;
}

// Static, trusted SVG path data only.
const ICONS = {
  dashboard: "M3 3h8v8H3zM13 3h8v5h-8zM13 10h8v11h-8zM3 13h8v8H3z",
  folder: "M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  file: "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2",
  star: "M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z",
  alert: "M12 3 2 20h20zM12 9v5M12 17v.5",
  link: "M10 14a4 4 0 0 0 6 .5l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6-.5l-3 3a4 4 0 0 0 6 6l1-1",
  key: "M8 11a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM11 12l9-9M16 7l3 3",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6",
  settings: "M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4",
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l5 5",
  bell: "M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4",
  menu: "M4 6h16M4 12h16M4 18h16",
  plus: "M12 5v14M5 12h14",
  upload: "M12 16V4M7 9l5-5 5 5M4 16v4h16v-4",
  download: "M12 4v12M7 11l5 5 5-5M4 20h16",
  more: "M12 5h.01M12 12h.01M12 19h.01",
  close: "M6 6l12 12M18 6 6 18",
  grid: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  list: "M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  external: "M14 4h6v6M20 4l-9 9M10 6H5v13h13v-5",
  chevron: "M9 6l6 6-6 6",
};

export function icon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", `icon icon-${name}`);
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

export function formatDate(value, withTime = false) {
  if (!value) return "—";
  const dateOnly = value.length === 10;
  const options = { day: "numeric", month: "short", year: "numeric" };
  if (withTime && !dateOnly) Object.assign(options, { hour: "2-digit", minute: "2-digit" });
  if (dateOnly) options.timeZone = "UTC";
  return new Date(dateOnly ? `${value}T00:00:00Z` : value).toLocaleString(undefined, options);
}

export const todayUTC = () => new Date().toISOString().slice(0, 10);
export const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

export function expiryLabel(doc) {
  const d = doc.daysToExpiry;
  if (doc.expiryStatus === "expired") return `Expired ${-d} day${d === -1 ? "" : "s"} ago`;
  if (doc.expiryStatus === "expiring") return d === 0 ? "Expires today" : `${d} day${d === 1 ? "" : "s"} left`;
  return doc.expiryStatus === "valid" ? "Valid" : "No expiry";
}

export const statusBadge = (doc) => h("span", { class: `badge ${doc.expiryStatus}` }, expiryLabel(doc));

export const extensionOf = (name) => (name.includes(".") ? name.split(".").pop().toLowerCase() : "");

export function isSafeUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !/\s/.test(value);
  } catch {
    return false;
  }
}

export function externalLink(url, label) {
  if (!isSafeUrl(url)) return h("span", {}, label || url || "—");
  return h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, label || url);
}

export function validateFile(file, maxSize) {
  if (!file) return "Choose a file.";
  if (!FILE_TYPES[extensionOf(file.name)]) return "Unsupported type. Use PDF, JPG, PNG, WEBP, DOCX, XLSX or TXT.";
  if (file.size === 0) return "The file is empty.";
  if (file.size > maxSize) return `The file is ${formatBytes(file.size)}. The limit is ${formatBytes(maxSize)}.`;
  return "";
}
