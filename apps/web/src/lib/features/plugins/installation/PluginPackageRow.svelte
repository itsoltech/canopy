<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import type { PluginInstallation } from "./state.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import SettingsRow from "#lib/shared/ui/SettingsRow.svelte";

  let {
    item,
    disabled,
    safeMode,
    checking,
    updateStatus,
    updateError,
    oncheck,
    onreview,
    ondisable,
    onremove,
    class: className,
  }: {
    item: PluginInstallation;
    disabled: boolean;
    safeMode: boolean;
    checking: boolean;
    updateStatus?: string | undefined;
    updateError?: string | undefined;
    oncheck: () => void;
    onreview: () => void;
    ondisable: () => void;
    onremove: () => void;
    class?: ClassValue;
  } = $props();

  const name = $derived(item.package?.manifest.name ?? item.id);
  const status = $derived(item.enabled ? (safeMode ? "Paused" : "Active") : "Disabled");
  const shortDigest = $derived(item.digest.slice(0, 12));

  const description = $derived(
    item.package ? `${status} · ${item.package.manifest.version} · ${shortDigest}` : `Unavailable · ${shortDigest}`,
  );
</script>

<SettingsRow
  title={name}
  {description}
  class={[
    "@max-[36rem]/settings-content:flex-col @max-[36rem]/settings-content:items-start [&_.settings-row-copy]:max-w-full [&_.settings-row-copy]:wrap-anywhere [&_.settings-row-copy>div>p]:whitespace-normal",
    className,
  ]}
>
  {#if item.repository}
    <p class="text-sm/5 wrap-anywhere text-muted"><bdi>{item.repository.url}</bdi></p>
    <p role="status" class="text-sm/5 text-muted">{checking ? "Checking for updates…" : updateStatus}</p>
    {#if updateError}<p role="alert" class="text-sm/5 text-rose-700 dark:text-rose-400">{updateError}</p>{/if}
  {/if}
  {#if !item.package}
    <p class="text-sm/5 text-muted">
      {item.repository
        ? "Remove this package and import the repository again."
        : "Remove this package and import its original ZIP again."}
    </p>
  {/if}
  {#snippet control()}
    {#if item.repository}
      <Button
        variant="ghost"
        size="sm"
        aria-label={`Check for updates to ${name}`}
        icon="arrow-path"
        loading={checking}
        disabled={disabled || !item.package}
        onclick={oncheck}>Check for updates</Button
      >
    {/if}
    <div class="flex max-w-full flex-wrap gap-1">
      <Button
        variant="ghost"
        size="sm"
        aria-label={`Review ${name}`}
        class={[!item.package && "invisible"]}
        disabled={disabled || !item.package}
        onclick={onreview}>Review</Button
      >
      <Button
        variant="ghost"
        size="sm"
        aria-label={`Disable ${name}`}
        class={[!item.enabled && "invisible"]}
        disabled={disabled || !item.enabled}
        onclick={ondisable}>Disable</Button
      >
      <Button variant="ghost" size="sm" aria-label={`Remove ${name}`} {disabled} onclick={onremove}>Remove</Button>
    </div>
  {/snippet}
</SettingsRow>
