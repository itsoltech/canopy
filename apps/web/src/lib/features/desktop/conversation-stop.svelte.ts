import { getContext, setContext } from "svelte";

export interface ConversationStop {
  label: string;
  run: () => void;
  busy: boolean;
}

interface Controls {
  stop?: ConversationStop;
}

const key = Symbol("conversation-stop");

export function provideConversationStop() {
  const controls = $state<Controls>({});

  return setContext(key, controls);
}

/** When clicks go through the timeline, keep the same guarded stop action on the interactive bar. */
export function useConversationStop(read: () => ConversationStop | undefined) {
  const controls = getContext<Controls | undefined>(key);

  if (!controls) return;
  $effect(() => {
    const stop = read();

    if (!stop) return;
    controls.stop = stop;

    return () => {
      delete controls.stop;
    };
  });
}
