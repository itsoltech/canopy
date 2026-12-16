import { paymentReceipt } from "./receipt-scope.ts";
import { isIP } from "node:net";
import { Match, Schema } from "effect";
import type { bots } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import { Invalid } from "../store/errors.ts";
import { requiredString } from "./json.ts";
import { validPlausibleValues } from "./vault-stats.ts";

export const profileFields = [
  "full_name",
  "company",
  "tax_id",
  "address",
  "city",
  "postal_code",
  "country",
  "email",
  "phone",
];

export const vaultOperations = ["login", "billing", "shipping", "plausible"];
export const plausibleOrigin = "https://plausible.io";

export function vaultText(text: string, max = 120) {
  if (!text.trim() || text.length > max || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text))
    throw new Invalid("Use a short, single-line description without private information.");

  return text.trim();
}

function destination(text: string, checkout = false) {
  const url = URL.parse(text);

  if (
    !url ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !url.hostname.includes(".") ||
    url.hostname.endsWith(".") ||
    isIP(url.hostname) ||
    (!checkout && url.pathname !== "/") ||
    text.length > 2048 ||
    (text !== url.href && text !== url.origin) ||
    /[%\\]/u.test(text)
  )
    throw new Invalid(
      checkout
        ? "Use a public HTTPS checkout address without credentials, parameters or fragments."
        : "Enter the HTTPS site address without a path, credentials or parameters.",
    );

  return url;
}

export function vaultScope(origin: string, operation: string, requested: readonly string[]) {
  const site = destination(origin).origin;
  const fields = [...new Set(requested)].sort();

  const allowed = Match.value(operation).pipe(
    Match.when("login", () => ["password", "username"]),
    Match.when("plausible", () => ["api_key", "site_id"]),
    Match.orElse(() => profileFields),
  );

  if (
    !vaultOperations.includes(operation) ||
    !fields.length ||
    fields.length !== requested.length ||
    fields.some((f) => !allowed.includes(f)) ||
    (allowed !== profileFields && fields.length !== allowed.length)
  )
    throw new Invalid("Select the fields required for this vault operation.");

  if (operation === "plausible" && site !== plausibleOrigin)
    throw new Invalid("Use https://plausible.io for Plausible Analytics.");

  return { origin: site, operation, fields };
}

export function entryInput(input: bots.UpdatePersonalVaultRequest) {
  const scope = vaultScope(input.origin, input.kind, Object.keys(input.values));
  const name = vaultText(input.name, 80);

  if (
    Object.values(input.values).some((value) => !value.trim() || value.includes("\0") || value.length > 2048) ||
    (input.kind === "plausible" && !validPlausibleValues(input.values))
  )
    throw new Invalid("Check the vault fields and try again.");

  return { ...scope, name };
}

export const vaultDetails = Schema.Struct({
  purpose: Schema.String,
  receiptAccountId: Schema.optionalKey(Schema.String),
  orderReference: Schema.optionalKey(Schema.String),
  merchant: Schema.String,
  amount: Schema.String,
  currency: Schema.String,
  terms: Schema.String,
  method: Schema.String,
  checkoutUrl: Schema.String,
});

export interface VaultPlan {
  origin: string;
  operation: string;
  fields: string[];
  details: typeof vaultDetails.Type;
}

export function grantPlan(origin: string, operation: string, fields: readonly string[], purpose: string): VaultPlan {
  return {
    ...vaultScope(origin, operation, fields),
    details: {
      purpose: vaultText(purpose, 240),
      merchant: "",
      amount: "",
      currency: "",
      terms: "",
      method: "",
      checkoutUrl: "",
    },
  };
}

export function paymentPlan(args: JsonObject): VaultPlan {
  const checkout = destination(requiredString(args, "checkout_url", 2048), true);
  const amount = requiredString(args, "amount", 14);
  const currency = requiredString(args, "currency", 3);

  if (!/^(?:0|[1-9]\d{0,9})(?:\.\d{1,3})?$/.test(amount) || Number(amount) <= 0 || !/^[A-Z]{3}$/.test(currency))
    throw new Invalid("Provide the full positive amount and a three-letter currency code.");
  const text = (key: string, max: number) => vaultText(requiredString(args, key, max), max);
  const method = text("method", 60);

  if (/(?:\d[ -]*){12}/.test(method)) throw new Invalid("Use a payment method label without card details.");

  return {
    origin: checkout.origin,
    operation: "payment",
    fields: [],
    details: {
      purpose: text("purpose", 240),
      merchant: text("merchant", 120),
      amount,
      currency,
      terms: text("terms", 400),
      method,
      checkoutUrl: checkout.href,
      ...paymentReceipt(args),
    },
  };
}
