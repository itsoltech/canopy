import { useEffect, useRef, useState } from "react";
import { Provider, type AcpRegistryAgent, type ui } from "@canopy/contracts";
import type { AcpAgentPreset } from "@canopy/domain/acp-agents";
import { cliVersion } from "@canopy/domain/release/cli-updates";
import { ProviderIcon } from "../../ui/ProviderIcon";
import { canInstallAcp, registryAgentsForPreset, type AcpCommand } from "@canopy/ui/acp-agent";
import { useSession } from "../../state/session";
import { Button, Field, Notice } from "../../ui/components";
import { CliProblem } from "./CliProblem";
import { SettingChoice, SettingsGroup } from "./SettingsGroup";

interface RegistryProps {
  workers: readonly ui.Worker[];
  scope: string;
  preset?: AcpAgentPreset | undefined;
  onInstalled: (command: AcpCommand) => void;
}

function useRegistry({ workers, scope, preset, onInstalled }: RegistryProps) {
  const { client } = useSession();
  const eligible = workers.filter(canInstallAcp);

  const [workerId, setWorker] = useState(
    () => eligible.find((w) => w.id === scope)?.id ?? (eligible.length === 1 ? eligible[0]!.id : ""),
  );

  const worker = eligible.find((w) => w.id === workerId);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<AcpRegistryAgent[]>();
  const [selected, setSelected] = useState("");
  const agent = results?.find((row) => row.id === selected);
  const [busy, setBusy] = useState<"search" | "install">();
  const [failure, setFailure] = useState("");
  const [detail, setDetail] = useState("");
  const pending = useRef<AbortController | undefined>(undefined);

  useEffect(() => () => pending.current?.abort(), []);

  function clear() {
    setResults(undefined);
    setSelected("");
    setFailure("");
  }

  async function search() {
    if (!client || !worker || pending.current) return;
    clear();
    const controller = new AbortController();
    pending.current = controller;
    setBusy("search");

    try {
      const list = async (query: string) =>
        (await client.api.listAcpRegistryAgents({ workerId, query }, { timeoutMs: 45_000, signal: controller.signal }))
          .agents;

      const rows = preset ? await registryAgentsForPreset(preset.registryIds, list) : await list(query);

      if (!controller.signal.aborted) {
        setResults(rows);

        if (preset) setSelected(rows[0]?.id ?? "");
      }
    } catch (cause) {
      if (!controller.signal.aborted) setDetail(cause instanceof Error ? cause.message : "");

      if (!controller.signal.aborted)
        setFailure("Could not look up available agents. Check the worker’s connection and try again.");
    } finally {
      pending.current = undefined;

      if (!controller.signal.aborted) setBusy(undefined);
    }
  }

  async function install() {
    if (!client || !worker || !agent || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy("install");
    setFailure("");

    try {
      const result = await client.api.installAcpRegistryAgent(
        { workerId, agentId: agent.id, version: agent.version },
        { timeoutMs: 620_000, signal: controller.signal },
      );

      if (!controller.signal.aborted)
        onInstalled({
          id: agent.id,
          name: preset?.name ?? agent.name,
          command: result.executablePath,
          args: result.launchArgs,
          env: result.env,
          workerId,
        });
    } catch (cause) {
      if (!controller.signal.aborted) setDetail(cause instanceof Error ? cause.message : "");

      if (!controller.signal.aborted) setFailure("Could not install this agent. Try again or choose another agent.");
    } finally {
      pending.current = undefined;

      if (!controller.signal.aborted) setBusy(undefined);
    }
  }

  return {
    eligible,
    worker,
    setWorker,
    agent,
    query,
    setQuery,
    results,
    selected,
    setSelected,
    detail,
    failure,
    busy,
    clear,
    search,
    install,
  };
}

export function AcpRegistry(props: RegistryProps) {
  const {
    eligible,
    worker,
    setWorker,
    agent,
    query,
    setQuery,
    results,
    selected,
    setSelected,
    detail,
    failure,
    busy,
    clear,
    search,
    install,
  } = useRegistry(props);

  if (!eligible.length)
    return <Notice>Connect one of your workers with ACP support to browse available agents.</Notice>;

  return (
    <SettingsGroup title="Available agents">
      <SettingChoice
        title="Install on worker"
        value={worker?.id ?? ""}
        options={[{ value: "", label: "Choose a worker" }, ...eligible.map((w) => ({ value: w.id, label: w.name }))]}
        disabled={!!busy}
        onChange={(id) => {
          setWorker(id);
          clear();
        }}
      />
      {!props.preset && (
        <Field
          label="Search agents"
          value={query}
          onChangeText={(text) => {
            setQuery(text);
            clear();
          }}
          placeholder="Agent name"
          editable={!busy}
        />
      )}
      <Button
        title={props.preset ? "Check availability" : "Search"}
        disabled={!worker || !!busy}
        busy={busy === "search"}
        onPress={() => void search()}
      />
      {results?.length ? (
        !props.preset && (
          <SettingChoice
            title="Agent"
            value={selected}
            options={[
              { value: "", label: "Choose an agent" },
              ...results.map((a) => ({
                value: a.id,
                label: a.name,
                badge: cliVersion(a.id, a.version),
                description: a.description,
                leading: <ProviderIcon provider={Provider.ACP} agentId={a.id} size={18} />,
              })),
            ]}
            onChange={setSelected}
            disabled={!!busy}
          />
        )
      ) : results ? (
        <Notice>
          {props.preset
            ? "No version available for this worker. Use a command already installed here."
            : "No agents found. Try another name."}
        </Notice>
      ) : null}
      {agent && worker && (
        <>
          <Notice>
            Installs {cliVersion(agent.id, agent.version, props.preset?.name ?? agent.name)} on {worker.name}.
          </Notice>
          <Button title="Install agent" disabled={!!busy} busy={busy === "install"} onPress={() => void install()} />
        </>
      )}
      <CliProblem message={failure} detail={detail} visible={!!failure} />
    </SettingsGroup>
  );
}
