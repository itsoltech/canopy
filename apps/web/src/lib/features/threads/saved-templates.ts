import { parseObject, str } from "#lib/shared/json.ts";
import { hasCredentials, messageProblem } from "./reuse-message.ts";

export interface SavedTemplate {
  id: string;
  name: string;
  message: string;
}

// Each template has its own entry so writes in another window cannot replace the rest of the list.
export const templatePrefix = (scope: string) => `canopy:thread-template:v1:${encodeURIComponent(scope)}:`;

export function saveTemplate(scope: string, name: string, message: string) {
  const key = templatePrefix(scope) + crypto.randomUUID();
  localStorage.setItem(key, JSON.stringify({ name: name.trim(), message: message.trim() }));
}

export function savedTemplates(scope: string) {
  const templates: SavedTemplate[] = [];
  const prefix = templatePrefix(scope);

  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index);

    if (!key?.startsWith(prefix)) continue;
    const id = key.slice(prefix.length);
    const value = parseObject(localStorage.getItem(key) ?? "");
    const name = str(value["name"]).trim();
    const message = str(value["message"]).trim();

    if (!id || !name || !message || hasCredentials(name) || messageProblem(message)) continue;
    templates.push({ id, name, message });
  }

  return templates.sort((a, b) => a.name.localeCompare(b.name));
}

export function removeTemplate(scope: string, template: SavedTemplate) {
  localStorage.removeItem(templatePrefix(scope) + template.id);
}
