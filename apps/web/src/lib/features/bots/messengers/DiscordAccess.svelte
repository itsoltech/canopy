<script lang="ts">
  import { create } from "@bufbuild/protobuf";
  import { ui } from "@canopy/contracts";
  import { safeFailureDetail } from "@canopy/domain";
  import { untrack, type Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { HttpError } from "#lib/shared/http.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import Sensitive from "#lib/shared/ui/Sensitive.svelte";
  import { discordAccess, type DiscordAction } from "./api.ts";

  let {
    botId,
    account,
    available,
    active: streaming,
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
  let pending = $state<DiscordAction["action"]>();
  let revision = 0;
  let visible = $state(!globalThis.document?.hidden);
  const busy = $derived(!!pending && pending !== "status");
  let error = $state("");
  let unlinking = $state(false);
  const owner = $derived(access?.owner);
  const candidate = $derived(access?.candidate);
  const rooms = $derived(access?.rooms ?? []);
  const room = $derived(rooms.length === 1 ? rooms[0] : rooms.find((item) => item.id === channel));

  const persistent = $derived(access?.voiceControlAvailable);
  const callId = $derived(access?.callBotId === botId ? access.callId : "");
  const callRoom = $derived(rooms.find((item) => item.id === access?.callChannelId));
  const canInvite = $derived(!!owner && access?.connected && !access.callId && available);

  const join = $derived(
    !busy && !error && canInvite && room && owner ? { botId, channelId: room.id, ownerId: owner.id } : undefined,
  );

  const streamRequest = $derived(
    !persistent && !pending && join
      ? create(ui.WatchCodexVoiceRequestSchema, {
          botId,
          discordAccountId: account.id,
          discordChannelId: join.channelId,
          discordOwnerId: join.ownerId,
        })
      : undefined,
  );

  async function update(operation: DiscordAction = { action: "status" }) {
    const { action } = operation;

    if (busy || streaming || (unlinking && action !== "unlink") || (action === "status" && pending)) return;

    // A user action can supersede an in-flight poll. Never restore its stale call ID.
    const current = ++revision;
    pending = action;

    try {
      const next = await discordAccess(account.id, operation);

      if (revision !== current) return;
      error = "";

      if (next.rooms.length <= 1 || owner?.id !== next.owner?.id || !next.rooms.some((item) => item.id === channel))
        channel = "";

      expired = !!access?.pending && !next.pending && !next.owner;

      // Status never returns the command. Keep it only until proof, expiry or panel close.
      if (action === "begin") command = next.linkCommand;
      else if (next.owner || next.candidate || !next.pending) command = "";

      access = next;
    } catch (cause) {
      if (revision !== current) return;

      // Keep Leave available even if a refresh fails.
      if (!persistent || !owner) {
        command = "";
        access = undefined;
      }

      if (action === "confirm") error = "Could not confirm the link. Refresh and check your Discord username.";
      else if ((action === "join" || action === "leave") && cause instanceof HttpError && cause.status === 409)
        error = safeFailureDetail(cause.message);
      else error = "Could not update Discord voice. Check the connection and refresh.";
    } finally {
      if (revision === current) {
        pending = undefined;

        if (action === "unlink") unlinking = false;
      }
    }
  }

  $effect(() => {
    if (visible && !streaming) untrack(() => void update());
  });

  $effect(() => {
    if (!visible || streaming || pending || unlinking || !access) return;
    const linking = access.pending && !candidate && !owner;

    if (!linking && !(persistent && (owner || access.callId))) return;
    const delay = linking || access.callState === "connecting" ? 2500 : access.callId ? 5000 : 15000;
    const timer = setTimeout(() => void update(), delay);

    return () => clearTimeout(timer);
  });
</script>

<svelte:document onvisibilitychange={() => (visible = !document.hidden)} />
<svelte:window onfocus={() => visible && update()} />

{#snippet channelName(item: ui.DiscordChoice)}
  <bdi>{item.name || item.id}</bdi>{#if item.server}{" · "}<bdi>{item.server}</bdi>{/if}
{/snippet}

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
      <Button
        size="sm"
        variant="ghost"
        disabled={!!pending || streaming || !!access?.callId}
        onclick={() => (unlinking = true)}>Unlink</Button
      >
    {/if}
    <IconButton
      icon="arrow-path"
      size="sm"
      label="Refresh Discord voice"
      disabled={!!pending || streaming}
      onclick={() => update()}
    />
  </div>
  {#if error}
    <Alert tone="error">{error}</Alert>
  {/if}
  {#if access}
    {#if callId}
      <div class="flex flex-wrap items-center gap-3">
        <Button
          size="sm"
          variant="danger"
          class="scroll-mb-20"
          disabled={busy}
          onclick={() => update({ action: "leave", botId, callId })}
        >
          Leave channel
        </Button>
        <p role="status" class="min-w-0 flex-1 basis-44">
          {pending === "leave" ? "Leaving…" : access.callState === "ready" ? "In channel" : "Joining…"}
          · {#if callRoom}{@render channelName(callRoom)}{:else}{access.callChannelId}{/if}
        </p>
      </div>
    {:else if access.callId}
      <p role="status">Another Canopy bot is using this Discord account. End its call before joining.</p>
    {:else if !streaming && !access.connected}
      <p>Check the Discord Bot connection in Connectors → Messaging.</p>
    {:else if !owner}
      {#if candidate}
        <p>Every Canopy bot using this Discord Bot shares this link.</p>
        <div class="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={!!pending}
            onclick={() => candidate && update({ action: "confirm", candidateId: candidate.id })}>Confirm link</Button
          >
          <Button size="sm" disabled={busy} onclick={() => update({ action: "begin" })}>Start over</Button>
        </div>
      {:else if command}
        <p>Send this command in a direct message to the Discord bot within 5 minutes. Keep it private.</p>
        <div class="flex min-w-0 items-center gap-2 rounded-md bg-zinc-950/5 px-2 py-1 dark:bg-white/5">
          <Sensitive value={command} label="Link command" class="flex-1 font-mono select-text" />
          <CopyButton text={command} label="Copy link command" />
        </div>
      {:else}
        <div class="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={busy} onclick={() => update({ action: "begin" })}>
            {access.pending ? "Get new command" : "Link Discord user"}
          </Button>
        </div>
      {/if}
    {:else if !streaming && !available}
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
          {@render channelName(room)}
        </p>
      {:else}
        <Field label="Voice channel">
          <Select
            bind:value={channel}
            disabled={streaming || busy}
            options={rooms.map((item) => ({
              value: item.id,
              label: [item.name, item.server].filter(Boolean).join(" · "),
              description: item.id,
            }))}
          />
        </Field>
      {/if}
    {/if}
    {#if access.callBotId === botId && access.callState === "error"}
      <Alert tone="error">
        {safeFailureDetail(access.callDetail).trim() || "The Discord voice call failed. Try joining again."}
      </Alert>
    {/if}
    {#if persistent && canInvite}
      <p>
        Use <code class="whitespace-nowrap select-all">/join-channel</code> in Discord or message the bot “Join me on Discord.”
      </p>
    {/if}
    {#if callId || streaming || (canInvite && (persistent || rooms.length))}
      <div class="grid gap-2 text-zinc-600 dark:text-zinc-400">
        <p>Inviting the bot shares your voice and name with Codex. Tell guests that opting in shares theirs too.</p>
        {#if callId || rooms.length}
          <p>
            Guests opt in with <code class="whitespace-nowrap select-all">canopy voice on</code> in the voice channel’s
            chat or a direct message to the bot. Send <code class="whitespace-nowrap select-all">canopy voice off</code> to
            stop sharing. Guests must opt in again for each call and whenever they rejoin.
          </p>
        {/if}
        {#if persistent}
          <p>The call continues when you close settings. It ends when you leave the channel or stop sharing.</p>
        {:else}
          <p>The bot leaves when you leave the channel or close this panel.</p>
        {/if}
        <p>Your Codex usage limits apply. Metered plans and proxies may charge for this call.</p>
      </div>
    {/if}
    {#if streaming || (canInvite && rooms.length)}
      {#if persistent}
        <div>
          <Button
            size="sm"
            class="scroll-mb-20"
            disabled={!join}
            onclick={() => join && update({ action: "join", ...join })}
          >
            {pending === "join" ? "Joining…" : "Join my channel"}
          </Button>
        </div>
      {:else}
        {@render controls(streamRequest)}
      {/if}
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
    <Button variant="danger" loading={busy} onclick={() => update({ action: "unlink" })}>Unlink Discord user</Button>
  </DialogActions>
</Dialog>
