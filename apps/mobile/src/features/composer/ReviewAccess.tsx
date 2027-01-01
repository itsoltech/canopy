import { useRef, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { PermissionMode, Provider, type ui } from "@canopy/contracts";
import { acpFullAccessConfirmation } from "@canopy/ui/acp-agent";
import type { IconName } from "@canopy/ui/icons";
import { fileAccess, toolAccess, type PermissionDisplayMode } from "@canopy/client-state/discovery/composer-access";
import { Button } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { PickerPopover, usePickerAnchor } from "../../ui/PickerPopover";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { profileValue, providerName, type ModelChoice } from "../models/catalog";
import type { WorkspaceDraft } from "../new-thread/useWorkspaceDraft";
import { useOpenSettingsSection } from "../settings/navigation";
import { permissionLabel, permissionLook, supportsPermission } from "../threads/permissions";
import { sandboxShellUnavailable } from "../threads/sandbox";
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

  return (
    <>
      <Button ref={anchor} size="sm" title="Review access" variant="text" onPress={() => setOpen(true)} />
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

function AccessSection({
  icon,
  heading,
  tone,
  children,
}: {
  icon: IconName;
  heading: string;
  tone?: "warning" | "danger";
  children: ReactNode;
}) {
  const c = useColors();
  const type = useTypography();
  const color = tone ? c[tone] : c.text;

  return (
    <View style={{ paddingVertical: 12, borderTopWidth: 1, borderTopColor: c.rule, gap: 6 }}>
      <View style={styles.row}>
        <Icon name={icon} color={tone ? color : c.muted} />
        <Text
          accessibilityRole="header"
          style={[type.chrome, weightedFont(type.chrome.fontFamily, "semibold"), { flex: 1, color }]}
        >
          {heading}
        </Text>
      </View>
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
  const body = [type.small, { color: c.soft }];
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
    <View style={{ paddingHorizontal: 8 }}>
      {shell && (
        <AccessSection icon="command-line" heading="Your shell command" tone="warning">
          <Text style={body}>
            {thread?.sandboxProfile
              ? sandboxShellUnavailable
              : "The computer runs your command on delivery, outside the agent’s permissions. It can change files and send output to the model."}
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
        parentApprovals={thread?.interactionRoute === "parent"}
      />
      {profile && (
        <AccessSection icon="lock-closed" heading={"Sandbox profile “" + profile.name + "”"}>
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
      <AccessSection icon="computer-desktop" heading={location}>
        <Text selectable style={directory ? [type.mono, { color: c.soft }] : body}>
          {directory ||
            (!thread && scratch
              ? "Canopy creates a private directory when you send the message."
              : place?.choice.kind === "new"
                ? "Canopy creates a new worktree from “" + place.branch + "” when you send the message."
                : "Canopy can’t verify the working directory. Check the workspace before sending.")}
        </Text>
      </AccessSection>
      <AccessSection icon="cpu-chip" heading={instance?.label ? agent + " via “" + instance.label + "”" : agent}>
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
  parentApprovals,
}: {
  permission: PermissionMode;
  provider: Provider;
  os?: string;
  label: string;
  parentApprovals?: boolean;
}) {
  const c = useColors();
  const type = useTypography();
  const mode = displayModes.get(permission) ?? "UNKNOWN";
  const title = mode === "UNKNOWN" ? "Unknown" : permissionLabel(permission);
  const look = permissionLook(permission, provider);
  const unsupported = mode !== "UNKNOWN" && !supportsPermission(permission, provider);
  const body = [type.small, { color: c.soft }];

  const files = fileAccess(
    mode,
    provider,
    os,
    acpFullAccessConfirmation,
    "Claude cannot sandbox shell commands on this Windows computer and asks before running them.",
  );

  const tools = toolAccess(mode);
  const warning = unsupported || mode === "UNKNOWN";

  return (
    <AccessSection
      heading={label ? label + " · " + title : title}
      icon={warning ? "exclamation-triangle" : look.icon}
      tone={warning ? "warning" : look.tone}
    >
      {unsupported ? (
        <Text style={body}>This model doesn’t support these permissions. Choose another model or permission mode.</Text>
      ) : mode === "FULL_ACCESS" && provider !== Provider.ACP ? (
        <>
          <Text style={[type.small, { color: c.text }]}>No sandbox or approval prompts.</Text>
          <AccessPoint text="Read and edit any file the worker can access" />
          <AccessPoint text="Run commands and use the network" />
          <AccessPoint text="Use granted account tools and automation" />
        </>
      ) : (
        <>
          <AccessPoint text={files} />
          {tools && <AccessPoint text={tools} />}
        </>
      )}
      {parentApprovals && <Text style={body}>The parent agent can answer approval requests in this side thread.</Text>}
    </AccessSection>
  );
}

function AccessPoint({ text }: { text: string }) {
  const c = useColors();
  const type = useTypography();

  return (
    <View style={{ flexDirection: "row", gap: 8 }}>
      <Text accessible={false} style={[type.small, { color: c.muted }]}>
        •
      </Text>
      <Text style={[type.small, { flex: 1, color: c.soft }]}>{text}</Text>
    </View>
  );
}

function ToolAccounts({ scope, thread, review }: { scope: AccessScope; thread?: ui.Thread } & Review) {
  const c = useColors();
  const type = useTypography();
  const body = [type.small, { color: c.soft }];
  const { accounts, notice, retry } = useAccessAccounts(scope, thread);

  return (
    <AccessSection icon="link" heading="Tool accounts">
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
            <Text style={[weightedFont(type.small.fontFamily, "medium"), { color: c.text }]}>{account.name}</Text>
            {" · " + account.connector}
            {account.note && <Text style={{ color: c.warning }}>{" · " + account.note}</Text>}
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
            multiline
            variant="text"
            title="Review tool accounts"
            icon="cog-6-tooth"
            onPress={() => review("connectors")}
          />
          {scope.project.kind === "project" && (
            <Button
              size="sm"
              reserveTouchTarget
              multiline
              variant="text"
              title="Review GitHub repository access"
              icon="github"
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
