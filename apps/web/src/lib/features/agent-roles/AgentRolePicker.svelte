<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { effortDisplayName } from "@canopy/domain/model-name";
  import type { ModelOption } from "#lib/features/models/catalog.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import PickerRow from "#lib/shared/ui/PickerRow.svelte";
  import PillButton from "#lib/shared/ui/PillButton.svelte";
  import SearchPicker from "#lib/shared/ui/SearchPicker.svelte";
  import { rolePresetSummary } from "./role-models.ts";
  import { roleAgent, roleAgentSummary, roleName } from "./roles.ts";

  /**
   * The role of a new thread, next to its model (docs/ui-api.md, "Role agentów"). Choosing a role sets the model and
   * effort it names; changing them afterwards applies to this thread only, and "Use the role's model" goes back.
   * Hidden while the project has no thread roles and none is chosen.
   */
  let {
    roles,
    value,
    options,
    current,
    overridden = false,
    notice,
    manageHref,
    loading = false,
    error,
    onselect,
    onreset,
    onchoosemodel,
    adaptive = false,
    class: className,
  }: {
    /** Roles of the project that can start a thread. */
    roles: readonly ui.ProjectAgentRole[];
    /** Chosen slug ("" = no role). */
    value: string;
    /** The worker's model options, to show what each role runs on. */
    options: readonly ModelOption[];
    /** The model chosen now: a role without an instance resolves its model there first. */
    current: ModelOption | undefined;
    /** The model or effort differs from the chosen role's. */
    overridden?: boolean;
    /** Why the chosen role's model or effort does not apply as written. */
    notice?: string | undefined;
    manageHref: string | undefined;
    loading?: boolean;
    error?: string | undefined;
    onselect: (role: ui.ProjectAgentRole | undefined) => void;
    onreset: () => void;
    /** Opens the model picker: the way out when the role's model cannot run as written. */
    onchoosemodel?: (() => void) | undefined;
    adaptive?: boolean;
    class?: ClassValue;
  } = $props();

  type Item = { readonly key: string; readonly role: ui.ProjectAgentRole | undefined };

  let open = $state(false);
  const selected = $derived(roles.find((role) => role.slug === value));
  const items = $derived<Item[]>([{ key: "", role: undefined }, ...roles.map((role) => ({ key: role.slug, role }))]);
  const label = $derived(selected ? roleName(selected) : value || "No role");

  const detailOf = (role: ui.ProjectAgentRole) =>
    role.launchError ||
    (current
      ? roleAgentSummary(role, roleAgent(role, options, current), effortDisplayName)
      : rolePresetSummary(role, options));
</script>

{#if roles.length > 0 || value}
  <span class={["flex min-w-0 shrink items-center", className]}>
    <SearchPicker
      bind:open
      label="Choose an agent role"
      searchLabel="Search roles"
      placeholder="Search roles…"
      {items}
      key={(item) => item.key}
      text={(item) => (item.role ? `${roleName(item.role)} ${item.role.slug} ${item.role.description}` : "No role")}
      {value}
      disabled={(item) => Boolean(item.role?.launchError)}
      onselect={(item) => onselect(item.role)}
      link={manageHref ? { href: manageHref, label: "Manage roles" } : undefined}
      placement="top-start"
    >
      {#snippet trigger(props)}
        <PillButton
          {...props}
          class="max-w-full"
          chevronClass={adaptive ? "@max-[16rem]/model-controls:hidden" : undefined}
          aria-label="Agent role: {label}"
          title={selected?.description || undefined}
        >
          <Icon name="user" size="sm" />
          <span class={["truncate", !selected && "text-zinc-500 dark:text-zinc-400"]}>{label}</span>
          {#if notice}<span class="sr-only">, {notice}</span><span
              aria-hidden="true"
              class="size-1.5 shrink-0 rounded-full bg-amber-500"
            ></span>{:else if overridden}<span class="sr-only">, model changed for this thread</span><span
              aria-hidden="true"
              class="size-1.5 shrink-0 rounded-full bg-brand-500"
            ></span>{/if}
        </PillButton>
      {/snippet}
      {#snippet option(item, state)}
        {#if item.role}
          <PickerRow
            title={roleName(item.role)}
            detail={item.role.description || detailOf(item.role)}
            status={item.role.description ? detailOf(item.role) : undefined}
            selected={state.selected}
          />
        {:else}
          <PickerRow title="No role" detail="Keeps the model chosen here" selected={state.selected} />
        {/if}
      {/snippet}
      {#snippet empty(query)}{query ? `No roles match “${query}”.` : "No roles in this project."}{/snippet}
      {#snippet footer()}
        {#if error}
          <p class="px-1.5 text-sm/5 text-amber-700 sm:text-xs/4 dark:text-amber-400">{error}</p>
        {:else if loading}
          <p class="px-1.5 text-sm/5 text-zinc-500 sm:text-xs/4 dark:text-zinc-400">Loading roles…</p>
        {:else if notice}
          <div class="flex items-center gap-2 px-1.5">
            <p class="min-w-0 flex-1 text-sm/5 text-amber-700 sm:text-xs/4 dark:text-amber-400">{notice}</p>
            {#if onchoosemodel}<Button
                variant="ghost"
                onclick={() => {
                  open = false;
                  onchoosemodel();
                }}>Choose a model</Button
              >{/if}
          </div>
        {:else if selected && overridden}
          <div class="flex items-center gap-2 px-1.5">
            <p class="min-w-0 flex-1 text-sm/5 text-zinc-500 sm:text-xs/4 dark:text-zinc-400">
              Model changed for this thread
            </p>
            <Button
              variant="ghost"
              onclick={() => {
                onreset();
                open = false;
              }}>Use the role's model</Button
            >
          </div>
        {/if}
      {/snippet}
    </SearchPicker>
  </span>
{/if}
