<script lang="ts">
  import { Provider, type SandboxProfile, type ui } from "@canopy/contracts";
  import { splitId } from "@canopy/domain/computers";
  import type { ModelOption } from "#lib/features/models/catalog.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import PillButton from "#lib/shared/ui/PillButton.svelte";
  import Popover from "#lib/shared/ui/Popover.svelte";
  import { permissionLabel, permissionLook, type PermissionDisplayMode } from "../labels.ts";
  import { sandboxShellUnavailable } from "../sandbox-profiles.ts";
  import { accessLocation, fileAccess, toolAccess, type AccessTarget } from "./composer-access.ts";
  import ComposerAccessAccounts from "./ComposerAccessAccounts.svelte";

  let {
    worker,
    target,
    model,
    mode,
    steering,
    profile,
    shell,
  }: {
    worker: ui.Worker | undefined;
    target: AccessTarget;
    model: ModelOption;
    mode: PermissionDisplayMode;
    steering?: PermissionDisplayMode | undefined;
    profile: SandboxProfile | undefined;
    shell: boolean;
  } = $props();

  const overview = useOverview();
  const provider = $derived(Provider[model.provider]);
  const thread = $derived("thread" in target ? target.thread : undefined);
  const location = $derived(accessLocation(target));
  const project = $derived(overview.project(location.projectId));
  const selectedWorker = $derived(worker?.id === location.workerId ? worker : undefined);

  const linked = $derived(
    Boolean(location.linked || splitId(location.projectId).node || project?.nodeId || selectedWorker?.nodeId),
  );

  const name = $derived(project?.kind === "scratch" ? "No project" : project?.name);
  const separateTurn = $derived(steering && steering !== mode);
</script>

<Popover label="What the agent can access" placement="top-end" sheet class="w-[min(23rem,calc(100vw-1rem))]">
  {#snippet trigger(props)}
    <PillButton {...props} class="max-w-full text-start" chevronClass="@max-[20rem]/context:hidden"
      >Review access</PillButton
    >
  {/snippet}
  <div class="grid min-w-0 gap-3 p-3 text-sm/5 wrap-anywhere text-muted sm:text-xs/5">
    <h2 tabindex="-1" data-autofocus class="text-base/6 font-medium text-ink outline-none sm:text-sm/5">
      What the agent can access
    </h2>
    <section>
      <h3 class="font-medium text-ink">
        <bdi>{name || "Working directory"}</bdi>{#if selectedWorker}{" "}on “<bdi>{selectedWorker.name}</bdi>”{/if}
      </h3>
      {#if location.directory}
        <bdi class="font-mono select-text">{location.directory}</bdi>
      {:else if "project" in target && target.project.kind === "scratch"}
        <p>Canopy creates a private directory when you send the message.</p>
      {:else if "project" in target && target.place.choice?.kind === "new"}
        <p>Canopy creates a new worktree from “<bdi>{target.place.branch}</bdi>” when you send the message.</p>
      {:else}
        <p>Canopy can’t verify the working directory. Check the workspace before sending.</p>
      {/if}
    </section>

    {#if shell}
      <section>
        <h3 class="font-medium text-ink">Your shell command</h3>
        <p>
          {profile
            ? sandboxShellUnavailable
            : "The worker runs your command on delivery, outside the agent’s permissions. It can change files and send the output to the model."}
        </p>
      </section>
    {/if}
    {#if separateTurn && steering}{@render permissions(steering, "Steer")}{/if}
    {@render permissions(mode, separateTurn ? "Next turn" : "")}
    {#if thread?.interactionRoute === "parent"}
      <p>The parent agent can answer approval requests in this side thread.</p>
    {/if}
    {#if profile}
      <section>
        <h3 class="font-medium text-ink">Sandbox profile “<bdi>{profile.name}</bdi>”</h3>
        {#if profile.allowedDomains.length}
          <p>Commands can reach only these domains.</p>
          <p class="font-mono">{profile.allowedDomains.join(", ")}</p>
        {:else}
          <p>Commands can’t connect to the network.</p>
        {/if}
        <p>The model and connectors use separate network settings.</p>
      </section>
    {/if}

    <section>
      <h3 class="font-medium text-ink">
        <bdi>{model.name}</bdi>{#if model.profileName}{" "}via “<bdi>{model.profileName}</bdi>”{/if}
      </h3>
      <p>
        The model provider receives your message. It can also receive thread history, attachments, file contents and
        tool results.
      </p>
      {#if steering}<p>Steering uses the model already running.</p>{/if}
    </section>

    <ComposerAccessAccounts {thread} {project} {linked} />
  </div>
</Popover>

{#snippet permissions(value: PermissionDisplayMode, scope: string)}
  <section>
    <h3 class="font-medium text-ink">
      {#if scope}{scope} ·
      {/if}<span class={permissionLook(value, undefined, provider).textClass}>{permissionLabel(value)}</span>
    </h3>
    <p>{fileAccess(value, provider, selectedWorker?.os)} {toolAccess(value)}</p>
  </section>
{/snippet}
