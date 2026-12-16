import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from "react";
import { Text, View } from "react-native";
import { Button, Notice } from "../../ui/components";
import { FullScreenViewer } from "../../ui/FullScreenViewer";
import { overlayNested, ROOT_OVERLAY, subscribeOverlays } from "../../ui/overlay-stack";
import { styles, useColors } from "../../ui/theme";
import { useSession } from "../../state/session";
import { BrowserControl, BrowserTrust, browserReturnedMessage, localBrowserId } from "./BrowserControl";
import { useBrowserPaused } from "./browser-lock";

interface Request {
  threadId: string;
  handoffId: string;
  pairing: ReturnType<typeof useSession>["queries"];
  onSettled?: () => void;
  onReturned: () => void;
}

const BrowserContext = createContext<((request: Request) => void) | undefined>(undefined);

function waitingForSheet() {
  return overlayNested(ROOT_OVERLAY);
}

function RequestViewer({ request, onClose }: { request: Request; onClose: () => void }) {
  const waiting = useSyncExternalStore(subscribeOverlays, waitingForSheet);

  const [presented, setPresented] = useState(false);

  if (!waiting && !presented) setPresented(true);

  if (!presented) return null;

  return (
    <FullScreenViewer
      title="Browser control"
      closeLabel="Close preview"
      onClose={onClose}
      supportedOrientations={["portrait", "landscape"]}
    >
      <BrowserControl {...request} startOnOpen onClose={onClose} />
    </FullScreenViewer>
  );
}

// Keep the watch above the virtualized feed and the question that retires during a return.
export function BrowserRequestHost({ children }: { children: ReactNode }) {
  const [request, open] = useState<Request>();
  const { queries } = useSession();

  function close() {
    request?.onSettled?.();
    open(undefined);
  }

  return (
    <BrowserContext value={open}>
      {children}
      {request?.pairing === queries && <RequestViewer key={request.handoffId} request={request} onClose={close} />}
    </BrowserContext>
  );
}

export function BrowserRequest({
  threadId,
  handoffId,
  purpose,
  disabled,
  onOpen,
  onDismiss,
  verify,
  onSettled,
}: {
  verify?: () => Promise<boolean>;
  onSettled?: () => void;
  threadId: string;
  handoffId: string;
  purpose: string;
  disabled: boolean;
  onOpen?: () => void;
  onDismiss?: () => void;
}) {
  const c = useColors();
  const { queries } = useSession();
  const open = useContext(BrowserContext);
  const local = localBrowserId(threadId) && localBrowserId(handoffId);
  const paused = useBrowserPaused(threadId);
  const [returned, setReturned] = useState(false);

  async function review() {
    if (verify && !(await verify())) return;
    onOpen?.();
    open?.({
      threadId,
      handoffId,
      pairing: queries,
      onSettled,
      onReturned: () => setReturned(true),
    });
  }

  return (
    <View style={{ gap: 12 }}>
      <Text style={[styles.body, { color: c.text }]}>{purpose}</Text>
      {returned ? (
        <Notice>{browserReturnedMessage}</Notice>
      ) : !local ? (
        <Notice>Open the request on the computer that runs this thread.</Notice>
      ) : (
        <>
          {!open ? (
            <Notice>Open the thread to take control of the browser.</Notice>
          ) : (
            <>
              {!paused && <BrowserTrust threadId={threadId} />}
              <Button
                title={paused ? "Reopen browser" : "Take control"}
                icon="globe-alt"
                disabled={disabled}
                onPress={() => void review()}
              />
            </>
          )}
          {paused ? (
            <Notice>Closing Preview keeps the agent’s Browser tools paused. Return control when you’re done.</Notice>
          ) : (
            onDismiss && <Button title="Dismiss request" variant="ghost" disabled={disabled} onPress={onDismiss} />
          )}
        </>
      )}
    </View>
  );
}
