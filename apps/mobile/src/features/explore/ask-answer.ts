import type { ExploreTask } from "@canopy/client-state/discovery/catalog";
import { helpResult } from "@canopy/client-state/discovery/help";
import { asksAboutCapabilities, intentWords } from "@canopy/client-state/discovery/intent";
import { asksForMessageCheck, requestedTiming } from "@canopy/client-state/discovery/message-check";
import { timingLabel } from "@canopy/client-state/discovery/message-timing";
import { navigationHelp } from "@canopy/client-state/discovery/navigation-help";
import { matchesSettingsSection, type SettingsSection } from "@canopy/ui/settings";

export type NavigationControl = NonNullable<ReturnType<typeof navigationHelp>>;

type Answer =
  | { kind: "setup" }
  | { kind: "plan"; timing: string }
  | { kind: "navigation"; control: NavigationControl }
  | { kind: "help"; text?: string; examples: ExploreTask[] }
  | { kind: "settings"; sections: SettingsSection[]; topic?: string };

const settingsVerbs = new Set([
  "change",
  "open",
  "find",
  "settings",
  "enable",
  "disable",
  "wlacz",
  "wylacz",
  "wlaczyc",
  "wylaczyc",
  "ustawic",
]);

const glossaryNames = new Map([
  ["umiejetnosc", "skill"],
  ["konektor", "connector"],
  ["automatyzacja", "automation"],
  ["pracownik", "worker"],
]);

function mobileNavigation(query: string, subject: string) {
  const control = navigationHelp(query);

  if (control) return control;

  // “Today” can describe a separate task, like checking email.
  const view = subject.replace(/\b(tools|phone|shortcut|skrot|display)\b/g, "").trim();

  if (view === "today" || view === "explore")
    return navigationHelp(/\b(shortcut|skrot|display)\b/.test(subject) ? `show ${view}` : view);
}

function settingsMatches(subject: string, sections: readonly SettingsSection[]): Answer {
  const search = subject
    .replace(/^(?:go |up )/, "")
    .replace(/\b(dark|light) mode\b/g, "$1")
    .replace(/\brozmiar czcionki\b/g, "font size")
    .replace(/\bstref[ae] czasow[ae]\b/g, "time zone")
    .replace(/\bformat czasu\b/g, "time format");

  if (/^(appearance )?(navigation|nawigacj[ae])$/.test(search))
    return {
      kind: "settings",
      sections: sections.filter((s) => s.href === "/settings/appearance"),
      topic: "navigation",
    };

  const matches = sections.filter((section) => matchesSettingsSection(section, search));
  const exact = matches.find((section) => section.label.toLowerCase() === search);

  return { kind: "settings", sections: exact ? [exact] : matches.slice(0, 3) };
}

export function askAnswer(question: string, sections: readonly SettingsSection[]): Answer {
  const query = question.trim().replace(/\s+/gu, " ");

  if (asksForMessageCheck(question)) return { kind: "plan", timing: timingLabel(requestedTiming(question)) };

  const words = intentWords(query);
  const subject = words.filter((word) => !settingsVerbs.has(word)).join(" ");

  if (!subject && words.includes("settings")) return settingsMatches("general", sections);

  if (
    /^(threads|bots|watki|boty)$/.test(subject) &&
    (/\bturn (on|off)\b/i.test(query) || words.some((word) => /^(enable|disable|wy?lacz)/.test(word)))
  )
    return settingsMatches("general", sections);

  if (
    !subject ||
    asksAboutCapabilities(query) ||
    /^(features|capabilities|tools|available|connections|connected|here|possible|ready)$/.test(subject)
  )
    return { kind: "setup" };

  const control = mobileNavigation(query, subject);

  if (control) return { kind: "navigation", control };

  // Match a request like “check my email on my phone” before offering pairing instructions.
  const task = query.replace(/ (?:on (?:my |this )?(?:phone|iphone|android)|na (?:moim )?telefonie)[?!.]*$/i, "");
  const match = task === query ? undefined : helpResult(task);
  const { text, examples } = match?.text ? match : helpResult(glossaryNames.get(words.join(" ")) ?? query);

  if (examples[0]?.id === "phone") {
    return {
      kind: "help",
      examples,
      text: "This device is paired. To add another phone, open Devices and choose Pair a phone. Use a trusted network or VPN.",
    };
  }

  if (examples[0]?.id === "reminder" && text === examples[0].needs)
    return {
      kind: "help",
      examples,
      text: "Choose a thread or start a new one each time. Keep Canopy running. Queued work starts when your computer reconnects.",
    };

  if (text || examples.length) return { kind: "help", text, examples };

  return settingsMatches(subject, sections);
}
