import type { DestinationExample, ExploreTask } from "./catalog.ts";
import type { Controls } from "./guide-targets.ts";

export interface GuideHint {
  step: 1 | 2 | 3;
  text: string;
  target?: HTMLElement | undefined;
}

type Step = readonly [marker: string, text: string, step?: GuideHint["step"]];

const destinationActions = new Map([
  ["review-pr", "to find changes waiting for your review"],
  ["reminder", "to choose when and where the agent receives your message"],
  ["personal-bot", "to review its instructions and model"],
  ["slack-bot", "to check your Slack Bot connection"],
  ["skill", "to see which computers can use your saved formats"],
  ["memory", "to see where agents can use your notes"],
  ["phone", "to review network access before you create a code"],
]);

/** The first unmet prerequisite on the visible surface wins. Closing a dialog never implies success. */
function first(controls: Controls, steps: readonly Step[]): GuideHint | undefined {
  for (const [marker, text, step = 2] of steps) {
    const target = controls.get(marker);

    if (target) return { step, text, target };
  }
}

export function startHint(task: ExploreTask, controls: Controls): GuideHint {
  if (task.destination) {
    const module = task.destination.module === "bots" ? "Bots" : "Threads";

    return (
      first(controls, [
        ["example-setup", `Open Settings to review the ${module} module.`, 1],
        [
          "example-open",
          `Choose ${task.destination.label} ${destinationActions.get(task.id) ?? "to review the trigger and actions"}.`,
          1,
        ],
      ]) ?? { step: 1, text: "Check what this gateway supports before you continue." }
    );
  }

  return (
    first(controls, [
      ["draft-existing", "Open your existing draft to check what’s pending. Return here to try this example.", 1],
      [
        "draft-project",
        task.connector
          ? "Choose where the agent can use your account."
          : "Choose the project with the files you want the agent to read.",
        1,
      ],
      ["draft-worker", "Choose an available computer to run this task.", 1],
      ["draft-setup", "Review the setup step for this task. Return here to open the draft.", 1],
      [
        "draft-open",
        task.connector === "slack"
          ? "Check which project can use Slack User. Choose Open thread draft."
          : task.connector === "mail"
            ? "Check which project can read your email. Choose Open thread draft."
            : task.project
              ? "Check the project, then choose Open thread draft."
              : "Check the computer, then choose Open thread draft.",
        1,
      ],
    ]) ?? { step: 1, text: "Check what this task needs before you open a draft." }
  );
}

export function moduleHint(task: ExploreTask, controls: Controls) {
  const name = task.destination?.module ?? "threads";

  return first(controls, [
    [`module-${name}`, `Turn on ${name === "bots" ? "Bots" : "Threads"} if you want to use this module.`, 1],
    [`module-${name}-on`, "Close Settings to return to the example.", 1],
  ]);
}

export function connectionHint(task: ExploreTask, controls: Controls) {
  const slack = task.id === "slack-summary";

  for (const type of slack ? ["slack"] : ["google", "microsoft"]) {
    const form = first(controls, [
      [`account-${type}-name`, "Name the account. Follow the setup instructions for your service.", 1],
      [`account-${type}-waiting`, "Finish signing in with your service. Return here to check account access.", 1],
      [`account-${type}-submit`, "Review the requested access before connecting this account.", 1],
      [`account-${type}-access`, "Review access for your project or No project. Canopy saves each change.", 1],
    ]);

    if (form) return form;
  }

  const account = "Open the account to check which projects can use it.";
  const reconnect = "Reconnect this account before you review project access.";

  return first(
    controls,
    slack
      ? [
          ["account-slack-details", account, 1],
          ["account-slack-reconnect", reconnect, 1],
          ["account-slack", "Choose Slack User to read channels as yourself.", 1],
        ]
      : [
          ["account-google-details", account, 1],
          ["account-microsoft-details", account, 1],
          ["account-google-reconnect", reconnect, 1],
          ["account-microsoft-reconnect", reconnect, 1],
          ["account-mail", "Choose Google Workspace or Microsoft 365 for your email.", 1],
        ],
  );
}

export function scheduleHint(controls: Controls): GuideHint | undefined {
  return first(controls, [
    ["schedule-thread", "Choose a thread or start a new one each time."],
    ["schedule-setup", "Check the project, agent and permissions for new threads."],
    ["schedule-message", "Write the message you want the agent to receive each time."],
    ["schedule-error", "Canopy couldn’t save this task. Review the error before trying again.", 3],
    ["schedule-once", "Set a time or choose Repeat. Check the message before you choose Schedule.", 3],
    ["schedule-save", "Check how often to run, the time zone and when to stop. Choose Schedule to confirm.", 3],
    ["schedule-repeat", "Check the schedule and permissions before you continue.", 3],
  ]);
}

const bot: Step[] = [
  ["bot-role", "Choose Personal assistant or another role that fits your task."],
  ["bot-name", "Enter a unique name for this bot."],
  ["bot-retry", "Canopy couldn’t load the models. Try again."],
  ["bot-worker", "Add a worker to run your bot, then return to this form."],
  ["bot-provider", "Set up a provider on a worker, then return to this form."],
  ["bot-advanced", "Open Advanced options to check which worker can run this model."],
  ["bot-model", "Choose a worker with an available model."],
  ["bot-error", "Canopy couldn’t create this bot. Check the form before trying again."],
  ["bot-create", "Check the instructions and model. Choose Create bot when you’re ready."],
  ["bot-prompt", "Choose a first message or write your own. Review the draft before sending it.", 3],
];

const slackBot: Step[] = [
  ["slack-user", "Choose the Slack User account from the same app and workspace."],
  ["slack-name", "Review the Slack app instructions, then name this account."],
  ["slack-fix", "Check the Slack app details and credentials before trying again."],
  ["slack-submit", "Check the required tokens before you connect. Enter them only in this form."],
  ["slack-authorize", "Review the permissions in Slack before you authorize this bot."],
  ["slack-status", "Check this account’s status. Follow the connection instructions before adding a message route."],
  ["slack-connected", "Open Bots and choose the bot that should receive messages in Slack.", 3],
  ["slack-expand", "Open this Slack Bot account to check the connection."],
  ["slack-unavailable", "Check messaging access on this gateway. Refresh the account status to try again."],
  ["slack-add", "Choose Add Slack Bot to receive and reply to messages as your bot."],
  ["bot-away", "Open this bot on its own computer to manage message routes.", 3],
  ["bot-readonly", "This bot is read-only. Choose an available bot on this computer.", 3],
  ["bot-edit", "Choose Edit bot to review Messengers.", 3],
  ["bot-details", "Open Bot details to find Edit bot.", 3],
  ["route-account", "Choose your Slack Bot account.", 3],
  ["route-authors", "Enter the Slack user IDs of people who can message this bot.", 3],
  ["route-channels", "Enter channel IDs or turn off mentions and monitoring for direct messages only.", 3],
  ["route-save", "Review allowed authors, channels and replies. Choose Save route to apply these permissions.", 3],
  ["route-edit", "Review the allowed authors on your Slack route. Choose Edit route to change them.", 3],
  ["route-add", "Choose Add message route to decide who can message this bot.", 3],
  ["route-accounts", "Check your Slack Bot connection in Connectors → Messaging.", 3],
];

const skill: Step[] = [
  ["skill-retry", "Canopy couldn’t load skills. Check the connection and retry."],
  ["skill-chosen", "Choose Install on… to review which computers can use the selected skills."],
  ["skill-install", "Choose Install… on a saved format to review its agents and computers."],
  ["skill-result", "Review the library update. Check that the right computers have access.", 3],
  ["skill-add", "Choose Add skill to import a format. For a reply, choose Use again → Save as skill."],
  ["skill-method", "Choose the source of your skill, then choose Next."],
  ["skill-name", "Name the skill and upload a trusted folder or ZIP."],
  ["skill-source", "Enter a trusted source, then choose Preview source to review the files."],
  ["skill-command", "Check the command and computer. The installer runs with your access."],
  ["skill-assignment", "Check the agents and computers. All computers includes computers you add later.", 3],
  ["library-review", "Review the files and instructions before you choose where to install the skill.", 3],
];

const memory: Step[] = [
  ["memory-retry", "Canopy couldn’t load memory notes. Check the connection and try again."],
  ["memory-empty", "Ask an agent or bot to remember a preference. Return here to check its scope."],
  ["memory-clear", "No notes match. Choose Clear filters to check all scopes."],
  ["memory-all", "This scope has no notes. Choose Show all notes to check other scopes."],
  ["memory-scope", "Choose a scope to find notes for a project, worker or bot."],
  ["memory-note", "Open a memory note to see its scope and contents.", 3],
  ["memory-edit", "Check the scope under the title. Choose Edit note only if the preference needs a change.", 3],
];

const phone: Step[] = [
  ["phone-retry", "Canopy couldn’t update device access. Retry before you pair your phone."],
  ["phone-unavailable", "Pairing is unavailable. Check network access and the connection to your gateway."],
  ["phone-enable", "Pairing turns on network access. Choose Pair a phone only on a trusted network or VPN."],
  ["phone-pair", "Choose Pair a phone to get a private code for the Canopy app."],
  ["phone-code", "Open Canopy on your phone and scan the code. Keep it private.", 3],
  ["phone-expired", "This code no longer works. Close the dialog and create a new code.", 3],
  ["phone-paired", "Open the same thread on your phone to check the connection.", 3],
];

const pullRequest: Step[] = [
  ["list-source", "Open Projects to add a project that uses a GitHub repository."],
  ["list-blocked", "Check which repositories need access. Retry after you restore access."],
  ["list-error", "Canopy couldn’t load pull requests. Check the connection and retry."],
  ["pr-filter", "Choose To review to see pull requests waiting for you."],
  ["pr-requested", "Open a pull request to review the changes and checks.", 3],
  ["pr-clear", "No pull requests match. Clear the filters to see other changes.", 3],
  ["pr-filtered", "Review any matching pull requests. Choose To review again to remove the filter.", 3],
  ["pr-row", "Open a pull request to review the changes and checks."],
];

const triggerSteps = new Map([
  ["triage-issues", "Open Condition in the step list to check the title filter."],
  ["archive-jira", "Choose Archive thread in the step list to check which thread to archive."],
  ["follow-up-errors", "Choose Send message in the step list to review the follow-up."],
  ["daily-review", "Check the schedule and time zone. Choose Create thread in the step list."],
]);

function workflow(task: DestinationExample, controls: Controls) {
  const project =
    task.id === "plan-jira" || task.id === "archive-jira"
      ? "Choose the project that tracks these Jira issues."
      : task.id === "follow-up-errors"
        ? "Choose the project where a failed turn should trigger a follow-up."
        : "Choose the project that tracks the GitHub repository.";

  const trigger = triggerSteps.get(task.id) ?? "Choose Create thread in the step list to set the project and agent.";

  return first(controls, [
    ["workflow-no-project", "Add a project on this computer before you configure this step."],
    ["workflow-project", project],
    ["workflow-create", "Choose the project where new threads should run."],
    ["workflow-no-model", "Check the workspace and available agents before continuing."],
    ["workflow-model", "Choose an available agent and model for new threads."],
    ["workflow-error", "Check the workflow error. Review the affected step before you save."],
    ["workflow-trigger", trigger],
    ["workflow-condition", "Check the filter. Choose Create thread in the step list to set the project and agent."],
    ["workflow-tabs", "Review the action, then choose Preview to test it without running the workflow."],
    ["workflow-active", "Review the preview path. Saving this workflow with the switch on enables it.", 3],
    ["workflow-save", "Check the preview path. Choose Save to keep this workflow paused.", 3],
  ]);
}

export function destinationHint(task: DestinationExample, controls: Controls) {
  switch (task.id) {
    case "review-pr":
      if (controls.has("list-connect"))
        return first(controls, [["list-connect-action", "Connect GitHub to see pull requests for your projects."]]);

      return first(controls, pullRequest);
    case "reminder":
      return scheduleHint(controls);
    case "personal-bot":
      return first(controls, bot);
    case "slack-bot":
      return first(controls, slackBot);
    case "skill":
      return first(controls, skill);
    case "memory":
      return first(controls, memory);
    case "phone":
      return first(controls, phone);
    default:
      return workflow(task, controls);
  }
}
