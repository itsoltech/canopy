<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { untrack } from "svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import DiscordDirectory from "./DiscordDirectory.svelte";
  import { saveMessengerRoute, saveOnEnter } from "./api.ts";
  import { messengerIds, providerCopy, providerOf } from "./providers.ts";

  let {
    botId,
    route,
    accounts,
    discordAccessAvailable,
    onsaved,
    oncancel,
  }: {
    botId: string;
    route?: ui.BotMessengerRoute;
    accounts: ui.MessengerAccount[];
    discordAccessAvailable: boolean;
    onsaved: () => void;
    oncancel: () => void;
  } = $props();

  let accountId = $state(untrack(() => route?.accountId ?? accounts[0]?.id ?? ""));
  let channels = $state(untrack(() => route?.channelIds.join(", ") ?? ""));
  let users = $state(untrack(() => route?.userIds.join(", ") ?? ""));
  let directMessages = $state(untrack(() => route?.directMessages ?? true));
  let mentions = $state(untrack(() => route?.mentions ?? true));
  let observe = $state(untrack(() => route?.observe ?? false));
  let delivery = $state(untrack(() => route?.delivery ?? "reply"));
  let instructions = $state(untrack(() => route?.instructions ?? ""));
  let busy = $state(false);
  let error = $state("");

  const options = $derived(
    accounts.map((account) => ({
      value: account.id,
      label: `${account.name} · ${providerCopy(providerOf(account)).label}`,
    })),
  );

  const provider = $derived(providerOf(accounts.find((account) => account.id === accountId)));
  const text = $derived(providerCopy(provider));
  const directory = $derived(provider === "discord" && discordAccessAvailable);

  function changeAccount() {
    // A selection on one account must never grant message access on another.
    users = "";
    channels = "";
    error = "";
  }

  async function save() {
    if (busy) return;
    error = "";

    try {
      if (!accountId) throw new Error("Choose a messenger account before saving.");

      if (directory && !users.trim()) throw new Error("Choose at least 1 allowed author or enter a Discord user ID.");

      const channelIds = messengerIds(channels, "channel", provider);
      const userIds = messengerIds(users, "author", provider);

      if ((mentions || observe) && !channelIds.length)
        throw new Error(
          directory
            ? "Choose a Discord channel for mentions or channel monitoring."
            : `Add ${text.label} channel IDs for mentions or channel monitoring.`,
        );

      if (!directMessages && !mentions && !observe) {
        if (provider !== "telegram") throw new Error("Choose at least one kind of message to receive.");

        if (!channelIds.length) throw new Error("Add a Telegram group or channel ID to read its history.");
      }

      busy = true;
      await saveMessengerRoute(botId, {
        id: route?.id,
        botId,
        accountId,
        channelIds,
        userIds,
        directMessages,
        mentions,
        observe,
        delivery,
        instructions,
      });
      onsaved();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Could not save the route. Check its settings and try again.";
    } finally {
      busy = false;
    }
  }
</script>

{#snippet rawIds()}
  <Field
    label="Allowed author IDs"
    description={provider === "telegram"
      ? "Enter user IDs for their messages or a channel’s own negative ID to read its posts."
      : `Only these ${text.label} users can trigger the bot. Separate IDs with commas.`}
  >
    <Input
      onkeydown={(event) => saveOnEnter(event, save)}
      data-guide={provider === "slack" && !users.trim() ? "route-authors" : undefined}
      bind:value={users}
      placeholder={text.userPlaceholder}
      disabled={busy}
      spellcheck={false}
    />
  </Field>
  <Field label="Channel IDs" optional={!mentions && !observe && directMessages} description={text.channelDescription}>
    <Input
      onkeydown={(event) => saveOnEnter(event, save)}
      data-guide={provider === "slack" && (mentions || observe) && !channels.trim() ? "route-channels" : undefined}
      bind:value={channels}
      placeholder={text.channelPlaceholder}
      disabled={busy}
      spellcheck={false}
    />
  </Field>
{/snippet}

<div class="grid min-w-0 gap-3 rounded-xl border border-zinc-950/10 p-4 dark:border-white/10" aria-busy={busy}>
  <h4 class="font-medium">{route ? "Edit message route" : "Add message route"}</h4>
  <Field label="Messenger account"
    ><Select
      class="min-w-0"
      data-guide={provider !== "slack" && accounts.some((account) => providerOf(account) === "slack")
        ? "route-account"
        : undefined}
      bind:value={accountId}
      onchange={changeAccount}
      {options}
      disabled={busy || !!route}
    /></Field
  >
  {#if directory}
    {#key accountId}
      <DiscordDirectory {accountId} bind:users bind:channels disabled={busy} {rawIds} />
    {/key}
  {:else}
    {@render rawIds()}
  {/if}
  <Checkbox name="messenger-direct" label="Receive direct messages" bind:checked={directMessages} disabled={busy} />
  <Checkbox
    name="messenger-mentions"
    label="Receive mentions in selected channels"
    bind:checked={mentions}
    disabled={busy}
  />
  <Checkbox
    name="messenger-observe"
    label="Monitor selected channels"
    description="Messages from allowed users start bot turns without mentions and use model tokens."
    bind:checked={observe}
    disabled={busy}
  />
  <Field label="Default reply destination">
    <Select
      class="min-w-0"
      bind:value={delivery}
      disabled={busy}
      options={[
        { value: "reply", label: `Reply in ${text.label}` },
        { value: "notify", label: "Notify me in Canopy" },
      ]}
    />
  </Field>
  <Field label="Route instructions" optional>
    <Textarea
      bind:value={instructions}
      rows={3}
      maxlength={10000}
      disabled={busy}
      placeholder="Summarize release blockers in Notion and start a thread for issues that need investigation."
    />
  </Field>
  <p class="text-sm text-zinc-500 dark:text-zinc-400">
    Your bot shares one conversation across Canopy and its messengers. You can ask it to reply to another connected
    chat.
  </p>
  {#if error}<Alert tone="error">{error}</Alert>{/if}
  <div class="flex flex-wrap justify-end gap-2">
    <Button disabled={busy} onclick={oncancel}>Cancel</Button>
    <Button data-guide={provider === "slack" ? "route-save" : undefined} variant="primary" loading={busy} onclick={save}
      >Save route</Button
    >
  </div>
</div>
