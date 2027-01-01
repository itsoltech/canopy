import { Stack } from "expo-router";
import { useAppearance } from "../../state/appearance";
import { useSession } from "../../state/session";
import { useColors } from "../../ui/theme";
import { useLayout } from "../../state/layout";
import { LayoutAnimationConfig } from "react-native-reanimated";
import { useReducedMotion } from "../../ui/motion";
import { ScreenActivity } from "../../ui/ScreenActivity";
import { SidebarLayout } from "./SidebarLayout";

/** Wide windows keep the thread list beside the stack (collapsible); phones navigate list → thread. */
export default function MainNavigation() {
  const { session } = useSession();
  const { wide, sidebarOpen, windowWidth } = useLayout();
  const split = wide && Boolean(session);

  return (
    <SidebarLayout split={split} open={split && sidebarOpen} width={windowWidth}>
      <Screens />
    </SidebarLayout>
  );
}

/** Beside the sidebar screens swap in place: a slide would carry the old screen over the list. */
function Screens() {
  const c = useColors();
  const { wide } = useLayout();
  const reduced = useReducedMotion();
  const { threadsEnabled, botsEnabled } = useAppearance();

  return (
    <Stack
      // A screen's first render and its removal do not animate its rows and notices; later changes do.
      screenLayout={({ children }) => (
        <LayoutAnimationConfig skipEntering skipExiting>
          <ScreenActivity>{children}</ScreenActivity>
        </LayoutAnimationConfig>
      )}
      screenOptions={{
        animation: reduced || wide ? "none" : "default",
        // Screens defaults to full-screen back swipes on iOS 26, competing with wide message content.
        fullScreenGestureEnabled: false,
        headerShown: false,
        headerStyle: { backgroundColor: c.background },
        headerTintColor: c.text,
        contentStyle: { backgroundColor: c.background },
        headerShadowVisible: false,
        statusBarStyle: c.dark ? "light" : "dark",
      }}
    >
      <Stack.Screen name="index" />
      <Stack.Screen name="explore" />
      <Stack.Screen name="setup" />
      <Stack.Protected guard={threadsEnabled}>
        <Stack.Screen name="today" />
        <Stack.Screen
          name="thread/[id]"
          options={({ route }) =>
            route.params && "preparation" in route.params && route.params.preparation === "1"
              ? { animation: "none" }
              : {}
          }
        />
        <Stack.Screen name="thread-starting/[id]" options={{ animation: "none" }} />
        <Stack.Screen name="new-thread" />
        <Stack.Screen name="pull-request/[id]" />
      </Stack.Protected>
      <Stack.Protected guard={botsEnabled}>
        <Stack.Screen name="create-bot" />
        <Stack.Screen name="bot/[id]" />
        <Stack.Screen name="bot-room/[id]" />
        <Stack.Screen name="bot-exchange/[id]" />
      </Stack.Protected>
    </Stack>
  );
}
