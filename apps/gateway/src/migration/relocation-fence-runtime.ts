import { isMessage, type DescMethod, type Message } from "@bufbuild/protobuf";
import { Code, ConnectError, type Interceptor } from "@connectrpc/connect";
import { computerLink as link, ui, update, WorkerLinkService } from "@canopy/contracts";
import { requiredSqlitePath } from "../database-path.ts";
import { SqliteRelocationGuard } from "./sqlite-relocation.ts";

const finishWork = new Set([
  "AnswerBotApproval",
  "AnswerInteraction",
  "AnswerThreadSecret",
  "InterruptBot",
  "InterruptThread",
  "StopBackgroundTask",
]);

const workStreams = new Set(["CloneProject", "CopyWorkspace", "CreateThreadWithProgress", "WorkerSsh"]);

const finishLinkedWork = new Set<DescMethod>([
  link.ComputerMoveService.method.decideMove,
  link.ComputerMoveService.method.moveOutcome,
  link.ThreadMirrorService.method.ackThreadRange,
]);

const finishAgentWork = new Set(["answer", "interrupt_thread"]);

export class StartupFenced extends Error {}

/** The guard holds the database lifecycle lease until the services and their connections have shut down. */
export class RelocationRuntime {
  #closing = false;
  #ready = false;
  #operationId: string | undefined;
  #requests = 0;

  private constructor(private readonly guard: SqliteRelocationGuard) {}

  static async open(env: NodeJS.ProcessEnv) {
    const relocation = new RelocationRuntime(SqliteRelocationGuard.open(requiredSqlitePath(env)));

    try {
      relocation.assertUnfenced();
      relocation.#ready = true;

      return relocation;
    } catch (error) {
      await relocation.close();
      throw error;
    }
  }

  get draining() {
    return this.#closing || !this.#ready || this.relocating;
  }

  get relocating() {
    return this.#operationId !== undefined;
  }

  get requestsIdle() {
    return this.#requests === 0;
  }

  readonly interceptor: Interceptor = (next) => async (request) => {
    if (
      [WorkerLinkService.typeName, update.UpdateService.typeName].includes(request.service.typeName) ||
      request.method === link.ComputerLinkService.method.connect ||
      request.method === link.ComputerLinkService.method.connectPreview
    )
      return next(request);
    const release = this.admit(request.method);

    if (!release) return next(request);

    try {
      const response = await next(request);

      if (response.stream) return { ...response, message: this.track(response.message, release) };
      release();

      return response;
    } catch (error) {
      release();
      throw error;
    }
  };

  async *guardLinkCall<A>(method: DescMethod, input: Message, messages: AsyncIterable<A>) {
    const control =
      method === link.LinkedAgentsService.method.callAgentBus &&
      isMessage(input, link.LinkedAgentCallSchema) &&
      finishAgentWork.has(input.operation);

    const release = this.admit(method, control);

    yield* release ? this.track(messages, release) : messages;
  }

  private admit(method: DescMethod, linkedControl = false) {
    // Domain UI services are GatewayService under another path: the same finish and stream rules apply.
    const gateway = ui.gatewayMethodOf(method) !== undefined;
    const control = linkedControl || (gateway && finishWork.has(method.name)) || finishLinkedWork.has(method);

    if (this.draining && !control) throw new ConnectError("Gateway maintenance is in progress", Code.Unavailable);

    if (method.methodKind !== "unary" && !(gateway && workStreams.has(method.name))) return;
    this.#requests++;

    return () => {
      this.#requests--;
    };
  }

  private async *track<A>(messages: AsyncIterable<A>, release: () => void) {
    try {
      yield* messages;
    } finally {
      release();
    }
  }

  private assertUnfenced() {
    if (this.guard.readFence().length) throw new StartupFenced("Gateway startup blocked by a relocation fence");
  }

  async assertReady(): Promise<void> {
    if (!this.#ready) throw new Error("The gateway relocation guard is not ready");
    this.assertUnfenced();
  }

  private readFence() {
    try {
      return this.guard.readFence();
    } catch {
      // Admission stays closed until a later refresh reads the fence again.
      this.#ready = false;

      return undefined;
    }
  }

  async refresh(): Promise<boolean | undefined> {
    if (this.#closing) return undefined;
    const rows = this.readFence();

    if (!rows) return undefined;
    const [row] = rows;
    this.#operationId = row?.operation_id;
    this.#ready = true;

    if (row && row.state !== "draining") throw new StartupFenced("Gateway shutdown required by a relocation fence");

    return row?.idle ?? false;
  }

  async claimShutdown(): Promise<boolean> {
    return this.#operationId !== undefined && this.guard.claimShutdown(this.#operationId);
  }

  async close() {
    if (this.#closing) return;
    this.#closing = true;
    this.guard.close();
  }
}
