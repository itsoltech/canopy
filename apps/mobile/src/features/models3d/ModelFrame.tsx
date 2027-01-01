import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { View, useWindowDimensions } from "react-native";
import type { WebView, WebViewMessageEvent } from "react-native-webview";
import type { ModelView } from "@canopy/domain/model-view";
import { modelFormat } from "@canopy/domain/thread-files";
import { useSession } from "../../state/session";
import { useAppearance } from "../../state/appearance";
import { useReducedMotion } from "../../ui/motion";
import { themeOf } from "../settings/appearance";
import { SandboxedWebView } from "../visuals/SandboxedWebView";
import { ModelState } from "./ModelState";
import type { PreviewProps } from "./ModelPreview";
import { modelDocument } from "./model-document";
import { transfer } from "./transfer";

export default function ModelFrame(props: PreviewProps) {
  const { appearance, dark } = useAppearance();
  const { fontScale } = useWindowDimensions();
  const reduced = useReducedMotion();
  const theme = themeOf(appearance, dark ? "dark" : "light");
  const source = props.source;
  const format = modelFormat("attachment" in source ? source.attachment.name : source.path);

  const html = useMemo(
    () => modelDocument("model." + format, theme, dark, fontScale, reduced),
    [format, theme, dark, fontScale, reduced],
  );

  return <Frame key={JSON.stringify([format, theme, dark, fontScale, reduced])} {...props} html={html} />;
}

function instruction(view?: ModelView) {
  return view && JSON.stringify({ ...view, path: "./model." + modelFormat(view.path) });
}

function Frame({ source, command, change, html }: PreviewProps & { html: string }) {
  const { client } = useSession();
  const web = useRef<WebView<object>>(null);
  const [loaded, setLoaded] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const reader = useRef<ReturnType<typeof transfer> | undefined>(undefined);

  useLayoutEffect(() => {
    if (!client || failed) return;
    const controller = new AbortController();
    reader.current = transfer(client.api, source, controller.signal, (data) => web.current?.postMessage(data));

    return () => controller.abort();
  }, [source, client, failed]);

  useEffect(() => {
    if (ready || failed) return;
    const timer = setTimeout(() => setFailed(true), 20_000);

    return () => clearTimeout(timer);
  }, [ready, failed]);

  useEffect(() => {
    if (ready && command)
      web.current?.postMessage(
        JSON.stringify({ action: "direct", command: instruction(command), change: instruction(change) }),
      );
  }, [command, change, ready]);

  function message(event: WebViewMessageEvent) {
    const raw = event.nativeEvent.data;

    if (raw === "ready") setReady(true);
    else void reader.current?.(raw);
  }

  if (failed) return <ModelState error="Could not open the 3D viewer. Reload the model or try a smaller file." />;

  return (
    <View style={{ flex: 1 }}>
      {!ready && <ModelState />}
      <SandboxedWebView
        ref={web}
        html={html}
        loaded={loaded}
        onLoaded={() => setLoaded(true)}
        onMessage={message}
        onFailure={() => setFailed(true)}
      />
    </View>
  );
}
