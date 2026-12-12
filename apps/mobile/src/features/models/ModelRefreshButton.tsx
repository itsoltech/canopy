import { useState } from "react";
import { Alert } from "react-native";
import type { ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { IconButton } from "../../ui/Button";
import type { ModelSection } from "./catalog";

export function ModelRefreshButton({ worker, section }: { worker: ui.Worker; section: ModelSection | undefined }) {
  const { client, modelCatalog } = useSession();
  const [busy, setBusy] = useState(false);

  async function refresh() {
    if (!client || busy || !worker.online) return;
    setBusy(true);
    const before = modelCatalog.peek(worker.id);
    const scope = section ? { provider: section.provider, profileId: section.profileId || "native" } : undefined;

    try {
      const result = await client.api.listModels(
        { workerId: worker.id, refresh: true, ...scope },
        { timeoutMs: 100_000 },
      );

      const catalog = result.workers.find((w) => w.workerId === worker.id);

      const profiles = catalog?.profiles.filter(
        (p) => !scope || (p.provider === scope.provider && (p.profileId || "native") === scope.profileId),
      );

      // A stream update may already have delivered a newer catalog.
      if (catalog && modelCatalog.peek(worker.id) === before) modelCatalog.apply(catalog);

      if (!profiles?.length || profiles.some((p) => p.detail)) {
        Alert.alert("Could not refresh all models", "Check the provider connection and retry.");
      }
    } catch {
      Alert.alert("Could not refresh models", "Check the worker connection and retry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <IconButton
      icon="arrow-path"
      label={section ? "Refresh models" : "Refresh worker models"}
      disabled={!worker.online || !client}
      busy={busy}
      onPress={() => void refresh()}
    />
  );
}
