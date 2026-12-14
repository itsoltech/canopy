import { randomBytes } from "node:crypto";
import { WorkerEnrollmentService } from "@canopy/contracts";
import { createClient } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { Schema } from "effect";
import type { ScriptedTestGateway } from "./gateway.ts";

const launch = {
  labels: Schema.Struct({ "canopy.job": Schema.String.check(Schema.isUUID()) }),
  type: Schema.Literal("small"),
  ttlSeconds: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3600 })),
  noEnv: Schema.Literal(true),
  monitoring: Schema.Literal(false),
};

const readCreate = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      ...launch,
      name: Schema.String,
      visibility: Schema.Literal("private"),
      snapshots: Schema.Literal(true),
      from: Schema.optionalKey(Schema.Literal("saved-build")),
    }),
  ),
  { onExcessProperty: "error" },
);

const readFork = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct(launch)), { onExcessProperty: "error" });

const readCommand = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      user: Schema.Literal("root"),
      command: Schema.String,
      stdin: Schema.String,
      timeoutSeconds: Schema.Int,
    }),
  ),
  { onExcessProperty: "error" },
);

interface Machine {
  id: string;
  labels: { "canopy.job": string };
  ttlSeconds: number;
  state: "ready" | "archived";
  snapshotAvailable: boolean;
  stop?: { id: string; status: string };
  dataExpiredAt: string | null;
}

function view(machine: Machine) {
  return {
    ...machine,
    name: "Build",
    type: "small",
    desktopAvailable: false,
    monitoring: false,
    snapshots: true,
    visibility: null,
    access: "owner",
    holdsCreatorLogins: false,
  };
}

/** Only the pool's documented provider requests are allowed. Never fall through to a network fetch. */
export class Boat {
  key = randomBytes(24).toString("hex");
  revokedKey?: string;
  network?: (request: Request) => Promise<Response | undefined>;
  readonly machines = new Map<string, Machine>();
  readonly bases: string[] = [];
  readonly forks: { source: string; id: string; job: string; ttlSeconds: number }[] = [];
  readonly fromSnapshot: string[] = [];
  readonly enrolled: string[] = [];
  readonly deleted: string[] = [];
  readonly unexpected: string[] = [];
  limitsRead = 0;
  snapshotRead = 0;
  includedHours?: number;
  refuseDeletion = false;
  loseForkResponse = false;
  readonly limits = {
    ok: true,
    canStart: true,
    billingStatus: "active",
    activeSandboxes: 0,
    maxActiveSandboxes: 2,
    sandboxPlanKey: "trial",
    trialComputeCapSeconds: 90000,
    trialComputeUsedSeconds: 0,
    machineTypes: [
      { type: "small", available: true, reason: null },
      { type: "default", available: true, reason: null },
    ],
    starts: {
      unlimited: false,
      minute: { limit: 5, used: 0, remaining: 5 },
      hour: { limit: 25, used: 0, remaining: 25 },
      day: { limit: 75, used: 0, remaining: 75 },
    },
    nextStartDollars: 0,
  };

  intercept(gw: ScriptedTestGateway) {
    const original = globalThis.fetch;
    globalThis.fetch = Object.assign(
      async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        try {
          const request = new Request(input, init);

          return (await this.network?.(request.clone())) ?? (await this.respond(request, gw));
        } catch {
          return this.reject("Invalid Boat body or enrollment");
        }
      },
      { preconnect: original.preconnect },
    );

    return () => {
      globalThis.fetch = original;
    };
  }

  private reject(reason: string) {
    this.unexpected.push(reason);

    return Response.json({ ok: false }, { status: 400 });
  }

  private async respond(request: Request, gw: ScriptedTestGateway) {
    const { method, headers } = request;
    const url = new URL(request.url);

    if (url.origin !== "https://boat.dev" || !url.pathname.startsWith("/api/v1/"))
      return this.reject("Unexpected endpoint");

    if (this.revokedKey && headers.get("authorization") === "Bearer " + this.revokedKey)
      return Response.json({ ok: false }, { status: 401 });

    if (headers.get("authorization") !== "Bearer " + this.key || request.redirect !== "error")
      return this.reject("Invalid authorization or redirect policy");

    const path = url.pathname.slice("/api/v1/".length);

    if (path === "sandboxes" && method === "GET") {
      const job = /^canopy\.job=([a-f0-9-]{36})$/.exec(url.searchParams.get("label") ?? "")?.[1];

      if (!job || url.searchParams.get("limit") !== "2" || url.searchParams.size !== 2)
        return this.reject("Invalid job lookup");

      const matches = [...this.machines.values()].filter((m) => m.labels["canopy.job"] === job);

      return Response.json({ ok: true, sandboxes: matches.map(view) });
    }

    if (url.search) return this.reject("Unexpected query");

    if (method === "GET" && path === "limits") {
      this.limitsRead++;

      if (this.includedHours === undefined) return Response.json(this.limits);

      return Response.json({
        ...this.limits,
        sandboxPlanKey: "box_20",
        trialComputeCapSeconds: null,
        trialComputeUsedSeconds: null,
        planIncluded: { vmHoursRemaining: this.includedHours },
      });
    }

    if (method === "GET" && path === "saved-snapshots/saved-build") {
      this.snapshotRead++;

      return Response.json({ ok: true, snapshot: { name: "saved-build", status: "ready" } });
    }

    if (method === "POST" && path === "sandboxes") return this.create(request);

    const match = /^sandboxes\/(bx_[a-z2-9]{8})(?:\/(stop|commands|fork))?$/.exec(path);

    if (!match?.[1]) return this.reject("Unexpected Boat route");

    const id = match[1];
    const machine = this.machines.get(id);
    const action = match[2];

    if (!machine && !action && method === "GET") return Response.json({ ok: false }, { status: 404 });

    if (!machine) return this.reject("Mutation of an unknown sandbox");

    if (!action && method === "GET") return Response.json({ ok: true, sandbox: view(machine) });

    if (!action && method === "DELETE") {
      if (headers.get("X-Ascii-Confirm-Delete") !== id) return this.reject("Missing deletion confirmation");

      if (this.refuseDeletion) return Response.json({ ok: false }, { status: 503 });
      this.machines.delete(id);
      this.deleted.push(id);

      return Response.json({
        ok: true,
        operation: { id: "bdop_" + randomBytes(16).toString("hex"), targetId: id, status: "completed" },
      });
    }

    if (method !== "POST") return this.reject("Unexpected sandbox method");

    if (action === "stop" && this.bases.includes(id)) {
      machine.state = "archived";
      machine.snapshotAvailable = true;
      machine.stop = { id: "stop_" + randomBytes(12).toString("hex"), status: "completed" };

      return Response.json({ ok: true, id, status: "stopping" });
    }

    if (
      action === "fork" &&
      this.bases.includes(id) &&
      machine.state === "archived" &&
      machine.snapshotAvailable &&
      !machine.dataExpiredAt
    )
      return this.create(request, id);

    if (action === "commands" && !this.bases.includes(id)) return this.enroll(request, id, gw);

    return this.reject("Invalid operation on a fork source or worker");
  }

  private async create(request: Request, source?: string) {
    const body = await request.text();
    const options = source ? readFork(body) : readCreate(body);
    const { labels, ttlSeconds } = options;
    const job = labels["canopy.job"];

    if (request.headers.get("Idempotency-Key") !== job) return this.reject("Missing idempotency key");

    const id = "bx_" + randomBytes(4).toString("hex").replaceAll("0", "y").replaceAll("1", "z");
    const machine: Machine = { id, labels, ttlSeconds, state: "ready", snapshotAvailable: false, dataExpiredAt: null };
    this.machines.set(id, machine);

    if (source) this.forks.push({ source, id, job, ttlSeconds });
    else if ("from" in options && options.from) this.fromSnapshot.push(id);
    else this.bases.push(id);

    // The fork reached Boat, but its machine ID was lost on the way back.
    if (source && this.loseForkResponse) return Response.json({ ok: false }, { status: 502 });

    return Response.json(
      { ok: true, id, status: source ? "forking" : "creating", sandbox: view(machine) },
      { status: 202 },
    );
  }

  private async enroll(request: Request, id: string, gw: ScriptedTestGateway) {
    const { stdin, command } = readCommand(await request.text());

    if (!stdin.endsWith("\n") || !command.includes("enroll") || command.includes(stdin.trim()))
      return this.reject("Invalid worker enrollment command");

    const client = createClient(WorkerEnrollmentService, createGrpcTransport({ baseUrl: gw.grpcUrl }));

    const { workerId, workerCredential } = await client.enroll({
      enrollmentToken: stdin.trim(),
      host: { hostname: "boat", os: "linux", arch: "x64" },
    });

    await gw.connect(workerId, workerCredential, "linux");
    this.enrolled.push(id);

    return Response.json({ ok: true, success: true, exitCode: 0, timedOut: false });
  }
}
