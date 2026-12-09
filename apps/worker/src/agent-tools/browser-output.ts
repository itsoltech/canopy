import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { redactToolOutput } from "../providers/secret-tool-output.ts";
import { redactSecretText, secretPatterns } from "../runtime/project-secret-guard.ts";
import type { BlockedRequest } from "./browser-leak-guard.ts";

/** Mask values entered from project logins in a browser result: a snapshot or eval can read them back. */
export function maskBrowserResult(
  result: CallToolResult | undefined,
  values: readonly string[],
  blocked: readonly BlockedRequest[],
): CallToolResult | undefined {
  if (!result || (!values.length && !blocked.length)) return result;
  const patterns = secretPatterns(values);
  const redact = (text: string) => redactSecretText(text, patterns);

  const content = result.content.map((block) => {
    const meta = maskRecord(block._meta, redact);
    const safe = meta ? { ...block, _meta: meta } : block;

    if (safe.type === "text") return { ...safe, text: redact(safe.text) };

    if (safe.type === "resource_link")
      return {
        ...safe,
        uri: redact(safe.uri),
        name: redact(safe.name),
        ...(safe.title && { title: redact(safe.title) }),
        ...(safe.description && { description: redact(safe.description) }),
      };

    if (safe.type === "resource") {
      const { resource } = safe;

      return {
        ...safe,
        resource: {
          ...resource,
          uri: redact(resource.uri),
          ...("text" in resource ? { text: redact(resource.text) } : { blob: redact(resource.blob) }),
        },
      };
    }

    return safe;
  });

  const structured = maskRecord(result.structuredContent, redact);
  const meta = maskRecord(result._meta, redact);

  // A request can carry the value in its host name, so the notice is masked too.
  const notices = blocked.map(({ login, origin }) => ({
    type: "text" as const,
    text: redact(
      `Canopy blocked a request to ${origin} that carried login ${login}. A login's values may only be sent to its websites.`,
    ),
  }));

  return {
    ...result,
    content: [...content, ...notices],
    ...(structured && { structuredContent: structured }),
    ...(meta && { _meta: meta }),
  };
}

const record = z.record(z.string(), z.json());

function maskRecord(value: CallToolResult["structuredContent"], redact: (text: string) => string) {
  if (!value) return undefined;
  const parsed = record.safeParse(value);

  return parsed.success ? record.parse(redactToolOutput(parsed.data, redact)) : {};
}
