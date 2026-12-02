<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { onDestroy } from "svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { toast } from "#lib/shared/ui/toast.svelte.ts";
  import { PluginImportError } from "../installation/package.ts";
  import { pluginInstallations } from "../installation/state.svelte.ts";
  import { openPluginProposal } from "./open.ts";

  let { attachment }: { attachment: ui.Attachment } = $props();
  let opening = $state(false);
  let request: AbortController | undefined;

  onDestroy(() => request?.abort());

  async function review() {
    if (opening) return;
    const controller = new AbortController();
    request = controller;
    opening = true;

    try {
      await openPluginProposal(attachment, AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]));
    } catch (error) {
      if (!controller.signal.aborted) {
        toast(error instanceof PluginImportError ? error.message : "Could not open this plugin proposal. Try again.", {
          tone: "error",
        });
      }
    } finally {
      opening = false;
      request = undefined;
    }
  }
</script>

<div
  class="flex w-fit max-w-full min-w-0 flex-wrap items-center gap-2.5 rounded-xl border border-divider bg-surface px-3 py-2"
  data-quote-skip
>
  <Icon name="code-bracket" class="shrink-0 text-muted" />
  <div class="min-w-0 flex-1">
    <p class="text-sm font-medium text-ink">Plugin proposal</p>
    <p class="max-w-64 truncate text-sm text-muted" title={attachment.name}><bdi>{attachment.name}</bdi></p>
  </div>
  <Button size="sm" variant="secondary" disabled={!pluginInstallations.ready} loading={opening} onclick={review}>
    Review plugin
  </Button>
</div>
