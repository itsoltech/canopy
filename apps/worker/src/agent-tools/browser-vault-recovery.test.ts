import "reflect-metadata";
import { expect, test } from "bun:test";
import { AgentTool } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { generateIdentity } from "@canopy/transport/computer-identity";
import { z } from "zod";
import { bindAutomationCall } from "../agent-tools-mcp/policy.ts";
import type { AutomationCall, AutomationContext } from "../agent-tools-mcp/session-policy.ts";
import { AutomationStdio } from "../agent-tools-mcp/stdio.ts";
import { BrowserHandoffs } from "./browser-handoff.ts";
import { forgetSessionLogins, type BrowserLoginAccess } from "./browser-logins.ts";
import { BrowserMcp } from "./browser-mcp.ts";
import { browserCommand } from "./browser-session.ts";
import { vaultRestore } from "./browser-vault-recovery.ts";

const temp = tempDirs();
const live = process.env["CANOPY_LIVE"] === "1";
const signal = () => AbortSignal.timeout(20_000);
const success = z.object({ success: z.literal(true) });
const login = crypto.randomUUID();

const form = `<!doctype html><title>Login</title>
  <form method="post" action="/session">
    <label>User name<input name="username" autocomplete="username"></label>
    <label>Password<input type="password" name="password" autocomplete="current-password"></label>
    <button>Sign in</button>
  </form>`;

async function website() {
  const identity = await generateIdentity();
  const state = { posts: 0, stale: false, rejected: false, actions: 0 };

  const site = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    tls: { cert: identity.certificate, key: identity.privateKey },
    fetch(request) {
      const path = new URL(request.url).pathname;
      const headers = { "Content-Type": "text/html" };

      if (path === "/signin" || path === "/signin/other") {
        state.stale ||= request.headers.has("cookie");

        return new Response(form, { headers });
      }

      if (path === "/draft") {
        state.actions++;

        return new Response("<h1>Draft</h1>", { headers });
      }

      if (path !== "/session" || request.method !== "POST") return new Response(null, { status: 404 });
      state.posts++;

      if (state.rejected) return new Response(form, { headers });

      return new Response(
        `<h1>Inbox</h1><p>RiverSample TulipExample</p><a href="/draft">Read draft</a>
        <button type="button" onclick="document.body.innerHTML='<input type=password value=sample>'">Show settings</button>`,
        { headers: { ...headers, "Set-Cookie": "old=1; Path=/; Secure" } },
      );
    },
  });

  return {
    state,
    origin: site.url.origin,
    stop: () => site.stop(true),
    pin: Buffer.from(identity.nodeId, "hex").toString("base64"),
  };
}

async function fixture() {
  const cli = process.env["CANOPY_LIVE_BROWSER"] || Bun.which("agent-browser");

  if (!cli) throw new Error("Set CANOPY_LIVE_BROWSER to the pinned agent-browser executable");
  const home = temp("cp-vr-");
  const site = await website();
  const url = site.origin + "/signin";
  const session = crypto.randomUUID().slice(0, 6);
  const scope = { session, tool: AgentTool.BROWSER };

  const env = {
    HOME: home,
    PATH: process.env["PATH"] ?? "",
    TMPDIR: process.env["TMPDIR"] ?? home,
    AGENT_BROWSER_SOCKET_DIR: home,
    ...(process.env["AGENT_BROWSER_EXECUTABLE_PATH"] && {
      AGENT_BROWSER_EXECUTABLE_PATH: process.env["AGENT_BROWSER_EXECUTABLE_PATH"],
    }),
    AGENT_BROWSER_ARGS: [
      process.env["AGENT_BROWSER_ARGS"],
      "--disable-background-networking",
      "--proxy-server=http://127.0.0.1:0",
      "--ignore-certificate-errors-spki-list=" + site.pin,
    ]
      .filter(Boolean)
      .join(","),
  };

  const command = browserCommand(cli, env, session);

  const run = async (...args: string[]) => {
    if (!success.safeParse(await command(args, signal())).success)
      throw new Error("Synthetic browser could not " + args[0]);
  };

  let handoffs = new BrowserHandoffs(home);
  let leases = 0;
  let revoked = false;

  const context: AutomationContext = {
    async leaseLogin(name, origin) {
      leases++;

      if (
        revoked ||
        name !== login ||
        origin !== site.origin ||
        !handoffs.paused(session) ||
        new BrowserHandoffs(home).recoverable(session)
      )
        return { ok: false, message: "Denied" };

      return { ok: true, requestId: "request", turnId: "turn" };
    },
  };

  const access: BrowserLoginAccess = {
    read: () =>
      JSON.stringify({
        name: login,
        username: "RiverSample",
        password: "TulipExample",
        hide_username: true,
        websites: [site.origin],
      }),
    remember() {},
    forget() {},
  };

  const start = () =>
    new AutomationStdio(
      {
        name: "agent_browser",
        command: cli,
        args: ["--session", session, "mcp", "--tools", "core,tabs"],
        scope,
        env: { AGENT_BROWSER_SESSION: session },
        managed: new BrowserMcp(cli, env, session, handoffs, undefined, access, false, true),
      },
      env,
    );

  let stdio = start();

  const call = async (name: string, args: AutomationCall["arguments"] = {}, denied = false) => {
    const operation = bindAutomationCall({ name: "agent_browser_" + name, arguments: args }, scope);
    const result = await stdio.call(operation, signal(), context);

    if (!result || !!result.isError !== denied) throw new Error("Unexpected " + name + " result");
    expect(/RiverSample|TulipExample/i.test(JSON.stringify(result))).toBe(false);

    return result.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
  };

  return {
    state: site.state,
    url,
    run,
    call,
    leases: () => leases,
    revoke: () => {
      revoked = true;
    },
    async signIn() {
      await call("open", { url });
      await call("vault_sign_in", { login });
    },
    restore: (denied = false) => call("vault_restore", { login, url }, denied),
    async restart() {
      await stdio.close();
      handoffs.close();
      forgetSessionLogins(session);
      handoffs = new BrowserHandoffs(home);
      stdio = start();
    },
    async [Symbol.asyncDispose]() {
      try {
        await stdio.close();
        await command(["close"], signal());
      } finally {
        handoffs.close();
        forgetSessionLogins(session);
        await site.stop();
      }
    },
  };
}

test.skipIf(!live)(
  "a restarted worker discards the old profile, signs in once and never repeats the previous action",
  async () => {
    await using f = await fixture();
    await f.signIn();
    const selector = (await f.call("snapshot")).match(/(@e\d+).*Read draft/)?.[1];

    if (!selector) throw new Error("Expected draft link");
    await f.call("click", { selector });
    expect(f.state.actions).toBe(1);
    await f.restart();
    expect(await f.call("snapshot", {}, true)).toContain("agent_browser_vault_restore");
    await f.call("vault_restore", { login: crypto.randomUUID(), url: f.url }, true);
    await f.call("vault_restore", { login, url: f.url + "/other" }, true);
    expect(f.leases()).toBe(1);
    await f.restore();
    await f.restore(true);
    expect(f.state.posts).toBe(2);
    expect(f.state.stale).toBe(false);
    expect(f.state.actions).toBe(1);
    expect(await f.call("snapshot")).toContain("[private]");
    await f.call("click", { selector }, true);
  },
  40_000,
);

test.skipIf(!live)(
  "a lost Chrome or a verified expired form can be replaced, a healthy browser cannot",
  async () => {
    await using f = await fixture();
    await f.signIn();
    await f.restore(true);
    expect(await f.call("snapshot")).toContain("Inbox");
    await f.run("close");
    await f.restore();
    expect(f.state.posts).toBe(2);
    expect(f.state.stale).toBe(false);
    await f.run("open", f.url + "/other");
    await f.restore(true);
    expect(f.leases()).toBe(2);
    await f.run("open", f.url);
    expect(f.state.stale).toBe(true);
    f.state.stale = false;
    await f.restore();
    expect(f.state.stale).toBe(false);
    expect(f.state.posts).toBe(3);
    expect(await f.call("snapshot")).toContain("Inbox");
  },
  40_000,
);

test.skipIf(!live)(
  "a failed restore consumes recovery across another restart",
  async () => {
    await using f = await fixture();
    await f.signIn();
    await f.run("close");
    f.state.rejected = true;
    await f.restore(true);
    expect(f.state.posts).toBe(2);
    await f.restart();
    f.state.rejected = false;
    await f.restore(true);
    expect(f.leases()).toBe(2);
    expect(f.state.posts).toBe(2);
  },
  40_000,
);

test.skipIf(!live)(
  "a new lease is required after a restart even if the previous permission was valid",
  async () => {
    await using f = await fixture();
    await f.signIn();
    await f.restart();
    f.revoke();
    await f.restore(true);
    expect(f.leases()).toBe(2);
    await f.call("snapshot", {}, true);
    await f.restore(true);
    expect(f.leases()).toBe(2);
    expect(f.state.posts).toBe(1);
  },
  30_000,
);

test.skipIf(!live)(
  "a dispatched action with an unverifiable result blocks recovery across restart",
  async () => {
    await using f = await fixture();
    await f.signIn();
    const selector = (await f.call("snapshot")).match(/(@e\d+).*Show settings/)?.[1];

    if (!selector) throw new Error("Expected settings control");
    expect(await f.call("click", { selector }, true)).toContain("Do not retry");
    await f.restart();
    await f.restore(true);
    expect(f.leases()).toBe(1);
    expect(f.state.posts).toBe(1);
  },
  30_000,
);

test("owner takeover durably invalidates restore even after explicit handback, until a fresh verified login", async () => {
  const dir = temp("cp-vr-pause-");
  const session = crypto.randomUUID();
  const url = "https://example.test/signin";
  const handoffs = new BrowserHandoffs(dir);
  const restarted = () => new BrowserHandoffs(dir);
  handoffs.freshPage(session, { scope: "scope", document: "initial", url });
  const { input } = handoffs.protectVault(session, login);
  input.returned("signed-in");
  handoffs.confirmLogin(session, input);
  expect(restarted().recoverySource(session, login, url)).toBeNull();

  const watch = handoffs.watch(
    session,
    "manual",
    signal(),
    async () => {},
    () => {},
  );

  if (!watch.ready) throw new Error("Missing browser handoff");

  try {
    await watch.ready();
    watch.handoff.acquire();
    expect(restarted().paused(session)).toBe(true);
    expect(() => restarted().recoverySource(session, login, url)).toThrow();
    await watch.handoff.returnControl(async () => "returned");
  } finally {
    watch.release();
  }

  expect(restarted().paused(session)).toBe(false);
  expect(() => restarted().recoverySource(session, login, url)).toThrow();
  handoffs.protectVault(session, login);
  input.returned("signed-in-again");
  handoffs.confirmLogin(session, input);
  expect(restarted().recoverySource(session, login, url)).toBeNull();
  handoffs.protectVault(session, crypto.randomUUID(), true);
  expect(() => restarted().recoverySource(session, login, url)).toThrow();
  await handoffs.archive(session, async () => {});
  expect(restarted().privateInput(session)).toBeUndefined();
});

test("a persistent profile cannot be opened and a lost browser allows one clean launch even across concurrent calls and another crash", async () => {
  const dir = temp("cp-vr-crash-");
  const session = crypto.randomUUID();
  const url = "https://example.test/signin";
  const handoffs = new BrowserHandoffs(dir);
  handoffs.freshPage(session, { scope: "scope", document: "initial", url });
  const { input } = handoffs.protectVault(session, login);
  input.returned("signed-in");
  handoffs.confirmLogin(session, input);

  const opened: AutomationCall[] = [];

  const attempt = (owner: BrowserHandoffs, profile?: string) =>
    vaultRestore(
      owner,
      session,
      async () => ({ success: false, error: "Browser not launched" }),
      login,
      url,
      { HOME: dir, AGENT_BROWSER_PROFILE: profile },
      () => undefined,
      { leaseLogin: async () => ({ ok: false, message: "Denied" }) },
      signal(),
      async (call) => {
        opened.push(call);

        // A failure before any credentials were leased must still consume the attempt.
        return undefined;
      },
    );

  expect((await attempt(handoffs, dir)).isError).toBe(true);
  expect(opened).toHaveLength(0);
  await Promise.all([attempt(handoffs), attempt(handoffs)]);
  expect(opened).toEqual([{ name: "agent_browser_open", arguments: { session } }]);
  handoffs.close();
  const restarted = new BrowserHandoffs(dir);
  expect(restarted.privateInput(session)).toBeNull();
  expect((await attempt(restarted)).isError).toBe(true);
  expect(opened).toHaveLength(1);
});
