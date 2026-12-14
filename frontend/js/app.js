import { CONFIG } from "./config.js";
import { api } from "./api.js";
import { h, icon, formatBytes, statusBadge } from "./utils.js";
import { menu, closeMenu, confirmDialog, openModal, toast, showError } from "./modals.js";
import { dashboardView } from "./dashboard.js";
import { filesView, trashView, detailsPanel, prefs } from "./files.js";
import { createFolder } from "./folders.js";
import { openUpload } from "./upload.js";
import { recordsView, linksSpec } from "./links.js";
import { credentialsSpec } from "./credentials.js";

const $ = (id) => document.getElementById(id);
const NAV = [["dashboard", "Dashboard", "dashboard"], ["files", "My Files", "folder"],
  ["recent", "Recent Files", "clock"], ["starred", "Starred Files", "star"],
  ["expiring", "Expiring Documents", "alert"], ["links", "Useful Links", "link"],
  ["credentials", "Credential References", "key"], ["trash", "Trash", "trash"], ["settings", "Settings", "settings"]];

const ctx = { folders: [], documents: [], query: "", refresh, render, showDetails, closeDetails };
let detailsId = null;
let sequence = 0;

function route() {
  const [, page = "dashboard", id] = location.hash.split("/");
  return { page: page || "dashboard", id };
}

function settingsView() {
  const status = h("span", { class: "muted" }, "Not checked");
  const check = async () => {
    status.textContent = "Checking…";
    try {
      status.textContent = `API status: ${(await api.get("/health")).status}`;
    } catch (err) {
      status.textContent = err.message;
    }
  };
  const reset = async () => {
    if (await confirmDialog({ title: "Reset demo data?", message: "All demo changes in this browser will be lost.",
      action: "Reset", danger: true })) {
      api.resetDemo();
      await refresh();
      toast("Demo data reset");
    }
  };
  return [
    h("div", { class: "page-head" }, h("h1", {}, "Settings")),
    h("div", { class: "card glass" }, h("dl", { class: "props" },
      h("dt", {}, "Mode"), h("dd", {}, CONFIG.DEMO_MODE ? "Demo (this browser only)" : "Live AWS backend"),
      h("dt", {}, "API address"), h("dd", {}, CONFIG.DEMO_MODE ? "Not used" : CONFIG.API_BASE_URL || "Not set"),
      h("dt", {}, "Maximum file size"), h("dd", {}, formatBytes(CONFIG.MAX_FILE_SIZE))),
    h("div", { class: "actions start" },
      h("button", { type: "button", class: "btn", onclick: check }, "Test connection"),
      CONFIG.DEMO_MODE && h("button", { type: "button", class: "btn danger", onclick: reset }, "Reset demo data"),
      status)),
    h("p", { class: "notice" }, "Academic prototype without authentication. Use only dummy documents and "
      + "non-sensitive information. Amazon Cognito sign-in is the recommended next step before real use."),
  ];
}

/** Draw the current page from cached data (async pages fetch their own). */
async function render() {
  const { page, id } = route();
  const ticket = ++sequence;
  const current = ctx.query && !["links", "credentials"].includes(page) ? "search" : page;
  const views = {
    dashboard: () => dashboardView(ctx),
    files: () => filesView(ctx, "files", id),
    recent: () => filesView(ctx, "recent"),
    starred: () => filesView(ctx, "starred"),
    expiring: () => filesView(ctx, "expiring"),
    search: () => filesView(ctx, "search"),
    links: () => recordsView(ctx, linksSpec),
    credentials: () => recordsView(ctx, credentialsSpec),
    trash: () => trashView(ctx),
    settings: settingsView,
  };
  for (const link of $("nav").children) {
    link.toggleAttribute("aria-current", link.dataset.page === page);
  }
  try {
    const content = await (views[current] || views.dashboard)();
    if (ticket !== sequence) return; // a newer render has started
    const focused = document.activeElement?.id === "local-search";
    closeMenu();
    $("main").replaceChildren(...[content].flat().filter(Boolean));
    if (focused) {
      const input = $("local-search");
      input?.focus();
      input?.setSelectionRange(input.value.length, input.value.length);
    }
  } catch (err) {
    if (ticket === sequence) showFailure(err);
  }
}

function showFailure(err) {
  $("main").replaceChildren(h("div", { class: "empty glass", role: "alert" }, icon("alert"),
    h("h3", {}, "Could not load data"), h("p", {}, err.message),
    h("button", { type: "button", class: "btn primary", onclick: refresh }, "Try again")));
}

function skeleton() {
  $("main").replaceChildren(...Array.from({ length: 5 }, () => h("div", { class: "skeleton" })));
}

/** Reload server data, then redraw. */
async function refresh() {
  try {
    // folders first: the first call on an empty table creates the default folders
    ctx.folders = await api.get("/folders");
    const [documents, alerts, stats] = await Promise.all(
      [api.get("/documents"), api.get("/notifications"), api.get("/dashboard")]);
    ctx.documents = documents;
    ctx.alerts = alerts;
    ctx.stats = stats;
    ctx.records = {};
    $("bell-count").textContent = alerts.length;
    $("bell-count").hidden = alerts.length === 0;
    $("storage").textContent = formatBytes(stats.storageUsed);
  } catch (err) {
    showFailure(err);
    return;
  }
  await render();
  if (detailsId) showDetails(detailsId);
}

function showDetails(id) {
  const doc = ctx.documents.find((d) => d.id === id);
  if (!doc) return closeDetails();
  detailsId = id;
  $("details").replaceChildren(...detailsPanel(ctx, doc));
  $("details").hidden = false;
}

function closeDetails() {
  detailsId = null;
  $("details").hidden = true;
}

function setSidebar(open) {
  document.body.classList.toggle("nav-open", open);
  $("menu-toggle").setAttribute("aria-expanded", String(open));
}

function init() {
  document.title = `${CONFIG.APP_NAME} — Smart Personal Document Vault`;
  $("nav").append(...NAV.map(([page, label, name]) =>
    h("a", { href: `#/${page}`, "data-page": page }, icon(name), label)));
  for (const [id, name] of [["menu-toggle", "menu"], ["search-icon", "search"], ["bell", "bell"]]) {
    $(id).prepend(icon(name));
  }
  $("new-button").prepend(icon("plus"));
  $("mode").textContent = CONFIG.DEMO_MODE ? "Demo mode" : "";
  $("mode").hidden = !CONFIG.DEMO_MODE;

  $("new-button").addEventListener("click", (e) => {
    const { page, id } = route();
    const folderId = page === "files" ? id || null : null;
    menu(e.currentTarget, [
      ["Upload document", () => openUpload({ folderId, folders: ctx.folders, onDone: refresh })],
      ["New folder", () => createFolder(ctx, folderId)],
    ]);
  });
  $("bell").addEventListener("click", () => {
    const list = ctx.alerts || [];
    const modal = openModal("Notifications", list.length
      ? h("ul", { class: "rows" }, list.map((d) => h("li", {},
        h("button", { type: "button", class: "doc-main", onclick: () => { modal.close(); showDetails(d.id); } },
          h("span", { class: "grow" }, h("strong", {}, d.name))), statusBadge(d))))
      : h("p", {}, "No documents are expired or expiring within 30 days."));
  });
  $("avatar").addEventListener("click", (e) => menu(e.currentTarget, [
    ["Settings", () => { location.hash = "#/settings"; }]]));
  $("search").addEventListener("input", (e) => { ctx.query = e.target.value.trim(); render(); });
  $("menu-toggle").addEventListener("click", () => setSidebar(!document.body.classList.contains("nav-open")));
  $("scrim").addEventListener("click", () => setSidebar(false));
  $("nav").addEventListener("click", () => setSidebar(false));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !document.querySelector("dialog[open]")) {
      setSidebar(false);
      closeDetails();
    }
  });
  addEventListener("hashchange", () => {
    ctx.query = $("search").value = "";
    prefs.local = "";
    closeDetails();
    skeleton();
    refresh();
  });
  // a file dropped outside a drop zone must not navigate away from the app
  for (const type of ["dragover", "drop"]) addEventListener(type, (e) => e.preventDefault());
  addEventListener("unhandledrejection", (e) => showError(e.reason));
  skeleton();
  refresh();
}

init();
