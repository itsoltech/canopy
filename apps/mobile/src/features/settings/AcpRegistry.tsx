import { useEffect, useRef, useState } from "react";
import type { AcpRegistryAgent, ui } from "@canopy/contracts";
import { canInstallAcp, type AcpCommand } from "@canopy/ui/acp-agent";
import { useSession } from "../../state/session";
import { Button, Field, Notice } from "../../ui/components";
import { SettingsDisclosure } from "./SettingsDisclosure";
import { SettingChoice, SettingsGroup } from "./SettingsGroup";

interface RegistryProps {
  workers: readonly ui.Worker[];
  scope: string;
  onInstalled: (command: AcpCommand) => void;
}

function useRegistry({ workers, scope, onInstalled }: RegistryProps) {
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
      const response = await client.api.listAcpRegistryAgents(
        { workerId, query },
        { timeoutMs: 45_000, signal: controller.signal },
      );

      if (!controller.signal.aborted) setResults(response.agents);
    } catch (cause) {
      if (!controller.signal.aborted) setDetail(cause instanceof Error ? cause.message : "");

      if (!controller.signal.aborted)
        setFailure("Could not search the registry. Check the worker’s connection and try again.");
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
          name: agent.name,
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

  if (!eligible.length) return <Notice>Connect one of your workers with ACP support to search the registry.</Notice>;

  return (
    <SettingsGroup title="ACP registry">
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
      <Field
        label="Search registry"
        value={query}
        onChangeText={(text) => {
          setQuery(text);
          clear();
        }}
        placeholder="Agent name"
        editable={!busy}
      />
      <Button title="Search" disabled={!worker || !!busy} busy={busy === "search"} onPress={() => void search()} />
      {results?.length ? (
        <SettingChoice
          title="Agent"
          value={selected}
          options={[
            { value: "", label: "Choose an agent" },
            ...results.map((a) => ({ value: a.id, label: a.name, badge: a.version, description: a.description })),
          ]}
          onChange={setSelected}
          disabled={!!busy}
        />
      ) : results ? (
        <Notice>No agents found. Try another name.</Notice>
      ) : null}
      {agent && worker && (
        <>
          <Notice>
            Installs {agent.name} {agent.version} on {worker.name}.
          </Notice>
          <Button title="Install agent" disabled={!!busy} busy={busy === "install"} onPress={() => void install()} />
        </>
      )}
      {!!failure && <Notice error>{failure}</Notice>}
      {!!failure && !!detail && (
        <SettingsDisclosure title="Show details">
          <Notice>{detail}</Notice>
        </SettingsDisclosure>
      )}
    </SettingsGroup>
  );
}
