import { useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { FixReview, type FixIndex } from "@canopy/client-state/github-fixes";
import type { github } from "@canopy/contracts";
import { Button, Notice } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { useColors, useTypography } from "../../ui/theme";
import { FindingTarget, ReviewFixes } from "./fixes";
import { FixPreview } from "./FixPreview";

export function ReviewFix({ thread }: { thread: github.PullRequestReviewThread }) {
  const index = useContext(ReviewFixes);
  const target = useContext(FindingTarget);

  return (
    <>
      {index && thread.comments[0] && <FixDisclosure index={index} thread={thread} />}
      {target?.prepare && !thread.resolved && (
        <Button
          variant="ghost"
          title="Fix this finding"
          disabled={target.busy}
          onPress={() => target.prepare?.(thread)}
        />
      )}
    </>
  );
}

function FixDisclosure({ index, thread }: { index: FixIndex; thread: github.PullRequestReviewThread }) {
  const c = useColors();
  const type = useTypography();
  const review = useMemo(() => new FixReview(index, thread), [index, thread]);
  const view = useSyncExternalStore(review.subscribe, review.snapshot);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    void review.start();

    return () => review.stop();
  }, [review]);
  useEffect(() => review.open(open), [review, open]);

  return (
    <View style={[styles.root, { borderColor: c.line }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={styles.row}
      >
        <Icon name={open ? "chevron-down" : "chevron-right"} size={16} />
        <Text style={[type.small, { flex: 1, color: c.text }]}>
          {view.saving ? "Saving…" : (view.summary?.label ?? (view.error ? "Fix unavailable" : "Checking for fixes…"))}
        </Text>
        {!!view.summary?.sha && <Text style={[type.mono, { color: c.muted }]}>{view.summary.sha.slice(0, 7)}</Text>}
      </Pressable>
      {open && (
        <>
          {view.summary && <FixPreview review={review} view={view} />}
          {view.busy && <Notice>Loading changes…</Notice>}
          {!!view.error && (
            <>
              <Notice error>{view.error}</Notice>
              <Button size="sm" title="Reload fix" variant="ghost" onPress={() => void review.start()} />
            </>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48 },
});
