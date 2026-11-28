<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { ui } from "@canopy/contracts";
  import { canInstallAcp, type AcpCommand } from "@canopy/ui/acp-agent";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import { providerCall } from "./provider-calls.ts";

  let {
    workers,
    scope,
    oninstalled,
  }: {
    workers: readonly ui.Worker[];
    scope: string | undefined;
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
      const response = await providerCall("acp-search", { workerId, query }, 50_000, controller.signal);
      results = response.agents;
    } catch (cause) {
      detail = cause instanceof Error ? cause.message : "";

      if (!controller.signal.aborted)
        failure = "Could not search the registry. Check the worker’s connection and try again.";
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
          name,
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
    <Field label="Search registry">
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
    {#if results?.length}
      <Field label="Agent">
        <Select
          value={selected}
          options={results.map((a) => ({ value: a.id, label: a.name, suffix: a.version, description: a.description }))}
          placeholder="Choose an agent"
          disabled={!!busy}
          onchange={(id) => (selected = id)}
        />
      </Field>
      {#if agent && worker}
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <Button disabled={!!busy} loading={busy === "install"} onclick={install}>Install agent</Button>
          <span class="text-sm/5 break-words text-muted">Installs {agent.name} {agent.version} on {worker.name}.</span>
        </div>
      {/if}
    {:else if results}
      <p class="text-sm/5 text-muted" role="status">No agents found. Try another name.</p>
    {/if}
  {:else}
    <p class="text-sm/5 text-muted">Connect one of your workers with ACP support to search the registry.</p>
  {/if}
  {#if failure}<Alert tone="error" title={failure}>
      {#if detail}<Disclosure>{#snippet summary()}Show details{/snippet}{detail}</Disclosure>{/if}
    </Alert>{/if}
</div>
