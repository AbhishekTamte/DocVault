import { CONFIG } from "./config.js";
import { api } from "./api.js";
import { h, icon, CATEGORIES, REMINDERS, formatBytes, validateFile } from "./utils.js";
import { openModal, field, toast } from "./modals.js";
import { folderOptions } from "./folders.js";

/** Drag-and-drop file chooser. Returns {element, get, take}. */
function dropZone(onPick) {
  let file = null;
  const input = h("input", { type: "file", id: "file-input", class: "sr-only",
    accept: ".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx,.txt" });
  const label = h("span", {}, "Drag a file here or click to browse");
  const zone = h("label", { class: "dropzone wide", for: "file-input" }, icon("upload"), label,
    h("small", {}, `PDF, JPG, PNG, WEBP, DOCX, XLSX, TXT · up to ${formatBytes(CONFIG.MAX_FILE_SIZE)}`), input);
  const take = (picked) => {
    const problem = validateFile(picked, CONFIG.MAX_FILE_SIZE);
    file = problem ? null : picked;
    label.textContent = problem || `${picked.name} (${formatBytes(picked.size)})`;
    zone.classList.toggle("invalid", Boolean(problem));
    if (file) onPick?.(file);
  };
  input.addEventListener("change", () => input.files[0] && take(input.files[0]));
  for (const type of ["dragenter", "dragover", "dragleave", "drop"]) {
    zone.addEventListener(type, (e) => {
      e.preventDefault();
      zone.classList.toggle("over", type === "dragenter" || type === "dragover");
      if (type === "drop" && e.dataTransfer.files[0]) take(e.dataTransfer.files[0]);
    });
  }
  return { element: zone, get: () => file, take };
}

function uploadForm(title, fields, zone, send, options) {
  const error = h("p", { class: "form-error wide", role: "alert" });
  const bar = h("progress", { class: "wide", max: 100, value: 0, hidden: true });
  const status = h("p", { class: "wide muted", role: "status" });
  const submit = h("button", { type: "submit", class: "btn primary" }, "Upload");
  const cancel = h("button", { type: "button", class: "btn" }, "Cancel");
  const form = h("form", { class: "form-grid", novalidate: true }, zone.element, fields, bar, status, error,
    h("div", { class: "actions wide" }, cancel, submit));
  const { close, dialog } = openModal(title, form, options);
  let busy = false;
  cancel.addEventListener("click", close);
  dialog.addEventListener("cancel", (e) => busy && e.preventDefault());
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.textContent = "";
    const file = zone.get();
    if (!file) {
      error.textContent = "Choose a supported file first.";
      return;
    }
    busy = true;
    submit.disabled = cancel.disabled = true;
    bar.hidden = false;
    try {
      const result = await send(file, Object.fromEntries(new FormData(form)), (percent) => {
        bar.value = percent;
        status.textContent = percent < 100 ? `Uploading… ${percent}%` : "Verifying…";
      });
      close();
      toast(result.message);
    } catch (err) {
      status.textContent = "Upload failed.";
      error.textContent = err.message;
      bar.hidden = true;
      busy = false;
      submit.disabled = cancel.disabled = false;
    }
  });
  return form;
}

export function metadataFields(doc, folders) {
  return [
    field({ label: "Document name", name: "name", value: doc.name, required: true, max: 150, wide: true }),
    field({ label: "Description", name: "description", type: "textarea", value: doc.description, max: 1000, wide: true }),
    field({ label: "Category", name: "category", type: "select", value: doc.category || "Other",
      options: CATEGORIES.map((c) => [c, c]) }),
    field({ label: "Destination folder", name: "folderId", type: "select", value: doc.folderId || "",
      options: folderOptions(folders) }),
    field({ label: "Document / reference number", name: "documentNumber", value: doc.documentNumber, max: 100 }),
    field({ label: "Issuing organization", name: "issuer", value: doc.issuer, max: 150 }),
    field({ label: "Valid from", name: "validFrom", type: "date", value: doc.validFrom }),
    field({ label: "Expiry date", name: "expiryDate", type: "date", value: doc.expiryDate }),
    h("label", { class: "check wide" },
      h("input", { type: "checkbox", name: "noExpiry", checked: doc.noExpiry }), "This document has no expiry"),
    field({ label: "Reminder", name: "reminderDays", type: "select", value: doc.reminderDays ?? "",
      options: [["", "No reminder"], ...REMINDERS.map((d) => [String(d), `${d} day${d > 1 ? "s" : ""} before expiry`])] }),
    field({ label: "Related website URL", name: "websiteUrl", type: "url", value: doc.websiteUrl, max: 2000 }),
    field({ label: "Tags", name: "tags", value: (doc.tags || []).join(", "), hint: "Comma separated", wide: true }),
    field({ label: "Additional notes", name: "notes", type: "textarea", value: doc.notes, max: 4000, wide: true }),
  ];
}

export function wireExpiry(form) {
  const box = form.elements.noExpiry;
  const sync = () => {
    form.elements.expiryDate.disabled = form.elements.reminderDays.disabled = box.checked;
  };
  box.addEventListener("change", sync);
  sync();
}

export function readMetadata(values) {
  if (!values.name?.trim()) throw new Error("Document name is required.");
  const noExpiry = values.noExpiry === "on";
  const expiryDate = noExpiry ? "" : values.expiryDate || "";
  if (values.validFrom && expiryDate && expiryDate < values.validFrom) {
    throw new Error("Expiry date cannot be before the valid-from date.");
  }
  const reminderDays = expiryDate && values.reminderDays ? Number(values.reminderDays) : null;
  const { noExpiry: _, ...rest } = values;
  return { ...rest, noExpiry, expiryDate, reminderDays, folderId: values.folderId || null,
    tags: (values.tags || "").split(",").map((t) => t.trim()).filter(Boolean) };
}

export function openUpload({ folderId = null, folders, onDone, file }) {
  const zone = dropZone((picked) => {
    const name = form.elements.name;
    if (!name.value) name.value = picked.name.slice(0, 150);
  });
  const form = uploadForm("Upload document", metadataFields({ folderId }, folders), zone,
    async (picked, values, onProgress) => {
      const result = await api.upload(picked, { metadata: readMetadata(values), onProgress });
      await onDone();
      return result;
    }, { drawer: true });
  wireExpiry(form);
  if (file) zone.take(file);
}

export function openVersionUpload(doc, onDone) {
  const zone = dropZone();
  uploadForm(`New version of ${doc.name}`, [
    h("p", { class: "muted wide" }, `Choose a .${doc.extension} file. Earlier versions are kept.`),
    field({ label: "Version note", name: "note", max: 200, wide: true }),
  ], zone, async (file, values, onProgress) => {
    const result = await api.upload(file, { documentId: doc.id, metadata: { note: values.note }, onProgress });
    await onDone();
    return result;
  });
}
