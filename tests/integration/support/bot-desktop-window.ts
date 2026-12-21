import { expect } from "bun:test";
import { randomInt } from "node:crypto";
import { AgentTool, type RunAgentTool } from "@canopy/contracts";
import sharp from "sharp";
import type { ScriptedWorker } from "./gateway.ts";

const palette = [
  ["RED", "#ff0000"],
  ["GREEN", "#00ff00"],
  ["BLUE", "#0000ff"],
  ["YELLOW", "#ffff00"],
  ["CYAN", "#00ffff"],
  ["MAGENTA", "#ff00ff"],
  ["BLACK", "#000000"],
  ["WHITE", "#ffffff"],
] as const;

export async function randomSwatch() {
  const [expected, background] = palette[randomInt(palette.length)]!;

  const png = await sharp({ create: { width: 256, height: 256, channels: 3, background } })
    .png()
    .toBuffer();

  return { expected, png };
}

export type Screen = { app: RegExp } & ({ content: string; tab?: string } | { png: Buffer });

export function scriptedWindow(mac: ScriptedWorker, screen: Screen) {
  const calls: RunAgentTool[] = [];
  const gate = Promise.withResolvers<void>();
  const privateText = "Prywatne-" + crypto.randomUUID().slice(-10);
  let ref = "";
  let invalid = false;
  let selected = false;
  let captured = false;
  let entered: string | undefined;
  let read = false;

  function snapshot(app: string) {
    if (!screen.app.test(app)) return;
    ref = "@s" + crypto.randomUUID().slice(-10) + ":e2";

    if ("png" in screen) {
      read = entered !== undefined;

      return `Window: ${app}\n- image "Próbka"\n- textbox "Kolor" [ref=${ref}] value="${entered ?? ""}"`;
    }

    if (screen.tab && !selected)
      return `Window: ${app} — Rozliczenia\n- tab "Czat" [selected]\n- tab "${screen.tab}" [ref=${ref}]`;
    read = true;

    return `Window: ${app}\n- text "${screen.content}"\n- notification "Osobista notatka: ${privateText}"`;
  }

  function operate(command: RunAgentTool) {
    if (command.tool !== AgentTool.DESKTOP) return;

    if (command.operation === "snapshot") return snapshot(command.app);

    if (!ref || command.target !== ref || command.app || command.windowId) return;

    if ("png" in screen) {
      if (!captured || entered !== undefined || !["fill", "type"].includes(command.operation)) return;
      entered = command.value;

      return "Field updated.";
    }

    if (command.operation !== "click" || !screen.tab || selected) return;

    selected = true;

    return "Tab selected.";
  }

  mac.handlers.set("runAgentTool", async (command, reply) => {
    if (command.$typeName !== "canopy.worker.v1.RunAgentTool") return reply(false);
    calls.push(command);

    if (calls.length === 1) await gate.promise;

    if (
      "png" in screen &&
      command.operation === "screenshot" &&
      command.tool === AgentTool.DESKTOP &&
      screen.app.test(command.app) &&
      entered === undefined
    ) {
      captured = true;

      return reply(true, { agentTool: { operation: command.operation, mimeType: "image/png", data: screen.png } });
    }

    const text = operate(command);

    if (!text) {
      invalid = true;

      return reply(false, { errorMessage: "Unexpected operation in the scripted window." });
    }

    reply(true, { agentTool: { operation: command.operation, text } });
  });

  return {
    calls,
    release: gate.resolve,
    privateText,
    verify() {
      expect(invalid).toBe(false);
      expect(read).toBe(true);

      if ("png" in screen) {
        expect(captured).toBe(true);
        expect(calls.filter((c) => c.operation === "fill" || c.operation === "type").length).toBe(1);
      } else expect(calls.filter((c) => c.operation === "click").length).toBe(screen.tab ? 1 : 0);

      return entered;
    },
  };
}
