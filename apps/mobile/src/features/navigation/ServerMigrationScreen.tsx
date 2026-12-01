import { serverMigrationCopy as copy } from "@canopy/ui/server-migration";
import { useEffect } from "react";
import { BackHandler, Text, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import type { ServerMigrationNotice } from "../../storage/session";
import { Button } from "../../ui/Button";
import { ScreenFrame } from "../../ui/ScreenFrame";
import { ScreenScroll } from "../../ui/ScreenScroll";
import { styles, useColors, useTypography } from "../../ui/theme";

export function ServerMigrationScreen({
  notice,
  busy,
  ackFailed,
  onPress,
}: {
  notice: ServerMigrationNotice | undefined;
  busy: boolean;
  ackFailed: boolean;
  onPress: () => void;
}) {
  const c = useColors();
  const type = useTypography();
  const body = [type.body, { color: c.text }];
  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => true);

    return () => back.remove();
  }, []);

  return (
    <ScreenFrame fullWindow>
      <StatusBar style={c.dark ? "light" : "dark"} />
      <ScreenScroll contentContainerStyle={{ flexGrow: 1, justifyContent: "center", maxWidth: 560 }}>
        <Text accessibilityRole="header" style={[styles.title, { color: c.strong }]}>
          {notice ? copy.title : "Could not check the gateway"}
        </Text>
        {notice ? (
          <>
            <Text style={body}>{copy.summary}</Text>
            <View style={{ gap: 4 }}>
              <Text style={[type.small, { color: c.muted }]}>
                {notice.docker ? copy.dockerDirectoryLabel : copy.directoryLabel}
              </Text>
              <Text selectable style={[type.mono, { color: c.text }]}>
                {notice.databaseDirectory}
              </Text>
            </View>
            {notice.docker ? (
              <>
                <Text style={body}>{copy.dockerWarning}</Text>
                <Text style={body}>{copy.dockerMountCheck}</Text>
                {copy.dockerSteps.map((step, index) => (
                  <Text key={step} style={body}>
                    {index + 1}. {step}
                  </Text>
                ))}
              </>
            ) : (
              <Text style={body}>{copy.backup}</Text>
            )}
            {ackFailed && (
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="assertive"
                style={[type.body, { color: c.danger }]}
              >
                {copy.saveError}
              </Text>
            )}
          </>
        ) : (
          <Text style={body}>Check your connection and try again.</Text>
        )}
        <Button
          variant="primary"
          title={notice ? copy.accept : "Retry"}
          onPress={onPress}
          busy={busy}
          multiline
          reserveTouchTarget
        />
      </ScreenScroll>
    </ScreenFrame>
  );
}
