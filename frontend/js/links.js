import { api } from "./api.js";
import { h, CATEGORIES, externalLink, formatDate } from "./utils.js";
import { formModal, confirmDialog, moreButton, openModal, toast, showError } from "./modals.js";
import { emptyState } from "./files.js";

/** Shared list + CRUD screen used by Useful Links and Credential References. */
export async function recordsView(ctx, spec) {
  const records = (ctx.records[spec.path] ||= await api.get(spec.path));
  const save = (record) => formModal(record ? `Edit ${spec.noun}` : `Add ${spec.noun}`,
    spec.fields(ctx, record || {}), "Save", async (values) => {
      const body = spec.toBody(values);
      const result = record ? await api.patch(`${spec.path}/${record.id}`, body) : await api.post(spec.path, body);
      await ctx.refresh();
      toast(result.message);
    }, { intro: spec.warning });
  const remove = async (record) => {
    if (!await confirmDialog({ title: `Delete ${spec.noun}?`, message: `"${record[spec.title]}" will be deleted.`,
      action: "Delete", danger: true })) return;
    try {
      toast((await api.delete(`${spec.path}/${record.id}`)).message);
      await ctx.refresh();
    } catch (err) {
      showError(err);
    }
  };
  const view = (record) => openModal(record[spec.title], h("dl", { class: "props" },
    spec.details(ctx, record).concat([["Added", formatDate(record.createdAt, true)]])
      .map(([k, v]) => [h("dt", {}, k), h("dd", {}, v || "—")])));
  const query = ctx.query.toLowerCase();
  const shown = records.filter((r) => Object.values(r).join(" ").toLowerCase().includes(query));
  return [
    h("div", { class: "page-head" }, h("h1", {}, spec.heading),
      h("button", { type: "button", class: "btn primary", onclick: () => save() }, `Add ${spec.noun}`)),
    spec.warning && h("p", { class: "notice" }, spec.warning),
    shown.length === 0 ? emptyState("Nothing saved yet", `Use “Add ${spec.noun}” to create one.`)
      : h("div", { class: "cards" }, shown.map((r) => h("article", { class: "card glass" },
        h("header", {}, h("h3", {}, r[spec.title]), moreButton(r[spec.title], () => [
          ["View", () => view(r)], ["Edit", () => save(r)], ["Delete", () => remove(r), { danger: true }]])),
        h("span", { class: "badge" }, r.category),
        h("p", { class: "url" }, r.url ? externalLink(r.url) : "No website"),
        h("p", { class: "muted" }, spec.summary(r))))),
  ];
}

export const categoryField = (value) => ({ label: "Category", name: "category", type: "select",
  value: value || "Other", options: CATEGORIES.map((c) => [c, c]) });

export const linksSpec = {
  path: "/links", noun: "link", heading: "Useful Links", title: "name",
  fields: (ctx, r) => [
    { label: "Website name", name: "name", value: r.name, required: true, max: 150 },
    { label: "URL", name: "url", type: "url", value: r.url, required: true, max: 2000 },
    categoryField(r.category),
    { label: "Related document", name: "relatedDocumentId", type: "select", value: r.relatedDocumentId || "",
      options: [["", "None"], ...ctx.documents.map((d) => [d.id, d.name])] },
    { label: "Description", name: "description", value: r.description, max: 1000, wide: true },
    { label: "Tags", name: "tags", value: (r.tags || []).join(", "), hint: "Comma separated", wide: true },
    { label: "Notes", name: "notes", type: "textarea", value: r.notes, max: 2000, wide: true },
  ],
  toBody: (v) => ({ ...v, relatedDocumentId: v.relatedDocumentId || null,
    tags: v.tags.split(",").map((t) => t.trim()).filter(Boolean) }),
  summary: (r) => r.description,
  details: (ctx, r) => [["URL", externalLink(r.url)], ["Category", r.category], ["Description", r.description],
    ["Tags", (r.tags || []).join(", ")], ["Notes", r.notes],
    ["Related document", ctx.documents.find((d) => d.id === r.relatedDocumentId)?.name]],
};
