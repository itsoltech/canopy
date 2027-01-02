<script lang="ts">
  import Icon from "#lib/shared/ui/Icon.svelte";
  import Rule from "#lib/shared/ui/Rule.svelte";
  import LiveText from "#lib/shared/ui/LiveText.svelte";
  import type { FeedRow } from "../feed.ts";
  import { useThreadDirectory } from "../thread-directory.ts";
  import ThreadLink from "./items/ThreadLink.svelte";
  import UserMessageView from "./items/UserMessageView.svelte";
  import { steeringNote } from "@canopy/client-state/steer-note";
  import TimelineRowView from "./TimelineRowView.svelte";
  import WorkFold from "./WorkFold.svelte";
  import WorkGroup from "./WorkGroup.svelte";
  import AnswerSlot from "./AnswerSlot.svelte";
  import ShellMessage from "./ShellMessage.svelte";
  import { activitySurface } from "./activity-header.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import RewindHistory from "./RewindHistory.svelte";

  /**
   * One row of the thread page's feed. Rows space themselves (bottom padding, measured with the row);
   * the rows of a fork's inherited history share a well, folded under its header (`ontoggle`). An ended
   * turn's work is one "Worked for …" row per segment (`onwork` opens or closes it, by fold id); the rows it opened
   * hang off a rule under its chevron. A turn's rows carry its id (`data-turn`): hovering or focusing any
   * of them reveals the turn's quiet details (turn-reveal).
   */
  let {
    row,
    ontoggle,
    onwork,
    ongroup,
    lockedTurnId = "",
    onhistory,
    historyLoading = false,
    historyError = "",
  }: {
    row: FeedRow;
    ontoggle: () => void;
    /** `rowKey`: the toggled header's row, which keeps its place on screen. */
    onwork: (fold: string, rowKey: string) => void;
    ongroup: (key: string, rowKey: string) => void;
    lockedTurnId?: string;
    onhistory?: () => void;
    historyLoading?: boolean;
    historyError?: string;
  } = $props();

  const directory = useThreadDirectory();
  const well = "bg-zinc-950/2.5 px-3 dark:bg-white/4";

  // A tool group's header keeps its gap open or closed; its first row is drawn up into it (`lead`), so the rows
  // collapse under a header that stays put.
  const attached = () => row.kind === "timeline" && row.group === "body";

  const lead = (row: FeedRow) =>
    row.kind === "timeline" && row.lead && (row.history || row.lead === "end" ? "-mt-3" : "-mt-1");

  const turnId = $derived.by(() => {
    if (row.kind === "work" || row.kind === "work-group" || row.kind === "answer" || row.kind === "work-gap")
      return row.turn.id;

    if (row.kind !== "timeline") return undefined;
    const inner = row.row;

    return inner.kind === "item"
      ? inner.node.entry.turnId || undefined
      : inner.kind === "notice"
        ? inner.notice.turnId || undefined
        : inner.turn.id;
  });

  const heading = $derived.by(() => {
    if (row.kind !== "history-head") return "";

    if (row.threadIds.length > 1) return `History from ${row.threadIds.length} threads`;

    return `History from “${directory.thread(row.threadIds[0] ?? row.sourceId)?.title ?? "the source thread"}”`;
  });
</script>

{#if row.kind === "rewind"}
  <div class="pb-3"><RewindHistory {row} /></div>
{:else if row.kind === "history-head"}
  <div class={[!row.open && "pb-3"]}>
    <div class={[well, row.open ? "rounded-t-xl" : "rounded-xl"]}>
      <button
        type="button"
        class="flex w-full min-w-0 items-start gap-2 rounded-md py-2.5 text-left text-base/6 focus-ring select-none sm:py-2 sm:text-sm/6"
        aria-expanded={row.open}
        onclick={ontoggle}
      >
        <span class="flex h-lh items-center"
          ><Icon
            name="chevron-right"
            class={["t-acc-chevron fill-zinc-400 dark:fill-zinc-500", row.open && "rotate-90"]}
          /></span
        >
        <span class="flex min-w-0 flex-1 items-center gap-2">
          <span class="flex min-w-0 items-center gap-2 text-zinc-700 dark:text-zinc-300">
            <Icon name="square-2-stack" class="shrink-0 fill-zinc-400 dark:fill-zinc-500" />
            <span class="truncate">{heading}</span>
          </span>
          <span class="shrink-0 text-sm/6 text-zinc-500 tabular-nums sm:text-xs/6 dark:text-zinc-400"
            >{row.turns} {row.turns === 1 ? "turn" : "turns"}</span
          >
        </span>
      </button>
    </div>
  </div>
{:else if row.kind === "history-part"}
  <div class={[well, "pt-2 pb-1"]}>
    <p class="flex items-center gap-1.5 text-sm/5 text-zinc-500 sm:text-xs/5 dark:text-zinc-400">
      <span class="shrink-0">From</span><ThreadLink threadId={row.threadId} fallback="an earlier thread" />
    </p>
  </div>
{:else if row.kind === "work-gap"}
  <div
    class="flex min-h-11 items-center gap-2 pb-1 text-sm/5 text-zinc-500 sm:text-xs/5 dark:text-zinc-400"
    data-turn={turnId}
    role="status"
  >
    {#if historyError}
      <span>{historyError}</span><Button size="sm" variant="ghost" onclick={onhistory}>Retry</Button>
    {:else}
      <Button size="sm" variant="ghost" icon="clock" loading={historyLoading} onclick={onhistory}>
        {historyLoading ? "Loading earlier work…" : "Show earlier work"}
      </Button>
    {/if}
  </div>
{:else if (row.kind === "timeline" || row.kind === "work" || row.kind === "work-group" || row.kind === "answer") && row.history}
  <div class={[row.last && "pb-3"]} data-turn={turnId}>
    <div class={[well, !attached() && "pb-3", row.last && "rounded-b-xl"]}>
      <!-- Its own block context: a group's first row drawn up into its header's gap leaves this well in place. -->
      <div class="flow-root opacity-90">{@render body(row)}</div>
    </div>
  </div>
{:else if row.kind === "answer"}
  <div data-turn={turnId}><AnswerSlot row={row.row} /></div>
{:else if row.kind === "timeline" || row.kind === "work" || row.kind === "work-group"}
  <!-- A turn's start is mostly space (its details are quiet): it sits close to the input under it. Rows inside the
       work fold are a dense list, a step tighter than the conversation around them. -->
  <div
    class={attached()
      ? ""
      : !row.end &&
          ((row.kind === "timeline" && (row.row.kind === "turn-start" || row.work)) || row.kind === "work-group")
        ? "pb-1"
        : "pb-3"}
    data-turn={turnId}
  >
    {@render body(row)}
  </div>
{:else if row.kind === "forked"}
  {@const turn = directory.thread(directory.currentId)?.forkAfterTurnOrdinal}
  <div class="flex items-center gap-3 pb-3 text-sm/5 text-zinc-500 sm:text-xs/5 dark:text-zinc-400">
    <span class="flex min-w-0 items-center gap-1.5">
      <span class="shrink-0">Forked from</span><ThreadLink
        threadId={row.sourceId}
        fallback="the source thread"
      />{#if turn}<span class="shrink-0 tabular-nums">· Turn {turn}</span>{/if}
    </span>
    <Rule class="min-w-8" />
  </div>
{:else if row.kind === "working"}
  <p class="pb-3 text-base/6 sm:text-sm/6">
    <LiveText text={lockedTurnId ? "Working while locked" : "Working…"} class="py-1 font-medium" />
  </p>
{:else}
  <div class="pb-3">
    {#if row.steer.shellCommand !== undefined}
      <ShellMessage
        command={row.steer.shellCommand}
        result={row.steer.shellResult}
        status={row.steer.status}
        reason={row.steer.reason}
        pending={row.steer.status === "pending"}
      />
    {:else}
      <UserMessageView
        shortcuts={row.steer.playfulShortcuts}
        viaMcp={row.steer.viaMcp}
        message={{
          text: row.steer.text,
          authorAgentId: row.steer.sourceThreadId,
          attachments: [],
          mentions: row.steer.mentions,
        }}
        quotes={row.steer.quotes}
        files={row.steer.attachments}
        note={steeringNote(row.steer)}
        sender={row.steer.sender}
        pending
      />
    {/if}
  </div>
{/if}

{#snippet body(row: Extract<FeedRow, { kind: "timeline" | "work" | "work-group" | "answer" }>)}
  {#if row.kind === "work"}
    <WorkFold
      locked={row.summary.live && !row.history && row.turn.id === lockedTurnId}
      summary={row.summary}
      turn={row.turn}
      open={row.open}
      ontoggle={() => onwork(row.fold, row.key)}
    />
  {:else if row.kind === "work-group"}
    <div class={["ml-2 border-l border-zinc-950/10 pl-4 dark:border-white/10", !row.open && "-mb-1 pb-1"]}>
      <WorkGroup
        label={row.label}
        open={row.open}
        running={row.running}
        hint={row.hint}
        icon={row.icon}
        status={row.status}
        statusCount={row.statusCount}
        ontoggle={() => ongroup(row.key.replace(/^history:[^:]+:/, ""), row.key)}
      />
    </div>
  {:else if row.kind === "answer"}
    <AnswerSlot row={row.row} />
  {:else if row.work}
    <!-- The rule continues the fold's chevron (size-4, centred at 8px); it runs through the row gap. -->
    <div class={["ml-2 border-l border-zinc-950/10 pl-4 dark:border-white/10", !attached() && "-mb-1 pb-1", lead(row)]}>
      {#if row.group}
        <div class={[activitySurface, "activity-group-row px-2 pb-1"]} data-end={row.group === "end" || undefined}>
          <TimelineRowView row={row.row} />
        </div>
      {:else}
        <div
          class={row.row.kind === "item" && row.row.node.entry.item.content.case === "agentMessage"
            ? "py-2"
            : undefined}
        >
          <TimelineRowView row={row.row} />
        </div>
      {/if}
    </div>
  {:else}
    <TimelineRowView row={row.row} />
  {/if}
{/snippet}
