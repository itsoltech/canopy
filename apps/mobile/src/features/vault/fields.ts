import type { bots } from "@canopy/contracts";

export const plausibleOrigin = "https://plausible.io";

export const kinds = [
  { value: "login", label: "Login" },
  { value: "billing", label: "Billing" },
  { value: "shipping", label: "Shipping" },
  { value: "plausible", label: "Plausible" },
];

export const kindName = (kind: string) =>
  kind === "plausible"
    ? "Plausible Analytics"
    : (kinds.find((option) => option.value === kind)?.label ?? "Vault entry");

const login = ["username", "password"];
const plausible = ["site_id", "api_key"];
const address = ["full_name", "company", "tax_id", "address", "city", "postal_code", "country", "email", "phone"];

const labels = new Map([
  ["username", "Username"],
  ["password", "Password"],
  ["site_id", "Site ID"],
  ["api_key", "API key"],
  ["full_name", "Full name"],
  ["company", "Company"],
  ["tax_id", "Tax ID"],
  ["address", "Street address"],
  ["city", "City"],
  ["postal_code", "Postal code"],
  ["country", "Country"],
  ["email", "Email"],
  ["phone", "Phone"],
]);

export const fieldName = (field: string) => labels.get(field) ?? field;
export const fieldList = (fields: string[]) => fields.map(fieldName).join(", ");
export const isProfile = (kind: string) => kind === "billing" || kind === "shipping";
export const usesBrowser = (operation: string) => operation === "login" || isProfile(operation);

export function grantOptions(operation: string) {
  if (operation === "login")
    return {
      action: "grant_login",
      save: "save_login_grant",
      label: "Allow sign-in",
      saveLabel: "Save and allow sign-in",
    } as const;

  if (isProfile(operation))
    return {
      action: "grant_profile",
      save: "save_profile_grant",
      label: "Allow form filling",
      saveLabel: "Save and allow form filling",
    } as const;

  return { action: "grant", save: "save_grant", label: "Allow access", saveLabel: "Save and allow access" } as const;
}

export function fieldsFor(kind: string) {
  if (kind === "login") return login;

  if (kind === "plausible") return plausible;

  return isProfile(kind) ? address : [];
}

function destination(value: string) {
  try {
    const url = new URL(value);

    if (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.hostname.includes(".") &&
      !url.hostname.endsWith(".") &&
      !/^[0-9.]+$/.test(url.hostname) &&
      !/[%\\]/.test(value) &&
      (value === url.href || value === url.origin)
    )
      return url;
  } catch {
    return;
  }
}

export function httpsSite(value: string) {
  const url = destination(value.trim());

  if (url?.pathname === "/") return url.origin;
}

export function validAccess(request: bots.VaultRequest) {
  const { operation, origin, fields } = request;
  const allowed = fieldsFor(operation);

  return (
    !!origin &&
    httpsSite(origin) === origin &&
    (operation !== "plausible" || origin === plausibleOrigin) &&
    fields.length > 0 &&
    new Set(fields).size === fields.length &&
    fields.every((field) => allowed.includes(field)) &&
    (isProfile(operation) || fields.length === allowed.length)
  );
}

export function checkout(request: bots.VaultRequest) {
  const url = destination(request.checkoutUrl);

  if (
    url?.origin === request.origin &&
    request.amount &&
    request.currency &&
    request.merchant &&
    request.method &&
    request.terms
  )
    return url.href;
}

export function matchesRequest(entry: bots.VaultEntry, request: bots.VaultRequest) {
  return (
    entry.origin === request.origin &&
    entry.kind === request.operation &&
    request.fields.every((field) => entry.fields.includes(field))
  );
}
