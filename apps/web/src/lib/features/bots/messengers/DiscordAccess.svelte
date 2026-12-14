<script lang="ts">
  import { create } from "@bufbuild/protobuf";
  import { ui } from "@canopy/contracts";
  import { untrack, type Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import Sensitive from "#lib/shared/ui/Sensitive.svelte";
  import { discordAccess } from "./api.ts";

  let {
    botId,
    account,
    available,
    active,
    controls,
    class: className,
  }: {
    botId: string;
    account: ui.MessengerAccount;
    available: boolean;
    active: boolean;
    controls: Snippet<[ui.WatchCodexVoiceRequest | undefined]>;
    class?: ClassValue;
  } = $props();

  let access = $state.raw<ui.ManageDiscordAccessResponse>();
  let command = $state("");
  let expired = $state(false);
  let channel = $state("");
  let busy = $state(false);
  let error = $state("");
  let unlinking = $state(false);
  const owner = $derived(access?.owner);
  const candidate = $derived(access?.candidate);
  const rooms = $derived(access?.rooms ?? []);
  const room = $derived(rooms.length === 1 ? rooms[0] : rooms.find((item) => item.id === channel));

  const request = $derived(
    !busy && !error && access?.connected && available && room && owner
      ? create(ui.WatchCodexVoiceRequestSchema, {
          botId,
          discordAccountId: account.id,
          discordChannelId: room.id,
          discordOwnerId: owner.id,
        })
      : undefined,
  );

  async function update(action: "status" | "begin" | "confirm" | "unlink" = "status") {
    if (busy || active || (unlinking && action !== "unlink")) return;
    busy = true;
    error = "";

    try {
      const next = await discordAccess(account.id, action, action === "confirm" ? candidate?.id : undefined);

      if (next.rooms.length <= 1 || owner?.id !== next.owner?.id || !next.rooms.some((item) => item.id === channel))
        channel = "";

      expired = !!access?.pending && !next.pending && !next.owner;

      // Status never returns the command. Keep it only until proof, expiry or panel close.
      if (action === "begin") command = next.linkCommand;
      else if (next.owner || next.candidate || !next.pending) command = "";

      access = next;
    } catch {
      command = "";
      access = undefined;
      error =
        action === "confirm"
          ? "Could not confirm the link. Refresh and check your Discord username."
          : "Could not update Discord voice. Check the connection and refresh.";
    } finally {
      busy = false;
      unlinking = false;
    }
  }

  $effect(() => {
    if (!active) untrack(() => void update());
  });

  $effect(() => {
    if (busy || error || !access?.pending || candidate || owner) return;
    const timer = setTimeout(() => void update(), 2500);

    return () => clearTimeout(timer);
  });
</script>

<svelte:window onfocus={() => void update()} />

<div class={["grid min-w-0 gap-3 text-pretty wrap-anywhere", className]}>
  <div class="flex min-w-0 items-center gap-2">
    <div class="min-w-0 flex-1">
      {#if owner}
        <p>Linked to <bdi class="font-medium">{owner.name || owner.id}</bdi></p>
      {:else if candidate}
        <p role="status">Confirm only if this is your Discord username.</p>
        <p class="font-medium select-text"><bdi>{candidate.name}</bdi> · {candidate.id}</p>
      {:else if !access && !error}
        <p role="status">Checking Discord…</p>
      {:else if access?.connected}
        {#if expired}
          <p role="status">The command is no longer valid. Start a new link.</p>
        {:else if !access.pending}
          <p>Link your Discord user so the bot can find your voice channel.</p>
        {:else}
          <p role="status">Waiting for your direct message…</p>
        {/if}
      {:else}
        <p>Discord connection</p>
      {/if}
    </div>
    {#if owner}
      <Button size="sm" variant="ghost" disabled={busy || active} onclick={() => (unlinking = true)}>Unlink</Button>
    {/if}
    <IconButton
      icon="arrow-path"
      size="sm"
      label="Refresh Discord voice"
      disabled={busy || active}
      onclick={() => update()}
    />
  </div>
  {#if error}
    <Alert tone="error">{error}</Alert>
  {:else if access}
    {#if !active && !access.connected}
      <p>Check the Discord Bot connection in Connectors → Messaging.</p>
    {:else if !owner}
      {#if candidate}
        <p>Every Canopy bot using this Discord Bot shares this link.</p>
        <div class="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onclick={() => update("confirm")}>Confirm link</Button>
          <Button size="sm" disabled={busy} onclick={() => update("begin")}>Start over</Button>
        </div>
      {:else if command}
        <p>Send this command in a direct message to the Discord bot within 5 minutes. Keep it private.</p>
        <div class="flex min-w-0 items-center gap-2 rounded-md bg-zinc-950/5 px-2 py-1 dark:bg-white/5">
          <Sensitive value={command} label="Link command" class="flex-1 font-mono select-text" />
          <CopyButton text={command} label="Copy link command" />
        </div>
      {:else}
        <div class="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={busy} onclick={() => update("begin")}>
            {access.pending ? "Get new command" : "Link Discord user"}
          </Button>
        </div>
      {/if}
    {:else if !active && !available}
      <p>Discord voice needs a connected worker with a compatible Codex CLI. Check Workers.</p>
    {:else if !rooms.length}
      <div>
        <p class="font-medium">No voice channel yet</p>
        <p>Join a regular voice channel in Discord, then refresh here.</p>
        <p>Give the bot View Channel, Connect and Speak permissions there.</p>
      </div>
    {:else}
      {#if rooms.length === 1 && room}
        <p class="font-medium">
          <bdi>{room.name}</bdi>{#if room.server}{" · "}<bdi>{room.server}</bdi>{/if}
        </p>
      {:else}
        <Field label="Voice channel">
          <Select
            bind:value={channel}
            disabled={active}
            options={rooms.map((item) => ({
              value: item.id,
              label: [item.name, item.server].filter(Boolean).join(" · "),
              description: item.id,
            }))}
          />
        </Field>
      {/if}
      <div class="grid gap-2 text-zinc-600 dark:text-zinc-400">
        <p>
          Tell everyone that Codex receives audio and names from people who opt in. Choosing “Join my channel” gives
          your consent.
        </p>
        <p>
          The bot ignores guests until they send <code class="whitespace-nowrap select-all">canopy voice on</code>. They
          can stop sharing with <code class="whitespace-nowrap select-all">canopy voice off</code>. During the call,
          guests can use the voice channel’s text chat or message the bot directly.
        </p>
        <p>
          Consent lasts for this call only. Guests who leave and return must opt in again. The bot leaves when you leave
          or close this panel.
        </p>
        <p>Your Codex usage limits apply. Metered plans and proxies may charge for this call.</p>
      </div>
      {@render controls(request)}
    {/if}
  {/if}
</div>

<Dialog
  bind:open={unlinking}
  title="Unlink Discord user?"
  description="This stops voice calls for every Canopy bot using this Discord Bot. Message routes stay the same. You can link again."
  dismissible={!busy}
>
  <DialogActions>
    <Button data-autofocus disabled={busy} onclick={() => (unlinking = false)}>Cancel</Button>
    <Button variant="danger" loading={busy} onclick={() => update("unlink")}>Unlink Discord user</Button>
  </DialogActions>
</Dialog>
