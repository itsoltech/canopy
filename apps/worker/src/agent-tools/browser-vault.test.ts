import "reflect-metadata";
import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { AgentPreviewInputSchema, AgentTool } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { generateIdentity } from "@canopy/transport/computer-identity";
import { z } from "zod";
import { AutomationStdio } from "../agent-tools-mcp/stdio.ts";
import { bindAutomationCall } from "../agent-tools-mcp/policy.ts";
import type { AutomationCall, AutomationContext } from "../agent-tools-mcp/session-policy.ts";
import { BrowserHandoffs } from "./browser-handoff.ts";
import type { BrowserLoginAccess } from "./browser-logins.ts";
import { BrowserMcp } from "./browser-mcp.ts";
import { assertPrivateFieldsClear } from "./browser-private-fields.ts";
import { browserCommand } from "./browser-session.ts";

const temporary = tempDirs();
const live = process.env["CANOPY_LIVE"] === "1";
const signal = () => AbortSignal.timeout(12_000);
const success = z.object({ success: z.literal(true) });
const signIn = "agent_browser_vault_sign_in";
const grant = crypto.randomUUID();
const profileGrant = crypto.randomUUID();
const addressValues = { full_name: "Sample Willow", address: "Test Avenue", city: "Springfield", postal_code: "AB-XY" };

const addressForm = `<!doctype html><title>Shipping address</title><form method="post" action="/save">
<label>Name<input autofocus name="full_name" autocomplete="shipping name"></label>
<label>Street<input name="address" autocomplete="shipping address-line1"></label>
<label>City<input name="city" autocomplete="shipping address-level2"></label>
<label>Postcode<input name="postal_code" autocomplete="shipping postal-code"></label>
<label>Phone<input name="phone" type="tel" autocomplete="shipping tel"></label>
<button>Save address</button></form>`;

const username = "RiverSample";
const password = "Tulip+Example";

const form = `<!doctype html><title>Login</title>
  <form method="post" action="/session">
    <input name="csrf_token" type="hidden" value="nonce">
    <label>User name<input name="username" autocomplete="username"></label>
    <label>Password<input type="password" name="password" autocomplete="current-password"></label>
    <button>Sign in</button>
  </form>`;

test("a vault lease cannot be invoked by unrestricted or non-isolated bridges, or given selectors", async () => {
  const session = crypto.randomUUID();
  const handoffs = new BrowserHandoffs(temporary("canopy-vault-"));
  const scope = { tool: AgentTool.BROWSER, session };
  const access: BrowserLoginAccess = { read: () => undefined, remember: () => {}, forget: () => {} };
  const operation = bindAutomationCall({ name: signIn, arguments: { login: grant } }, scope);
  expect(operation.arguments).toEqual({ login: grant, session });

  for (const args of [{ login: "project" }, { login: grant, selector: "#user" }, { login: grant, session: "other" }])
    expect(() => bindAutomationCall({ name: signIn, arguments: args }, scope)).toThrow();

  const fill = { name: "agent_browser_vault_fill", arguments: { profile: profileGrant } };
  const restore = { name: "agent_browser_vault_restore", arguments: { login: grant, url: "https://site.test/" } };

  for (const tool of [fill, restore]) {
    for (const extra of [{ selector: "input" }, { submit: true }, { session: "other" }])
      expect(() => bindAutomationCall({ ...tool, arguments: { ...tool.arguments, ...extra } }, scope)).toThrow();
  }

  for (const url of ["http://site.test/", "https://x@y.test/", "https://site.test/?p=1"])
    expect(() => bindAutomationCall({ ...restore, arguments: { login: grant, url } }, scope)).toThrow();
  let forwarded = false;

  for (const secrets of [true, false]) {
    const mcp = new BrowserMcp("", {}, session, handoffs, undefined, access, secrets);

    for (const request of [operation, bindAutomationCall(fill, scope), bindAutomationCall(restore, scope)]) {
      expect(mcp.tools.some((tool) => tool.name === request.name)).toBe(false);

      const result = await mcp.call(request, signal(), async () => {
        forwarded = true;

        return undefined;
      });

      expect(result?.isError).toBe(true);
    }
  }

  expect(forwarded).toBe(false);
});

async function website() {
  const identity = await generateIdentity();
  const tls = { cert: identity.certificate, key: identity.privateKey };
  let outside = 0;

  const foreign = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    tls,
    fetch() {
      outside++;

      return new Response("Other site");
    },
  });

  const state = {
    page: form,
    landing: "",
    saved: false,
    posts: 0,
    correct: false,
    redirect: false,
    unsafeGet: false,
    rejected: false,
  };

  const site = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    tls,
    async fetch(request) {
      const headers = { "Content-Type": "text/html" };

      if (request.method !== "POST") {
        state.unsafeGet ||= new URL(request.url).pathname === "/session";

        return new Response(state.page, { headers });
      }

      state.posts++;
      const body = new URLSearchParams(await request.text());

      if (new URL(request.url).pathname === "/save") {
        state.saved =
          Object.entries(addressValues).every(([key, value]) => body.get(key) === value) && body.get("phone") === "";

        return new Response("<h1>Address saved</h1><p>" + Object.values(addressValues).join(" ") + "</p>", { headers });
      }

      state.correct =
        new URL(request.url).pathname === "/session" &&
        body.get("username") === username &&
        body.get("password") === password &&
        body.get("csrf_token") === "nonce";

      if (state.redirect) return Response.redirect(foreign.url.href, 307);

      if (state.landing) return new Response(state.landing, { headers });

      if (state.rejected) return new Response(form, { headers });

      return new Response(
        `<h1>Drafts</h1><p>${username.toLowerCase()} ${password}</p>
        <button type="button" onclick="this.textContent='Complete'">Open draft</button>
        <a href="${foreign.url.href}">Outside</a>`,
        { headers },
      );
    },
  });

  return {
    state,
    origin: site.url.origin,
    other: foreign.url.origin,
    outside: () => outside,
    pin: Buffer.from(identity.nodeId, "hex").toString("base64"),
    stop: () => Promise.all([site.stop(true), foreign.stop(true)]),
  };
}

async function fixture() {
  const cli = process.env["CANOPY_LIVE_BROWSER"] || Bun.which("agent-browser");

  if (!cli) throw new Error("Set CANOPY_LIVE_BROWSER to the pinned agent-browser executable");
  const home = temporary("canopy-va-");
  const session = crypto.randomUUID().slice(0, 6);
  const site = await website();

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

  const handoffs = new BrowserHandoffs(home);
  const command = browserCommand(cli, env, session);

  const run = async (...args: string[]) => {
    if (!success.safeParse(await command(args, signal())).success)
      throw new Error("Synthetic browser could not " + args[0]);
  };

  const profile = {
    name: profileGrant,
    operation: "shipping",
    origin: site.origin,
    values: new Map(Object.entries(addressValues)),
  };

  const lease = {
    calls: 0,
    profileMasked: false,
    revokeWhenMasked: false,
    guarded: false,
    masked: false,
    hide: true,
    websites: [site.origin],
    beforeRead: async () => {},
  };

  const context: AutomationContext = {
    async leaseLogin(name, origin) {
      lease.calls++;
      lease.guarded = handoffs.paused(session) && new BrowserHandoffs(home).privateInput(session) === null;

      if ((name !== grant && name !== profileGrant) || origin !== site.origin) return { ok: false, message: "Denied" };
      await lease.beforeRead();

      return { ok: true, requestId: name, turnId: "turn" };
    },
  };

  const access: BrowserLoginAccess = {
    read(turn, request) {
      if (turn !== "turn") return;

      if (lease.revokeWhenMasked && lease.profileMasked) return;

      if (request === profileGrant) return JSON.stringify({ ...profile, values: Object.fromEntries(profile.values) });

      if (request === grant)
        return JSON.stringify({ name: grant, username, password, hide_username: lease.hide, websites: lease.websites });

      return;
    },
    remember(values) {
      lease.profileMasked ||= [...profile.values.values()].every((value) => values.includes(value));
      lease.masked ||= values.includes(username) && values.includes(password);
    },
    forget() {},
  };

  const bridge = (owner: BrowserHandoffs) => new BrowserMcp(cli, env, session, owner, undefined, access, false, true);

  const stdio = new AutomationStdio(
    {
      name: "agent_browser",
      command: cli,
      args: ["--session", session, "mcp", "--tools", "core,tabs"],
      scope: { session, tool: AgentTool.BROWSER },
      env: { AGENT_BROWSER_SESSION: session },
      managed: bridge(handoffs),
    },
    env,
  );

  const open = async () => {
    const { tools } = await stdio.list(signal());
    const schema = tools.find((tool) => tool.name === "agent_browser_open")?.inputSchema;
    expect(schema?.required).toEqual(["url"]);
    expect(schema?.["additionalProperties"]).toBe(false);
    expect(Object.keys(schema?.properties ?? {}).sort()).toEqual(["timeoutMs", "url"]);

    for (const name of [signIn, "agent_browser_vault_restore", "agent_browser_vault_fill"])
      expect(tools.some((tool) => tool.name === name)).toBe(true);

    const result = await stdio.call(
      { name: "agent_browser_open", arguments: { url: site.origin + "/signin", session } },
      signal(),
      context,
    );

    expect(!!result && !result.isError).toBe(true);
    const snapshot = await stdio.call({ name: "agent_browser_snapshot", arguments: { session } }, signal(), context);
    expect(!!snapshot && !snapshot.isError).toBe(true);
  };

  const call = async (name: string, args: AutomationCall["arguments"] = {}, denied = false, owner = handoffs) => {
    const operation = bindAutomationCall(
      { name: "agent_browser_" + name, arguments: args },
      { tool: AgentTool.BROWSER, session },
    );

    let forbidden = false;

    const result = await bridge(owner).call(
      operation,
      signal(),
      async () => {
        forbidden = true;

        return { content: [] };
      },
      context,
    );

    expect(forbidden).toBe(false);

    if (!result || Boolean(result.isError) !== denied) throw new Error("Unexpected " + name + " result");

    for (const field of [username, password, ...profile.values.values()])
      expect(JSON.stringify(result).toLowerCase().includes(field.toLowerCase())).toBe(false);

    return result.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
  };

  const owner = async (page: string, action: "navigate" | "submit" | "disconnect" = "navigate") => {
    const controller = new AbortController();

    const watch = handoffs.watch(
      session,
      "manual",
      controller.signal,
      async () => controller.abort(),
      () => controller.abort(),
    );

    try {
      if (!watch.handoff || !watch.ready) throw new Error("Missing browser handoff");
      await watch.ready();
      watch.handoff.acquire();

      if (action === "disconnect") return;

      if (action === "submit") {
        watch.handoff.observe(create(AgentPreviewInputSchema, { kind: "key-down", key: "Enter" }));
        await run("press", "Enter");
        await run("wait", "--url", site.origin + "/save");
      } else {
        watch.handoff.observe(create(AgentPreviewInputSchema, { kind: "navigate" }));
        site.state.page = page;
        await run("open", site.origin + "/signin");
      }

      await watch.handoff.returnControl(async () => (await assertPrivateFieldsClear(command, signal())).document);
    } finally {
      watch.release();
    }
  };

  return {
    site,
    profile,
    fill: (denied = false) => call("vault_fill", { profile: profileGrant }, denied),
    verify: async (expression: string) => {
      const result = await command(["eval", expression], signal());
      expect(
        z.object({ success: z.literal(true), data: z.object({ result: z.literal(true) }) }).safeParse(result).success,
      ).toBe(true);
    },
    lease,
    run,
    call,
    owner,
    open,
    login: (denied = false, id: string = grant) => call("vault_sign_in", { login: id }, denied),
    restarted: () => call("snapshot", {}, true, new BrowserHandoffs(home)),
    async [Symbol.asyncDispose]() {
      try {
        await stdio.close();
        await run("close");
        await handoffs.archive(session, async () => {});
      } finally {
        await site.stop();
      }
    },
  };
}

test.skipIf(!live)(
  "a fresh HTTPS login is guarded before the lease and stays pinned and filtered across MCP bridges",
  async () => {
    await using f = await fixture();
    await f.open();
    await f.login();
    expect(f.lease.calls).toBe(1);
    expect(f.lease.guarded).toBe(true);
    expect(f.lease.masked).toBe(true);
    expect(f.site.state.posts).toBe(1);
    expect(f.site.state.correct).toBe(true);
    const snapshot = await f.call("snapshot");
    expect(snapshot.includes("Drafts")).toBe(true);
    expect(snapshot.includes("[private]")).toBe(true);
    expect(/@e\d+.*Outside/.test(snapshot)).toBe(false);
    const selector = snapshot.match(/(@e\d+).*Open draft/)?.[1];

    if (!selector) throw new Error("Safe control unavailable");
    await f.call("click", { selector });
    expect((await f.call("snapshot")).includes("Complete")).toBe(true);
    await f.call("get_text", { selector: "body" }, true);
    await f.restarted();
    await f.owner(form);
    await f.login(true, crypto.randomUUID());
    expect(f.lease.calls).toBe(1);
    await f.login();
    expect(f.site.state.posts).toBe(2);
    expect(f.site.outside()).toBe(0);
  },
  30_000,
);

test.skipIf(!live)(
  "a running browser and a different document cannot be adopted for the first vault login",
  async () => {
    await using f = await fixture();
    await f.run("open", f.site.origin + "/signin");
    await f.open();
    await f.login(true);
    expect(f.lease.calls).toBe(0);
    await f.run("close");
    await f.open();
    await f.run("reload");
    await f.login(true);
    expect(f.lease.calls).toBe(0);
    expect(f.site.state.posts).toBe(0);
  },
  30_000,
);

test.skipIf(!live)(
  "unsafe or ambiguous forms are refused before a lease and remain blocked until an owner handback",
  async () => {
    await using f = await fixture();

    const unsafe = [
      form.replace('method="post"', 'method="get"'),
      form.replace("/session", f.site.other + "/session"),
      form.replace("/session", "/reset-password"),
      form.replace("/session", "/checkout"),
      form.replace("/session", "/sign-up"),
      form.replace("current-password", "new-password"),
      form.replace("<form", '<form target="_blank"'),
      form.replace("<button>", '<button formmethod="get">'),
      form.replace("<button>", '<input type="password"><button>'),
      form.replace("<button>", '<input type="hidden" name="confirmPayment"><button>'),
      form.replace("<form", '<form id="login"> <input name="username"> </form><form'),
      form.replace("<form", '<form id="login"') + '<input name="extra" form="login">',
      form.replace('name="username"', 'name="username" value="AlreadyPresent"'),
    ];

    f.site.state.page = unsafe[0] ?? "";
    await f.open();
    await f.login(true);
    expect(f.lease.calls).toBe(0);
    await f.call("snapshot", {}, true);

    for (const page of unsafe.slice(1)) {
      await f.owner(page);
      await f.login(true);
      expect(f.lease.calls).toBe(0);
    }

    expect(f.site.state.posts).toBe(0);
    expect(f.site.outside()).toBe(0);
    await f.owner(form);
    await f.login();
    expect(f.site.state.correct).toBe(true);
  },
  30_000,
);

test.skipIf(!live)(
  "scope, masking and the validated form remain mandatory while a lease is in flight",
  async () => {
    await using f = await fixture();
    f.lease.hide = false;
    await f.open();
    await f.login(true);
    expect(f.lease.calls).toBe(1);
    f.lease.hide = true;
    f.lease.websites.push(f.site.other);
    await f.owner(form);
    await f.login(true);
    expect(f.lease.calls).toBe(2);
    f.lease.websites.pop();
    f.lease.beforeRead = async () => {
      await f.run("eval", "document.querySelector('form').method='get'");
    };

    await f.owner(form);
    await f.login(true);
    expect(f.lease.calls).toBe(3);
    expect(f.lease.masked).toBe(true);
    await f.login(true);
    expect(f.lease.calls).toBe(3);
    expect(f.site.state.posts).toBe(0);
    await f.owner(form);
    f.lease.beforeRead = async () => {
      await f.run("reload");
    };

    await f.login(true);
    expect(f.lease.calls).toBe(4);
    expect(f.site.state.unsafeGet).toBe(false);
    expect(f.site.state.posts).toBe(0);
  },
  30_000,
);

test.skipIf(!live)(
  "a vault form redirect cannot replay the body on another origin or trigger an automatic retry",
  async () => {
    await using f = await fixture();
    f.site.state.redirect = true;
    await f.open();
    await f.login(true);
    expect(f.site.state.correct).toBe(true);
    await f.login(true);
    await f.call("snapshot", {}, true);
    expect(f.lease.calls).toBe(1);
    expect(f.site.state.posts).toBe(1);
    expect(f.site.outside()).toBe(0);
  },
  30_000,
);

test.skipIf(!live)(
  "a rejected sign-in requires an explicit owner return before any further use",
  async () => {
    await using f = await fixture();
    f.site.state.rejected = true;
    await f.open();
    await f.login(true);
    expect(f.site.state.correct).toBe(true);
    await f.login(true);
    await f.call("snapshot", {}, true);
    expect(f.lease.calls).toBe(1);
    expect(f.site.state.posts).toBe(1);
    await f.owner("<h1>Completed manually</h1>");
    expect((await f.call("snapshot")).includes("Completed manually")).toBe(true);
  },
  30_000,
);

test.skipIf(!live)(
  "a shipping draft stays inert and private until owner interaction, then the owner can submit it",
  async () => {
    await using f = await fixture();
    f.site.state.page = addressForm;
    await f.open();
    await f.fill();
    expect(f.lease.guarded).toBe(true);
    expect(f.lease.profileMasked).toBe(true);
    await f.verify(
      "document.querySelector('[name=full_name]').value.length>0 && !document.querySelector('[name=phone]').value",
    );
    await f.call("snapshot", {}, true);
    await f.call("press", { key: "Enter" }, true);
    await f.call("click", { selector: "button" }, true);
    await f.fill(true);
    await f.owner("", "disconnect");
    await f.call("snapshot", {}, true);
    await f.verify("fetch('/unexpected',{method:'POST'}).then(()=>false,()=>true)");
    expect(f.site.state.posts).toBe(0);
    expect(f.lease.calls).toBe(1);
    await f.owner("", "submit");
    expect(f.site.state.posts).toBe(1);
    expect(f.site.state.saved).toBe(true);
    const view = await f.call("snapshot");
    expect(view.includes("Address saved")).toBe(true);
    expect(view.includes("[private]")).toBe(true);
  },
  30_000,
);

test.skipIf(!live)(
  "a same-site billing profile can follow login but cannot replace the pinned login or enable recovery of a pending draft",
  async () => {
    await using f = await fixture();
    f.site.state.landing = addressForm.replaceAll(/shipping/gi, "billing").replace(
      "<button>",
      `
        <label>Tax ID<input name="tax_id"></label>
        <label>Company<input name="company" autocomplete="billing organization"></label>
        <label>Email<input name="email" type="email" autocomplete="billing email"></label>
        <label>Country<select name="country" autocomplete="billing country"><option value="">Select</option>
          <option value="XZ">Fixture</option></select></label><button>`,
    );
    f.profile.operation = "billing";
    f.profile.values.set("tax_id", "TestTaxMarker");
    f.profile.values.set("company", "Sample Studio");
    f.profile.values.set("email", "fixture@example.test");
    f.profile.values.set("country", "XZ");
    f.profile.values.set("phone", "FixtureNumber");
    await f.open();
    await f.login();
    await f.fill();
    await f.verify("[...document.querySelectorAll('input,select')].every(el=>el.value.length>0)");
    expect(f.site.state.posts).toBe(1);
    await f.call("vault_restore", { login: grant, url: f.site.origin + "/signin" }, true);
    await f.call("snapshot", {}, true);
    await f.owner(form);
    await f.login(true, profileGrant);
    expect(f.lease.calls).toBe(2);
    await f.login();
    expect(f.site.state.posts).toBe(2);
  },
  30_000,
);

test.skipIf(!live)(
  "wrong sites, risky controls, mixed purposes and changed forms cannot receive a profile",
  async () => {
    await using f = await fixture();
    f.site.state.page = addressForm;
    await f.open();
    f.profile.operation = "billing";
    await f.fill(true);
    const empty = () => f.verify("[...document.querySelectorAll('input')].every(el=>!el.value)");
    await empty();
    f.profile.operation = "shipping";
    f.profile.origin = f.site.other;
    await f.owner(addressForm);
    await f.fill(true);
    await empty();
    f.profile.origin = f.site.origin;
    f.profile.values.set("unknown", "UnsupportedMarker");
    await f.owner(addressForm);
    await f.fill(true);
    await empty();
    f.profile.values.delete("unknown");
    f.profile.name = crypto.randomUUID();
    await f.owner(addressForm);
    await f.fill(true);
    await empty();
    f.profile.name = profileGrant;
    const calls = f.lease.calls;

    for (const page of [
      addressForm.replace('method="post"', 'method="get"'),
      addressForm.replace("/save", f.site.other + "/save"),
      addressForm.replace("shipping name", "billing name"),
      addressForm.replace("shipping name", "name"),
      addressForm.replace("shipping name", "shipping address-level2"),
      addressForm.replace("shipping name", "cc-name"),
      addressForm.replace('name="city"', 'hidden name="city"'),
      addressForm.replace("<button>", '<button formaction="/pay">'),
      addressForm.replace("Save address", "Pay now"),
      addressForm.replace("<button>", '<input type="hidden" name="cc-number"><button>'),
      addressForm.replace("<button>", '<input type="password"><button>'),
      addressForm.replace("<form", '<form id="original"') + '<input form="original" name="extra">',
      addressForm + "<form></form>",
    ]) {
      await f.owner(page);
      await f.fill(true);
      expect(f.lease.calls).toBe(calls);
      await empty();
    }

    await f.owner(addressForm);
    f.lease.beforeRead = async () => {
      await f.run("eval", "const el=document.querySelector('[name=city]'); el.replaceWith(el.cloneNode(true))");
    };

    await f.fill(true);
    expect(f.lease.calls).toBe(calls + 1);
    await empty();
    expect(f.site.state.posts).toBe(0);
    expect(f.site.outside()).toBe(0);
  },
  30_000,
);

test.skipIf(!live)(
  "a profile revoked while the network guard starts cannot reach the page",
  async () => {
    await using f = await fixture();
    f.site.state.page = addressForm;
    f.lease.revokeWhenMasked = true;
    await f.open();
    await f.fill(true);
    expect(f.lease.profileMasked).toBe(true);
    await f.verify("[...document.querySelectorAll('input')].every(el=>!el.value)");
    await f.call("snapshot", {}, true);
    expect(f.site.state.posts).toBe(0);
  },
  30_000,
);

test.skipIf(!live)(
  "profile autofill pauses scripts that would submit a draft without an owner action",
  async () => {
    await using f = await fixture();
    f.site.state.page =
      addressForm +
      `<script>
   window.observed=false;
   const check=()=>{
     if(document.querySelector('[name=city]').value && !window.observed){
       window.observed=true;
       document.forms[0].submit();
     }
   };
   document.addEventListener("input",check);
   document.addEventListener("change",check);
   setInterval(check,1);
   </script>`;
    await f.open();
    await f.fill();
    await f.owner("", "disconnect");
    await f.verify("window.observed === false && !!document.querySelector('[name=city]').value");
    await f.verify("fetch('/unexpected',{method:'POST'}).then(()=>false,()=>true)");
    expect(f.site.state.posts).toBe(0);
  },
  30_000,
);
