<script lang="ts">
  import { connectors, type ConnectorTool } from "@canopy/contracts";
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { HttpError, requestJson } from "#lib/shared/http.ts";
  import type { JsonObject } from "#lib/shared/json.ts";
  import { decode } from "#lib/shared/wire.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import MenuSeparator from "#lib/shared/ui/MenuSeparator.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { expand } from "#lib/shared/ui/motion.ts";
  import type { AccessChoice } from "@canopy/client-state/access-picker";
  import { botList } from "#lib/features/bots/bot-list.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import AccountSummary from "./AccountSummary.svelte";
  import AccessPicker from "#lib/features/access/AccessPicker.svelte";
  import type { AccessOption } from "#lib/features/access/access-options.ts";
  import ToolCatalog from "./ToolCatalog.svelte";
  import ConnectAccountDialog from "./ConnectAccountDialog.svelte";
  import { testConnector } from "./api.ts";
  import ConnectionError from "./ConnectionError.svelte";
  import { accountProblem, retryTest, type AccountAction } from "./connection-recovery.ts";

  let {
    account,
    oauthCompletion,
    type,
    projects,
    projectsLoaded,
    bots,
    onupdate,
    onremove,
    class: className,
  }: {
    account: connectors.ConnectorAccount;
    oauthCompletion?: connectors.CompleteConnectorOAuthResponse | undefined;
    type: connectors.ConnectorType;
    projects: readonly AccessOption[];
    projectsLoaded: boolean;
    bots: readonly AccessOption[];
    onupdate: (account: connectors.ConnectorAccount, alreadyConnected?: boolean) => void;
    onremove: (id: string) => void;
    class?: ClassValue;
  } = $props();

  const settings = useSettings();
  let name = $state(untrack(() => account.name));

  type AccessEdit = { group: "projects" | "bots"; choice: AccessChoice } | { group: "noProject"; enabled: boolean };

  /** The controls show the access being saved until the account comes back. */
  let pending = $state<AccessEdit>();

  let busy = $state("");
  let error = $state("");
  let tools = $state<ConnectorTool[]>();
  let reconnecting = $state(false);
  let disconnecting = $state(false);
  let deleting = $state(false);
  let renaming = $state(false);
  let accessOpen = $state(false);
  let actionsOpen = $state(false);
  let previous = untrack(() => account);

  // Follow received changes without discarding an edit the user has started here.
  $effect(() => {
    const next = account;
    untrack(() => {
      if (name === previous.name) name = next.name;
      previous = next;
    });
  });

  /** What a save action sends: the new access, or the new name; the revision guards against changes elsewhere. */
  function actionBody(action: string): JsonObject {
    const expectedRevision = account.revision.toString();

    if (action === "access" && pending) {
      const { group } = pending;

      if (group === "noProject")
        return {
          noProject: pending.enabled,
          allBots: account.allBots,
          botIds: [...account.botIds],
          expectedRevision,
        };

      const { choice } = pending;

      if (group === "projects")
        return {
          allProjects: choice.all,
          projectIds: [...choice.ids],
          allBots: account.allBots,
          botIds: [...account.botIds],
          expectedRevision,
        };

      return {
        // A bot-only edit on an older gateway must carry its existing worker access.
        ...(account.allProjects === undefined && { allWorkers: account.allWorkers, workerIds: [...account.workerIds] }),
        allBots: choice.all,
        botIds: [...choice.ids],
        expectedRevision,
      };
    }

    if (action === "rename") return { id: account.id, name, expectedRevision };

    return {};
  }

  async function run(action: Exclude<AccountAction, "save" | "authorize">) {
    if (busy) return;
    busy = action;
    error = "";

    try {
      if (action === "delete") {
        await requestJson("POST", `/api/connectors/${account.id}/delete`, {}, 55000);
        deleting = false;
        onremove(account.id);

        return;
      }

      if (action === "test") {
        const result = await testConnector(account.id);

        tools = result.account?.error ? undefined : result.tools;

        if (result.account) onupdate(result.account);
      } else {
        const path = action === "rename" ? "/api/connectors" : `/api/connectors/${account.id}/${action}`;

        const updated = decode(
          connectors.ConnectorAccountResponseSchema,
          await requestJson("POST", path, actionBody(action), 55000),
        ).account!;

        onupdate(updated);
        disconnecting = false;
        renaming = false;
      }
    } catch (cause) {
      error = accountProblem(action, cause instanceof HttpError ? cause : undefined);

      if (action === "test") tools = undefined;
    } finally {
      busy = "";
      pending = undefined;
    }
  }

  function saveAccess(edit: AccessEdit) {
    if (busy) return;

    if (edit.group === "projects" && account.allProjects === undefined) return;

    if (edit.group === "noProject" && account.noProject === undefined) return;
    pending = edit;
    void run("access");
  }
</script>

<section aria-label="{type.name} · {account.name}" class={["@container min-w-0", className]}>
  <div
    data-active={accessOpen || actionsOpen}
    class="flex min-w-0 items-center gap-2 px-3 focus-within:bg-zinc-950/3 hover:bg-zinc-950/3 data-[active=true]:bg-zinc-950/3 dark:focus-within:bg-white/4 dark:hover:bg-white/4 dark:data-[active=true]:bg-white/4"
  >
    <AccountSummary
      {account}
      {type}
      expanded={accessOpen}
      testing={busy === "test"}
      onclick={() => (accessOpen = !accessOpen)}
    />
    <DropdownMenu bind:open={actionsOpen} label="Account actions" placement="bottom-end" sheet>
      {#snippet trigger(props)}
        <IconButton icon="ellipsis-horizontal" label="Actions for {account.name}" {...props} />
      {/snippet}
      <MenuItem
        disabled={!!busy || account.status === "disconnected" || account.status === "needs_reconnect"}
        onselect={() => void run("test")}>Test</MenuItem
      >
      <MenuItem disabled={!!busy} onselect={() => (reconnecting = true)}>Reconnect</MenuItem>
      <MenuItem
        disabled={!!busy}
        onselect={() => {
          name = account.name;
          error = "";
          renaming = true;
        }}>Rename…</MenuItem
      >
      <MenuItem onselect={() => (accessOpen = !accessOpen)}>Edit access</MenuItem>
      <MenuSeparator />
      <MenuItem
        disabled={!!busy || account.status === "disconnected"}
        onselect={() => {
          error = "";
          disconnecting = true;
        }}>Disconnect</MenuItem
      >
      <MenuItem
        danger
        disabled={!!busy}
        onselect={() => {
          error = "";
          deleting = true;
        }}>Delete…</MenuItem
      >
    </DropdownMenu>
  </div>
  {#if accessOpen}
    <div transition:expand={{ instantReduced: true }}>
      <div class="grid gap-3 border-t border-zinc-950/5 p-3 dark:border-white/8">
        {#if settings.moduleEnabled("threads")}
          {#if account.allProjects === undefined}
            <p class="text-sm/5 text-zinc-500 dark:text-zinc-400">Update the gateway to manage project access.</p>
          {:else}
            <AccessPicker
              label="Projects"
              description="Each thread in a selected project can use this account within its permission mode."
              icon="folder"
              options={projects}
              all={pending?.group === "projects" ? pending.choice.all : account.allProjects}
              ids={pending?.group === "projects" ? pending.choice.ids : account.projectIds}
              saving={pending?.group === "projects"}
              disabled={!!busy || !projectsLoaded}
              onchange={(choice) => saveAccess({ group: "projects", choice })}
            />
            {#if account.noProject !== undefined}
              <div class="flex min-h-12 min-w-0 items-center justify-between gap-4 sm:min-h-9">
                <div class="min-w-0">
                  <p class="text-base/6 font-medium text-zinc-950 sm:text-sm/6 dark:text-white">No project</p>
                  <p class="text-sm/5 text-pretty text-zinc-500 dark:text-zinc-400">
                    Lets threads without a project use this account.
                  </p>
                </div>
                <Switch
                  name="noProject"
                  label="No project"
                  checked={pending?.group === "noProject" ? pending.enabled : account.noProject}
                  disabled={!!busy}
                  onchange={(enabled) => saveAccess({ group: "noProject", enabled })}
                />
              </div>
            {:else}
              <p class="text-sm/5 text-zinc-500 dark:text-zinc-400">Update the gateway to set No project access.</p>
            {/if}
          {/if}
        {/if}
        {#if settings.moduleEnabled("bots")}
          <AccessPicker
            label="Bots"
            icon="chat-bubble-left-right"
            options={bots}
            all={pending?.group === "bots" ? pending.choice.all : account.allBots}
            ids={pending?.group === "bots" ? pending.choice.ids : account.botIds}
            saving={pending?.group === "bots"}
            disabled={!!busy || !botList.loaded || Boolean(botList.error)}
            onchange={(choice) => saveAccess({ group: "bots", choice })}
          />
        {/if}
      </div>
    </div>
  {/if}
  {#if tools && account.status === "connected"}
    {@const verified = tools}
    {#if verified.length}
      <Disclosure class="px-3 pb-3 text-base/5 sm:text-sm/5" summaryClass="py-1">
        {#snippet summary()}Connection verified · {verified.length} {verified.length === 1 ? "tool" : "tools"}{/snippet}
        <ToolCatalog tools={verified} />
      </Disclosure>
    {:else}
      <p role="status" class="px-3 pb-3 text-base/5 sm:text-sm/5">Connection verified. No tools available.</p>
    {/if}
  {/if}
  {#if account.status === "error" && account.error}
    <ConnectionError error={account.error} class="mx-3 mb-3">
      {#snippet actions()}
        <div class="flex flex-wrap gap-2">
          {#if account.error && retryTest(account.error)}
            <Button size="sm" loading={busy === "test"} disabled={!!busy} onclick={() => void run("test")}
              >Test again</Button
            >
          {:else}
            {@render reconnect()}
          {/if}
        </div>
      {/snippet}
    </ConnectionError>
  {:else if account.status === "needs_reconnect"}
    <div class="flex flex-wrap items-center justify-between gap-2 px-3 pb-3 text-base/6 sm:text-sm/6">
      <p class="text-muted">Agents can’t use this account until you reconnect it.</p>
      {@render reconnect()}
    </div>
  {/if}
  {#if error && !renaming && !disconnecting && !deleting}<Alert tone="error" class="mx-3 mb-3">{error}</Alert>{/if}
</section>
{#snippet reconnect()}
  <Button data-guide={`account-${type.id}-reconnect`} size="sm" disabled={!!busy} onclick={() => (reconnecting = true)}
    >Reconnect</Button
  >
{/snippet}
<Dialog bind:open={renaming} title="Rename account" dismissible={!busy}>
  <form
    class="grid gap-4"
    onsubmit={(event) => {
      event.preventDefault();
      if (name.trim() && name !== account.name) void run("rename");
    }}
  >
    <Field label="Account name"><Input name="accountName" bind:value={name} maxlength={80} disabled={!!busy} /></Field>
    {#if error}<Alert tone="error">{error}</Alert>{/if}
    <DialogActions>
      <Button disabled={!!busy} onclick={() => (renaming = false)}>Cancel</Button>
      <Button
        type="submit"
        variant="primary"
        loading={busy === "rename"}
        disabled={!!busy || !name.trim() || name === account.name}>Rename</Button
      >
    </DialogActions>
  </form>
</Dialog>
{#if reconnecting}<ConnectAccountDialog
    bind:open={reconnecting}
    {type}
    {account}
    {oauthCompletion}
    onsave={onupdate}
  />{/if}
<Dialog
  bind:open={disconnecting}
  title="Disconnect {account.name}?"
  description={type.id === "slack"
    ? "Computers sharing configuration lose tool access. Any linked Slack Bot stops receiving messages. Reconnect and authorize the bot to resume."
    : "Computers sharing configuration lose access to this account. You can reconnect it later."}
  dismissible={!busy}
>
  {#if error}<Alert tone="error" class="mb-3">{error}</Alert>{/if}
  <DialogActions
    ><Button disabled={!!busy} onclick={() => (disconnecting = false)}>Keep connected</Button><Button
      loading={busy === "disconnect"}
      onclick={() => run("disconnect")}>Disconnect</Button
    ></DialogActions
  >
</Dialog>
<Dialog
  bind:open={deleting}
  title="Delete {type.name} · {account.name}?"
  description={type.id === "slack"
    ? "This removes the account from computers sharing configuration. Threads and bots lose tool access. Any linked Slack Bot stops receiving messages. Its message routes stay saved. A linked computer can restore the account for 90 days."
    : "This removes the account from computers sharing configuration. Threads and bots lose access. A linked computer can restore it for 90 days."}
  dismissible={!busy}
>
  {#if error}<Alert tone="error" class="mb-3">{error}</Alert>{/if}
  <DialogActions
    ><Button disabled={!!busy} onclick={() => (deleting = false)}>Keep account</Button><Button
      variant="danger"
      loading={busy === "delete"}
      onclick={() => run("delete")}>Delete account</Button
    ></DialogActions
  >
</Dialog>
