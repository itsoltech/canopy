import { router, useLocalSearchParams } from "expo-router";
import { findTask } from "@canopy/client-state/discovery/catalog";
import type { TaskConnector } from "@canopy/client-state/discovery/task-access";
import { Button } from "../../ui/components";

/** The original request and project stay on the Explore screen beneath Settings. */
export function useSetupTask(): { id: string; title: string; connector?: TaskConnector } | undefined {
  const { fromTask } = useLocalSearchParams<{ fromTask?: string }>();

  if (!fromTask || Array.isArray(fromTask)) return;

  if (fromTask === "message-check") return { id: fromTask, title: "Plan a message check" };

  return findTask(fromTask);
}

export function BackToTask() {
  const task = useSetupTask();

  if (!task || !router.canGoBack()) return null;

  return (
    <Button
      title={`Back to “${task.title}”`}
      variant="text"
      multiline
      icon="arrow-left"
      onPress={() => router.back()}
    />
  );
}
