<script lang="ts">
  import { Provider, type bots } from "@canopy/contracts";
  import { tick, type Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { modelDisplayName } from "#lib/features/models/catalog.ts";
  import { requestJson } from "#lib/shared/http.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { botParticipant } from "../live.ts";
  import { mascotFor, resolveMascotShape } from "../mascot.ts";
  import { stateForStatus } from "@canopy/ui/mascot-expression";
  import { openBotSettings } from "../settings/open.ts";
  import MascotFace from "../components/MascotFace.svelte";
  import DelegatedThreadsDetails from "./DelegatedThreadsDetails.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import FinishPolicy from "#lib/features/bot-rooms/FinishPolicy.svelte";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import DetailsSection from "./DetailsSection.svelte";
  import RoutineHistory from "./RoutineHistory.svelte";
  import RoutineRow from "./RoutineRow.svelte";
  import TriggerRow from "./TriggerRow.svelte";
  import WaitingRow from "./WaitingRow.svelte";
  import ReminderRow from "./ReminderRow.svelte";
  import BotHome from "../components/BotHome.svelte";
  import { useBotHome } from "../home.svelte.ts";

  /** Section composition leaves a slot for Connections without coupling to the settings editor. */
  let {
    bot,
    active,
    oncreate,
    delegatedThreads,
    preview,
    routines,
    triggers = [],
    waiting = [],
    onreveal,
    reminders,
    status = "",
    onclose,
    children,
    class: className,
  }: {
    bot: bots.Bot;
    active: boolean;
    oncreate: (() => void) | undefined;
    delegatedThreads?: bots.Bot["delegatedThreads"] | null;
    preview?: Snippet;
    routines: readonly bots.BotRoutine[];
    triggers?: readonly bots.BotTrigger[];
    /** Pending questions and approvals visible in the conversation. */
    waiting?: readonly bots.BotApproval[];
    onreveal?: (approvalId: string) => void;
    reminders: readonly bots.BotReminder[];
    status?: string;
    onclose: () => void;
    children?: Snippet;
    class?: ClassValue;
  } = $props();

  const participant = $derived(botParticipant(bot));
  const capabilities = useGatewayCapabilities();
  const home = useBotHome(() => bot.nodeId);
  const config = $derived(bot.configuration!);
  const shape = $derived(resolveMascotShape(config.shape) ? config.shape : undefined);

  const provider = $derived(
    config.provider === Provider.CODEX ? "Codex" : config.provider === Provider.GROK ? "Grok" : "Claude",
  );

  const model = $derived(config.model ? `${modelDisplayName(config.model)} · ${provider}` : provider);
  let allRoutines = $state(false);

  const nextRun = (routine: bots.BotRoutine) =>
    routine.enabled && routine.nextRunAt ? Number(routine.nextRunAt.seconds) : Infinity;

  const orderedRoutines = $derived(routines.toSorted((a, b) => nextRun(a) - nextRun(b)));
  let busy = $state<Record<string, boolean>>({});
  let error = $state("");
  let removing = $state<{ kind: "routine" | "trigger"; id: string; title: string }>();
  let confirming = $state(false);
  const noun = $derived(removing?.kind === "trigger" ? "trigger" : "routine");

  async function act<T>(id: string, action: () => Promise<T>) {
    if (busy[id]) return;
    busy = { ...busy, [id]: true };
    error = "";

    try {
      await action();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Could not update this bot.";
    } finally {
      busy = { ...busy, [id]: false };
    }
  }

  let selected = $state("");
  let returnTo: HTMLButtonElement | undefined;
  let heading = $state<HTMLHeadingElement>();
  const current = $derived(routines.find((r) => r.id === selected));

  async function showHistory(id: string, target: HTMLButtonElement) {
    returnTo = target;
    selected = id;
    await tick();
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "start" });
  }

  async function back() {
    selected = "";
    await tick();
    returnTo?.focus();
  }

  function toggle(routine: bots.BotRoutine, enabled: boolean) {
    void act(routine.id, () => requestJson("PUT", `/api/bots/${bot.id}/routines/${routine.id}`, { enabled }));
  }

  function toggleTrigger(trigger: bots.BotTrigger, enabled: boolean) {
    void act(trigger.id, () => requestJson("PUT", `/api/bots/${bot.id}/triggers/${trigger.id}`, { enabled }));
  }

  function confirmRemove(kind: "routine" | "trigger", item: { id: string; title: string }) {
    removing = { kind, id: item.id, title: item.title };
    confirming = true;
  }

  async function remove() {
    if (!removing) return;
    const item = removing;
    await act(item.id, async () => {
      await requestJson("DELETE", `/api/bots/${bot.id}/${item.kind}s/${item.id}`);
      confirming = false;
      removing = undefined;
    });
  }
</script>

{#if current}
  <div class={["min-h-full bg-surface px-4 pb-6", className]}>
    <div
      class="sticky top-0 z-10 -mx-4 flex h-12 items-center justify-between bg-surface px-2 max-sm:mt-2"
      data-window-drag
      data-window-end
    >
      <Button variant="ghost" size="sm" icon="chevron-left" onclick={back}>Routines</Button>
      <IconButton icon="x-mark" label="Close bot details" onclick={onclose} />
    </div>
    <h2
      data-profile-heading
      tabindex="-1"
      bind:this={heading}
      class="mb-2 scroll-mt-12 text-lg/6 font-semibold text-pretty wrap-anywhere outline-none"
    >
      {current.title}
    </h2>
    {#key current.id}<RoutineHistory botId={bot.id} routine={current} />{/key}
  </div>
{/if}
<div hidden={!!current} class={["min-h-full min-w-0 bg-surface px-4 pb-6 text-base/6 sm:text-sm/5", className]}>
  <div
    class="profile-header sticky top-0 z-10 -mx-4 flex min-h-16 items-center gap-2 border-b border-divider bg-surface py-3 pr-2 pl-3 max-sm:mt-2"
    data-window-drag
  >
    <MascotFace
      {shape}
      color={config.color}
      legacy={shape ? undefined : mascotFor(bot.id, config.shape)}
      state={status ? stateForStatus(status) : "idle"}
      event={bot.lastMessage?.id}
      label={participant.name}
      class="size-10 shrink-0"
    />
    <div class="grid min-w-0 flex-1">
      <h2
        data-profile-heading
        tabindex="-1"
        title={participant.name}
        class="truncate rounded text-lg/6 font-semibold focus-ring"
      >
        {participant.name}
      </h2>
      <p class="truncate text-sm/5 text-muted sm:text-xs/5" title={model}>{model}</p>
    </div>
    <div class="flex shrink-0 items-center gap-1">
      <IconButton
        icon="pencil-square"
        data-guide={bot.nodeId ? "bot-away" : "bot-edit"}
        label="Edit bot"
        disabled={Boolean(home.reason)}
        onclick={() => openBotSettings(bot.id)}
      />
      <IconButton icon="x-mark" label="Close bot details" onclick={onclose} />
    </div>
  </div>
  {#if error}<Alert tone="error">{error}</Alert>{/if}
  {#if bot.nodeId}<BotHome nodeId={bot.nodeId} banner />{/if}
  {#if status}
    <p role="status" class="border-b border-divider py-3 text-pretty wrap-anywhere text-muted">{status}</p>
  {/if}
  {#if waiting.length && onreveal}
    <DetailsSection title="Waiting for you">
      <ul role="list" class="-my-1 divide-y divide-divider">
        {#each waiting as item (item.id)}
          <WaitingRow {item} onreveal={() => onreveal(item.id)} />
        {/each}
      </ul>
    </DetailsSection>
  {/if}
  {#if active && !current}{@render preview?.()}{/if}
  {#if delegatedThreads !== undefined}
    <DelegatedThreadsDetails botId={bot.id} counts={delegatedThreads} active={active && !current} />
  {/if}
  {#if reminders.length}
    <DetailsSection title="Reminders">
      <ul role="list" class="grid gap-4">
        {#each reminders as reminder (reminder.id)}
          <ReminderRow
            {reminder}
            disabled={Boolean(home.reason)}
            busy={busy[reminder.id] ?? false}
            oncancel={() =>
              void act(reminder.id, () => requestJson("DELETE", `/api/bots/${bot.id}/reminders/${reminder.id}`))}
          />
        {/each}
      </ul>
    </DetailsSection>
  {/if}
  <DetailsSection title="Routines">
    {#snippet action()}
      <Button variant="ghost" icon="plus" size="sm" disabled={!oncreate} onclick={oncreate}>Add routine</Button>
    {/snippet}
    {#if routines.length}
      <ul role="list" class="divide-y divide-divider">
        {#each orderedRoutines.slice(0, allRoutines ? undefined : 3) as routine (routine.id)}
          <RoutineRow
            {routine}
            onhistory={capabilities?.supportsMethod("ListBotRoutineRuns") !== false
              ? (target) => void showHistory(routine.id, target)
              : undefined}
            busy={busy[routine.id] ?? false}
            disabled={bot.archived || Boolean(home.reason)}
            ontoggle={(enabled) => toggle(routine, enabled)}
            ondelete={() => confirmRemove("routine", routine)}
          />
        {/each}
      </ul>
      {#if routines.length > 3}
        <div>
          <Button variant="text" size="sm" aria-expanded={allRoutines} onclick={() => (allRoutines = !allRoutines)}>
            {allRoutines ? "Show fewer routines" : `Show all ${routines.length} routines`}
          </Button>
        </div>
      {/if}
    {:else}
      <p class="text-pretty text-muted">Schedule a recurring task, like a weekly project update.</p>
    {/if}
  </DetailsSection>
  {#if triggers.length}
    <DetailsSection title="Event triggers">
      <ul role="list" class="divide-y divide-divider">
        {#each triggers as trigger (trigger.id)}
          <TriggerRow
            item={trigger}
            busy={busy[trigger.id] ?? false}
            disabled={bot.archived || Boolean(home.reason)}
            ontoggle={(enabled) => toggleTrigger(trigger, enabled)}
            ondelete={() => confirmRemove("trigger", trigger)}
          />
        {/each}
      </ul>
    </DetailsSection>
  {:else}
    <Disclosure summaryClass="py-4 font-medium" class="border-b border-divider">
      {#snippet summary()}Event triggers{/snippet}
      <p class="pb-4 text-pretty text-muted">Ask your bot to watch for an event, like a failed turn in a project.</p>
    </Disclosure>
  {/if}
  {#if !bot.nodeId && capabilities?.supportsMethod("GetBotFinishPolicy") !== false}
    <DetailsSection title="Finish check">
      {#key bot.id}<FinishPolicy kind="bot" id={bot.id} />{/key}
    </DetailsSection>
  {/if}
  {@render children?.()}
</div>

<Dialog
  bind:open={confirming}
  title={`Delete ${noun}?`}
  description={removing
    ? `“${removing.title}” will stop running. Ask your bot to set it up again if you change your mind.`
    : undefined}
  dismissible={!removing || !busy[removing.id]}
>
  <div class="flex justify-end gap-2 pt-5">
    <Button variant="secondary" disabled={removing ? busy[removing.id] : false} onclick={() => (confirming = false)}
      >Keep {noun}</Button
    >
    <Button variant="danger" loading={removing ? busy[removing.id] : false} onclick={remove}>Delete {noun}</Button>
  </div>
  {#if error}<p role="alert" class="pt-3 text-base/6 text-rose-600 sm:text-sm/5 dark:text-rose-400">{error}</p>{/if}
</Dialog>

<style>
  /* Leave the native title strip clear without narrowing the name or hiding panel actions. */
  :global(html:is([data-canopy-platform="win32"], [data-canopy-platform="linux"]):not([data-window-fullscreen]) aside)
    .profile-header {
    padding-top: var(--window-titlebar-height);
  }
</style>
