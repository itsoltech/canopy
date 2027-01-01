import { runDatabase } from "../database-runner.ts";
import { createHash, randomBytes } from "node:crypto";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError, type ConnectRouter } from "@connectrpc/connect";
import { ui, WorkerEnrollmentService, EnrollResponseSchema, type EnrollRequest } from "@canopy/contracts";
import { SettingsStore } from "../store/index.ts";
import {
  activeDockerHost,
  createEnrollment,
  manageWorker,
  recentEnrollments,
  revokeEnrollment,
  type EnrollmentRow,
  type WorkerAction,
} from "../store/worker-enrollments.ts";
import type { WorkerLink } from "../worker-link/index.ts";
import type { CoreRuntime } from "./core.ts";
import type { NetworkAccess } from "../network/network.ts";
import { manualTags } from "../agent-environment/composition.ts";
import { redeemEnrollment } from "../agent-environment/worker-enrollment.ts";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const secret = () => randomBytes(32).toString("base64url");

const enrollmentSecret = () => `canopy_enroll_${secret()}`;
const uuid = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

const metadata = (row: EnrollmentRow) =>
  create(ui.WorkerEnrollmentSchema, {
    id: row.id,
    name: row.name,
    expiresAt: timestampFromDate(new Date(row.expires_at)),
    workerId: row.worker_id ?? "",
    ...(row.used_at && { usedAt: timestampFromDate(new Date(row.used_at)) }),
    ...(row.revoked_at && { revokedAt: timestampFromDate(new Date(row.revoked_at)) }),
  });

/** Secret boundary: never expose driver errors, request bodies, tokens or credentials in diagnostics. */
export async function workerGuard<A>(run: () => Promise<A>): Promise<A> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ConnectError) throw error;
    throw new ConnectError("Worker operation failed. Refresh and try again.", Code.FailedPrecondition);
  }
}

export class WorkerAdministration {
  // A process-wide budget (single gateway), independent of spoofable forwarded headers or token values.
  #window = 0;
  #attempts = 0;
  constructor(
    readonly options: {
      runtime: CoreRuntime;
      userId: string;
      link: WorkerLink;
      network?: () => NetworkAccess | undefined;
      disconnectUpdates?: (workerId: string) => void;
      publish: (enrollment: ui.WorkerEnrollment) => void;
      changed: () => Promise<void>;
      removed: (workerId: string) => void | Promise<void>;
    },
  ) {}

  routes = (router: ConnectRouter) =>
    router.service(WorkerEnrollmentService, {
      enroll: (request) => workerGuard(() => this.enroll(request)),
    });

  /** Where a worker on another computer could reach this gateway over Tailscale (an SSH install hint). */
  tailnet() {
    const network = this.options.network?.();

    return {
      origin: network?.tailscaleOrigin() ?? "",
      connected: network?.options.tailscale?.snapshot.state === "connected",
    };
  }

  async setup(): Promise<ui.GetWorkerSetupResponse> {
    const { runtime, userId } = this.options;

    const [settings, enrollments] = await Promise.all([
      runDatabase(
        runtime,
        SettingsStore.use((s) => s.user(userId)),
      ),
      runDatabase(runtime, recentEnrollments(userId)).then((rows) => rows.map(metadata)),
    ]);

    const network = this.options.network?.();
    const gatewayUrl = settings.workerGatewayUrl || network?.addresses()[0]?.origin || "";

    return create(ui.GetWorkerSetupResponseSchema, {
      gatewayUrl,
      gatewayFingerprint: network?.listening && gatewayUrl.startsWith("https://") ? network.fingerprint : "",
      enrollments,
    });
  }

  async create(name: string, requestedTags: readonly string[] = []): Promise<ui.CreateWorkerEnrollmentResponse> {
    name = machineName(name);
    const tags = manualTags(requestedTags);
    const { runtime, userId } = this.options;
    const token = enrollmentSecret();

    const enrollment = metadata(await runDatabase(runtime, createEnrollment(userId, name, digest(token), tags)));

    this.options.publish(enrollment);

    return create(ui.CreateWorkerEnrollmentResponseSchema, { enrollment, token });
  }

  async revokeEnrollment(id: string): Promise<void> {
    if (!uuid(id)) throw new ConnectError("Enrollment not found", Code.NotFound);
    const { runtime, userId } = this.options;

    const revoked = await runDatabase(runtime, revokeEnrollment(userId, id));

    if (!revoked) throw new ConnectError("Pending enrollment not found", Code.NotFound);
    this.options.publish(metadata(revoked));
  }

  async enroll(request: EnrollRequest) {
    const now = Date.now();

    if (now - this.#window >= 60_000) {
      this.#window = now;
      this.#attempts = 0;
    }

    if (++this.#attempts > 60)
      throw new ConnectError("Too many enrollment attempts. Try again in one minute.", Code.ResourceExhausted);

    const invalid = () =>
      new ConnectError("Enrollment token is invalid, expired, revoked or already used", Code.Unauthenticated);

    if (!/^canopy_enroll_[A-Za-z0-9_-]{43}$/.test(request.enrollmentToken)) throw invalid();
    const host = request.host;

    if (
      !host?.hostname ||
      host.hostname.length > 255 ||
      /[\p{Cc}]/u.test(host.hostname) ||
      !["linux", "darwin", "win32"].includes(host.os) ||
      host.arch.length > 40
    ) {
      throw new ConnectError("Valid machine hostname and OS are required", Code.InvalidArgument);
    }

    const { runtime } = this.options;

    const redeemed = await runDatabase(runtime, redeemEnrollment(digest(request.enrollmentToken), host));
    const result = redeemed && { ...redeemed, enrollment: metadata(redeemed.enrollment) };

    if (!result) throw invalid();
    this.options.publish(result.enrollment);
    await this.options.changed();

    return create(EnrollResponseSchema, { workerId: result.workerId, workerCredential: result.credential });
  }

  async manage(workerId: string, action: WorkerAction, name?: string): Promise<string> {
    if (!uuid(workerId)) throw new ConnectError("Worker not found", Code.NotFound);
    const { runtime, userId, link } = this.options;
    const nextName = action === "rename" ? machineName(name ?? "") : "";
    const credential = action === "rotate" ? secret() : "";

    // The database matches ids case-insensitively; everything after it uses the stored id.
    const id = await runDatabase(
      runtime,
      manageWorker(userId, workerId, action, {
        name: nextName,
        credentialHash: credential && digest(credential),
      }),
    );

    if (id === activeDockerHost)
      throw new ConnectError(
        "This worker is a Docker host. Cancel pending requests and remove its pool containers before archiving it.",
        Code.FailedPrecondition,
      );

    if (!id) throw new ConnectError("Active worker not found", Code.NotFound);

    if (action !== "rename") {
      link.disconnect(id);
      this.options.disconnectUpdates?.(id);
    }

    if (action === "archive") await this.options.removed(id);
    await this.options.changed();

    return credential;
  }
}

function machineName(value: string): string {
  const name = value.trim();

  if (!name || name.length > 200 || /[\p{Cc}]/u.test(name))
    throw new ConnectError("Use a machine name with 1–200 characters on one line", Code.InvalidArgument);

  return name;
}

export function checkWorkerGatewayUrl(value: string): void {
  if (!value) return; // Clears the override, reverting to automatic Network access addresses.

  try {
    const url = new URL(value);

    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/" ||
      value.length > 500
    )
      throw new Error();
  } catch {
    throw new ConnectError(
      "Use a gateway origin with its gRPC port, e.g. http://my-machine:7443",
      Code.InvalidArgument,
    );
  }
}
