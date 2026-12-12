import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import * as Crypto from "expo-crypto";
import { View } from "react-native";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import type { ThreadState } from "./ThreadScreen";
import { ReplySendContext } from "../timeline/ReplySuggestions";
import { MessageSwipeScope } from "../../ui/MessageSwipe";
import { PickerAnchorContext, usePickerAnchor } from "../../ui/PickerPopover";
import { Button } from "../../ui/Button";
import { EffortPickerSheet, ModelPickerSheet } from "../models/ModelPicker";
import { speedLabel, SpeedPickerSheet } from "../models/SpeedPicker";
import { ComposerPill } from "./ComposerBox";
import { useEffortLabel } from "../settings/display";
import type { ModelChoice, ModelSection } from "../models/catalog";
import { activeInstance, sameInstance, switchRequest } from "./provider-switch";

const ContinueWithContext = createContext<{
  thread?: ui.Thread;
  sections: ModelSection[];
  send?: (request: ui.SwitchThreadProviderRequest) => void;
}>({ sections: [] });

export function TimelineSendProvider({ state, children }: { state: ThreadState; children: ReactNode }) {
  const continueValue = useMemo(
    () => ({ thread: state.thread, sections: state.settings.sections, send: state.replies.continueTurn }),
    [state.thread, state.settings.sections, state.replies.continueTurn],
  );

  return (
    <ReplySendContext.Provider value={state.replies}>
      <ContinueWithContext.Provider value={continueValue}>
        <MessageSwipeScope>{children}</MessageSwipeScope>
      </ContinueWithContext.Provider>
    </ReplySendContext.Provider>
  );
}

export function ContinueWith({ turnId }: { turnId: string }) {
  const { thread, sections, send } = useContext(ContinueWithContext);
  const anchor = usePickerAnchor();
  const [source, setSource] = useState<ui.Thread>();
  const [modelKey, setModelKey] = useState("");

  if (!thread?.canSwitchProvider || thread.pendingProviderSelection) return null;

  const alternatives = sections.filter((s) => s.choices.length && !sameInstance(s, activeInstance(thread)));

  if (!alternatives.length) return null;

  const selected = alternatives.flatMap((s) => s.choices).find((model) => model.key === modelKey);

  const visible =
    source?.id === thread.id &&
    source.providerThreadId === thread.providerThreadId &&
    sameInstance(activeInstance(source), activeInstance(thread));

  function confirm(effort: string, serviceTier: string) {
    if (!source || !selected || !send || !visible) return;
    setSource(undefined);

    const message = create(ui.SendMessageRequestSchema, {
      threadId: source.id,
      clientRequestId: Crypto.randomUUID(),
      delivery: ui.MessageDelivery.QUEUE,
      model: selected.model,
      effort,
      serviceTier,
    });

    send(switchRequest(source, selected, message, turnId));
  }

  return (
    <View style={{ alignItems: "flex-start" }}>
      <Button
        ref={anchor}
        title="Continue with…"
        disabled={!send}
        size="sm"
        reserveTouchTarget
        onPress={() => {
          setModelKey("");
          setSource(thread);
        }}
      />
      <PickerAnchorContext value={anchor}>
        <ModelPickerSheet
          title="Continue with"
          visible={visible}
          onClose={() => setSource(undefined)}
          sections={alternatives}
          showProfile
          value={modelKey}
          onSelect={(model) => setModelKey(model.key)}
          footer={
            <ContinuationOptions key={selected?.key ?? ""} selected={selected} disabled={!send} confirm={confirm} />
          }
        />
      </PickerAnchorContext>
    </View>
  );
}

function ContinuationOptions({
  selected,
  disabled,
  confirm,
}: {
  selected?: ModelChoice;
  disabled: boolean;
  confirm: (effort: string, serviceTier: string) => void;
}) {
  const effortAnchor = usePickerAnchor();
  const speedAnchor = usePickerAnchor();
  const [picker, setPicker] = useState<"effort" | "speed">();
  const [effort, setEffort] = useState(selected?.defaultEffort ?? "");
  const [tier, setTier] = useState("");
  const effortLabel = useEffortLabel();

  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "flex-end",
        gap: 6,
        padding: 12,
      }}
    >
      {Boolean(selected?.efforts.length) && (
        <ComposerPill
          triggerRef={effortAnchor}
          icon="light-bulb"
          title={effortLabel(effort)}
          accessibilityLabel={`Reasoning effort: ${effortLabel(effort)}`}
          onPress={() => setPicker("effort")}
        />
      )}
      {Boolean(selected?.serviceTiers.length) && (
        <ComposerPill
          triggerRef={speedAnchor}
          icon="bolt"
          title={speedLabel(selected, tier)}
          accessibilityLabel={`Speed: ${speedLabel(selected, tier)}`}
          onPress={() => setPicker("speed")}
        />
      )}
      <Button
        title="Continue"
        variant="primary"
        disabled={!selected || disabled}
        onPress={() => confirm(effort, tier)}
      />
      <PickerAnchorContext value={effortAnchor}>
        <EffortPickerSheet
          visible={picker === "effort"}
          onClose={() => setPicker(undefined)}
          choice={selected}
          value={effort}
          onSelect={setEffort}
        />
      </PickerAnchorContext>
      <PickerAnchorContext value={speedAnchor}>
        <SpeedPickerSheet
          visible={picker === "speed"}
          onClose={() => setPicker(undefined)}
          choice={selected}
          value={tier}
          onSelect={setTier}
        />
      </PickerAnchorContext>
    </View>
  );
}
