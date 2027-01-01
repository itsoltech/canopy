import type { bots, ui } from "@canopy/contracts";
import { isEntityId } from "@canopy/domain/computers";

export const localBot = (id: string, node?: string) => !node && isEntityId(id) && !id.includes("~");

export const plausibleOrigin = "https://plausible.io";

export function browserWorker(workers: readonly ui.Worker[], id?: string) {
  if (!id || id.includes("~")) return;

  return workers.find((worker) => !worker.nodeId && worker.id === id)?.name || id;
}

export const revokeLogin = "Revoking access blocks future use through Canopy. It doesn’t sign you out of the website.";

export const kinds = [
  { value: "login", label: "Login" },
  { value: "billing", label: "Billing details" },
  { value: "shipping", label: "Shipping details" },
  { value: "plausible", label: "Plausible Analytics" },
];

export const kindName = (kind: string) => kinds.find((option) => option.value === kind)?.label ?? kind;

const loginFields = ["username", "password"];
const plausibleFields = ["site_id", "api_key"];
const addressFields = ["full_name", "company", "tax_id", "address", "city", "postal_code", "country", "email", "phone"];

const labels = new Map([
  ["username", "Username"],
  ["password", "Password"],
  ["site_id", "Site ID"],
  ["api_key", "API key"],
  ["full_name", "Full name"],
  ["company", "Company"],
  ["tax_id", "Tax ID"],
  ["address", "Address"],
  ["city", "City"],
  ["postal_code", "Postal code"],
  ["country", "Country"],
  ["email", "Email"],
  ["phone", "Phone"],
]);

export const fieldName = (key: string) => labels.get(key) ?? key;

export function fieldList(fields: string[]) {
  const keys = [...labels.keys()];

  return fields
    .toSorted((a, b) => keys.indexOf(a) - keys.indexOf(b))
    .map(fieldName)
    .join(", ");
}

export const profile = (kind: string) => kind === "billing" || kind === "shipping";

const signIn = {
  grant: "grant_login",
  save: "save_login_grant",
  allow: "Allow sign-in",
  saveAndAllow: "Save and allow sign-in",
  allowed: "Sign-in allowed",
  legacy: "This permission doesn’t allow sign-in. Revoke it in the personal vault and approve a new sign-in request.",
} as const;

const allowFormFilling = "Allow form filling";

const formFilling = {
  grant: "grant_profile",
  save: "save_profile_grant",
  allow: allowFormFilling,
  saveAndAllow: allowFormFilling,
  allowed: "Form filling allowed",
  legacy: "This permission doesn’t allow form filling. Revoke it in the personal vault and approve a new request.",
} as const;

export function browserConsent(kind: string) {
  if (kind === "login") return signIn;

  if (profile(kind)) return formFilling;
}

export function fieldsFor(kind: string) {
  if (kind === "login") return loginFields;

  if (kind === "plausible") return plausibleFields;

  return profile(kind) ? addressFields : [];
}

/** A site consists of the HTTPS origin, including any non-default port. Never silently drop a path. */
export function siteOrigin(raw: string) {
  const url = URL.parse(raw);

  if (
    url?.protocol === "https:" &&
    !url.username &&
    !url.password &&
    url.hostname.includes(".") &&
    !url.hostname.endsWith(".") &&
    !/^[0-9.]+$/.test(url.hostname) &&
    (raw === url.origin || raw === url.origin + "/")
  )
    return url.origin;
}

export function validScope({ fields, operation, origin }: bots.VaultRequest) {
  const allowed = fieldsFor(operation);

  return (
    siteOrigin(origin) === origin &&
    (operation !== "plausible" || origin === plausibleOrigin) &&
    fields.length > 0 &&
    fields.every((key) => allowed.includes(key)) &&
    new Set(fields).size === fields.length &&
    (profile(operation) || fields.length === allowed.length)
  );
}

export function checkout(request: bots.VaultRequest) {
  const url = URL.parse(request.checkoutUrl);

  if (
    url &&
    siteOrigin(request.origin) === url.origin &&
    !url.username &&
    !url.password &&
    url.href === request.checkoutUrl &&
    !url.search &&
    !url.hash &&
    !url.href.includes("%")
  )
    return url.href;
}

export type VaultChange =
  | { action: "grant" | "grant_login" | "grant_profile"; entryId: string }
  | { action: "decline" | "report_paid" }
  | { action: "revoke"; grantId: string }
  | { action: "delete"; entryId: string }
  | {
      action: "save" | "save_grant" | "save_login_grant" | "save_profile_grant";
      name: string;
      origin: string;
      kind: string;
      values: Record<string, string>;
    };
