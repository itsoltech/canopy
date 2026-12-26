<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { Provider, ProviderProfileKind } from "@canopy/contracts";
  import { botFailureNotice } from "@canopy/client-state/failure-presentation";
  import { harnessName } from "@canopy/domain/harnesses";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import FailureNotice from "#lib/features/failures/FailureNotice.svelte";
  import { botList } from "../bot-list.svelte.ts";
  import type { ChatErrorView, ParticipantView } from "@canopy/domain/bot-chat";

  let {
    error,
    sender,
    retrying = false,
    onretry,
    onchangemodel,
    onchangeworker,
    class: className,
  }: {
    error: ChatErrorView;
    sender: ParticipantView | undefined;
    retrying?: boolean;
    onretry?: (() => void) | undefined;
    onchangemodel?: (() => void) | undefined;
    onchangeworker?: (() => void) | undefined;
    class?: ClassValue;
  } = $props();

  const notice = $derived(botFailureNotice(error, sender?.name));
  const config = $derived(botList.list.find((bot) => bot.id === error.botId)?.configuration);
  const overview = useOverview();
  const worker = $derived(overview.worker(config?.workerId ?? ""));

  const instance = $derived(
    worker?.providerInstances.find((i) => i.harness === config?.provider && i.id === config.providerInstance),
  );

  const proxy = $derived(instance?.kind === ProviderProfileKind.CLIPROXYAPI);

  const providerHref = $derived(
    config
      ? `/settings/providers?instance=${Provider[config.provider]}:${encodeURIComponent(config.providerInstance)}${config.workerId ? `&worker=${encodeURIComponent(config.workerId)}` : ""}`
      : "/settings/providers",
  );
</script>

<div class={["min-w-0 pl-9 wrap-anywhere", className]}>
  <FailureNotice
    heading={notice.heading}
    classification={notice.classification}
    message={error.detail}
    code={error.code}
    source={error.source}
    {proxy}
    signInLabel="Open provider settings"
    authHint={`Sign in to ${config ? harnessName(config.provider) : "the provider"} on ${worker?.name ? `“${worker.name}”` : "the bot’s worker"} before retrying.`}
    {providerHref}
    {retrying}
    onretry={notice.showActions && error.retryable ? onretry : undefined}
    onchangemodel={notice.showActions ? onchangemodel : undefined}
    onchangeworker={notice.showActions ? onchangeworker : undefined}
  />
</div>
