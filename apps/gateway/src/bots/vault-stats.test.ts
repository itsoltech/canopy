import { describe, expect, test } from "bun:test";
import { readPlausibleStats, validPlausibleValues } from "./vault-stats.ts";

const values = { api_key: "fixture_only-1", site_id: "www.example.test" };
const failure = "Could not read Plausible statistics.";
const signal = () => new AbortController().signal;

describe("vault Plausible stats boundary", () => {
  test.each(["7d", "30d"])("posts a fixed query and only releases the two counts for %s", async (period) => {
    let destination = "";
    let requestBody = "";
    let safeRequest = false;

    const result = await readPlausibleStats(
      { ...values, url: "https://other.invalid", metrics: "events", dimensions: "event:page" },
      period,
      signal(),
      async (url, init) => {
        destination = url;
        const headers = new Headers(init.headers);
        safeRequest =
          init.method === "POST" &&
          init.redirect === "error" &&
          init.credentials === "omit" &&
          headers.get("Authorization") === `Bearer ${values.api_key}` &&
          headers.get("Content-Type") === "application/json";
        requestBody = String(init.body);

        return Response.json({
          query: { site_id: values.site_id },
          meta: { warnings: [values.api_key] },
          period: "all",
          visitors: 100,
          pageviews: 200,
          results: [{ dimensions: [], metrics: [0, 42], debug: values.api_key }],
        });
      },
    );

    expect(destination).toBe("https://plausible.io/api/v2/query");
    expect(safeRequest).toBe(true);
    expect(JSON.parse(requestBody)).toEqual({
      site_id: values.site_id,
      metrics: ["visitors", "pageviews"],
      date_range: period,
    });
    expect(result).toEqual({ visitors: 0, pageviews: 42, period });
  });

  test("invalid vault fields and unsupported periods never reach the transport", async () => {
    let requests = 0;

    const transport = async () => {
      requests++;

      return Response.json({});
    };

    for (const invalid of [
      {},
      { ...values, api_key: "" },
      { ...values, api_key: "value\r\nX-Header: extra" },
      { ...values, api_key: "Bearer token" },
      { ...values, api_key: "x".repeat(1025) },
      ...[
        "https://example.test",
        "user@example.test",
        "site.test:443",
        "127.0.0.1",
        "localhost",
        "site.test/path",
        "*.example.test",
        "site..test",
        "-site.test",
        "site-.test",
        "x".repeat(64) + ".test",
      ].map((site_id) => ({ ...values, site_id })),
    ]) {
      expect(validPlausibleValues(invalid)).toBe(false);
      await expect(readPlausibleStats(invalid, "7d", signal(), transport)).rejects.toThrow(
        "Check the Plausible API key",
      );
    }

    await expect(readPlausibleStats(values, "all", signal(), transport)).rejects.toThrow("Choose 7d or 30d");
    expect(requests).toBe(0);
  });

  test("redirects, upstream failures and invalid metrics cannot leak vault fields", async () => {
    const echo = JSON.stringify(values);
    let redirectRequests = 0;

    const redirected = readPlausibleStats(values, "7d", signal(), async () => {
      redirectRequests++;

      return Response.redirect("https://other.invalid/collect", 307);
    });

    await expect(redirected).rejects.toThrow(failure);
    expect(redirectRequests).toBe(1);

    for (const transport of [
      async () => {
        throw new Error(echo);
      },
      async () => new Response(echo, { status: 401 }),
      async () => new Response(echo.slice(1)),
      async () => Response.json({ error: echo }),
      async () => Response.json({ results: [{ metrics: [1, 2] }, { metrics: [3, 4] }] }),
      async () => Response.json({ results: [{ metrics: [1, 2], dimensions: [echo] }] }),
      ...[[1], [1, 2, 3], [1, -2], [1.01, 2], [Number.MAX_SAFE_INTEGER + 1, 2], [1, "2"], [null, 2], [echo, 2]].map(
        (metrics) => async () => Response.json({ results: [{ metrics }] }),
      ),
    ]) {
      const error = await readPlausibleStats(values, "30d", signal(), transport).catch((cause: Error) => cause);

      expect(error).toBeInstanceOf(Error);

      if (error instanceof Error) {
        expect(error.message).toBe(failure);
        expect(error.cause).toBeUndefined();
      }
    }
  });

  test("cancels a chunked body over the limit even when its declared size is small", async () => {
    let cancelled = false;

    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const chunk = new Uint8Array(10_000).fill(32);
        controller.enqueue(chunk);
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });

    await expect(
      readPlausibleStats(
        values,
        "7d",
        signal(),
        async () => new Response(body, { headers: { "content-length": "10" } }),
      ),
    ).rejects.toThrow(failure);
    expect(cancelled).toBe(true);
  });

  test("aborting a stalled response stops the read and hides the abort reason", async () => {
    const abort = new AbortController();
    const reading = Promise.withResolvers<void>();
    let cancelled = false;

    const pending = readPlausibleStats(
      values,
      "7d",
      abort.signal,
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            pull() {
              reading.resolve();
            },
            cancel() {
              cancelled = true;
            },
          }),
        ),
    );

    await reading.promise;
    abort.abort(new Error(values.api_key));
    await expect(pending).rejects.toThrow(failure);
    expect(cancelled).toBe(true);
  });
});
