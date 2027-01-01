import { useIsFocused } from "expo-router";
import { useEffect, useState } from "react";
import { useSession } from "../../../state/session";
import { researchFailure, useResearchPlans } from "../resource";
import type { ResearchDraft, Turn } from "./drafts";

// Only a visible screen reads the result. Losing focus cancels reads, never delivery.
export function useProposal(session: ResearchDraft, turn?: Turn, list = false) {
  const plans = useResearchPlans();
  const { active, online } = useSession();
  const focused = useIsFocused();
  const [failure, setFailure] = useState<{ turn: Turn; message: string }>();
  const [attempt, retry] = useState(0);

  useEffect(() => {
    if (!turn || turn.reply.status !== "running" || !active || !focused || !online) return;
    const controller = new AbortController();
    let delay = list ? 5000 : 1500;
    let timer: ReturnType<typeof setTimeout>;

    const poll = async () => {
      try {
        const reply = await plans.proposal(turn.id, turn.reply.threadId, controller.signal);

        if (controller.signal.aborted) return;
        setFailure(undefined);

        if (reply.status === "running") {
          delay = Math.min(delay * 1.5, list ? 30000 : 6000);
          timer = setTimeout(() => void poll(), delay);
        } else session.receive(turn, reply);
      } catch (cause) {
        if (!controller.signal.aborted)
          setFailure({
            turn,
            message: researchFailure(cause, "Couldn’t load the reply. Check your connection and try again."),
          });
      }
    };

    timer = setTimeout(() => void poll(), list ? 0 : 1500);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [active, attempt, focused, list, online, plans, session, turn]);

  return {
    error: failure && failure.turn === turn ? failure.message : "",
    retry: () => {
      setFailure(undefined);
      retry((count) => count + 1);
    },
  };
}
