import { useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import * as Linking from "expo-linking";
import { safeHref } from "@canopy/domain/markdown";
import { fixControls, type FixReview, type FixView } from "@canopy/client-state/github-fixes";
import { Button, Notice } from "../../ui/components";
import { PickerSheet, SelectField, type PickerOption } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { useColors, useTypography } from "../../ui/theme";
import { diffRows } from "../../ui/diff-lines";
import { ReviewDiffLines } from "./ReviewDiffLines";

function FixField({
  label,
  options,
  value,
  disabled,
  select,
}: {
  label: string;
  options: PickerOption<string>[];
  value: string | undefined;
  disabled: boolean;
  select: (key: string) => void;
}) {
  const [visible, setVisible] = useState(false);
  const anchor = usePickerAnchor();

  return (
    <>
      <SelectField
        ref={anchor}
        label={label}
        compact
        value={options.find((o) => o.value === value)?.label ?? "Choose…"}
        disabled={disabled}
        onPress={() => setVisible(true)}
        expanded={visible}
      />
      <PickerSheet
        anchor={anchor}
        title={label}
        visible={visible}
        value={value ?? ""}
        sections={[{ options }]}
        onClose={() => setVisible(false)}
        onSelect={(key) => {
          setVisible(false);
          select(key);
        }}
      />
    </>
  );
}

function FixCode({ patch }: { patch: string }) {
  const rows = useMemo(() => diffRows(patch, false), [patch]);
  const [start, setStart] = useState(0);
  const digits = rows.reduce((max, row) => Math.max(max, row.left?.left ?? 0, row.right?.right ?? 0), 0);

  return (
    <>
      <ReviewDiffLines
        rows={rows.slice(start, start + 40)}
        lineDigits={String(digits).length}
        onSelect={undefined}
        selection={undefined}
      />
      {start > 0 && (
        <Button title="Show previous lines" size="sm" variant="ghost" onPress={() => setStart(start - 40)} />
      )}
      {start + 40 < rows.length && (
        <Button title="Show next lines" size="sm" variant="ghost" onPress={() => setStart(start + 40)} />
      )}
    </>
  );
}

export function FixPreview({ review, view }: { review: FixReview; view: FixView }) {
  const c = useColors();
  const type = useTypography();
  const fields = useMemo(() => fixControls(review, view), [review, view]);
  const disabled = view.busy || view.saving;
  const discussion = safeHref(review.thread.comments[0]?.url ?? "");
  const source = safeHref(fields.diff || view.file?.url || "");

  return (
    <View style={styles.body}>
      {!!fields.notice && <Notice>{fields.notice}</Notice>}
      {view.partial && <Notice>GitHub may have more commits. Check the full PR on GitHub.</Notice>}
      {fields.other && (
        <Button
          title={`Review proposal ${fields.other.sha.slice(0, 7)}`}
          size="sm"
          variant="ghost"
          disabled={disabled}
          onPress={() => fields.other && void review.chooseCommit(fields.other.sha)}
        />
      )}
      {view.commits.length ? (
        <FixField
          label="Commit"
          options={fields.commits}
          value={view.commit?.sha}
          disabled={disabled}
          select={(sha) => void review.chooseCommit(sha)}
        />
      ) : (
        <Notice>No commits available</Notice>
      )}
      {!!view.files.length && (
        <FixField
          label="File"
          options={fields.files}
          value={view.file?.path}
          disabled={disabled}
          select={(path) => void review.chooseFile(path)}
        />
      )}
      {view.cursor && view.commit ? (
        <Button
          title="Load more files"
          size="sm"
          variant="ghost"
          disabled={disabled}
          onPress={() => view.commit && void review.chooseCommit(view.commit.sha, true)}
        />
      ) : null}
      {view.hunks.length > 1 && (
        <FixField
          label="Diff hunk"
          options={fields.hunks}
          value={view.hunk?.key}
          disabled={disabled}
          select={(key) => review.chooseHunk(key)}
        />
      )}
      {!!view.detail && <Notice>{view.detail}</Notice>}
      {view.hunk && (
        <>
          <Text style={[type.meta, { color: c.muted }]}>Changes from the first parent</Text>
          <FixCode key={view.hunk.key} patch={view.hunk.patch} />
        </>
      )}
      {!!(view.hunk || fields.remove) && (
        <>
          <Text style={[type.meta, { color: c.muted }]}>
            Your decision stays on this device. It doesn’t change the GitHub discussion.
          </Text>
          <View style={styles.actions}>
            {view.hunk && fields.confirm && (
              <Button title="Confirm fix" size="sm" disabled={disabled} onPress={() => void review.save("confirmed")} />
            )}
            {view.hunk && !!fields.change && (
              <Button
                title={fields.change}
                size="sm"
                variant="ghost"
                disabled={disabled}
                onPress={() => void review.save("linked")}
              />
            )}
            {!!fields.remove && (
              <Button
                title={fields.remove}
                size="sm"
                variant="ghost"
                disabled={disabled}
                onPress={() => void review.save("dismissed")}
              />
            )}
          </View>
        </>
      )}
      <View style={styles.actions}>
        {!!source && (
          <Button
            title={fields.diff ? "Open diff on GitHub" : "Open file on GitHub"}
            size="sm"
            variant="ghost"
            onPress={() => void Linking.openURL(source)}
          />
        )}
        {!!discussion && (
          <Button title="Open discussion" size="sm" variant="ghost" onPress={() => void Linking.openURL(discussion)} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 12 },
  actions: { flexDirection: "row", gap: 12, flexWrap: "wrap" },
});
