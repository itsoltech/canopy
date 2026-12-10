<script lang="ts">
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import type { NoticeAction, NoticeHandlers } from "./source-groups.ts";

  /**
   * The one action of a notice group: a link to where the owner fixes it (a new tab for an address outside Canopy),
   * a retry of its sources, the filter that narrows the list, or the removal of filters a source can't apply.
   */
  let {
    action,
    handlers,
    retrying = false,
    ondone,
  }: {
    action: NoticeAction;
    handlers: NoticeHandlers;
    /** A retry the owner started is running. */
    retrying?: boolean;
    /** The action left this list's status (a link, a filter change): the panel that shows it closes. */
    ondone?: (() => void) | undefined;
  } = $props();
</script>

{#if action.kind === "link" && action.external}
  <ButtonLink size="sm" href={action.href} target="_blank" rel="noopener noreferrer">
    {action.label}<Icon name="arrow-top-right-on-square" size="xs" label="(opens in a new tab)" />
  </ButtonLink>
{:else if action.kind === "link"}
  <ButtonLink size="sm" href={action.href} onclick={ondone}>{action.label}</ButtonLink>
{:else if action.kind === "retry"}
  <Button size="sm" loading={retrying} onclick={() => handlers.onretry(action.sourceIds)}>{action.label}</Button>
{:else if action.kind === "filter" && handlers.onfilter}
  {@const open = handlers.onfilter}
  <Button
    size="sm"
    onclick={() => {
      ondone?.();
      open(action.dimension);
    }}>{action.label}</Button
  >
{:else if action.kind === "clear" && handlers.onclear}
  {@const clear = handlers.onclear}
  <Button
    size="sm"
    onclick={() => {
      ondone?.();
      clear(action.keys);
    }}>{action.label}</Button
  >
{/if}
