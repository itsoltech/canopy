import { useEffect, useLayoutEffect } from "react";
import { Redirect, router, useIsFocused, useLocalSearchParams, usePathname } from "expo-router";
import { useSession } from "../../state/session";
import { ChatScreenFrame } from "../navigation/ChatScreenFrame";
import { ScreenScroll } from "../../ui/ScreenScroll";
import { Button, EmptyState } from "../../ui/components";
import { useOverview } from "../../state/overview";
import { ThreadHeaderBar } from "../threads/ThreadHeaderBar";
import { PreparationConversation } from "./PreparationConversation";
import { openVoiceThread } from "../voice/new-thread-voice";
import { useThreadCreation } from "./useThreadCreation";

export function ThreadStartingScreen({ id }: { id: string }) {
  const { session, threadCreations } = useSession();
  const { discovery } = useLocalSearchParams<{ discovery?: string }>();
  const focused = useIsFocused();
  const pathname = usePathname();
  const job = useThreadCreation(id);
  const { projects } = useOverview();
  const threadId = job?.threadId;

  useLayoutEffect(() => {
    threadCreations?.restore(id);
  }, [id, threadCreations]);

  useEffect(() => {
    if (session && focused && pathname === `/thread-starting/${id}` && threadId) {
      openVoiceThread(job);
      router.replace({
        pathname: "/thread/[id]",
        params: { id: threadId, preparation: "1", ...(discovery && { discovery }) },
      });
    }
  }, [session, focused, pathname, id, threadId, job, discovery]);

  if (!session) return <Redirect href="/pair" />;

  return (
    <ChatScreenFrame
      blurContent={false}
      header={
        <ThreadHeaderBar
          project={projects.find((project) => project.id === job?.request.projectId)}
          preparingTitle="New thread"
          syncing={false}
        />
      }
    >
      {job ? (
        <PreparationConversation job={job} />
      ) : (
        <ScreenScroll>
          <EmptyState
            title="Thread preparation unavailable"
            description="Open a new thread to recover a saved draft."
            action={<Button title="Open new thread" onPress={() => router.replace("/new-thread")} />}
          />
        </ScreenScroll>
      )}
    </ChatScreenFrame>
  );
}
