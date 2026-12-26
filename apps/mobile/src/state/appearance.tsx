import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Appearance, Platform, useColorScheme } from "react-native";
import { ui } from "@canopy/contracts";
import { enabledModules } from "@canopy/domain";
import { useSession } from "./session";
import { useOverviewEvents } from "./overview-bus";
import { useDevicePreferences } from "../features/settings/device-preferences";
import { deviceSidebarSettings, legacyDeviceView, type DeviceSidebarValues } from "@canopy/client-state/device-view";

/** Settings versions only grow: an older read or event never replaces a newer value. */
function newer(current: ui.UserSettings | undefined, next: ui.UserSettings | undefined) {
  return current && next && next.version < current.version ? current : next;
}

function useUserSettingsSync() {
  const { client } = useSession();
  const [user, setUser] = useState<ui.UserSettings>();
  const [projects, setProjects] = useState<ui.ProjectSettings[]>([]);
  const [limits, setLimits] = useState<ui.AttachmentLimits>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const requests = useRef(0);
  const hydrated = useRef(false);
  const fallbackAbort = useRef<AbortController | undefined>(undefined);

  const loaded = useCallback((r: ui.GetSettingsResponse) => {
    hydrated.current = true;
    fallbackAbort.current?.abort();
    fallbackAbort.current = undefined;
    requests.current++;
    setUser((current) => newer(current, r.user));
    setProjects(r.projects);
    setLimits(r.attachmentLimits);
    setError("");
  }, []);

  const reload = useCallback(
    async (signal?: AbortSignal) => {
      if (!client) return;
      const version = requests.current;

      try {
        const response = await client.api.getSettings({}, { ...(signal && { signal }), timeoutMs: 12_000 });

        if (!signal?.aborted && requests.current === version) loaded(response);
      } catch {
        if (!signal?.aborted && requests.current === version)
          setError("Could not load settings. Check the connection and retry.");
      }
    },
    [client, loaded],
  );

  useEffect(() => {
    hydrated.current = false;

    if (!client) return;
    const controller = new AbortController();
    fallbackAbort.current = controller;

    // WatchOverview delivers mobileSnapshot.settings immediately on modern gateways; fall back only if delayed.
    const timer = setTimeout(() => {
      if (!hydrated.current && !controller.signal.aborted) void reload(controller.signal);
    }, 500);

    return () => {
      clearTimeout(timer);
      controller.abort();

      if (fallbackAbort.current === controller) fallbackAbort.current = undefined;
    };
  }, [client, reload]);

  useOverviewEvents((update: ui.OverviewUpdate) => {
    const change = update.change;

    if (change.case === "userSettings") {
      requests.current++;
      setUser((current) => newer(current, change.value));
    }

    if (change.case === "projectSettings")
      setProjects((rows) => [...rows.filter((r) => r.projectId !== change.value.projectId), change.value]);

    if (change.case !== "mobileSnapshot") return;

    // The snapshot carries settings read after the subscription began: nothing changed in between is missed.
    // An older gateway sends none, so read them once after its snapshot.
    if (change.value.settings) loaded(change.value.settings);
    else void reload();
  });

  const update = useCallback(
    async (patch: Partial<ui.UpdateUserSettingsRequest>) => {
      if (!client || !user || saving) return false;
      requests.current++;
      setSaving(true);
      setError("");

      try {
        const result = await client.api.updateUserSettings({
          ...patch,
          expectedVersion: user.version,
        });

        requests.current++;
        setUser((current) => newer(current, result.settings));

        return true;
      } catch {
        setError("Could not save settings. Settings were refreshed; please try again.");
        void client.api
          .getSettings({})
          .then((r) => setUser((current) => newer(current, r.user)))
          .catch(() => undefined);

        return false;
      } finally {
        setSaving(false);
      }
    },
    [client, user, saving],
  );

  return { user, projects, limits, error, saving, reload, update };
}

function useAppearanceState() {
  const { session, rememberModules, online } = useSession();
  const system = useColorScheme();
  const { user, projects, limits, error, saving, reload, update } = useUserSettingsSync();

  const savedModuleOrder = session?.moduleOrder;

  const modules = useMemo(
    () => enabledModules(user ? user.modules : { enabled: savedModuleOrder?.split(",") ?? [] }),
    [user, savedModuleOrder],
  );

  const moduleOrder = modules.join(",");
  const deviceId = session?.deviceId;

  useEffect(() => {
    if (user && deviceId) void rememberModules(deviceId, moduleOrder).catch(() => {});
  }, [deviceId, moduleOrder, rememberModules, user]);

  const { appearance: deviceAppearance, view, viewLoaded, initializeView, setView } = useDevicePreferences();

  const { loading: appearanceLoading, initialize: initializeAppearance, values: appearance } = deviceAppearance;

  useEffect(() => {
    if (Platform.OS !== "ios" || appearanceLoading) return;
    Appearance.setColorScheme(
      appearance.colorScheme === ui.ColorScheme.DARK
        ? "dark"
        : appearance.colorScheme === ui.ColorScheme.LIGHT
          ? "light"
          : "unspecified",
    );
  }, [appearanceLoading, appearance.colorScheme]);

  useEffect(() => {
    if (user) initializeAppearance(user.appearance);
  }, [initializeAppearance, user]);

  useEffect(() => {
    if (!user || !viewLoaded) return;
    initializeView(legacyDeviceView(user));
  }, [user, viewLoaded, initializeView]);

  const dark =
    appearance.colorScheme === ui.ColorScheme.DARK ||
    (appearance.colorScheme === ui.ColorScheme.SYSTEM && system === "dark");

  const { projectIds, groupByProject, projectOrder, workingSection } = view;
  const userSidebar = user?.sidebar;

  const sidebar = useMemo(
    () =>
      deviceSidebarSettings(userSidebar, {
        projectIds,
        groupByProject,
        projectOrder,
        workingSection,
      }),
    // Only sidebar fields enter deviceSidebarSettings; unrelated view toggles must keep this identity stable.
    [userSidebar, projectIds, groupByProject, projectOrder, workingSection],
  );

  const updateSidebar = useCallback((change: Partial<DeviceSidebarValues>) => setView(change), [setView]);

  const projectDefaults = useCallback(
    (projectId: string) => projects.find((p) => p.projectId === projectId)?.threadDefaults,
    [projects],
  );

  // Once the offline workspace opens, a network change must not unmount its settings or sheets.
  const [startedOffline, setStartedOffline] = useState(!online);

  if (!online && !startedOffline) setStartedOffline(true);
  const modulesReady = Boolean(user || savedModuleOrder || error || startedOffline);

  return useMemo(
    () => ({
      user,
      modules,
      modulesReady,
      tipsEnabled: user?.general?.tipsAndExamples === true,
      threadsEnabled: modules.includes("threads"),
      botsEnabled: modules.includes("bots"),
      sidebar,
      updateSidebar,
      limits,
      /** A project's thread defaults (Settings → Projects), if it has its own. */
      projectDefaults,
      appearance,
      dark,
      error,
      saving,
      reload,
      update,
    }),
    [
      user,
      modules,
      modulesReady,
      sidebar,
      updateSidebar,
      limits,
      projectDefaults,
      appearance,
      dark,
      error,
      saving,
      reload,
      update,
    ],
  );
}

const Context = createContext<ReturnType<typeof useAppearanceState> | null>(null);

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();

  return <AppearanceSession key={session?.deviceId}>{children}</AppearanceSession>;
}

function AppearanceSession({ children }: { children: ReactNode }) {
  return <Context.Provider value={useAppearanceState()}>{children}</Context.Provider>;
}

export function useAppearance() {
  const state = useContext(Context);

  if (!state) throw new Error("Missing AppearanceProvider");

  return state;
}
