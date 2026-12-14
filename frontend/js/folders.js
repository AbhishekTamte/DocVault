import { api } from "./api.js";
import { h, icon, FOLDER_COLORS, formatBytes, formatDate } from "./utils.js";
import { formModal, confirmDialog, openModal, moreButton, toast, showError } from "./modals.js";

export function folderPath(folders, id) {
  const path = [];
  const seen = new Set();
  for (let f = folders.find((x) => x.id === id); f && !seen.has(f.id); f = folders.find((x) => x.id === f.parentId)) {
    seen.add(f.id);
    path.unshift(f);
  }
  return path;
}

export const folderName = (folders, id) =>
  ["My Files", ...folderPath(folders, id).map((f) => f.name)].join(" / ");

export function folderOptions(folders, exclude) {
  const options = folders
    .filter((f) => !exclude || !folderPath(folders, f.id).some((p) => p.id === exclude))
    .map((f) => [f.id, folderName(folders, f.id)])
    .sort((a, b) => a[1].localeCompare(b[1]));
  return [["", "My Files (root)"], ...options];
}

const colorField = (value) => ({ label: "Colour", name: "color", type: "select", value,
  options: FOLDER_COLORS.map((c) => [c, c[0].toUpperCase() + c.slice(1)]) });

export function createFolder(ctx, parentId = null) {
  formModal("New folder", [
    { label: "Folder name", name: "name", required: true, max: 80, wide: true },
    { label: "Location", name: "parentId", type: "select", value: parentId || "",
      options: folderOptions(ctx.folders) },
    colorField("blue"),
  ], "Create", async (values) => {
    const result = await api.post("/folders", { ...values, parentId: values.parentId || null });
    await ctx.refresh();
    toast(result.message);
  });
}

function patch(ctx, folder, title, fields, label) {
  formModal(title, fields, label, async (values) => {
    if ("parentId" in values) values.parentId = values.parentId || null;
    const result = await api.patch(`/folders/${folder.id}`, values);
    await ctx.refresh();
    toast(result.message);
  });
}

function properties(ctx, folder) {
  const inside = ctx.documents.filter((d) => folderPath(ctx.folders, d.folderId).some((f) => f.id === folder.id));
  const rows = [["Location", folderName(ctx.folders, folder.parentId)],
    ["Subfolders", String(ctx.folders.filter((f) => f.parentId === folder.id).length)],
    ["Documents (including subfolders)", String(inside.length)],
    ["Size", formatBytes(inside.reduce((sum, d) => sum + d.size, 0))],
    ["Created", formatDate(folder.createdAt, true)], ["Modified", formatDate(folder.updatedAt, true)]];
  openModal(folder.name, h("dl", { class: "props" }, rows.map(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])));
}

async function remove(ctx, folder) {
  const ok = await confirmDialog({ title: "Move folder to Trash?", action: "Move to Trash", danger: true,
    message: `"${folder.name}" must be empty. You can restore it later.` });
  if (!ok) return;
  try {
    toast((await api.delete(`/folders/${folder.id}`)).message);
    await ctx.refresh();
  } catch (err) {
    showError(err);
  }
}

export function folderCard(ctx, folder) {
  const count = ctx.documents.filter((d) => d.folderId === folder.id).length;
  const subfolders = ctx.folders.filter((f) => f.parentId === folder.id).length;
  return h("div", { class: "folder-card glass" },
    h("a", { href: `#/files/${folder.id}` },
      h("span", { class: `folder-icon c-${folder.color}` }, icon("folder")),
      h("span", { class: "grow" }, h("strong", {}, folder.name),
        h("small", {}, `${count} file${count === 1 ? "" : "s"}${subfolders ? ` · ${subfolders} folder${subfolders > 1 ? "s" : ""}` : ""}`))),
    moreButton(folder.name, () => [
      ["Open", () => { location.hash = `#/files/${folder.id}`; }],
      ["Rename", () => patch(ctx, folder, "Rename folder",
        [{ label: "Folder name", name: "name", value: folder.name, required: true, max: 80, wide: true },
          colorField(folder.color)], "Save")],
      ["Move", () => patch(ctx, folder, "Move folder", [{ label: "Move to", name: "parentId", type: "select",
        value: folder.parentId || "", options: folderOptions(ctx.folders, folder.id), wide: true }], "Move")],
      ["Properties", () => properties(ctx, folder)],
      !folder.isDefault && ["Delete", () => remove(ctx, folder), { danger: true }],
    ]));
}
