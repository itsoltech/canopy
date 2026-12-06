<script lang="ts">
  import { BOT_TRUSTED_RUN_PERMISSIONS } from "@canopy/domain/bot-chat";
  import type { ClassValue } from "svelte/elements";
  import Switch from "#lib/shared/ui/Switch.svelte";

  let {
    webAccess = $bindable(true),
    files = $bindable(true),
    trustedRunPermissions = $bindable(),
    disabled = false,
    class: className,
  }: {
    webAccess?: boolean;
    files?: boolean;
    trustedRunPermissions?: boolean | undefined;
    disabled?: boolean;
    class?: ClassValue;
  } = $props();
</script>

<div class={["grid gap-4", className]}>
  {#snippet capability(
    name: string,
    label: string,
    description: string,
    checked: boolean,
    onchange: (value: boolean) => void,
    note?: string,
  )}
    <label class="flex min-w-0 items-center justify-between gap-4">
      <div class="grid min-w-0 gap-1 text-base/6 sm:text-sm/6">
        <p class="font-medium text-zinc-800 dark:text-zinc-200">{label}</p>
        <p class="text-pretty text-zinc-500 dark:text-zinc-400">{description}</p>
        {#if note}<p class="text-pretty text-zinc-500 dark:text-zinc-400">{note}</p>{/if}
      </div>
      <Switch {name} {label} {checked} {disabled} {onchange} />
    </label>
  {/snippet}
  {#if trustedRunPermissions !== undefined}
    {@render capability(
      "trustedRunPermissions",
      BOT_TRUSTED_RUN_PERMISSIONS.label,
      BOT_TRUSTED_RUN_PERMISSIONS.description,
      trustedRunPermissions,
      (value) => (trustedRunPermissions = value),
      BOT_TRUSTED_RUN_PERMISSIONS.replies,
    )}
  {/if}
  {@render capability(
    "webAccess",
    "Web access",
    "Search the web and read public pages.",
    webAccess,
    (value) => (webAccess = value),
  )}
  {@render capability(
    "files",
    "Files",
    "Create, download, and send files in this conversation.",
    files,
    (value) => (files = value),
  )}
  <p class="text-base/6 text-pretty text-zinc-500 sm:text-sm/6 dark:text-zinc-400">
    Files stay separate from your projects. Connections keep their own permissions.
  </p>
</div>
