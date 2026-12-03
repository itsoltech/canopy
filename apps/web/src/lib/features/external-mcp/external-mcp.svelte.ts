import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { onMount } from "svelte";
import { HttpError, requestJson, type JsonBody } from "#lib/shared/http.ts";
import { decode } from "#lib/shared/wire.ts";
import { useConnectionRequest } from "#lib/features/network/connection-request.svelte.ts";

export type AuthorizationAction = "approve" | "reject" | "revoke";

const pollMs = 4000;

export type ListenerSettings = Pick<
  ui.UpdateExternalMcpRequest,
  "enabled" | "origin" | "port" | "exposure" | "listenHost" | "tailscalePort"
>;

export function useExternalMcp(gatewayScope: string) {
  const endpoint = `/api/mcp-server?gateway=${encodeURIComponent(gatewayScope)}`;
  const controller = new AbortController();

  const read = async (method: "GET" | "PUT" | "POST", body?: JsonBody) =>
    decode(ui.ExternalMcpStatusSchema, await requestJson(method, endpoint, body, 10_000, controller.signal));

  const request = useConnectionRequest(create(ui.ExternalMcpStatusSchema), () => read("GET"));
  let busy = $state(false);

  function refresh() {
    if (!busy && !document.hidden) void request.reload();
  }

  onMount(() => {
    refresh();
    const timer = setInterval(refresh, pollMs);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);

    return () => {
      clearInterval(timer);
      controller.abort();
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  });

  async function change(method: "PUT" | "POST", body: JsonBody): Promise<string> {
    busy = true;

    try {
      request.set(await read(method, body));

      return "";
    } catch (cause) {
      // Re-read after an expired request or an ambiguous write (e.g. a dropped connection).
      void request.reload();

      return cause instanceof HttpError ? cause.message : "The gateway did not respond";
    } finally {
      busy = false;
    }
  }

  return {
    request,
    get busy() {
      return busy;
    },
    update: (settings: ListenerSettings) => change("PUT", settings),
    manage: (action: AuthorizationAction, id: string) => change("POST", { action, id }),
  };
}
