import { commonQuestions, glossary } from "@canopy/client-state/discovery/help";
import { navigationStatus } from "@canopy/client-state/discovery/navigation-help";
import type { ExploreTask } from "@canopy/client-state/discovery/catalog";
import { router } from "expo-router";
import { useRef, useState } from "react";
import { Platform, StyleSheet, Text, View, type TextInputInstance } from "react-native";
import { useAppearance } from "../../state/appearance";
import { Button, Field, IconButton } from "../../ui/components";
import { styles, useColors } from "../../ui/theme";
import { CANOPY_VERSION } from "../../version";
import { useDevicePreferences } from "../settings/device-preferences";
import { useOpenSettingsSection } from "../settings/navigation";
import { SettingsDisclosure } from "../settings/SettingsDisclosure";
import { useDiscovery } from "./actions";
import { askAnswer, type NavigationControl } from "./ask-answer";
import { useAskSetup, type AskSetup } from "./ask-setup";
import { projectLabel } from "./availability";
import { ChoiceRow, Examples } from "./Examples";

type Props = { query?: string; projectId?: string };

const questions = [...commonQuestions, "What should I do today?"];

export function AskCanopy(props: Props) {
  const setup = useAskSetup(props.projectId);

  return <AskForm {...props} setup={setup} />;
}

function AskForm({ query = "", projectId, setup }: Props & { setup: AskSetup }) {
  const input = useRef<TextInputInstance>(null);
  const [question, setQuestion] = useState(query);
  const [preview, setPreview] = useState(false);
  const c = useColors();
  const actions = useDiscovery();
  const text = question.trim();

  function edit(value: string) {
    setPreview(false);
    setQuestion(value);
  }

  const faq = questions.map((item) =>
    item === text ? null : <ChoiceRow key={item} title={item} onPress={() => actions.ask(item, projectId)} />,
  );

  return (
    <>
      <View style={[styles.row, layout.input]}>
        <View style={layout.field}>
          <Field
            ref={input}
            label="Ask about Canopy"
            hideLabel
            multiline
            maxLength={500}
            value={question}
            onChangeText={edit}
            autoComplete="off"
            autoCorrect={false}
            placeholder="What can Canopy do for me?"
            returnKeyType="search"
            submitBehavior="blurAndSubmit"
            style={layout.question}
          />
        </View>
        <View style={layout.clear}>
          {!!question && (
            <IconButton
              icon="x-mark"
              label="Clear question"
              onPress={() => {
                edit("");
                input.current?.focus();
              }}
            />
          )}
        </View>
      </View>
      <View style={layout.group}>
        <Answer question={text} projectId={projectId} setup={setup} />
        {setup.modulesReady && setup.threadsEnabled && (
          <SettingsDisclosure title="Ask an agent in a thread" open={preview} onOpenChange={setPreview}>
            <AgentDraft question={text} setup={setup} />
          </SettingsDisclosure>
        )}
      </View>
      <View>
        {text ? (
          <SettingsDisclosure title="Common questions">{faq}</SettingsDisclosure>
        ) : (
          <>
            <Text accessibilityRole="header" style={[styles.heading, { color: c.text }]}>
              Common questions
            </Text>
            {faq}
          </>
        )}
        <SettingsDisclosure title="Canopy terms">
          {glossary.map(([name, meaning]) => (
            <View key={name} style={layout.term}>
              <Text accessibilityRole="header" style={[styles.label, { color: c.text }]}>
                {name}
              </Text>
              <Text style={[styles.body, { color: c.muted }]}>{meaning}</Text>
            </View>
          ))}
        </SettingsDisclosure>
      </View>
    </>
  );
}

function Answer({ question, projectId, setup }: { question: string; projectId?: string; setup: AskSetup }) {
  const c = useColors();
  const actions = useDiscovery();
  const settings = useOpenSettingsSection();
  const result = askAnswer(question, setup.sections);
  const select = (task: ExploreTask) => actions.explore(task.id, projectId ?? setup.onlyProject(task));
  const body = [styles.body, { color: c.text }];
  const enable = <Button title="Open General settings" multiline onPress={() => settings("general")} />;
  const { unavailable } = setup;

  if (result.kind === "plan" || result.kind === "navigation") {
    if (!setup.modulesReady) return <Text style={body}>Checking settings…</Text>;

    if ((result.kind === "plan" || result.control.threads) && !setup.threadsEnabled)
      return (
        <>
          <Text style={body}>
            Turn on Threads to {result.kind === "plan" ? "schedule message checks" : `use ${result.control.title}`}.
          </Text>
          {enable}
        </>
      );

    if (result.kind === "plan")
      return (
        <>
          <Text accessibilityLiveRegion="polite" style={body}>
            {result.timing}. Review the source and time before scheduling.
          </Text>
          <Button
            title="Plan a message check"
            multiline
            variant="primary"
            onPress={() => actions.plan(question, projectId)}
          />
        </>
      );

    const { control } = result;

    if (control.openToday)
      return (
        <>
          <Text accessibilityLiveRegion="polite" style={body}>
            Find your priorities, pending decisions and upcoming tasks in Today.
          </Text>
          <Button title="Open Today" multiline onPress={actions.today} />
        </>
      );

    return <NavigationAnswer control={control} />;
  }

  if (result.kind === "setup")
    return (
      <>
        <Text accessibilityLiveRegion="polite" style={body}>
          {setup.summary}
        </Text>
        {setup.checking ? (
          <Text style={[styles.meta, { color: c.muted }]}>Checking connected accounts…</Text>
        ) : unavailable ? (
          <ChoiceRow
            title="Check connections"
            detail="Canopy couldn’t check all accounts."
            onPress={() => settings(unavailable)}
          />
        ) : null}
        {setup.suggestSetup && <SetupButton />}
        {setup.modulesReady && !setup.threadsEnabled && enable}
        <Examples items={setup.examples} select={select} />
      </>
    );

  if (result.kind === "help")
    return (
      <>
        <Text accessibilityLiveRegion="polite" style={body}>
          {result.text}
        </Text>
        <Examples items={result.examples} select={select} />
      </>
    );

  return <SettingsResults result={result} setup={setup} />;
}

function NavigationAnswer({ control }: { control: NavigationControl }) {
  const c = useColors();
  const settings = useOpenSettingsSection();
  const { user, error, reload } = useAppearance();
  const { view, viewLoaded } = useDevicePreferences();
  const body = [styles.body, { color: c.text }];

  if (!user && control.key !== "showTodayView")
    return error ? (
      <>
        <Text style={body}>{error}</Text>
        <Button title="Retry" onPress={() => void reload()} />
      </>
    ) : (
      <Text style={body}>Checking settings…</Text>
    );

  const status = navigationStatus(control, viewLoaded ? view : undefined, user?.general?.tipsAndExamples, "mobile");

  return (
    <>
      <Text accessibilityRole="header" style={[styles.heading, { color: c.text }]}>
        {control.title}
      </Text>
      <Text accessibilityLiveRegion="polite" style={body}>
        {status.text}
      </Text>
      {status.target && (
        <Button title="Show me where" multiline onPress={() => settings("appearance", { topic: "navigation" })} />
      )}
    </>
  );
}

function SettingsResults({
  result,
  setup,
}: {
  result: Extract<ReturnType<typeof askAnswer>, { kind: "settings" }>;
  setup: AskSetup;
}) {
  const c = useColors();
  const settings = useOpenSettingsSection();
  const body = [styles.body, { color: c.text }];
  const { topic } = result;

  if (result.sections.length)
    return (
      <View>
        {result.sections.map((section) => (
          <ChoiceRow
            key={section.href}
            title={`Open ${section.label} settings`}
            icon={section.icon}
            onPress={() => settings(section.href.slice("/settings/".length), topic ? { topic } : undefined)}
          />
        ))}
      </View>
    );

  if (setup.catalog.error)
    return (
      <>
        <Text style={body}>Canopy couldn’t check all settings. Check your connection and try again.</Text>
        <Button title="Retry" onPress={() => void setup.catalog.retry()} />
      </>
    );

  if (setup.catalog.sections.some((section) => setup.catalog.waitingFor(section.href)))
    return <Text style={body}>Checking settings…</Text>;

  return (
    <>
      <Text accessibilityLiveRegion="polite" style={body}>
        No matching guide.{" "}
        {setup.threadsEnabled ? "Try different words or ask an agent." : "Turn on Threads to ask an agent."}
      </Text>
      {setup.modulesReady && !setup.threadsEnabled && (
        <Button title="Open General settings" multiline onPress={() => settings("general")} />
      )}
    </>
  );
}

function SetupButton() {
  return <Button title="Set up an agent" multiline onPress={() => router.push("/setup")} />;
}

function AgentDraft({ question, setup }: { question: string; setup: AskSetup }) {
  const actions = useDiscovery();
  const c = useColors();
  const client = Platform.OS === "ios" ? "iOS" : "Android";

  const message = [
    `Help me use Canopy for ${client} ${CANOPY_VERSION}. Explain the next step in plain language. Verify settings with find_canopy_settings if available. Do not change anything.`,
    setup.summary,
    question || "What can I do with this setup?",
  ].join("\n\n");

  const { draft } = setup;

  if (!setup.live || !setup.checked)
    return (
      <Text style={[styles.body, { color: c.muted }]}>
        {setup.live ? "Checking available agents…" : "Reconnect to Canopy to open a draft."}
      </Text>
    );

  if (!draft)
    return (
      <>
        <Text style={[styles.body, { color: c.text }]}>
          You need an online computer with an agent that supports Read only.
        </Text>
        <SetupButton />
      </>
    );

  return (
    <>
      <Text style={[styles.meta, { color: c.muted }]}>
        Review the question and setup details. You can edit the draft before sending.
      </Text>
      <Text selectable style={[styles.body, { color: c.text }]}>
        {message}
      </Text>
      <Text style={[styles.meta, { color: c.muted }]}>
        {projectLabel(draft.project)} on “{draft.worker.name}” with Read only permissions.
      </Text>
      <Button
        title="Open thread draft"
        multiline
        onPress={() =>
          actions.draft({
            message,
            projectId: draft.project.id,
            workspaceId: draft.workspace.id,
            workerId: draft.worker.id,
          })
        }
      />
    </>
  );
}

const layout = StyleSheet.create({
  input: { alignItems: "flex-start", gap: 4 },
  field: { flex: 1, minWidth: 0 },
  question: { minHeight: 72, maxHeight: 132, textAlignVertical: "top" },
  clear: { width: 40 },
  group: { gap: 10 },
  term: { gap: 4, paddingBottom: 6 },
});
