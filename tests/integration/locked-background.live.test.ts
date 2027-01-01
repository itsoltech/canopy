import { expect, test } from "bun:test";
import { tempDirs } from "@canopy/testing";
import { macSessionReader } from "../../apps/worker/src/agent-tools/mac-session.ts";
import { openBackgroundBrowser } from "./support/background-browser.ts";
import { eventually } from "./support/gateway.ts";
import { backgroundGateway } from "./support/background-gateway.ts";

const temporary = tempDirs();
const live = process.env["CANOPY_LIVE"] === "1" && process.env["CANOPY_LIVE_BACKGROUND"] === "1";
const lockedMac = process.env["CANOPY_LIVE_LOCKED_MAC"] === "1";
const simulateLock = !lockedMac && process.env["CANOPY_LIVE_SIMULATE_MAC_LOCK"] === "1";

function localSite() {
  const id = crypto.randomUUID();
  let writes = 0;
  let reads = 0;
  let headless = true;

  const site = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url);

      if (pathname === "/registry") return Response.json({ latest: "0.0.0", version: "0.0.0" });

      if (pathname !== "/" + id) return new Response(null, { status: 404 });

      // Observe Chrome on the wire as well as the mode selected by the worker.
      headless &&= /\bHeadlessChrome\//.test(request.headers.get("user-agent") ?? "");

      if (request.method === "POST") writes++;
      else if (request.method === "GET") reads++;
      else return new Response(null, { status: 405 });

      return new Response(
        writes
          ? "<title>Applied</title>"
          : '<title>Pending</title><form method="post"><button id="save">Save</button></form>',
        {
          headers: {
            "Content-Type": "text/html",
            "Cache-Control": "no-store",
            "Content-Security-Policy": "default-src 'none'; form-action 'self'; base-uri 'none'",
          },
        },
      );
    },
  });

  return {
    registry: new URL("registry", site.url).href,
    url: new URL(id, site.url).href,
    counts: () => ({ writes, reads }),
    headless: () => headless,
    close: () => site.stop(true),
  };
}

// The ordinary cross-platform run makes no claim about the state of a physical Mac.
async function monitorLock() {
  if (!lockedMac) return { verify: () => {}, close: () => {} };
  const read = macSessionReader();

  if (!read) throw new Error("The locked Mac test requires macOS");
  const until = performance.now() + 120_000;

  while (read() !== "locked" && performance.now() < until) await Bun.sleep(200);
  expect(read()).toBe("locked");
  let continuous = true;

  const timer = setInterval(() => {
    if (read() !== "locked") continuous = false;
  }, 100);

  return {
    verify() {
      expect(read()).toBe("locked");
      expect(continuous).toBe(true);
    },
    close: () => clearInterval(timer),
  };
}

test.skipIf(!live)(
  "a background browser saves with a gateway grant and loses access after revocation",
  async () => {
    await using cleanup = new AsyncDisposableStack();
    const site = localSite();
    cleanup.defer(site.close);
    const gateway = await backgroundGateway(site.registry);
    cleanup.defer(gateway.close);

    const open = () =>
      openBackgroundBrowser({
        dir: temporary("ab-"),
        threadId: gateway.threadId,
        url: site.url,
        callTool: gateway.callTool,
        turnId: gateway.turnId,
        simulateLock,
      });

    const session = await monitorLock();
    cleanup.defer(session.close);

    const browser = await open();
    cleanup.defer(browser.close);
    const showWindow = lockedMac || simulateLock;
    await gateway.start(browser.report, showWindow);
    const spec = gateway.spec();
    expect(Boolean(spec.agentToolDefaults?.browser?.showWindow)).toBe(showWindow);
    await browser.connect(spec);
    session.verify();
    expect(await browser.inspect()).toBe("pending");
    expect(browser.mode).toBe("headless");
    session.verify();
    await browser.apply();
    expect(
      await eventually(
        async () => site.counts().writes,
        (writes) => writes > 0,
      ),
    ).toBe(1);
    session.verify();
    await browser.close();

    // Read the result in a new browser instance so the original page cannot supply a stale value.
    const before = site.counts();
    const fresh = await open();
    cleanup.defer(fresh.close);
    await fresh.connect(spec);
    expect(await fresh.inspect()).toBe("applied");
    expect(fresh.mode).toBe("headless");
    expect(site.counts().reads).toBeGreaterThan(before.reads);
    expect(site.counts().writes).toBe(1);
    expect(gateway.calls.filter((name) => name === "agent_browser_click")).toHaveLength(1);
    expect(site.headless()).toBe(true);
    session.verify();

    await gateway.enable(false);
    const counts = site.counts();
    const completed = gateway.calls.length;
    expect(await fresh.inspect()).toBe("unknown");
    expect(gateway.refused).toEqual(["agent_browser_open"]);
    expect(site.counts()).toEqual(counts);
    expect(gateway.calls).toHaveLength(completed);
    session.verify();
  },
  lockedMac ? 230_000 : 100_000,
);
