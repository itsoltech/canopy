<script lang="ts">
  import ThreadSecretRow from "./secrets/ThreadSecretRow.svelte";
  import ThreadConnectors from "#lib/features/connectors/ThreadConnectors.svelte";
  import { timestampMs } from "@bufbuild/protobuf/wkt";
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import ScheduleCompactRow from "#lib/features/schedules/ScheduleCompactRow.svelte";
  import { clock } from "#lib/shared/clock.svelte.ts";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import type { ThreadTree } from "../thread-tree.ts";
  import ThreadLineage from "./ThreadLineage.svelte";
  import PanelRow from "./PanelRow.svelte";
  import BackgroundTasksSection from "./BackgroundTasksSection.svelte";
  import WatchdogsSection from "./WatchdogsSection.svelte";
  import type { BackgroundEntry } from "../background-tasks.ts";
  import type { Item } from "@canopy/contracts";
  import { useThreadDirectory } from "../thread-directory.ts";
  import ThreadPlacement from "./ThreadPlacement.svelte";
  import ThreadPullRequests from "#lib/features/github/ThreadPullRequests.svelte";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { useThreadPanel } from "../thread-panel.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { awayReason } from "#lib/features/computers/computers.ts";
  import ThreadAutoArchive from "./ThreadAutoArchive.svelte";
  import ThreadArtifacts from "../artifacts/ThreadArtifacts.svelte";

  const capabilities = useGatewayCapabilities();

  /**
   * Everything about a thread at hand: where it runs, its connectors, pull requests, background tasks,
   * schedules (pause, resume, cancel, schedule another), secrets and its lineage — the main thread with its side
   * threads, agent-started and forked ones marked — plus "New side thread". The floating summary card and the
   * narrow-screen sheet both show it; the title lives in the top bar only.
   */
  let {
    thread,
    tree,
    worker,
    schedules,
    syncStatus,
    secrets = [],
    onsecretchange,
    backgroundTasks = [],
    watchdogs = [],
    onwatchdogchange,
    items = new Map(),
    onshowartifact,
    onbackground,
    onschedule,
    onschedulechange,
    onnewside,
    onworktree,
    class: className,
  }: {
    thread: ui.Thread;
    tree: ThreadTree;
    worker: ui.Worker | undefined;
    /** Active and paused schedules of the thread. */
    schedules: readonly ui.Schedule[];
    syncStatus?: ui.ThreadSyncStatus | undefined;
    /** The thread's secrets; the saved, unexpired ones are listed (pending requests stay above the composer). */
    secrets?: readonly ui.ThreadSecret[];
    onsecretchange?: ((secret: ui.ThreadSecret) => void) | undefined;
    backgroundTasks?: readonly BackgroundEntry[];
    watchdogs?: readonly ui.ProcessWatchdog[];
    onwatchdogchange?: ((watchdog: ui.ProcessWatchdog) => void) | undefined;
    items?: ReadonlyMap<string, Item>;
    onshowartifact?: ((item: Item) => void) | undefined;
    onbackground?: ((id: string) => void) | undefined;
    onschedule?: (() => void) | undefined;
    onschedulechange?: ((schedule: ui.Schedule) => void) | undefined;
    onnewside?: (() => void) | undefined;
    onworktree: () => void;
    class?: ClassValue;
  } = $props();

  const activeSecrets = $derived(
    secrets.filter((s) => s.status === "saved" && (!s.expiresAt || timestampMs(s.expiresAt) > clock.now)),
  );

  const secretsHeading = $derived.by(() => {
    const logins = activeSecrets.filter((secret) => secret.kind === "login").length;

    return !logins ? "Secrets" : logins === activeSecrets.length ? "Logins" : "Logins and secrets";
  });

  const lookup = (id: string) => (tree.main.id === id ? tree.main : tree.sides.find((s) => s.id === id));
  const directory = useThreadDirectory();
  const overview = useOverview();
  const panel = useThreadPanel(() => thread.id);
  const homeName = $derived(overview.machine(thread.nodeId) || "this computer");
  const away = $derived(thread.nodeId ? awayReason(overview.computer(thread.nodeId)) : undefined);

  const stale = $derived(
    !!away ||
      Boolean(thread.worktree?.removedAt) ||
      syncStatus?.reason === "computer_unreachable" ||
      !!panel.data?.stale ||
      !!panel.error,
  );

  // The thread stream carries schedule changes immediately, including an empty list after the last
  // task finishes. The panel's separate read is only a fallback while the home is unreachable.
  const panelSchedules = $derived(
    away || syncStatus?.reason === "computer_unreachable" ? (panel.data?.schedules ?? schedules) : schedules,
  );

  const panelWatchdogs = $derived(
    away || syncStatus?.reason === "computer_unreachable" ? (panel.data?.watchdogs ?? watchdogs) : watchdogs,
  );

  // A forked main thread ("Fork from here") is in its own tree: its source is found among the project's threads.
  const source = $derived(
    thread.forkSourceThreadId
      ? (lookup(thread.forkSourceThreadId) ?? directory.thread(thread.forkSourceThreadId))
      : undefined,
  );
</script>

<div class={["density-chrome grid min-w-0 grid-cols-1 divide-y divide-zinc-950/5 py-1 dark:divide-white/8", className]}>
  {#if stale}<p role="status" class="px-3 py-2 text-sm/5 text-zinc-500 dark:text-zinc-400">
      {#if panel.data?.unavailable}Thread details are unavailable. Manage on {homeName}.
      {:else}{away || `Thread details on ${homeName} are unreachable.`} Showing last known details.{/if}
    </p>{/if}
  <ThreadPlacement {thread} {worker} {onworktree} />
  {#if thread.permissionModeNote}<p class="px-3 py-2 text-sm text-pretty text-zinc-600 sm:text-xs dark:text-zinc-400">
      {thread.permissionModeNote}
    </p>{/if}
  {#if onshowartifact && capabilities?.supportsMethod("ListThreadArtifacts") !== false}
    {#key thread.id}<ThreadArtifacts threadId={thread.id} onshow={onshowartifact} />{/key}
  {/if}
  {#if capabilities?.supports("/pull-requests") !== false}<div>
      <ThreadPullRequests {thread} />
      {#key thread.id}<ThreadAutoArchive {thread} disabled={stale} class="mx-1.5 mb-1" />{/key}
    </div>{:else}<p class="px-3 py-2 text-sm text-zinc-500">Update Canopy on your gateway to link pull requests</p>{/if}

  {#if onbackground}<BackgroundTasksSection
      tasks={backgroundTasks}
      threadId={thread.id}
      {items}
      onopen={onbackground}
    />{/if}

  {#if panelWatchdogs.length > 0}
    <WatchdogsSection threadId={thread.id} watchdogs={panelWatchdogs} disabled={stale} onupdate={onwatchdogchange} />
  {/if}

  {#if activeSecrets.length > 0 && onsecretchange}
    <section aria-labelledby="secrets-title" class="grid min-w-0 grid-cols-1 px-1.5 py-1">
      <h2 id="secrets-title" class="px-2 py-0.5 text-sm/5 text-zinc-500 sm:text-xs/5 dark:text-zinc-400">
        {secretsHeading}
      </h2>
      <ul role="list" class="grid grid-cols-1 gap-0.5">
        {#each activeSecrets as secret (secret.requestId)}
          <li><ThreadSecretRow {secret} onchange={onsecretchange} /></li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if onschedule || panelSchedules.length > 0}
    <section aria-labelledby="schedules-title" class="grid min-w-0 grid-cols-1 px-1.5 py-1">
      <h2 id="schedules-title" class="px-2 py-0.5 text-sm/5 text-zinc-500 sm:text-xs/5 dark:text-zinc-400">
        Scheduled tasks
      </h2>
      {#if panelSchedules.length > 0}
        <ul role="list" class="grid grid-cols-1 gap-0.5">
          {#each panelSchedules as schedule (schedule.id)}
            <li>
              <ScheduleCompactRow
                {schedule}
                disabled={stale}
                onchange={(updated) => {
                  onschedulechange?.(updated);
                  void panel.reload().catch(() => undefined);
                }}
              />
            </li>
          {/each}
        </ul>
      {/if}
      {#if onschedule}
        <PanelRow icon="plus" onclick={onschedule} disabled={stale} class="text-zinc-500 dark:text-zinc-400"
          >Schedule a task</PanelRow
        >
      {:else if !panelSchedules.length}<p class="px-2 py-1 text-sm/5 text-zinc-500 dark:text-zinc-400">
          No scheduled tasks
        </p>
      {/if}
    </section>
  {/if}

  <ThreadConnectors {thread} {panel} {homeName} disabled={stale} />

  {#if thread.forkSourceThreadId}
    <section aria-label="Fork" class="grid min-w-0 grid-cols-1 px-1.5 py-1">
      <PanelRow icon="square-2-stack" href="/threads/{thread.forkSourceThreadId}">
        Forked from {source?.title ?? "another thread"}
        {#snippet aside()}
          <!-- The fork point stays readable when a long title truncates. -->
          {#if thread.forkAfterTurnOrdinal}<span class="shrink-0 text-zinc-500 tabular-nums dark:text-zinc-400"
              >Turn {thread.forkAfterTurnOrdinal}</span
            >{/if}
          <Icon name="arrow-top-right-on-square" class="size-3.5 fill-zinc-400 dark:fill-zinc-500" />
        {/snippet}
      </PanelRow>
    </section>
  {/if}

  <ThreadLineage {tree} currentId={thread.id} {onnewside} />
</div>
