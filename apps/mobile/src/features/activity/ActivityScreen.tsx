import { ActivityIndicator, View } from "react-native";
import { Alert, Button, IconButton, ScreenHeader } from "../../ui/components";
import { ScreenFrame } from "../../ui/ScreenFrame";
import { ScreenScroll } from "../../ui/ScreenScroll";
import { useColors } from "../../ui/theme";
import { ActivityReport } from "./ActivityReport";
import { useOwnerActivity } from "./useOwnerActivity";

export function ActivityScreen() {
  const c = useColors();
  const { data, status, reload } = useOwnerActivity();
  const loading = status === "loading";

  return (
    <ScreenFrame
      fullWindow
      header={
        <ScreenHeader
          title="Activity"
          right={
            (loading || data) && (
              <IconButton icon="arrow-path" label="Refresh activity" busy={loading} onPress={reload} />
            )
          }
        />
      }
    >
      <ScreenScroll>
        {loading && !data && (
          <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel="Loading activity"
            accessibilityState={{ busy: true }}
            style={{ padding: 24, alignItems: "center" }}
          >
            <ActivityIndicator color={c.accent} />
          </View>
        )}
        {status === "unavailable" && (
          <View style={{ alignItems: "flex-start", gap: 8 }}>
            <Alert title="Activity unavailable">Update Canopy on your gateway to use this report.</Alert>
            <Button title="Check again" onPress={reload} />
          </View>
        )}
        {status === "error" && (
          <View style={{ alignItems: "flex-start", gap: 8 }}>
            <Alert tone="error" title="Could not load activity">
              Check your connection.
            </Alert>
            <Button title="Try again" onPress={reload} />
          </View>
        )}
        {data && <ActivityReport report={data} />}
      </ScreenScroll>
    </ScreenFrame>
  );
}
