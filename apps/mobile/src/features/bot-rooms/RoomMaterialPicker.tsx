import { Code, ConnectError } from "@connectrpc/connect";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { memberLabel } from "@canopy/client-state/room-members";
import { humanizeKey } from "@canopy/domain/humanize";
import { useLayoutEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useSession } from "../../state/session";
import { Button, Field, Notice } from "../../ui/components";
import { useColors, useTypography } from "../../ui/theme";
import { AttachmentChips } from "../attachments/AttachmentChips";
import { useAttachmentDraft } from "../attachments/useAttachmentDraft";
import { SettingsDisclosure } from "../settings/SettingsDisclosure";
import { SettingChoice, SettingToggle } from "../settings/SettingsGroup";
import { MaterialFields } from "./RoomEntryMaterials";

const sources = [
  { value: "file", label: "Upload a file" },
  { value: "attachment", label: "Existing attachment" },
  { value: "operation", label: "Operation result" },
];

const receiptFields = [
  "tool",
  "outcome",
  "call_status",
  "observed_at",
  "approval",
  "report",
  "target_turn_status",
  "delivery",
  "run_at",
  "cancelled",
];

const sourceKey = (s: ui.BotRoomMaterialSelection) =>
  s.operationId ? "operation:" + s.operationId.toLowerCase() : "attachment:" + s.attachmentId?.toLowerCase();

function materialSelections(kind: string, ids: string[], source: string, fields: string[]) {
  return kind === "file"
    ? ids.map((attachmentId) => create(ui.BotRoomMaterialSelectionSchema, { attachmentId }))
    : source.trim()
      ? [
          create(
            ui.BotRoomMaterialSelectionSchema,
            kind === "operation" ? { operationId: source.trim(), fields } : { attachmentId: source.trim() },
          ),
        ]
      : [];
}

interface Props {
  room: ui.BotRoom;
  selections: ui.BotRoomMaterialSelection[];
  onChange: (selections: ui.BotRoomMaterialSelection[]) => void;
  onIncomplete: (incomplete: boolean) => void;
  disabled: boolean;
}

export function RoomMaterialPicker(props: Props) {
  const { session } = useSession();

  return (
    <Picker
      key={JSON.stringify([session?.fingerprint, session?.deviceId, props.room.id, props.room.epoch])}
      {...props}
    />
  );
}

function useFilePicker(chooseFiles: () => Promise<void>, disabled: boolean) {
  const picking = useRef(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  async function pick() {
    if (picking.current || disabled) return;
    picking.current = true;
    setPickerOpen(true);

    try {
      await chooseFiles();
    } finally {
      picking.current = false;
      setPickerOpen(false);
    }
  }

  return { pick, pickerOpen };
}

function useMaterials({ room, selections, onChange, onIncomplete, disabled }: Props) {
  const { client, active, online, pairingSignal, expired } = useSession();
  const [kind, setKind] = useState("file");
  const [source, setSource] = useState("");
  const [fields, setFields] = useState(["outcome"]);
  const [previews, setPreviews] = useState<Record<string, ui.BotRoomMaterialPreview>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  const locked = !client || !online || disabled || room.archived;
  // The system file picker can return just before the app becomes active again.
  const lock = useRef(locked);
  useLayoutEffect(() => {
    lock.current = locked;

    return () => {
      lock.current = true;
    };
  }, [locked]);
  const files = useAttachmentDraft(undefined, { locked: () => lock.current || pairingSignal.aborted });

  const { pick, pickerOpen } = useFilePicker(files.pickFiles, locked || !active);

  const incomplete =
    busy || pickerOpen || files.files.length > 0 || !!source.trim() || selections.some((s) => !previews[sourceKey(s)]);

  useLayoutEffect(() => {
    onIncomplete(incomplete);
  }, [incomplete, onIncomplete]);
  useLayoutEffect(
    () => () => {
      pending.current?.abort();
    },
    [client],
  );

  function discard() {
    files.clear();
    setSource("");
    setError("");
  }

  async function preview(add: ui.BotRoomMaterialSelection[], restoring = false) {
    if (!client || locked || !active || pending.current || !room.members.length || !add.length) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, pairingSignal]);
    pending.current = controller;
    setBusy(true);
    setError("");

    try {
      const known = new Set(selections.map(sourceKey));
      const renewed = [];
      const next = { ...previews };

      for (const candidate of add) {
        const key = sourceKey(candidate);

        if (!restoring && known.has(key)) {
          setError("This material is already attached.");

          return;
        }

        known.add(key);

        const item = await client.domains.bots.previewBotRoomMaterial(
          { roomId: room.id, expectedEpoch: room.epoch, selection: candidate },
          { signal },
        );

        if (signal.aborted || lock.current) return;

        if (!item.sourceRevision || (restoring && candidate.sourceRevision !== item.sourceRevision)) {
          setError("The material changed. Remove it and preview the current revision.");

          return;
        }

        next[key] = item;
        renewed.push(create(ui.BotRoomMaterialSelectionSchema, { ...candidate, sourceRevision: item.sourceRevision }));
      }

      setPreviews(next);

      if (!restoring) {
        onChange([...selections, ...renewed]);
        discard();
      }
    } catch (cause) {
      if (signal.aborted) return;

      const error = ConnectError.from(cause);

      if (error.code === Code.Unauthenticated) void expired(client);
      else if (error.code === Code.InvalidArgument)
        setError("Could not preview this material for the group. Check the source and each member’s access.");
      else setError("Could not preview this material. Check the connection and retry.");
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  const candidates = materialSelections(kind, files.ids, source, fields);

  const remove = (key: string) => {
    setPreviews((old) => {
      const next = { ...old };
      delete next[key];

      return next;
    });
    onChange(selections.filter((other) => sourceKey(other) !== key));
  };

  return {
    kind,
    setKind,
    source,
    setSource,
    fields,
    setFields,
    locked: locked || !active,
    busy,
    error,
    pickerOpen,
    pick,
    files,
    preview,
    previews,
    candidates,
    discard,
    remove,
  };
}

function Picker(props: Props) {
  const { room, selections } = props;
  const picker = useMaterials(props);
  const { kind, setKind, source, setSource, fields, setFields, locked, busy, error, pickerOpen, pick, files } = picker;
  const { preview, previews, candidates, discard, remove } = picker;
  const c = useColors();
  const type = useTypography();

  return (
    <View style={{ gap: 8 }}>
      <SettingsDisclosure title="Share material">
        <SettingChoice
          title="Source"
          value={kind}
          options={sources}
          disabled={locked || busy || pickerOpen}
          onChange={(v) => {
            discard();
            setKind(v);
          }}
        />
        {kind === "file" ? (
          <>
            <Button
              title="Choose files"
              size="sm"
              disabled={locked || busy || pickerOpen}
              onPress={() => void pick()}
            />
            <AttachmentChips
              files={files.files}
              onRemove={(id) => {
                if (!busy && !locked) files.remove(id);
              }}
            />
            {files.blocker && <Notice>{files.blocker}</Notice>}
          </>
        ) : (
          <Field
            label={kind === "operation" ? "Operation ID" : "Attachment ID"}
            value={source}
            onChangeText={setSource}
            editable={!locked && !busy}
            autoCorrect={false}
            autoCapitalize="none"
          />
        )}
        {kind === "operation" && (
          <View>
            <Text style={[type.chrome, { color: c.text }]}>Fields to share</Text>
            {receiptFields.map((f) => (
              <SettingToggle
                key={f}
                title={humanizeKey(f)}
                value={fields.includes(f)}
                disabled={locked || busy}
                onChange={(v) => setFields((old) => (v ? [...old, f] : old.filter((k) => k !== f)))}
              />
            ))}
          </View>
        )}
        <Button
          title={busy ? "Preparing preview…" : "Preview material"}
          size="sm"
          disabled={
            locked ||
            busy ||
            pickerOpen ||
            !room.members.length ||
            !candidates.length ||
            selections.length + candidates.length > 16 ||
            !!files.blocker ||
            (kind === "operation" && !fields.length)
          }
          onPress={() => void preview(candidates)}
        />
        {(!!source.trim() || !!files.files.length) && (
          <Button title="Discard selection" size="sm" variant="ghost" disabled={busy || locked} onPress={discard} />
        )}
      </SettingsDisclosure>
      {error && <Notice error>{error}</Notice>}
      {!!selections.length && (
        <Text style={[type.small, { color: c.text }]}>
          Sending shares this material with {room.members.map((m) => memberLabel(m, room.members)).join(", ")}.
        </Text>
      )}
      {selections.map((s) => {
        const key = sourceKey(s);
        const item = previews[key];

        return (
          <View key={key} style={{ gap: 4 }}>
            <Text selectable style={[type.chrome, { color: c.text }]}>
              {item?.label || s.operationId || s.attachmentId}
            </Text>
            <Text selectable style={[type.small, { color: c.muted }]}>
              Revision {s.sourceRevision}
            </Text>
            {item ? (
              <MaterialFields json={item.previewJson} fields={item.fields} />
            ) : (
              <Button
                title="Review preview"
                disabled={locked || busy}
                size="sm"
                onPress={() => void preview([s], true)}
              />
            )}
            <Button title="Remove" variant="ghost" size="sm" disabled={locked || busy} onPress={() => remove(key)} />
          </View>
        );
      })}
    </View>
  );
}
