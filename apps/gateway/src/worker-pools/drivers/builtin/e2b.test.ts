import { objectOf, parseObject, type JsonObject } from "@canopy/domain/json";
import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { LaunchRejected, type PoolTemplate } from "../../driver.ts";
import { e2b } from "./e2b.ts";

const job = crypto.randomUUID();
const apiKey = "e2b_" + randomBytes(24).toString("hex");
const envdAccessToken = randomBytes(24).toString("hex");
const token = crypto.randomUUID();
const fingerprint = "ab".repeat(32);
const route = { gatewayUrl: "https://100.64.1.1:7777", fingerprint, key: "tskey-auth-" + crypto.randomUUID() };
const api = "https://api.e2b.app";
const guest = "https://sandbox.e2b.dev/process.Process";
const templateID = "private1";
const sandboxID = "sbx1";
const buildID = crypto.randomUUID();

const pool: PoolTemplate = {
  id: "linux",
  name: "Linux",
  driver: "external",
  image: templateID,
  command: "",
  profileId: "build",
  provider: "codex",
  projectIds: [],
  hourlyUsd: 0,
  gatewayUrl: "https://gateway.example.test",
  fingerprint,
  cpus: 2,
  memoryMb: 4096,
  size: "",
  ttlMinutes: 45,
};

const access = { infrastructure: "e2b", settings: { build: buildID }, credentials: { apiKey } };
const template = { templateID, public: false, isDefault: false, defaultBuild: { buildID } };
const session = { templateID, sandboxID, envdVersion: "0.5.0", envdAccessToken, domain: "e2b.dev" };
const nonce = "9a".repeat(16);
const confirmed = "e2b:" + job + ":" + nonce + ":" + sandboxID;

function running(allocation = nonce) {
  return {
    ...session,
    state: "running",
    metadata: { "canopy-job": job, "canopy-pool": "linux", "canopy-allocation": allocation },
    endAt: new Date(Date.now() + 900_000).toISOString(),
    cpuCount: 2,
    memoryMB: 4096,
    volumeMounts: [],
    network: { allowPublicTraffic: false },
    lifecycle: { onTimeout: "pause", autoResume: false },
  };
}

function missing() {
  return Response.json({ code: 404, message: "Not found" }, { status: 404 });
}

function provider(...replies: (Response | Error)[]) {
  const calls: Request[] = [];

  async function send(request: Request) {
    calls.push(request);
    const reply = replies.shift();

    if (!reply) throw new Error("Unexpected request");

    if (reply instanceof Error) throw reply;

    return reply;
  }

  return {
    calls,
    replies,
    driver: e2b(pool, access, undefined, send),
    tailscale: e2b({ ...pool, tailscale: true }, access, undefined, send),
    paths: () => calls.map(({ method, url }) => method + " " + url),
  };
}

test("E2B limits response size and hides provider errors and cancellation details", async () => {
  const { driver, calls } = provider(
    Response.json(template),
    Response.json({ ...template, description: "x".repeat(256 * 1024) }),
    Response.json({ code: 401, message: apiKey }, { status: 401 }),
  );

  expect(await driver.probe!()).toContain("default build");
  await expect(driver.probe!()).rejects.toThrow("Check the API key");
  await expect(driver.probe!()).rejects.toThrow("Check the API key");
  const cancelled = driver.withSignal!(AbortSignal.abort(new LaunchRejected(apiKey)));
  await expect(cancelled.destroy(confirmed)).rejects.toThrow(/^E2B request interrupted\.$/);
  expect(calls.map((c) => c.method)).toEqual(["GET", "GET", "GET"]);
});

test("E2B checks the private template and pinned build before reserving a paid sandbox", async () => {
  for (const invalid of [
    { public: true },
    { isDefault: true },
    { templateID: "other" },
    { defaultBuild: { buildID: "other" } },
  ]) {
    const { driver, calls } = provider(Response.json({ ...template, ...invalid }));
    await expect(driver.reservation!.reserve(job)).rejects.toThrow("E2B");
    expect(calls.map((c) => c.method)).toEqual(["GET"]);
  }

  const { driver, calls, paths, replies } = provider(Response.json(template), Response.json([]));
  const pending = await driver.reservation!.reserve(job);
  expect(pending).toStartWith("e2b-pending:" + job + ":");
  const allocation = pending.split(":")[2]!;
  expect(allocation).toMatch(/^[a-f0-9]{32}$/);
  const info = running(allocation);
  replies.push(Response.json(session, { status: 201 }), Response.json(info));
  const resource = await driver.create(job, pending);
  expect(resource).toBe("e2b:" + job + ":" + allocation + ":" + sandboxID);
  expect(paths()).toEqual([
    "GET " + api + "/v2/templates/private1",
    "GET " + api + "/v2/sandboxes?metadata=canopy-job%3D" + job + "&limit=2",
    "POST " + api + "/v2/sandboxes",
    "GET " + api + "/sandboxes/sbx1",
  ]);
  expect(calls.every((c) => c.redirect === "error" && c.headers.get("x-api-key") === apiKey)).toBe(true);
  expect(calls[2]!.headers.get("idempotency-key")).toBe(job);
  expect(await calls[2]!.json()).toEqual({
    templateID,
    cpuCount: 2,
    memoryMB: 4096,
    timeout: 2700,
    metadata: info.metadata,
    network: { allowPublicTraffic: false },
    autoPause: true,
    autoPauseMemory: true,
    autoResume: { enabled: false },
  });

  replies.push(
    Response.json(template),
    Response.json(info),
    new Response(null, { status: 204 }),
    Response.json({ ...info, state: "paused", pauseMode: "full" }),
  );
  await driver.stop(resource);
  expect(paths()[6]).toBe("POST " + api + "/sandboxes/sbx1/pause");
  expect(await calls[6]!.json()).toEqual({ memory: true, requireHealthyGuest: true });
});

test("E2B leaves a lost or uncertain create pending and pins the late match before retrying cleanup", async () => {
  const { driver, replies, paths } = provider(
    Response.json(template),
    Response.json([]),
    Response.json({ code: 422, error_code: "idempotency_outcome_unknown", message: apiKey }, { status: 422 }),
  );

  const reservation = driver.reservation!;
  const pending = await reservation.reserve(job);
  await expect(driver.create(job, pending)).rejects.toThrow(/^Could not verify the E2B response\.$/);
  const info = running(pending.split(":")[2]);

  replies.push(Response.json(template), Response.json([]));
  expect(await reservation.resolve!(pending)).toBeUndefined();
  await expect(driver.destroy(pending)).rejects.toThrow("reservation");

  replies.push(Response.json(template), Response.json([info]), Response.json(info));
  const pinned = await reservation.resolve!(pending);
  expect(pinned).toBe("e2b:" + job + ":" + info.metadata["canopy-allocation"] + ":" + sandboxID);

  replies.push(
    Response.json(template),
    Response.json({ ...info, network: { allowPublicTraffic: true } }),
    new Error(apiKey),
  );
  await expect(driver.destroy(pinned!)).rejects.toThrow(/^Could not verify the E2B response\.$/);
  replies.push(Response.json(template), missing());
  await driver.destroy(pinned!);
  expect(paths().filter((path) => !path.startsWith("GET"))).toEqual([
    "POST " + api + "/v2/sandboxes",
    "DELETE " + api + "/sandboxes/sbx1",
  ]);
  expect(paths().at(-1)).toBe("GET " + api + "/sandboxes/sbx1");
});

test("E2B distinguishes pre-allocation refusal from a transport error containing credentials", async () => {
  const { driver, replies } = provider(
    Response.json(template),
    Response.json([]),
    Response.json({ code: 403, message: apiKey }, { status: 403 }),
  );

  const refused = await driver.reservation!.reserve(job);
  await expect(driver.create(job, refused)).rejects.toThrow(LaunchRejected);
  const next = crypto.randomUUID();
  replies.push(Response.json(template), Response.json([]), new Error(apiKey));
  const uncertain = await driver.reservation!.reserve(next);
  await expect(driver.create(next, uncertain)).rejects.toThrow(/^Could not verify the E2B response\.$/);
  replies.push(Response.json(template), Response.json([]));
  expect(await driver.inspect(uncertain)).toBe("pending");
});

test("E2B refuses ambiguous inventory and foreign or substituted sandboxes at both cleanup boundaries", async () => {
  const info = running();
  const foreign = running("ff".repeat(16));
  const pending = "e2b-pending:" + job + ":" + nonce;

  for (const listing of [
    Response.json([info, info]),
    Response.json([info], { headers: { "x-next-token": "another" } }),
    Response.json([foreign]),
  ]) {
    const { driver, calls } = provider(Response.json(template), listing, Response.json(info));
    await expect(driver.reservation!.resolve!(pending)).rejects.toThrow("E2B");
    expect(calls.length).toBe(2);
  }

  for (const other of [
    foreign,
    { ...info, sandboxID: "other" },
    { ...info, templateID: "other" },
    { ...info, metadata: { ...info.metadata, "canopy-pool": "other" } },
    { ...info, metadata: { ...info.metadata, "canopy-job": crypto.randomUUID() } },
  ]) {
    const { driver, calls } = provider(
      Response.json(template),
      Response.json([info]),
      Response.json(other),
      Response.json(template),
      Response.json(other),
    );

    await expect(driver.reservation!.resolve!(pending)).rejects.toThrow("allocation");
    await expect(driver.destroy(confirmed)).rejects.toThrow("allocation");
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  }

  const { driver, calls } = provider(Response.json({ ...template, public: true }), missing());
  await expect(driver.destroy(confirmed)).rejects.toThrow("E2B");
  expect(calls.length).toBe(1);
});

test("E2B requires an authoritative 404 for the original ID after deletion", async () => {
  const info = running();

  const { driver, paths, replies } = provider(
    Response.json(template),
    Response.json(info),
    new Response(null, { status: 204 }),
    Response.json(info),
  );

  await expect(driver.destroy(confirmed)).rejects.toThrow("confirm deletion");
  replies.push(Response.json(template), new Response("Proxy error", { status: 404 }));
  await expect(driver.destroy(confirmed)).rejects.toThrow("E2B response");
  replies.push(Response.json(template), Response.json(info), new Response(null, { status: 204 }), missing());
  await driver.destroy(confirmed);
  expect(paths().filter((path) => path.includes("/sandboxes"))).toEqual(
    ["GET", "DELETE", "GET", "GET", "GET", "DELETE", "GET"].map((method) => method + " " + api + "/sandboxes/sbx1"),
  );
});

function frame(body: JsonObject, flags = 0) {
  const data = Buffer.from(JSON.stringify(body));
  const header = Buffer.alloc(5);
  header[0] = flags;
  header.writeUInt32BE(data.length, 1);

  return Buffer.concat([header, data]);
}

function started(pid: number, trailer: JsonObject = {}, detached?: () => void) {
  // The Start stream can split an envelope or coalesce several in one chunk.
  const start = frame({ event: { start: { pid } } });

  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(start.subarray(0, 3));
        controller.enqueue(start.subarray(3));

        if (detached) return;
        controller.enqueue(
          Buffer.concat([
            frame({ event: { keepalive: {} } }),
            frame({ event: { end: { exited: true } } }),
            frame(trailer, 2),
          ]),
        );
        controller.close();
      },
      cancel: detached ?? (() => {}),
    }),
    { headers: { "content-type": "application/connect+json" } },
  );
}

async function command(request: Request) {
  const raw = Buffer.from(await request.arrayBuffer());
  expect(raw[0]).toBe(0);
  expect(raw.readUInt32BE(1)).toBe(raw.length - 5);
  const body = parseObject(raw.toString("utf8", 5));
  const process = objectOf(body["process"]);
  expect(process["cmd"]).toBe("/bin/sh");
  expect(process["cwd"]).toBe("/workspace");
  expect(process["envs"]).toEqual({ HOME: "/home/canopy" });
  expect(request.headers.get("authorization") === "Basic " + Buffer.from("canopy:").toString("base64")).toBe(true);
  expect(request.headers.get("content-type")).toBe("application/connect+json");
  expect(body["stdin"]).toBe(request.headers.has("connect-timeout-ms"));

  return process["args"];
}

async function checkInput(request: Request, pid: number, line: string) {
  expect(request.headers.get("content-type")).toBe("application/json");
  const encoded = Buffer.from(line + "\n").toString("base64");
  const body = parseObject(await request.text());
  expect(objectOf(body["process"])["pid"]).toBe(pid);
  expect(objectOf(body["input"])["stdin"] === encoded).toBe(true);
}

test("E2B forwards each one-time key only to its own process stdin and detaches the worker", async () => {
  let detached = false;

  const { tailscale, calls, paths } = provider(
    Response.json(template),
    Response.json(running()),
    Response.json(session),
    Response.json(running()),
    started(151),
    Response.json({}),
    started(152),
    Response.json({}),
    started(153, {}, () => {
      detached = true;
    }),
  );

  await tailscale.enroll(confirmed, token, route);
  expect(paths().slice(2)).toEqual([
    "POST " + api + "/v2/sandboxes/sbx1/connect",
    "GET " + api + "/sandboxes/sbx1",
    "POST " + guest + "/Start",
    "POST " + guest + "/SendInput",
    "POST " + guest + "/Start",
    "POST " + guest + "/SendInput",
    "POST " + guest + "/Start",
  ]);
  expect(await calls[2]!.json()).toEqual({ timeout: 1 });
  expect(
    calls
      .slice(4)
      .every(
        (c) =>
          !c.headers.has("x-api-key") &&
          c.redirect === "error" &&
          c.headers.get("e2b-sandbox-id") === sandboxID &&
          c.headers.get("e2b-sandbox-port") === "49983" &&
          c.headers.get("x-access-token") === envdAccessToken,
      ),
  ).toBe(true);

  const base = ["-c", 'exec "$@" >/dev/null 2>&1', "canopy", "/usr/local/bin/canopy-worker"];
  const config = "/home/canopy/.config/canopy/worker.json";
  expect(await command(calls[4]!)).toEqual([...base, "pool-network"]);
  await checkInput(calls[5]!, 151, JSON.stringify(route));
  expect(await command(calls[6]!)).toEqual([
    ...base,
    "enroll",
    "--gateway",
    "https://127.0.0.1:9443",
    "--config",
    config,
    "--fingerprint",
    fingerprint,
    "--fixed-route",
  ]);
  await checkInput(calls[7]!, 152, token);
  expect(await command(calls[8]!)).toEqual([...base, "run", "--config", config]);
  expect(calls[8]!.headers.has("connect-timeout-ms")).toBe(false);
  expect(detached).toBe(true);
});

test("E2B resumes only a healthy full snapshot and restores the route without a second enrollment", async () => {
  const paused = { ...running(), state: "paused", pauseMode: "full" };

  for (const unsafe of [{ pauseMode: "filesystem" }, { envdUnresponsiveAtPause: true }]) {
    const snapshot = { ...paused, ...unsafe };
    const { driver, calls, replies, paths } = provider(Response.json(template), Response.json(snapshot));
    await expect(driver.start(confirmed)).rejects.toThrow("resumable");
    replies.push(Response.json(template), Response.json(snapshot));
    await expect(driver.enroll(confirmed, token)).rejects.toThrow("resumable");
    replies.push(Response.json(template), Response.json(snapshot));
    await driver.stop(confirmed);
    expect(calls.map((c) => c.method)).toEqual(Array(6).fill("GET"));
    replies.push(Response.json(template), Response.json(snapshot), new Response(null, { status: 204 }), missing());
    await driver.destroy(confirmed);
    expect(paths().at(-2)).toBe("DELETE " + api + "/sandboxes/sbx1");
  }

  const { tailscale, calls } = provider(
    Response.json(template),
    Response.json(paused),
    Response.json(session, { status: 201 }),
    Response.json(running()),
    started(217),
    Response.json({}),
  );

  await tailscale.start(confirmed, route);
  expect(await calls[2]!.json()).toEqual({ timeout: 2700 });
  expect(await command(calls[4]!)).toContain("pool-network");
  await checkInput(calls[5]!, 217, JSON.stringify(route));
  expect(calls.length).toBe(6);
});

test("E2B withholds guest credentials on unsafe policy, routing or ownership changes", async () => {
  const invalid = [
    { network: { allowPublicTraffic: true } },
    { lifecycle: { onTimeout: "pause", autoResume: true } },
    { volumeMounts: [{ name: "other" }] },
    { cpuCount: 4 },
    { memoryMB: 8192 },
    { endAt: "2100-01-01T00:00:00Z" },
    { metadata: { ...running().metadata, "canopy-pool": "other" } },
  ];

  for (const change of invalid) {
    const { driver, calls } = provider(
      Response.json(template),
      Response.json(running()),
      Response.json(session),
      Response.json({ ...running(), ...change }),
    );

    await expect(driver.enroll(confirmed, token)).rejects.toThrow("E2B");
    expect(calls.length).toBe(4);
  }

  for (const change of [
    { domain: "e2b.dev.example.test" },
    { sandboxID: "other" },
    { envdVersion: "0.2.9" },
    { envdAccessToken: apiKey },
  ]) {
    const { driver, calls } = provider(
      Response.json(template),
      Response.json(running()),
      Response.json({ ...session, ...change }),
      Response.json(running()),
    );

    await expect(driver.enroll(confirmed, token)).rejects.toThrow("E2B");
    expect(calls.length).toBe(3);
  }

  const { tailscale, calls } = provider();
  await expect(tailscale.enroll(confirmed, token, { ...route, fingerprint: "ff".repeat(32) })).rejects.toThrow(
    "Tailscale",
  );
  expect(calls).toHaveLength(0);
});

test("E2B never submits an invitation after an invalid network stdin acknowledgement", async () => {
  const { tailscale, calls } = provider(
    Response.json(template),
    Response.json(running()),
    Response.json(session),
    Response.json(running()),
    started(91),
    Response.json({ error: route.key }),
  );

  await expect(tailscale.enroll(confirmed, token, route)).rejects.toThrow("couldn’t connect over Tailscale");
  expect(calls).toHaveLength(6);
  await checkInput(calls[5]!, 91, JSON.stringify(route));
});

test("E2B stops after a Connect stream error without exposing or replaying the invitation", async () => {
  const { driver, calls } = provider(
    Response.json(template),
    Response.json(running()),
    Response.json(session),
    Response.json(running()),
    started(47, { error: { code: "internal", message: token } }),
    Response.json({}),
  );

  await expect(driver.enroll(confirmed, token)).rejects.toThrow(/^E2B could not confirm the worker command\.$/);
  expect(calls).toHaveLength(6);
  expect(await command(calls[4]!)).toContain(pool.gatewayUrl);
  await checkInput(calls[5]!, 47, token);
});
