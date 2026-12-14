import { Code, ConnectError } from "@connectrpc/connect";
import type { ui } from "@canopy/contracts";
import { decodeGraph, graphIssue, isTrigger } from "@canopy/domain/automations";
import { useSession } from "../../state/session";
import { useSharedQuery } from "../../state/queries";
import { useSettingsAction } from "../settings/resource";

function parseItem(item: ui.Automation) {
  try {
    const flow = decodeGraph(item.graphJson);
    const trigger = flow.nodes.map((node) => node.step).find(isTrigger);

    if (trigger && !graphIssue(flow)) return { item, flow, trigger };
  } catch {
    // A newer gateway can return steps this client cannot safely rewrite.
  }

  return { item, flow: undefined, trigger: undefined };
}

export type Workflow = ReturnType<typeof parseItem>;

function describeFailure(cause: unknown) {
  if (cause instanceof ConnectError) {
    if (cause.code === Code.InvalidArgument) return cause.rawMessage;

    if (cause.code === Code.NotFound) return "This workflow no longer exists. Return to Automations.";

    if (cause.code === Code.PermissionDenied) return "Access denied. Reconnect to your gateway.";
  }

  return "Couldn’t confirm the change. Check the workflow and its runs before trying again.";
}

export function useWorkflows() {
  const { client } = useSession();

  const read = useSharedQuery(
    "ListAutomations",
    async (signal) => {
      if (!client) throw new Error("Not paired");

      try {
        return (await client.api.listAutomations({}, { signal, timeoutMs: 40000 })).automations.map(parseItem);
      } catch (cause) {
        if (ConnectError.from(cause).code === Code.Unimplemented) return null;
        throw cause;
      }
    },
    !!client,
    10_000,
  );

  const items = read.data ?? undefined;
  const action = useSettingsAction({ reload: read.reload, error: "", describeFailure });

  const error = read.error
    ? "Couldn’t load workflows. Check your connection and try again."
    : read.data === null
      ? "Update Canopy on your gateway to use workflows."
      : "";

  return { items, error, loading: read.loading, refresh: () => void read.reload().catch(() => {}), action };
}
