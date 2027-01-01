import type { ComponentProps } from "react";
import { useWindowDimensions } from "react-native";
import { Field } from "./components";

/** Let native layout grow the field and scroll the caret at the cap, including restored and pasted text. */
export function AutoGrowingField(props: ComponentProps<typeof Field>) {
  const { height } = useWindowDimensions();
  const maxHeight = Math.min(320, Math.max(112, Math.floor(height * 0.3)));

  return (
    <Field
      {...props}
      multiline
      scrollEnabled
      style={[props.style, { minHeight: 112, maxHeight, textAlignVertical: "top" }]}
    />
  );
}
