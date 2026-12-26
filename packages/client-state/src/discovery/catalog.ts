import type { IconName } from "@canopy/domain/design/icon-names";
import type { TaskConnector } from "./task-access.ts";
import { intentWords, matchIntent } from "./intent.ts";
import { workflowExamples } from "./workflow-examples.ts";
import { destinationExamples } from "./destination-examples.ts";

export type TaskGroup =
  | "Everyday work"
  | "Documents"
  | "Development"
  | "Automations"
  | "Web"
  | "Assistants"
  | "Devices";

interface Example {
  id: string;
  title: string;
  group: TaskGroup;
  icon: IconName;
  keywords: string;
  /** A fictional user request and a short outcome, safe to show before setup. */
  message: string;
  result: string;
  needs: string;
  tip?: string;
}

export interface DraftExample extends Example {
  project?: boolean;
  connector?: TaskConnector;
  tool?: "browser" | "desktop";
  destination?: never;
}

export interface DestinationExample extends Example {
  destination: { href: string; label: string; module?: "threads" | "bots" };
}

export type ExploreTask = DraftExample | DestinationExample;

const drafts: DraftExample[] = [
  {
    id: "email",
    title: "Draft a follow-up email",
    group: "Everyday work",
    icon: "pencil-square",
    keywords: "email mail write prepare compose create notes meeting minutes follow up message draft reply",
    message:
      "Draft a follow-up email from these notes. Include the decision, the next step and who owns it. Do not send anything.\n\nWe chose the blue cover. Lee will share a proof by Friday.",
    result:
      "Subject: Friday’s cover proof\n\nHi team, we picked the blue cover. Lee will send a proof by Friday. Please flag any issues before we print.",
    needs: "You don’t need an email account.",
    tip: "To keep this format, choose Use again → Save as skill under the reply.",
  },
  {
    id: "weekly-summary",
    title: "Summarize this week’s changes",
    group: "Everyday work",
    icon: "calendar-days",
    keywords:
      "weekly summary report write draft create prepare last past every monday changes status update project digest schedule recurring repeat summarize catch up",
    message:
      "Summarize changes from the last 7 days. Use project notes or the changelog. List blockers, next steps and sources.",
    result:
      "Customers can now export invoices as PDFs. Checkout still fails on older phones. Test it on an older device.\n\nSources: CHANGELOG.md and status.md",
    needs: "Choose a project with a changelog or dated notes.",
    project: true,
    tip: "Check the first report, then choose Repeat weekly to review the schedule.",
  },
  {
    id: "slack-summary",
    title: "Catch up on Slack",
    group: "Everyday work",
    icon: "chat-bubble-left-right",
    keywords:
      "summarize read check slack user channel messages decisions unanswered questions daily summary morning every day catch up yesterday happened discussions updates conversation conversations channels recap",
    message:
      "Summarize yesterday’s messages in #launch on Slack. Link to decisions and open questions. Don’t post anything.",
    result: "Launch moved to Thursday. The team still needs someone to update the pricing page.",
    needs:
      "Slack User reads channels as you. Choose an account with access to the channel and replace #launch in the draft.",
    connector: "slack",
    tip: "After the first summary, choose Repeat daily. Review the time and channel before you save the schedule.",
  },
  {
    id: "inbox",
    title: "Find emails that need a reply",
    group: "Everyday work",
    icon: "chat-bubble-bottom-center-text",
    keywords:
      "inbox email mail gmail outlook google workspace microsoft 365 check review read urgent unread new correspondence unanswered messages overdue follow up pending reply",
    message:
      "Review yesterday’s inbox. List messages that need my reply, with the sender, deadline and a link. If several inboxes are available, ask me which to use first. Don’t send or change anything.",
    result: "The printer needs your approval by Thursday. Lee asked you to confirm the final page count.",
    needs: "Your email service must let the agent read your inbox. Check what it can access before connecting.",
    connector: "mail",
  },
  {
    id: "prepare-meeting",
    title: "Prepare for a meeting",
    group: "Everyday work",
    icon: "clipboard-document",
    keywords: "meeting agenda notes action items follow up outstanding next steps",
    message:
      "Build a short agenda from these notes. Put decisions first and list missing information.\n\nThe pilot ends Friday. We need a launch date. Sam is waiting for the support budget.",
    result: "Decide whether to extend the pilot. Agree on a launch date and ask who can confirm the support budget.",
    needs: "Use the sample notes or replace them with yours.",
  },
  {
    id: "compare-documents",
    title: "Compare two offers",
    group: "Documents",
    icon: "square-2-stack",
    keywords: "compare 2 both documents files proposals quotes suppliers PDFs offers prices contract costs",
    message:
      "Compare the two offers below. Calculate the first-year cost and flag anything I should clarify.\n\nNorth: €80 per month and €100 setup. South: €900 per year, setup included.",
    result: "South costs €900 in year one. North costs €1,060. South saves €160. Check which offer covers support.",
    needs: "Try the sample offers or attach your own documents.",
  },
  {
    id: "invoices",
    title: "Check unpaid invoices",
    group: "Documents",
    icon: "file-pdf",
    keywords: "analyze invoices bills unpaid late missing payments expenses accounting finance scan folder",
    message:
      "Read the invoices in this folder. List amounts and due dates by supplier. Separate overdue invoices from those with unclear payment status. Cite each file.",
    result:
      "North’s €640 invoice was due on 4 May. South’s €200 invoice has no payment record. Check the bank statement before following up.",
    needs: "Choose the project containing your invoices.",
    project: true,
  },
  {
    id: "organize-files",
    title: "Plan a folder cleanup",
    group: "Documents",
    icon: "folder",
    keywords: "organize sort rename files folders duplicate clean up tidy",
    message:
      "Inspect this folder and suggest a structure. List possible duplicates and show where each file would go. Do not move or delete files.",
    result:
      "Keep one folder per year and group receipts by month. Review the two copies of receipt-42.pdf before deleting anything.",
    needs: "Choose the folder as a project. This task only proposes changes.",
    project: true,
  },
  {
    id: "codebase",
    title: "Understand a codebase",
    group: "Development",
    icon: "file-tree",
    keywords: "explain project repository code source structure how it works explore codebase where tests start",
    message:
      "Read the README and relevant source files. Explain what this project does, where it starts and where its tests live. Cite file paths and suggest one file to read next.",
    result: "src/main.ts starts the app. Start with src/routes/search.ts and its tests in test/search.test.ts.",
    needs: "Choose a project with source files.",
    project: true,
  },
  {
    id: "bug-report",
    title: "Plan tests for a bug",
    group: "Development",
    icon: "circle-dot",
    keywords: "sample task turn a bug report into a test plan testing checklist quality assurance",
    message:
      "Write a test plan for the bug report below. List 3 test cases and 2 questions to ask before fixing it.\n\nOn a phone, rotating the screen clears the text in the search field. It happens before and after search results appear. The query should stay in the field.",
    result:
      "Rotate while typing, after results load and again to return to the original orientation. The query should stay visible each time.\n\nWhich phones are affected? Does it happen in both directions?",
    needs: "The sample uses a fictional report. You can try it without a project.",
  },
  {
    id: "browser",
    title: "Check a website",
    group: "Web",
    icon: "globe-alt",
    keywords: "browse browser web check test review website site page open url link screenshot preview",
    message:
      "Open https://example.org in the browser. Describe what a visitor sees and check the link destination. Show a screenshot. Do not sign in or submit forms.",
    result: "The page explains how to use example domains. The link opens more information about reserved domains.",
    needs: "Use a computer with Agent Browser. You can change the address before sending.",
    tool: "browser",
    tip: "Open Preview in the thread to follow the browser.",
  },
  {
    id: "research",
    title: "Compare products online",
    group: "Web",
    icon: "magnifying-glass",
    keywords: "web shopping product price research browser information compare prices gather sources",
    message:
      "Use the browser to compare two carry-on backpacks sold in Europe. Cite the product pages, prices and sizes. Don’t sign in or buy anything.",
    result: "The Trail 24 fits under the seat. The City 32 has more space but exceeds the cabin limit by 3 cm.",
    needs: "Use a computer with Agent Browser. Change the products or budget in the draft.",
    tool: "browser",
  },
  {
    id: "other-computer",
    title: "Work on another computer",
    group: "Devices",
    icon: "computer-desktop",
    keywords: "remote second computer machine multiple computers workers run task switch server",
    message:
      "Tell me which operating system this computer runs. Summarize the available disk space without listing personal files.",
    result: "The Linux computer has 82 GB free on its main drive.",
    needs: "Choose the computer where the agent should run. Each computer needs a connected worker.",
  },
  {
    id: "desktop",
    title: "Use a desktop app",
    group: "Devices",
    icon: "computer-desktop",
    keywords: "control desktop apps programs applications on my computer agent tools",
    message:
      "Use Agent Desktop to tell me which app is in the foreground. Don’t interact with the app or share any window contents.",
    result: "The calendar app is in the foreground.",
    needs: "Agent Desktop can see your screen. Close private windows before enabling it.",
    tool: "desktop",
  },
];

export const tasks: readonly ExploreTask[] = [...drafts, ...destinationExamples, ...workflowExamples];

export const taskGroups: readonly TaskGroup[] = [
  "Everyday work",
  "Documents",
  "Development",
  "Web",
  "Assistants",
  "Devices",
  "Automations",
];

export const findTask = (id: string) => tasks.find((task) => task.id === id);

export function searchTasks(query: string) {
  const words = intentWords(query);

  return tasks
    .flatMap((task) => {
      const match = matchIntent(words, task.title, `${task.keywords} ${task.group}`);

      return words.length && match ? [{ task, score: match.score }] : [];
    })
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.task);
}
