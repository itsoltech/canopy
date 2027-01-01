import { findTask, searchTasks } from "./catalog.ts";
import { intentWords } from "./intent.ts";
import { messageQuestion } from "./message-check.ts";

export const glossary = [
  ["Thread", "One conversation about a task. Return to it to find the result or ask a follow-up."],
  ["Bot", "An assistant you can keep talking to, with a role and instructions you choose."],
  ["Project", "A place for the files and conversations you work on together."],
  ["Skill", "Instructions you can reuse, such as a preferred report format."],
  ["Connector", "A link to a service like Slack. You choose which projects and bots can use it."],
  ["Automation", "A task that runs at a scheduled time or a workflow that reacts to an event."],
  ["Worker", "The part of Canopy that runs agents on a computer you choose."],
];

export const questions = [
  {
    question: "Can Canopy work while I sleep?",
    words:
      /\b(sleep|overnight|asleep|in the background|at night)\b|\b(while|when)\b.*\baway\b|kiedy śpię|w nocy|gdy śpię/i,
    answer:
      "Yes, while Canopy and the computer running the agent are on. Schedule a message and read the reply in its thread. A request for approval waits for you.",
    id: "reminder",
  },
  {
    question: "How do I use Canopy on my phone?",
    words: /\b(phone|mobile|android|iphone|ios|ipad)\b|telefon/i,
    answer:
      "Choose Pair a phone and scan the code in the Canopy mobile app. Use Wi-Fi or a VPN that both devices share. Pairing can turn on network access.",
    id: "phone",
  },
  {
    question: "How do I reuse the same report format?",
    words: /\b(reuse|consistently|same report|report format)\b|formatem|formacie|szablon/i,
    answer:
      "Under a completed reply, choose Use again → Save as skill. Review the instructions and assign the skill to the computer that runs your agent.",
    id: "skill",
  },
  {
    question: "Can Canopy control desktop apps?",
    words: /\b(desktop|programs|applications|apps|screen)\b|obsługiwać program|pulpit/i,
    answer:
      "Agent Desktop can see your screen and interact with apps on a supported computer. Close private windows first. Choose Ask first to review requests for access.",
    id: "desktop",
  },
  {
    question: "Should I use a thread or a bot?",
    words: /\bthreads?\b.*\bbots?\b|\bbots?\b.*\bthreads?\b/i,
    answer:
      "Start a thread to work on one task. Create a bot to keep talking to the same assistant with its own instructions and accounts.",
    id: "personal-bot",
  },
];

export const commonQuestions = [
  messageQuestion,
  ...questions.map((item) => item.question),
  "How do I turn tips and examples on or off?",
  "How do I hide task suggestions?",
];

export function helpResult(query: string) {
  const words = intentWords(query);
  const term = words.length === 1 && glossary.find(([name]) => name && name.toLowerCase() === words[0]);

  if (term) return { text: term[1], examples: [] };

  const subject = words.join(" ");

  // Let Ask search the available settings before a broad FAQ keyword like "desktop" or "format" wins.
  if (/\b(settings|change|notifications?|alerts?|time format)\b/.test(subject))
    return { text: undefined, examples: [] };

  const examples = searchTasks(query);
  const faq = questions.find((item) => item.words.test(query) || item.words.test(subject));
  const answer = faq && findTask(faq.id);

  if (faq && answer && (!examples.length || examples[0] === answer || query === faq.question))
    return { text: faq.answer, examples: [answer] };

  return { text: examples[0]?.needs, examples: examples.slice(0, 3) };
}
