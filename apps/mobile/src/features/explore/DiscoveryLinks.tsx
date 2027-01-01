import { View } from "react-native";
import { asksForMessageCheck } from "@canopy/client-state/discovery/message-check";
import { useAppearance } from "../../state/appearance";
import { Button } from "../../ui/components";
import { useDevicePreferences } from "../settings/device-preferences";
import { useDiscovery } from "./actions";

export function DiscoveryLinks({ query, projectId }: { query: string; projectId?: string }) {
  const { threadsEnabled, tipsEnabled } = useAppearance();
  const { view } = useDevicePreferences();
  const actions = useDiscovery();
  const project = projectId || undefined;
  const plan = tipsEnabled && threadsEnabled && asksForMessageCheck(query);
  const explore = tipsEnabled && view.showExplore;

  if (query ? !tipsEnabled : !explore && (!threadsEnabled || !view.showTodayView)) return null;

  return (
    <View style={{ flexDirection: "row", paddingHorizontal: 12, columnGap: 22, paddingBottom: 4, flexWrap: "wrap" }}>
      {query ? (
        <Button
          size="sm"
          variant="text"
          icon={plan ? "clock" : "question-mark-circle"}
          title={plan ? "Plan a message check" : "Ask about Canopy"}
          onPress={() => (plan ? actions.plan(query, project) : actions.ask(query, project))}
        />
      ) : (
        <>
          {explore && (
            <Button
              title="Explore Canopy"
              size="sm"
              variant="text"
              icon="light-bulb"
              onPress={() => actions.explore(undefined, project)}
            />
          )}
          {threadsEnabled && view.showTodayView && (
            <Button title="Today" size="sm" variant="text" icon="calendar-days" onPress={actions.today} />
          )}
        </>
      )}
    </View>
  );
}
