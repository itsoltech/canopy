<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";

  let {
    webhook,
    secret,
    onclose,
    class: className,
  }: { webhook: ui.Webhook; secret: string; onclose: () => void; class?: ClassValue } = $props();

  let open = $state(true);
  let revealed = $state(false);
  const label = $derived(webhook.authType === "bearer" ? "Bearer token" : "Signing secret");

  $effect(() => {
    if (!revealed) return;
    const timer = setTimeout(() => (revealed = false), 30_000);

    return () => clearTimeout(timer);
  });
</script>

<svelte:document onvisibilitychange={() => (revealed = false)} />

<Dialog
  bind:open
  title={label}
  description="Copy the secret for “{webhook.name}” now. Canopy can’t show it again after you close this dialog."
  onexited={onclose}
  class={className}
>
  <div class="grid min-w-0 grid-cols-1 gap-4">
    <div class="grid min-w-0 grid-cols-1 gap-2 rounded-lg bg-panel p-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <Button
          variant="ghost"
          size="sm"
          icon={revealed ? "eye-slash" : "eye"}
          aria-expanded={revealed}
          onclick={() => (revealed = !revealed)}>{revealed ? "Hide secret" : "Show secret"}</Button
        >
        <CopyButton text={secret} label="Copy secret" showLabel />
      </div>
      {#if revealed && open}
        <p dir="ltr" class="font-mono text-sm/5 wrap-anywhere select-all">{secret}</p>
      {/if}
    </div>
    <p class="text-sm/5 text-pretty text-muted">
      {webhook.authType === "bearer"
        ? "Configure the receiver to check this token in the Authorization header."
        : `Use this secret to verify the HMAC-SHA256 signature in the ${webhook.signatureHeader} header.`}
    </p>
    <DialogActions>
      <Button variant="primary" onclick={() => (open = false)}>Close</Button>
    </DialogActions>
  </div>
</Dialog>
