import { router } from "expo-router";
import { useOverviewThread } from "../../state/overview-threads";
import { Button } from "../../ui/components";

export function ThreadLink({ id, title }: { id?: string; title: string }) {
  const thread = useOverviewThread(id || undefined);

  if (!id || thread?.deletedAt) return null;

  return (
    <Button
      icon="chat-bubble-left-right"
      size="sm"
      reserveTouchTarget
      multiline
      title={title}
      onPress={() => router.push({ pathname: "/thread/[id]", params: { id } })}
    />
  );
}
