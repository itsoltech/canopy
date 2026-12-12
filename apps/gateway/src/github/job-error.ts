import { objectsOf, str } from "@canopy/domain/json";
import { Schema } from "effect";
import { GitHubHttpFailure } from "./http-failure.ts";
import { redactJobOutput } from "./log-http.ts";
import type { ReadScope } from "./read-scope.ts";
import { reconnect } from "./records.ts";

const excerpt = Schema.Struct({ firstError: Schema.String, truncated: Schema.Boolean });
const annotationLimit = 100;
const lineLimit = 512;

const timestamp = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z\s+/;
const marker = /^(?:##\[error\]|::error(?: [^:]*)?::)\s*/i;
const diagnostic = /^(?:[\w.]*error|[\w.]*exception|fatal(?: error)?|panic|failure)(?:\s*\[\w+\]|\s+[a-z]+\d+)?:\s*\S/i;
const compiler = /^.{1,512}(?::\d+(?::\d+)?|\(\d+,\d+\)):?(?: -)?\s+(?:fatal )?error(?: [a-z]+\d+)?:\s*\S/i;
const testFailure = /^(?:\(fail\)|--- FAIL:|FAIL(?:ED)?|\[ERROR\]|npm (?:ERR!|error))\s+\S/;

const exitStatus =
  /^(?:the )?(?:process|script|command|task)(?: ["'][^"']*["'])? (?:completed|failed|exited)(?: with (?:exit )?(?:code|status)[: ]+-?\d+)?\.?$/i;

/** GitHub often reports only the runner's final exit code. Keep looking for the diagnostic. */
function useful(line: string) {
  const message = line.replace(/^error:\s*/i, "");

  return (
    /\p{L}/u.test(message) &&
    !exitStatus.test(message) &&
    !/^(?:error|fail(?:ed|ure)?|exit code[: ]+-?\d+|the operation was cancel(?:l)?ed)[.!]?$/i.test(message)
  );
}

function firstError(text: string, annotation: boolean) {
  for (const raw of text.split("\n")) {
    const line = raw.trim().replace(timestamp, "");
    const message = line.replace(marker, "");

    if (!annotation && line === message && !diagnostic.test(line) && !testFailure.test(line) && !compiler.test(line))
      continue;

    if (useful(message))
      return { firstError: message.slice(0, lineLimit).toWellFormed(), truncated: message.length > lineLimit };
  }

  return { firstError: "", truncated: false };
}

export function logError(log: { text: string; truncated: boolean }) {
  const result = firstError(log.text, false);

  return { ...result, errorSource: result.firstError ? "log" : "none", truncated: log.truncated || result.truncated };
}

/** Only accept the API link from the verified job. Never follow it or a pagination URL. */
export async function jobAnnotation(scope: ReadScope, url: string, checkFence: () => void) {
  const { pr, prs, row, request, head } = scope;

  const match =
    /^https:\/\/api\.github\.com\/repos\/([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)\/check-runs\/([1-9]\d{0,15})$/.exec(url);

  const checkId = match?.[2];

  if (!checkId || match?.[1]?.toLowerCase() !== pr.repository_name.toLowerCase()) return;

  try {
    const result = await prs.client.read(
      row.id,
      {
        // Share the log quota and retention without matching the full-log citation key.
        key: `logs:${pr.repository_id}:annotation:${pr.number}:${head}:${request.runId}:${request.runAttempt}:${request.resourceId}:${checkId}`,
        path: `${scope.root}/check-runs/${checkId}/annotations?per_page=${annotationLimit}`,
        ttl: 3_600_000,
        repoScope: scope.repoScope,
        authorize: scope.validateAccess,
        checkFence,
        project: async (value, headers) => {
          const access = await prs.accounts.access.token(row.id);

          if (access.row.revision !== row.revision) throw reconnect();
          const secrets = [access.token, ...(access.secrets ?? [])];
          const items = objectsOf(value["items"]);

          for (const item of items.slice(0, annotationLimit)) {
            if (item["annotation_level"] !== "failure") continue;
            const message = redactJobOutput(str(item["message"]), secrets);
            const error = firstError(message, true);

            if (error.firstError) return error;
          }

          return {
            firstError: "",
            truncated: items.length > annotationLimit || /rel="next"/.test(headers.get("link") ?? ""),
          };
        },
      },
      request.refresh,
    );

    return Schema.decodeUnknownSync(excerpt)(result.payload);
  } catch (cause) {
    // Checks is optional. A denial invalidates the repository, and a rate limit applies to Actions too.
    if (!(cause instanceof GitHubHttpFailure) || [401, 403, 404, 429].includes(cause.status) || cause.retryAt)
      throw cause;

    return undefined;
  }
}
