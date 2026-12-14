import { externalLink } from "./utils.js";
import { categoryField } from "./links.js";

export const credentialsSpec = {
  path: "/credential-references", noun: "reference", heading: "Credential References", title: "serviceName",
  warning: "This academic prototype is NOT a password manager and has no production-grade authentication. "
    + "Never enter passwords, API keys, tokens, OTPs, recovery codes or other secrets, including in notes.",
  fields: (ctx, r) => [
    { label: "Account or service name", name: "serviceName", value: r.serviceName, required: true, max: 150 },
    { label: "Website URL", name: "url", type: "url", value: r.url, max: 2000 },
    { label: "Username or account reference", name: "username", value: r.username, max: 150 },
    categoryField(r.category),
    { label: "Non-sensitive notes", name: "notes", type: "textarea", value: r.notes, max: 2000, wide: true },
  ],
  toBody: (v) => v,
  summary: (r) => r.username,
  details: (ctx, r) => [["Website", r.url ? externalLink(r.url) : ""], ["Username / reference", r.username],
    ["Category", r.category], ["Notes", r.notes]],
};
