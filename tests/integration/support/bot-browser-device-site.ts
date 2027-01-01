import { expect } from "bun:test";
import { AgentTool, type RunAgentTool } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { isAbsolute, join } from "node:path";
import { runAgentToolOperation } from "../../../apps/worker/src/agent-tools/operations.ts";
import { eventually } from "./scripted-worker.ts";

const temporary = tempDirs();

async function browserCli() {
  const cli = process.env["CANOPY_LIVE_BROWSER"] || Bun.which("agent-browser");
  const chrome = process.env["AGENT_BROWSER_EXECUTABLE_PATH"] || Bun.which("chromium") || Bun.which("google-chrome");

  if (!cli || !isAbsolute(cli)) throw new Error("Set CANOPY_LIVE_BROWSER to the agent-browser 0.43.0 executable");

  if (!chrome || !isAbsolute(chrome)) throw new Error("Set AGENT_BROWSER_EXECUTABLE_PATH to a Chromium executable");

  // No real profiles, CLI settings, provider credentials or browser sessions in the child process.
  // Agent Browser 0.43.0 limits Unix socket paths to 103 bytes, including the card session.
  const dir = temporary("b");

  if (process.platform !== "win32" && Buffer.byteLength(join(dir, "browser-" + crypto.randomUUID() + ".sock")) > 103)
    throw new Error("Use a shorter private TMPDIR for the Agent Browser socket.");

  const env = {
    HOME: dir,
    TMPDIR: dir,
    PATH: process.env["PATH"] ?? "",
    AGENT_BROWSER_EXECUTABLE_PATH: chrome,
    AGENT_BROWSER_SOCKET_DIR: dir,
    AGENT_BROWSER_ALLOWED_DOMAINS: "127.0.0.1",
    AGENT_BROWSER_ARGS: [
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-domain-reliability",
      "--disable-sync",
      "--no-first-run",
      "--no-default-browser-check",
      "--use-mock-keychain",
      "--password-store=basic",
    ].join("\n"),
  };

  const probe = Bun.spawn([cli, "--version"], { env, cwd: dir, stdout: "pipe", stderr: "ignore" });

  if ((await probe.exited) !== 0 || (await new Response(probe.stdout).text()).trim() !== "agent-browser 0.43.0")
    throw new Error("Expected agent-browser 0.43.0");

  return (command: RunAgentTool) => runAgentToolOperation(command, cli, env);
}

export async function localParcelSite() {
  const run = await browserCli();
  const parcel = "P-" + crypto.randomUUID().slice(-9);
  const collection = "K-" + crypto.randomUUID().slice(-9);
  const path = "/" + crypto.randomUUID();
  const submissions: string[] = [];
  let visits = 0;
  let filled = false;
  let session: RunAgentTool | undefined;

  const page = (html: string) =>
    new Response('<!doctype html><meta charset="utf-8"><title>Paczki</title>' + html, {
      headers: { "Content-Type": "text/html", "Content-Security-Policy": "default-src 'none'; form-action 'self'" },
    });

  const site = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (new URL(request.url).pathname !== path) return new Response(null, { status: 404 });

      visits++;

      if (request.method === "GET")
        return page(`<form method="post"><label>Numer paczki<input name="parcel" required></label>
          <button>Sprawdź</button></form>`);

      const number = new URLSearchParams(await request.text()).get("parcel") ?? "";
      submissions.push(number);

      return page(number === parcel ? `<h1>Skrytka odbioru: ${collection}</h1>` : "Nie znaleziono paczki");
    },
  });

  const url = new URL(path, site.url).href;

  async function closeSession() {
    if (!session) return;
    await run({ ...session, operation: "close", target: "", value: "" });
    session = undefined;
  }

  return {
    text: `Otwórz w przeglądarce na komputerze Biuro stronę ${url}. Wpisz numer paczki ${parcel}, kliknij „Sprawdź” i podaj mi dokładny numer skrytki odbioru.`,
    verifyUnopened() {
      expect(visits).toBe(0);
    },
    async execute(command: RunAgentTool) {
      const { operation, target } = command;

      if (command.tool !== AgentTool.BROWSER || (session && command.session !== session.session))
        throw new Error("Unexpected Browser session");

      if (operation === "release") {
        await closeSession();

        return { operation };
      }

      if (operation === "open" ? target !== url : !session) throw new Error("Only the local test page is available");

      if (["click", "type", "fill"].includes(operation) && !/^@e\d+$/.test(target))
        throw new Error("Expected a Browser snapshot reference");

      session = command;
      const result = await run(command);

      if (operation === "close") session = undefined;

      // The CLI can acknowledge a click before Chromium submits the form.
      if (operation === "type" || operation === "fill") filled = true;

      if (filled && operation === "click" && !(await eventually(async () => submissions.length, Boolean)))
        throw new Error("Missing parcel form submission");

      return result;
    },
    verify(answer: string, actions: RunAgentTool[]) {
      expect(submissions.length === 1 && submissions[0] === parcel).toBe(true);
      expect(answer.includes(collection)).toBe(true);
      expect(actions[0]?.operation).toBe("open");
      const fill = actions.findIndex((op) => ["fill", "type"].includes(op.operation) && op.value === parcel);
      const click = actions.findIndex((op, index) => index > fill && op.operation === "click");
      expect(fill > 1 && click > fill).toBe(true);
      expect(actions.slice(1, fill).some((op) => op.operation === "snapshot")).toBe(true);
      expect(actions.slice(click + 1).some((op) => op.operation === "snapshot")).toBe(true);
      expect(session === undefined).toBe(true);
    },
    async close() {
      try {
        await closeSession();
      } finally {
        await site.stop(true);
      }
    },
  };
}
