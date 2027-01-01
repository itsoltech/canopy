import type { bots } from "@canopy/contracts";
import { fieldList, fieldsFor, kinds } from "./vault.ts";

export const actionOptions = [
  { value: "", label: "All actions" },
  { value: "save", label: "Save entry", outcome: "saved" },
  { value: "granted", label: "Grant access", outcome: "granted" },
  { value: "declined", label: "Decline request", outcome: "declined" },
  { value: "reported", label: "Payment report" },
  { value: "revoke", label: "Revoke access", outcome: "revoked" },
  { value: "delete", label: "Delete entry", outcome: "deleted" },
  { value: "read_site_stats", label: "Read site statistics", outcome: "read" },
  { value: "browser_login", label: "Sign-in" },
  { value: "browser_fill", label: "Form filling" },
  { value: "browser_restore", label: "Session restore" },
];

const results = new Map([
  ["saved", "Entry saved"],
  ["granted", "Access granted"],
  ["declined", "Request declined"],
  ["reported", "You reported the payment. Canopy can’t verify it with your bank."],
  ["revoked", "Access revoked"],
  ["deleted", "Entry deleted"],
  ["read", "Statistics read"],
  ["released", "Canopy sent data to the browser."],
]);

export function activityDetails(item: bots.VaultActivity) {
  const action = actionOptions.find((option) => option.value && option.value === item.action);
  const result = results.get(item.result) ?? "Result unavailable";
  const combined = action?.outcome === item.result;
  const operation = kinds.find((option) => option.value === item.operation)?.label;
  const allowed = fieldsFor(item.operation);
  const fields = item.fields.filter((key) => allowed.includes(key));
  const unknown = fields.length !== item.fields.length;

  return {
    heading: combined ? result : (action?.label ?? "Unknown action"),
    operation: item.operation === "payment" ? "Payment" : (operation ?? "Unknown type"),
    fields: [fieldList(fields), unknown && "Unknown field"].filter(Boolean).join(", ") || "None recorded",
    result: combined ? undefined : result,
  };
}

export function filterActivity(activity: bots.VaultActivity[], query: string, action: string) {
  const terms = query.trim().toLowerCase().split(/\s+/);

  return activity.filter((item) => {
    if (action && item.action !== action) return false;
    const metadata = [item.botName, item.botId, item.origin, item.purpose, item.taskId].join(" ").toLowerCase();

    return terms.every((term) => metadata.includes(term));
  });
}
