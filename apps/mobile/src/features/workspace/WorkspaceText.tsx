import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ScrollView,
  Text,
  View,
  VirtualizedList,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type VirtualizedListInstance,
} from "react-native";
import type { WorkspaceFile } from "@canopy/domain/workspace-file";
import type { SourceIndex, SourceRow } from "@canopy/syntax/source";
import { isPlainByDefault } from "@canopy/syntax/layout";
import type { SyntaxSpan } from "@canopy/contracts";
import { Button } from "../../ui/Button";
import { useColors, useTypography } from "../../ui/theme";
import { useSourceIndex } from "./useSourceIndex";
import { useFileHighlight } from "./useFileHighlight";
import { syntaxColors } from "./syntax-colors";
import { FileNoticePill } from "./FileNoticePill";

interface WorkspaceTextProps {
  document: WorkspaceFile;
  draft?: string;
  plain?: boolean;
}

const getSourceItem = (data: SourceIndex, item: number) => data.row(item);
const getSourceCount = (data: SourceIndex) => data.rows;
const sourceKey = (_: SourceRow, item: number) => String(item);

function windowStartForRow(index: SourceIndex, row: number) {
  const first = index.row(Math.max(0, Math.min(row, index.rows - 1))).line;

  return Math.floor((first - 1) / 80) * 80 + 1;
}

const SourceLineRow = memo(function SourceLineRow({
  item,
  source,
  spans,
  height,
  highlighted,
  inlineCols,
  colors,
  textColor,
  mutedColor,
  highlightBg,
  mono,
}: {
  item: SourceRow;
  source: string;
  spans: readonly SyntaxSpan[];
  height: number;
  highlighted: boolean;
  inlineCols: number;
  colors: ReturnType<typeof syntaxColors>;
  textColor: string;
  mutedColor: string;
  highlightBg: string;
  mono: ReturnType<typeof useTypography>["mono"];
}) {
  const textNode = (
    <Text selectable numberOfLines={1} style={[mono, { color: textColor }]}>
      {spans.map((span, part) => (
        <Text key={span.from}>
          {source.slice(item.from + (spans[part - 1]?.to ?? 0), item.from + span.from)}
          <Text style={{ color: colors[span.role] }}>{source.slice(item.from + span.from, item.from + span.to)}</Text>
        </Text>
      ))}
      {source.slice(item.from + (spans.at(-1)?.to ?? 0), item.to)}
    </Text>
  );

  // Skip allocating a native HorizontalScrollView for lines that comfortably fit inside the viewport.
  const overflows = item.to - item.from > inlineCols;

  return (
    <View style={{ height, flexDirection: "row", backgroundColor: highlighted ? highlightBg : undefined }}>
      <Text
        accessibilityElementsHidden
        importantForAccessibility="no"
        style={[mono, { color: mutedColor, width: 64, paddingRight: 12, textAlign: "right" }]}
      >
        {item.continued ? "↳" : item.line}
      </Text>
      {overflows ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }}>
          {textNode}
        </ScrollView>
      ) : (
        <View style={{ flex: 1 }}>{textNode}</View>
      )}
    </View>
  );
});

/** Virtual chunks keep original line numbers; a 2 MiB single line remains selectable in full. */
export function WorkspaceText({ document, draft, plain = false }: WorkspaceTextProps) {
  const c = useColors();
  const type = useTypography();
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const source = draft ?? document.text;
  const index = useSourceIndex(source);
  const indexing = index.text !== source;
  const list = useRef<VirtualizedListInstance>(null);
  const savedOffset = useRef(draft === undefined ? document.scroll : 0);
  const restored = useRef(false);
  const viewport = useRef(0);
  const contentHeight = useRef(0);
  const height = Math.max(24, type.mono.lineHeight ?? 24);
  const [viewportWidth, setViewportWidth] = useState(windowWidth);
  const [start, setStart] = useState(() => windowStartForRow(index, Math.floor(document.scroll / height)));
  const [enabled, setEnabled] = useState(false);

  // Known before indexing, so the notice and colours never switch once the full index arrives.
  const large = useMemo(() => isPlainByDefault(source), [source]);
  const [preparing, setPreparing] = useState(false);

  const { tokens, note } = useFileHighlight(document, start, !plain && !indexing && (!large || enabled), draft);
  const colors = useMemo(() => syntaxColors(c), [c]);
  const position = document.position;
  const revision = document.positionRevision;

  // Conservative monospace character width estimate so near-edge lines still get horizontal scrolling.
  const glyphWidth = (type.mono.fontSize ?? 13) * fontScale * 0.68;
  const inlineCols = Math.max(12, Math.floor((viewportWidth - 80) / Math.max(1, glyphWidth)));

  useEffect(() => {
    setEnabled(false);
  }, [source]);

  // Short files index within a frame; only a slow index earns a notice.
  useEffect(() => {
    if (!indexing) return setPreparing(false);
    const timer = setTimeout(() => setPreparing(true), 300);

    return () => clearTimeout(timer);
  }, [indexing]);

  const notice = preparing
    ? "Preparing the file…"
    : note || (large && !plain && !enabled ? "Large files are shown as plain text to keep them responsive." : "");

  const restorePosition = useCallback(() => {
    if (indexing || !viewport.current || !list.current || contentHeight.current + 1 < index.rows * height) return;

    if (position && document.readerPositionRevision !== revision && position.line <= index.lines) {
      const row = index.rowForLine(position.line);
      list.current.scrollToIndex({ index: row, animated: false });
      setStart(windowStartForRow(index, row));
      document.readerPositionRevision = revision;
    } else if (!restored.current) {
      const offset = Math.min(savedOffset.current, Math.max(0, index.rows * height - viewport.current));
      list.current.scrollToOffset({ offset, animated: false });
      setStart(windowStartForRow(index, Math.floor(offset / height)));
    }

    restored.current = true;
  }, [document, height, index, indexing, position, revision]);

  useEffect(restorePosition, [restorePosition]);

  const getItemLayout = useCallback(
    (_: SourceIndex | null | undefined, item: number) => ({ length: height, offset: height * item, index: item }),
    [height],
  );

  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const offset = event.nativeEvent.contentOffset.y;
      const nextStart = windowStartForRow(index, Math.floor(offset / height));
      setStart((prev) => (prev === nextStart ? prev : nextStart));

      if (restored.current && !indexing && draft === undefined) document.scroll = offset;
    },
    [document, draft, height, index, indexing],
  );

  const renderItem = useCallback(
    ({ item }: { item: SourceRow }) => {
      const spans = item.continued ? [] : (tokens.get(item.line)?.spans ?? []);
      const highlighted = Boolean(position && item.line >= position.line && item.line <= position.end);

      return (
        <SourceLineRow
          item={item}
          source={source}
          spans={spans}
          height={height}
          highlighted={highlighted}
          inlineCols={inlineCols}
          colors={colors}
          textColor={c.text}
          mutedColor={c.muted}
          highlightBg={c.recess}
          mono={type.mono}
        />
      );
    },
    [c.muted, c.recess, c.text, colors, height, inlineCols, position, source, tokens, type.mono],
  );

  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <VirtualizedList
        ref={list}
        data={index}
        getItem={getSourceItem}
        getItemCount={getSourceCount}
        keyExtractor={sourceKey}
        initialNumToRender={32}
        maxToRenderPerBatch={16}
        windowSize={2}
        getItemLayout={getItemLayout}
        onLayout={(event) => {
          viewport.current = event.nativeEvent.layout.height;
          setViewportWidth(event.nativeEvent.layout.width);
          restorePosition();
        }}
        onContentSizeChange={(_width, content) => {
          contentHeight.current = content;
          restorePosition();
        }}
        onScroll={onScroll}
        scrollEventThrottle={100}
        renderItem={renderItem}
      />
      {!!notice && (
        <FileNoticePill text={notice}>
          {large && !plain && !enabled && !preparing && !note && (
            <Button title="Enable highlighting" size="sm" onPress={() => setEnabled(true)} />
          )}
        </FileNoticePill>
      )}
    </View>
  );
}
