import type { ReactNode } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Platform, View } from "react-native";
import { LayoutAnimationConfig } from "react-native-reanimated";
import { CurrentRouteTracker } from "../state/current-route";
import { SessionProvider, useSession } from "../state/session";
import { UsagePingProvider } from "../state/usage-ping";
import { ListSkeleton } from "../ui/Skeleton";
import { AppearanceProvider, useAppearance } from "../state/appearance";
import { OverviewProvider } from "../state/overview";
import { OverviewBusProvider } from "../state/overview-bus";
import { useBotListSync } from "../state/bot-list";
import { LayoutProvider } from "../state/layout";
import { PreferencesProvider } from "../state/preferences";
import { useColors } from "../ui/theme";
import { useReducedMotion } from "../ui/motion";
import { DevicePreferencesProvider } from "../features/settings/device-preferences";
import { HabitReviewNotice } from "../features/settings/HabitReviewNotice";
import { ServerMigrationGate } from "../features/navigation/ServerMigrationGate";
import { InAppAlerts } from "../features/navigation/InAppAlerts";
import { PushProvider } from "../features/notifications/PushProvider";
import { PushTaps } from "../features/notifications/PushTaps";
import { DismissReadPushes } from "../features/notifications/DismissReadPushes";
import { AppIconBadge } from "../features/notifications/AppIconBadge";
import { ConfirmHost } from "../ui/Confirm";
import { OverlayLayer } from "../ui/overlay-stack";
import { ToastHost } from "../ui/Toast";
import { PhoneUpdatesProvider } from "../features/updates/phone";
import { UpdatesProvider } from "../features/updates/state";
import { WhatsNewProvider } from "../features/updates/whats-new";
import { WhatsNewNotice, WhatsNewSheet } from "../features/updates/WhatsNew";
import { KeyboardWindow } from "../ui/KeyboardWindow";
import { ScreenActivity } from "../ui/ScreenActivity";
import { DiscoveryProvider } from "../features/explore/DiscoveryProvider";
import {
  useFonts,
  Inter_400Regular,
  Inter_400Regular_Italic,
  Inter_500Medium,
  Inter_500Medium_Italic,
  Inter_600SemiBold,
  Inter_600SemiBold_Italic,
} from "@expo-google-fonts/inter";

export const unstable_settings = { anchor: "(main)" };

function ScreenLayout({ children }: { children: ReactNode }) {
  return (
    <LayoutAnimationConfig skipEntering skipExiting>
      <ScreenActivity>{children}</ScreenActivity>
    </LayoutAnimationConfig>
  );
}

/** Settings and reports cover the workspace without resizing the thread underneath. */
function Navigation() {
  const c = useColors();
  const reduced = useReducedMotion();
  const { session, ready } = useSession();
  const { modulesReady, threadsEnabled } = useAppearance();
  const statusBarStyle = c.dark ? "light" : "dark";

  if (!ready || (session && !modulesReady)) {
    return (
      <View style={{ flex: 1, backgroundColor: c.background }}>
        <StatusBar style={statusBarStyle} />
        <ListSkeleton />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: c.background }}>
      <StatusBar style={statusBarStyle} />
      <CurrentRouteTracker />
      <Stack
        screenLayout={ScreenLayout}
        screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.background }, statusBarStyle }}
      >
        <Stack.Protected guard={Boolean(session)}>
          <Stack.Screen name="(main)" options={{ animation: "none" }} />
          <Stack.Protected guard={threadsEnabled}>
            <Stack.Screen name="automations" options={{ animation: reduced ? "none" : "default" }} />
            <Stack.Screen name="autoresearch" options={{ animation: reduced ? "none" : "default" }} />
            <Stack.Screen name="workflow" options={{ animation: reduced ? "none" : "default" }} />
          </Stack.Protected>
          <Stack.Screen name="usage" options={{ animation: reduced ? "none" : "default" }} />
          <Stack.Screen name="activity" options={{ animation: reduced ? "none" : "default" }} />
          <Stack.Screen
            name="settings"
            options={{
              animation: reduced ? "none" : Platform.OS === "android" ? "slide_from_bottom" : "default",
            }}
          />
        </Stack.Protected>
        <Stack.Protected guard={!session}>
          <Stack.Screen name="pair" options={{ animation: reduced ? "none" : "default" }} />
        </Stack.Protected>
        <Stack.Screen name="open-source-licenses/index" options={{ animation: reduced ? "none" : "default" }} />
        <Stack.Screen name="open-source-licenses/details" options={{ animation: reduced ? "none" : "default" }} />
      </Stack>
      <PushTaps />
      <DismissReadPushes />
      <InAppAlerts />
      <HabitReviewNotice />
      <WhatsNewSheet />
      <WhatsNewNotice />
      <ConfirmHost />
      <ToastHost key={session?.deviceId ?? "unpaired"} />
    </View>
  );
}

/** Keeps the pairing's shared bot list current for the sidebar, alerts and settings. */
function BotListSync() {
  useBotListSync();

  return null;
}

function SessionUI() {
  const { session } = useSession();

  return (
    <OverviewBusProvider>
      <AppearanceProvider key={session?.deviceId ?? "unpaired"}>
        <DiscoveryProvider>
          <ServerMigrationGate>
            <OverviewProvider>
              <UpdatesProvider key={session?.deviceId ?? "unpaired"}>
                <LayoutProvider>
                  <BotListSync />
                  {Platform.OS === "ios" && <AppIconBadge />}
                  <Navigation />
                </LayoutProvider>
              </UpdatesProvider>
            </OverviewProvider>
          </ServerMigrationGate>
        </DiscoveryProvider>
      </AppearanceProvider>
    </OverviewBusProvider>
  );
}

export default function Layout() {
  const [loaded, error] = useFonts({
    Inter_400Regular,
    Inter_400Regular_Italic,
    Inter_500Medium,
    Inter_500Medium_Italic,
    Inter_600SemiBold,
    Inter_600SemiBold_Italic,
  });

  if (!loaded && !error) return null;

  return (
    <SafeAreaProvider>
      <KeyboardWindow>
        <OverlayLayer.Provider value={ConfirmHost}>
          <PreferencesProvider>
            <SessionProvider>
              <UsagePingProvider>
                <DevicePreferencesProvider>
                  <PushProvider>
                    <WhatsNewProvider>
                      <PhoneUpdatesProvider>
                        <SessionUI />
                      </PhoneUpdatesProvider>
                    </WhatsNewProvider>
                  </PushProvider>
                </DevicePreferencesProvider>
              </UsagePingProvider>
            </SessionProvider>
          </PreferencesProvider>
        </OverlayLayer.Provider>
      </KeyboardWindow>
    </SafeAreaProvider>
  );
}
