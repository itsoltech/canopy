<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { AcpAgentPreset } from "@canopy/domain/acp-agents";
  import { cliVersion } from "@canopy/domain/release/cli-updates";
  import ProviderIcon from "#lib/features/models/ProviderIcon.svelte";
  import type { ui } from "@canopy/contracts";
  import { canInstallAcp, registryAgentsForPreset, type AcpCommand } from "@canopy/ui/acp-agent";
  import CliProblem from "#lib/features/workers/CliProblem.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import { providerCall } from "./provider-calls.ts";

  let {
    workers,
    scope,
    preset,
    oninstalled,
  }: {
    workers: readonly ui.Worker[];
    scope: string | undefined;
    preset?: AcpAgentPreset | undefined;
    oninstalled: (command: AcpCommand) => void;
  } = $props();

  const eligible = $derived(workers.filter(canInstallAcp));

  let workerId = $state(
    untrack(() => eligible.find((w) => w.id === scope)?.id ?? (eligible.length === 1 ? eligible[0]!.id : "")),
  );

  const worker = $derived(eligible.find((w) => w.id === workerId));
  let query = $state("");
  let results = $state.raw<ui.ListAcpRegistryAgentsResponse["agents"]>();
  let selected = $state("");
  const agent = $derived(results?.find((a) => a.id === selected));
  let busy = $state<"search" | "install">();
  let failure = $state("");
  let detail = $state("");
  const controller = new AbortController();

  onDestroy(() => controller.abort());

  function clear() {
    results = undefined;
    selected = "";
    failure = "";
  }

  async function search() {
    if (!worker || busy) return;
    clear();
    busy = "search";

    try {
      const list = async (query: string) =>
        (await providerCall("acp-search", { workerId, query }, 50_000, controller.signal)).agents;

      const rows = preset ? await registryAgentsForPreset(preset.registryIds, list) : await list(query);

      if (!controller.signal.aborted) {
        results = rows;

        if (preset) selected = rows[0]?.id ?? "";
      }
    } catch (cause) {
      detail = cause instanceof Error ? cause.message : "";

      if (!controller.signal.aborted)
        failure = "Could not look up available agents. Check the worker’s connection and try again.";
    } finally {
      busy = undefined;
    }
  }

  async function install() {
    if (!agent || !worker || busy) return;
    const { id: agentId, version, name } = agent;
    const target = worker.id;
    busy = "install";
    failure = "";

    try {
      const result = await providerCall(
        "acp-install",
        { workerId: target, agentId, version },
        625_000,
        controller.signal,
      );

      if (!controller.signal.aborted)
        oninstalled({
          id: agentId,
          name: preset?.name ?? name,
          command: result.executablePath,
          args: result.launchArgs,
          env: result.env,
          workerId: target,
        });
    } catch (cause) {
      detail = cause instanceof Error ? cause.message : "";

      if (!controller.signal.aborted) failure = "Could not install this agent. Try again or choose another agent.";
    } finally {
      busy = undefined;
    }
  }
</script>

<div class="grid min-w-0 gap-3">
  {#if eligible.length}
    <Field label="Install on worker">
      <Select
        value={worker?.id ?? ""}
        placeholder="Choose a worker"
        options={eligible.map((w) => ({ value: w.id, label: w.name }))}
        disabled={!!busy}
        onchange={(id) => {
          workerId = id;
          clear();
        }}
      />
    </Field>
    {#if preset}
      <div>
        <Button disabled={!worker || !!busy} loading={busy === "search"} onclick={search}>Check availability</Button>
      </div>
    {:else}
      <Field label="Search agents">
        <div class="flex min-w-0 gap-2">
          <Input
            bind:value={
              () => query,
              (next) => {
                query = next;
                clear();
              }
            }
            disabled={!!busy}
            onkeydown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void search();
              }
            }}
            placeholder="Agent name"
            class="min-w-0 flex-1"
          />
          <Button disabled={!worker || !!busy} loading={busy === "search"} onclick={search}>Search</Button>
        </div>
      </Field>
    {/if}
    {#if results?.length}
      {#if !preset}
        <Field label="Agent">
          <Select
            value={selected}
            options={results.map((a) => ({
              value: a.id,
              label: a.name,
              suffix: cliVersion(a.id, a.version),
              description: a.description,
            }))}
            placeholder="Choose an agent"
            disabled={!!busy}
            onchange={(id) => (selected = id)}
          >
            {#snippet leading(option)}<ProviderIcon provider="ACP" agentId={option.value} />{/snippet}
          </Select>
        </Field>
      {/if}
      {#if agent && worker}
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <Button disabled={!!busy} loading={busy === "install"} onclick={install}>Install agent</Button>
          <span class="text-sm/5 break-words text-muted"
            >Installs {cliVersion(agent.id, agent.version, preset?.name ?? agent.name)} on {worker.name}.</span
          >
        </div>
      {/if}
    {:else if results}
      <p class="text-sm/5 text-muted" role="status">
        {preset
          ? "No version available for this worker. Use a command already installed here."
          : "No agents found. Try another name."}
      </p>
    {/if}
  {:else}
    <p class="text-sm/5 text-muted">Connect one of your workers with ACP support to browse available agents.</p>
  {/if}
  <CliProblem message={failure} {detail} visible={!!failure} />
</div>
