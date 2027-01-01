import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { linkIconHandler } from "../src/lib/server/link-icon.ts";
import { linkIconDomain } from "../src/lib/shared/link-icon.ts";

const icon = await readFile(new URL("../static/favicon-32.png", import.meta.url));

function imageRequest(site = "same-origin", destination = "image") {
  return new Request("https://canopy.example/api/link-icon/example.co.uk", {
    headers: {
      "sec-fetch-site": site,
      "sec-fetch-dest": destination,
      cookie: "session=do-not-forward",
      authorization: "Do not forward",
      referer: "https://canopy.example/threads/private",
    },
  });
}

const png = { "content-type": "image/png" };

test("message icons disclose only the ICANN registrable domain to the fixed provider", async () => {
  const calls: { url: URL; init: RequestInit }[] = [];

  const handle = linkIconHandler(async (url, init) => {
    calls.push({ url, init });

    return new Response(icon, { headers: { ...png, "set-cookie": "tracking=1" } });
  });

  const domain = linkIconDomain("https://private.docs.example.co.uk/private?secret=hidden#section");
  expect(domain).toBe("example.co.uk");
  expect(linkIconDomain("http://tenant.github.io/secret")).toBe("github.io");
  const responses = await Promise.all([handle(imageRequest(), domain!), handle(imageRequest(), domain!)]);
  await handle(imageRequest(), domain!);
  expect(calls).toHaveLength(1);
  const { url, init } = calls[0]!;
  expect(url.href).toBe(
    "https://t3.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&url=https%3A%2F%2Fexample.co.uk&size=32",
  );
  expect(init.credentials).toBe("omit");
  expect(init.redirect).toBe("error");
  expect(Object.fromEntries(new Headers(init.headers))).toEqual({ accept: "image/png" });

  for (const response of responses) {
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-security-policy")).toContain("sandbox");
    expect(response.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(Buffer.from(await response.arrayBuffer())).toEqual(icon);
  }
});

test("private, malformed and cross-site icon requests stop before any outgoing lookup", async () => {
  let calls = 0;

  const handle = linkIconHandler(async () => {
    calls++;

    return new Response(icon, { headers: png });
  });

  for (const href of [
    "file:///tmp/notes",
    "mailto:a@example.com",
    "https://me:password@example.com",
    "https://example.com:8443",
    "http://[::1]",
  ]) {
    expect(linkIconDomain(href)).toBeUndefined();
  }

  for (const host of [
    "localhost",
    "router.local",
    "internal.lan",
    "127.0.0.1",
    "10.0.0.1",
    "x.onion",
    "foo.home.arpa",
    "co.uk",
    "-bad.com",
    "bad..com",
    "a@b.com",
  ]) {
    expect(linkIconDomain("https://" + host)).toBeUndefined();
    expect((await handle(imageRequest(), host)).status).toBe(403);
  }

  expect((await handle(imageRequest(), "example.com/secret")).status).toBe(403);
  expect((await handle(imageRequest(), "alice.example.co.uk")).status).toBe(403);
  expect((await handle(imageRequest("cross-site"), "example.co.uk")).status).toBe(403);
  expect((await handle(imageRequest("same-origin", "document"), "example.co.uk")).status).toBe(403);
  expect(calls).toBe(0);
});

test("unsafe or malformed icons are never served, and a repeated miss stays local", async () => {
  const large = await new Bun.Image(icon).resize(65, 65).png().bytes();

  for (const response of [
    new Response(icon, { status: 302, headers: { ...png, location: "https://example.com" } }),
    new Response(icon, { headers: { "content-type": "image/svg+xml" } }),
    new Response('<svg onload="alert(1)"/>', { headers: png }),
    new Response(icon.subarray(0, -1), { headers: png }),
    new Response(Buffer.concat([icon, Buffer.from("<html>")]), { headers: png }),
    new Response(large, { headers: png }),
  ]) {
    let calls = 0;

    const handle = linkIconHandler(async () => {
      calls++;

      return response;
    });

    for (let i = 0; i < 2; i++) {
      const result = await handle(imageRequest(), "example.co.uk");
      expect(result.status).toBe(204);
      expect(result.body).toBeNull();
    }

    expect(calls).toBe(1);
  }
});

test("an oversized icon stream is cancelled even without a content length", async () => {
  let cancelled = false;

  const body = new ReadableStream(
    {
      start(controller) {
        controller.enqueue(new Uint8Array(16 * 1024));
        controller.enqueue(new Uint8Array(1));
      },
      pull(controller) {
        // A reader that missed the limit would read to the end without cancelling.
        controller.close();
      },
      cancel() {
        cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );

  const handle = linkIconHandler(async () => new Response(body, { headers: png }));

  expect((await handle(imageRequest(), "example.co.uk")).status).toBe(204);
  expect(cancelled).toBe(true);
});
