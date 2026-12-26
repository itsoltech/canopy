<script lang="ts">
  import { tick } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { page } from "$app/state";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import TipMenu from "#lib/features/explore/TipMenu.svelte";
  import { useQuoteDrafts } from "#lib/features/quotes/quote-drafts.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import InsetList from "#lib/shared/ui/InsetList.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import type { BotComposerDraft } from "../composer-draft.svelte.ts";
  import { botStarter } from "../wizard/starters.ts";

  let {
    draft,
    oninsert,
    class: className,
  }: { draft: BotComposerDraft; oninsert: () => void; class?: ClassValue } = $props();

  const capabilities = useGatewayCapabilities();
  const settings = useSettings();
  let hidden = $state(false);
  const starter = $derived(botStarter(page.url.searchParams.get("starter")));
  const accountsHref = $derived(starter?.slug === "code" ? "/connectors/github" : "/connectors");
  const quotes = useQuoteDrafts();

  const empty = $derived(
    draft.loaded &&
      !draft.error &&
      !draft.conflict &&
      !draft.sending &&
      !draft.text &&
      !draft.mentions.length &&
      !draft.files.attached.length &&
      !quotes.list(draft.quoteKey).length,
  );

  async function insert(example: string) {
    if (!empty) return;
    draft.text = example;
    await tick();
    oninsert();
  }
</script>

{#if settings.tipsEnabled && !hidden && starter && empty}
  <div class={["grid min-w-0 gap-3", className]}>
    <div class="flex min-w-0 items-center justify-between gap-2">
      <h3 class="min-w-0 text-base/6 font-medium sm:text-sm/6">Draft a first message</h3>
      <TipMenu onhide={() => (hidden = true)} />
    </div>
    <InsetList>
      {#each starter.examples as example (example)}
        <li class="p-1">
          <Button data-guide="bot-prompt" variant="ghost" class="min-h-12 w-full" onclick={() => void insert(example)}>
            <span class="min-w-0 flex-1 text-left font-normal text-pretty whitespace-normal">{example}</span>
          </Button>
        </li>
      {/each}
    </InsetList>
    {#if capabilities?.supports(accountsHref) ?? true}
      <p class="text-sm/5 text-pretty text-muted">
        <TextLink href={accountsHref}>Manage access</TextLink> to {starter.accounts} in Connectors.
      </p>
    {/if}
  </div>
{/if}
