import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ComponentRef,
  type ReactNode,
  type RefObject,
} from "react";
import { View, StyleSheet, useWindowDimensions } from "react-native";
import type { KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";
import { Field, Notice } from "../../../ui/components";
import { useContentInsets } from "../../../ui/ScreenFrame";
import { Disclosure } from "../Disclosure";
import type { Issue, NumericField, RunDraft } from "./config";

type Target = ComponentRef<typeof View>;

export interface Controls {
  draft: RunDraft;
  change: (patch: Partial<RunDraft>) => void;
  busy: boolean;
}

export const Validation = createContext<{
  issue?: Issue;
  attempt: number;
  requested?: keyof RunDraft;
  target: RefObject<Target | null>;
} | null>(null);

export function useValidation(attempt: number, requested?: keyof RunDraft, issue?: Issue) {
  const view = useRef<KeyboardAwareScrollViewRef>(null);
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
    scroll: { ref: view, innerViewRef: inner },
    validation: { target, attempt, requested, issue: attempt ? issue : undefined },
  };
}

// Mount the invalid group expanded so its fields are measurable before the validation scroll.
export function SetupGroup({ fields, ...props }: ComponentProps<typeof Disclosure> & { fields: (keyof RunDraft)[] }) {
  const validation = useContext(Validation);
  const [opened, setOpened] = useState(0);

  if (validation?.requested && fields.includes(validation.requested) && validation.attempt !== opened)
    setOpened(validation.attempt);

  return <Disclosure {...props} key={opened} defaultOpen={!!opened || props.defaultOpen} />;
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

export function Pair({ children, compact }: { children: [ReactNode, ReactNode]; compact?: boolean }) {
  const { fontScale } = useWindowDimensions();
  const column = [styles.column, { flexBasis: (compact ? 136 : 184) * Math.max(1, fontScale) }];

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
