import { useState } from "react";
import { View } from "react-native";
import { Button, Field } from "../../ui/components";
import { Overlay } from "../../ui/Overlay";

const numbers = new Intl.NumberFormat("en");

/** Index the rows in this render. Each jump opens a new scroll window, even beyond native scroll precision. */
export function LayerJump({ count, onJump }: { count: number; onJump: (offset: number) => void }) {
  const [number, setNumber] = useState<string>();
  const row = Number(number);
  const valid = Number.isSafeInteger(row) && row >= 1 && row <= count;

  function jump(index: number) {
    setNumber(undefined);
    onJump(index);
  }

  return (
    <>
      <Button title="Go to layer" size="sm" onPress={() => setNumber("")} />
      <Overlay visible={number !== undefined} label="Go to layer" onClose={() => setNumber(undefined)}>
        <View style={{ padding: 16, gap: 12 }}>
          <Field
            label={`Layer number (1–${numbers.format(count)})`}
            keyboardType="number-pad"
            value={number ?? ""}
            onChangeText={setNumber}
            onSubmitEditing={() => valid && jump(row - 1)}
            autoFocus
          />
          <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: 8 }}>
            <Button title="Go to first" size="sm" onPress={() => jump(0)} />
            <Button title="Go to last" size="sm" onPress={() => jump(count - 1)} />
            <Button title="Go to layer" variant="primary" size="sm" disabled={!valid} onPress={() => jump(row - 1)} />
          </View>
        </View>
      </Overlay>
    </>
  );
}
