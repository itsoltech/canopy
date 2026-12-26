import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type ComponentRef,
  type ReactNode,
  type RefObject,
} from "react";
import { View, type ScrollView, StyleSheet, useWindowDimensions } from "react-native";
import { Field, Notice } from "../../../ui/components";
import { useContentInsets } from "../../../ui/ScreenFrame";
import type { Issue, NumericField, RunDraft } from "./config";

type Target = ComponentRef<typeof View>;

export interface Controls {
  draft: RunDraft;
  change: (patch: Partial<RunDraft>) => void;
  busy: boolean;
}

export const Validation = createContext<{ issue?: Issue; target: RefObject<Target | null> } | null>(null);

export function useValidation(attempt: number, issue?: Issue) {
  const view = useRef<ComponentRef<typeof ScrollView>>(null);
  const inner = useRef<Target>(null);
  const target = useRef<Target>(null);
  const { top } = useContentInsets();

  // Reveal the first invalid field on submission, never move the form while the user is typing.
  useLayoutEffect(() => {
    const content = inner.current;

    if (!attempt || !content) return;
    target.current?.measureLayout(content, (_x, y) => {
      view.current?.scrollTo({ y: Math.max(0, y - top - 16), animated: false });
    });
  }, [attempt, top]);

  return {
    scroll: { scrollViewRef: view, innerViewRef: inner },
    validation: { target, issue: attempt ? issue : undefined },
  };
}

export function RunField({
  field,
  warning,
  children,
}: {
  field: keyof RunDraft;
  warning?: string;
  children: ReactNode;
}) {
  const validation = useContext(Validation);
  const active = validation?.issue?.field === field;
  const message = active ? validation.issue?.message : warning;
  const grouped = field === "advanced" || field === "fleet";

  return (
    <View ref={active ? validation.target : undefined} style={styles.group} collapsable={false}>
      {message && grouped && <Notice error>{message}</Notice>}
      {children}
      {message && !grouped && <Notice error>{message}</Notice>}
    </View>
  );
}

type InputProps = Pick<ComponentProps<typeof Field>, "label" | "keyboardType" | "maxLength" | "placeholder"> & {
  controls: Controls;
  field: NumericField | "metric" | "evaluator" | "guardMetric" | "scenarioPath";
  children?: ReactNode;
};

export function RunInput({ controls, field, children, ...props }: InputProps) {
  return (
    <RunField field={field}>
      <Field
        {...props}
        autoCapitalize="none"
        autoCorrect={false}
        editable={!controls.busy && !(field === "evaluator" && controls.draft.branch)}
        value={controls.draft[field]}
        onChangeText={(text) => controls.change({ [field]: text })}
      />
      {children}
    </RunField>
  );
}

export function Pair({ children }: { children: [ReactNode, ReactNode] }) {
  const { fontScale } = useWindowDimensions();
  const column = [styles.column, { flexBasis: 184 * Math.max(1, fontScale) }];

  return (
    <View style={styles.pair}>
      <View style={column}>{children[0]}</View>
      <View style={column}>{children[1]}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 8 },
  pair: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  column: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
});
