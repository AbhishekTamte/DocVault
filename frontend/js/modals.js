import { h, icon } from "./utils.js";

export function toast(message, kind = "success") {
  const region = document.getElementById("toasts");
  const item = h("div", { class: `toast ${kind}` }, message);
  region.append(item);
  if (region.showPopover) { // re-open so toasts sit above any modal dialog
    if (region.matches(":popover-open")) region.hidePopover();
    region.showPopover();
  }
  setTimeout(() => item.remove(), kind === "error" ? 7000 : 3500);
}

export const showError = (error) => toast(error.message || "Something went wrong", "error");

/** Accessible modal built on <dialog> (native focus trap and Escape). */
export function openModal(title, content, { drawer = false, wide = false } = {}) {
  const opener = document.activeElement;
  const dialog = h("dialog", { class: `modal${drawer ? " drawer" : ""}${wide ? " wide" : ""}`,
    "aria-label": title });
  const close = () => dialog.close();
  dialog.append(
    h("header", { class: "modal-head" }, h("h2", {}, title),
      h("button", { type: "button", class: "icon-btn", "aria-label": "Close", onclick: close }, icon("close"))),
    h("div", { class: "modal-body" }, content));
  dialog.addEventListener("close", () => {
    dialog.remove();
    opener?.focus?.();
  });
  document.body.append(dialog);
  dialog.showModal();
  return { dialog, close };
}

export function confirmDialog({ title, message, action = "Confirm", danger = false }) {
  return new Promise((resolve) => {
    let answer = false;
    const ok = h("button", { type: "button", class: `btn ${danger ? "danger" : "primary"}` }, action);
    const cancel = h("button", { type: "button", class: "btn" }, "Cancel");
    const { dialog, close } = openModal(title, [h("p", {}, message), h("div", { class: "actions" }, cancel, ok)]);
    ok.addEventListener("click", () => { answer = true; close(); });
    cancel.addEventListener("click", close);
    dialog.addEventListener("close", () => resolve(answer));
    cancel.focus();
  });
}

export function field({ label, name, type = "text", value = "", options, required, max, hint, wide }) {
  const id = `f-${name}`;
  const common = { id, name, required, maxlength: max };
  let control;
  if (type === "select") {
    control = h("select", { ...common, value }, options.map(([v, text]) => h("option", { value: v }, text)));
  } else if (type === "textarea") {
    control = h("textarea", { ...common, rows: 3, value });
  } else {
    control = h("input", { ...common, type, value });
  }
  return h("div", { class: `field${wide ? " wide" : ""}` },
    h("label", { for: id }, label, required ? " *" : ""), control, hint && h("small", {}, hint));
}

/** Modal form. onSubmit receives the values; thrown errors are shown inside the form. */
export function formModal(title, fields, submitLabel, onSubmit, { intro } = {}) {
  const error = h("p", { class: "form-error", role: "alert" });
  const submit = h("button", { type: "submit", class: "btn primary" }, submitLabel);
  const cancel = h("button", { type: "button", class: "btn" }, "Cancel");
  const form = h("form", { class: "form-grid" }, intro && h("p", { class: "notice wide" }, intro),
    fields.map(field), error, h("div", { class: "actions wide" }, cancel, submit));
  const { close } = openModal(title, form);
  cancel.addEventListener("click", close);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.textContent = "";
    submit.disabled = true;
    try {
      await onSubmit(Object.fromEntries(new FormData(form)));
      close();
    } catch (err) {
      error.textContent = err.message;
      submit.disabled = false;
    }
  });
}

let openMenuCleanup = null;

export function closeMenu() {
  openMenuCleanup?.();
}

/** Popup menu anchored to a button. items: [label, handler, {danger}] */
export function menu(anchor, items) {
  closeMenu();
  const list = h("div", { class: "menu", role: "menu" }, items.filter(Boolean).map(([label, run, opts]) =>
    h("button", { type: "button", role: "menuitem", class: opts?.danger ? "danger-text" : "",
      onclick: () => { closeMenu(); run(); } }, label)));
  document.body.append(list);
  const box = anchor.getBoundingClientRect();
  const top = box.bottom + list.offsetHeight + 8 > innerHeight ? box.top - list.offsetHeight - 4 : box.bottom + 4;
  list.style.top = `${Math.max(8, top)}px`;
  list.style.left = `${Math.max(8, Math.min(box.right - list.offsetWidth, innerWidth - list.offsetWidth - 8))}px`;
  anchor.setAttribute("aria-expanded", "true");
  const buttons = [...list.children];
  buttons[0]?.focus();
  const outside = (e) => !list.contains(e.target) && !anchor.contains(e.target) && closeMenu();
  const scroll = () => closeMenu();
  list.addEventListener("keydown", (e) => {
    const index = buttons.indexOf(document.activeElement);
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) {
      e.preventDefault();
      buttons[(index + step + buttons.length) % buttons.length].focus();
    } else if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      closeMenu();
      anchor.focus();
    }
  });
  setTimeout(() => document.addEventListener("click", outside));
  addEventListener("resize", scroll);
  openMenuCleanup = () => {
    document.removeEventListener("click", outside);
    removeEventListener("resize", scroll);
    anchor.setAttribute("aria-expanded", "false");
    list.remove();
    openMenuCleanup = null;
  };
}

export const moreButton = (label, items) => h("button", { type: "button", class: "icon-btn",
  "aria-label": `Actions for ${label}`, "aria-haspopup": "menu", "aria-expanded": "false",
  onclick: (e) => { e.stopPropagation(); menu(e.currentTarget, items()); } }, icon("more"));
