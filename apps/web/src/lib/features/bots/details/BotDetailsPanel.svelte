<script lang="ts">
  import { Provider, type bots } from "@canopy/contracts";
  import type { Snippet } from "svelte";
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
  import BotAutomationSection from "./BotAutomationSection.svelte";
  import FinishPolicy from "#lib/features/bot-rooms/FinishPolicy.svelte";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import DetailsSection from "./DetailsSection.svelte";
  import RoutineRow from "./RoutineRow.svelte";
  import TriggerRow from "./TriggerRow.svelte";
  import WaitingRow from "./WaitingRow.svelte";
  import ReminderRow from "./ReminderRow.svelte";
  import BotHome from "../components/BotHome.svelte";
  import { useBotHome } from "../home.svelte.ts";

  /** Section composition leaves a slot for Connections without coupling to the settings editor. */
  let {
    bot,
    delegatedThreads,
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
    delegatedThreads?: bots.Bot["delegatedThreads"] | null;
    routines: readonly bots.BotRoutine[];
    triggers?: readonly bots.BotTrigger[];
    /** Parked cards of background runs that wait for the owner. */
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

<div class={["flex min-h-full min-w-0 flex-col gap-5 px-4 pb-6 text-base/6 sm:text-sm/5", className]}>
  <div class="-mx-4 -mb-5 flex h-12 shrink-0 items-center justify-end px-2" data-window-drag data-window-end>
    <IconButton icon="x-mark" label="Close bot details" onclick={onclose} />
  </div>
  <div class="grid justify-items-center gap-3 pb-2 text-center">
    <MascotFace
      {shape}
      color={config.color}
      legacy={shape ? undefined : mascotFor(bot.id, config.shape)}
      state={status ? stateForStatus(status) : "idle"}
      event={bot.lastMessage?.id}
      label={participant.name}
      class="size-20"
    />
    <div class="grid max-w-full min-w-0 gap-1">
      <h2
        data-profile-heading
        tabindex="-1"
        class="rounded text-xl font-semibold tracking-tight text-balance wrap-anywhere text-zinc-950 focus-ring dark:text-white"
      >
        {participant.name}
      </h2>
      <p class="text-pretty wrap-anywhere text-zinc-500 dark:text-zinc-400">
        {modelDisplayName(config.model)} · {config.provider === Provider.CODEX
          ? "Codex"
          : config.provider === Provider.GROK
            ? "Grok"
            : "Claude"}
      </p>
    </div>
    <Button
      size="sm"
      variant="secondary"
      icon="pencil-square"
      disabled={Boolean(home.reason)}
      onclick={() => openBotSettings(bot.id)}>Edit bot</Button
    >
  </div>

  {#if error}<Alert tone="error">{error}</Alert>{/if}
  {#if bot.nodeId}<BotHome nodeId={bot.nodeId} banner />{/if}
  {#if waiting.length && onreveal}
    <DetailsSection title="Waiting for you" description="Your answer or decision starts a new background run.">
      <ul role="list" class="divide-y divide-zinc-950/6 dark:divide-white/8">
        {#each waiting as item (item.id)}
          <WaitingRow {item} onreveal={() => onreveal(item.id)} />
        {/each}
      </ul>
    </DetailsSection>
  {/if}
  {#if delegatedThreads !== undefined}<DelegatedThreadsDetails counts={delegatedThreads} />{/if}
  {#if !bot.nodeId && capabilities?.supportsMethod("GetBotFinishPolicy") !== false}
    <DetailsSection title="Finish check"
      >{#key bot.id}<FinishPolicy kind="bot" id={bot.id} />{/key}</DetailsSection
    >
  {/if}
  <DetailsSection title="Automation">
    <div
      class="divide-y divide-zinc-950/8 rounded-xl border border-zinc-950/8 bg-white dark:divide-white/8 dark:border-white/8 dark:bg-white/4"
    >
      <BotAutomationSection title="Routines" count={routines.length}>
        {#if routines.length}
          <ul role="list" class="divide-y divide-zinc-950/6 dark:divide-white/8">
            {#each routines as routine (routine.id)}
              <RoutineRow
                {routine}
                busy={busy[routine.id] ?? false}
                disabled={bot.archived || Boolean(home.reason)}
                ontoggle={(enabled) => toggle(routine, enabled)}
                ondelete={() => confirmRemove("routine", routine)}
              />
            {/each}
          </ul>
        {:else}
          <div class="grid gap-1 wrap-anywhere">
            <p class="text-pretty text-zinc-600 dark:text-zinc-300">Ask {participant.name} to set up a routine.</p>
            <p class="text-pretty text-zinc-500 dark:text-zinc-400">
              “Every Friday at 3, ask me what I want to work on next week.”
            </p>
          </div>
        {/if}
      </BotAutomationSection>
      <BotAutomationSection title="Event triggers" count={triggers.length}>
        {#if triggers.length}
          <ul role="list" class="divide-y divide-zinc-950/6 dark:divide-white/8">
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
        {:else}
          <div class="grid gap-1 wrap-anywhere">
            <p class="text-pretty text-zinc-600 dark:text-zinc-300">Ask {participant.name} to watch for an event.</p>
            <p class="text-pretty text-zinc-500 dark:text-zinc-400">
              “When a turn fails in my Canopy project, tell me why.”
            </p>
          </div>
        {/if}
      </BotAutomationSection>
      {#if reminders.length}
        <BotAutomationSection title="Reminders" count={reminders.length}>
          <ul role="list" class="grid gap-4">
            {#each reminders as reminder (reminder.id)}
              <ReminderRow
                {reminder}
                disabled={Boolean(home.reason)}
                busy={busy[reminder.id] ?? false}
                oncancel={() => {
                  void act(reminder.id, () => requestJson("DELETE", `/api/bots/${bot.id}/reminders/${reminder.id}`));
                }}
              />
            {/each}
          </ul>
        </BotAutomationSection>
      {/if}
    </div>
  </DetailsSection>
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
