import { Code, ConnectError, type HandlerContext } from "@connectrpc/connect";
import type { computerLink as link } from "@canopy/contracts";
import { certificateIdentity } from "@canopy/transport/computer-identity";
import { LinkOutput } from "./link-output.ts";
import { PREVIEW_METHODS, type RemoteCalls } from "./remote.ts";
import { computersState, type Connection } from "./runtime-context.ts";
import type { LinkedComputers } from "./runtime.ts";
import { PEER_HANDSHAKE_TIMEOUT_MS } from "./timing.ts";
import { claimTransport, linkClient, remoteCertificate, type LinkIdentity } from "./transport.ts";

const HEADER = "canopy-preview-link";
const IDLE_MS = 30_000;
const unavailable = () => new ConnectError("Preview connection unavailable", Code.Unavailable);
const opening = { body: { case: "previewOpen", value: {} } } as const;

type Session = {
  calls: RemoteCalls;
  output: LinkOutput;
  stop: AbortController;
  deadline?: Timer;
  attached: boolean;
  ready: boolean;
  lastActivity: number;
  waiting: Set<() => void>;
};

/** One independently flow-controlled session on demand per negotiated primary link.
 * Only its original dialer needs a route. The listener asks it to dial when the first watch runs in reverse. */
export class PreviewLink {
  #session: Session | undefined;

  constructor(
    readonly id: string,
    private readonly primary: RemoteCalls,
    private readonly connection: Connection,
    private readonly dial?: { address: string; certificate: string; identity: LinkIdentity },
  ) {}

  #start() {
    const output = new LinkOutput({
      maxItems: 144,
      reservedItems: 140,
      overflow: () => new ConnectError("Preview connection fell behind", Code.ResourceExhausted),
    });

    const session: Session = {
      calls: this.primary.forPreview(output),
      output,
      stop: new AbortController(),
      attached: false,
      ready: false,
      lastActivity: Date.now(),
      waiting: new Set(),
    };

    this.#session = session;
    session.deadline = setTimeout(() => this.#end(session), PEER_HANDSHAKE_TIMEOUT_MS).unref();

    return session;
  }

  async open(signal: AbortSignal) {
    signal.throwIfAborted();

    if (this.primary.closed) throw unavailable();

    if (!this.#session) {
      if (this.dial) this.requested();
      else {
        this.#start();
        this.connection.send(opening);
      }
    }

    const session = this.#session;

    if (!session) throw unavailable();

    if (!session.ready) {
      if (session.waiting.size >= 64) throw new ConnectError("Too many pending preview calls", Code.ResourceExhausted);

      await new Promise<void>((resolve) => {
        const wake = () => {
          session.waiting.delete(wake);
          signal.removeEventListener("abort", wake);
          resolve();
        };

        session.waiting.add(wake);
        signal.addEventListener("abort", wake, { once: true });
      });
      signal.throwIfAborted();
    }

    if (this.#session !== session || !session.ready) throw unavailable();
    session.lastActivity = Date.now();

    return session.calls;
  }

  requested() {
    if (!this.dial || this.#session || this.primary.closed) return;
    const session = this.#start();
    void this.#connect(session, this.dial).catch(() => this.#end(session));
  }

  async #connect(session: Session, dial: { address: string; certificate: string; identity: LinkIdentity }) {
    const client = linkClient(dial.address, dial.certificate, dial.identity);

    try {
      session.output.pushFrame(opening);

      const stream = client.connectPreview(session.output.frames(), {
        headers: { [HEADER]: this.id },
        signal: session.stop.signal,
      });

      await this.#receive(session, stream);
    } finally {
      client.close();
      this.#end(session);
    }
  }

  async *accept(request: AsyncIterable<link.LinkFrame>, signal: AbortSignal) {
    if (this.dial || this.primary.closed || this.#session?.attached || signal.aborted)
      throw new ConnectError("Preview connection unavailable", Code.FailedPrecondition);
    const session = this.#session ?? this.#start();
    session.attached = true;
    const stop = () => this.#end(session);
    signal.addEventListener("abort", stop, { once: true });

    try {
      session.output.pushFrame(opening);
      void this.#receive(session, request).then(stop, stop);
      yield* session.output.frames();
    } finally {
      signal.removeEventListener("abort", stop);
      stop();
    }
  }

  async #receive(session: Session, input: AsyncIterable<link.LinkFrame>) {
    for await (const { body } of input) {
      if (session !== this.#session || this.primary.closed) return;
      session.lastActivity = Date.now();

      if (!session.ready) {
        if (body.case !== "previewOpen") throw unavailable();
        clearTimeout(session.deadline);
        session.ready = true;
        this.#idle(session);

        for (const wake of session.waiting) wake();
        continue;
      }

      if (body.case === "remoteRequest") {
        if (!PREVIEW_METHODS.has(body.value.method)) throw unavailable();
      } else if (body.case !== "remoteResponse" && body.case !== "remoteCancel") throw unavailable();
      session.calls.receive(body);
    }
  }

  #idle(session: Session) {
    session.deadline = setTimeout(() => {
      if (this.#session !== session) return;

      if (!session.calls.busy && Date.now() - session.lastActivity >= IDLE_MS) this.#end(session);
      else this.#idle(session);
    }, IDLE_MS).unref();
  }

  reset() {
    if (this.#session) this.#end(this.#session);
  }

  #end(session: Session) {
    if (this.#session !== session) return;
    this.#session = undefined;
    clearTimeout(session.deadline);
    session.calls.close();
    session.output.discard();
    session.stop.abort();

    for (const wake of session.waiting) wake();
  }
}

/** Match a live incoming Connect, after rechecking the exact certificate against the current owner's pin. */
export async function* acceptPreview(
  host: LinkedComputers,
  request: AsyncIterable<link.LinkFrame>,
  context: HandlerContext,
) {
  claimTransport(context, "preview");
  const state = host[computersState];
  const remote = certificateIdentity(context.values.get(remoteCertificate));
  const peer = await host.store.peer(remote.nodeId);
  const id = context.requestHeader.get(HEADER);

  if (!peer || peer.fingerprint !== remote.fingerprint)
    throw new ConnectError("Computer certificate is not pinned", Code.Unauthenticated);

  if (state.ready && !state.stopped && !state.paused && id) {
    for (const connection of state.active.get(remote.nodeId) ?? []) {
      const preview = connection.remote?.preview;

      if (connection.ready && connection.protocol && !connection.route && preview?.id === id) {
        yield* preview.accept(request, context.signal);

        return;
      }
    }
  }

  throw new ConnectError("Preview connection unavailable", Code.FailedPrecondition);
}
