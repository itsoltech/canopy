import { Checkbox } from "../../ui/Checkbox";
import { useDevicePreferences } from "../settings/device-preferences";

export function ResearchThreadFilter() {
  const device = useDevicePreferences();

  return (
    <Checkbox
      label="Include research threads"
      checked={device.view.includeAutoresearch}
      onChange={(includeAutoresearch) => device.setView({ includeAutoresearch })}
    />
  );
}
