import { parseObject } from "@canopy/domain/json";
import { expect, test } from "bun:test";
import { LaunchRejected, type PoolTemplate } from "../../driver.ts";
import { daytona } from "./daytona.ts";

const gatewayUrl = "https://gateway.example.test";
const fingerprint = "ab".repeat(32);
const api = "https://api.daytona.com";
const toolbox = "https://api.daytona.com/toolbox";
const id = "sbx_example-ash-1";
const job = crypto.randomUUID();
const nonce = "ef".repeat(16);
const pending = `daytona-pending:${job}:${nonce}`;
const resource = `daytona:${job}:${nonce}:${id}`;
const name = "canopy-" + job;
const project = { project_id: "project-one" };
const region = "us-east-ash-1";
const image = { id: "img_worker", status: "ready", platform: false, class: "linux", region_id: region, region_ids: [] };
const labels = { name, "canopy-job": job, "canopy-pool": "build", "canopy-allocation": nonce };

const template: PoolTemplate = {
  id: "build",
  name: "Build",
  driver: "external",
  command: "",
  projectIds: [],
  profileId: "work",
  provider: "codex",
  image: image.id,
  size: "",
  cpus: 3,
  memoryMb: 3072,
  hourlyUsd: 1,
  ttlMinutes: 45,
  gatewayUrl,
  fingerprint,
};

const access = {
  infrastructure: "daytona",
  credentials: { apiKey: "test-project-key" },
  settings: { project: project.project_id, region, diskGiB: "25" },
};

const limits = {
  user: "canopy",
  spot: false,
  persistent: true,
  region_id: region,
  cpu: 1.5,
  cores_max: 1.5,
  disk_mib: 25600,
  disk_max_mib: 25600,
  memory_mib: 3072,
  memory_max_mib: 3072,
  lifecycle_policy: { timeout_seconds: 2700, on_timeout: "pause", wake_on_request: false, idle_expiry_seconds: -1 },
};

const sandbox = {
  id,
  name,
  status: "running",
  labels,
  ...limits,
  image: { id: image.id },
  class: "linux",
  toolbox_proxy_url: toolbox,
};

const empty = { next_cursor: null, total: 0, total_relation: "eq", sandboxes: [] };
const match = { ...empty, total: 1, sandboxes: [sandbox] };
const missing = () => Response.json({ code: "NOT_FOUND" }, { status: 404 });

function fixture(...responses: object[]) {
  const calls: Request[] = [];

  async function send(url: string, init: RequestInit) {
    calls.push(new Request(url, init));
    const reply = responses.shift();

    if (!reply) throw new Error("Unexpected request.");

    if (reply instanceof Error) throw reply;

    return reply instanceof Response ? reply : Response.json(reply);
  }

  return {
    calls,
    responses,
    driver: daytona(template, access, undefined, send),
    tailscale: daytona({ ...template, tailscale: true }, access, undefined, send),
  };
}

test("Daytona verifies a private Linux image before a single idempotent create with the requested limits", async () => {
  const { driver, calls, responses } = fixture(project, image, empty);
  const reservation = driver.reservation!;
  const intent = await reservation.reserve(job);
  expect(reservation.durable).toBe(true);
  expect(reservation.pending(intent)).toBe(true);
  const allocation = intent.split(":")[2] ?? "";
  expect(allocation).toMatch(/^[a-f0-9]{32}$/);
  const tags = { ...labels, "canopy-allocation": allocation };

  responses.push(project, Response.json({ id, access_token: "unused" }, { status: 202 }), { ...sandbox, labels: tags });
  const result = await driver.create(job, intent);

  expect(result).toBe(`daytona:${job}:${allocation}:${id}`);
  expect(calls.map((r) => r.method + " " + r.url)).toEqual([
    "GET " + api + "/api-keys/current",
    "GET " + api + "/images/img_worker?id_only=true",
    "GET " + api + "/sandboxes/search?labels=" + encodeURIComponent(JSON.stringify({ "canopy-job": job })) + "&limit=2",
    "GET " + api + "/api-keys/current",
    "POST " + api + "/sandboxes",
    "GET " + api + "/sandboxes/" + id + "?wait_exact=running&timeout_ms=60000",
  ]);
  const create = calls[4]!;
  expect(create.headers.get("Idempotency-Key")).toBe(job);
  expect(create.headers.get("X-Daytona-Region")).toBe(region);
  expect(parseObject(await create.text())).toEqual({
    ...limits,
    image: image.id,
    name,
    labels: tags,
    wait_seconds: 0,
    create_timeout_seconds: 60,
  });

  for (const [invalid, reason] of [
    [{ ...image, platform: true }, "Invalid Daytona response"],
    [{ ...image, region_id: "elsewhere" }, "image unavailable"],
    [{ ...image, id: "img_other" }, "image unavailable"],
  ] as const) {
    const check = fixture(project, invalid);
    await expect(check.driver.reservation!.reserve(job)).rejects.toThrow(reason);
    expect(check.calls.map((r) => r.method)).toEqual(["GET", "GET"]);
  }
});

test("Daytona resolves a lost create by unique labels, then retries deletion only by its pinned ID", async () => {
  const { driver, calls, responses } = fixture(project, new Error("echoed test-project-key"));
  await expect(driver.create(job, pending)).rejects.toThrow(/^Invalid Daytona response\.$/);
  const resolve = driver.reservation!.resolve!;
  responses.push(project, empty, project, empty);
  expect(await resolve(pending)).toBeUndefined();
  expect(await driver.inspect(pending)).toBe("pending");
  await expect(driver.destroy(pending)).rejects.toThrow("reservation");

  responses.push(project, { ...match, next_cursor: "more" });
  await expect(resolve(pending)).rejects.toThrow("Invalid Daytona response");
  responses.push(project, { ...match, total: 2, sandboxes: [sandbox, { ...sandbox, id: "sbx_other" }] });
  await expect(resolve(pending)).rejects.toThrow("Ambiguous");
  responses.push(project, match, { ...sandbox, id: "sbx_other" });
  await expect(resolve(pending)).rejects.toThrow("doesn’t belong");

  responses.push(project, match, sandbox);
  expect(await resolve(pending)).toBe(resource);

  responses.push(project, { ...sandbox, status: "failed", image: null }, { id }, { ...sandbox, status: "deleting" });
  await expect(driver.destroy(resource)).rejects.toThrow("didn’t confirm deletion");
  responses.push(project, { ...sandbox, status: "deleting" }, missing());
  await driver.destroy(resource);

  expect(calls.filter((r) => r.method !== "GET").map((r) => r.method + " " + r.url)).toEqual([
    "POST " + api + "/sandboxes",
    "DELETE " + api + "/sandboxes/" + id,
  ]);
  expect(calls.at(-1)?.url).toBe(api + "/sandboxes/" + id + "?wait_exact=deleted&timeout_ms=60000");
});

test("Daytona keeps ambiguous failures distinct from explicit pre-allocation refusals", async () => {
  const { driver, responses } = fixture(project, Response.json({ code: "BAD_REQUEST" }, { status: 400 }));
  await expect(driver.create(job, pending)).rejects.toBeInstanceOf(LaunchRejected);
  responses.push(project, Response.json({ code: "CONFLICT" }, { status: 409 }));
  await expect(driver.create(job, pending)).rejects.toThrow("HTTP 409");
  responses.push(project, new Response("test-project-key", { status: 404 }));
  await expect(driver.destroy(resource)).rejects.toThrow(/^Invalid Daytona response\.$/);
  responses.push(project, { id }, { ...sandbox, status: "booting" });
  await expect(driver.create(job, pending)).rejects.toThrow("didn’t start");
});

test("Daytona rejects foreign IDs and labels before guest access, pause or delete", async () => {
  const { driver, calls, responses } = fixture({ project_id: "another" });
  await expect(driver.destroy(resource)).rejects.toThrow("project");

  for (const different of [
    { ...sandbox, id: "sbx_other" },
    { ...sandbox, name: "other" },
    ...Object.keys(labels)
      .filter((key) => key.startsWith("canopy-"))
      .map((key) => ({
        ...sandbox,
        labels: { ...labels, [key]: "other" },
      })),
  ]) {
    responses.push(project, different, project, different, project, different);
    await expect(driver.enroll(resource, "invitation")).rejects.toThrow("doesn’t belong");
    await expect(driver.stop(resource)).rejects.toThrow("doesn’t belong");
    await expect(driver.destroy(resource)).rejects.toThrow("doesn’t belong");
  }

  expect(calls.every((r) => r.method === "GET" && !r.url.includes("/search"))).toBe(true);
});

const network = { gatewayUrl: "https://100.64.0.2:7443", fingerprint, key: "tskey-auth-test" };
const grant = { access_token: "test-sandbox-token", token_type: "Bearer", operations: ["toolbox:exec"], ports: [] };
const worker = "/usr/local/bin/canopy-worker";
const config = "/home/canopy/.config/canopy/worker.json";
const command = { user: "canopy", kind: "exec", state: "running", stdin: "open", keepLogs: "none" };
const relay = { ...command, id: "relay", argv: [worker, "pool-network"] };

const enroll = {
  ...command,
  id: "join",
  argv: [
    worker,
    "enroll",
    "--gateway",
    "https://127.0.0.1:9443",
    "--config",
    config,
    "--fingerprint",
    fingerprint,
    "--fixed-route",
  ],
};

const run = { ...command, id: "run", stdin: "closed", argv: [worker, "run", "--config", config] };
const exit = { reason: "exited", exitCode: 0 };
const written = () => new Response(null, { status: 204 });

test("Daytona separates the join key and invitation over scoped process stdin, then resumes only the relay", async () => {
  const paused = { ...sandbox, status: "paused" };

  const { tailscale, calls } = fixture(
    project,
    sandbox,
    { secrets: [] },
    grant,
    relay,
    written(),
    exit,
    enroll,
    written(),
    exit,
    run,
    project,
    sandbox,
    { id },
    paused,
    project,
    paused,
    { id },
    sandbox,
    { secrets: [] },
    grant,
    relay,
    written(),
    exit,
  );

  await tailscale.enroll(resource, "test-invitation", network);
  await tailscale.stop(resource);
  await tailscale.start(resource, network);

  const commands = [];
  const input = [];
  const steps = [];

  for (const request of calls) {
    expect(request.redirect).toBe("error");
    const isApi = request.url.startsWith(api + "/") && !request.url.startsWith(toolbox + "/");
    expect(request.headers.get("Authorization")).toBe(isApi ? "Bearer test-project-key" : "Bearer test-sandbox-token");
    const data = await request.text();

    if (isApi) {
      if (request.method === "POST") steps.push(request.url.slice(api.length));

      if (request.url.endsWith("/access-token"))
        expect(parseObject(data)).toEqual({ operations: ["toolbox:exec"], ports: [], ttl_seconds: 180 });
      continue;
    }

    const root = toolbox + "/" + id + "/processes";
    expect(request.url.startsWith(root)).toBe(true);

    if (request.url === root) commands.push(parseObject(data));

    if (request.url.endsWith("/stdin")) input.push([request.url.slice(root.length), parseObject(data)]);
  }

  const options = { kind: "exec", cwd: "/workspace", user: "canopy", env: { HOME: "/home/canopy" }, keepLogs: "none" };
  const route = { ...options, stdin: "open", argv: relay.argv, timeoutMs: 65_000 };
  const link = ["/relay/stdin", { data: JSON.stringify(network) + "\n", eof: true }];
  expect(commands).toEqual([
    route,
    { ...options, stdin: "open", argv: enroll.argv, timeoutMs: 45_000 },
    { ...options, stdin: "closed", argv: run.argv },
    route,
  ]);
  expect(input).toEqual([link, ["/join/stdin", { data: "test-invitation\n", eof: true }], link]);
  expect(steps).toEqual(
    ["access-token", "pause", "resume", "access-token"].map((step) => "/sandboxes/" + id + "/" + step),
  );
});

test("Daytona blocks attached secrets, altered limits and cold restarts", async () => {
  const { driver, calls, responses, tailscale } = fixture(project, { ...sandbox, status: "stopped" });
  await expect(tailscale.start(resource, { ...network, fingerprint: "ee".repeat(32) })).rejects.toThrow("Tailscale");
  await expect(driver.start(resource)).rejects.toThrow("resume");
  responses.push(project, { ...sandbox, memory_max_mib: 8192 });
  await expect(driver.enroll(resource, "invite")).rejects.toThrow("limits");
  responses.push(project, sandbox, { secrets: ["attached"] });
  await expect(driver.enroll(resource, "invite")).rejects.toThrow("Invalid Daytona response");

  expect(calls.every((r) => r.method === "GET" && r.url.startsWith(api + "/"))).toBe(true);
});

test("Daytona never forwards credentials to a custom regional proxy or follows toolbox redirects", async () => {
  const foreign = "https://proxy.daytona.com.evil.test/toolbox";

  const { driver, calls } = fixture(
    project,
    { ...sandbox, toolbox_proxy_url: foreign },
    { secrets: [] },
    grant,
    Response.redirect(foreign, 307),
  );

  await expect(driver.enroll(resource, "invite")).rejects.toThrow(/^Invalid Daytona response\.$/);
  expect(calls.every((r) => r.redirect === "error" && r.url.startsWith(api + "/"))).toBe(true);
  expect(calls.at(-1)?.url).toBe(toolbox + "/" + id + "/processes");
  expect(calls.at(-1)?.headers.get("Authorization")).toBe("Bearer test-sandbox-token");
});

test("Daytona does not transmit a join key after cancellation or an oversized response", async () => {
  const controller = new AbortController();
  const { tailscale, calls, responses } = fixture(project, sandbox, { secrets: [] }, grant);
  const driver = tailscale.withSignal!(controller.signal);

  responses.push(Response.json({ ...relay, description: "x".repeat(512 * 1024) }));
  await expect(driver.start(resource, network)).rejects.toThrow(/^Invalid Daytona response\.$/);

  responses.push(
    project,
    sandbox,
    { secrets: [] },
    grant,
    new Response(
      new ReadableStream(
        {
          pull(stream) {
            controller.abort(new Error("test-project-key"));
            stream.enqueue(Buffer.from(JSON.stringify(relay)));
            stream.close();
          },
        },
        { highWaterMark: 0 },
      ),
    ),
  );
  await expect(driver.start(resource, network)).rejects.toThrow(/^Daytona request interrupted\.$/);
  expect(calls.filter((r) => r.url.endsWith("/processes"))).toHaveLength(2);
  expect(calls.some((r) => r.url.endsWith("/stdin"))).toBe(false);
});

test("Daytona refuses a substituted process before writing the invitation and sanitizes transport failures", async () => {
  const { driver, calls, responses } = fixture(project, sandbox, { secrets: [] }, grant, {
    ...enroll,
    argv: ["different"],
  });

  await expect(driver.enroll(resource, "invite")).rejects.toThrow("Unexpected Daytona process");
  expect(calls.at(-1)?.url).toBe(toolbox + "/" + id + "/processes");

  const direct = {
    ...enroll,
    argv: [worker, "enroll", "--gateway", gatewayUrl, "--config", config, "--fingerprint", fingerprint],
  };

  responses.push(
    project,
    sandbox,
    { secrets: [] },
    grant,
    direct,
    new Error("test-project-key test-sandbox-token invite"),
  );
  await expect(driver.enroll(resource, "invite")).rejects.toThrow(/^Invalid Daytona response\.$/);
  expect(calls.filter((r) => r.url.endsWith("/stdin"))).toHaveLength(1);
  expect(calls.at(-1)?.url).toBe(toolbox + "/" + id + "/processes/join/stdin");
});
