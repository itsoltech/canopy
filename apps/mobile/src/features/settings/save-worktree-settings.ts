import { useSession } from "../../state/session";
import type { SettingsApi } from "./resource";

export function useSaveWorktreeSettings() {
  const { queries } = useSession();

  return async (api: SettingsApi, request: Parameters<SettingsApi["updateWorktreeSettings"]>[0]) => {
    const saved = await api.updateWorktreeSettings(request);

    // Every scope can change the effective settings of an inherited workspace.
    queries.forget((key) => key.startsWith("ListGitRefs:"));

    return saved;
  };
}
