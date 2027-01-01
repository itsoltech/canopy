<script lang="ts">
  import { changeGateway } from "@canopy/domain/pool-editor";
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import type { NetworkAccessState } from "#lib/features/network/network-access.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";

  let {
    config = $bindable(),
    defaults,
    network,
    onenable,
    class: className,
  }: {
    config: ui.PoolConfiguration;
    defaults: ui.PoolConnectionDefaults | undefined;
    network: NetworkAccessState;
    onenable: () => void;
    class?: ClassValue;
  } = $props();

  const automatic = $derived(
    !!defaults?.gatewayUrl && config.gatewayUrl === defaults.gatewayUrl && config.fingerprint === defaults.fingerprint,
  );

  const canEnable = $derived(!!defaults && network.loaded && !network.error && network.status.state === "off");
</script>

<div class={["grid min-w-0 gap-2", className]}>
  <div>
    <p class="font-medium">Gateway</p>
    {#if config.gatewayUrl}
      <p class="wrap-anywhere select-text">{config.gatewayUrl}</p>
      <p class="text-sm/5 text-muted">Workers need to reach this address from their own network.</p>
    {:else if canEnable && !defaults?.gatewayUrl}
      <p class="text-sm/5 text-muted">Turn on network access so workers can connect to this gateway.</p>
    {:else}
      <p class="text-sm/5 text-muted">No gateway address selected. Choose an HTTPS address that workers can reach.</p>
    {/if}
  </div>
  {#if !config.gatewayUrl && canEnable && !defaults?.gatewayUrl}
    <div><Button size="sm" loading={network.busy} onclick={onenable}>Turn on network access</Button></div>
  {/if}
  {#if defaults?.gatewayUrl && !automatic}
    <div>
      <Button size="sm" onclick={() => changeGateway(config, defaults?.gatewayUrl ?? "", defaults)}
        >Use gateway settings</Button
      >
    </div>
  {/if}
  <Disclosure summaryClass="w-fit text-sm/5 font-medium text-muted hover:text-ink">
    {#snippet summary()}Set address and certificate manually{/snippet}
    <div class="grid min-w-0 gap-4 pt-3">
      <Field label="Gateway address" description="Changing the address or port resets the fingerprint.">
        <Input
          name="gatewayUrl"
          type="url"
          autocomplete="off"
          spellcheck={false}
          placeholder="https://gateway.example.com:7443"
          bind:value={() => config.gatewayUrl, (value) => changeGateway(config, value, defaults)}
        />
      </Field>
      <Field
        label="Certificate fingerprint (SHA-256)"
        optional
        description="For a self-signed certificate, verify the fingerprint with the gateway operator before pasting it."
      >
        <Input
          name="fingerprint"
          autocomplete="off"
          spellcheck={false}
          maxlength={95}
          bind:value={config.fingerprint}
        />
      </Field>
    </div>
  </Disclosure>
</div>
