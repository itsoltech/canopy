import { Text, View } from "react-native";
import { InteractionKind, type Item, type ui } from "@canopy/contracts";
import {
  desktopInputOptions,
  desktopInputScopeLabel,
  desktopPermission,
  permissionActions,
} from "@canopy/client-state/permission-request";
import { humanizeToolName } from "@canopy/domain/humanize";
import { parseObject, str } from "@canopy/domain/json";
import { Button, Notice } from "../../ui/components";
import { RequestCountdown } from "../../ui/RequestCountdown";
import { styles, useColors, useTypography } from "../../ui/theme";
import { useInteractionAnswer, type SubmitInteraction } from "./useInteractionAnswer";
import { ElicitationForm } from "./ElicitationForm";
import { DesktopPermissionDetails } from "./DesktopPermissionDetails";

export function InteractionCard({
  interaction,
  related,
  singleRequest,
}: {
  interaction: ui.Interaction;
  related?: Item;
  singleRequest?: SubmitInteraction;
}) {
  const c = useColors();
  const answer = useInteractionAnswer(interaction, singleRequest);
  const permission = interaction.kind === InteractionKind.PERMISSION;
  const desktop = desktopPermission(interaction);
  const approval = permissionActions(interaction.toolName, desktop);

  return (
    <View style={{ gap: 12 }}>
      <Text accessibilityRole="header" style={[styles.label, { color: c.text }]}>
        {permission
          ? (approval.title ?? `Allow ${humanizeToolName(interaction.toolName)}?`)
          : "The agent needs some details"}
      </Text>
      <RequestCountdown expiresAt={interaction.expiresAt} pending={!answer.ended && interaction.status === "pending"} />
      {interaction.routedTo === "parent" && <Notice>The parent agent can answer. You can step in.</Notice>}
      {permission ? (
        <>
          {desktop ? (
            <DesktopPermissionDetails request={desktop} />
          ) : (
            <PermissionDetails interaction={interaction} related={related} />
          )}
          <Button
            title={approval.allowLabel}
            variant="primary"
            disabled={answer.disabled || desktop?.complete === false}
            busy={answer.busy}
            onPress={() => void answer.respond({ allow: true })}
          />
          <Button
            title="Deny"
            variant="danger"
            disabled={answer.disabled}
            onPress={() => void answer.respond({ allow: false, message: "Denied by the user" })}
          />
          {!singleRequest && desktop?.scopes && (
            <>
              <Text style={[styles.label, { color: c.text }]}>{desktopInputScopeLabel}</Text>
              {desktopInputOptions.map((option) => (
                <Button
                  key={option.scope}
                  title={option.label}
                  disabled={answer.disabled}
                  onPress={() => void answer.respond({ allow: true, desktopInputScope: option.scope })}
                />
              ))}
            </>
          )}
          {!singleRequest && approval.showSessionOption && (
            <Button
              title="Allow for this session"
              disabled={answer.disabled}
              onPress={() => void answer.respond({ allow: true, allowForSession: true })}
            />
          )}
        </>
      ) : (
        <ElicitationForm requestJson={interaction.requestJson} answer={answer} />
      )}
      {answer.error ? <Notice error={!answer.ended}>{answer.error}</Notice> : null}
      {!answer.online && <Notice>Reconnect to respond. Your draft stays here.</Notice>}
      {answer.done && <Notice>Response sent. Check the thread for details.</Notice>}
    </View>
  );
}

function PermissionDetails({ interaction, related }: { interaction: ui.Interaction; related?: Item }) {
  const c = useColors();
  const type = useTypography();
  const request = parseObject(interaction.requestJson);

  const command =
    str(request["command"]) || (related?.content.case === "commandExecution" ? related.content.value.command : "");

  const changes = related?.content.case === "fileChange" ? related.content.value.changes : [];

  return (
    <View style={{ gap: 8 }}>
      {str(request["reason"]) ? (
        <Text selectable style={[styles.body, { color: c.text }]}>
          {str(request["reason"])}
        </Text>
      ) : null}
      {command ? (
        <>
          <Text selectable style={[type.mono, { color: c.text }]}>
            {command}
          </Text>
          {str(request["cwd"]) ? (
            <Text selectable style={[styles.meta, { color: c.muted }]}>
              {str(request["cwd"])}
            </Text>
          ) : null}
        </>
      ) : changes.length ? (
        changes.map((change, index) => (
          <View key={index} style={{ gap: 8 }}>
            <Text selectable style={[styles.meta, { color: c.text }]}>
              {change.kind} · {change.path}
            </Text>
            {change.diff ? (
              <Text selectable style={[type.mono, { color: c.body }]}>
                {change.diff}
              </Text>
            ) : null}
          </View>
        ))
      ) : null}
      {!command && !changes.length && (
        <Text selectable style={[type.mono, { color: c.body }]}>
          {JSON.stringify(request, null, 2) || interaction.requestJson}
        </Text>
      )}
    </View>
  );
}
