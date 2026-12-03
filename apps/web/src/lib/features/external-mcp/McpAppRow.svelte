<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { formatLocalDateTime } from "#lib/shared/format.ts";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";

  let {
    name,
    clientId,
    redirectUri,
    requestId,
    createdAt,
    expiresAt,
    actions,
    class: className,
  }: {
    name: string;
    clientId: string;
    redirectUri: string;
    requestId?: string;
    createdAt?: bigint;
    expiresAt: bigint;
    actions: Snippet;
    class?: ClassValue;
  } = $props();
</script>

{#snippet date(label: string, value: bigint)}
  {@const at = new Date(Number(value))}
  <dt class="font-medium text-ink">{label}</dt>
  <dd class="min-w-0 text-muted">
    <time datetime={at.toISOString()}>{formatLocalDateTime(at)}</time>
  </dd>
{/snippet}

<li
  class={[
    "flex min-w-0 flex-col items-start gap-3 px-(--settings-row-x) py-(--settings-row-y) sm:flex-row sm:justify-between",
    className,
  ]}
>
  <div class="grid min-w-0 flex-1 gap-1">
    <p class="text-base/6 font-medium wrap-anywhere text-ink sm:text-sm/6"><bdi>{name || "Unnamed app"}</bdi></p>
    <dl class="grid min-w-0 gap-x-3 gap-y-1 text-sm/5 sm:grid-cols-[auto_minmax(0,1fr)]">
      {#if requestId}
        <dt class="font-medium text-ink">Request ID</dt>
        <dd class="flex min-w-0 items-center gap-1 text-muted">
          <span dir="ltr" class="min-w-0 font-mono wrap-anywhere select-text">{requestId}</span>
          <CopyButton text={requestId} label="Copy request ID" />
        </dd>
      {/if}
      <dt class="font-medium text-ink">Client ID</dt>
      <dd dir="ltr" class="min-w-0 font-mono wrap-anywhere text-muted select-text">{clientId}</dd>
      {#if redirectUri}
        <dt class="font-medium text-ink">Redirect URL</dt>
        <dd dir="ltr" class="min-w-0 font-mono wrap-anywhere text-muted select-text">{redirectUri}</dd>
      {/if}
      {#if createdAt && createdAt > 0n}{@render date("Connected", createdAt)}{/if}
      {#if expiresAt > 0n}{@render date("Expires", expiresAt)}{/if}
    </dl>
  </div>
  <div class="flex max-w-full shrink-0 flex-wrap gap-2">{@render actions()}</div>
</li>
