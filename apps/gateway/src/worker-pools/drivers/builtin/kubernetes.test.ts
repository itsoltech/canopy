import "reflect-metadata";
import { expect, test } from "bun:test";
import { BasicConstraintsExtension, SubjectAlternativeNameExtension, X509CertificateGenerator } from "@peculiar/x509";
import { Schema } from "effect";
import { isDeepStrictEqual } from "node:util";
import type { PoolTemplate } from "../../driver.ts";
import { kubernetesApi } from "./kubernetes-api.ts";
import { kubernetes } from "./kubernetes.ts";

const template: PoolTemplate = {
  id: "build",
  name: "Build",
  driver: "external",
  image: "registry.example.com/worker@sha256:" + "a".repeat(64),
  gatewayUrl: "https://gateway.example.com:7443",
  fingerprint: "b".repeat(64),
  cpus: 2,
  memoryMb: 4096,
  size: "",
  ttlMinutes: 45,
  profileId: "build",
  provider: "codex",
  hourlyUsd: 1,
  command: "",
  projectIds: [],
};

const job = crypto.randomUUID();
const name = "canopy-" + job;
const namespace = "canopy-workers";
const root = "/api/v1/namespaces/" + namespace + "/";
const apiKey = crypto.randomUUID();
const enrollment = crypto.randomUUID();
const protocol = "v5.channel.k8s.io";

const network = {
  key: "tskey-auth-" + crypto.randomUUID(),
  fingerprint: template.fingerprint,
  gatewayUrl: "https://100.64.0.5:7443",
};

async function certificate(ip = "127.0.0.1") {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);

  const cert = await X509CertificateGenerator.createSelfSigned({
    name: "CN=" + ip,
    keys,
    signingAlgorithm: { name: "ECDSA", hash: "SHA-256" },
    extensions: [new BasicConstraintsExtension(true), new SubjectAlternativeNameExtension([{ type: "ip", value: ip }])],
  });

  const key = Buffer.from(await crypto.subtle.exportKey("pkcs8", keys.privateKey)).toString("base64");

  return { cert: cert.toString("pem"), key: `-----BEGIN PRIVATE KEY-----\n${key}\n-----END PRIVATE KEY-----\n` };
}

const manifest = Schema.Struct({
  apiVersion: Schema.Literal("v1"),
  kind: Schema.String,
  metadata: Schema.Struct({
    name: Schema.String,
    namespace: Schema.String,
    labels: Schema.Record(Schema.String, Schema.String),
  }),
  spec: Schema.JsonObject,
});

const parse = Schema.decodeUnknownSync(manifest);
const ready = { phase: "Running", conditions: [{ type: "Ready", status: "True" }] };

type Version = { uid: string; resourceVersion: string; deletionTimestamp?: string };

function stored(value: typeof manifest.Type) {
  const version: Version = {
    uid: crypto.randomUUID(),
    resourceVersion: "1",
  };

  const status: typeof ready = { phase: "Pending", conditions: [] };

  return {
    ...value,
    metadata: {
      ...value.metadata,
      labels: { ...value.metadata.labels },
      ...version,
    },
    status,
  };
}

// Only the Kubernetes peer is simulated. The driver uses its real HTTPS and WSS clients.
async function fixture(ip?: string, onUpgrade?: () => void) {
  const tls = await certificate(ip);
  const resources = new Map<string, ReturnType<typeof stored>>();
  const writes: { manifest: typeof manifest.Type; dryRun: string | null }[] = [];
  const deletes: string[] = [];
  const requests: URL[] = [];
  const commands: URLSearchParams[] = [];
  const inputs: Buffer[] = [];
  const watches: string[] = [];

  const behavior = {
    rejectPod: false,
    redirect: "",
    failExec: false,
    swapPod: false,
    refuseDelete: false,
    proxyError: false,
  };

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    tls,
    async fetch(request, server) {
      const url = new URL(request.url);
      requests.push(url);

      if (request.headers.get("authorization") !== "Bearer " + apiKey) return new Response(null, { status: 401 });
      const match = /^([a-z]+)(?:\/([a-z0-9-]+))?(\/exec)?$/.exec(url.pathname.slice(root.length));
      const path = match?.[1];

      if (!url.pathname.startsWith(root) || !path || (match?.[2] && match[2] !== name))
        return new Response(null, { status: 400 });
      const current = resources.get(path);
      const query = url.searchParams;

      if (behavior.redirect && url.pathname.endsWith(behavior.redirect))
        return Response.redirect(server.url.origin + "/unexpected");

      if (match?.[3]) {
        if (!current || path !== "pods" || request.headers.get("sec-websocket-protocol") !== protocol)
          return new Response(null, { status: 400 });
        commands.push(query);

        if (behavior.swapPod) current.metadata.uid = crypto.randomUUID();

        if (server.upgrade(request, { headers: { "sec-websocket-protocol": protocol } })) {
          onUpgrade?.();

          return;
        }

        return new Response(null, { status: 400 });
      }

      if (request.method === "POST") {
        const value = parse(await request.json());
        const dryRun = query.get("dryRun");
        writes.push({ manifest: value, dryRun });

        if (behavior.rejectPod && path === "pods") return new Response(apiKey, { status: 403 });

        if (dryRun) return Response.json(value, { status: 201 });
        const created = stored(value);
        resources.set(path, created);

        return Response.json(created, { status: 201 });
      }

      if (behavior.proxyError) return new Response(null, { status: 404 });

      if (!current)
        return Response.json({ kind: "Status", reason: "NotFound", details: { kind: path, name } }, { status: 404 });
      const meta = current.metadata;

      if (request.method === "DELETE") {
        const body = await request.json();

        const check = Schema.is(
          Schema.Struct({
            kind: Schema.Literal("DeleteOptions"),
            preconditions: Schema.Struct({
              uid: Schema.Literal(meta.uid),
              resourceVersion: Schema.Literal(meta.resourceVersion),
            }),
          }),
        );

        if (!check(body) || behavior.refuseDelete) return new Response(null, { status: 409 });
        meta.deletionTimestamp = new Date().toISOString();
        meta.resourceVersion = "3";
        deletes.push(path);

        return Response.json(current, { status: 202 });
      }

      if (query.get("watch") === "true") {
        if (
          query.get("fieldSelector") !== "metadata.name=" + name ||
          query.get("resourceVersion") !== meta.resourceVersion
        )
          return new Response(null, { status: 400 });
        watches.push(path);
        const previous = JSON.stringify({ type: "MODIFIED", object: current });

        if (meta.deletionTimestamp) resources.delete(path);
        else current.status = ready;
        meta.resourceVersion = "2";
        const last = JSON.stringify({ type: meta.deletionTimestamp ? "DELETED" : "MODIFIED", object: current });

        return new Response(previous + "\n" + last + "\n");
      }

      return Response.json(current);
    },
    websocket: {
      message(socket, message) {
        if (!Buffer.isBuffer(message)) return socket.close();

        if (message[0] === 0) {
          inputs.push(message.subarray(1));

          return;
        }

        if (message.equals(Buffer.from([255, 0]))) {
          const status = behavior.failExec ? { status: "Failure", message: enrollment } : { status: "Success" };
          socket.send(Buffer.from("\x03" + JSON.stringify(status)));
        }

        socket.close();
      },
    },
  });

  const access = {
    infrastructure: "kubernetes",
    settings: { server: server.url.origin, namespace },
    credentials: { caCertificate: tls.cert, apiKey },
  };

  return {
    driver: kubernetes(template, access),
    access,
    resources,
    writes,
    deletes,
    watches,
    requests,
    commands,
    inputs,
    behavior,
    stop: () => server.stop(true),
  };
}

test("Kubernetes uses a server dry run, watches readiness and keeps the original claim across stops and retries", async () => {
  const f = await fixture();
  const { driver, resources, writes } = f;

  try {
    await driver.probe!();
    expect(writes.map(({ manifest, dryRun }) => [manifest.kind, dryRun])).toEqual([
      ["PersistentVolumeClaim", "All"],
      ["Pod", "All"],
    ]);
    expect(await driver.inspect(job)).toBe("missing");
    await expect(driver.start(job)).rejects.toThrow("Kubernetes");
    expect(await driver.create(job)).toBe(job);
    expect(await driver.inspect(job)).toBe("running");
    expect(await driver.create(job)).toBe(job);
    expect(writes.length).toBe(4);
    const claim = resources.get("persistentvolumeclaims")!;
    const pod = resources.get("pods")!;

    for (const resource of [claim, pod]) {
      expect(resource.metadata).toMatchObject({
        name,
        namespace,
        labels: { "canopy.dev/job": job, "canopy.dev/pool": template.id },
      });
    }

    expect(claim.spec).toMatchObject({ accessModes: ["ReadWriteOnce"], resources: { requests: { storage: "20Gi" } } });
    expect(pod.spec).toMatchObject({
      activeDeadlineSeconds: 2700,
      automountServiceAccountToken: false,
      enableServiceLinks: false,
      restartPolicy: "Never",
      securityContext: {
        runAsNonRoot: true,
        runAsUser: 10001,
        fsGroup: 10001,
        seccompProfile: { type: "RuntimeDefault" },
      },
      volumes: [{ name: "state", persistentVolumeClaim: { claimName: name } }],
      containers: [
        {
          name: "worker",
          image: template.image,
          securityContext: { allowPrivilegeEscalation: false, capabilities: { drop: ["ALL"] } },
          resources: { limits: { cpu: "2", memory: "4096Mi" } },
        },
      ],
    });
    await driver.enroll(job, enrollment);
    expect(f.commands[0]?.getAll("command")).toContain(template.gatewayUrl);
    expect(f.commands[0]?.getAll("command")).not.toContain("--fixed-route");
    expect(f.inputs[0]?.toString() === enrollment + "\n").toBe(true);
    await driver.stop(job);
    expect(await driver.inspect(job)).toBe("stopped");
    await driver.start(job);
    expect(resources.get("persistentvolumeclaims")?.metadata.uid).toBe(claim.metadata.uid);
    expect(resources.get("pods")?.metadata.uid).not.toBe(pod.metadata.uid);
    expect(f.commands).toHaveLength(1);
    await driver.destroy(job);
    await driver.destroy(job);
    expect(f.deletes).toEqual(["pods", "pods", "persistentvolumeclaims"]);
    expect(f.watches).toEqual(["pods", "pods", "pods", "pods", "persistentvolumeclaims"]);
    expect(await driver.inspect(job)).toBe("missing");
  } finally {
    await f.stop();
  }
});

test("Kubernetes sends the Tailscale key and invite on separate v5 stdin streams, with fresh network readiness on resume", async () => {
  const f = await fixture();
  const driver = kubernetes({ ...template, tailscale: true }, f.access);

  try {
    await driver.create(job);
    expect(f.resources.get("pods")?.spec["volumes"]).toContainEqual({
      name: "network",
      emptyDir: { medium: "Memory" },
    });
    await expect(driver.enroll(job, enrollment)).rejects.toThrow("Kubernetes");
    await expect(driver.enroll(job, enrollment, { ...network, fingerprint: "f".repeat(64) })).rejects.toThrow(
      "Kubernetes",
    );
    expect(f.commands).toHaveLength(0);
    await driver.enroll(job, enrollment, network);
    await driver.stop(job);
    const renewed = { ...network, key: "tskey-auth-" + crypto.randomUUID() };
    await driver.start(job, renewed);
    expect(f.commands).toHaveLength(3);

    for (const query of f.commands) {
      expect(query.get("stdin")).toBe("true");
      expect(query.get("container")).toBe("worker");
    }

    const commands = f.commands.map((q) => q.getAll("command"));
    expect(commands[0]?.[2]).toBe("/usr/local/bin/canopy-worker pool-network && touch /run/canopy/network.ready");
    expect(commands[1]).toContain("https://127.0.0.1:9443");
    expect(commands[1]).toContain("--fixed-route");
    expect(commands[2]?.[2]).toContain("test -s /home/canopy/.config/canopy/worker.json");
    expect(isDeepStrictEqual(JSON.parse(f.inputs[0]!.toString()), network)).toBe(true);
    expect(f.inputs[1]?.toString() === enrollment + "\n").toBe(true);
    expect(isDeepStrictEqual(JSON.parse(f.inputs[2]!.toString()), renewed)).toBe(true);
    const exposed = JSON.stringify([f.requests, f.writes]);

    for (const secret of [apiKey, enrollment, network.key, renewed.key]) expect(exposed.includes(secret)).toBe(false);
  } finally {
    await f.stop();
  }
});

test("Kubernetes refuses foreign ownership, replacement during the exec upgrade and unconfirmed deletion", async () => {
  const f = await fixture();
  const { driver, resources, behavior } = f;

  try {
    await driver.create(job);
    const pod = resources.get("pods")!;
    pod.metadata.labels["canopy.dev/pool"] = "foreign";
    await expect(driver.enroll(job, enrollment)).rejects.toThrow("Kubernetes");
    await expect(driver.destroy(job)).rejects.toThrow("Kubernetes");
    pod.metadata.labels["canopy.dev/pool"] = template.id;
    await expect(
      kubernetes({ ...template, image: "other@sha256:" + "c".repeat(64) }, f.access).enroll(job, enrollment),
    ).rejects.toThrow("Kubernetes");
    expect(f.commands).toHaveLength(0);
    behavior.swapPod = true;
    await expect(driver.enroll(job, enrollment)).rejects.toThrow("Kubernetes");
    expect(f.commands).toHaveLength(1);
    expect(f.inputs).toHaveLength(0);
    behavior.refuseDelete = true;
    await expect(driver.destroy(job)).rejects.toThrow("Kubernetes");
    expect(f.deletes).toHaveLength(0);
    behavior.refuseDelete = false;
    behavior.proxyError = true;
    await expect(driver.destroy(job)).rejects.toThrow("Kubernetes");
    behavior.proxyError = false;
    resources.get("persistentvolumeclaims")!.metadata.labels["canopy.dev/job"] = crypto.randomUUID();
    await expect(driver.destroy(job)).rejects.toThrow("Kubernetes");
    expect(f.deletes).toEqual(["pods"]);
  } finally {
    await f.stop();
  }
});

test("Kubernetes recovers a partial allocation and rejects failed exec even when the WebSocket closes normally", async () => {
  const f = await fixture();
  const { driver, behavior } = f;

  try {
    behavior.rejectPod = true;
    await expect(driver.create(job)).rejects.toThrow(/^The Kubernetes operation failed\.$/);
    await driver.destroy(job);
    expect(f.deletes).toEqual(["persistentvolumeclaims"]);
    behavior.rejectPod = false;
    await driver.create(job);
    behavior.failExec = true;
    await expect(driver.enroll(job, enrollment)).rejects.toThrow(/^The Kubernetes operation failed\.$/);
    expect(f.inputs).toHaveLength(1);
  } finally {
    await f.stop();
  }
});

test("Cancelling Kubernetes exec at upgrade withholds the invite and leaves the allocation available for cleanup", async () => {
  const controller = new AbortController();
  const f = await fixture(undefined, () => controller.abort(new Error(enrollment)));

  try {
    await f.driver.create(job);
    const operation = f.driver.withSignal!(controller.signal);
    await expect(operation.enroll(job, enrollment)).rejects.toThrow(/^The Kubernetes operation failed\.$/);
    expect(f.commands).toHaveLength(1);
    expect(f.inputs).toHaveLength(0);
    await f.driver.destroy(job);
    expect(f.deletes).toEqual(["pods", "persistentvolumeclaims"]);
  } finally {
    await f.stop();
  }
});

test("Kubernetes authenticates its HTTPS endpoint and refuses HTTP and WebSocket redirects", async () => {
  const wrongHost = await fixture("127.0.0.2");
  const f = await fixture();

  try {
    await expect(wrongHost.driver.probe!()).rejects.toThrow("Kubernetes");
    expect(wrongHost.requests).toHaveLength(0);
    const wrongCA = { ...f.access, credentials: wrongHost.access.credentials };
    await expect(kubernetes(template, wrongCA).probe!()).rejects.toThrow("Kubernetes");

    // Test the WSS trust boundary directly, since a rejected HTTPS lookup prevents exec.
    for (const access of [wrongHost.access, wrongCA]) {
      const api = kubernetesApi(access, template.id, job, AbortSignal.timeout(3000));
      await expect(api.exec(["true"], "", async () => {}, 3)).rejects.toThrow("Kubernetes");
    }

    expect(wrongHost.requests).toHaveLength(0);
    expect(f.requests).toHaveLength(0);
    f.behavior.redirect = "/persistentvolumeclaims";
    await expect(f.driver.probe!()).rejects.toThrow("Kubernetes");
    f.behavior.redirect = "/exec";
    await f.driver.create(job);
    await expect(f.driver.enroll(job, enrollment)).rejects.toThrow("Kubernetes");
    expect(f.requests.some((url) => url.pathname.endsWith("/exec"))).toBe(true);
    expect(f.requests.some((url) => url.pathname === "/unexpected")).toBe(false);
  } finally {
    await f.stop();
    await wrongHost.stop();
  }
});
