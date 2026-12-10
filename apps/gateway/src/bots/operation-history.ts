import { createHash } from "node:crypto";

export function operationHistoryKey(text: string) {
  return text ? `/operations/${createHash("sha256").update(text).digest("hex")}` : "";
}
