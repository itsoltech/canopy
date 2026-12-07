import { Text, View } from "react-native";
import { Button } from "../../ui/Button";
import { PickerSheet, type PickerOption } from "../../ui/Picker";
import { styles, useColors } from "../../ui/theme";
import { useEffortLabel } from "../settings/display";
import type { ModelChoice, ModelSection } from "../models/catalog";
import { roleName } from "./roles";
import { roleAgent, roleAgentSummary } from "./role-agent";
import type { NewThreadRole } from "./useNewThreadRole";

const NO_ROLE = "";

/** The role choices of a new thread, as on the web: "No role" first, then each role with what it runs on here. */
export function AgentRolePickerSheet({
  visible,
  onClose,
  role,
  sections,
  current,
  onChooseModel,
  onChooseEffort,
}: {
  visible: boolean;
  onClose: () => void;
  role: NewThreadRole;
  sections: readonly ModelSection[];
  /** The thread's current model: a role with only a model or effort resolves against it first. */
  current: ModelChoice | undefined;
  /** The chosen role's model needs your choice (several instances offer it, or none does). */
  onChooseModel: () => void;
  /** The chosen role's effort needs your choice among the model's efforts. */
  onChooseEffort: () => void;
}) {
  const effortLabel = useEffortLabel();

  const options: PickerOption<string>[] = [
    { value: NO_ROLE, label: "No role", description: "Keeps the model chosen here" },
    ...(visible ? role.roles : []).map((r) => {
      const agent = roleAgent(r, sections, current);

      const summary = current
        ? roleAgentSummary(r, agent, effortLabel)
        : [
            r.provider,
            r.model || (r.provider ? "Provider default" : "Thread's model"),
            r.effort && effortLabel(r.effort),
          ]
            .filter(Boolean)
            .join(" · ");

      // Why it cannot run as asked replaces the description: next to the name it would hide the name.
      const warning =
        r.launchError ||
        (current && (agent.kind === "missing" || (agent.kind === "option" && agent.effortProblem)) ? summary : "");

      return {
        value: r.slug,
        label: roleName(r),
        icon: "user" as const,
        description: warning || r.description || summary,
        suffix: !warning && r.description ? summary : undefined,
        keywords: `${r.slug} ${r.description}`,
        tone: warning ? ("warning" as const) : undefined,
        disabled: Boolean(r.launchError),
      };
    }),
  ];

  return (
    <PickerSheet
      title="Agent role"
      visible={visible}
      onClose={onClose}
      search={role.roles.length > 6 ? "Search roles" : undefined}
      value={role.value}
      onSelect={(slug) => {
        if (role.choose(role.roles.find((r) => r.slug === slug))) onChooseModel();
      }}
      sections={[{ options }]}
      note={
        !role.enabled
          ? "Agent roles are off in this project."
          : role.roles.length || !role.listed
            ? undefined
            : "No roles in this project."
      }
      footer={
        <RoleFooter
          role={role}
          close={onClose}
          hasModel={Boolean(current)}
          fix={() => {
            if (!current) return;
            onClose();

            if (role.fix === "effort") onChooseEffort();
            else onChooseModel();
          }}
        />
      }
    />
  );
}

/** Loading, a failed read, the chosen role's problem with a way to fix it, or its model changed for this thread. */
function RoleFooter({
  role,
  close,
  hasModel,
  fix,
}: {
  role: NewThreadRole;
  close: () => void;
  hasModel: boolean;
  fix: () => void;
}) {
  const c = useColors();
  const line = { paddingHorizontal: 16, paddingVertical: 8 };

  if (role.error)
    return (
      <View style={[styles.row, line, { gap: 8 }]}>
        <Text accessibilityLiveRegion="polite" style={[styles.overlayMeta, { color: c.warning, flex: 1 }]}>
          {role.error}
        </Text>
        <Button size="sm" variant="ghost" title="Try again" onPress={role.retry} />
      </View>
    );

  if (role.loading) return <Text style={[styles.overlayMeta, line, { color: c.muted }]}>Loading roles…</Text>;

  if (role.problem && !role.role?.launchError)
    return (
      <View style={[styles.row, line, { gap: 8 }]}>
        <Text accessibilityLiveRegion="polite" style={[styles.overlayMeta, { color: c.warning, flex: 1 }]}>
          {role.problem}
        </Text>
        {role.fix && hasModel ? (
          <Button
            size="sm"
            variant="ghost"
            title={role.fix === "effort" ? "Choose an effort" : "Choose a model"}
            onPress={fix}
          />
        ) : null}
      </View>
    );

  if (!role.role || !role.overridden) return null;

  return (
    <View style={[styles.row, line, { gap: 8 }]}>
      <Text style={[styles.overlayMeta, { color: c.muted, flex: 1 }]}>Model changed for this thread</Text>
      <Button
        size="sm"
        variant="ghost"
        title="Use the role’s model"
        onPress={() => {
          role.reset();
          close();
        }}
      />
    </View>
  );
}
