import type { ui } from "@canopy/contracts";
import { dockerHostMode, dockerHostOptions, selectDockerHost } from "@canopy/domain/pool-editor";
import { Notice } from "../../../ui/components";
import { SettingChoice, SettingsGroup, SettingsRow } from "../../settings/SettingsGroup";
import type { Update } from "./steps";

interface Props {
  config: ui.PoolConfiguration;
  original?: ui.PoolConfiguration;
  snapshot: ui.WorkerPoolsSnapshot;
  update: Update;
}

export function DockerHost({ config, original, snapshot, update }: Props) {
  const mode = dockerHostMode(config);

  const options = snapshot.dockerRemoteUnavailable
    ? dockerHostOptions.filter(({ value }) => value === "gateway" || value === "worker")
    : dockerHostOptions;

  const selected = options.find((option) => option.value === mode);

  return (
    <SettingsGroup>
      <SettingChoice
        compact
        title="Docker host"
        options={options}
        value={selected?.value ?? "Choose a Docker host"}
        description={selected?.description}
        onChange={(value) => update((draft) => selectDockerHost(draft, value, original))}
      />
      {snapshot.dockerRemoteUnavailable && (
        <Notice>
          Windows gateways can’t connect to Docker over SSH or TLS. Choose the gateway or an existing worker.
        </Notice>
      )}
      {mode === "worker" && (
        <DockerWorker
          workers={snapshot.dockerWorkers}
          id={config.settings.workerId}
          onSelect={(id) =>
            update((draft) => {
              draft.settings.workerId = id;
            })
          }
        />
      )}
    </SettingsGroup>
  );
}

function DockerWorker({
  workers,
  id,
  onSelect,
}: {
  workers: ui.PoolDockerWorker[];
  id?: string;
  onSelect: (id: string) => void;
}) {
  if (!workers.length)
    return <SettingsRow title="No eligible workers" description="Add a permanent worker in Settings → Workers." />;

  const selected = workers.find((worker) => worker.id === id);
  const identifier = selected?.name ? selected.id : "";

  const description = selected
    ? selected.online
      ? identifier
      : `${identifier ? identifier + " · " : ""}Offline\nYou can save now and reconnect the worker before use.`
    : id && "Worker unavailable. Choose another worker.";

  return (
    <SettingChoice
      compact
      title="Worker"
      value={id || "Choose a worker"}
      description={description}
      search={workers.length > 6 ? "Find a worker" : undefined}
      options={workers.map((worker) => ({
        value: worker.id,
        label: worker.name || worker.id,
        description: worker.name ? worker.id : undefined,
        badge: worker.online ? "Online" : "Offline",
        wrapLabel: true,
      }))}
      onChange={onSelect}
    />
  );
}
