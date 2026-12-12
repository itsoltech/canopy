<script lang="ts">
  import { formatRelative } from "@canopy/domain/format";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import ModulePage from "#lib/features/navigation/ModulePage.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import IconButtonLink from "#lib/shared/ui/IconButtonLink.svelte";
  import LiveTime from "#lib/shared/ui/LiveTime.svelte";
  import LongText from "#lib/shared/ui/LongText.svelte";
  import ConnectorIcon from "./ConnectorIcon.svelte";
  import IssueActions from "./IssueActions.svelte";
  import { issueFeed, issueMemory, issueSources, issueUnverified, providerName } from "./issue-feed.svelte.ts";
  import { issueLook, issueStatus } from "./issue-look.ts";
  import { issuePlaces } from "./issue-start.ts";
  import IssueThreadHistory from "./IssueThreadHistory.svelte";
  import IssueStartThread from "./IssueStartThread.svelte";
  import type { IssueRow } from "./issues-api.ts";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import SettingsRow from "#lib/shared/ui/SettingsRow.svelte";

  /**
   * One issue in the Issues view: its title, status, assignee, last update and description, the workspaces it can
   * start a thread in and the accounts that list it. Below `lg` the title bar leads back to the list.
   */
  let { item, narrow = false }: { item: IssueRow; narrow?: boolean } = $props();

  const overview = useOverview();
  const settings = useSettings();
  const threadsOn = $derived(!settings.loaded || settings.moduleEnabled("threads"));

  const places = $derived(
    issuePlaces(item, {
      threadsOn,
      unverified: (sourceId) => issueUnverified(item, sourceId),
      hasProject: (id) => !!overview.project(id),
      worker: (id) => overview.worker(id),
      machine: (nodeId) => overview.machine(nodeId),
    }),
  );

  const history = $derived(
    threadsOn && !issueFeed.lastError && !issueFeed.pending && issueFeed.rows.includes(item)
      ? issueMemory.histories.get(item)
      : undefined,
  );

  const look = $derived(issueLook(item.state));
  const computer = $derived(item.homeId ? issueFeed.homes.find((home) => home.homeId === item.homeId)?.label : "");
  const description = $derived(item.description.trim());

  const accountHref = (provider: string, kind: string) =>
    item.homeId ? undefined : provider === "github" && kind === "native" ? "/connectors/github" : "/connectors";
</script>

{#snippet crumbs()}
  {#if narrow}
    <li class="flex shrink-0"><IconButtonLink href="/issues" icon="arrow-left" label="Back to issues" /></li>
    <Crumb class="not-first:before:hidden">{item.key}</Crumb>
  {:else}
    <Crumb href="/issues">Issues</Crumb>
    <Crumb>{item.key}</Crumb>
  {/if}
{/snippet}

{#snippet actions()}<IssueActions {item} {places} {threadsOn} />{/snippet}

<ModulePage title="Issues" pageTitle={["Issues", item.key]} {crumbs} {actions}>
  <header class="grid min-w-0 gap-2">
    <h1 class="text-xl/7 font-semibold text-pretty break-words text-zinc-950 sm:text-lg/7 dark:text-white">
      {item.title}
    </h1>
    <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm/5 text-zinc-500 dark:text-zinc-400">
      <Badge tone={look.tone} icon={look.icon}>{issueStatus(item)}</Badge>
      <span class="min-w-0 truncate">{item.assigneeLabel ? `Assigned to ${item.assigneeLabel}` : "Unassigned"}</span>
      {#if item.updatedAt}
        {@const updatedAt = item.updatedAt}
        <LiveTime active format={(now) => `Updated ${formatRelative(updatedAt, now)}`} class="shrink-0" />
      {/if}
    </div>
  </header>
  {#if description}<LongText text={description} />{/if}

  {#if history?.threads.length}<IssueThreadHistory {history} />{/if}
  <IssueStartThread {item} {places} {threadsOn} />

  <SettingsGroup title="Accounts">
    {#each issueSources(item) as source (`${source.sourceId}\n${source.tenantKey}`)}
      <SettingsRow
        title={source.label || providerName(source.provider)}
        description={[providerName(source.provider), source.tenantLabel, computer && `On ${computer}`]
          .filter(Boolean)
          .join(" · ")}
        href={accountHref(source.provider, source.kind)}
      >
        {#snippet leading()}<ConnectorIcon type={source.provider} />{/snippet}
      </SettingsRow>
    {/each}
  </SettingsGroup>
</ModulePage>
