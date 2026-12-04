import { create } from "@bufbuild/protobuf";
import { Provider, ui } from "@canopy/contracts";
import { harnessOf, isHarness, providerOf, type Harness } from "@canopy/domain/harnesses";
import { ACP_THREADS_CAPABILITY } from "@canopy/domain/release/protocol";
import { ConfigIds } from "../api/routed-config.ts";
import { fail } from "./agents-context.ts";
import type { LinkedAgents } from "./agents.ts";

const chooseAgent = "Choose an agent from list_agents on the destination worker, for example acp/<instance>.";

type Instance = { harness: Harness; id: string };

/** Unlike a local delegation, a bare profile id has no preferred match from the caller's computer. */
export function destinationInstance(name: string, instances: readonly Instance[]): string {
  const matches = instances.filter((instance) => instance.id === name);

  if (matches.length !== 1)
    return fail(
      matches.length
        ? `“${name}” matches several providers. ${chooseAgent}`
        : `No instance “${name}” on this worker. ${chooseAgent}`,
    );

  return `${matches[0]!.harness}/${name}`;
}

export function explicitLinkedProvider(provider: string | undefined, source: string) {
  if ((!provider && source === "acp") || provider === "acp") return fail(chooseAgent);
}

function linkedProfileIdsSupported(host: LinkedAgents, node: string) {
  const computers = host.gateway.computers;

  return (
    computers?.hello().capabilities.includes(ACP_THREADS_CAPABILITY) &&
    computers.capabilities(node).includes(ACP_THREADS_CAPABILITY)
  );
}

export async function requireLinkedAcpSupport(host: LinkedAgents, node: string, provider: Provider) {
  if (provider === Provider.ACP && !linkedProfileIdsSupported(host, node))
    fail(`${await host.machine(node)} needs an update to run configured ACP agents.`);
}

/** ACP-aware homes exchange shared ids on the agent bus. Older homes expect their own slugs on these calls. */
export async function delegatedInstanceId(
  host: LinkedAgents,
  node: string,
  provider: Provider,
  id: string,
  direction: "toGlobal" | "toLocal",
) {
  const harness = harnessOf(provider);

  if (!harness || !id || id === "native" || provider === Provider.ACP || !linkedProfileIdsSupported(host, node))
    return id;

  return (await ConfigIds.for(host.gateway, node)).instance(harness, id, direction);
}

export async function delegatedSelector(
  host: LinkedAgents,
  node: string,
  selector: string | undefined,
  direction: "toGlobal" | "toLocal",
) {
  const [harness, id, extra] = selector?.trim().toLowerCase().split(/[/:]/) ?? [];

  if (extra !== undefined || id === "" || (id && (!harness || !isHarness(harness)))) return fail(chooseAgent);

  if (!harness || !id) return selector;

  return `${harness}/${await delegatedInstanceId(host, node, providerOf(harness), id, direction)}`;
}

/** Send a concrete destination harness even to older homes, which cannot resolve a bare instance id. */
export async function linkedProvider(
  host: LinkedAgents,
  node: string,
  workspace: string,
  source: string,
  selector: string | undefined,
): Promise<string | undefined> {
  let provider = selector?.trim().toLowerCase();
  explicitLinkedProvider(provider, source);

  if (provider === undefined) return;
  const [harness, instance, extra] = provider.split(/[/:]/);

  if (!harness || instance === "" || extra !== undefined || (instance && !isHarness(harness))) return fail(chooseAgent);

  if (!isHarness(harness)) {
    const overview = await host.ui(
      "GetOverview",
      create(ui.GetOverviewRequestSchema),
      ui.GetOverviewResponseSchema,
      node,
    );

    const target = overview.projects.flatMap((p) => p.workspaces).find((w) => w.id === workspace);
    const worker = overview.workers.find((w) => w.id === target?.workerId);

    if (!worker) return fail("Workspace not found on this computer");

    provider = destinationInstance(
      harness,
      worker.providerInstances.flatMap((entry) => {
        const name = harnessOf(entry.harness);

        return entry.enabled && name ? [{ harness: name, id: entry.id }] : [];
      }),
    );

    if (
      harness !== "native" &&
      !provider.startsWith("acp/") &&
      !linkedProfileIdsSupported(host, node) &&
      (await ConfigIds.carries(host.gateway, node))
    )
      return fail("Use the full provider/instance ID from this older worker’s home computer.");
  } else if (instance) provider = `${harness}/${instance}`;

  await requireLinkedAcpSupport(host, node, providerOf(provider.split("/")[0]));

  return provider;
}
