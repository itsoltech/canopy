import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, type StdioServerParameters } from "@modelcontextprotocol/sdk/client/stdio.js";
import { abortable, requestDeadline, STDIO_TIMEOUT_MS } from "./protocol.ts";

/** The SDK also closes on framing failures. Every caller joins the same shutdown. */
class AutomationTransport extends StdioClientTransport {
  private closing: Promise<void> | undefined;

  override close(): Promise<void> {
    this.closing ??= super.close();

    return this.closing;
  }
}

/** One stdio child. Its SDK state and exit notification never cross a restart. */
export class StdioProcess {
  readonly client = new Client({ name: "Canopy", version: "1" });
  readonly ready: Promise<void>;
  private readonly transport: AutomationTransport;
  private readonly exited = Promise.withResolvers<void>();
  private childStarted = false;
  private closing: Promise<void> | undefined;

  constructor(params: StdioServerParameters, stopped: AbortSignal) {
    this.transport = new AutomationTransport(params);
    this.transport.onclose = () => this.exited.resolve();
    this.ready = this.connect(stopped);
  }

  private async connect(stopped: AbortSignal): Promise<void> {
    const deadline = requestDeadline([stopped], STDIO_TIMEOUT_MS);

    try {
      const connecting = this.client.connect(this.transport, { signal: deadline.signal, timeout: STDIO_TIMEOUT_MS });
      this.childStarted = this.transport.pid !== null;
      await abortable(connecting, deadline.signal);
      deadline.signal.throwIfAborted();
    } catch {
      await this.close();
      throw new Error("Local automation initialization failed");
    } finally {
      deadline.dispose();
    }
  }

  close(): Promise<void> {
    this.closing ??= this.shutdown();

    return this.closing;
  }

  private async shutdown(): Promise<void> {
    try {
      await this.client.close();
    } finally {
      await this.transport.close();

      if (this.childStarted) {
        const deadline = requestDeadline([], 1_000);

        try {
          await abortable(this.exited.promise, deadline.signal);
        } finally {
          deadline.dispose();
        }
      }
    }
  }
}
