import {
  streamDeck,
  type DidReceiveSettingsEvent,
  type KeyAction,
  type KeyDownEvent,
  type WillAppearEvent,
} from "@elgato/streamdeck";
import type { DeckSnapshot } from "@canopy/ui/stream-deck";
import { choice, keys, type DeckKey } from "./catalog.ts";
import { request } from "./client.ts";
import { keyImage } from "./image.ts";

type Settings = { choice?: string };

interface Visible {
  action: KeyAction<Settings>;
  key: DeckKey;
  image?: string;
}

const visible = new Map<string, Visible>();
let last: DeckSnapshot | null | undefined;
let polling = false;
let timer: ReturnType<typeof setTimeout> | undefined;

async function paint(entry: Visible) {
  const image = keyImage(entry.key, last);

  if (entry.image === image) return;
  entry.image = image;

  try {
    await entry.action.setImage(`data:image/svg+xml;base64,${Buffer.from(image).toString("base64")}`);
  } catch {
    delete entry.image;
    streamDeck.logger.warn("Could not update a Canopy key.");
  }
}

async function refresh() {
  if (polling || !visible.size) return;
  polling = true;
  clearTimeout(timer);
  const usage = Array.from(visible.values()).some(({ key }) => keys[key].command === "usage");
  const reply = await request(usage ? "metrics" : "snapshot");
  const snapshot = reply && reply !== true ? reply : null;

  if (last !== undefined && Boolean(last) !== Boolean(snapshot)) {
    streamDeck.logger.info(snapshot ? "Connected to Canopy." : "Canopy is offline.");
  }

  last = visible.size ? snapshot : undefined;
  await Promise.all(Array.from(visible.values(), paint));
  polling = false;

  if (visible.size) timer = setTimeout(() => void refresh(), 2000);
}

function show({ action, payload }: WillAppearEvent<Settings> | DidReceiveSettingsEvent<Settings>) {
  if (!action.isKey() || action.isInMultiAction()) return;
  const key = choice(action.manifestId, payload.settings.choice);

  if (!key) return;
  const entry = { action, key };
  visible.set(action.id, entry);

  if (last !== undefined) void paint(entry);
  void refresh();
}

streamDeck.actions.onWillAppear<Settings>(show);

streamDeck.settings.onDidReceiveSettings<Settings>(show);

streamDeck.actions.onWillDisappear(({ action }) => {
  visible.delete(action.id);

  if (visible.size) return;
  clearTimeout(timer);
  last = undefined;
});

async function press({ action, payload }: KeyDownEvent<Settings>) {
  const key = choice(action.manifestId, payload.settings.choice);

  if (!key || (await request(keys[key].command)) !== true) await action.showAlert();
  void refresh();
}

streamDeck.actions.onKeyDown<Settings>((event) => {
  void press(event).catch(() => streamDeck.logger.warn("Could not send key feedback."));
});

await streamDeck.connect();
