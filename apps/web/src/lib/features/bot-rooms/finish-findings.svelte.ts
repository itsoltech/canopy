import { getContext, setContext, untrack } from "svelte";
import type { ui } from "@canopy/contracts";
import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
import { finishFindings } from "./api.ts";

export function watchFindings(kind: "project" | "bot", scope: () => string | undefined) {
  const capabilities = useGatewayCapabilities();
  const scopeId = $derived(capabilities?.supportsMethod("ListBotFinishFindings") === false ? undefined : scope());
  let items = $state.raw<ui.BotFinishFinding[]>([]);
  $effect(() => {
    const id = scopeId;
    items = [];

    if (!id) return;
    let active = true;
    let pending = false;

    async function refresh(scopeId: string) {
      if (pending || document.hidden) return;
      pending = true;

      try {
        const findings = await finishFindings(kind, scopeId);

        if (active) items = findings;
      } catch {
        // A missing grant also invalidates previously displayed findings.
        if (active) items = [];
      } finally {
        pending = false;
      }
    }

    const read = () => void refresh(id);
    untrack(read);
    const timer = setInterval(read, 15_000);
    document.addEventListener("visibilitychange", read);

    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", read);
    };
  });

  return () => items;
}

const threadKey = Symbol("thread-finish-findings");

export const provideThreadFindings = (scope: () => string | undefined) =>
  setContext(threadKey, watchFindings("project", scope));

export const useThreadFindings = () => getContext<(() => ui.BotFinishFinding[]) | undefined>(threadKey);
