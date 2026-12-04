import { createHash } from "node:crypto";

/** Old workers used the literal package prefix for resource arbitration. A digest preserves group equality. */
export function publicCliResource(resource: string) {
  const match = /^(prefix|file|uv):(.+)$/.exec(resource);

  if (!match?.[2] || /^[a-f0-9]{64}$/.test(match[2])) return resource;

  return `${match[1]}:${createHash("sha256").update(match[2]).digest("hex")}`;
}
