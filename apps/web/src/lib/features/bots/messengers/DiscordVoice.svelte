<script lang="ts">
  import { beforeNavigate } from "$app/navigation";
  import { create } from "@bufbuild/protobuf";
  import { ui } from "@canopy/contracts";
  import { safeFailureDetail } from "@canopy/domain";
  import { onDestroy } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { watchCodexVoice } from "#lib/features/voice/voice-stream.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import DiscordAccess from "./DiscordAccess.svelte";
  import { providerCopy } from "./providers.ts";

  let {
    botId,
    route,
    account,
    available = true,
    disabled = false,
    class: className,
  }: {
    botId: string;
    route?: ui.BotMessengerRoute;
    account: ui.MessengerAccount;
    available?: boolean;
    disabled?: boolean;
    class?: ClassValue;
  } = $props();

  const discord = providerCopy("discord");

  function options(ids: string[], pattern: RegExp) {
    return [...new Set(ids)].flatMap((value) => (pattern.test(value) ? [{ value, label: value, tooltip: value }] : []));
  }

  const channels = $derived(options(route?.channelIds ?? [], discord.channelPattern));
  const users = $derived(options(route?.userIds ?? [], discord.userPattern));
  let channel = $state("");
  let owner = $state("");
  let call = $state.raw<AbortController>();
  let status = $state("");
  let error = $state("");

  const connected = $derived(account.enabled && account.status === "connected");

  // A gateway without Discord access still authorizes voice through a saved message route.
  const routeRequest = $derived(
    !disabled &&
      connected &&
      route?.id &&
      route.botId === botId &&
      channels.some(({ value }) => value === channel) &&
      users.some(({ value }) => value === owner)
      ? create(ui.WatchCodexVoiceRequestSchema, {
          botId,
          discordRouteId: route.id,
          discordChannelId: channel,
          discordOwnerId: owner,
        })
      : undefined,
  );

  function leave() {
    call?.abort();
    call = undefined;
    status = "";
    error = "";
  }

  beforeNavigate(leave);

  onDestroy(leave);

  async function join(request: ui.WatchCodexVoiceRequest) {
    if (call) return;
    call = new AbortController();
    const { signal } = call;
    error = "";
    status = "Joining…";

    function failed() {
      if (signal.aborted) return;
      leave();
      error = "The call disconnected. Check your connection and try again.";
    }

    // Only gateway voice events renew the call, never the BFF's keepalive.
    let timeout = setTimeout(failed, 45_000);
    signal.addEventListener("abort", () => clearTimeout(timeout), { once: true });

    try {
      await watchCodexVoice(request, signal, (event) => {
        if (signal.aborted) return;

        if (event.state === "error") {
          leave();
          error = safeFailureDetail(event.detail).trim() || "The Discord voice call failed. Try joining again.";
        } else if (event.state === "closed") {
          leave();
          status = safeFailureDetail(event.detail) || "Call ended";
        } else if (event.state === "ready" || event.state === "heartbeat" || event.state === "connecting") {
          if (event.state === "ready") status = "In channel";
          clearTimeout(timeout);
          timeout = setTimeout(failed, 45_000);
        }
      });
    } catch {
      // Transport failures and EOF without a terminal event both end this attempt.
    }

    failed();
  }
</script>

<svelte:window onpagehide={leave} />

{#snippet controls(request: ui.WatchCodexVoiceRequest | undefined)}
  <div class="flex flex-wrap items-center gap-3">
    <Button
      size="sm"
      class="scroll-mb-20"
      variant={call ? "danger" : "secondary"}
      disabled={!call && !request}
      onclick={() => (call ? leave() : request && join(request))}
      >{call ? "Leave channel" : route ? "Join channel" : "Join my channel"}</Button
    >
    <p role="status" class="min-w-0 flex-1 wrap-anywhere">{error ? "Call failed" : status}</p>
  </div>
{/snippet}

<Disclosure
  class={[!route && "min-w-0 rounded-lg bg-zinc-950/3 px-3 py-2 dark:bg-white/5", className]}
  summaryClass="py-1 font-medium"
  onchange={(open) => {
    if (!open) leave();
  }}
>
  {#snippet summary()}
    <span class="flex min-w-0 items-center justify-between gap-2">
      <span class="shrink-0">Discord voice</span>
      {#if !route}<span class="truncate font-normal text-zinc-600 dark:text-zinc-400" title={account.name}
          >{account.name}</span
        >{/if}
    </span>
  {/snippet}
  <div class="@container grid min-w-0 gap-3 pt-2">
    {#if !route}
      <DiscordAccess {botId} {account} {available} active={!!call} {controls} />
    {:else if !call && !connected}
      <p>Check the Discord connection in Connectors → Messaging before starting a call.</p>
    {:else if !call && (!channels.length || !users.length)}
      <p>Edit this route to add the voice channel ID and your Discord user ID.</p>
    {:else}
      <p class="text-pretty text-zinc-600 dark:text-zinc-400">
        Give the bot View Channel, Connect and Speak permissions in Discord.
      </p>
      <div class="grid min-w-0 items-start gap-3 @md:grid-cols-2">
        <Field label="Voice channel ID" description="Join a regular voice channel in Discord, then choose its ID.">
          <Select class={channel && "font-mono"} bind:value={channel} options={channels} disabled={!!call} />
        </Field>
        <Field label="Your Discord user ID" description="This labels you as the Canopy owner for context only.">
          <Select class={owner && "font-mono"} bind:value={owner} options={users} disabled={!!call} />
        </Field>
      </div>
      <div class="grid gap-2 text-pretty text-zinc-600 dark:text-zinc-400">
        <p>
          Tell everyone about the bot and get their consent. Codex processes participant details and mixed audio from up
          to 8 speakers at once. It may confuse speakers. It can’t access private chat history or tools.
        </p>
        <p>
          Everyone in the channel must be an allowed author. The bot leaves if anyone else joins, you leave or you close
          this panel.
        </p>
        <p>Your Codex usage limits apply. Metered plans and proxies may charge for this call.</p>
      </div>
      {@render controls(routeRequest)}
    {/if}
    {#if error}<Alert tone="error">{error}</Alert>{/if}
  </div>
</Disclosure>
