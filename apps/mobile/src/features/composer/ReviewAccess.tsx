import { useRef, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { PermissionMode, Provider, type ui } from "@canopy/contracts";
import { acpFullAccessConfirmation } from "@canopy/ui/acp-agent";
import { fileAccess, toolAccess, type PermissionDisplayMode } from "@canopy/client-state/discovery/composer-access";
import { Button } from "../../ui/components";
import { PickerPopover, usePickerAnchor } from "../../ui/PickerPopover";
import { font, styles, useColors, useTypography } from "../../ui/theme";
import { profileValue, providerName, type ModelChoice } from "../models/catalog";
import type { WorkspaceDraft } from "../new-thread/useWorkspaceDraft";
import { useOpenSettingsSection } from "../settings/navigation";
import { permissionLabel, permissionLook, supportsPermission } from "../threads/permissions";
import { sandboxShellUnavailable } from "../threads/sandbox";
import { ComposerFold, useComposerMotion } from "./ComposerFold";
import { useAccessAccounts, useAccessScope, type AccessScope } from "./access-accounts";

interface Props {
  thread?: ui.Thread;
  worker?: ui.Worker;
  workspace?: ui.Workspace;
  place?: WorkspaceDraft;
  model?: ModelChoice;
  permission: PermissionMode;
  steering?: ui.Turn;
  shell?: boolean;
  compact?: boolean;
}

export function ReviewAccess(props: Props) {
  const anchor = usePickerAnchor();
  const [open, setOpen] = useState(false);
  const settings = useOpenSettingsSection();
  const destination = useRef<string | undefined>(undefined);

  function review(section: string) {
    destination.current = section;
    setOpen(false);
  }

  function dismissed() {
    const section = destination.current;
    destination.current = undefined;

    if (section) settings(section);
  }

  const { holding } = useComposerMotion();
  const button = <Button ref={anchor} size="sm" title="Review access" variant="text" onPress={() => setOpen(true)} />;
  const c = useColors();

  return (
    <>
      {props.thread ? (
        <ComposerFold open={!props.compact && !holding} expandedHeight={40} hideWhileWriting={false}>
          <View style={[styles.row, { minHeight: 40, justifyContent: "space-between", paddingLeft: 10 }]}>
            <Text numberOfLines={1} style={[styles.meta, { color: c.muted, flexShrink: 1 }]}>
              {permissionLabel(props.permission)}
            </Text>
            {button}
          </View>
        </ComposerFold>
      ) : (
        button
      )}
      <PickerPopover
        title="What the agent can access"
        visible={open}
        anchor={anchor}
        onClose={() => setOpen(false)}
        onDismiss={dismissed}
      >
        <AccessDetails {...props} review={review} />
      </PickerPopover>
    </>
  );
}

function AccessSection({ heading, children }: { heading: string; children: ReactNode }) {
  const c = useColors();
  const type = useTypography();

  return (
    <View style={{ gap: 4 }}>
      <Text accessibilityRole="header" style={[type.chrome, { fontFamily: font.medium, color: c.text }]}>
        {heading}
      </Text>
      {children}
    </View>
  );
}

type Review = { review: (section: string) => void };

function AccessDetails({
  thread,
  workspace,
  worker,
  place,
  permission,
  steering,
  model,
  shell,
  review,
}: Props & Review) {
  const c = useColors();
  const type = useTypography();
  const body = [type.chrome, { color: c.soft }];
  const scope = useAccessScope(worker, workspace, thread);
  const { project, worker: selected } = scope;
  const profile = thread?.sandboxProfile?.profile;
  const scratch = project?.kind === "scratch";
  const name = scratch ? "No project" : project?.name || "Working directory";
  const location = selected ? name + " on “" + selected.name + "”" : name;

  const directory = thread
    ? thread.cwd || thread.worktree?.path
    : scratch
      ? undefined
      : place?.choice.kind === "existing"
        ? place.choice.worktree.path
        : place?.choice.kind === "checkout"
          ? workspace?.rootPath
          : undefined;

  const provider = model?.provider ?? thread?.provider ?? Provider.UNSPECIFIED;

  const instance = selected?.providerInstances.find(
    (i) => i.harness === provider && profileValue(i.id) === (model?.profileId ?? thread?.providerProfileId ?? ""),
  );

  const agent = model?.name || providerName(provider);
  const separate = steering && steering.permissionMode !== permission;

  return (
    <View style={{ padding: 12, gap: 16 }}>
      <AccessSection heading={location}>
        <Text selectable style={body}>
          {directory ||
            (!thread && scratch
              ? "Canopy creates a private directory when you send the message."
              : place?.choice.kind === "new"
                ? "Canopy creates a new worktree from “" + place.branch + "” when you send the message."
                : "Canopy can’t verify the working directory. Check the workspace before sending.")}
        </Text>
      </AccessSection>
      {shell && (
        <AccessSection heading="Your shell command">
          <Text style={body}>
            {thread?.sandboxProfile
              ? sandboxShellUnavailable
              : "The computer runs your command on delivery, outside the agent’s permissions. It can change files and send the output to the model."}
          </Text>
        </AccessSection>
      )}
      {separate && (
        <PermissionDetails
          permission={steering.permissionMode}
          provider={thread?.provider ?? provider}
          os={selected?.os}
          label="Steer"
        />
      )}
      <PermissionDetails
        permission={permission}
        provider={provider}
        os={selected?.os}
        label={separate ? "Next turn" : ""}
      />
      {thread?.interactionRoute === "parent" && (
        <Text style={body}>The parent agent can answer approval requests in this side thread.</Text>
      )}
      {profile && (
        <AccessSection heading={"Sandbox profile “" + profile.name + "”"}>
          <Text style={body}>
            {profile.allowedDomains.length
              ? "Commands can reach only these domains."
              : "Commands can’t connect to the network."}
          </Text>
          {profile.allowedDomains.length > 0 && (
            <Text selectable style={body}>
              {profile.allowedDomains.join(", ")}
            </Text>
          )}
          <Text style={body}>The model and connectors use separate network settings.</Text>
        </AccessSection>
      )}
      <AccessSection heading={instance?.label ? agent + " via “" + instance.label + "”" : agent}>
        <Text style={body}>
          The model provider receives your message. It can also receive thread history, attachments, file contents and
          tool results.
        </Text>
        {steering && <Text style={body}>Steering uses the model already running.</Text>}
      </AccessSection>
      <ToolAccounts scope={scope} thread={thread} review={review} />
    </View>
  );
}

const displayModes = new Map<PermissionMode, PermissionDisplayMode>([
  [PermissionMode.ASK, "ASK"],
  [PermissionMode.ACCEPT_EDITS, "ACCEPT_EDITS"],
  [PermissionMode.FULL_AUTO, "FULL_AUTO"],
  [PermissionMode.READ_ONLY, "READ_ONLY"],
  [PermissionMode.FULL_ACCESS, "FULL_ACCESS"],
]);

function PermissionDetails({
  permission,
  provider,
  os,
  label,
}: {
  permission: PermissionMode;
  provider: Provider;
  os?: string;
  label: string;
}) {
  const c = useColors();
  const type = useTypography();
  const mode = displayModes.get(permission) ?? "UNKNOWN";
  const title = mode === "UNKNOWN" ? "Unknown" : permissionLabel(permission);
  const look = permissionLook(permission, provider);
  const color = look.tone === "danger" ? c.danger : look.tone === "warning" ? c.warning : c.soft;

  if (mode !== "UNKNOWN" && !supportsPermission(permission, provider))
    return (
      <AccessSection heading={title}>
        <Text style={[type.chrome, { color: c.warning }]}>
          This model doesn’t support these permissions. Choose another model or permission mode.
        </Text>
      </AccessSection>
    );

  const files = fileAccess(
    mode,
    provider,
    os,
    acpFullAccessConfirmation,
    "Claude cannot sandbox shell commands on this Windows computer and asks before running them.",
  );

  return (
    <AccessSection heading={label ? label + " · " + title : title}>
      <Text style={[type.chrome, { color }]}>
        {files} {toolAccess(mode)}
      </Text>
    </AccessSection>
  );
}

function ToolAccounts({ scope, thread, review }: { scope: AccessScope; thread?: ui.Thread } & Review) {
  const c = useColors();
  const type = useTypography();
  const body = [type.chrome, { color: c.soft }];
  const { accounts, notice, retry } = useAccessAccounts(scope, thread);

  return (
    <AccessSection heading="Tool accounts">
      {retry ? (
        <View style={{ alignItems: "flex-start" }}>
          <Text style={body}>Canopy couldn’t check account access.</Text>
          <Button size="sm" variant="text" title="Retry" onPress={() => void retry().catch(() => {})} />
        </View>
      ) : notice ? (
        <Text style={body} accessibilityLiveRegion="polite">
          {notice}
        </Text>
      ) : accounts?.length ? (
        accounts.map((account) => (
          <Text key={account.id} style={body}>
            {account.label}
            {account.note ? " · " + account.note : ""}
          </Text>
        ))
      ) : (
        <Text style={body}>The agent can’t use any tool accounts here.</Text>
      )}
      {!scope.linked && scope.project && (
        <View style={{ alignItems: "flex-start" }}>
          <Button
            size="sm"
            reserveTouchTarget
            variant="text"
            title="Review tool accounts"
            onPress={() => review("connectors")}
          />
          {scope.project.kind === "project" && (
            <Button
              size="sm"
              reserveTouchTarget
              multiline
              variant="text"
              title="Review GitHub repository access"
              onPress={() => review("github")}
            />
          )}
        </View>
      )}
      {scope.linked && scope.project?.kind === "project" && (
        <Text style={body}>Check GitHub repository access on the linked computer.</Text>
      )}
    </AccessSection>
  );
}
