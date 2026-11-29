<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { isEntityId, splitId } from "@canopy/domain/computers";
  import { useConnectorAccounts } from "#lib/features/connectors/accounts.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import SettingsRow from "#lib/shared/ui/SettingsRow.svelte";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import { expand } from "#lib/shared/ui/motion.ts";
  import { useSettings } from "./settings-state.svelte.ts";

  let { projectId, class: className }: { projectId: string; class?: ClassValue } = $props();

  const settings = useSettings();
  const accounts = useConnectorAccounts(() => "all");
  const value = $derived(settings.projects.get(projectId)?.threadSuggestions);

  const available = $derived(
    accounts.accounts.filter(
      (account) =>
        account.connectorType === "linear" &&
        account.status === "connected" &&
        (account.allProjects || account.projectIds.includes(projectId)),
    ),
  );

  let github = $derived(value?.github ?? false);
  let githubSaving = $state(false);

  async function saveGithub(checked: boolean) {
    githubSaving = true;

    try {
      await settings.updateProjectSuggestions(projectId, { github: checked });
    } finally {
      github = value?.github ?? false;
      githubSaving = false;
    }
  }

  let edit = $state<{ accountId: string; projectId: string }>();
  let linearSaving = $state(false);
  let linearError = $state<string>();
  const savedAccountId = $derived(value?.linearAccountId ?? "");
  const savedProjectId = $derived(value?.linearProjectId ?? "");
  const accountId = $derived(edit?.accountId ?? savedAccountId);
  const linearProjectId = $derived(edit?.projectId ?? savedProjectId);
  const hasAccount = $derived(available.some((account) => account.id === accountId));

  const accountOptions = $derived([
    { value: "", label: "Off" },
    ...available.map((account) => ({ value: account.id, label: account.name })),
    ...(accountId && !hasAccount ? [{ value: accountId, label: "Unavailable account", disabled: true }] : []),
  ]);

  function chooseAccount(next: string) {
    linearError = undefined;
    edit = { accountId: next, projectId: next === savedAccountId ? savedProjectId : "" };
  }

  async function saveLinear() {
    const nextProjectId = accountId ? linearProjectId.trim().toLowerCase() : "";

    if (accountId && (!isEntityId(nextProjectId) || splitId(nextProjectId).node)) {
      linearError = "Paste the project UUID from Linear.";

      return;
    }

    const nextAccountId = accountId;
    linearError = undefined;
    linearSaving = true;

    try {
      await settings.updateProjectSuggestions(
        projectId,
        { linearAccountId: nextAccountId, linearProjectId: nextProjectId },
        (message) => (linearError = message),
      );

      if (savedAccountId === nextAccountId && savedProjectId === nextProjectId) edit = undefined;
    } finally {
      linearSaving = false;
    }
  }
</script>

<SettingsGroup
  title="New thread suggestions"
  description="Suggest an issue assigned to your connected account when you open a blank new thread."
  class={className}
>
  <SettingsRow title="GitHub" description="Use the selected workspace’s GitHub repository.">
    {#snippet control()}
      <Switch
        name="suggestGitHubIssues"
        label="Suggest GitHub issues"
        size="sm"
        bind:checked={github}
        disabled={!settings.loaded || githubSaving}
        onchange={(checked) => void saveGithub(checked)}
      />
    {/snippet}
  </SettingsRow>
  <div>
    <SettingsRow title="Linear" description="Use one Linear project.">
      {#snippet control()}
        <Select
          class="w-52 max-w-[calc(100vw-5rem)]"
          aria-label="Linear account"
          value={accountId}
          options={accountOptions}
          disabled={!settings.loaded || linearSaving || (!available.length && !accountId)}
          onchange={chooseAccount}
        />
      {/snippet}
      {#if accounts.error}
        <p class="mt-1 text-sm/5 text-zinc-500 dark:text-zinc-400" role="status">
          Could not load Linear accounts. Reopen this tab to retry.
        </p>
      {:else if !accounts.loading && (!available.length || (accountId && !hasAccount))}
        <p class="mt-1 text-sm/5 text-zinc-500 dark:text-zinc-400" role="status">
          Grant a connected Linear account access to this project in Settings → Connectors.
        </p>
      {/if}
    </SettingsRow>

    {#if accountId || savedAccountId}
      <div class="grid items-start gap-2 px-4 pb-3 sm:grid-cols-[minmax(0,1fr)_auto]" transition:expand>
        {#if accountId}
          <Field
            label="Linear project UUID"
            description="Open the project in Linear. Press Cmd/Ctrl+K and choose “Copy model UUID”."
            error={linearError}
          >
            <Input
              value={linearProjectId}
              disabled={!hasAccount || linearSaving}
              autocomplete="off"
              spellcheck="false"
              oninput={(event) => {
                linearError = undefined;
                edit = { accountId, projectId: event.currentTarget.value };
              }}
            />
          </Field>
        {/if}
        <Button
          size="sm"
          class="justify-self-start sm:col-start-2 {accountId ? 'sm:mt-7' : ''}"
          loading={linearSaving}
          disabled={!settings.loaded ||
            Boolean(accountId && (!hasAccount || !linearProjectId.trim())) ||
            (accountId === savedAccountId && linearProjectId.trim() === savedProjectId)}
          onclick={() => void saveLinear()}>Save Linear settings</Button
        >
      </div>
    {/if}
  </div>
</SettingsGroup>
