import { useLayoutEffect, useRef, useState } from "react";
import { View } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";
import { Code, ConnectError } from "@connectrpc/connect";
import { ui, type bots } from "@canopy/contracts";
import { mascotGenerationTimeoutMs, maxMascotPromptLength, parseCustomMascotShape } from "@canopy/domain/bot-mascot";
import { modelDisplayName } from "@canopy/domain/model-name";
import { useSession } from "../../state/session";
import { Button, Field, Notice, Sheet } from "../../ui/components";
import { useSettingsResource } from "../settings/resource";
import { MascotAvatar } from "./BotAvatar";
import { MascotReferencePicker, type MascotReference } from "./MascotReferencePicker";

type ModelSelection = Pick<bots.BotConfiguration, "provider" | "providerInstance" | "workerId" | "model" | "effort">;

type GenerationTarget = { botId: string } | ModelSelection;

export type MascotGeneration = ({ draft: ModelSelection } | { bot: bots.Bot; allowReference: boolean }) & {
  issue?: string | undefined;
};

function modelSelection(config: ModelSelection) {
  const { provider, providerInstance, workerId, model, effort } = config;

  return { provider, providerInstance, workerId, model, effort };
}

export function BotMascotGenerator({
  current,
  generation,
  disabled,
  onPick,
}: {
  current: bots.BotConfiguration;
  generation: MascotGeneration;
  disabled: boolean;
  onPick: (shape: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const { session } = useSession();

  const { data: capabilities } = useSettingsResource("GetClientCapabilities", (api, signal) =>
    api.getClientCapabilities({}, { signal }),
  );

  if (!capabilities?.methods.includes(ui.GatewayService.method.generateBotMascot.name)) return null;

  const bot = "bot" in generation ? generation.bot : undefined;
  const config = "draft" in generation ? generation.draft : generation.bot.configuration;
  const model = config && modelSelection(config);
  const target = bot ? { botId: bot.id } : model;
  const allowReference = capabilities.botMascotReferenceImage && ("draft" in generation || generation.allowReference);

  const scope = JSON.stringify([
    session?.deviceId,
    bot?.id,
    model,
    modelSelection(current),
    current.shape,
    allowReference,
  ]);

  const description = modelDescription(model?.model, !!bot);
  const issue = generation.issue || (bot && !model?.model ? "Save a model for this bot to generate a mascot." : "");

  return (
    <View style={{ alignSelf: "center", maxWidth: "100%" }}>
      <Button
        title="Generate mascot"
        variant="ghost"
        icon="sparkles"
        size="sm"
        reserveTouchTarget
        multiline
        disabled={disabled}
        onPress={() => setOpen(true)}
      />
      {open && target && (
        <MascotGenerationSheet
          key={scope}
          target={target}
          allowReference={allowReference}
          color={current.color}
          description={description}
          issue={issue}
          disabled={disabled}
          onClose={() => setOpen(false)}
          onPick={onPick}
        />
      )}
    </View>
  );
}

function modelDescription(model: string | undefined, saved: boolean) {
  if (!model) return "";
  const name = modelDisplayName(model);

  return saved ? `Uses ${name} from the bot’s saved settings.` : `Uses ${name}.`;
}

function generationFailure(cause: unknown, withImage: boolean) {
  const error = ConnectError.from(cause);

  if (withImage) {
    switch (error.rawMessage) {
      case "Could not read the reference image. Choose a different image.":
      case "The reference image is too small for Grok. Choose a larger image.":
      case "Choose a native Grok instance or remove the reference image.":
      case "Update the Grok CLI or remove the reference image.":
      case "Update the worker to generate a shape from an image.":
      case "Could not generate a shape from the image. Try again with a model that supports images.":
        return error.rawMessage;
    }
  }

  switch (error.code) {
    case Code.Unimplemented:
      return "Mascot generation is unavailable. Update Canopy on the bot’s computer.";
    case Code.DeadlineExceeded:
      return "Mascot generation took too long. Try again.";
    case Code.Unavailable:
      return "Mascot generation is unavailable. Check the worker and try again.";
    default:
      return "Could not generate a mascot. Try again.";
  }
}

function useMascotRequest(target: GenerationTarget) {
  const { client, online } = useSession();
  const request = useRef<AbortController | null>(null);
  const [shape, setShape] = useState("");
  const [requestClient, setRequestClient] = useState<typeof client>(null);
  const [error, setError] = useState("");
  const busy = !!client && requestClient === client;

  useLayoutEffect(
    () => () => {
      request.current?.abort();
      request.current = null;
    },
    [client],
  );

  function stop() {
    const active = request.current;
    request.current = null;
    active?.abort();
    setRequestClient(null);
  }

  function clearPreview() {
    if (request.current) stop();

    setError("");
    setShape("");
  }

  async function generate(prompt: string, referenceImage?: Uint8Array) {
    if (!client || !online || request.current) return;
    const active = new AbortController();
    request.current = active;
    setRequestClient(client);
    setError("");

    try {
      const { shape: generated } = await client.api.generateBotMascot(
        { ...target, prompt, referenceImage },
        { signal: active.signal, timeoutMs: mascotGenerationTimeoutMs },
      );

      if (request.current !== active) return;

      if (parseCustomMascotShape(generated)) setShape(generated);
      else setError("Could not preview this mascot. Try a simpler description.");
    } catch (cause) {
      if (request.current === active) setError(generationFailure(cause, !!referenceImage));
    } finally {
      if (request.current === active) {
        request.current = null;
        setRequestClient(null);
      }
    }
  }

  return { online, connected: !!client, busy, error, shape, clearPreview, generate, stop };
}

function MascotGenerationSheet({
  target,
  allowReference,
  color,
  description,
  issue,
  disabled,
  onClose,
  onPick,
}: {
  target: GenerationTarget;
  allowReference: boolean;
  color: string;
  description: string;
  issue?: string | undefined;
  disabled: boolean;
  onClose: () => void;
  onPick: (shape: string) => void;
}) {
  const [prompt, setPrompt] = useState("");
  const [reference, setReference] = useState<MascotReference>();
  const [reading, setReading] = useState(false);
  const { online, connected, busy, error, shape, clearPreview, generate, stop } = useMascotRequest(target);
  const problem = online ? issue : "You’re offline. Reconnect to generate a mascot.";
  const canGenerate = connected && !problem && !disabled && !reading && !!(prompt.trim() || reference);

  function close() {
    stop();
    onClose();
  }

  return (
    <Sheet
      title="Generate mascot"
      visible
      scroll="track-visibility"
      onClose={close}
      footer={
        <Button
          title="Use mascot"
          variant="primary"
          disabled={!shape || busy || disabled || reading}
          onPress={() => {
            if (!shape || busy || disabled || reading) return;
            onPick(shape);
            close();
          }}
        />
      }
    >
      <Field
        label={reference ? "Describe your mascot (optional)" : "Describe your mascot"}
        placeholder="A sleepy fox with pointed ears"
        multiline
        maxLength={maxMascotPromptLength}
        returnKeyType="default"
        editable={!busy && !disabled}
        value={prompt}
        style={{ minHeight: 88, maxHeight: 144, textAlignVertical: "top" }}
        onChangeText={(text) => {
          setPrompt(text);
          clearPreview();
        }}
      />
      {allowReference && (
        <MascotReferencePicker
          disabled={busy || disabled}
          reading={reading}
          onReading={setReading}
          value={reference}
          onChange={(value) => {
            setReference(value);
            clearPreview();
          }}
        />
      )}
      {description ? <Notice>{description}</Notice> : null}
      {problem ? <Notice>{problem}</Notice> : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <Button
          title={busy ? "Generating…" : "Generate"}
          icon="sparkles"
          busy={busy}
          disabled={!canGenerate}
          onPress={() => {
            if (!canGenerate) return;
            void KeyboardController.dismiss();
            void generate(prompt.trim(), reference?.data);
          }}
        />
        {busy && <Button title="Stop" label="Stop generation" variant="ghost" onPress={stop} />}
      </View>
      {error ? <Notice error>{error}</Notice> : null}
      {shape && (
        <View style={{ alignSelf: "center" }}>
          <MascotAvatar
            id="generated"
            name="Generated mascot preview"
            shape={shape}
            color={color}
            size={112}
            morphShape
          />
        </View>
      )}
    </Sheet>
  );
}
