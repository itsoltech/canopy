import { useState } from "react";
import { View } from "react-native";
import type { WorkspaceFile } from "@canopy/domain/workspace-file";
import { Button } from "../../ui/Button";
import { TextInput } from "../../ui/TextInput";
import { PickerPopover, usePickerAnchor } from "../../ui/PickerPopover";
import { styles, useColors } from "../../ui/theme";

export function GoToLine({ document, onOpen }: { document: WorkspaceFile; onOpen: () => void }) {
  const anchor = usePickerAnchor();
  const [visible, setVisible] = useState(false);
  const [line, setLine] = useState("");
  const c = useColors();

  function locate() {
    const match = /^(\d+)(?:-(\d+))?$/.exec(line);
    const start = Number(match?.[1]);
    const end = Number(match?.[2] ?? start);

    if (Number.isSafeInteger(start) && start > 0 && end >= start && end <= document.text.split("\n").length) {
      document.locate({ line: start, end, column: 1 });
      setVisible(false);
    }
  }

  return (
    <>
      <Button
        ref={anchor}
        size="sm"
        title="Go to line"
        onPress={() => {
          onOpen();
          setVisible(true);
        }}
      />
      <PickerPopover anchor={anchor} visible={visible} onClose={() => setVisible(false)} title="Go to line">
        <View style={{ paddingHorizontal: 8, paddingBottom: 8, gap: 8 }}>
          <TextInput
            accessibilityLabel="Line or range"
            placeholder="31 or 31-40"
            value={line}
            onChangeText={setLine}
            autoCapitalize="none"
            style={[styles.body, { color: c.text, minHeight: 48 }]}
          />
          <Button title="Go to line" variant="primary" onPress={locate} />
        </View>
      </PickerPopover>
    </>
  );
}
