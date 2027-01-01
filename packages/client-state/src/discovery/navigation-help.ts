import type { navigationViewDefaults } from "../device-view.ts";
import { intentWords } from "./intent.ts";
import { tips } from "./tips.ts";

type Toggle = keyof typeof navigationViewDefaults | "tipsAndExamples";

interface NavigationHelp {
  key: Toggle;
  title: string;
  matches: (subject: string, question: string) => boolean;
  threads?: boolean;
}

interface NavigationStatus {
  text: string;
  target?: Toggle;
}

// Check the specific device preferences before a general question about suggestions.
const suggestions = /\b(?:suggestions?|sugesti\w*|podpowiedzi)\b/;
const tipNames = /\b(?:tips|hints|suggestions|tipy|wskazowki|porady|podpowiedzi|sugestie)\b/;

const tipSettings =
  /\b(?:examples|przyklady|settings|again|back|all|wszystkie|phone|off|turn|enabled?|disabled?|hide|hidden|stop|restore|find|ukry\w*|przywroc\w*|wy?lacz\w*)\b/;

const controls: NavigationHelp[] = [
  {
    key: "repeatSuggestions",
    title: "Suggestions for repeated tasks",
    matches: (subject) =>
      (suggestions.test(subject) || /\bsuggest\b/.test(subject)) &&
      /\b(?:repeat|recurr|schedul|powtarza|regularn|cykliczn|harmonogram)/.test(subject),
    threads: true,
  },
  {
    key: "taskSuggestions",
    title: "Task suggestions",
    matches: (subject) => suggestions.test(subject) && /\b(?:thread|task|file|link|watk|plik|zada)/.test(subject),
    threads: true,
  },
  {
    key: "tipsAndExamples",
    title: tips.label,
    matches: (subject, question) =>
      tipNames.test(subject) &&
      (!subject.includes(" ") || tipSettings.test(subject) || /\bturn (?:on|off)\b/i.test(question)),
  },
  {
    key: "showTodayView",
    title: "Today",
    matches: (subject) => /\btoday\b|plan dnia/.test(subject),
    threads: true,
  },
  {
    key: "showExplore",
    title: "Explore Canopy",
    matches: (subject, question) =>
      /\bexplore canopy\b/i.test(question) ||
      /\bexplore$|\bexplore\b.*\b(?:sidebar|navigation|shortcut|hidden|skrot)|bibliotek.*przyklad/.test(subject),
  },
];

// A date can qualify another task. Open Today only when the subject is the day or its plan.
const dayPlan = new Set(
  "today plan planned day agenda tasks task schedule scheduled priorities priority work focus pending decisions due need needs attention next up list todo open find see view mam dnia zrobienia zrobic zaplanowane priorytety liscie".split(
    " ",
  ),
);

export function navigationHelp(question: string) {
  const words = intentWords(question);
  const subject = words.join(" ");
  const control = controls.find((option) => option.matches(subject, question));

  if (!control) return;

  const visibility =
    /\b(hide|sidebar|navigation|visibility|toggle|disable|enable|settings|turn (on|off)|remove today)\b|\bshow today[?!.]*$|ukry|schowa|włącz|wyłącz|pask|ustawieni|nawigac/i;

  const openToday =
    control.key === "showTodayView" && !visibility.test(question) && !/\b(?:shortcut|skrot|wy?lacz)/.test(subject);

  if (openToday && !words.every((word) => dayPlan.has(word))) return;

  return { ...control, openToday };
}

export function navigationTarget(value: string | null) {
  return controls.find((option) => option.key === value)?.key;
}

/** A hidden device preference keeps its saved value. Link to the account switch until it is visible again. */
export function navigationStatus(
  { key, title }: NavigationHelp,
  view: typeof navigationViewDefaults | undefined,
  tipsAndExamples: boolean | undefined,
  client: "web" | "mobile",
): NavigationStatus {
  const source = client === "mobile" ? "Tools" : "the command palette";
  const open = `You can open ${title} from ${source}.`;

  if (key !== "showTodayView" && tipsAndExamples === undefined)
    return { text: key === "showExplore" ? `${tips.unavailable} ${open}` : tips.unavailable };

  if (key === "tipsAndExamples")
    return {
      text: `${tipsAndExamples ? "Enabled" : "Disabled"} on all your devices. Manage guides and suggestions in Settings → Appearance → Navigation.`,
      target: key,
    };

  if (key !== "showTodayView" && !tipsAndExamples) {
    const state = key === "showExplore" ? `The shortcut is hidden. ${open}` : "Automatic suggestions are off.";

    return {
      text: `${state} Turn on ${tips.label} in Settings → Appearance → Navigation to change this device’s preference.`,
      target: "tipsAndExamples",
    };
  }

  if (!view) return { text: "Checking settings…" };

  if (key === "showTodayView" || key === "showExplore") {
    const state = view[key] ? "Shortcut enabled on this device." : "Shortcut hidden on this device.";
    const plan = key === "showTodayView" ? " Your plan and scheduled tasks stay in place." : "";

    return { text: `${state}${plan} ${open}`, target: key };
  }

  const state = view[key] ? "Enabled" : "Disabled";

  const effect =
    key === "taskSuggestions"
      ? "This setting controls examples and suggested actions for files and links in new threads."
      : view[key]
        ? "Turning this off clears the task patterns Canopy uses to suggest schedules."
        : "Turn this on to let Canopy suggest schedules for tasks you repeat.";

  return { text: `${state} on this device. ${effect}`, target: key };
}
