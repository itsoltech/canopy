import type { PromptEvent, ToolCall } from "@canopy/acp";
import { PLATFORM_SERVER } from "@canopy/domain";
import { Option, Schema } from "effect";
import type { ThreadEventInit } from "../../journal/index.ts";
import { AcpEventMapper } from "../acp/mapping.ts";
import { emptyUsage } from "../token-usage.ts";
import { antigravityMcpDispatch, antigravityToolName } from "./permissions.ts";
import type { AntigravityPricing } from "./pricing.ts";

const Input = Schema.decodeUnknownOption(Schema.JsonObject);
const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const Totals = Schema.decodeUnknownOption(
  Schema.Struct({
    inputTokens: Count,
    outputTokens: Count,
    cachedReadTokens: Schema.optionalKey(Count),
    cachedWriteTokens: Schema.optionalKey(Count),
    thoughtTokens: Schema.optionalKey(Count),
  }),
);

export function antigravityPlatformUse(tool: ToolCall) {
  const dispatch = antigravityMcpDispatch(tool);

  if (dispatch?.ServerName === PLATFORM_SERVER) return { name: dispatch.ToolName, args: dispatch.Arguments };
  const name = antigravityToolName(tool);
  const prefix = `mcp_${PLATFORM_SERVER}_`;

  if (!name?.startsWith(prefix)) return undefined;
  const raw = Option.getOrUndefined(Input(tool.rawInput));

  if (!raw) return undefined;
  // agy adds toolSummary to every model-facing MCP schema, then removes it from tools/call.arguments.
  const { toolSummary: _summary, ...args } = raw;

  return { name: name.slice(prefix.length), args };
}

interface AccumulatedTotals {
  inputTokens: number;
  outputTokens: number;
  cachedReadTokens: number;
  cachedWriteTokens: number;
  thoughtTokens: number;
}

export class AntigravityEventMapper extends AcpEventMapper {
  #totals: AccumulatedTotals | undefined;

  constructor(
    turnId: string,
    cwd: string,
    readonly model: string,
    readonly pricing?: AntigravityPricing,
  ) {
    super(turnId, cwd, "antigravity");
  }
  protected override platformTool(tool: ToolCall): boolean {
    return Boolean(antigravityPlatformUse(tool));
  }
  #addTotals(totals: {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cachedReadTokens?: number | undefined;
    readonly cachedWriteTokens?: number | undefined;
    readonly thoughtTokens?: number | undefined;
  }): void {
    this.#totals = {
      inputTokens: (this.#totals?.inputTokens ?? 0) + totals.inputTokens,
      outputTokens: (this.#totals?.outputTokens ?? 0) + totals.outputTokens,
      cachedReadTokens: (this.#totals?.cachedReadTokens ?? 0) + (totals.cachedReadTokens ?? 0),
      cachedWriteTokens: (this.#totals?.cachedWriteTokens ?? 0) + (totals.cachedWriteTokens ?? 0),
      thoughtTokens: (this.#totals?.thoughtTokens ?? 0) + (totals.thoughtTokens ?? 0),
    };
  }
  override async handoff(event: Extract<PromptEvent, { type: "handoff" }>): Promise<ThreadEventInit[]> {
    const totals = Option.getOrUndefined(Totals(event.usage));

    if (totals) this.#addTotals(totals);

    return super.handoff(event);
  }
  override async complete(event: Extract<PromptEvent, { type: "complete" }>): Promise<ThreadEventInit[]> {
    const events = await super.complete(event);
    const current = Option.getOrUndefined(Totals(event.usage));

    if (current) this.#addTotals(current);
    const totals = this.#totals;

    if (!totals) return events;

    // agy's prompt totals report cache reads/writes separately from input. Output already includes thought tokens.
    const cached = BigInt(totals.cachedReadTokens);
    const written = BigInt(totals.cachedWriteTokens);
    const input = BigInt(totals.inputTokens) + cached + written;

    const quote = await this.pricing?.quote(this.model, {
      inputTokens: Number(input),
      outputTokens: totals.outputTokens,
      cachedInputTokens: totals.cachedReadTokens,
      cacheWriteInputTokens: totals.cachedWriteTokens,
      reasoningOutputTokens: totals.thoughtTokens,
    });

    const usage = {
      ...emptyUsage(),
      model: this.model,
      requestedServiceTier: "default",
      inputTokens: input,
      outputTokens: BigInt(totals.outputTokens),
      cachedInputTokens: cached,
      cacheWriteInputTokens: written,
      reasoningOutputTokens: BigInt(totals.thoughtTokens),
      ...(quote && { estimatedCostUsd: quote.usd, pricingVersion: quote.version }),
    };

    this.usage = [usage];

    return [...events, { turnId: this.turnId, body: { case: "usageUpdated", value: { usage } } }];
  }
}
