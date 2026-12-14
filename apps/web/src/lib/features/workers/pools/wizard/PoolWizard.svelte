<script lang="ts">
  import {
    automationProblem,
    newAutomation,
    policyErrors,
    connectionError,
    connectionMissing,
    withConnectionDefaults,
    applyPoolRoute,
    poolUsesTailscale,
    dockerFields,
    dockerHostError,
    dockerHostMode,
    newConfiguration,
    poolError,
    submission,
    infrastructureError,
  } from "@canopy/domain/pool-editor";
  import { clone } from "@bufbuild/protobuf";
  import { ui } from "@canopy/contracts";
  import { tick, untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import FieldError from "#lib/shared/ui/FieldError.svelte";
  import { swap } from "#lib/shared/ui/motion.ts";
  import AutomationFields from "../AutomationFields.svelte";
  import PolicyFields from "../PolicyFields.svelte";
  import PoolSaveWarning from "../PoolSaveWarning.svelte";
  import PoolError from "../PoolError.svelte";
  import { checkConfiguration, configurationError, getConfiguration, saveConfiguration } from "../configuration.ts";
  import type { NetworkAccessState } from "#lib/features/network/network-access.svelte.ts";
  import { automaticBoat, listPools } from "../pools.ts";
  import ConnectionFields from "./ConnectionFields.svelte";
  import InfrastructureFields from "./InfrastructureFields.svelte";
  import PoolAccess from "./PoolAccess.svelte";
  import Review from "./Review.svelte";

  let {
    initial,
    network,
    onrefresh,
    locked,
    snapshot,
    onsaved,
    onexited,
    class: className,
  }: {
    network: NetworkAccessState;
    onrefresh: () => void;
    locked: boolean;
    initial?: ui.WorkerPool | undefined;
    snapshot: ui.WorkerPoolsSnapshot;
    onsaved: (next: ui.WorkerPoolsSnapshot) => void;
    onexited: () => void;
    class?: ClassValue;
  } = $props();

  const warningId = $props.id();
  let open = $state(true);

  let config = $state<ui.PoolConfiguration | undefined>(
    untrack(() => (initial ? undefined : newConfiguration(snapshot))),
  );

  let original = $state.raw<ui.PoolConfiguration>();
  let allProjects = $state(false);
  let reload = $state(0);
  let error = $state("");
  let checkResult = $state("");
  let saving = $state(false);
  let checking = $state(false);
  let attempted = $state(false);
  let index = $state(0);
  let heading = $state<HTMLElement>();
  const controller = new AbortController();

  const supportsAutomation = untrack(() => snapshot.automationSupported);
  const supportsDockerHosts = untrack(() => snapshot.dockerHostsSupported);

  // The gateway can reuse credentials only for the same endpoint and trusted CA.
  const storedCredentials = $derived.by(() => {
    if (!config) return [];

    if (!original || config.infrastructure !== "docker") return config.storedCredentials;

    const { settings } = config;

    if (dockerFields(config).settings.some(({ key }) => settings[key] !== original?.settings[key])) return [];

    if (config.credentials["caCertificate"]) return [];

    return config.storedCredentials;
  });

  const removingCredentials = $derived(
    !!original?.storedCredentials.length &&
      config?.infrastructure === "docker" &&
      !dockerFields(config).credentials.length,
  );

  const steps = $derived([
    "Pool access",
    "Infrastructure",
    "Worker connection",
    ...(initial ? [] : ["Pool policy"]),
    ...(supportsAutomation && config?.pool?.allowAutomation ? ["Automation"] : []),
    "Review",
  ]);

  const step = $derived(steps[index]);
  const review = $derived(step === "Review");
  let enabling = $state(false);
  const busy = $derived(saving || checking || enabling);

  const stale = $derived(
    initial && !snapshot.pools.some((pool) => pool.id === initial?.id && pool.revision === initial?.revision),
  );

  $effect(() => () => controller.abort());

  $effect(() => {
    if (!initial) return;
    void reload;
    const load = new AbortController();
    void getConfiguration(initial, load.signal)
      .then((value) => {
        if (load.signal.aborted) return;
        original = value;
        config = withConnectionDefaults(clone(ui.PoolConfigurationSchema, value), snapshot);
        allProjects = value.pool?.projectIds.length === 0;
      })
      .catch((cause) => {
        if (!load.signal.aborted)
          error = configurationError(cause, "Could not load the pool. Refresh the pool list and try again.");
      });

    return () => load.abort();
  });

  $effect(() => {
    if (!config || !["auto", "tailscale"].includes(config.connectionMode)) return;
    applyPoolRoute(config, snapshot.connectionDefaults);
  });

  const problem = $derived.by(() => {
    if (!open || !config?.pool?.policy) return "";
    const { pool } = config;

    if (supportsAutomation !== snapshot.automationSupported)
      return "Automation settings changed. Close this window and reopen the pool.";

    if (pool.driver === "docker" && supportsDockerHosts !== snapshot.dockerHostsSupported)
      return "Docker host options changed. Close this window and reopen the pool.";

    if (stale) return "This pool changed. Close this window and reopen the pool to review its latest settings.";

    if (locked) return "This pool now has workers. Finish pending requests and remove the workers before saving.";

    if (step === "Pool access" || review) {
      const issue = poolError(pool, allProjects, snapshot.pools, !!initial);

      if (issue) return issue;
    }

    if (step === "Infrastructure" || review) {
      if (pool.driver === "external" && !snapshot.adapters.includes(config.infrastructure))
        return "This adapter is unavailable. Ask the gateway operator to install it.";

      if (automaticBoat(pool) && !snapshot.adapters.includes("boat-fork"))
        return "Automatic Boat setup is unavailable. Update Canopy on the gateway and reopen the pool.";

      if (pool.driver === "docker" && supportsDockerHosts) {
        if (snapshot.dockerRemoteUnavailable && ["ssh", "tls"].includes(dockerHostMode(config)))
          return "Remote Docker connections are unavailable. Choose the gateway or an existing worker.";

        const hostIssue = dockerHostError(config, snapshot.dockerWorkers);

        if (hostIssue) return hostIssue;
      }

      const issue = infrastructureError({ ...config, storedCredentials });

      if (issue) return issue;
    }

    if (step === "Worker connection" || review) {
      const issue = connectionError(config, snapshot);

      if (issue) return issue;
    }

    if (step === "Pool policy" && Object.values(policyErrors(config.pool.policy)).some(Boolean))
      return "Check the pool limits.";

    if (step === "Automation" || review) return automationProblem(config.pool.policy.automation, pool);

    return "";
  });

  async function enableNetwork() {
    if (!config || busy) return;
    enabling = true;
    error = "";

    try {
      if (network.status.state === "off") await network.update("set_enabled", { enabled: true });
      else await network.update("refresh_tailscale");
      const next = await listPools(controller.signal);
      applyPoolRoute(config, next.connectionDefaults);

      if (!config.gatewayUrl)
        error = poolUsesTailscale(config, next)
          ? "No Tailscale address found. Check Tailscale on the gateway and try again."
          : "No HTTPS address found. Check Network access or choose Direct to enter an address.";

      onsaved(next);
    } catch {
      error = "Couldn’t load the gateway address. Check Network access and try again.";
    } finally {
      enabling = false;
    }
  }

  async function move(delta: number) {
    if (busy) return;

    if (delta > 0 && problem) {
      attempted = true;

      return;
    }

    error = "";
    checkResult = "";
    attempted = false;

    if (delta > 0 && step === "Pool access" && supportsAutomation && config?.pool?.policy) {
      const { pool } = config;

      if (pool.allowAutomation && !initial?.allowAutomation) config.pool.policy.automation ??= newAutomation();
    }

    index += delta;
    await tick();
    heading?.closest("dialog")?.scrollTo(0, 0);
    heading?.focus({ preventScroll: true });
  }

  async function submit(check: boolean) {
    if (!config || busy || !review || problem) return;
    saving = !check;
    checking = check;
    checkResult = "";
    error = "";

    try {
      const body = submission(config, allProjects, snapshot);

      if (check) {
        checkResult = (await checkConfiguration(body, controller.signal)).message;
      } else {
        onsaved(await saveConfiguration(body));
        open = false;
      }
    } catch (cause) {
      error = configurationError(
        cause,
        check
          ? "Connection check failed. Review the infrastructure, credentials and agent profile, then try again."
          : "Could not save the pool. Check its settings and make sure it has no workers.",
      );
    } finally {
      checking = false;
      saving = false;
    }
  }
</script>

<Dialog
  bind:open
  title={initial ? "Edit worker pool" : "Add worker pool"}
  size="lg"
  stickyHeader
  fullscreen
  dismissible={!saving}
  class={["scroll-pt-16 scroll-pb-36", className]}
  {onexited}
>
  {#if config?.pool?.policy}
    <div class="grid min-w-0 gap-4 text-base/6 sm:text-sm/6">
      <div class="flex items-baseline justify-between gap-2 border-b border-divider pb-2">
        <h3 class="font-semibold outline-none" bind:this={heading} tabindex="-1">{step}</h3>
        <span class="text-sm/5 text-muted tabular-nums">Step {index + 1} of {steps.length}</span>
      </div>
      {#key index}
        <div in:swap>
          {#if step === "Pool access"}
            <PoolAccess
              bind:pool={config.pool}
              bind:allProjects
              editing={!!initial}
              automationSupported={supportsAutomation}
            />
          {:else if step === "Infrastructure"}
            <InfrastructureFields bind:config {original} {storedCredentials} {snapshot} />
          {:else if step === "Worker connection"}
            <ConnectionFields
              {onsaved}
              bind:config
              {snapshot}
              {network}
              {onrefresh}
              onenable={() => void enableNetwork()}
            />
          {:else if step === "Pool policy"}
            <PolicyFields bind:draft={config.pool.policy} hourlyUsd={config.pool.hourlyUsd} />
          {:else if step === "Automation"}
            <AutomationFields
              pool={config.pool}
              bind:policy={config.pool.policy}
              bots={snapshot.automationBots}
              {allProjects}
            />
          {:else}
            <Review
              tailscale={poolUsesTailscale(config, snapshot)}
              {config}
              {allProjects}
              {removingCredentials}
              removeBoatMachine={automaticBoat(original?.pool)}
              bots={snapshot.automationBots}
              workers={snapshot.dockerWorkers}
            />
            {#if !connectionMissing(config)}
              <div class="mt-4 flex flex-wrap items-center gap-2">
                <Button size="sm" disabled={saving || !!problem} loading={checking} onclick={() => void submit(true)}
                  >Check connection</Button
                >
                <p role="status" class="text-sm/5 text-muted">
                  {checkResult ||
                    (automaticBoat(config.pool)
                      ? "Checks Boat limits and the worker release without starting a machine."
                      : "Checks access without starting a worker.")}
                </p>
              </div>
            {/if}
          {/if}
        </div>
      {/key}
    </div>
  {:else if error}
    <PoolError
      title={error}
      detail=""
      retry={() => {
        error = "";
        reload++;
      }}
    />
  {:else}
    <p role="status" class="text-base/6 text-muted sm:text-sm/6">Loading pool settings…</p>
  {/if}
  {#snippet footer()}
    {#if config}
      {#if error}<FieldError message={error} class="mb-2" />{/if}
      {#if (attempted || review || stale || locked) && problem}<FieldError message={problem} class="mb-2" />{/if}
      {#if review && config.pool?.policy?.enabled}
        <PoolSaveWarning id={warningId} standby={config.pool.policy.minReady > 0} class="mb-2" />
      {/if}
      <div class="flex flex-wrap items-center justify-between gap-2">
        <Button disabled={busy} onclick={() => (index ? void move(-1) : (open = false))}
          >{index ? "Back" : "Cancel"}</Button
        >
        {#if review}
          <Button
            variant="primary"
            aria-describedby={config.pool?.policy?.enabled ? warningId : undefined}
            disabled={checking || !!problem}
            loading={saving}
            onclick={() => void submit(false)}>{initial ? "Save changes" : "Add worker pool"}</Button
          >
        {:else}
          <Button variant="primary" disabled={busy || !!stale || locked} onclick={() => void move(1)}>Continue</Button>
        {/if}
      </div>
    {/if}
  {/snippet}
</Dialog>
