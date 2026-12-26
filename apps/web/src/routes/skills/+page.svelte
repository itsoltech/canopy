<script lang="ts">
  import ModulePage from "#lib/features/navigation/ModulePage.svelte";
  import SettingsHeading from "#lib/features/settings/SettingsHeading.svelte";
  import { provideModuleRoute } from "#lib/features/settings/module-route.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { EnvironmentState } from "#lib/features/agent-environment/environment-state.svelte.ts";
  import InstructionLibrary from "#lib/features/agent-environment/InstructionLibrary.svelte";
  import SkillsLibrary from "#lib/features/agent-environment/SkillsLibrary.svelte";
  import MarketplaceLibrary from "#lib/features/agent-environment/MarketplaceLibrary.svelte";
  import EnvironmentComputer from "#lib/features/agent-environment/EnvironmentComputer.svelte";
  import LocalSkillImport from "#lib/features/agent-environment/LocalSkillImport.svelte";
  import EnvironmentNotices from "#lib/features/agent-environment/EnvironmentNotices.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import { workerRecords } from "#lib/features/workers/worker-records.svelte.ts";
  import RemoteEnvironment from "#lib/features/agent-environment/RemoteEnvironment.svelte";
  import { librarySummary } from "@canopy/domain/environment-library";
  import SettingsTopics from "#lib/features/settings/SettingsTopics.svelte";
  import type { EnvironmentSkillStatus } from "@canopy/contracts";

  let topics: ReturnType<typeof SettingsTopics> | undefined;
  let localImport: ReturnType<typeof LocalSkillImport> | undefined;
  const overview = useOverview();
  const records = workerRecords(overview);

  provideModuleRoute({ scope: "/skills" });

  const state = new EnvironmentState(() => records.records);
  const library = $derived(state.library.snapshot);

  const summary = $derived(librarySummary(state.snapshot, state.workers));
  const workerId = $derived(state.workerId || library.data?.workers[0]?.workerId);
  const selectedWorker = $derived(records.workers.find((w) => w.id === workerId) ?? records.workers[0]);

  const worker = $derived(state.snapshot.workers.find((w) => w.workerId === selectedWorker?.id));

  function addLocalSkill(file: EnvironmentSkillStatus, revision: bigint) {
    if (!selectedWorker) return;

    const workerName = selectedWorker.nodeId
      ? `${selectedWorker.name} · ${records.name(selectedWorker)}`
      : selectedWorker.name;

    localImport?.show({ file, revision, workerId: selectedWorker.id, workerName });
  }
</script>

<ModulePage title="Skills">
  <div class="settings-stack">
    <SettingsHeading
      title="Skills"
      description="Linked computers share this library. Assign items to computers or tags to install them."
    />
    <EnvironmentNotices onchange={() => void state.refresh()} />
    {#if state.error && state.error !== library.error}<Alert tone="error">{state.error}</Alert>{/if}
    {#if state.notice}<Alert><span data-guide="skill-result">{state.notice}</span></Alert>{/if}
    {#if library.error}
      <Alert
        tone={library.loaded ? "warning" : "error"}
        title={library.loaded ? "Couldn't refresh the library" : "Couldn't load the library"}
      >
        {#if library.loaded}<p>Showing the last loaded library.</p>{/if}
        <Disclosure>
          {#snippet summary()}Show details{/snippet}
          <p class="wrap-anywhere">{library.error}</p>
        </Disclosure>
        {#snippet actions()}
          <Button
            data-guide="skill-retry"
            size="sm"
            icon="arrow-path"
            loading={library.loading}
            onclick={() => void state.refresh()}>Retry</Button
          >
        {/snippet}
      </Alert>
    {/if}
    <SettingsTopics
      bind:this={topics}
      label="Skills sections"
      topics={[
        { id: "skills", label: "Skills", content: library.loaded ? skills : pending },
        { id: "instructions", label: "Instructions", content: library.loaded ? instructions : pending },
        { id: "plugins", label: "Plugins", content: library.loaded ? plugins : pending },
        { id: "computers", label: "Computers", content: library.loaded ? computers : pending },
      ]}
    />
  </div>
  <LocalSkillImport bind:this={localImport} environment={state} onsaved={() => topics?.selectTopic("skills")} />
</ModulePage>

{#snippet pending()}
  {#if !library.error}<p role="status" class="text-base/6 text-muted sm:text-sm/6">Loading library…</p>{/if}
{/snippet}

{#snippet status(value: string)}
  <p role="status" class="text-sm/5 text-zinc-500 tabular-nums dark:text-zinc-400">{value}</p>
{/snippet}

{#snippet instructions()}
  {#if state.snapshot.documents.length}{@render status(summary.instructions)}{/if}
  <InstructionLibrary {state} />
{/snippet}

{#snippet skills()}
  {#if state.snapshot.skills.length}{@render status(summary.skills)}{/if}
  <SkillsLibrary
    environment={state}
    notInstalled={summary.notInstalled}
    oninstallerresult={(artifact, worker, path) => localImport?.showInstalled(artifact, worker, path)}
    onexisting={(workerId) => {
      if (workerId) state.workerId = workerId;
      topics?.selectTopic("computers");
    }}
  />
{/snippet}

{#snippet plugins()}
  {#if state.snapshot.marketplaces.length || state.snapshot.plugins.length}{@render status(summary.plugins)}{/if}
  <MarketplaceLibrary environment={state} />
{/snippet}

{#snippet computers()}
  <section class="grid min-w-0 gap-3" aria-label="Environment computers">
    {#if selectedWorker}
      <div class="flex flex-wrap items-end gap-2">
        <Field label="Computer" class="min-w-48 flex-1"
          ><Select
            class="min-w-0"
            name="environment-computer"
            value={selectedWorker.id}
            disabled={state.busy}
            onchange={(id) => {
              state.notice = "";
              state.error = "";
              state.workerId = id;
            }}
            options={records.options()}
          /></Field
        >
        {#if !selectedWorker.nodeId}
          {#if worker}<div class="flex min-h-8 items-center">
              <Badge tone={worker.online ? "emerald" : "neutral"}>{worker.online ? "Online" : "Offline"}</Badge>
            </div>{/if}
          <Button size="sm" variant="ghost" disabled={state.busy} onclick={() => state.refresh()}>Refresh status</Button
          >
        {/if}
      </div>
      {#if selectedWorker.nodeId}
        {#key selectedWorker.id}<RemoteEnvironment
            workerId={selectedWorker.id}
            readOnly={records.readOnly(selectedWorker.id)}
            onadd={addLocalSkill}
          />{/key}
      {:else if worker}
        {#key worker.workerId}<EnvironmentComputer {worker} {state} onadd={addLocalSkill} />{/key}
      {:else}
        <Alert>Waiting for this worker to report its environment.</Alert>
      {/if}
    {:else}<p class="text-base text-pretty text-zinc-500 sm:text-sm dark:text-zinc-400">
        Add a worker in Settings → Workers to manage its skills and instructions.
      </p>{/if}
  </section>
{/snippet}
