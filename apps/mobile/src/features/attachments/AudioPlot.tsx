import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { View } from "react-native";
import type { WebView, WebViewMessageEvent } from "react-native-webview";
import { base64Decode, base64Encode } from "@bufbuild/protobuf/wire";
import type { ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { SandboxedWebView } from "../visuals/SandboxedWebView";
import bundle from "./audio-plot.generated.json";

const html = [
  '<!doctype html><html lang="en"><head><meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width,initial-scale=1">',
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${bundle.hash}'; base-uri 'none'; form-action 'none'">`,
  `</head><body><script>${bundle.js}</script></body></html>`,
].join("");

/** Decode only. The native timeline releases this WebView as soon as the envelope arrives. */
export default function AudioPlot({
  file,
  onPeaks,
  onFailure,
}: {
  file: ui.Attachment;
  onPeaks: (peaks: Uint8Array) => void;
  onFailure: () => void;
}) {
  const { client } = useSession();
  const web = useRef<WebView<object>>(null);
  const [loaded, setLoaded] = useState(false);

  const transfer = useRef<{ offset: number; pending: boolean; started: boolean; abort: AbortController } | undefined>(
    undefined,
  );

  const size = Number(file.sizeBytes);

  useLayoutEffect(() => {
    const abort = new AbortController();
    transfer.current = { offset: 0, pending: false, started: false, abort };

    return () => abort.abort();
  }, []);

  useEffect(() => {
    const timeout = setTimeout(onFailure, 45_000);

    return () => clearTimeout(timeout);
  }, [onFailure]);

  async function sendNext() {
    const session = transfer.current;

    if (!session || !client || session.pending || !session.started || session.offset >= size) return;
    const signal = session.abort.signal;
    const offset = BigInt(session.offset);
    const limit = Math.min(128 * 1024, size - session.offset);
    session.pending = true;

    try {
      const data = await client.api.getAttachment({ attachmentId: file.id, offset, limit }, { signal });

      if (signal.aborted) return;

      if (
        data.totalSize !== file.sizeBytes ||
        data.offset !== offset ||
        data.data.length !== limit ||
        data.mimeType !== file.mimeType
      ) {
        onFailure();

        return;
      }

      session.offset += limit;
      web.current?.postMessage(`data:${base64Encode(data.data)}`);
    } catch {
      if (!signal.aborted) onFailure();
    } finally {
      session.pending = false;
    }
  }

  function receive(event: WebViewMessageEvent) {
    const value = event.nativeEvent.data;

    const session = transfer.current;

    if (!session || session.abort.signal.aborted) return;

    if (value === "start" && !session.started) {
      session.started = true;
      web.current?.postMessage(`size:${size}`);
    } else if (value === "next") void sendNext();
    else if (value.startsWith("peaks:") && session.offset === size) {
      try {
        const peaks = base64Decode(value.slice(6));

        if (peaks.length && peaks.length <= 2048) onPeaks(peaks);
        else onFailure();
      } catch {
        onFailure();
      }
    } else if (value === "failed") onFailure();
  }

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ position: "absolute", width: 1, height: 1, opacity: 0 }}
    >
      <SandboxedWebView
        ref={web}
        html={html}
        height={1}
        loaded={loaded}
        onLoaded={() => setLoaded(true)}
        onMessage={receive}
        onFailure={onFailure}
      />
    </View>
  );
}
