import { Option, Schema } from "effect";
import { X509Certificate } from "node:crypto";
import type { ManagedAccess } from "../../driver.ts";
import { poolJobId } from "../enrollment.ts";

const paths = { Pod: "pods", PersistentVolumeClaim: "persistentvolumeclaims" };

type Kind = keyof typeof paths;

const resource = Schema.Struct({
  apiVersion: Schema.Literal("v1"),
  kind: Schema.Literals(["Pod", "PersistentVolumeClaim"]),
  metadata: Schema.Struct({
    namespace: Schema.String,
    name: Schema.String,
    uid: Schema.NonEmptyString,
    resourceVersion: Schema.NonEmptyString,
    labels: Schema.Record(Schema.String, Schema.String),
    deletionTimestamp: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
  spec: Schema.JsonObject,
  status: Schema.optionalKey(
    Schema.Struct({
      phase: Schema.optionalKey(Schema.String),
      conditions: Schema.optionalKey(Schema.Array(Schema.Struct({ type: Schema.String, status: Schema.String }))),
    }),
  ),
});

export type Resource = typeof resource.Type;

const decodeResource = Schema.decodeUnknownSync(Schema.fromJsonString(resource));

const notFound = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      kind: Schema.Literal("Status"),
      reason: Schema.Literal("NotFound"),
      details: Schema.Struct({ name: Schema.String, kind: Schema.String }),
    }),
  ),
);

const decodeChange = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      type: Schema.Literals(["ADDED", "MODIFIED", "DELETED"]),
      object: resource,
    }),
  ),
);

const protocol = "v5.channel.k8s.io";

const execStatus = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ status: Schema.Literals(["Success", "Failure"]) })),
);

function cluster({ infrastructure, settings, credentials }: ManagedAccess) {
  const server = settings["server"] ?? "";
  const namespace = settings["namespace"] ?? "";
  const token = credentials["apiKey"] ?? "";
  const ca = credentials["caCertificate"]?.trim() ?? "";
  const url = URL.parse(server);

  if (
    infrastructure !== "kubernetes" ||
    !url ||
    url.port === "0" ||
    !/^https:\/\/(?:[a-z\d.-]+|\[[a-f\d:.]+\])(?::\d{1,5})?\/?$/i.test(server) ||
    !/^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/.test(namespace) ||
    !/^[!-~]{1,4096}$/.test(token) ||
    !ca.startsWith("-----BEGIN CERTIFICATE-----") ||
    !new X509Certificate(ca).ca
  )
    throw new Error("Invalid Kubernetes connection.");

  return {
    base: `${url.origin}/api/v1/namespaces/${namespace}/`,
    namespace,
    headers: { Authorization: "Bearer " + token },
    tls: { ca, rejectUnauthorized: true },
  };
}

async function* read(response: Response, max: number) {
  if ((!response.ok && response.status !== 404) || !response.body) {
    await response.body?.cancel();
    throw new Error("Kubernetes request failed.");
  }

  const decoder = new TextDecoder("utf-8", { fatal: true });

  for await (const chunk of response.body) {
    max -= chunk.byteLength;

    if (max < 0) throw new Error("Kubernetes response too large.");
    yield decoder.decode(chunk, { stream: true });
  }

  yield decoder.decode();
}

async function* changes(response: Response) {
  let buffer = "";

  for await (const text of read(response, 8 * 1024 * 1024)) {
    const lines = (buffer + text).split("\n");
    buffer = lines.pop()!;

    for (const line of lines) if (line) yield decodeChange(line);
  }

  if (buffer) yield decodeChange(buffer);
}

type Authorization = Pick<ReturnType<typeof cluster>, "headers" | "tls">;

// SAFETY: the gateway runs in Bun. Projects importing it with lib.dom enabled
// otherwise see only the browser constructor, without TLS options or terminate().
const GatewaySocket = WebSocket as typeof WebSocket & {
  new (url: URL, options: Bun.WebSocketOptions): Bun.WebSocket;
};

async function execute(url: URL, auth: Authorization, signal: AbortSignal, input: string, verify: () => Promise<void>) {
  signal.throwIfAborted();
  const socket = new GatewaySocket(url, { ...auth, protocols: protocol, perMessageDeflate: false });
  const result = Promise.withResolvers<void>();
  const fail = () => result.reject(new Error("Kubernetes exec failed."));
  let received = 0;
  let sent = false;
  const status: Buffer[] = [];

  signal.addEventListener("abort", fail, { once: true });
  socket.onerror = socket.onclose = fail;
  socket.onopen = async () => {
    try {
      if (socket.protocol !== protocol) return fail();
      // Exec has no UID precondition. Check the original Pod again after the upgrade
      // and before sending either the enrollment token or the Tailscale key.
      await verify();

      if (signal.aborted || socket.readyState !== WebSocket.OPEN) return fail();
      socket.send(Buffer.from("\0" + input + "\n"));
      // v5 closes just stdin. The command's final Status still arrives on channel 3.
      socket.send(Uint8Array.of(255, 0));
      sent = true;
    } catch {
      fail();
    }
  };

  socket.onmessage = ({ data }) => {
    if (!Buffer.isBuffer(data) || !data.length) return fail();
    received += data.length;

    if (received > 4096) return fail();

    if (data[0] !== 3 || data.length === 1) return;

    if (!sent) return fail();
    status.push(data.subarray(1));

    const reply = Option.getOrUndefined(execStatus(Buffer.concat(status).toString()));

    if (reply?.status === "Success") result.resolve();
    else if (reply) fail();
  };

  try {
    await result.promise;
  } finally {
    signal.removeEventListener("abort", fail);
    socket.terminate();
  }
}

export function kubernetesApi(access: ManagedAccess, pool: string, id: string, signal: AbortSignal) {
  const { base, namespace, headers, tls } = cluster(access);
  const job = poolJobId(id).toLowerCase();
  const name = "canopy-" + job;
  const labels = { "canopy.dev/job": job, "canopy.dev/pool": pool };
  const metadata = { name, namespace, labels };

  function owned(kind: Kind, value: Resource, uid?: string) {
    const m = value.metadata;

    if (
      value.kind !== kind ||
      m.name !== name ||
      m.namespace !== namespace ||
      (uid && uid !== m.uid) ||
      m.labels["canopy.dev/job"] !== job ||
      m.labels["canopy.dev/pool"] !== pool
    )
      throw new Error("Kubernetes resource does not belong to this pool job.");

    return value;
  }

  async function request(path: string, method: "POST" | "DELETE" | "GET", body?: Schema.JsonObject, seconds = 15) {
    signal.throwIfAborted();

    return fetch(base + path, {
      method,
      tls,
      headers: { ...headers, "Content-Type": "application/json", Accept: "application/json" },
      redirect: "error",
      proxy: false,
      credentials: "omit",
      keepalive: false,
      decompress: false,
      verbose: false,
      timeout: false,
      signal: AbortSignal.any([signal, AbortSignal.timeout(seconds * 1000)]),
      ...(body && { body: JSON.stringify(body) }),
    });
  }

  async function load(kind: Kind, response: Response) {
    let text = "";

    for await (const part of read(response, 2 * 1024 * 1024)) text += part;

    // A generic proxy 404 must never confirm cleanup or retire a live worker.
    if (response.status === 404) {
      const { details } = notFound(text);

      if (details.name !== name || details.kind !== paths[kind]) throw new Error("Unexpected Kubernetes response.");

      return;
    }

    return owned(kind, decodeResource(text));
  }

  async function get(kind: Kind) {
    return load(kind, await request(paths[kind] + "/" + name, "GET"));
  }

  async function create(kind: Kind, spec: Schema.JsonObject, dryRun = false) {
    const path = paths[kind] + (dryRun ? "?dryRun=All" : "");
    const response = await request(path, "POST", { apiVersion: "v1", kind, metadata, spec }, dryRun ? 12 : 30);

    if (response.status === 201 && !dryRun) return load(kind, response);
    await response.body?.cancel();

    if (response.status !== 201) throw new Error("Kubernetes could not create the resource.");

    return;
  }

  // Start at the observed version so a transition between GET and watch is not missed.
  async function wait(value: Resource, ready?: (change: Resource) => boolean) {
    const {
      kind,
      metadata: { uid, resourceVersion },
    } = value;

    const seconds = ready ? 90 : 60;

    const query = new URLSearchParams({
      watch: "true",
      fieldSelector: "metadata.name=" + name,
      resourceVersion,
      timeoutSeconds: String(seconds),
    });

    const response = await request(paths[kind] + "?" + query, "GET", undefined, seconds + 5);

    for await (const change of changes(response)) {
      owned(kind, change.object, uid);

      if (change.type === "DELETED") {
        if (ready) throw new Error("The Kubernetes Pod was deleted during startup.");

        return;
      }

      if (ready?.(change.object)) return;
    }

    throw new Error("Kubernetes did not confirm the requested state.");
  }

  async function remove(value: Resource) {
    const {
      kind,
      metadata: { uid, resourceVersion, deletionTimestamp },
    } = value;

    if (!deletionTimestamp) {
      const response = await request(paths[kind] + "/" + name, "DELETE", {
        apiVersion: "v1",
        kind: "DeleteOptions",
        preconditions: { uid, resourceVersion },
      });

      await response.body?.cancel();

      if (!response.ok && response.status !== 404) throw new Error("Kubernetes could not delete the resource.");
    }

    const current = await get(kind);

    if (current) await wait(owned(kind, current, uid));
  }

  function exec(command: string[], input: string, verify: () => Promise<void>, seconds: number) {
    const url = new URL(base + "pods/" + name + "/exec");
    url.protocol = "wss:";
    url.search = new URLSearchParams({
      container: "worker",
      stdin: "true",
      stdout: "true",
      stderr: "true",
      tty: "false",
    }).toString();

    for (const arg of command) url.searchParams.append("command", arg);

    return execute(
      url,
      { headers, tls },
      AbortSignal.any([signal, AbortSignal.timeout(seconds * 1000)]),
      input,
      verify,
    );
  }

  return { name, get, create, wait, remove, exec };
}
