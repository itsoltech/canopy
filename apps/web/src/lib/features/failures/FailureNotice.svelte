<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import FailureDetails from "./FailureDetails.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import { failurePresentation } from "@canopy/client-state/failure-presentation";
  import { usageFailureHeading } from "@canopy/domain/provider-usage";

  let {
    message,
    code = "",
    source = "",
    classification = "",
    authHint = "",
    proxy = false,
    providerHref = "/settings/providers",
    onretry,
    continuation,
    onchangemodel,
    onchangeworker,
    onsignin,
    signingIn = false,
    signInLabel = "Sign in",
    retrying = false,
    retryDisabled = false,
    heading = "Could not finish this turn",
    historical = false,
  }: {
    message: string;
    code?: string | undefined;
    source?: string | undefined;
    classification?: string;
    authHint?: string;
    proxy?: boolean;
    providerHref?: string;
    continuation?: Snippet;
    onretry?: (() => void) | undefined;
    onchangemodel?: (() => void) | undefined;
    onchangeworker?: (() => void) | undefined;
    /** Starts the instance's sign-in here instead of linking to provider settings. */
    onsignin?: (() => void) | undefined;
    signingIn?: boolean;
    signInLabel?: string;
    retrying?: boolean;
    retryDisabled?: boolean;
    heading?: string;
    historical?: boolean;
  } = $props();

  const failure = $derived(failurePresentation(message, code, proxy, classification));

  const explanation = $derived.by(() => {
    // Keep the shared classification and provider-specific guidance. Here we also know which actions are available.
    switch (failure.kind) {
      case "cli_missing":
        return "The worker couldn’t start the agent. Check the installation and the program path in provider settings.";
      case "usage_limit":
        return proxy
          ? "The proxy reported the limit. Check its accounts or wait for the limit to reset."
          : "Check your plan or wait for the limit to reset before retrying.";
      case "network":
        return "Canopy couldn’t reach the provider. Check the connection and any completed work before retrying.";
      case "process_exit":
        return "The agent stopped early. Check what it already did before retrying.";
      case "stream_cut_off":
        return "The reply stopped partway through. Ask for the missing part or choose another model.";
      case "tool_approval":
        return "The agent blocked the tool before you could approve it. Update the worker before retrying.";
      case "internal":
        return "Canopy couldn’t confirm how far the agent got. Check for completed work before repeating the request.";
      case "policy_rejection":
        return "The provider flagged this request under its usage policy. Review the request before sending a new message.";
      default:
        return failure.explanation;
    }
  });
</script>

<div class="grid min-w-0 gap-2 text-base/6 wrap-anywhere sm:text-sm/6">
  <p class="font-medium text-rose-700 dark:text-rose-400">
    {failure.kind === "usage_limit" ? (!proxy && usageFailureHeading(code)) || "Usage limit reached" : heading}
  </p>
  {#if !historical}
    <p class="text-pretty text-zinc-600 dark:text-zinc-400">
      {explanation}
      {#if failure.kind === "auth_required" && !proxy && authHint}{authHint}{/if}
    </p>
    <div class="flex flex-wrap items-center gap-2 empty:hidden">
      {#if failure.kind === "usage_limit"}{@render continuation?.()}{/if}
      {#if failure.model && onchangemodel}<Button size="sm" onclick={onchangemodel}>Change model</Button>{/if}
      {#if failure.kind === "auth_required" && !proxy && onsignin}
        <Button size="sm" variant="ghost" loading={signingIn} onclick={onsignin}>{signInLabel}</Button>
      {:else if failure.settings && !(proxy && (failure.kind === "auth_required" || failure.kind === "usage_limit"))}
        <ButtonLink size="sm" variant="ghost" href={providerHref}
          >{failure.kind === "auth_required" && !proxy ? signInLabel : "Open provider settings"}</ButtonLink
        >
      {/if}
      {#if failure.proxy || (proxy && failure.kind === "usage_limit")}<ButtonLink
          size="sm"
          variant="ghost"
          href="/settings/proxies">Check proxy</ButtonLink
        >{/if}
      {#if failure.kind === "tool_approval"}
        <ButtonLink size="sm" variant="ghost" href="/settings/app-updates#topic-status">Check for updates</ButtonLink>
      {/if}
      {#if onretry && failure.kind !== "policy_rejection"}<Button
          size="sm"
          loading={retrying}
          disabled={retryDisabled}
          onclick={onretry}>Retry</Button
        >{/if}
      {#if onchangeworker}<Button size="sm" variant="ghost" onclick={onchangeworker}>Change worker</Button>{/if}
    </div>
  {/if}
  {#if message || code || source}
    <Disclosure class="min-w-0 text-zinc-500 dark:text-zinc-400">
      {#snippet summary()}Show details{/snippet}
      <FailureDetails {message} {code} {source} class="py-2" />
    </Disclosure>
  {/if}
</div>
