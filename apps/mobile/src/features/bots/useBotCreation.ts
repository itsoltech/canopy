import { useEffect, useMemo, useRef, useState } from "react";
import { router, useIsFocused, useLocalSearchParams, usePreventRemove } from "expo-router";
import { randomUUID } from "expo-crypto";
import { equals } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import { nameError, normalizeColor } from "@canopy/client-state/bot-draft";
import { starterName } from "@canopy/client-state/discovery/bot-starters";
import { useSession } from "../../state/session";
import { useBotList, useKnownBots } from "../../state/bot-list";
import { confirm } from "../../ui/Confirm";
import { useDiscoveryInput, useGuide } from "../explore/actions";
import { useUpdateBlocker } from "../updates/useUpdateBlocker";
import { botStarter, botStarters, starterConfiguration, type BotStarter } from "./bot-starters";
import { useBotCreationModel } from "./useBotCreationModel";

export const instructionLimit = 32_000;

type Attempt = { configuration: bots.BotConfiguration; id: string };

type Edit = {
  draft: bots.BotConfiguration;
  named: boolean;
  placementChosen: boolean;
  attempt?: Attempt;
};

function useBotSubmission(dirty: boolean, guided: boolean) {
  const { client, botDirectory } = useSession();
  const { discovery } = useLocalSearchParams<{ discovery?: string }>();
  const focused = useIsFocused();
  const [saved, setSaved] = useState<{ id: string; starter: string }>();
  const [discarded, setDiscarded] = useState(false);
  const leaving = discarded || !!saved;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  useUpdateBlocker(() => !leaving && (dirty || busy));

  const disable = usePreventRemove(!leaving && (dirty || busy), ({ repeat }) => {
    if (busy) return;

    confirm({
      title: "Discard changes?",
      description: "You’ll lose the unsaved settings for every role in this form.",
      confirm: "Discard changes",
      action() {
        setDiscarded(true);
        repeat();
      },
    });
  });

  // Opening a notification during creation must not replace the destination of that notification.
  const opened = useRef(false);
  useEffect(() => {
    if (!saved || !focused || opened.current) return;
    opened.current = true;
    disable();
    const handle = guided && discovery ? { discovery } : {};
    router.replace({ pathname: "/bot/[id]", params: { ...saved, ...handle } });
  }, [saved, focused, disable, discovery, guided]);

  async function submit(role: BotStarter, attempt: Attempt, remember: () => void) {
    if (!client || request.current || leaving) return;
    const controller = new AbortController();
    request.current = controller;
    remember();
    setBusy(true);
    setError("");

    try {
      const result = await client.api.createBot(
        { configuration: attempt.configuration, clientRequestId: attempt.id },
        { timeoutMs: 20_000, signal: controller.signal },
      );

      if (controller.signal.aborted) return;

      if (!result.bot) throw new Error("Missing created bot");
      botDirectory.created(result.bot);
      setSaved({ id: result.bot.id, starter: role.slug });
    } catch {
      if (controller.signal.aborted) return;
      setError("Could not confirm bot creation. Check your connection and retry.");
      request.current = null;
      setBusy(false);
    }
  }

  return { busy, error, submit, clearError: () => setError("") };
}

export function useBotCreation() {
  const seed = useDiscoveryInput("bot");
  const [input] = useState(seed);
  const guide = useGuide();
  const imported = input?.instructions;
  const initial = botStarter(input?.role ?? null) ?? (imported !== undefined ? botStarter("custom") : undefined);
  const [current, setCurrent] = useState(initial);
  const guided = guide.active && imported === undefined;
  const [choosing, setChoosing] = useState(!initial || guided);
  const [edits, setEdits] = useState<Partial<Record<BotStarter["slug"], Edit>>>({});
  const { online } = useSession();
  const names = useBotList();
  const known = useKnownBots(names.data?.bots);

  const existing = useMemo(
    () => known.filter((bot) => !bot.nodeId).map((bot) => bot.configuration?.name ?? ""),
    [known],
  );

  const role = current ?? botStarters[0];
  const edit = edits[role.slug];
  const prefilled = imported !== undefined && role === initial;
  const submission = useBotSubmission(!!imported || !!Object.keys(edits).length, guided);
  const suggested = useMemo(() => starterName(role, existing), [role, existing]);

  const draft = useMemo(() => {
    if (edit?.named) return edit.draft;
    const config = edit?.draft ?? starterConfiguration(role, prefilled ? imported : undefined);

    return { ...config, name: suggested };
  }, [edit, role, prefilled, imported, suggested]);

  const model = useBotCreationModel(draft, !!edit?.placementChosen, !choosing && online);
  const name = draft.name.trim().normalize("NFC");
  const color = normalizeColor(draft.color);
  const configuration = { ...model.config, name, color: color ?? draft.color };

  const retry =
    edit?.attempt && equals(bots.BotConfigurationSchema, edit.attempt.configuration, configuration)
      ? edit.attempt
      : undefined;

  const nameIssue = useMemo(() => nameError(name, retry ? [] : existing), [name, retry, existing]);
  const tooLong = draft.instructions.length > instructionLimit;
  const valid = !choosing && online && !model.issue && !nameIssue && !!color && !tooLong && (names.loaded || !!retry);

  function choose(next?: BotStarter) {
    if (submission.busy) return;
    submission.clearError();

    if (next) setCurrent(next);
    setChoosing(!next);
  }

  function change(next: bots.BotConfiguration, placementChosen = false, attempt = edit?.attempt) {
    if (submission.busy) return;
    submission.clearError();
    setEdits((all) => ({
      ...all,
      [role.slug]: {
        draft: next,
        named: !!edit?.named || draft.name !== next.name || !!attempt,
        placementChosen: !!edit?.placementChosen || placementChosen,
        attempt,
      },
    }));
  }

  function save() {
    if (!valid || submission.busy) return;
    // Keep the submitted name and resolved placement stable through a lost response and role switches.
    const attempt = retry ?? { configuration, id: randomUUID() };
    void submission.submit(role, attempt, () => change(configuration, true, attempt));
  }

  return {
    choosing,
    current,
    choose,
    role,
    draft,
    change,
    prefilled,
    tooLong,
    model,
    online,
    valid,
    save,
    busy: submission.busy,
    error: submission.error,
    loadingNames: !names.loaded && !names.error && !retry,
    nameIssue: name || edit?.named ? nameIssue : undefined,
    retryNames: !names.loaded && names.error && !retry ? names.reload : undefined,
  };
}

export type BotCreation = ReturnType<typeof useBotCreation>;
