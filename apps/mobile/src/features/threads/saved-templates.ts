import { randomUUID } from "expo-crypto";
import { decodeTemplates, validTemplate } from "@canopy/client-state/discovery/answer-records";
import { withAnswerStorage } from "./answer-storage";

export function savedTemplates(scope: string) {
  return withAnswerStorage(scope, "templates", (raw) =>
    decodeTemplates(raw ?? "[]")
      .filter(validTemplate)
      .sort((a, b) => a.name.localeCompare(b.name)),
  );
}

export function saveTemplate(scope: string, name: string, message: string) {
  return withAnswerStorage(scope, "templates", async (raw, write) => {
    const item = { id: randomUUID(), name: name.trim(), message: message.trim() };

    if (!validTemplate(item)) throw new Error("Invalid template");
    await write(JSON.stringify([...decodeTemplates(raw ?? "[]"), item]));
  });
}

export function removeTemplate(scope: string, id: string) {
  return withAnswerStorage(scope, "templates", async (raw, write) => {
    const rows = decodeTemplates(raw ?? "[]").filter((item) => item.id !== id);
    await write(rows.length ? JSON.stringify(rows) : null);
  });
}
