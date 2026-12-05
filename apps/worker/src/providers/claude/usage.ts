import { query, type Options, type Query, type SDKMessage, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate, timestampNow } from "@bufbuild/protobuf/wkt";
import { ProviderUsageSnapshotSchema, type ProviderUsageSnapshot } from "@canopy/contracts";
import { sanitizeProviderUsage } from "@canopy/domain/provider-usage";
import { AsyncChannel } from "@canopy/transport";
import { withDeadline } from "../deadline.ts";
import { claudeUsage, claudeUsageNotification } from "../usage-limits.ts";

type UsageQuery = Pick<Query, "usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET">;

type UsageReading = Awaited<ReturnType<UsageQuery["usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET"]>>;

type UsageLaunch = Pick<Options, "cwd" | "env" | "pathToClaudeCodeExecutable" | "spawnClaudeCodeProcess">;

const readLimits = (session: UsageQuery) =>
  withDeadline(
    session.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
    8_000,
    () => undefined,
  );

/** The SDK accepts control requests before a turn. Closing input only after the read keeps the CLI alive. */
export async function readClaudeUsage(launch: UsageLaunch, signal: AbortSignal) {
  const prompt = new AsyncChannel<SDKUserMessage>();
  const abort = new AbortController();
  const stop = () => abort.abort();
  let session: Query | undefined;

  signal.throwIfAborted();
  signal.addEventListener("abort", stop, { once: true });

  try {
    session = query({
      prompt,
      options: {
        ...launch,
        abortController: abort,
        settingSources: [],
        settings: { disableAllHooks: true, disableSkillShellExecution: true },
        tools: [],
        plugins: [],
        persistSession: false,
        strictMcpConfig: true,
        mcpServers: {},
      },
    });

    return await readLimits(session);
  } finally {
    prompt.close();
    abort.abort();
    session?.close();
    signal.removeEventListener("abort", stop);
  }
}

/** One account per runtime; concurrent threads share the latest windows and the rare SDK read. */
export class ClaudeUsage {
  #snapshot: ProviderUsageSnapshot | undefined;
  #revision = 0;
  #readAt = 0;
  #reading: Promise<void> | undefined;
  readonly #controller = new AbortController();

  constructor(
    readonly publish: ((snapshot: ProviderUsageSnapshot) => void) | undefined,
    snapshot?: ProviderUsageSnapshot,
  ) {
    this.#snapshot = snapshot;
  }

  observe(message: SDKMessage, query?: Query): boolean {
    if (!this.publish) return false;

    if (query && message.type === "system" && message.subtype === "init") void this.read(() => readLimits(query));
    const previous = this.#snapshot;

    const next =
      message.type === "rate_limit_event"
        ? claudeUsage(message.rate_limit_info, previous)
        : claudeUsageNotification(message, previous);

    if (!next) return false;
    this.#revision++;
    this.#snapshot = next;
    this.publish(next);

    return previous?.usingExtraUsage !== true && next.usingExtraUsage === true;
  }

  async close() {
    this.#controller.abort();
    await this.#reading;
  }

  read(load: (signal: AbortSignal) => Promise<UsageReading | undefined>, force = false): Promise<void> {
    if (this.#reading) return this.#reading;

    if (!this.publish || this.#controller.signal.aborted || (!force && Date.now() - this.#readAt < 15 * 60_000))
      return Promise.resolve();
    this.#readAt = Date.now();

    return (this.#reading = this.#refresh(load).finally(() => {
      this.#reading = undefined;
    }));
  }

  async #refresh(load: (signal: AbortSignal) => Promise<UsageReading | undefined>) {
    const revision = this.#revision;

    try {
      const { signal } = this.#controller;
      const result = await load(signal);

      if (!result?.rate_limits_available || !result.rate_limits || signal.aborted || revision !== this.#revision)
        return;
      const limits = result.rate_limits;

      const windows = (["five_hour", "seven_day", "seven_day_opus", "seven_day_sonnet"] as const).flatMap((key) => {
        const window = limits[key];

        if (!window) return [];
        const date = window.resets_at ? new Date(window.resets_at) : undefined;

        return [
          {
            key,
            usedPercent: window.utilization ?? undefined,
            resetsAt: date && Number.isFinite(date.getTime()) ? timestampFromDate(date) : undefined,
            reached: (window.utilization ?? 0) >= 100,
          },
        ];
      });

      this.#snapshot = sanitizeProviderUsage(
        create(ProviderUsageSnapshotSchema, {
          windows,
          observedAt: timestampNow(),
          creditsAvailable: limits.extra_usage?.is_enabled,
          usingExtraUsage: this.#snapshot?.usingExtraUsage,
        }),
      );
      this.publish?.(this.#snapshot);
    } catch {
      // Optional, experimental control method: older CLIs can still report rate_limit_event.
    }
  }
}
