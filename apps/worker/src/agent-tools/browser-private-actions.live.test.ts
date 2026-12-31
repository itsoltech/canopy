import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { AgentPreviewInputSchema, AgentTool } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { z } from "zod";
import { AutomationStdio } from "../agent-tools-mcp/stdio.ts";
import { bindAutomationCall } from "../agent-tools-mcp/policy.ts";
import type { AutomationCall } from "../agent-tools-mcp/session-policy.ts";
import { BrowserHandoffs } from "./browser-handoff.ts";
import { BrowserMcp } from "./browser-mcp.ts";
import { assertPrivateFieldsClear } from "./browser-private-fields.ts";
import { browserCommand } from "./browser-session.ts";

const temporary = tempDirs();
const live = process.env["CANOPY_LIVE"] === "1";
const signal = () => AbortSignal.timeout(8_000);
const success = z.object({ success: z.literal(true) });
const verified = z.object({ data: z.object({ result: z.literal(true) }) });
const echo = "OrchidDrift";

function page(foreign: URL) {
  return `<!doctype html>
    <title>Canopy sample</title>
    <h1>Draft board</h1>
    <form id="places">
      <label>Find a place<input type="search" name="query"></label>
      <input type="hidden" name="csrf_token" value="HiddenMarker">
      <button>Search locations</button>
    </form>
    <button id="advance" type="button">Advance queue</button>
    <label for="draft">Draft title</label><input id="draft" type="text">
    <label for="tone">Theme color</label>
    <select id="tone"><option value="b">Blue</option><option value="g">Green</option></select>
    <label for="grid">Grid lines</label><input id="grid" type="checkbox">
    <label for="note">Personal note</label><input id="note">
    <p id="echo"></p>
    <div hidden><button type="button">Hidden shortcut</button></div>
    <input type="hidden" name="internal" value="HiddenMarker">
    <form>
      <label for="secret">Account password</label>
      <input id="secret" type="password" autocomplete="current-password">
      <button type="button">Continue</button>
      <button type="submit">Sign in</button>
    </form>
    <form>
      <label for="number">Card number</label><input id="number" autocomplete="cc-number">
      <button type="button">Review details</button>
      <button type="submit">Pay now</button>
    </form>
    <form id="profile">
      <input name="elements" type="hidden">
      <button>Save profile</button>
    </form>
    <input form="profile" type="password">
    <form><textarea>Existing draft</textarea><button>Send draft</button></form>
    <form action="/payment/confirm"><button>Finalize</button></form>
    <a href="/checkout/">Finish shopping</a>
    <a href="#/checkout">Buyer's area</a>
    <button value="pay">Complete transaction</button>
    <button type="button">Confirm order</button>
    <button type="button">Zamów</button>
    <a id="local" href="/news">Read bulletin</a>
    <a id="outside" href="${foreign.href}">Outside destination</a>
    <a target="_blank" href="/other">Separate window</a>
    <script>
      window.advances = 0;
      window.edits = [];
      document.addEventListener("change", event => window.edits.push(event.target.id));
      document.addEventListener("click", event => {
        if (event.target.id === "advance") window.advances++;
      });
      document.getElementById("note").addEventListener("input", event => {
        document.getElementById("echo").textContent = "Recorded " + event.target.value.toUpperCase();
      });
    </script>`;
}

function findRef(text: string, label: string) {
  return text
    .split("\n")
    .find((line) => line.includes(label) && /@e\d+\b/.test(line))
    ?.match(/@e\d+\b/)?.[0];
}

function ref(text: string, label: string): string {
  const selector = findRef(text, label);

  if (!selector) throw new Error("Missing browser reference for " + label);

  return selector;
}

function fixture() {
  const cli = process.env["CANOPY_LIVE_BROWSER"] || Bun.which("agent-browser");

  if (!cli) throw new Error("Set CANOPY_LIVE_BROWSER to the pinned agent-browser executable");
  const home = temporary("canopy-pa-");
  const session = crypto.randomUUID().slice(0, 6);

  const env = {
    HOME: home,
    PATH: process.env["PATH"] ?? "",
    // Chrome appends its own profile directory and a Unix socket to TMPDIR.
    TMPDIR: process.env["TMPDIR"] ?? home,
    AGENT_BROWSER_SOCKET_DIR: home,
    ...(process.env["AGENT_BROWSER_EXECUTABLE_PATH"] && {
      AGENT_BROWSER_EXECUTABLE_PATH: process.env["AGENT_BROWSER_EXECUTABLE_PATH"],
    }),
    ...(process.env["AGENT_BROWSER_ARGS"] && { AGENT_BROWSER_ARGS: process.env["AGENT_BROWSER_ARGS"] }),
  };

  const maskKey = crypto.getRandomValues(new Uint8Array(32));
  let handoffs = new BrowserHandoffs(home);
  const command = browserCommand(cli, env, session);
  let mcp = new BrowserMcp(cli, env, session, handoffs);
  let external = 0;

  const foreign = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      external++;

      return new Response("Other site");
    },
  });

  const site = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (req) =>
      new Response(new URL(req.url).pathname === "/news" ? "<h1>Bulletin archive</h1>" : page(foreign.url), {
        headers: { "Content-Type": "text/html" },
      }),
  });

  // Direct CLI calls are the fixture's owner and independent observations of the resulting page.
  const run = async (...args: string[]) => {
    const reply = await command(args, signal());

    if (!success.safeParse(reply).success) throw new Error("Synthetic browser could not " + args[0]);

    return reply;
  };

  const verify = async (expression: string) => {
    expect(verified.safeParse(await run("eval", expression)).success).toBe(true);
  };

  const call = async (
    name: string,
    args: AutomationCall["arguments"] = {},
    denied = false,
    browserLive: () => boolean = () => true,
    key: Uint8Array | null = maskKey,
  ) => {
    let forwarded = false;

    const operation = bindAutomationCall(
      { name: "agent_browser_" + name, arguments: args },
      { tool: AgentTool.BROWSER, session },
    );

    const result = await mcp.call(
      operation,
      signal(),
      async () => {
        forwarded = true;

        return { content: [] };
      },
      { browserLive, ...(name === "snapshot" && key && { browserMaskKey: key }) },
    );

    expect(forwarded).toBe(false);

    if (!result || Boolean(result.isError) !== denied)
      throw new Error(`Unexpected ${name} result, expected ${denied ? "denial" : "success"}`);
    expect(JSON.stringify(result).toLowerCase().includes(echo.toLowerCase())).toBe(false);
    expect(JSON.stringify(result).includes("HiddenMarker")).toBe(false);

    return result.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
  };

  const snapshot = () => call("snapshot");

  const owner = async (type = false) => {
    const stop = new AbortController();

    const watch = handoffs.watch(
      session,
      "manual",
      stop.signal,
      async () => stop.abort(),
      () => stop.abort(),
      maskKey,
    );

    try {
      if (!watch.handoff || !watch.ready) throw new Error("Missing browser handoff");
      await watch.ready();
      watch.handoff.acquire();

      if (type) {
        watch.handoff.observe(create(AgentPreviewInputSchema, { kind: "text", text: echo.slice(0, -1) }));
        watch.handoff.observe(create(AgentPreviewInputSchema, { kind: "key-down", key: echo.slice(-1) }));
        await run("fill", "#note", echo);
        await verify('document.getElementById("echo").textContent.length > 10');
      }

      await watch.handoff.returnControl(async () => (await assertPrivateFieldsClear(command, signal())).document);
    } finally {
      stop.abort();
      watch.release();
    }
  };

  return {
    open: () => run("open", site.url.href),
    restart() {
      handoffs.close();
      handoffs = new BrowserHandoffs(home);
      mcp = new BrowserMcp(cli, env, session, handoffs);
    },
    reload: () => run("reload"),
    closeBrowser: () => run("close"),
    async startEmptyDaemon() {
      expect(await command(["get", "cdp-url"], signal())).toMatchObject({
        success: false,
        error: "Browser not launched",
      });
    },
    async reopen() {
      const scope = { tool: AgentTool.BROWSER, session };

      const stdio = new AutomationStdio(
        {
          name: "agent_browser",
          command: cli,
          args: ["--session", session, "mcp", "--tools", "core,tabs"],
          scope,
          env: { AGENT_BROWSER_SESSION: session },
          managed: mcp,
        },
        env,
      );

      try {
        const open = bindAutomationCall({ name: "agent_browser_open", arguments: { url: site.url.href } }, scope);
        const result = await stdio.call(open, signal(), { browserLive: () => true });
        expect(result && !result.isError).toBe(true);
      } finally {
        await stdio.close();
      }
    },
    external: () => external,
    get input() {
      const current = handoffs.privateInput(session);

      if (!current) throw new Error("Missing returned browser");

      return current;
    },
    owner,
    verify,
    call,
    snapshot,
    selector: async (label: string) => ref(await snapshot(), label),
    async [Symbol.asyncDispose]() {
      try {
        await run("close");
        await handoffs.archive(session, async () => {});
      } finally {
        await Promise.all([site.stop(true), foreign.stop(true)]);
      }
    },
  };
}

test.skipIf(!live)(
  "a restarted worker resumes only an authorized snapshot on the returned document and keeps masking earlier input",
  async () => {
    await using f = fixture();
    await f.open();
    await f.owner(true);
    const old = await f.selector("Advance queue");
    f.restart();
    await f.call("click", { selector: old }, true);
    expect(await f.call("snapshot", {}, true, () => true, null)).toContain("Browser Preview");
    await f.call("snapshot", {}, true, () => true, new Uint8Array(32));
    await f.call("snapshot", {}, true, () => false);
    expect(await f.call("snapshot", { selector: "#note" }, true)).toContain("without selectors");
    expect(await f.call("open", { url: "https://example.test" }, true)).toContain("agent_browser_snapshot");
    // A password manager may fill a field without replacing the document.
    await f.verify('Boolean(document.querySelector("#secret").value = "HiddenMarker")');
    expect(await f.call("snapshot", {}, true)).toContain("Browser Preview");
    await f.verify('(document.querySelector("#secret").value = "") === ""');
    const view = await f.snapshot();
    await f.call("click", { selector: old }, true);
    await f.verify("window.advances === 0");
    expect(view.includes("Recorded [private]")).toBe(true);
    await f.call("screenshot", {}, true);
    await f.call("click", { selector: ref(view, "Advance queue") });
    await f.verify("window.advances === 1");
    f.restart();
    expect((await f.snapshot()).includes("Recorded [private]")).toBe(true);
    await f.verify("window.advances === 1");
    await f.call("click", { selector: await f.selector("Read bulletin") });
    f.restart();
    expect((await f.snapshot()).includes("Bulletin archive")).toBe(true);
    await f.reload();
    f.restart();
    await f.call("snapshot", {}, true);
    await f.owner();
    expect((await f.snapshot()).includes("Bulletin archive")).toBe(true);
  },
  30_000,
);

test.skipIf(!live)(
  "after restart only an explicit open can replace a closed private browser with a fresh session",
  async () => {
    await using f = fixture();
    await f.open();
    await f.owner(true);
    await f.verify("Boolean(document.cookie = 'sample=old')");
    await f.closeBrowser();
    f.restart();
    expect(await f.call("snapshot", {}, true)).toContain("agent_browser_open");
    await f.call("screenshot", {}, true);
    await f.startEmptyDaemon();
    await f.call("open", { url: "file:///example" }, true);
    await f.reopen();
    await f.verify("document.cookie === '' && document.querySelector('#note').value === ''");
  },
  30_000,
);

test.skipIf(!live)(
  "returned Chrome controls act only through fresh single-use MCP references and redact owner echoes",
  async () => {
    await using f = fixture();
    await f.open();
    await f.owner(true);
    const first = await f.snapshot();
    expect(first.includes("Draft board")).toBe(true);
    expect(first.includes("[private]")).toBe(true);
    expect(findRef(first, "Personal note") === undefined).toBe(true);
    const selector = ref(first, "Advance queue");
    await f.call("click", { selector });
    await f.verify("window.advances === 1");
    await f.call("click", { selector }, true);
    await f.verify("window.advances === 1");

    const second = await f.snapshot();
    expect(ref(second, "Advance queue") !== selector).toBe(true);
    await f.call("fill", { selector: ref(second, "Draft title"), text: "Weekend plans" });
    await f.verify('document.getElementById("draft").value === "Weekend plans"');
    await f.call("select", { selector: await f.selector("Theme color"), values: ["Green"], by: "label" });
    await f.verify('document.getElementById("tone").value === "g"');
    await f.call("check", { selector: await f.selector("Grid lines") });
    await f.verify('document.getElementById("grid").checked');
    await f.call("uncheck", { selector: await f.selector("Grid lines") });
    await f.verify('!document.getElementById("grid").checked && window.advances === 1');
    await f.verify('window.edits.filter(id => id !== "note").join(",") === "draft,tone,grid,grid"');
    await f.call("click", { selector: await f.selector("Read bulletin") });
    expect((await f.snapshot()).includes("Bulletin archive")).toBe(true);
  },
  30_000,
);

test.skipIf(!live)(
  "a returned browser checks the turn at dispatch and requires review if the link drops after a click",
  async () => {
    await using f = fixture();
    await f.open();
    await f.owner();

    // The ref is consumed before the asynchronous document and scope checks.
    const first = await f.selector("Advance queue");
    const input = f.input;
    expect(input.controls).toBeDefined();
    const refused = await f.call("click", { selector: first }, true, () => !!input.controls);
    expect(refused).toContain("authorization ended");
    await f.verify("window.advances === 0");

    const next = await f.selector("Advance queue");
    let online = true;
    let recovered = false;
    // Drop the link on the next microtask, after the synchronous send and before its reply.
    input.suspendRecovery = () => {
      queueMicrotask(() => {
        online = false;
      });

      return () => {
        recovered = true;
      };
    };

    const uncertain = await f.call("click", { selector: next }, true, () => online);
    expect(uncertain).toContain("Do not retry");
    expect(recovered).toBe(false);
    await f.verify("window.advances === 1");
    expect(await f.call("snapshot", {}, true)).toContain("Do not retry");
  },
  30_000,
);

test.skipIf(!live)(
  "returned browser references expire on replacement, refresh, takeover and navigation",
  async () => {
    await using f = fixture();
    await f.open();
    await f.owner();
    const replaced = await f.selector("Advance queue");
    await f.verify(`(() => {
    const button=document.getElementById("advance");
    button.replaceWith(button.cloneNode(true));
    return !button.isConnected;
  })()`);
    await f.call("click", { selector: replaced }, true);
    const old = await f.selector("Advance queue");
    const latest = await f.selector("Advance queue");
    expect(old !== latest).toBe(true);
    await f.call("click", { selector: old }, true);
    const beforeOwner = await f.selector("Advance queue");
    await f.owner();
    await f.call("click", { selector: beforeOwner }, true);
    await f.verify("window.advances === 0");
    const changed = await f.selector("Advance queue");
    await f.verify('Boolean(document.getElementById("advance").value = "different")');
    await f.call("click", { selector: changed }, true);
    await f.verify("window.advances === 0");
    const beforeReload = await f.selector("Advance queue");
    await f.reload();
    await f.call("click", { selector: beforeReload }, true);
    await f.call("snapshot", {}, true);
    await f.verify("window.advances === 0");
    await f.owner();
    await f.call("click", { selector: await f.selector("Advance queue") });
    await f.verify("window.advances === 1");
  },
  30_000,
);

test.skipIf(!live)(
  "restricted Browser MCP omits hidden and sensitive controls and refuses raw selectors and other tools",
  async () => {
    await using f = fixture();
    await f.open();
    await f.owner();
    const view = await f.snapshot();
    const local = ref(view, "Read bulletin");
    expect(view.includes("Hidden shortcut")).toBe(false);

    for (const label of [
      "Account password",
      "Continue",
      "Sign in",
      "Card number",
      "Review details",
      "Pay now",
      "Confirm order",
      "Zamów",
      "Save profile",
      "Send draft",
      "Finalize",
      "Finish shopping",
      "Buyer's area",
      "Complete transaction",
      "Outside destination",
      "Separate window",
    ])
      if (findRef(view, label)) throw new Error("Unexpected browser reference for " + label);

    await f.verify(`(() => {
      const link = document.getElementById("local");
      link.href = document.getElementById("outside").href;
      return link.origin !== location.origin;
    })()`);
    await f.call("click", { selector: local }, true);
    await f.call("click", { selector: "#advance" }, true);
    await f.call("fill", { selector: "#draft", text: "Unexpected" }, true);
    await f.call("click", { selector: 'a[target="_blank"]' }, true);
    await f.call("eval", { script: "true" }, true);
    await f.call("get_title", {}, true);
    await f.call("screenshot", {}, true);
    await f.verify('window.advances === 0 && document.getElementById("draft").value === ""');
    expect(f.external()).toBe(0);
  },
  30_000,
);

test.skipIf(!live)(
  "a returned form accepts the agent's own search but blocks an edited or inherited draft",
  async () => {
    await using f = fixture();
    await f.open();
    await f.owner();
    await f.verify(`(() => {
      document.querySelector("#places").onsubmit = event => {
        event.preventDefault();
        window.found = new FormData(event.target).get("query") === "London";
      };
      return true;
    })()`);
    await f.call("fill", { selector: await f.selector("Find a place"), text: "London" });
    await f.call("click", { selector: await f.selector("Search locations") });
    await f.verify("window.found === true");
    const again = await f.selector("Search locations");
    await f.verify(`(() => {
      window.found = null;
      document.querySelector("#places input").value = "Berlin";
      return true;
    })()`);
    await f.call("click", { selector: again }, true);
    await f.verify("window.found === null");
    expect(findRef(await f.snapshot(), "Search locations") === undefined).toBe(true);
    await f.verify('Boolean(document.querySelector("#places input").value = "London")');
    await f.owner();
    expect(findRef(await f.snapshot(), "Search locations") === undefined).toBe(true);
  },
  30_000,
);

test.skipIf(!live)(
  "a private field appearing during a click stops further work until another explicit handback",
  async () => {
    await using f = fixture();
    await f.open();
    await f.owner();
    await f.verify(`(() => {
      document.querySelector("#advance").addEventListener("click", () => {
        document.querySelector("#secret").value = "HiddenMarker";
      });
      return true;
    })()`);
    const selector = await f.selector("Advance queue");
    const result = await f.call("click", { selector }, true);
    expect(result.includes("Do not retry")).toBe(true);
    await f.verify('window.advances === 1 && document.querySelector("#secret").value.length > 0');
    await f.verify('(document.querySelector("#secret").value = "") === ""');
    f.restart();
    await f.call("click", { selector }, true);
    await f.call("snapshot", {}, true);
    await f.verify("window.advances === 1");
    await f.owner();
    expect((await f.snapshot()).includes("Draft board")).toBe(true);
  },
  30_000,
);
