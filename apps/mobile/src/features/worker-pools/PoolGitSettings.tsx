import { useState } from "react";
import type { ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { Button, Field, Notice, Sheet } from "../../ui/components";
import { SettingsActions, SettingsGroup, SettingsRow, SettingToggle } from "../settings/SettingsGroup";
import { SettingsValue } from "../settings/SettingsValue";
import { confirmAction } from "../settings/resource";
import { useCopyText } from "../viewers/useCopyText";
import { useGitEditor, usePoolGit } from "./pool-git";

interface Props {
  project: ui.Project;
  disabled?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function PoolGitButton({ project, disabled, onOpenChange }: Props) {
  const { session, client, online } = useSession();
  const [open, setOpen] = useState(false);

  function change(value: boolean) {
    setOpen(value);
    onOpenChange?.(value);
  }

  return (
    <>
      <Button
        title="Manage SSH settings"
        multiline
        disabled={disabled || !client || !online}
        onPress={() => change(true)}
      />
      <Sheet title="Project SSH settings" visible={open} onClose={() => change(false)}>
        {open && <GitPanel key={`${session?.deviceId}:${project.id}`} project={project} close={() => change(false)} />}
      </Sheet>
    </>
  );
}

function GitPanel({ project, close }: { project: ui.Project; close: () => void }) {
  const { online, client, active } = useSession();
  const live = !!client && online && active;
  const git = usePoolGit(project.id, live);

  return (
    <>
      {!live ? (
        <Notice>Reconnect to this gateway to manage SSH settings.</Notice>
      ) : (
        (!git.data || git.failed) && <GitReadState git={git} />
      )}
      {git.data && (
        <GitForm
          key={git.data.revision}
          settings={git.data}
          name={project.name}
          refreshing={!live || git.loading || git.failed}
          close={close}
        />
      )}
    </>
  );
}

export function GitReadState({ git }: { git: ReturnType<typeof usePoolGit> }) {
  if (git.loading) return <Notice>Loading SSH settings…</Notice>;

  if (git.data && !git.failed)
    return <Notice>Give the gateway read-only access to the repository with a project deploy key.</Notice>;

  return (
    <>
      <Notice error>Canopy couldn’t load SSH settings. Check the connection.</Notice>
      <Button title="Retry" onPress={git.refresh} />
    </>
  );
}

function GitForm({
  settings,
  name,
  refreshing,
  close,
}: {
  settings: ui.PoolGitSettings;
  name: string;
  refreshing: boolean;
  close: () => void;
}) {
  const editor = useGitEditor(settings, close);
  const { busy, keyError, remoteError, submit } = editor;
  const disabled = refreshing || !!busy;

  return (
    <>
      <SettingsGroup title={name}>
        {settings.publicKey ? (
          <DeployKey name={name} publicKey={settings.publicKey} disabled={disabled} editor={editor} />
        ) : (
          <SettingsRow
            title="Create a deploy key for this project"
            description="The private Ed25519 key stays on the gateway."
          >
            <Notice>Add the public key to the repository with read-only access.</Notice>
          </SettingsRow>
        )}
      </SettingsGroup>
      {keyError && <Notice error>{keyError}</Notice>}
      {settings.publicKey && <Repository editor={editor} disabled={disabled} />}
      {remoteError && <Notice error>{remoteError}</Notice>}
      {settings.publicKey ? (
        <Button
          title="Check and save"
          variant="primary"
          disabled={disabled || !editor.canSave}
          busy={busy === "save"}
          onPress={() => void submit("save")}
        />
      ) : (
        <Button
          title="Generate key"
          variant="primary"
          disabled={disabled}
          busy={busy === "generate"}
          onPress={() => void submit("generate")}
        />
      )}
    </>
  );
}

type Editor = ReturnType<typeof useGitEditor>;

function DeployKey({
  name,
  publicKey,
  editor,
  disabled,
}: {
  name: string;
  publicKey: string;
  editor: Editor;
  disabled: boolean;
}) {
  const { copied, copy } = useCopyText(publicKey);

  function change(action: "rotate" | "delete") {
    const replace = action === "rotate";
    const warning = `Canopy permanently deletes the current key and SSH settings for “${name}”. Remove the old public key from the repository’s deploy keys.`;

    confirmAction(
      replace ? "Replace key" : "Delete key",
      replace ? `${warning} Add the new key before cloning again.` : warning,
      () => void editor.submit(action),
    );
  }

  return (
    <>
      <SettingsValue title="Public deploy key" value={publicKey} description="Give this key read-only access." />
      <Notice>{"GitHub · Settings → Deploy keys\nGitLab · Settings → Repository → Deploy keys"}</Notice>
      <SettingsActions>
        <Button
          title="Copy public key"
          size="sm"
          icon={copied ? "check" : "clipboard-document"}
          disabled={disabled}
          onPress={() => void copy()}
        />
        <Button
          title="Replace key"
          size="sm"
          variant="ghost"
          busy={editor.busy === "rotate"}
          disabled={disabled}
          onPress={() => change("rotate")}
        />
        <Button
          title="Delete key"
          size="sm"
          variant="danger"
          busy={editor.busy === "delete"}
          disabled={disabled}
          onPress={() => change("delete")}
        />
      </SettingsActions>
    </>
  );
}

function Repository({ editor, disabled }: { editor: Editor; disabled: boolean }) {
  const input = {
    editable: !disabled,
    autoCapitalize: "none" as const,
    autoCorrect: false,
    spellCheck: false,
    autoComplete: "off" as const,
  };

  return (
    <SettingsGroup>
      <Field
        {...input}
        label="Repository SSH URL"
        placeholder="git@host:org/repo.git"
        value={editor.url}
        onChangeText={editor.changeUrl}
      />
      <Field {...input} label="Branch" placeholder="main" value={editor.branch} onChangeText={editor.changeBranch} />
      <SettingsRow title="Host fingerprint">
        <Field
          {...input}
          label="Host fingerprint"
          hideLabel
          multiline
          submitBehavior="blurAndSubmit"
          placeholder="SHA256:…"
          value={editor.fingerprint}
          onChangeText={editor.changeFingerprint}
        />
        <Button
          title="Get fingerprint"
          size="sm"
          disabled={disabled || !editor.url.trim()}
          busy={editor.busy === "probe"}
          onPress={() => void editor.submit("probe")}
        />
        {!editor.trusted && (
          <Notice>Compare the fingerprint with your Git host’s documentation or ask your administrator.</Notice>
        )}
      </SettingsRow>
      {!editor.trusted && !!editor.fingerprint.trim() && (
        <SettingToggle
          title="I verified this host fingerprint independently"
          value={editor.verified}
          disabled={disabled}
          onChange={editor.setVerified}
        />
      )}
    </SettingsGroup>
  );
}
