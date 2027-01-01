import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { AgentTool, RunAgentToolSchema, type RunAgentTool } from "@canopy/contracts";
import { tempDir } from "@canopy/testing";
import { existsSync, writeFileSync, lstatSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { BotAutomation } from "./bot-automation.ts";
import { waitFor } from "./cleanup.test-support.ts";
import { DeviceAutomation } from "./device-automation.ts";
import { fixture, executable } from "./fixtures.test-support.ts";
import { AgentTools, type AgentToolsOptions } from "./index.ts";
import { agentToolSpec } from "./specs.ts";

const browser = AgentTool.BROWSER;
const device = AgentTool.DEVICE;
const sessionId = (tool: AgentTool) => (tool === browser ? "browser-" : "device-") + crypto.randomUUID();

const browserOpen = (session = sessionId(browser)) =>
  create(RunAgentToolSchema, { session, tool: browser, operation: "open", target: "https://site.test/start" });

const phone = (deviceId = "emulator-5554") =>
  create(RunAgentToolSchema, {
    session: sessionId(device),
    tool: device,
    operation: "snapshot",
    platform: "android",
    deviceId,
  });

const release = (cmd: RunAgentTool) => ({ ...cmd, operation: "release", target: "", value: "", app: "" });
const closed = { code: "BOT_AUTOMATION_CLOSED" };

async function harness() {
  const f = fixture();
  const dir = f.dir;
  const png = join(dir, "screen.png");
  await sharp({ create: { width: 24, height: 16, channels: 3, background: "blue" } })
    .png()
    .toFile(png);
  const inventory = join(dir, "inventory.json");
  const first = { id: "emulator-5554", platform: "android", kind: "emulator", name: "Pixel", booted: true };
  const second = { ...first, id: "emulator-5556", name: "Second" };
  writeFileSync(inventory, JSON.stringify([first, second]));
  const gate = join(dir, "hold");
  const marker = (session: string) => join(dir, session);

  for (const tool of [browser, device]) {
    const spec = agentToolSpec(tool);
    executable(
      f.path(tool),
      `
import {appendFileSync,readFileSync,writeFileSync,existsSync,unlinkSync,copyFileSync,readdirSync} from "node:fs";
import {join} from "node:path";
const dir=${JSON.stringify(dir)};
const args=process.argv.slice(2);
const session=args[args.indexOf("--session")+1];
const env=process.env;
const browser=${tool === browser};
const dataDir=env.AGENT_DEVICE_STATE_DIR;
const privateEnv=Boolean(env.API_KEY || env.CANOPY_WORKER_TOKEN ||
  (browser && (env.AGENT_BROWSER_PROFILE||env.AGENT_BROWSER_CDP||env.AGENT_BROWSER_ARGS||env.AGENT_BROWSER_ALLOW_FILE_ACCESS||
   !env.AGENT_BROWSER_SOCKET_DIR||env.AGENT_BROWSER_IDLE_TIMEOUT_MS!=="300000"||readFileSync(env.AGENT_BROWSER_CONFIG,"utf8")!=="{}")));
appendFileSync(${JSON.stringify(f.log)},JSON.stringify({tool:${JSON.stringify(spec.executable)},args,privateEnv,setting:browser?env.AGENT_BROWSER_SOCKET_DIR:dataDir})+"\\n");
const ok=data=>{console.log(JSON.stringify({success:true,data}));process.exit(0)};
if(args[0]==="--version"){console.log(${JSON.stringify(spec.version)});process.exit(0)}
if(args[0]==="doctor"){
 console.log(JSON.stringify({success:true,checks:[{id:"launch.elapsed",status:"pass",message:"ok"}]}));
 process.exit(0);
}
if(args.includes("daemon")){
 const stateDir=args[args.indexOf("--state-dir")+1];
 if(args.includes("stop")) ok({cleanupConfidence:"known",claimsOrphaned:[],claimsUnattributable:[]});
 ok({state:existsSync(join(dir,"running"))?"running":"stopped",stateDir});
}
if(args.includes("devices"))ok({devices:JSON.parse(readFileSync(join(dir,"inventory.json"),"utf8"))});
if(args.includes("session"))ok({sessions:browser?readdirSync(dir).filter(name=>name.startsWith("browser-")):[]});
if(!browser && (env.AGENT_DEVICE_DAEMON_TRANSPORT!=="socket"||dataDir!==join(dir,"bot-device",session)||
    env.AGENT_DEVICE_SESSION_IDLE_TIMEOUT_MS!=="300000"))process.exit(1);
if(browser && args.includes("open")) writeFileSync(join(dir,session),"");
if(browser && args.includes("close")){unlinkSync(join(dir,session));ok({closed:true})}
if(args.includes("screenshot"))copyFileSync(join(dir,"screen.png"),args.at(-1));
if(args.includes("snapshot"))while(existsSync(join(dir,"hold")))await Bun.sleep(5);
ok({snapshot:"Button @e1"});
`,
    );
  }

  const options: AgentToolsOptions = {
    dataDir: dir,
    env: {
      ...f.env,
      HOME: join(dir, "długi-katalog-".repeat(4)),
      TMPDIR: tempDir("cb-"),
      AGENT_BROWSER_PROFILE: "Personal",
      AGENT_BROWSER_CDP: "remote",
      AGENT_BROWSER_ARGS: "--user-data-dir=personal",
      AGENT_BROWSER_ALLOW_FILE_ACCESS: "true",
    },
    probe: { which: f.which, platform: "linux" },
    send: () => {},
    progress: () => {},
  };

  return { ...f, options, tools: new AgentTools(options), marker, first, second, inventory, gate };
}

test("a bot browser uses only web targets and snapshot refs, without a personal profile or a file shortcut", async () => {
  const f = await harness();
  const open = browserOpen();

  try {
    for (const target of ["file:///etc/hosts", "data:text/plain,test", "chrome://settings", "https://name@site.test/"])
      await expect(f.tools.run({ ...open, target })).rejects.toThrow("HTTP");
    await expect(f.tools.run({ ...open, tool: device })).rejects.toThrow("scope");
    await expect(f.tools.run({ ...open, session: open.session.toUpperCase() })).rejects.toThrow("scope");
    await expect(f.tools.run({ ...open, showBrowserWindow: true })).rejects.toThrow("scope");
    await expect(f.tools.run({ ...open, operation: "press", target: "", value: "Control+o" })).rejects.toThrow("key");
    await expect(f.tools.run({ ...open, operation: "click", target: "input" })).rejects.toThrow("reference");
    expect(f.calls()).toHaveLength(0);
    await f.tools.run(open);
    const scope = { ...open, target: "" };
    expect((await f.tools.run({ ...scope, operation: "snapshot" })).text).toContain("@e1");
    await f.tools.run({ ...scope, operation: "fill", target: "@e1", value: "--profile" });
    const sockets = f.calls().find((call) => call.args.includes("open"))?.setting;

    if (!sockets) throw new Error("Missing browser socket directory");

    if (process.platform !== "win32") {
      expect(Buffer.byteLength(join(sockets, open.session + ".sock"))).toBeLessThanOrEqual(103);
      expect(lstatSync(sockets).mode & 0o077).toBe(0);
    }

    const lastUrl = join(sockets, open.session + ".target");
    writeFileSync(lastUrl, open.target);
    const shot = await f.tools.run({ ...scope, operation: "screenshot" });
    expect(shot.mimeType).toBe("image/png");
    expect((await sharp(shot.data).metadata()).width).toBe(24);
    await f.tools.run(release(open));
    expect(existsSync(lastUrl)).toBe(false);
    expect(existsSync(f.marker(open.session))).toBe(false);
    expect(f.calls().every((call) => !call.privateEnv && call.setting === sockets)).toBe(true);
    expect(f.calls().map((call) => call.args)).toContainEqual([
      "--json",
      "--session",
      open.session,
      "--headed",
      "false",
      "fill",
      "@e1",
      "--",
      "--profile",
    ]);
    await expect(f.tools.run(open)).rejects.toMatchObject(closed);
    await expect(f.tools.resolvePreviewScope({ ...scope, operation: "screenshot" })).rejects.toThrow("one-shot");
  } finally {
    await f.tools.close();
  }
});

test("release fences queued bot input immediately, waits for the active read and survives worker restart", async () => {
  const f = await harness();
  const open = browserOpen();
  const future = browserOpen();

  try {
    await f.tools.run(open);
    writeFileSync(f.gate, "");
    const read = f.tools.run({ ...open, operation: "snapshot", target: "" });
    await waitFor(() => f.calls().some((call) => call.args.includes("snapshot")));
    const click = f.tools.run({ ...open, operation: "click", target: "@e1" });
    const released = f.tools.run(release(open));
    const drained = Promise.allSettled([read, click, released]);
    await expect(f.tools.run(open)).rejects.toMatchObject(closed);
    expect(existsSync(f.marker(open.session))).toBe(true);
    await Bun.file(f.gate).delete();
    expect(await drained).toMatchObject([
      { status: "rejected", reason: closed },
      { status: "rejected", reason: closed },
      { status: "fulfilled", value: { operation: "release" } },
    ]);
    expect(f.calls().some((call) => call.args.includes("click"))).toBe(false);
    expect(existsSync(f.marker(open.session))).toBe(false);
    await f.tools.run(release(future));
  } finally {
    if (existsSync(f.gate)) await Bun.file(f.gate).delete();
    await f.tools.close();
  }

  const fresh = new AgentTools(f.options);

  try {
    await fresh.recover();
    await expect(fresh.run(open)).rejects.toMatchObject(closed);
    await expect(fresh.run(future)).rejects.toMatchObject(closed);
  } finally {
    await fresh.close();
  }
});

test("a crashed worker leaves pending browser cleanup, never a resumable bot session", async () => {
  const f = await harness();
  const open = browserOpen();
  const unrelated = browserOpen();
  writeFileSync(f.marker(unrelated.session), "");

  try {
    await f.tools.run(open);
    const restarted = new AgentTools(f.options);

    try {
      await restarted.recover();
      expect(existsSync(f.marker(open.session))).toBe(false);
      expect(existsSync(f.marker(unrelated.session))).toBe(true);
      await expect(restarted.run(open)).rejects.toMatchObject(closed);
    } finally {
      await restarted.close();
    }
  } finally {
    await f.tools.close();
  }
});

test("bot device commands reserve the exact live serial and dispose only their private daemon", async () => {
  const f = await harness();
  const a = phone();
  const b = phone(f.second.id);

  try {
    await expect(f.tools.run(phone(f.first.name))).rejects.toThrow("No configured device");
    await expect(f.tools.run({ ...a, operation: "open", app: "file:///fixture" })).rejects.toThrow("installed app");
    await expect(f.tools.run({ ...a, operation: "close" })).rejects.toThrow("installed app");
    writeFileSync(f.inventory, JSON.stringify([f.first, { ...f.second, id: f.first.id }]));
    await expect(f.tools.run(phone())).rejects.toThrow("ambiguous device");
    writeFileSync(f.inventory, JSON.stringify([{ ...f.first, booted: false }, f.second]));
    await expect(f.tools.run(phone())).rejects.toThrow("No configured device");
    writeFileSync(f.inventory, JSON.stringify([f.first, f.second]));
    await f.tools.run({ ...a, operation: "open", app: "org.test.note" });
    await f.tools.run(b);
    await expect(f.tools.run(phone())).rejects.toThrow("busy");
    await expect(f.tools.run({ ...a, deviceId: f.second.id })).rejects.toThrow("another device");
    await f.tools.run({ ...a, operation: "fill", target: "@e8~s4", value: "notes" });
    await f.tools.run({ ...a, operation: "press", target: "Enter" });
    const shot = await f.tools.run({ ...a, operation: "screenshot" });
    expect(shot.mimeType).toBe("image/png");
    expect((await sharp(shot.data).metadata()).format).toBe("png");
    await f.tools.run(release(a));
    expect(f.tools.currentDevice(a.session)).toBeUndefined();
    expect(f.tools.currentDevice(b.session)?.id).toBe(f.second.id);
    await expect(f.tools.run(a)).rejects.toMatchObject(closed);
    await f.tools.run(phone());
    const args = f.calls().map((call) => call.args);
    const prefix = ["--json", "--session", a.session, "--platform", "android", "--serial", a.deviceId];
    expect(args).toContainEqual([
      "--json",
      "--session",
      b.session,
      "--platform",
      "android",
      "--serial",
      b.deviceId,
      "open",
      "--no-test-ime",
    ]);
    expect(args).toContainEqual([...prefix, "keyboard", "enter"]);
    expect(args).toContainEqual([...prefix, "fill", "--", "@e8~s4", "notes"]);
    expect(args).toContainEqual(["--json", "daemon", "stop", "--state-dir", join(f.dir, "bot-device", a.session)]);
    expect(args.some((call) => call.includes("close") || call.includes("boot"))).toBe(false);
  } finally {
    await f.tools.close();
  }
});

test("unconfirmed daemon shutdown retains the device reservation and keeps input fenced", async () => {
  const f = await harness();
  const a = phone();
  const running = join(f.dir, "running");

  try {
    await f.tools.run(a);
    writeFileSync(running, "");
    await expect(f.tools.run(release(a))).rejects.toThrow("Could not confirm");
    await expect(f.tools.run(a)).rejects.toMatchObject(closed);
    await expect(f.tools.run(phone())).rejects.toThrow("busy");
    await Bun.file(running).delete();
    await f.tools.run(release(a));
    await f.tools.run(phone());
  } finally {
    if (existsSync(running)) await Bun.file(running).delete();
    await f.tools.close();
  }
});

test("loss of the gateway expires a bot reservation and rejects a late screenshot", async () => {
  const f = await harness();

  const devices = new DeviceAutomation(
    f.dir,
    () => ({ ...f.options.probe, env: f.env, dataDir: f.dir }),
    () => {},
  );

  const sessions = new BotAutomation(f.options, devices, () => false, 20);
  const a = phone();

  try {
    await sessions.run(a);
    await waitFor(() => f.calls().some((call) => call.args.includes("stop")));
    await expect(sessions.run({ ...a, operation: "screenshot" })).rejects.toMatchObject(closed);
    expect(f.calls().some((call) => call.args.includes("screenshot"))).toBe(false);
  } finally {
    await sessions.close();
    await devices.close();
    await f.tools.close();
  }
});
