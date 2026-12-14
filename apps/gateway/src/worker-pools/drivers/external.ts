import { Option, Schema } from "effect";
import { execFile, type ChildProcess } from "node:child_process";
import { isAbsolute } from "node:path";
import { InvalidError } from "../../errors.ts";
import type { ManagedAccess, PoolDriver, PoolNetwork, PoolTemplate } from "../driver.ts";
import { poolJobId } from "./enrollment.ts";

const decodeStatus = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ state: Schema.Literals(["running", "stopped", "missing", "pending"]) })),
  { onExcessProperty: "error" },
);

type Request = { tailscale?: PoolNetwork | undefined } & (
  | { action: "enroll"; resource: string; token: string }
  | { action: "probe" | "create" | "inspect" | "start" | "stop" | "destroy"; resource: string }
);

function timeoutMs(action: Request["action"]) {
  if (action === "probe") return 30_000;

  return action === "inspect" ? 15_000 : 180_000;
}

function runAdapter(template: PoolTemplate, request: Request, managed?: ManagedAccess) {
  const { command, id, image, size, cpus, memoryMb, ttlMinutes, gatewayUrl, fingerprint } = template;

  if (template.driver !== "external" || !isAbsolute(command)) throw new Error("Invalid pool adapter path.");
  const resource = poolJobId(request.resource);
  const { action } = request;

  if (Boolean(request.tailscale) !== Boolean(template.tailscale && (action === "enroll" || action === "start")))
    throw new InvalidError("The adapter needs the selected worker connection. Reopen the pool.");

  const input = {
    version: template.tailscale ? 2 : 1,
    ...(request.tailscale && { tailscale: request.tailscale }),
    action,
    resource,
    poolId: id,
    image,
    size,
    cpus,
    memoryMb,
    ttlMinutes,
    managed,
    ...(action === "enroll" && {
      gatewayUrl: template.tailscale ? "https://127.0.0.1:9443" : gatewayUrl,
      fingerprint,
      token: request.token,
    }),
  };

  const result = Promise.withResolvers<string>();
  let child: ChildProcess | undefined;
  const fail = () => result.reject(new Error(`The pool adapter could not complete ${action}.`));

  // A descendant can keep the pipes open after the adapter exits. Bound the caller's wait independently.
  const timer = setTimeout(() => {
    result.reject(new Error(`The pool adapter timed out during ${action}.`));
    child?.kill("SIGKILL");
    child?.stdout?.destroy();
    child?.stderr?.destroy();
  }, timeoutMs(action));

  try {
    child = execFile(
      command,
      [],
      {
        cwd: "/",
        env: { PATH: "/usr/local/bin:/usr/bin:/bin", LANG: "C.UTF-8" },
        windowsHide: true,
        maxBuffer: 4096,
        killSignal: "SIGKILL",
      },
      (error, stdout) => {
        // Never propagate stderr, raw output or process errors. Any of them could contain the input.
        if (error || (action === "probe" ? stdout : action !== "inspect" && stdout.trim())) fail();
        else result.resolve(stdout);
      },
    );
    child.stdin?.on("error", () => {
      child?.kill("SIGKILL");
      fail();
    });
    child.stdin?.end(JSON.stringify(input) + "\n");
  } catch {
    fail();
  }

  return result.promise.finally(() => clearTimeout(timer));
}

/** The adapter maps a stable allocation UUID to its own provider-specific resource. */
export function externalDriver(template: PoolTemplate, managed?: ManagedAccess): PoolDriver {
  const invoke = (request: Request) => runAdapter(template, request, managed);

  return {
    ...(managed && {
      async probe() {
        try {
          await invoke({ action: "probe", resource: crypto.randomUUID() });
        } catch {
          throw new InvalidError("The pool check failed. Review the gateway adapter, pool settings and credentials.");
        }

        return "The pool adapter passed the connection check.";
      },
    }),
    async create(resource) {
      await invoke({ action: "create", resource });

      return resource;
    },
    async inspect(resource) {
      const status = Option.getOrUndefined(decodeStatus(await invoke({ action: "inspect", resource })));

      if (!status) throw new Error("The pool adapter returned an invalid state.");

      return status.state;
    },
    async enroll(resource, token, tailscale) {
      await invoke({ action: "enroll", resource, token, tailscale });
    },
    async start(resource, tailscale) {
      await invoke({ action: "start", resource, tailscale });
    },
    async stop(resource) {
      await invoke({ action: "stop", resource });
    },
    async destroy(resource) {
      await invoke({ action: "destroy", resource });
    },
  };
}
