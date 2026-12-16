import { isDeepStrictEqual } from "node:util";
import { Invalid } from "../../store/errors.ts";
import { readReceipt, unverified } from "../receipt-provider.ts";
import { define, object, str, type ToolContext } from "./shared.ts";

async function verify({ host, turn, call }: ToolContext) {
  const authorize = (outcome?: string) => host.bots.run((s) => s.receiptPlan(host.userId, turn, call, outcome));
  const plan = await authorize();

  if (!plan) return { ...unverified("self_reported"), owner_reported: true };

  // No transaction spans network I/O. Recheck the lease, issuer and grant after discovery
  // and once more before the result is disclosed, including when a response was delayed.
  const current = async (outcome?: string) => {
    if (!isDeepStrictEqual(plan, await authorize(outcome))) throw new Invalid("Receipt access changed.");
  };

  const result = await readReceipt(plan.server, plan.query, current);
  await current(result.status);

  return {
    ...result,
    kind: plan.query.kind,
    reference: plan.query.reference,
    account_id: plan.server.id,
    ...(plan.query.kind === "payment" && { owner_reported: true }),
  };
}

export const receiptTools = [
  define(
    "verify_payment",
    "Read the provider receipt for a reported payment using the original request_payment card ID. Only verified:true confirms payment. A report, missing or conflicting evidence, duplicates and pending results are not confirmation. Never initiate or retry payment.",
    object({ request_id: str }, ["request_id"]),
    "Checking payment receipt",
    verify,
    "read",
  ),
  define(
    "verify_booking",
    "Read an existing booking from one authenticated receipt connector. Use list_connectors for the exact account the owner named in quotes or by ID. Use the exact public booking reference from the owner's private message. Only verified:true confirms it. Never make or retry a booking.",
    object({ account_id: str, reference: str }, ["account_id", "reference"]),
    "Checking booking receipt",
    verify,
    "read",
  ),
];
