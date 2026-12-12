import { useLayoutEffect, useRef, useState } from "react";
import { randomUUID } from "expo-crypto";
import { Code, ConnectError } from "@connectrpc/connect";
import type { bots, ui } from "@canopy/contracts";
import { eligibleBots, memberLabel, type RoomBot } from "@canopy/client-state/room-members";
import { plural } from "@canopy/domain/humanize";
import { useBotList } from "../../state/bot-list";
import { useSession } from "../../state/session";
import { useAppearance } from "../../state/appearance";
import { Button, Field, Notice, Sheet } from "../../ui/components";
import { PickerSheet, SelectField, type PickerOption } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";

interface EditorProps {
  room?: ui.BotRoom;
  onClose: () => void;
  onSaved: (room: ui.BotRoom) => void;
}

function RoomChoice({
  label,
  options,
  value,
  onSelect,
  disabled = false,
  selected,
  placeholder,
}: {
  label: string;
  options: PickerOption<string>[];
  value: string;
  onSelect: (id: string) => void;
  disabled?: boolean;
  selected?: string[];
  placeholder: string;
}) {
  const [open, setOpen] = useState(false);
  const anchor = usePickerAnchor();
  const title = selected?.length ? plural(selected.length, "member") : options.find((o) => o.value === value)?.label;

  return (
    <>
      <SelectField
        ref={anchor}
        label={label}
        value={title ?? placeholder}
        disabled={disabled || !options.length}
        expanded={open}
        onPress={() => setOpen(true)}
      />
      <PickerSheet
        anchor={anchor}
        title={label}
        visible={open}
        sections={[{ options }]}
        value={value}
        {...(selected && { selected })}
        {...(options.length > 6 && { search: `Search ${label.toLowerCase()}` })}
        onSelect={onSelect}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

function useRoomSave(onSaved: EditorProps["onSaved"]) {
  const { client, queries } = useSession();
  const controller = useRef<AbortController | null>(null);
  const pending = useRef({ body: "", id: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useLayoutEffect(() => () => controller.current?.abort(), [client]);

  async function save(room: ui.BotRoom | undefined, name: string, members: string[], lead: string) {
    if (!client || controller.current) return;
    const run = new AbortController();
    controller.current = run;
    setBusy(true);
    setError("");

    try {
      const selection = { name: name.trim(), memberBotIds: members, ...(lead && { leadBotId: lead }) };
      const body = JSON.stringify(selection);

      if (body !== pending.current.body) pending.current = { body, id: randomUUID() };
      const options = { signal: run.signal, timeoutMs: 20_000 };
      const api = client.domains.bots;

      const view = room
        ? await api.updateBotRoom({ roomId: room.id, expectedEpoch: room.epoch, ...selection }, options)
        : await api.createBotRoom({ clientRequestId: pending.current.id, ...selection }, options);

      if (run.signal.aborted || queries.disposed) return;

      if (!view.room) throw new Error("Missing room");
      queries.invalidate((key) => key.startsWith("ListBotRooms:"));
      onSaved(view.room);
    } catch (cause) {
      if (!run.signal.aborted && !queries.disposed) {
        const { code } = ConnectError.from(cause);
        setError(
          code === Code.InvalidArgument || code === Code.NotFound
            ? "Could not save this group. Reopen the form and check the name and members."
            : "Could not confirm the save. Check the connection and retry.",
        );
      }
    } finally {
      if (!run.signal.aborted) setBusy(false);
      controller.current = null;
    }
  }

  return { busy, error, save };
}

function editorMembers(
  eligible: RoomBot[],
  original: ui.BotRoom | undefined,
  bots: readonly bots.Bot[],
  selected: string[],
) {
  const members = [...eligible];

  for (const id of selected) {
    if (!members.some((m) => m.botId === id))
      members.push(
        original?.members.find((m) => m.botId === id) ?? {
          botId: id,
          name: bots.find((b) => b.id === id)?.configuration?.name || id,
        },
      );
  }

  return members;
}

function MemberChoices({
  members,
  eligible,
  selected,
  lead,
  toggle,
  setLead,
  busy,
}: {
  members: RoomBot[];
  eligible: RoomBot[];
  selected: string[];
  lead: string;
  toggle: (id: string) => void;
  setLead: (id: string) => void;
  busy: boolean;
}) {
  const options = members.map((m) => ({ value: m.botId, label: memberLabel(m, members) }));

  return (
    <>
      <RoomChoice
        label="Members"
        options={options.map((o) => ({
          ...o,
          ...(!eligible.some((m) => m.botId === o.value) && { description: "Unavailable" }),
          disabled:
            !selected.includes(o.value) && (selected.length >= 32 || !eligible.some((m) => m.botId === o.value)),
        }))}
        selected={selected}
        value=""
        placeholder="Choose members"
        onSelect={toggle}
        disabled={busy}
      />
      <RoomChoice
        label="Default lead"
        options={[{ value: "", label: "Choose when sending" }, ...options.filter((o) => selected.includes(o.value))]}
        value={lead}
        onSelect={setLead}
        placeholder="Choose when sending"
        disabled={busy || !selected.length}
      />
    </>
  );
}

export function RoomEditor({ room, onSaved, onClose }: EditorProps) {
  const { online } = useSession();
  const { botsEnabled } = useAppearance();
  const list = useBotList();
  const [original] = useState(room);
  const [name, setName] = useState(original?.name ?? "");
  const [selected, setSelected] = useState(original?.members.map((m) => m.botId) ?? []);
  const [lead, setLead] = useState(original?.leadBotId ?? "");
  const { busy, error, save } = useRoomSave(onSaved);
  const eligible = eligibleBots(list.data?.bots ?? []);
  const members = editorMembers(eligible, original, list.data?.bots ?? [], selected);

  const changed =
    original &&
    (selected.length !== original.members.length || original.members.some((m) => !selected.includes(m.botId)));

  const stale = room && (room.epoch !== original?.epoch || room.archived);
  const unavailable = selected.some((id) => !eligible.some((b) => b.botId === id));

  const valid =
    online && !list.error && list.loaded && !unavailable && !stale && name.trim() && selected.length && botsEnabled;

  const title = original ? "Edit group" : "Create group";

  function toggle(id: string) {
    setSelected(selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id]);

    if (lead === id) setLead("");
  }

  return (
    <Sheet
      visible
      title={title}
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <>
          {!!error && <Notice error>{error}</Notice>}
          <Button
            title={original ? "Save changes" : "Create group"}
            busy={busy}
            disabled={!valid}
            variant="primary"
            onPress={() => {
              if (valid) void save(original, name, selected, lead);
            }}
          />
        </>
      }
    >
      <Field label="Group name" maxLength={128} value={name} onChangeText={setName} editable={!busy} />
      {members.length > 0 && (
        <MemberChoices
          members={members}
          eligible={eligible}
          selected={selected}
          lead={lead}
          toggle={toggle}
          setLead={setLead}
          busy={busy}
        />
      )}
      {!members.length && !list.error && (
        <Notice>{list.loaded ? "Create a bot on this computer to start a group." : "Loading bots…"}</Notice>
      )}
      {!!list.error && (
        <>
          <Notice error>Could not load bots. Check the connection and retry.</Notice>
          <Button title="Retry loading bots" onPress={() => void list.reload().catch(() => undefined)} />
        </>
      )}
      {stale ? (
        <Notice>The group changed. Close this form and reopen it to edit the current members.</Notice>
      ) : unavailable && list.loaded ? (
        <Notice>Remove unavailable members to save this group.</Notice>
      ) : changed ? (
        <Notice>Changing members stops current work. Bots start with an empty chat history.</Notice>
      ) : null}
      {!online && <Notice>You’re offline. Reconnect to save this group.</Notice>}
    </Sheet>
  );
}
