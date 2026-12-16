import { grantPlan, paymentPlan, profileFields, vaultOperations, type VaultPlan } from "../vault-input.ts";
import { define, object, str, type ToolContext } from "./shared.ts";

function propose({ host, turn, call }: ToolContext, plan: VaultPlan) {
  return host.bots.run((s) => s.action(turn, call, s.proposeVault(host.userId, turn, plan), host.userId));
}

export const vaultTools = [
  define(
    "list_vault_grants",
    "Check this bot's current permissions for exact sites and operations. No private values. A grant is not proof of sign-in, submission or payment.",
    object({}),
    "Checking vault access",
    ({ host, turn }) => host.bots.run((s) => s.botVaultGrants(host.userId, turn)),
    "read",
  ),
  define(
    "request_vault_access",
    "Show a private vault card only for the owner's requested bot and HTTPS site. No secret values in chat or arguments. For Plausible Analytics use https://plausible.io with site_id and api_key. For login use username and password. Only browser_login grants allow managed sign-in. Only browser_profile grants allow filling billing or shipping forms for owner review. When awaiting_owner, point to the card and end the turn. Canopy resumes current requests after a decision.",
    object(
      {
        origin: str,
        operation: { type: "string", enum: vaultOperations },
        fields: {
          type: "array",
          items: { type: "string", enum: [...profileFields, "username", "password", "api_key", "site_id"] },
          maxItems: 9,
        },
        purpose: str,
      },
      ["origin", "operation", "fields", "purpose"],
    ),
    "Preparing vault access",
    (ctx) =>
      propose(
        ctx,
        grantPlan(ctx.string("origin"), ctx.string("operation"), ctx.list("fields") ?? [], ctx.string("purpose")),
      ),
  ),
  define(
    "request_payment",
    "Show one checkout summary only when the owner requested a purchase and the link works independently of the current browser session. For a live cart or sign-in, delegate to a Canopy Browser thread and have it show the merchant, full total and terms before requesting handoff. Only the owner pays directly at the seller or bank. Never submit a payment yourself. Use verified merchant, order (purpose), total including fees (decimal string), currency (ISO code), method label, terms including recurring fees and a public HTTPS checkout URL without tokens, query or fragment. No private data. If anything is missing, ask. End the turn after showing the card. For verification supply both receipt_account_id from list_connectors for the owner-named service and order_reference exactly from their private message. Owner reports alone are unverified.",
    object(
      {
        receipt_account_id: str,
        order_reference: str,
        checkout_url: str,
        purpose: str,
        merchant: str,
        amount: str,
        currency: str,
        method: str,
        terms: str,
      },
      ["checkout_url", "purpose", "merchant", "amount", "currency", "method", "terms"],
    ),
    "Preparing payment details",
    (ctx) => propose(ctx, paymentPlan(ctx.args)),
  ),
  define(
    "read_site_stats",
    "Read visitors and page views for the site saved by the owner in a Plausible vault grant. Use a current grant_id from list_vault_grants. If several grants match, ask which to use. Never request an API key in chat.",
    object({ grant_id: str, period: { type: "string", enum: ["7d", "30d"] } }, ["grant_id", "period"]),
    "Reading Plausible statistics",
    ({ host, turn, string }) =>
      host.bots.run((s) => s.siteStats(host.userId, turn, string("grant_id", 100), string("period"))),
    "read",
  ),
];
