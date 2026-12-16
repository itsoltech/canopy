import { Schema } from "effect";
import { Invalid } from "../store/errors.ts";

const endpoint = "https://plausible.io/api/v2/query";
const maxBytes = 16 * 1024;

type VaultValues = Readonly<Record<string, string>>;

const validCredentials = Schema.is(
  Schema.Struct({
    api_key: Schema.String.check(Schema.isMaxLength(1024), Schema.isPattern(/^[a-z0-9._~+/-]+=*$/i)),
    site_id: Schema.String.check(
      Schema.isMaxLength(253),
      Schema.isPattern(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,58}[a-z0-9])$/i),
    ),
  }),
);

export function validPlausibleValues(values: VaultValues): boolean {
  return validCredentials(values);
}

// The ungrouped query has one result row. Metrics follow the order in the request.
const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const decodeStats = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      results: Schema.Tuple([
        Schema.Struct({
          metrics: Schema.Tuple([count, count]),
          dimensions: Schema.optionalKey(Schema.Tuple([])),
        }),
      ]),
    }),
  ),
);

async function readMetrics(response: Response, signal: AbortSignal) {
  const reader = response.body?.getReader();

  if (!reader) throw new Error("Missing stats response");

  const cancel = () => {
    // The stream may already have closed or failed when the request is aborted.
    void reader.cancel().catch(() => {});
  };

  signal.addEventListener("abort", cancel, { once: true });

  try {
    if (response.status !== 200 || response.redirected) throw new Error("Stats request failed");
    const buffer = new Uint8Array(maxBytes);
    let offset = 0;

    for (;;) {
      signal.throwIfAborted();
      const chunk = await reader.read();

      if (chunk.done) break;

      if (offset + chunk.value.byteLength > maxBytes) throw new Error("Stats response too large");
      buffer.set(chunk.value, offset);
      offset += chunk.value.byteLength;
    }

    signal.throwIfAborted();
    const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, offset));

    return decodeStats(text).results[0].metrics;
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

/** Only the gateway supplies the transport. Vault fields and bot arguments cannot set the destination. */
export async function readPlausibleStats(
  values: VaultValues,
  period: string,
  signal: AbortSignal,
  fetchForTests: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Promise<{ visitors: number; pageviews: number; period: string }> {
  if (period !== "7d" && period !== "30d") throw new Invalid("Choose 7d or 30d for Plausible statistics.");

  if (!validPlausibleValues(values)) throw new Invalid("Check the Plausible API key and site domain in the vault.");
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);

  try {
    deadline.throwIfAborted();

    const response = await fetchForTests(endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${values["api_key"]}`, "Content-Type": "application/json" },
      redirect: "error",
      credentials: "omit",
      signal: deadline,
      body: JSON.stringify({ site_id: values["site_id"], metrics: ["visitors", "pageviews"], date_range: period }),
    });

    const [visitors, pageviews] = await readMetrics(response, deadline);

    return { visitors, pageviews, period };
  } catch {
    // Upstream errors, abort reasons and schema diagnostics may echo either vault field.
    throw new Invalid("Could not read Plausible statistics.");
  }
}
