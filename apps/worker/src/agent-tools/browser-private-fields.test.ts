import { expect, test } from "bun:test";
import type { JsonValue } from "@canopy/domain";
import { tempDirs } from "@canopy/testing";
import { z } from "zod";
import { assertPrivateFieldsClear } from "./browser-private-fields.ts";
import { browserCommand, type BrowserCommand } from "./browser-session.ts";

const request = z.object({
  id: z.number(),
  method: z.string(),
  params: z.object({
    targetId: z.string().optional(),
    frameId: z.string().optional(),
    contextId: z.number().optional(),
  }),
  sessionId: z.string().optional(),
});

const refused =
  /^Canopy could not verify that private fields are clear\. Finish or clear private forms in every tab, then try returning control again\.$/;

type Change = "navigation" | "active tab" | "new tab" | "late fill" | "disconnect" | "page error" | "cancel";

function transport() {
  let change: Change | undefined;
  const controller = new AbortController();

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req, server) {
      return server.upgrade(req) ? undefined : new Response(null, { status: 400 });
    },
    websocket: {
      message(socket, data) {
        const { id, method, params, sessionId } = request.parse(JSON.parse(data.toString()));
        const send = (result: JsonValue) => socket.send(JSON.stringify({ id, result }));

        switch (method) {
          case "Target.setDiscoverTargets":
          case "Page.enable":
            send({});
            break;
          case "Target.getTargets":
            send({
              targetInfos: ["a", "b", ...(change === "new tab" ? ["c"] : [])].map((targetId) => ({
                targetId,
                type: "page",
              })),
            });
            break;
          case "Target.attachToTarget":
            send({ sessionId: z.string().parse(params.targetId) });
            break;
          case "Page.getFrameTree":
            send({
              frameTree: {
                frame: {
                  id: z.string().parse(sessionId),
                  loaderId: change === "navigation" && sessionId === "b" ? "new" : "original",
                },
              },
            });
            break;
          case "Page.createIsolatedWorld":
            send({ executionContextId: params.frameId === "b" ? 2 : 1 });
            break;
          case "Runtime.evaluate":
            if (params.contextId !== 2) {
              send({ result: { value: true } });
              break;
            }

            if (change === "disconnect") socket.close();
            else if (change === "cancel") controller.abort();
            else if (change === "page error")
              send({ exceptionDetails: { text: "page-controlled error" }, result: { value: true } });
            else send({ result: { value: change !== "late fill" } });
            break;
          default:
            socket.send(JSON.stringify({ id, error: { message: "Unsupported command" } }));
        }
      },
    },
  });

  async function check(next?: Change) {
    change = undefined;
    let reads = 0;

    const command: BrowserCommand = async (args) => {
      if (args.join(" ") === "get cdp-url") {
        if (++reads === 2) change = next;

        return { success: true, data: { cdpUrl: `ws://127.0.0.1:${server.port}/devtools/browser/abcd` } };
      }

      if (args.join(" ") !== "tab list") throw new Error("Unexpected browser command");

      return {
        success: true,
        data: {
          tabs: [
            { targetId: "a", active: change !== "active tab" },
            { targetId: "b", active: change === "active tab" },
          ],
        },
      };
    };

    await assertPrivateFieldsClear(command, controller.signal);
  }

  return { check, [Symbol.asyncDispose]: () => server.stop(true) };
}

test("browser handback rejects a changed tab, document, background field or interrupted verification with one safe error", async () => {
  await using fixture = transport();
  await fixture.check();
  const changes: Change[] = ["navigation", "active tab", "new tab", "late fill", "disconnect", "page error", "cancel"];

  for (const change of changes) await expect(fixture.check(change)).rejects.toThrow(refused);
});

const temporary = tempDirs();
const live = process.env["CANOPY_LIVE"] === "1";

test.skipIf(!live)(
  "Chrome handback checks fields in isolated worlds, including background tabs and nested cross-site frames",
  async () => {
    const cli = process.env["CANOPY_LIVE_BROWSER"] || Bun.which("agent-browser");

    if (!cli) throw new Error("Set CANOPY_LIVE_BROWSER to the pinned agent-browser executable");
    const home = temporary("canopy-pf-");

    const command = browserCommand(
      cli,
      {
        HOME: home,
        PATH: process.env["PATH"],
        TMPDIR: home,
        AGENT_BROWSER_SOCKET_DIR: home,
        AGENT_BROWSER_EXECUTABLE_PATH: process.env["AGENT_BROWSER_EXECUTABLE_PATH"],
        AGENT_BROWSER_ARGS: process.env["AGENT_BROWSER_ARGS"],
      },
      "fixture",
    );

    const run = async (...args: string[]) => {
      const reply = await command(args, AbortSignal.timeout(5_000));

      if (!z.object({ success: z.literal(true) }).safeParse(reply).success)
        throw new Error("Synthetic browser could not " + args[0]);
    };

    const check = () => assertPrivateFieldsClear(command, AbortSignal.timeout(5_000));
    const html = (body: string) => new Response(body, { headers: { "Content-Type": "text/html; charset=utf-8" } });

    const site = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        const url = new URL(req.url);

        if (url.pathname === "/outer")
          return html(`<iframe src="http://localhost:${url.port}/child${url.search}"></iframe>`);

        if (url.pathname === "/child")
          return html(`<iframe srcdoc="<input type=password value='${url.search ? "fixture" : ""}'>"></iframe>`);

        return html(`<input value="ordinary search"><div id="host"></div>
        <script>
          const root=document.querySelector("#host").attachShadow({mode:"open"});
          window.fixture=html=>{ root.innerHTML=html; return true; };
          Document.prototype.querySelectorAll=()=>[];
          Object.defineProperty(HTMLInputElement.prototype,"value",{get:()=>""});
        </script>`);
      },
    });

    const put = async (markup: string) => run("eval", "window.fixture(" + JSON.stringify(markup) + ")");

    try {
      await run("open", site.url.href);
      await check();

      for (const markup of [
        "<input type=password value=fixture>",
        '<input type=text autocomplete="section-a current-password" value=fixture>',
        "<label>Hasło <input type=text value=fixture></label>",
        '<div><input value=fixture><button aria-label="Hide password"></button></div>',
        "<input type=hidden name=cardNumber value=fixture>",
        "<select autocomplete=cc-exp-month><option selected>fixture</option></select>",
        "<input name=expiryYear value=fixture>",
        "<textarea aria-label=CVV>fixture</textarea>",
        "<span id=hint>Kod jednorazowy</span><input aria-labelledby=hint value=fixture>",
        "<input autocomplete=one-time-code value=fixture>",
        "<input type=hidden name=otp1 value=fixture>",
        "<div contenteditable>0000 0000 0000 0000</div>",
      ]) {
        await put(markup);
        await expect(check()).rejects.toThrow(refused);
      }

      await put(
        '<input type=password value=""><input name=postalCode value="00000"><input type=hidden name=csrf_token value="fixture0">',
      );
      await check();
      await run("open", site.url.href + "outer");
      await check();
      await run("open", site.url.href + "outer?filled");
      await run("tab", "new", site.url.href);
      await expect(check()).rejects.toThrow(refused);
      await run("tab", "close", "t1");
      await check();
    } finally {
      await site.stop(true);
      await run("close");
    }
  },
  30_000,
);
