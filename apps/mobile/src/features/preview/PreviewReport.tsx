import { type ComponentRef, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import type { WebView, WebViewMessageEvent } from "react-native-webview";
import type { AgentTool } from "@canopy/contracts";
import { MAX_ATTACHMENT_FILE_BYTES } from "@canopy/domain";
import { useAppearance } from "../../state/appearance";
import { Button, IconButton } from "../../ui/Button";
import { Segmented } from "../../ui/Segmented";
import { TextInput } from "../../ui/TextInput";
import { styles, useColors } from "../../ui/theme";
import { SandboxedWebView } from "../visuals/SandboxedWebView";
import type { PreviewReportFrame } from "./preview-session";
import { reportDocument, ReportPng, reportSummary } from "./report-document";

type Tool = "highlight" | "redact";

type Status = "loading" | "empty" | "drawing" | "redacted" | "marked" | "failed";

interface ReportProps {
  report: PreviewReportFrame;
  tool: AgentTool;
  onReport: (png: Uint8Array, text: string) => string | undefined;
  onAdded: () => void;
  onCancel: () => void;
}

function useReportEditor(
  report: PreviewReportFrame,
  web: RefObject<WebView<object> | null>,
  add: (png: Uint8Array) => string | undefined,
) {
  const { limits } = useAppearance();
  const limit = Math.min(Number(limits?.maxFileBytes || MAX_ATTACHMENT_FILE_BYTES), MAX_ATTACHMENT_FILE_BYTES);
  const pending = useRef<ReportPng | undefined>(undefined);
  const active = useRef(false);
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState<Status>("loading");
  const [mode, setMode] = useState<Tool>("highlight");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const html = useMemo(() => reportDocument(report.frame), [report]);

  useLayoutEffect(() => {
    active.current = true;

    return () => {
      active.current = false;
      pending.current = undefined;
    };
  }, []);

  function fail() {
    active.current = false;
    pending.current = undefined;
    setSaving(false);
    setStatus("failed");
    setError("Could not prepare the screenshot. Cancel and capture it again.");
  }

  useEffect(() => {
    if (!saving && status !== "loading") return;
    const timeout = setTimeout(fail, saving ? 45_000 : 15_000);

    return () => clearTimeout(timeout);
  }, [saving, status]);

  function message({ nativeEvent: { data } }: WebViewMessageEvent) {
    if (!active.current || report.controller.signal.aborted) return;

    if (data === "failed") return fail();

    if (data === "start") {
      if (status !== "loading") return fail();
      web.current?.postMessage(report.uri);

      return;
    }

    if (data === "highlight" || data === "redact") {
      setMode(data);

      return;
    }

    if (data === "empty" || data === "marked" || data === "drawing" || data === "redacted") {
      setStatus(data);

      return;
    }

    if (!pending.current) return;

    try {
      if (data === "too-large") setError("The screenshot is too large. Capture a smaller image.");
      else if (data === "busy") setError("Finish the mark and try again.");
      else {
        const png = pending.current.read(data, report.frame);

        if (!png) return;
        pending.current = undefined;
        const problem = add(png);

        if (!problem) {
          active.current = false;

          return;
        }

        setError(problem);
      }

      pending.current = undefined;
      setSaving(false);
      web.current?.postMessage("resume");
    } catch {
      fail();
    }
  }

  function save() {
    if (!active.current || pending.current || status !== "marked" || report.controller.signal.aborted) return;
    pending.current = new ReportPng(limit);
    setSaving(true);
    setError("");
    web.current?.postMessage(`save:${limit}`);
  }

  return {
    loaded,
    html,
    status,
    mode,
    saving,
    error,
    message,
    fail,
    save,
    disabled: saving || status === "loading" || status === "drawing" || status === "failed",
    load: () => setLoaded(true),
    undo: () => web.current?.postMessage("undo"),
    change(next: Tool) {
      web.current?.postMessage(next);
    },
  };
}

export default function PreviewReport({ report, tool, onReport, onCancel, onAdded }: ReportProps) {
  const c = useColors();
  const { width, height } = useWindowDimensions();
  const split = width > height && width >= 530;
  const summary = reportSummary(tool, report.frame);
  const [note, setNote] = useState("");

  const web = useRef<WebView<object>>(null);

  const editor = useReportEditor(report, web, (png) => {
    const problem = onReport(png, note.trim() ? `${summary}\n${note.trim()}` : summary);

    if (!problem) onAdded();

    return problem;
  });

  return (
    <View style={[layout.editor, split && layout.split]}>
      <View style={[layout.canvas, { backgroundColor: c.well }]} pointerEvents={editor.saving ? "none" : "auto"}>
        {editor.status !== "failed" && (
          <SandboxedWebView
            ref={web}
            html={editor.html}
            loaded={editor.loaded}
            onLoaded={editor.load}
            onMessage={editor.message}
            onFailure={editor.fail}
          />
        )}
        {editor.status === "loading" && (
          <ActivityIndicator
            accessibilityLabel="Preparing screenshot…"
            color={c.muted}
            style={StyleSheet.absoluteFill}
          />
        )}
      </View>
      <ReportControls
        editor={editor}
        summary={summary}
        note={note}
        onNote={setNote}
        split={split}
        onCancel={onCancel}
      />
    </View>
  );
}

function ReportControls({
  editor,
  summary,
  note,
  onNote,
  split,
  onCancel,
}: {
  editor: ReturnType<typeof useReportEditor>;
  summary: string;
  note: string;
  onNote: (value: string) => void;
  split: boolean;
  onCancel: () => void;
}) {
  const c = useColors();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [focused, setFocused] = useState(false);

  const hint =
    editor.status === "failed"
      ? ""
      : editor.mode === "highlight"
        ? "Drag around the problem."
        : editor.status === "redacted"
          ? "Choose Highlight to mark the problem."
          : "Drag to hide details permanently.";

  return (
    <ScrollView
      ref={scroll}
      style={split ? layout.sidebar : layout.bottom}
      contentContainerStyle={layout.controls}
      keyboardShouldPersistTaps="handled"
      onLayout={() => {
        if (focused) scroll.current?.scrollToEnd({ animated: false });
      }}
    >
      <Text style={[styles.overlayMeta, { color: c.muted }]}>{summary}</Text>
      <View style={styles.row}>
        <Segmented<Tool>
          wrap
          style={{ flex: 1 }}
          options={[
            { label: "Highlight", value: "highlight", disabled: editor.disabled },
            { label: "Redact", value: "redact", disabled: editor.disabled },
          ]}
          value={editor.mode}
          onChange={editor.change}
        />
        <IconButton
          label="Undo last mark"
          icon="arrow-uturn-left"
          onPress={editor.undo}
          disabled={editor.disabled || editor.status === "empty"}
        />
      </View>
      <Text accessibilityLiveRegion="polite" style={[styles.overlayMeta, { color: c.muted }]}>
        {hint}
      </Text>
      <TextInput
        accessibilityLabel="What went wrong? (optional)"
        placeholder="What went wrong? (optional)"
        placeholderTextColor={c.muted}
        multiline
        maxLength={1000}
        value={note}
        onChangeText={onNote}
        editable={!editor.saving && editor.status !== "failed"}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[styles.input, layout.note, { color: c.text, borderColor: c.line, backgroundColor: c.surface }]}
      />
      {!!editor.error && (
        <Text accessibilityRole="alert" style={[styles.overlay, { color: c.danger }]}>
          {editor.error}
        </Text>
      )}
      <View style={[styles.row, layout.actions]}>
        <Button title="Cancel" variant="ghost" onPress={onCancel} />
        <Button
          title="Add to draft"
          variant="primary"
          onPress={editor.save}
          busy={editor.saving}
          disabled={editor.status !== "marked"}
        />
      </View>
    </ScrollView>
  );
}

const layout = StyleSheet.create({
  editor: { flex: 1, minHeight: 0 },
  split: { flexDirection: "row" },
  canvas: { flex: 1, minHeight: 0, minWidth: 0, padding: 8 },
  controls: { gap: 8, padding: 12 },
  bottom: { flexGrow: 0, maxHeight: "68%" },
  sidebar: { width: "46%", maxWidth: 340, flexGrow: 0 },
  note: { minHeight: 64, maxHeight: 96, textAlignVertical: "top" },
  actions: { flexWrap: "wrap", justifyContent: "flex-end", gap: 8 },
});
