import { h, icon, formatBytes, formatDate } from "./utils.js";
import { folderCard } from "./folders.js";
import { documentRow, emptyState } from "./files.js";
import { openUpload } from "./upload.js";

const stat = (label, value, name, tone) => h("div", { class: "stat glass" },
  h("span", { class: `stat-icon ${tone}` }, icon(name)), h("div", {}, h("strong", {}, value), h("small", {}, label)));

const section = (title, href, content) => h("section", {},
  h("div", { class: "section-head" }, h("h2", {}, title), href && h("a", { href }, "View all")), content);

export function dashboardView(ctx) {
  const data = ctx.stats;
  const upload = (file) => openUpload({ folders: ctx.folders, onDone: ctx.refresh, file });
  const quick = h("button", { type: "button", class: "quick-upload glass", onclick: () => upload() },
    icon("upload"), h("span", {}, h("strong", {}, "Quick upload"), h("small", {}, "Drop a file here or click to choose")));
  for (const type of ["dragover", "dragleave", "drop"]) {
    quick.addEventListener(type, (e) => {
      e.preventDefault();
      quick.classList.toggle("over", type === "dragover");
      if (type === "drop" && e.dataTransfer.files[0]) upload(e.dataTransfer.files[0]);
    });
  }
  const docs = (list, empty) => (list.length
    ? h("ul", { class: "docs list glass" }, list.map((d) => documentRow(ctx, d)))
    : emptyState(empty, ""));
  return [
    h("div", { class: "page-head" }, h("h1", {}, "Dashboard")),
    h("div", { class: "stats" },
      stat("Total documents", data.totalDocuments, "file", "blue"),
      stat("Total folders", data.totalFolders, "folder", "indigo"),
      stat("Expiring soon", data.expiringSoon, "clock", "amber"),
      stat("Expired", data.expired, "alert", "red"),
      stat("Storage used", formatBytes(data.storageUsed), "dashboard", "teal")),
    quick,
    section("Folders", "#/files", h("div", { class: "folder-grid" },
      ctx.folders.filter((f) => !f.parentId).map((f) => folderCard(ctx, f)))),
    h("div", { class: "columns" },
      section("Recent documents", "#/recent", docs(data.recentDocuments, "No documents yet")),
      section("Expiring documents", "#/expiring", docs(data.expiringDocuments, "Nothing expiring soon"))),
    section("Recent activity", null, data.recentActivity.length
      ? h("ul", { class: "rows glass" }, data.recentActivity.map((a) => h("li", {}, icon("clock"),
        h("span", { class: "grow" }, h("strong", {}, a.name),
          h("small", {}, `${a.action} ${a.entityType.replace("_", " ")}`)),
        h("time", {}, formatDate(a.createdAt, true)))))
      : emptyState("No activity yet", "")),
  ];
}
