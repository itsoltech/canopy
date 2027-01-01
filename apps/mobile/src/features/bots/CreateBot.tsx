import { useCallback, useRef } from "react";
import { useFocusEffect } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { modelDisplayName } from "@canopy/domain/model-name";
import { useAppearance } from "../../state/appearance";
import { useSession } from "../../state/session";
import { Button, Field, Notice, ScreenHeader } from "../../ui/components";
import { KeyboardViewport } from "../../ui/KeyboardViewport";
import { Swap } from "../../ui/MotionViews";
import { ScreenFrame, useContentStyleInsets } from "../../ui/ScreenFrame";
import { styles, useColors } from "../../ui/theme";
import { ViewportScrollView } from "../../ui/ViewportScrollView";
import { DiscoveryHint } from "../explore/DiscoveryHint";
import { useOpenSettingsSection } from "../settings/navigation";
import { BotAppearanceSettings } from "./BotAppearanceSettings";
import { BotFormSection } from "./BotFormSection";
import { BotModelFields } from "./BotModelSettings";
import { BotPermissionSettings } from "./BotPermissionSettings";
import { BotRolePicker } from "./BotRolePicker";
import { accountSection } from "./bot-starters";
import { instructionLimit, useBotCreation, type BotCreation } from "./useBotCreation";

export function CreateBot() {
  return (
    <ScreenFrame header={<ScreenHeader title="Create bot" />}>
      <CreationForm />
    </ScreenFrame>
  );
}

function CreationForm() {
  const insets = useContentStyleInsets();
  const form = useBotCreation();

  return (
    <KeyboardViewport style={{ paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }}>
      <Swap value={form.choosing ? "roles" : form.role.slug} style={styles.fill}>
        <ViewportScrollView
          style={styles.fill}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.page, layout.form]}
        >
          {form.choosing ? (
            <BotRolePicker current={form.current} choose={form.choose} />
          ) : (
            <Configuration form={form} />
          )}
        </ViewportScrollView>
      </Swap>
    </KeyboardViewport>
  );
}

function Configuration({ form }: { form: BotCreation }) {
  const c = useColors();
  const { role, draft, change, model, prefilled, busy } = form;

  return (
    <>
      <DiscoveryHint stage={3} text={configurationHint(model.setup, prefilled)} />
      <View style={[styles.row, layout.role]}>
        <Text accessibilityRole="header" style={[styles.heading, layout.roleName, { color: c.text }]}>
          {role.label}
        </Text>
        <Button
          title="Change role"
          variant="text"
          size="sm"
          reserveTouchTarget
          multiline
          disabled={busy}
          onPress={() => form.choose()}
        />
      </View>
      <BotAppearanceSettings
        id="preview"
        config={draft}
        onChange={change}
        disabled={busy}
        nameIssue={form.nameIssue}
        generation={{ draft: model.config, issue: model.issue }}
        instructions={<Instructions form={form} />}
      />
      <CreationOptions form={form} />
      <CreationStatus form={form} />
      <Button variant="primary" title="Create bot" busy={busy} disabled={!form.valid} onPress={form.save} />
    </>
  );
}

function configurationHint(setup: BotCreation["model"]["setup"], prefilled: boolean) {
  if (setup) return "Open Settings to finish setup, then return here. Your edits stay in this form.";

  if (prefilled) return "Name your bot and review the instructions from your thread.";

  return "Review the instructions and model before you create your bot.";
}

function Instructions({ form }: { form: BotCreation }) {
  const c = useColors();
  const { tipsEnabled } = useAppearance();
  const { role, draft, busy, change, prefilled, tooLong } = form;
  const section = accountSection(role);

  return (
    <>
      <Field
        label="Standing instructions (optional)"
        multiline
        placeholder={tipsEnabled ? "Start with a short summary. Ask me before sharing anything." : undefined}
        maxLength={tooLong ? undefined : instructionLimit}
        value={draft.instructions}
        editable={!busy}
        returnKeyType="default"
        style={layout.instructions}
        onChangeText={(instructions) => change({ ...draft, instructions })}
      />
      {tooLong && (
        <Notice error>Shorten the instructions to {instructionLimit.toLocaleString()} characters or fewer.</Notice>
      )}
      {prefilled ? (
        <Notice>Remove private details and anything that applies only to the original request.</Notice>
      ) : tipsEnabled ? (
        <View style={layout.example}>
          <Text style={[styles.label, { color: c.text }]}>Example task</Text>
          <Text style={[styles.body, { color: c.muted }]}>“{role.examples[1]}”</Text>
        </View>
      ) : null}
      {tipsEnabled && form.model.canOpen(section) && (
        <Notice>
          {section === "github"
            ? "You can choose repositories for this bot later in Settings → GitHub."
            : `You can grant access to ${role.accounts} later in Settings → Connectors.`}
        </Notice>
      )}
    </>
  );
}

function CreationOptions({ form }: { form: BotCreation }) {
  const { draft, busy, change, model } = form;
  const elevated = draft.approvalPolicy === "full_access" || draft.threadPermission === "full_access";
  const detail = elevated ? "Full access" : model.config.model ? modelDisplayName(model.config.model) : undefined;

  return (
    <BotFormSection title="More options" detail={detail} disabled={busy}>
      <View style={layout.options}>
        <BotModelFields
          creating
          config={model.config}
          onChange={(next) => change(next, true)}
          disabled={busy}
          sections={model.sections}
          homeWorkers={model.homeWorkers}
        />
        <BotFormSection title="Permissions" detail={elevated ? "Full access" : undefined} disabled={busy}>
          <BotPermissionSettings config={draft} onChange={change} disabled={busy} />
        </BotFormSection>
      </View>
    </BotFormSection>
  );
}

function CreationStatus({ form }: { form: BotCreation }) {
  const { queries } = useSession();
  const openSettings = useOpenSettingsSection();
  const returning = useRef(false);
  const { model, online, retryNames, error, busy } = form;

  useFocusEffect(
    useCallback(() => {
      if (!returning.current) return;
      returning.current = false;
      queries.invalidate("ListModels:all");
    }, [queries]),
  );

  if (!online) return <Notice>You’re offline. Reconnect to create a bot.</Notice>;

  const reload = model.reload ?? (model.issue ? undefined : retryNames);

  const issue =
    model.issue ||
    (retryNames
      ? "Could not load bot names. Check your connection."
      : form.loadingNames
        ? "Checking bot names…"
        : error);

  const { setup } = model;

  return (
    <>
      {!!issue && <Notice error={!!reload || !!error}>{issue}</Notice>}
      {reload && <Button title="Retry" disabled={busy} onPress={() => void reload().catch(() => undefined)} />}
      {setup && model.canOpen(setup) && (
        <Button
          title={setup === "workers" ? "Open Workers" : "Open Providers"}
          disabled={busy}
          onPress={() => {
            returning.current = true;
            openSettings(setup);
          }}
        />
      )}
    </>
  );
}

const layout = StyleSheet.create({
  form: { maxWidth: 640, gap: 12, paddingBottom: 24 },
  role: { flexWrap: "wrap", justifyContent: "space-between" },
  roleName: { flexGrow: 1, flexShrink: 1, minWidth: "50%" },
  instructions: { minHeight: 116, maxHeight: 200, textAlignVertical: "top" },
  example: { gap: 4 },
  options: { gap: 12 },
});
