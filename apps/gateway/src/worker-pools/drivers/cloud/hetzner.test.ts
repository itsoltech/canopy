import { type JsonObject, parseObject } from "@canopy/domain/json";
import { expect, test } from "bun:test";
import { LaunchRejected } from "../../driver.ts";
import { hetzner } from "./hetzner.ts";
import type { CloudOptions } from "./provider.ts";

const options: CloudOptions = {
  access: { infrastructure: "hetzner", settings: {}, credentials: { apiKey: "example" } },
  template: {
    id: "build",
    name: "Build",
    driver: "external",
    image: "canopy:auto",
    size: "cpx22",
    cpus: 2,
    memoryMb: 4096,
    provider: "codex",
    profileId: "build",
    projectIds: [],
    ttlMinutes: 45,
    hourlyUsd: 0.1,
    command: "",
    gatewayUrl: "",
    fingerprint: "",
  },
};

const id = "0bdb8379-086b-44bf-83a8-39c531c40166";
const nonce = "abcdef0123456789abcdef0123456789";
const name = "canopy-" + id;
const labels = { "canopy-pool": "build", "canopy-job": id, "canopy-allocation": nonce };
const launch = { publicKey: "ssh-ed25519 test", sourceIp: "1.1.1.1", userData: "#!/bin/sh\nexit 0" };

const image = {
  id: 21,
  name: "ubuntu-24.04",
  type: "system",
  architecture: "x86",
  deprecation: null,
  status: "available",
};

const action = { id: 80, command: "create_server", status: "success", resources: [{ type: "server", id: 42 }] };
const meta = { pagination: { next_page: null } };
const created = (body: JsonObject) => Response.json(body, { status: 201 });
const missing = () => Response.json({ error: { code: "not_found" } }, { status: 404 });
const empty = () => new Response(null, { status: 204 });

class Project {
  readonly requests: { operation: string; body: JsonObject }[] = [];
  readonly assets = new Map<string, JsonObject>();
  readonly overrides = new Map<string, () => Response>();
  readonly size = {
    name: "cpx22",
    cores: 2,
    memory: 4,
    architecture: "x86",
    locations: [{ name: "nbg1", available: true }],
  };
  loseReply = "";
  failed = "";
  readonly send = async (request: Request) => {
    const url = new URL(request.url);

    if (
      url.origin !== "https://api.hetzner.cloud" ||
      !url.pathname.startsWith("/v1/") ||
      request.redirect !== "error" ||
      request.headers.get("authorization") !== "Bearer example"
    )
      throw new Error("Unexpected request");
    const path = url.pathname.slice(4) + url.search;
    const operation = request.method + " " + path;
    const body = parseObject(await request.text());
    this.requests.push({ operation, body });
    const result = this.overrides.get(operation)?.() ?? this.reply(operation, body);

    if (this.loseReply === operation) throw new Error("Transport error containing private details.");

    return result;
  };

  change(resource: string, fields: JsonObject) {
    this.assets.set(resource, { ...this.assets.get(resource), ...fields });
  }

  private reply(operation: string, body: JsonObject) {
    const server = this.assets.get("servers");
    const firewall = this.assets.get("firewalls");

    switch (operation) {
      case "GET server_types?name=cpx22":
        return Response.json({ server_types: [this.size], meta });
      case "GET images?name=ubuntu-24.04&type=system&architecture=x86":
        return Response.json({ images: [image], meta });
      case "POST firewalls":
        this.change("firewalls", { ...body, id: 3, applied_to: [] });

        return created({ firewall: this.assets.get("firewalls")!, actions: [] });
      case "PUT firewalls/3":
        this.change("firewalls", body);

        return Response.json({ firewall: this.assets.get("firewalls") });
      case "GET firewalls/3":
        return Response.json({ firewall });
      case "POST firewalls/3/actions/set_rules":
        this.change("firewalls", body);

        return created({ actions: [] });
      case "POST ssh_keys":
        this.change("ssh_keys", { ...body, id: 4 });

        return created({ ssh_key: this.assets.get("ssh_keys")! });
      case "POST primary_ips":
        this.change("primary_ips", { ...body, id: 5, ip: "8.8.8.8", assignee_id: null });

        return created({ primary_ip: this.assets.get("primary_ips")! });
      case "GET primary_ips/5":
        return this.assets.has("primary_ips")
          ? Response.json({ primary_ip: this.assets.get("primary_ips") })
          : missing();
      case "POST servers": {
        const vm = {
          id: 42,
          name,
          labels,
          status: "running",
          locked: false,
          location: { name: "nbg1" },
          server_type: { name: "cpx22" },
          image,
          rescue_enabled: false,
          iso: null,
          backup_window: null,
          private_net: [],
          public_net: {
            ipv4: { id: 5, ip: "8.8.8.8", blocked: false },
            ipv6: null,
            floating_ips: [],
            firewalls: [{ id: 3, status: "applied" }],
          },
        };

        if (this.failed !== "create_server") {
          this.change("servers", vm);
          this.change("primary_ips", { assignee_id: 42 });
          this.change("firewalls", { applied_to: [{ type: "server", server: { id: 42 } }] });
        }

        const start = { ...action, id: 81, command: "start_server" };

        return created({
          server: vm,
          root_password: null,
          action: this.failed === "create_server" ? { ...action, status: "error" } : action,
          next_actions: [this.failed === "start_server" ? { ...start, status: "error" } : start],
        });
      }

      case "GET servers/42":
        return server ? Response.json({ server }) : missing();
      case "POST servers/42/actions/poweron":
      case "POST servers/42/actions/shutdown":
        this.change("servers", { status: operation.endsWith("poweron") ? "running" : "off" });

        return created({
          action: { ...action, command: operation.endsWith("poweron") ? "start_server" : "shutdown_server" },
        });
      case "DELETE servers/42":
        this.assets.delete("servers");
        this.assets.delete("primary_ips");
        this.change("firewalls", { applied_to: [] });

        return Response.json({ action: { ...action, command: "delete_server" } });
      case "DELETE ssh_keys/4":
      case "DELETE primary_ips/5":
      case "DELETE firewalls/3":
        this.assets.delete(operation.slice(7, -2));

        return empty();
    }

    for (const resource of ["servers", "firewalls", "ssh_keys", "primary_ips"]) {
      if (operation === "GET " + resource + "?name=" + name) {
        const asset = this.assets.get(resource);

        return Response.json({ [resource]: asset ? [asset] : [], meta });
      }
    }

    throw new Error("Unexpected Hetzner endpoint.");
  }
}

async function fixture() {
  const project = new Project();
  const provider = hetzner(options, project.send);
  const scope = await provider.scope!();

  return { project, provider, job: { id, nonce, scope }, pinned: { id, nonce, scope, server: "42" } };
}

test("Hetzner preflight checks actual x86 capacity and the system image before spending", async () => {
  const { project, provider, job } = await fixture();
  await provider.probe();
  project.size.memory = 8;
  await expect(provider.create(job, launch)).rejects.toBeInstanceOf(LaunchRejected);
  project.size.memory = 4;
  project.size.locations = [{ name: "nbg1", available: false }];
  await expect(provider.probe()).rejects.toThrow("server type");
  project.size.locations = [{ name: "nbg1", available: true }];
  project.overrides.set("GET images?name=ubuntu-24.04&type=system&architecture=x86", () =>
    Response.json({ images: [{ ...image, type: "snapshot" }], meta }),
  );
  await expect(provider.create(job, launch)).rejects.toBeInstanceOf(LaunchRejected);
  expect(project.requests.every((request) => request.operation.startsWith("GET "))).toBe(true);
});

test("Hetzner assigns a per-instance SSH key and only the gateway /32, then replaces that rule on reconnect", async () => {
  const { project, provider, job, pinned } = await fixture();
  expect(await provider.create(job, launch)).toBe("42");
  const posts = project.requests.filter((r) => r.operation.startsWith("POST "));
  expect(posts).toEqual([
    {
      operation: "POST firewalls",
      body: { name, labels, rules: [{ direction: "in", protocol: "tcp", port: "22", source_ips: ["1.1.1.1/32"] }] },
    },
    { operation: "POST ssh_keys", body: { name, labels, public_key: launch.publicKey } },
    { operation: "POST primary_ips", body: { name, labels, auto_delete: true, type: "ipv4", location: "nbg1" } },
    {
      operation: "POST servers",
      body: {
        name,
        labels,
        image: "21",
        server_type: "cpx22",
        location: "nbg1",
        start_after_create: true,
        public_net: { enable_ipv4: true, enable_ipv6: false, ipv4: 5 },
        ssh_keys: [4],
        firewalls: [{ firewall: 3 }],
        user_data: launch.userData,
      },
    },
  ]);
  expect(await provider.inspect(pinned)).toEqual({ server: "42", state: "running", address: "8.8.8.8" });
  await provider.allow(pinned, launch.sourceIp);
  await provider.allow(pinned, "9.9.9.9");
  expect(project.requests.filter((r) => r.operation.endsWith("/set_rules"))).toEqual([
    {
      operation: "POST firewalls/3/actions/set_rules",
      body: { rules: [{ direction: "in", protocol: "tcp", port: "22", source_ips: ["9.9.9.9/32"] }] },
    },
  ]);
  await provider.stop(pinned);
  expect((await provider.inspect(pinned))?.state).toBe("stopped");
  await provider.start(pinned);
  project.change("servers", { locked: true });
  expect(await provider.inspect(pinned)).toEqual({ server: "42", state: "pending" });
  project.change("servers", { locked: false });
  await provider.destroy(pinned);
  expect(project.assets.size).toBe(0);
  expect(await provider.inspect(pinned)).toBeUndefined();
});

test("Hetzner refuses changed project, ownership or shared firewall before mutation", async () => {
  const { project, provider, job, pinned } = await fixture();
  await provider.create(job, launch);
  project.requests.length = 0;

  const changed = hetzner(
    { ...options, access: { ...options.access, credentials: { apiKey: "another" } } },
    project.send,
  );

  await expect(changed.destroy(pinned)).rejects.toThrow("original");
  expect(project.requests).toHaveLength(0);
  await expect(provider.allow(pinned, "0.0.0.0/0")).rejects.toThrow("IPv4");
  project.change("servers", { labels: { ...labels, "canopy-job": "another" } });

  for (const change of [provider.stop, provider.start, provider.destroy])
    await expect(change(pinned)).rejects.toThrow("ownership");
  project.change("servers", { labels });
  project.change("firewalls", {
    applied_to: [
      { type: "server", server: { id: 42 } },
      { type: "server", server: { id: 7 } },
    ],
  });
  await expect(provider.allow(pinned, "9.9.9.9")).rejects.toThrow("one matching");
  project.change("firewalls", { labels: { ...labels, "canopy-pool": "another" } });
  await expect(provider.allow(pinned, "9.9.9.9")).rejects.toThrow("ownership");
  project.change("firewalls", { labels });
  project.change("primary_ips", { labels: { ...labels, "canopy-allocation": "another" } });
  await expect(provider.destroy(pinned)).rejects.toThrow("ownership");
  expect(project.requests.every((request) => request.operation.startsWith("GET "))).toBe(true);
});

test("a lost Hetzner supporting-resource response still permits cleanup by job after restart", async () => {
  for (const kind of ["firewalls", "ssh_keys", "primary_ips"]) {
    const { project, provider, job } = await fixture();
    project.loseReply = "POST " + kind;
    await expect(provider.create(job, launch)).rejects.toThrow("Could not verify the Hetzner response.");
    await hetzner(options, project.send).destroy(job);
    expect(project.assets.size).toBe(0);
  }
});

test("an unconfirmed IPv4 allocation remains recoverable until the tagged IP appears", async () => {
  const { project, provider, job } = await fixture();
  project.loseReply = "POST primary_ips";
  await expect(provider.create(job, launch)).rejects.toThrow("Could not verify");
  const restart = hetzner(options, project.send);
  const list = "GET primary_ips?name=" + name;
  project.overrides.set(list, () => Response.json({ primary_ips: [], meta }));
  await expect(restart.destroy(job)).rejects.toThrow("uncertain");
  expect(project.requests.some((r) => r.operation.startsWith("DELETE "))).toBe(false);
  project.overrides.delete(list);
  await restart.destroy(job);
  expect(project.requests.some((r) => r.operation === "DELETE primary_ips/5")).toBe(true);
});

test("a lost server response cannot release an unseen Hetzner launch or trigger a second create", async () => {
  const { project, provider, job } = await fixture();
  project.loseReply = "POST servers";
  await expect(provider.create(job, launch)).rejects.toThrow("Could not verify the Hetzner response.");
  const restart = hetzner(options, project.send);
  const list = "GET servers?name=" + name;
  project.overrides.set(list, () => Response.json({ servers: [], meta }));
  project.change("firewalls", { applied_to: [] });
  expect((await restart.inspect(job))?.state).toBe("pending");
  await expect(restart.destroy(job)).rejects.toThrow("uncertain");
  expect(project.requests.some((r) => r.operation.startsWith("DELETE "))).toBe(false);
  project.overrides.delete(list);
  project.change("servers", { status: "initializing" });
  await expect(restart.destroy(job)).rejects.toThrow("Cannot safely delete");
  project.change("servers", { image: null, status: "running" });
  expect((await restart.inspect(job))?.server).toBe("42");
  await restart.destroy(job);
  expect(project.requests.filter((r) => r.operation === "POST servers")).toHaveLength(1);
  expect(project.assets.size).toBe(0);
});

test("only the original failed create_server plus renewed absence releases an unseen allocation", async () => {
  const { project, provider, job } = await fixture();
  project.failed = "create_server";
  await expect(provider.create(job, launch)).rejects.toThrow("did not complete");
  const restart = hetzner(options, project.send);
  const failed = { ...action, status: "error" };

  for (const unrelated of [
    { ...failed, command: "start_server" },
    { ...failed, id: 81 },
    { ...failed, resources: [{ id: 43, type: "server" }] },
  ]) {
    project.overrides.set("GET actions/80", () => Response.json({ action: unrelated }));
    await expect(restart.destroy(job)).rejects.toThrow("uncertain");
  }

  project.overrides.set("GET actions/80", () => {
    project.overrides.set("GET servers/42", () => Response.json({ error: { code: "access_denied" } }, { status: 404 }));

    return Response.json({ action: failed });
  });
  await expect(restart.inspect(job)).rejects.toThrow("Could not verify");
  project.overrides.set("GET actions/80", () => Response.json({ action: failed }));
  project.overrides.delete("GET servers/42");
  await restart.destroy(job);
  expect(project.assets.size).toBe(0);
  expect(project.requests.some((r) => r.operation === "DELETE servers/42")).toBe(false);
});

test("failed power-on leaves a billable server and unconfirmed deletion keeps support resources for retry", async () => {
  const { project, provider, job } = await fixture();
  project.failed = "start_server";
  await expect(provider.create(job, launch)).rejects.toThrow("did not complete");
  project.overrides.set("DELETE servers/42", () => Response.json({ action: { ...action, command: "delete_server" } }));
  await expect(provider.destroy(job)).rejects.toThrow("still deleting");
  expect(project.requests.filter((r) => r.operation.startsWith("DELETE ")).map((r) => r.operation)).toEqual([
    "DELETE servers/42",
  ]);
  project.overrides.delete("DELETE servers/42");
  project.overrides.set("DELETE ssh_keys/4", empty);
  await expect(provider.destroy(job)).rejects.toThrow("confirmed deletion");
  project.overrides.delete("DELETE ssh_keys/4");
  await hetzner(options, project.send).destroy(job);
  expect(project.assets.size).toBe(0);
});

test("a lost server deletion response recovers the remaining firewall and key after automatic IP removal", async () => {
  const { project, provider, job, pinned } = await fixture();
  await provider.create(job, launch);
  project.loseReply = "DELETE servers/42";
  await expect(provider.destroy(pinned)).rejects.toThrow("Could not verify");
  await hetzner(options, project.send).destroy(pinned);
  expect(project.requests.filter((r) => r.operation === "DELETE servers/42")).toHaveLength(1);
  expect(project.assets.size).toBe(0);
});

test("capacity refusal after IP creation still cleans up, while the initial rejection releases immediately", async () => {
  const { project, provider, job } = await fixture();
  const reject = () => Response.json({ error: { code: "resource_unavailable" } }, { status: 412 });
  project.overrides.set("POST firewalls", reject);
  await expect(provider.create(job, launch)).rejects.toBeInstanceOf(LaunchRejected);
  project.overrides.delete("POST firewalls");
  project.overrides.set("POST servers", reject);
  await expect(provider.create(job, launch)).rejects.toThrow("rejected");
  await hetzner(options, project.send).destroy(job);
  expect(project.assets.size).toBe(0);
});

test("oversized or truncated responses cannot prove absence and provider errors stay private", async () => {
  const { project, provider, job } = await fixture();
  const list = "GET servers?name=" + name;

  for (const invalid of [
    () => new Response(" ".repeat(2_000_001) + JSON.stringify({ servers: [], meta })),
    () => Response.json({ servers: [], meta: { pagination: { next_page: 2 } } }),
    () => Response.json({ error: { code: "access_denied", message: "private details" } }, { status: 403 }),
    () => Response.redirect("https://example.com/"),
  ]) {
    project.overrides.set(list, invalid);
    await expect(provider.inspect(job)).rejects.toThrow(/^Could not verify the Hetzner response\.$/);
  }
});
