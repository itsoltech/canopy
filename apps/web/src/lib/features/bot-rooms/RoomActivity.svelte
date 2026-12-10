<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ParticipantView } from "@canopy/domain/bot-chat";
  import AvatarStack from "#lib/features/bots/components/AvatarStack.svelte";
  import BotStatusLine from "#lib/features/bots/components/BotStatusLine.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import MenuSeparator from "#lib/shared/ui/MenuSeparator.svelte";
  import { rise } from "#lib/shared/ui/motion.ts";
  import RoomReplyLink from "./RoomReplyLink.svelte";
  import { waitingForThreadResult } from "@canopy/client-state/bot-chat-activity";
  import { jobStep, type LiveWork } from "@canopy/client-state/room-activity";
  import { entryExcerpt, localTime } from "./room-view.ts";
  import type { Control } from "./api.ts";

  /**
   * Work in progress on one request, at the end of the conversation where the replies will land: a
   * status line per bot at work and one line for the bots still waiting for a turn. A delegated
   * thread can outlast the bot's reply. The menu beside the lines holds the actions:
   * stopping one reply, closing the collection (replies already under way may still arrive) and
   * stopping the whole request.
   */
  let {
    work,
    questions,
    linked,
    request,
    participant,
    author,
    busy,
    oncontrol,
  }: {
    work: LiveWork;
    questions: ui.BotRoomEntry[];
    /** Name the request: the conversation above no longer makes it obvious. */
    linked: boolean;
    /** The request these replies answer, unless it is older than the loaded messages. */
    request: ui.BotRoomEntry | undefined;
    participant: (botId: string) => ParticipantView;
    author: (id: string) => string;
    busy: boolean;
    oncontrol: (input: Control) => void;
  } = $props();

  const names = new Intl.ListFormat("en", { type: "conjunction" });
  const discussion = $derived(work.discussion);
  const workspaceThreadBotId = $derived(work.workspaceThreadBotId);
  const collecting = $derived(discussion.status === "collecting");

  // A lead's request has a collection that closes and a synthesis that follows; a group message only has replies.
  const led = $derived(discussion.mode === "synthesis" || discussion.mode === "consultation");
  const jobs = $derived([...work.active, ...work.queued]);
  const showActions = $derived(jobs.length > 0 || collecting || discussion.status === "synthesizing");

  // One bot waiting for a turn reads like any other line; several fold into one.
  const lines = $derived(work.queued.length === 1 ? jobs : work.active);
  const queue = $derived(work.queued.length > 1 ? work.queued.map((job) => participant(job.botId)) : []);

  const phase = $derived(
    !led && (jobs.length || workspaceThreadBotId)
      ? ""
      : collecting
        ? "Collecting replies" + (discussion.deadline ? " until " + localTime(discussion.deadline) : "")
        : discussion.status === "synthesizing"
          ? "Writing the synthesis…"
          : "",
  );

  const asked = (job: ui.BotRoomAssignment) =>
    collecting &&
    job.status === "running" &&
    job.role === "consult" &&
    questions.some((q) => q.discussionId === discussion.id && q.authorBotId === job.botId);

  const act = (action: string, assignmentId?: string) =>
    oncontrol({ action, discussionId: discussion.id, assignmentId });
</script>

<section aria-label="Work in progress" class="grid min-w-0 grid-cols-1 gap-1.5 pt-3">
  {#if linked}
    <div class="ms-9 flex min-w-0">
      <RoomReplyLink entryId={discussion.id} label={request ? entryExcerpt(request, author) : "View request"} />
    </div>
  {/if}
  <!-- A fixed column keeps the menu still while statuses change, and in one place for every request. -->
  <div class="flex w-full max-w-xs min-w-0 items-end gap-1">
    <div class="grid min-w-0 flex-1 gap-1.5">
      {#if lines.length || queue.length || workspaceThreadBotId}
        <ul role="list" class="grid min-w-0 gap-1.5">
          {#each lines as job (job.id)}
            {@const step = jobStep(job, asked(job))}
            <li class="min-w-0" in:rise>
              <div role="status" aria-atomic="true">
                <BotStatusLine
                  bot={participant(job.botId)}
                  text={step.label}
                  state={step.state}
                  active={step.active}
                  named
                />
              </div>
            </li>
          {/each}
          {#if workspaceThreadBotId}
            <li class="min-w-0" in:rise>
              <div role="status" aria-atomic="true">
                <BotStatusLine
                  bot={participant(workspaceThreadBotId)}
                  text={waitingForThreadResult.label}
                  state={waitingForThreadResult.state}
                  active={waitingForThreadResult.active}
                  named
                />
              </div>
            </li>
          {/if}
          {#if queue.length}
            {@const list = names.format(queue.map((bot) => bot.name))}
            <li class="flex min-w-0 items-center gap-2" in:rise>
              <AvatarStack participants={queue} alive={false} />
              <p
                role="status"
                class="flex min-w-0 gap-1.5 text-base/6 text-zinc-600 sm:text-sm/6 dark:text-zinc-400"
                title={list}
              >
                <span class="min-w-0 truncate">{list}</span>
                <span class="shrink-0">Queued</span>
              </p>
            </li>
          {/if}
        </ul>
      {/if}
      {#if phase}<p class="ms-9 text-xs wrap-anywhere text-muted">{phase}</p>{/if}
    </div>
    {#if showActions}<span class={["flex shrink-0", !phase && "pb-0.5"]}>
        <DropdownMenu label="Reply actions">
          {#snippet trigger(props)}
            <IconButton {...props} icon="ellipsis-horizontal" size="xs" label="Reply actions" disabled={busy} />
          {/snippet}
          {#each jobs as job (job.id)}
            <MenuItem onselect={() => act("stop_assignment", job.id)}>Stop reply from {author(job.botId)}</MenuItem>
          {/each}
          {#if jobs.length}<MenuSeparator />{/if}
          {#if collecting}<MenuItem onselect={() => act("close_collection")}>Close collection</MenuItem>{/if}
          <MenuItem onselect={() => act("stop_discussion")}>Stop request</MenuItem>
        </DropdownMenu>
      </span>{/if}
  </div>
</section>
