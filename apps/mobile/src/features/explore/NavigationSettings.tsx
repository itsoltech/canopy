import { useSession } from "../../state/session";
import { useDevicePreferences } from "../settings/device-preferences";
import { SettingToggle, SettingsGroup } from "../settings/SettingsGroup";
import { clearRepeatHistory } from "../threads/repeat-history";
import { useAppearance } from "../../state/appearance";
import { tips } from "@canopy/client-state/discovery/tips";
import { useTips } from "./useTips";

export function useNavigationChange() {
  const { session } = useSession();
  const { setView, viewLoaded } = useDevicePreferences();

  return (change: Parameters<typeof setView>[0]) => {
    if (!viewLoaded) return;

    if (change.repeatSuggestions === false && session) void clearRepeatHistory(session.deviceId);
    setView(change);
  };
}

export function NavigationSettings() {
  const { view, viewLoaded } = useDevicePreferences();
  const change = useNavigationChange();
  const { threadsEnabled } = useAppearance();
  const master = useTips();

  return (
    <>
      <SettingsGroup title="Account">
        <SettingToggle
          title={tips.label}
          description={master.supported ? tips.description : tips.unavailable}
          value={master.tipsEnabled}
          disabled={master.disabled}
          onChange={(enabled) => void master.change(enabled)}
        />
      </SettingsGroup>
      {(threadsEnabled || master.tipsEnabled) && (
        <SettingsGroup
          title="Navigation"
          description="Choose which shortcuts to show on this device. You can still open hidden views from Tools."
        >
          {master.tipsEnabled && (
            <SettingToggle
              title="Explore Canopy"
              value={view.showExplore}
              disabled={!viewLoaded}
              onChange={(showExplore) => change({ showExplore })}
            />
          )}
          {threadsEnabled && (
            <SettingToggle
              title="Today"
              value={view.showTodayView}
              disabled={!viewLoaded}
              onChange={(showTodayView) => change({ showTodayView })}
            />
          )}
          {threadsEnabled && master.tipsEnabled && (
            <>
              <SettingToggle
                title="Task suggestions"
                value={view.taskSuggestions}
                disabled={!viewLoaded}
                onChange={(taskSuggestions) => change({ taskSuggestions })}
                description="Show examples and suggest actions for files and links in new threads."
              />
              <SettingToggle
                title="Suggestions for repeated tasks"
                value={view.repeatSuggestions}
                disabled={!viewLoaded}
                onChange={(repeatSuggestions) => change({ repeatSuggestions })}
                description="Turning this off clears the task patterns Canopy uses on this device to suggest schedules."
              />
            </>
          )}
        </SettingsGroup>
      )}
    </>
  );
}
