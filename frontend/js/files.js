import { api } from "./api.js";
import { h, icon, CATEGORIES, formatBytes, formatDate, statusBadge, externalLink, expiryLabel } from "./utils.js";
import { formModal, confirmDialog, openModal, moreButton, toast, showError } from "./modals.js";
import { folderName, folderOptions, folderCard, createFolder, folderPath } from "./folders.js";
import { openUpload, openVersionUpload, metadataFields, wireExpiry, readMetadata } from "./upload.js";

// View preferences survive navigation.
export const prefs = { layout: "list", sort: "modified", type: "", category: "", status: "", added: "",
  starred: false, local: "" };
const selected = new Set();

const SORTS = {
  name: ["Name", (a, b) => a.name.localeCompare(b.name)],
  created: ["Date created", (a, b) => b.createdAt.localeCompare(a.createdAt)],
  modified: ["Date modified", (a, b) => b.updatedAt.localeCompare(a.updatedAt)],
  size: ["File size", (a, b) => b.size - a.size],
  expiry: ["Expiry date", (a, b) => (a.expiryDate || "9999").localeCompare(b.expiryDate || "9999")],
};

export const matches = (doc, query) => !query || [doc.name, doc.fileName, doc.description, doc.documentNumber,
  doc.issuer, doc.category, ...(doc.tags || [])].join("\n").toLowerCase().includes(query.toLowerCase());

/** Run an API action, toast the result and refresh. */
async function act(ctx, run) {
  try {
    const result = await run();
    if (result?.message) toast(result.message);
  } catch (err) {
    showError(err);
  }
  await ctx.refresh();
}

// ---------------------------------------------------------------- actions
export async function preview(doc) {
  try {
    const link = await api.get(`/documents/${doc.id}/download`, { disposition: "inline" });
    if (!link.previewable) {
      openModal(doc.name, [h("p", {}, "This format cannot be previewed in the browser."),
        h("div", { class: "actions" }, h("button", { type: "button", class: "btn primary",
          onclick: () => download(doc) }, "Download"))]);
      return;
    }
    let url = link.url;
    if (url.startsWith("data:")) url = URL.createObjectURL(await (await fetch(url)).blob());
    const content = doc.mimeType.startsWith("image/")
      ? h("img", { class: "preview-image", src: url, alt: doc.name })
      : h("iframe", { class: "preview-frame", src: url, title: `Preview of ${doc.name}` });
    const { dialog } = openModal(doc.name, content, { wide: true });
    if (url !== link.url) dialog.addEventListener("close", () => URL.revokeObjectURL(url));
  } catch (err) {
    showError(err);
  }
}

export async function download(doc, versionId) {
  try {
    const link = await api.get(`/documents/${doc.id}/download`, versionId ? { versionId } : undefined);
    const anchor = h("a", { href: link.url, download: link.fileName, rel: "noopener" });
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
  } catch (err) {
    showError(err);
  }
}

function rename(ctx, doc) {
  formModal("Rename document", [{ label: "Name", name: "name", value: doc.name, required: true, max: 150,
    wide: true }], "Rename", async (values) => {
    const result = await api.patch(`/documents/${doc.id}`, values);
    await ctx.refresh();
    toast(result.message);
  });
}

function edit(ctx, doc) {
  const error = h("p", { class: "form-error wide", role: "alert" });
  const form = h("form", { class: "form-grid" }, metadataFields(doc, ctx.folders), error,
    h("div", { class: "actions wide" }, h("button", { type: "submit", class: "btn primary" }, "Save changes")));
  const { close } = openModal("Edit details", form, { drawer: true });
  wireExpiry(form);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const result = await api.patch(`/documents/${doc.id}`, readMetadata(Object.fromEntries(new FormData(form))));
      close();
      toast(result.message);
      await ctx.refresh();
    } catch (err) {
      error.textContent = err.message;
    }
  });
}

function move(ctx, docs) {
  formModal(docs.length > 1 ? `Move ${docs.length} documents` : "Move document", [{ label: "Move to",
    name: "folderId", type: "select", value: docs[0].folderId || "", options: folderOptions(ctx.folders),
    wide: true }], "Move", async ({ folderId }) => {
    for (const doc of docs) await api.patch(`/documents/${doc.id}`, { folderId: folderId || null });
    selected.clear();
    await ctx.refresh();
    toast("Moved");
  });
}

async function trash(ctx, docs) {
  const ok = await confirmDialog({ title: "Move to Trash?", action: "Move to Trash", danger: true,
    message: docs.length > 1 ? `${docs.length} documents will be moved to Trash.` : `"${docs[0].name}" will be moved to Trash.` });
  if (!ok) return;
  selected.clear();
  ctx.closeDetails();
  await act(ctx, async () => {
    for (const doc of docs) await api.delete(`/documents/${doc.id}`);
    return { message: docs.length > 1 ? `${docs.length} documents moved to Trash` : "Moved to Trash" };
  });
}

async function versions(ctx, doc) {
  try {
    const list = await api.get(`/documents/${doc.id}/versions`);
    let modal = null;
    const restore = async (version) => {
      modal.close();
      await act(ctx, () => api.post(`/documents/${doc.id}/versions/restore`, { versionId: version.versionId }));
    };
    modal = openModal(`Version history · ${doc.name}`, [
      h("ul", { class: "rows" }, list.map((v) => h("li", {},
        h("span", { class: "grow" }, h("strong", {}, `Version ${v.number}`),
          v.isCurrent && h("span", { class: "badge valid" }, "Current"),
          h("small", {}, `${v.note} · ${formatBytes(v.size)} · ${formatDate(v.createdAt, true)}`)),
        h("button", { type: "button", class: "btn small", onclick: () => download(doc, v.versionId) }, "Download"),
        !v.isCurrent && h("button", { type: "button", class: "btn small", onclick: () => restore(v) }, "Restore")))),
      h("div", { class: "actions" }, h("button", { type: "button", class: "btn primary",
        onclick: () => { modal.close(); openVersionUpload(doc, ctx.refresh); } }, "Upload new version")),
    ]);
  } catch (err) {
    showError(err);
  }
}

export const toggleStar = (ctx, doc) =>
  act(ctx, () => api.patch(`/documents/${doc.id}`, { starred: !doc.starred }));

export function documentMenu(ctx, doc) {
  return [
    ["Preview", () => preview(doc)],
    ["Download", () => download(doc)],
    ["Properties", () => ctx.showDetails(doc.id)],
    ["Rename", () => rename(ctx, doc)],
    ["Edit details", () => edit(ctx, doc)],
    ["Move", () => move(ctx, [doc])],
    ["Make a copy", () => act(ctx, () => api.post(`/documents/${doc.id}/copy`))],
    [doc.starred ? "Unstar" : "Star", () => toggleStar(ctx, doc)],
    ["Upload new version", () => openVersionUpload(doc, ctx.refresh)],
    ["Version history", () => versions(ctx, doc)],
    ["Move to Trash", () => trash(ctx, [doc]), { danger: true }],
  ];
}

// ---------------------------------------------------------------- details panel
export function detailsPanel(ctx, doc) {
  const rows = [
    ["Document name", doc.name], ["File type", doc.extension.toUpperCase()], ["File size", formatBytes(doc.size)],
    ["Category", doc.category], ["Folder", folderName(ctx.folders, doc.folderId)],
    ["Description", doc.description], ["Document number", doc.documentNumber], ["Issued by", doc.issuer],
    ["Valid from", formatDate(doc.validFrom)], ["Expiry date", formatDate(doc.expiryDate)],
    ["Expiry status", expiryLabel(doc)], ["Created", formatDate(doc.createdAt, true)],
    ["Last modified", formatDate(doc.updatedAt, true)], ["Tags", (doc.tags || []).join(", ")],
    ["Related website", doc.websiteUrl ? externalLink(doc.websiteUrl) : ""],
    ["Reminder", doc.reminderDays ? `${doc.reminderDays} day(s) before expiry` : "No reminder"],
    ["Versions", String(doc.versionCount)], ["Notes", doc.notes],
  ];
  return [
    h("header", { class: "modal-head" }, h("h2", {}, "Properties"),
      h("button", { type: "button", class: "icon-btn", "aria-label": "Close properties",
        onclick: ctx.closeDetails }, icon("close"))),
    h("div", { class: "actions start" },
      h("button", { type: "button", class: "btn small", onclick: () => preview(doc) }, "Preview"),
      h("button", { type: "button", class: "btn small", onclick: () => download(doc) }, "Download"),
      h("button", { type: "button", class: "btn small primary", onclick: () => edit(ctx, doc) }, "Edit")),
    h("dl", { class: "props" }, rows.map(([k, v]) => [h("dt", {}, k), h("dd", {}, v || "—")])),
  ];
}

// ---------------------------------------------------------------- listings
export function documentRow(ctx, doc, { selectable = false } = {}) {
  const check = selectable && h("input", { type: "checkbox", "aria-label": `Select ${doc.name}`,
    checked: selected.has(doc.id), onchange: (e) => {
      selected[e.target.checked ? "add" : "delete"](doc.id);
      ctx.render();
    } });
  return h("li", { class: `doc${selected.has(doc.id) ? " selected" : ""}` },
    check,
    h("button", { type: "button", class: "doc-main", onclick: () => preview(doc) },
      h("span", { class: `file-icon ext-${doc.extension}` }, doc.extension.toUpperCase()),
      h("span", { class: "grow" }, h("strong", {}, doc.name),
        h("small", {}, `${doc.category} · ${formatBytes(doc.size)} · ${formatDate(doc.updatedAt)}`))),
    doc.expiryStatus !== "none" && statusBadge(doc),
    h("button", { type: "button", class: `icon-btn star${doc.starred ? " on" : ""}`,
      "aria-pressed": String(doc.starred), "aria-label": `Star ${doc.name}`,
      onclick: () => toggleStar(ctx, doc) }, icon("star")),
    moreButton(doc.name, () => documentMenu(ctx, doc)));
}

export const emptyState = (title, text, action) =>
  h("div", { class: "empty glass" }, icon("folder"), h("h3", {}, title), h("p", {}, text), action);

function filterBar(ctx) {
  const select = (key, label, options) => h("select", { "aria-label": label, value: prefs[key],
    onchange: (e) => { prefs[key] = e.target.value; ctx.render(); } },
  options.map(([v, t]) => h("option", { value: v }, t)));
  const types = [...new Set(ctx.documents.map((d) => d.extension))].sort();
  return h("div", { class: "toolbar" },
    select("type", "File type", [["", "All types"], ...types.map((t) => [t, t.toUpperCase()])]),
    select("category", "Category", [["", "All categories"], ...CATEGORIES.map((c) => [c, c])]),
    select("status", "Expiry status", [["", "Any status"], ["valid", "Valid"], ["expiring", "Expiring soon"],
      ["expired", "Expired"], ["none", "No expiry"]]),
    select("added", "Date added", [["", "Added any time"], ["7", "Last 7 days"], ["30", "Last 30 days"],
      ["365", "Last year"]]),
    h("label", { class: "check" }, h("input", { type: "checkbox", checked: prefs.starred,
      onchange: (e) => { prefs.starred = e.target.checked; ctx.render(); } }), "Starred"),
    h("span", { class: "grow" }),
    select("sort", "Sort by", Object.entries(SORTS).map(([k, [label]]) => [k, `Sort: ${label}`])),
    ["list", "grid"].map((layout) => h("button", { type: "button", class: "icon-btn",
      "aria-label": `${layout} view`, "aria-pressed": String(prefs.layout === layout),
      onclick: () => { prefs.layout = layout; ctx.render(); } }, icon(layout))));
}

function applyFilters(docs) {
  const after = prefs.added ? new Date(Date.now() - prefs.added * 86400000).toISOString() : "";
  return docs.filter((d) => (!prefs.type || d.extension === prefs.type)
    && (!prefs.category || d.category === prefs.category)
    && (!prefs.status || d.expiryStatus === prefs.status)
    && d.createdAt >= after && (!prefs.starred || d.starred)).sort(SORTS[prefs.sort][1]);
}

export function filesView(ctx, mode, folderId) {
  const folder = ctx.folders.find((f) => f.id === folderId);
  if (folderId && !folder) return emptyState("Folder not found", "It may have been deleted.",
    h("a", { class: "btn", href: "#/files" }, "Back to My Files"));
  const titles = { files: folder?.name || "My Files", recent: "Recent Files", starred: "Starred Files",
    expiring: "Expiring Documents", search: `Search results for “${ctx.query}”` };
  let docs = ctx.documents;
  let folders = [];
  if (mode === "files") {
    docs = docs.filter((d) => (d.folderId || null) === (folderId || null));
    folders = ctx.folders.filter((f) => (f.parentId || null) === (folderId || null));
    folders = folders.filter((f) => f.name.toLowerCase().includes(prefs.local.toLowerCase()));
    docs = docs.filter((d) => matches(d, prefs.local));
  } else if (mode === "starred") docs = docs.filter((d) => d.starred);
  else if (mode === "expiring") docs = docs.filter((d) => ["expired", "expiring"].includes(d.expiryStatus));
  else if (mode === "search") {
    docs = docs.filter((d) => matches(d, ctx.query));
    folders = ctx.folders.filter((f) => f.name.toLowerCase().includes(ctx.query.toLowerCase()));
  }
  docs = applyFilters(docs);
  if (mode === "recent" && prefs.sort === "modified") docs = docs.slice(0, 20);
  for (const id of selected) if (!docs.some((d) => d.id === id)) selected.delete(id);
  const chosen = docs.filter((d) => selected.has(d.id));

  const crumbs = mode === "files" && h("nav", { class: "breadcrumbs", "aria-label": "Breadcrumb" },
    h("a", { href: "#/files" }, "My Files"),
    folderPath(ctx.folders, folderId).map((f) => [icon("chevron"), h("a", { href: `#/files/${f.id}` }, f.name)]));

  return [
    crumbs,
    h("div", { class: "page-head" }, h("h1", {}, titles[mode]),
      mode === "files" && h("div", { class: "actions" },
        h("input", { type: "search", id: "local-search", placeholder: "Search this folder", value: prefs.local,
          "aria-label": "Search this folder", oninput: (e) => { prefs.local = e.target.value; ctx.render(); } }),
        h("button", { type: "button", class: "btn", onclick: () => createFolder(ctx, folderId) }, "New folder"),
        h("button", { type: "button", class: "btn primary",
          onclick: () => openUpload({ folderId, folders: ctx.folders, onDone: ctx.refresh }) },
        icon("upload"), "Upload"))),
    filterBar(ctx),
    folders.length > 0 && h("div", { class: "folder-grid" }, folders.map((f) => folderCard(ctx, f))),
    docs.length > 0 && h("div", { class: "bulk" },
      h("label", { class: "check" }, h("input", { type: "checkbox", checked: chosen.length === docs.length,
        onchange: (e) => {
          docs.forEach((d) => selected[e.target.checked ? "add" : "delete"](d.id));
          ctx.render();
        } }), chosen.length ? `${chosen.length} selected` : "Select all"),
      chosen.length > 0 && [
        h("button", { type: "button", class: "btn small", onclick: () => move(ctx, chosen) }, "Move"),
        h("button", { type: "button", class: "btn small danger", onclick: () => trash(ctx, chosen) },
          "Move to Trash")]),
    docs.length > 0
      ? h("ul", { class: `docs ${prefs.layout} glass` }, docs.map((d) => documentRow(ctx, d, { selectable: true })))
      : !folders.length && emptyState("No documents here", "Upload a file or change the filters."),
  ];
}

export async function trashView(ctx) {
  const data = await api.get("/trash");
  const items = [...data.folders.map((f) => ({ ...f, kind: "folders" })),
    ...data.documents.map((d) => ({ ...d, kind: "documents" }))];
  const purge = async (item) => {
    const ok = await confirmDialog({ title: "Delete permanently?", action: "Delete forever", danger: true,
      message: `"${item.name}" and all its versions will be removed. This cannot be undone.` });
    if (ok) await act(ctx, () => api.delete(`/trash/${item.id}`));
  };
  return [
    h("div", { class: "page-head" }, h("h1", {}, "Trash")),
    items.length === 0 ? emptyState("Trash is empty", "Deleted items appear here.")
      : h("ul", { class: "rows glass" }, items.map((item) => h("li", {},
        icon(item.kind === "folders" ? "folder" : "file"),
        h("span", { class: "grow" }, h("strong", {}, item.name),
          h("small", {}, `Deleted ${formatDate(item.deletedAt, true)}`)),
        h("button", { type: "button", class: "btn small",
          onclick: () => act(ctx, () => api.post(`/${item.kind}/${item.id}/restore`)) }, "Restore"),
        h("button", { type: "button", class: "btn small danger", onclick: () => purge(item) },
          "Delete forever")))),
  ];
}
