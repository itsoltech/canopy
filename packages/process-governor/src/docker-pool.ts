import { execFile, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { isIPv4 } from "node:net";

export type DockerRun = (args: string[], input?: string, timeoutMs?: number) => Promise<string>;

export interface DockerSpec {
  image: string;
  cpus: number;
  memoryMb: number;
  ttlMinutes: number;
  gatewayUrl: string;
  fingerprint: string;
  tailscale?: boolean;
  addHostGateway?: boolean;
}

export type DockerNetwork = Pick<DockerSpec, "gatewayUrl" | "fingerprint"> & { key: string };

export class DockerNetworkError extends Error {
  constructor() {
    super("The Docker worker couldn’t connect over Tailscale. Check the pool image and access to the gateway port.");
  }
}

export function validDockerNetwork({ key, gatewayUrl, fingerprint }: DockerNetwork) {
  const url = URL.parse(gatewayUrl);

  if (!url || url.port === "0" || gatewayUrl !== `https://${url.hostname}:${url.port || "443"}`) return false;

  // The gateway selects a literal address on its own tailnet interface.
  const subnet = Number(url.hostname.split(".")[1]);
  const ipv4 = isIPv4(url.hostname) && url.hostname.startsWith("100.") && subnet >= 64 && subnet <= 127;

  return (
    (ipv4 || url.hostname.startsWith("[fd7a:115c:a1e0:")) &&
    /^[a-f\d]{64}$/.test(fingerprint) &&
    /^tskey-auth-[a-zA-Z0-9_-]{1,2048}$/.test(key)
  );
}

const probeMessages = {
  identity: "Couldn’t identify the Docker engine. Check the host and Docker permissions.",
  changed: "The Docker engine changed. Reconnect the original host to manage this worker.",
  access: "Canopy couldn’t reach Docker. Check the host’s Docker CLI and permissions.",
  linux: "The pool needs Linux. Configure Docker to run Linux containers.",
  image: "Docker couldn’t find the local image. Check the name or load the image on the selected Docker host.",
  platform: "The image can’t run in this pool. Choose a Linux image.",
};

export const dockerProbeSuccess = "Canopy reached Docker and found the local Linux image.";

export function dockerProbeMessage(message: string) {
  return Object.values(probeMessages).includes(message) ? message : probeMessages.access;
}

export class DockerProbeError extends Error {}

const label = "dev.canopy.pool.job";
const prefix = "canopy-pool-";

export function poolJobId(value: string) {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value))
    throw new Error("Invalid pool job ID.");

  return value;
}

export const worker = "/usr/local/bin/canopy-worker";
export const workerConfig = "/home/canopy/.config/canopy/worker.json";

export function enrollmentArgs({ gatewayUrl, fingerprint }: Pick<DockerSpec, "gatewayUrl" | "fingerprint">) {
  const url = URL.parse(gatewayUrl);

  if (
    !url ||
    url.protocol !== "https:" ||
    url.pathname !== "/" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error("Use an HTTPS gateway origin reachable from the worker.");

  if (fingerprint && !/^[a-f0-9]{64}$/i.test(fingerprint)) throw new Error("Use the full gateway SHA-256 fingerprint.");

  return [
    worker,
    "enroll",
    "--gateway",
    url.origin,
    "--config",
    workerConfig,
    ...(fingerprint ? ["--fingerprint", fingerprint] : []),
  ];
}

// Docker can run credential helpers and other child processes. Give it only its own client settings.
function dockerEnv() {
  const env: NodeJS.ProcessEnv = {};

  const keys = [
    "PATH",
    "HOME",
    "XDG_RUNTIME_DIR",
    "DOCKER_CONFIG",
    "DOCKER_CONTEXT",
    "DOCKER_HOST",
    "DOCKER_TLS_VERIFY",
    "DOCKER_CERT_PATH",
    "SSH_AUTH_SOCK",
    "SystemRoot",
    "USERPROFILE",
  ];

  for (const key of keys) {
    const value = process.env[key];

    if (value) env[key] = value;
  }

  return env;
}

// Resolve the CLI context once per operation. A concurrent "docker context use" must
// not move the commands following the engine check onto a different daemon.
function localDocker(signal?: AbortSignal): DockerRun {
  const env = dockerEnv();

  return async (args, input, timeout) => {
    if (!env["DOCKER_CONTEXT"] && !env["DOCKER_HOST"]) {
      const context = await executeDocker(env, ["context", "show"], undefined, 3000, signal);

      if (!context || /[\s\p{Cc}]/u.test(context)) throw new Error("Invalid Docker context.");
      env["DOCKER_CONTEXT"] = context;
    }

    return executeDocker(env, args, input, timeout, signal);
  };
}

function executeDocker(
  env: NodeJS.ProcessEnv,
  args: string[],
  input?: string,
  timeoutMs = 45_000,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const result = Promise.withResolvers<string>();
  let child: ChildProcess | undefined;

  const timer = setTimeout(() => {
    result.reject(new Error(`Docker ${args[0]} timed out.`));
    child?.kill("SIGKILL");
    child?.stdout?.destroy();
    child?.stderr?.destroy();
  }, timeoutMs);

  try {
    child = execFile(
      "docker",
      args,
      { env, signal, windowsHide: true, maxBuffer: 64 * 1024, killSignal: "SIGKILL" },
      (error, stdout) => {
        // Neither stderr nor the child process error is safe to forward to the job log.
        if (error) result.reject(new Error(`Docker ${args[0]} failed. Check the engine and pool image.`));
        else result.resolve(stdout.trim());
      },
    );
    child.stdin?.on("error", () => {
      child?.kill("SIGKILL");
      result.reject(new Error("Docker closed its input."));
    });
    child.stdin?.end(input);
  } catch {
    result.reject(new Error("Could not run Docker. Check the Docker host's PATH."));
  }

  return result.promise.finally(() => clearTimeout(timer));
}

// Resolve a verified name to an immutable container ID before exec, start, stop or removal.
async function find(docker: DockerRun, resource: string) {
  const job = poolJobId(resource.replace(/^canopy-pool-/, ""));
  const name = prefix + job;
  const format = `{{.ID}} {{.Names}} {{.State}} {{.Label "${label}"}}`;
  const line = await docker(["ps", "--all", "--no-trunc", "--filter", `name=^/${name}$`, "--format", format]);

  if (!line) return;
  const [id, actual, state, owner] = line.split(" ");

  if (!id || !/^[a-f0-9]{64}$/.test(id) || actual !== name || owner !== job || line.includes("\n"))
    throw new Error("Docker container does not belong to this pool job.");

  return { id, job, state };
}

function createArgs(template: DockerSpec, job: string) {
  const { image, cpus, memoryMb, ttlMinutes } = template;

  if (!image || image.startsWith("-") || /\s/.test(image)) throw new Error("Invalid Docker pool image.");

  if (!Number.isFinite(cpus) || cpus <= 0 || !Number.isSafeInteger(memoryMb) || memoryMb <= 0)
    throw new Error("Set Docker CPU and memory limits.");

  if (!Number.isSafeInteger(ttlMinutes) || ttlMinutes <= 0) throw new Error("Set the Docker worker lifetime.");

  // Enrollment reserves worker.json before it has contents. Signal only after a successful exit.
  const boot = `test -w /workspace
remaining=${ttlMinutes * 60}
until test -f ${workerConfig}.${job}.ready; do
  test "$remaining" -gt 0 || exit 78
  sleep 1
  remaining=$((remaining - 1))
done
test "$remaining" -gt 0 || exit 78
exec timeout -k 10 "$remaining" ${worker} run --config ${workerConfig}`;

  return [
    "create",
    "--pull=never",
    "--name",
    prefix + job,
    "--label",
    `${label}=${job}`,
    "--init",
    "--no-healthcheck",
    "--user",
    "10001:10001",
    "--env",
    "HOME=/home/canopy",
    ...(template.addHostGateway ? ["--add-host", "host.docker.internal:host-gateway"] : []),
    "--workdir",
    "/workspace",
    "--cpus",
    String(cpus),
    "--memory",
    `${memoryMb}m`,
    "--memory-swap",
    `${memoryMb}m`,
    "--pids-limit",
    "1024",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--log-driver=none",
    "--entrypoint",
    "/bin/sh",
    image,
    "-ec",
    boot,
  ];
}

async function startContainer(docker: DockerRun, resource: string) {
  const container = await find(docker, resource);

  if (!container) throw new Error("The Docker pool container is missing.");

  if (container.state !== "running") await docker(["start", container.id]);

  return container;
}

async function prepareNetwork(docker: DockerRun, id: string, { key, gatewayUrl, fingerprint }: DockerNetwork) {
  try {
    await docker(
      ["exec", "-i", "--user", "10001:10001", id, worker, "pool-network"],
      JSON.stringify({ key, gatewayUrl, fingerprint }) + "\n",
      60_000,
    );
  } catch {
    throw new DockerNetworkError();
  }
}

// Do not treat a different daemon as evidence that a container disappeared.
export function dockerDriver(template: DockerSpec, run?: DockerRun, expectedEngine = "", signal?: AbortSignal) {
  const docker = run ?? localDocker(signal);

  async function identity() {
    const id = await docker(["info", "--format", "{{.ID}}"], undefined, 10000);

    if (!/^[a-zA-Z0-9:-]{12,128}$/.test(id)) throw new DockerProbeError(probeMessages.identity);

    return createHash("sha256").update(id).digest("hex");
  }

  async function checkEngine() {
    if (expectedEngine && (await identity()) !== expectedEngine) throw new DockerProbeError(probeMessages.changed);
  }

  async function connect(resource: string, network?: DockerNetwork) {
    if (network ? !template.tailscale || !expectedEngine || !validDockerNetwork(network) : template.tailscale)
      throw new DockerNetworkError();

    await checkEngine();
    const container = await startContainer(docker, resource);

    if (network) await prepareNetwork(docker, container.id, network);

    return container;
  }

  return {
    identity,
    async probe() {
      const server = await docker(["version", "--format", "{{.Server.Os}}"], undefined, 10_000).catch(() => {
        throw new DockerProbeError(probeMessages.access);
      });

      if (server !== "linux") throw new DockerProbeError(probeMessages.linux);

      const os = await docker(
        ["image", "inspect", "--format", "{{.Os}}", "--", template.image],
        undefined,
        10_000,
      ).catch(() => {
        throw new DockerProbeError(probeMessages.image);
      });

      if (os !== "linux") throw new DockerProbeError(probeMessages.platform);

      await identity();

      return dockerProbeSuccess;
    },
    async create(id: string) {
      await checkEngine();
      const job = poolJobId(id);
      const name = prefix + job;

      if (!(await find(docker, name))) {
        try {
          await docker(createArgs(template, job));
        } catch (error) {
          // A concurrent create can reserve the name before the container appears in docker ps.
          await Bun.sleep(500);

          if (!(await find(docker, name))) throw error;
        }
      }

      const container = await startContainer(docker, name);

      // Check the image before counting it as ready or issuing an invitation.
      await docker([
        "exec",
        container.id,
        "/bin/sh",
        "-ec",
        `command -v timeout >/dev/null && test -w /workspace && test -w "$HOME" && test -x ${worker} && test ! -e ${workerConfig}`,
      ]);

      return name;
    },
    async enroll(resource: string, token: string, network?: DockerNetwork) {
      const args = network
        ? [
            ...enrollmentArgs({ gatewayUrl: "https://127.0.0.1:9443", fingerprint: network.fingerprint }),
            "--fixed-route",
          ]
        : enrollmentArgs(template);

      const { id, job } = await connect(resource, network);
      const script = `test -w /workspace && "$@" && touch ${workerConfig}.${job}.ready`;

      await docker(["exec", "-i", id, "/bin/sh", "-ec", script, "enroll", ...args], token + "\n");
    },
    async setup(resource: string) {
      await checkEngine();
      const container = await find(docker, resource);

      if (!container || container.state !== "running") throw new Error("Cannot prepare the stopped worker.");
      await docker(
        [
          "exec",
          "--workdir",
          "/workspace/project",
          container.id,
          "/bin/sh",
          "-ec",
          "exec /usr/local/bin/canopy-setup >/dev/null 2>&1",
        ],
        undefined,
        190_000,
      );
    },
    async start(resource: string, network?: DockerNetwork) {
      await connect(resource, network);
    },
    async stop(resource: string) {
      await checkEngine();
      const container = await find(docker, resource);

      if (container && container.state !== "exited" && container.state !== "created")
        await docker(["stop", "--time", "15", container.id]);
    },
    async destroy(resource: string) {
      await checkEngine();
      const container = await find(docker, resource);

      if (container) await docker(["rm", "--force", "--volumes", container.id]);
    },
    async inspect(resource: string): Promise<"running" | "stopped" | "missing" | "pending"> {
      await checkEngine();
      const container = await find(docker, resource);

      if (!container) return "missing";

      if (container.state === "running") return "running";

      if (container.state === "created" || container.state === "exited") return "stopped";

      return "pending";
    },
  };
}
