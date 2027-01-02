# Canopy — UI copy

These rules apply to every user-facing text in Canopy. Every feature that changes UI
text runs the copy audit (§8) before its PR; the PR does not wait for a separate copy
review. This document is in English, like the UI it describes.

Related: UI rules in `AGENTS.md`, [appearance.md](appearance.md).

## 1. Canopy's voice in one paragraph

Short, clear, precise. We say what happened and what to do next, then stop. Users get
the one piece of information they need, not an information dump: a crowded screen
discourages more than a missing description. We are not cold, though: we write like an
attentive colleague who knows the system, and very rarely, in odd, curious or happy
moments, we allow ourselves a warm, human sentence (§6). Inspiration: ASD-STE100
(Simplified Technical English), adapted to an app for technical people.

## 2. Core rules

1. **One idea per sentence.** Two ideas, two sentences. A semicolon or a dash is usually
   two sentences in disguise.
2. **Sentence length.** Aim for 15 words or fewer. Hard limits: 20 for instructions and
   procedures, 25 for descriptions. A setting description is one sentence. An empty
   state is a title plus at most 2 sentences.
3. **Active voice, present tense.** `Canopy restarts the worker`, not
   `The worker will be restarted`. No "will" where the present tense works.
4. **Imperative for actions.** `Check the connection, then retry.` No "please",
   "simply", "just" or "you may want to".
5. **Plain words with one meaning.** `use` (not utilize), `start` (not initiate),
   `stop` (not terminate), `show` (not display), `need` (not require), `about`
   (not approximately). One word means one thing across the whole app (§3).
6. **What happened, then what to do.** Every error and warning ends with an action or a
   clear "nothing to do". A button can be that action; then the text doesn't repeat it
   word for word.
7. **No blame.** Not `You entered an invalid URL`, but
   `Enter a URL that starts with https://`. Don't blame a provider either, unless we know
   for sure.
8. **No internal jargon.** Names of protocols, proto fields, error classes and processes
   (`gRPC`, `WorkerLink`, `stream_cut_off`, `sidecar`, `BFF`) appear only in details
   ("Show details") or when the user has to act on them (for example `worker.json`,
   `0600`, a path to a CLI).
9. **Numbers, units, dates.** Digits instead of words (`3 threads`), a space before the
   unit (`500 ms`, `1.2 GB`), relative time for recent events (`2 min ago`), absolute
   time for older ones. Format with `Intl`/`toLocale*`, never by hand. Plurals are
   correct (`1 thread`, `2 threads`).
10. **Sentence case** everywhere (titles, buttons, menus): `Add worker`, not
    `Add Worker`. Proper names stay as they are (Canopy, Claude, Tailscale).
11. **Punctuation.** Sentences in descriptions end with a period. Titles, buttons,
    labels, menu items and short statuses have none. Use the ellipsis `…` (one
    character) only for an ongoing action (`Starting Canopy…`). Use typographic quotes
    `“…”` around names the user chose. Settings paths look like
    `Settings → Network access`. Paths in a view outside Settings start with the
    view's name: `Connectors → GitHub`, `Projects`, `Skills`. On iOS and Android,
    Projects, Connectors, GitHub and Agent environment stay in Settings, so mobile
    text keeps `Settings → …`.
12. **Give each explanation once.** When a heading says “Up to date”, omit a sentence
    that repeats that status. A second cue can serve a different task. A progress bar
    shows movement, and a count tells the reader how many items remain.

## 3. Glossary

Use exactly these words. The synonyms in the right column are banned in the UI (they may
appear only as the literal name used by an external tool).

| Term | Meaning | Don't write |
|---|---|---|
| Stream Deck | the device and app that show Canopy actions on keys | StreamDeck, Streamdeck |
| Decisions | open questions, forms and approvals for the owner | inbox, notifications |
| module | Threads or Bots, which the owner can turn on or off | mode, product |
| thread | a conversation with an agent in a project directory | chat, conversation (those are bot words), session |
| draft | an unsent prompt, including its citations, files and explicit choices; the `Drafts` tab lists prompts from other devices for the current composer | message in progress, synced prompt |
| suggested reply | an optional user message proposed by the agent; clicking it sends its full text | quick action, command |
| side thread | a thread branched off another thread | sub-thread, child thread, branch |
| detach, reattach | separate a thread from the one that started it for grouping and archiving, or restore that link | unpin, fork, take ownership |
| snooze, wake | move a thread to `Snoozed` and mute its alerts, or bring it back | pause, resume, unarchive |
| turn | one request and the agent's answer in a thread | run, request, round |
| Sandbox | the thread permission mode that runs commands within the agent's sandbox | Full auto |
| sandbox profile | a named set of network rules for commands in a thread's sandbox | provider profile |
| diff | changes in the thread’s directory compared with Git HEAD | patch viewer |
| Creative | the workspace view for a rendered composition, its timeline and its versions | Studio, creative mode |
| Mix | the waveform of the rendered soundtrack in Creative | master track |
| review | a draft of comments on a diff, sent to the agent together | feedback batch |
| automatic review | a consultation that starts when a plan, file changes or a final answer is ready for the advisor | watchdog, second pass |
| citation | an inline token containing a quoted passage; `Cite` inserts it, `quote` names its text | footnote, reference |
| artifact | an image, gallery, video or visual the agent publishes in a thread | asset, deliverable |
| visual | an interactive explanation the agent publishes in a thread; controls change it locally (`Visual` in titles) | widget, app, embed, applet |
| desktop widget | a plugin's floating display over other apps, placed by the owner from the plugin's settings | desktop app, visual |
| floating window | a thread or bot chat that stays above other apps in Canopy Desktop | detached thread, popout |
| reference | a link to an issue, pull request or thread inserted from the composer | citation (a quotation) |
| reference image | an image the model uses to generate a bot's shape | avatar upload |
| base branch | the local or remote branch used to start a new worktree | base ref (except when accepting a commit or another Git ref) |
| Advanced options | the mobile New thread sheet for the agent role and advisor, with a shortcut to the model menu | advanced settings |
| shell command | an owner's command entered with a leading `!`; runs when delivered | terminal message, bash mode |
| agent | a coding agent working in a thread, such as Claude, Codex, Grok, Antigravity or OpenCode | assistant, AI, model (a model is something else) |
| agent role | project instructions and optional model settings for a thread or subagent. Use **role** once the context is clear | persona, agent preset |
| ACP agent | an agent the owner connects through the Agent Client Protocol (ACP) | ACP harness, ACP backend |
| memory note | a saved note an agent or bot can recall within its scope | memory entry, memory record |
| alias | an alternate search term for a memory note | tag, keyword (in Memory) |
| subagent | an agent started by another agent in a side thread | sub-agent, child agent |
| model | the model an agent uses | engine, LLM |
| 3D model | a file with geometry that opens in the 3D preview | asset, artifact |
| Lighting | controls for shading, studio reflections, shadows and light intensity | light rig, shader |
| Scene | the hierarchy of objects and bones in a 3D model | outliner |
| Materials | the view with the model's colors and textures | textured mode |
| Rig | the overlay showing bones and joints | armature |
| Weights | the view showing how much a bone affects each vertex | weight paint |
| animation clip | a named motion embedded in a 3D file | take |
| build plate | the surface on which the printer places objects. Use “Plate 1” for a numbered plate. | tray |
| print profile | printer, process and filament settings in a 3MF project | print config |
| slicer | an app that prepares a model for 3D printing | printer driver |
| CAD | an orthographic drawing with dimensions measured on the mesh | CAD editor |
| Follow agent | the switch that lets the agent change the view in the 3D side panel | autoplay, live sync |
| Target | the dimension the agent specified for comparison with the mesh | reference truth |
| advisor | the model the main agent can ask for a second opinion | supervisor, watchdog |
| speed | the provider's execution speed, such as Standard, Fast or Ultrafast | service tier (outside technical details) |
| API equivalent | estimated value of token consumption at the model's API prices | actual charge, billed cost (for estimates) |
| usage ping | daily signal that helps estimate active Canopy installations and app versions | activity log, usage tracking |
| context | the model's context window; variant labels use `1M context` | context length |
| priority | a thread the owner adds to the daily plan in **Today** or moves to **Tomorrow** | task, pin, reminder |
| daily target | the suggested number of open priorities for today | quota, hard limit |
| task list | the steps an agent plans for its current work and marks done as it goes, from `update_tasks` or the agent's own plan (`Tasks` in titles); background work is a `background task` | todo list, to do, checklist |
| issue | a task from Jira, Linear or GitHub Issues, listed in the Issues view or selected in a thread's composer | ticket, work item |
| tracker | the service an issue comes from: GitHub, Linear or Jira, as in the Issues filter **Tracker** | provider, source (for issues) |
| pull request | a proposed GitHub change. Use `Pull requests` for the result group and `PR` on compact chips. | merge request |
| legacy model | an older model version kept in the collapsible `Legacy models` group | deprecated model (unless the provider declares it deprecated) |
| agent CLI | the provider's tool installed on a worker | provider CLI, binary, tool |
| CLI settings | native-format preferences for a provider instance, shared or overridden on one worker | CLI file, user configuration |
| provider | Anthropic, OpenAI, xAI and their equivalents | vendor, backend |
| instance | configured access to a provider (Settings → Providers) | account, connection |
| provider account | the account an agent CLI is signed in with on a worker; its action is `Sign in` (no login), `Sign in again` (expired or rejected login) or `Change account` (signed in) | switch account, sign in again (while the login is fine) |
| profile | how an agent reaches its model | config, preset |
| user configuration | personal Claude settings and optional global instructions, skills and hooks. In web and desktop settings, use `Personal settings` for the section and `Settings and history` for the choice that also controls where Canopy stores new thread history. | user profile |
| proxy | a CLIProxyAPI instance from Settings → Proxies | relay, tunnel |
| proxy account | an upstream provider account a proxy sends requests through (Settings → Proxies → Accounts) | auth file, credential, upstream |
| pace | reported limit use compared with even use until reset; differences use percentage points (pp) | burn rate, velocity |
| management key | the CLIProxyAPI key that lets Canopy read a proxy's accounts | admin key, management password |
| gateway | Canopy's central service that the UI connects to | server, backend, hub |
| push relay | the service that sends mobile push notifications from a gateway | proxy, tunnel |
| voice mode | a live call with a Codex agent or bot using the microphone | audio mode, realtime session |
| Call, End call | start or end a live voice conversation with a bot on web and desktop | record, send voice note |
| Allow once, Deny | decide a single thread tool request in bot chat | Approve, Discard (for thread permissions) |
| worker | the Canopy process that runs agents on a computer | runner, agent host, node |
| worker pool | a group of workers Canopy can start on demand with the same setup and limits | fleet, cluster, provisioner |
| Docker host | where the Docker engine runs a pool’s containers | daemon, node |
| deploy key | an SSH key that lets the gateway read a project’s Git repository | worker key, login key |
| Check connection | verify access to the infrastructure without starting a worker | probe, dry run |
| Test worker | start a worker without a project, check its connection and profile, then delete it | smoke test, test provisioning |
| physical input | permission for Agent Desktop to move the pointer, change window focus and send keystrokes | headed mode, mouse mode |
| Allow use while locked | permission for Agent Desktop to use supported open apps while a Mac stays locked | unlock access, virtual desktop |
| computer | a physical machine running Canopy or a worker | machine, host, box, node |
| device | a phone or tablet paired with Canopy | phone app, client |
| Access ID | identifier of an individual grant in Settings → Devices when pairing details match | device ID, computer ID |
| project | a set of directories (workspaces) on workers | repo, repository |
| No project | the choice for threads that run in a private scratch directory on a worker | unassigned project, scratch project |
| workspace | a project's directory on one worker | folder, path |
| directory | a directory on disk. Use `folder` for paths in Claude settings and for a skill folder picked in the file manager. | folder (outside those exceptions) |
| worktree | a git worktree, managed by Canopy or created outside it | branch copy, checkout |
| group | a shared conversation between the owner and selected bots | project room, group thread, bot channel |
| finish check | checks a delivered reply against the request and its evidence | completion judge, watchdog |
| bot | a conversational partner on the gateway that remembers the conversation | assistant, agent |
| Activity notch | the optional desktop status indicator for threads and bots: a notch at the top, a tab on a screen edge or a floating pill | |
| display | a monitor connected to the computer, as in the Activity notch **Display** setting | monitor (in UI text) |
| reaction | an emoji attached to a message by the other participant in a bot conversation | vote, rating |
| Slack User | a connected Slack account that lets agents use Slack tools as the signed-in user | Slack (when distinguishing from Slack Bot) |
| Slack Bot | a Slack app connection that receives and replies to messages as the app’s bot | Slack messages |
| Telegram Bot | a Telegram bot connected with its BotFather token that receives and replies to messages | Telegram account |
| Discord Bot | a Discord bot connected with its bot token that receives and replies to messages | Discord app, Discord account |
| messenger account | a reusable Slack Bot, Telegram Bot or Discord Bot connection managed in Connectors → Messaging | connector, MCP account |
| message route | a bot’s allowed senders, channels and response destination for a connected messenger account | subscription, webhook |
| personal vault | private entries the owner can share with one bot for a specific website and task | password manager, project secrets |
| Allow sign-in | let this bot sign in on its trusted worker for tasks the owner requests on this website. The bot can reuse the session until it expires or the owner revokes access | Share password, Sign in now |
| Allow form filling | let this bot fill the listed billing or shipping fields on this website using the approved worker until the owner revokes access. The owner reviews and submits the form and makes any payment | Submit form, Allow checkout |
| Vault history | the owner’s record of vault actions and results across local bots, sites and tasks. Sending data to the browser doesn’t confirm sign-in or form submission | Browser history, payment confirmation |
| Take control | use the thread’s live browser while Canopy pauses the agent’s Browser tools | Open checkout, private mode |
| Return control | let the agent read filtered page text and use ordinary visible controls on the same site. Returning from a card also answers the request. The owner handles payments | Confirm payment, Done |
| project login | a test account in a project’s Logins and secrets that agents sign in with in Agent Browser; the agent never sees its password | credential, test user, saved account |
| connected account | an external app account from Connectors | integration, service, app login |
| webhook | an HTTP notification that Canopy sends to a receiver when a thread event matches the selected filters | event trigger, message route |
| public origin | the scheme, address and optional port that an external app uses to reach the Canopy MCP server | MCP endpoint, listen address |
| MCP endpoint | the complete URL an app uses to connect to the Canopy MCP server | public origin, listen address |
| reverse proxy | an HTTPS proxy the owner configures to forward traffic to the MCP listener | proxy (on its own) |
| Tailscale Serve | the Tailscale service that shares the MCP endpoint over HTTPS with devices in the same tailnet | Funnel |
| listen interface | the local network address selected for the MCP listener | public origin |
| Tool accounts | the section for connected accounts that provide tools to agents and bots | Your accounts (when distinguishing from Slack Bot accounts) |
| allowed action | a standing bot approval rule explicitly saved by the owner | trusted prompt, automatic grant |
| routine | a recurring task a bot performs on a schedule | cron job |
| run history | a routine’s past and current runs, their results and the bot’s actions | event log |
| event trigger | a bot's subscription to chosen Canopy events of named resources; each match starts a background run | webhook, listener, subscription |
| Automations | the view for workflows and scheduled tasks | |
| Autoresearch | the view for checking hypotheses against sources or measured results | |
| research draft | a local copy of an unfinished research setup, including the planning thread’s replies | |
| brief | the research question, method, project, worker, model and limits sent to the planning agent | |
| item target | the minimum number of unique items in a research collection and its optional pass rate | |
| pass rate | the percentage of unique items that pass independent review | |
| primary worker | the worker that runs the research agents, measures the baseline and keeps the selected files | master node |
| parallel trials | trials measured at the same time on different workers | parallelism |
| saved inputs | versions of the files an evaluator can read in each trial | |
| saved outputs | versions of the files kept from a completed measurement | |
| evaluator | the project script that measures each trial | |
| baseline | the starting measurement, using the default settings or a selected earlier trial | |
| proposal | settings a planning agent suggests or changes an agent proposes for one trial | |
| implementer | the agent that turns a research hypothesis into code or parameters | |
| screening stage | an early measurement that can rule out a trial before a full evaluation | |
| Pareto frontier | results where improving one objective would mean giving up ground on another | |
| scenario file | a project file that tells the worker’s installed research program how to run an experiment | |
| Branch map | the view showing which round each hypothesis builds on | lineage graph |
| Best eligible | the best result that meets the run’s limits | incumbent |
| Best observed | the best measured value, even if it fell outside a required limit | raw leader |
| workflow | a trigger, optional conditions and actions on threads | pipeline, flow |
| trigger | what starts a workflow | |
| scenario | saved test inputs and the expected path through a workflow | fixture |
| linked thread | in Automations, a thread a workflow created for an issue or pull request in the same project | |
| step | a trigger, condition or action in the workflow editor | node |
| schedule | a scheduled message or wake-up | cron, job, timer |
| process watchdog | a background watcher on a command, background task or process ID that wakes a thread on stdout changes, matching output or exit | monitor, poller |
| custom theme | a named theme with its own light and dark colors, saved on the device | user theme, personal palette |
| theme editor | the Appearance → Themes view that creates or edits a custom theme | theme builder, style editor, theme generator |
| Interface density | the Appearance → Interface choice between Standard and Compact | |
| skill, plugin, marketplace | items in Agent environment | extension, add-on |
| plugin, plugin package | a frontend extension or its local ZIP in Settings → Plugins | add-on, mod |
| update channel | Stable, Beta, Nightly | track, ring, branch |
| rewind | return the conversation to an earlier message in the same thread | rollback, reset |

"host" stays only as part of a network address (`host:port`).

Rewind returns a conversation to an earlier message in the same thread. Its action
is **Edit from here**; **Stop and edit** includes stopping active work. **Undo** restores
the conversation before another turn or rewind. Rewinding never silently changes files:
use **Conversation only** or **Conversation and files** when checkpoints are available.

## 4. Patterns

### 4.1 Buttons and menu items

A verb first, a concrete object, 1–3 words. A confirmation button repeats the verb from
the dialog title, never "OK" or "Yes".

| Good | Bad |
|---|---|
| `Add worker` | `New` |
| `Delete thread` | `Yes` / `Confirm` |
| `Check proxy` | `Check proxy (Test connection)` |
| `Restart to update` | `Restart now and install the update` |

### 4.2 Settings: title plus one sentence

The title names the thing (a noun). The description says what it affects or when it
applies. It doesn't repeat the title and doesn't describe the control.

- Good: `Update channel` — `A more stable channel can install an older version. Canopy asks first.`
- Bad: `Update channel` — `Choose the update channel for updates.`

### 4.3 Empty states

Title: what lives here (`No schedules yet`). Description: what this place is for and how
to fill it, at most 2 sentences. An action, if there is one: a single button.

- Good: `No workers yet` — `Add a worker to run Claude, Codex or Grok on a computer you control.`
- Bad: `Nothing here!` — `It looks like you haven't added any workers yet. Workers are…` (3 paragraphs)

### 4.4 Errors

Order: **what happened · why (if it helps) · what to do · details on demand**.

- Title: short, no "Error:" and no exclamation mark (`Could not finish this turn`).
- Body: 1–2 sentences; the last one is the action.
- Technical details (code, source, original message) go behind `Show details`, with a
  copy button. Redacted: no secrets.
- Banned: `Something went wrong`, `An error occurred`, `Oops`, and
  `Please try again later` without a reason.

| Good | Bad |
|---|---|
| `Canopy could not reach the provider, or the request timed out. Check the connection, then retry.` | `Network error (ECONNRESET). Please try again.` |
| `This model is not available for this provider. Choose a different model.` | `The selected model is unavailable for this provider instance.` |

### 4.5 Confirmations and irreversible actions

The title is a question with a verb (`Delete thread?`). The body says what exactly
disappears or stops working, what stays, and whether it can be undone. One effect per
sentence. The button uses the same verb and object, `danger` variant; focus starts on
`Cancel`.

- Good: `This permanently deletes “Fix login” and 2 side threads. Running turns stop and their schedules are cancelled. Workspace files stay on disk.`
- Bad: `Are you sure? This action cannot be undone and may have consequences.`

### 4.6 Loading and progress

An -ing verb plus an ellipsis: `Checking for updates…`. Show a percentage in one place
only (the bar **or** the text). Long steps say what is happening and whether it happens
only once: `Building the search index… Canopy does this only once.`
Numbers that change live (percentages, counters, timers) use tabular digits
(`tabular-nums`) and never sit in the middle of a sentence, so the text around them
doesn't move.

Thread list ages and working durations use the shared `formatAge` from domain:
`now` below 45 seconds, then rounded minutes, hours and days, and rounded weeks
from 14 rounded days. Round before choosing the unit, so 59.5 minutes becomes `1h`
and 13.5 days becomes `2w`. The working label is `Working 1m`; omit the age while it
is `now`. Keep the status in its reserved slot with tabular digits.

### 4.7 Toasts

One short past-tense sentence about what happened (`Thread archived`), optionally one
action (`Undo`). Errors that need a decision don't go into a toast.

### 4.8 Tooltips

For details that help but aren't needed to act. At most 2 sentences. Never the only place
for important information (touch screens often have no tooltips). An icon button's
tooltip equals its label (`Check now`).

### 4.9 Placeholders

An example of the format, not an instruction: `https://gateway.example.com`,
`my-project`. Instructions go in the label or the field description, because a
placeholder disappears as soon as the user types.

The empty web thread composer lists the trigger characters on its second line
(`/ commands · $ skills · @ files · # threads · ! shell`). On mobile, use
`Describe a task` in New thread and New side thread, and `Message` in an open
thread and in thread preparation. Use the same text as the accessible input name
where the field is editable.

Mobile New thread shows the shortcut chips before and during editing. An open
thread shows them while the input has focus and there is room above the keyboard.
The chips name the action alongside the trigger character: `Mention files` or
`Mention roles or files`, `Find references`, `Insert command`, `Insert skill` and
`Start shell command`. The shell action requires an empty draft and an available
shell. Bot composers keep their conversation-specific placeholders.

### 4.10 First run (onboarding)

One sentence on what the screen is for, then the choice. State the dependencies a
feature really needs before the choice (`Local mode needs an agent CLI on this
computer.`). Don't promise things another text contradicts a moment later.

## 5. Information density

- **On screen:** what the user needs to decide or act now.
- **In a tooltip or the description under a control:** how it works, the order of steps,
  exceptions.
- **In details (`Show details`):** codes, sources, raw messages, log paths.
- **In the docs:** everything else.
- Give each detail a purpose at the point where it appears (§2, rule 12).
- **Skip minor external gaps silently.** Optional data from tools we don't control (no
  release notes for Grok, no icon, no model description): just don't show it. No
  "No release notes available".
- **Escalate serious dependencies.** Something a feature can't work without (a
  missing agent CLI, no worker for a project): say clearly what is
  needed and what to do, with an action where possible.
- Don't show empty sections, empty disclosures, or actions with nothing to do
  (`Update all` when everything is up to date).

## 6. The "soul" rule

Canopy should have a heart, not the style of 99% of apps. We get there mostly through
precision and kindness; humour is a seasoning, not the meal.

**When it's allowed:**

- an empty state people see once or rarely (for example a thread that closed without a
  single message),
- an odd, absurd edge case (searching for a bot when there are none),
- a moment of joy or relief (long work finished successfully, the first run).

**Never:**

- in errors that cost the user time, money or data,
- in destructive confirmations, security warnings or anything about secrets,
- at the user's expense (no jokes about their mistake or about them),
- in texts people see often (every day, on every screen).

**What we don't do:** puns, memes, dad jokes, worn-out IT jokes ("have you tried turning
it off and on again", "it works on my machine", "404 brain not found"), emoji instead of
words, exclamation marks, fake excitement ("Awesome!", "Woohoo!").

**How to do it:** specific (about this situation, not generic), kind (on the user's
side), short (one sentence, within the limits in §2). A sentence with soul still carries
the information: remove the "joke" and the meaning must remain.

**Frequency:** at most one such sentence per screen and only a few per feature. The audit
marks and justifies each one. When in doubt, write it plainly.

| Accepted | Rejected | Why |
|---|---|---|
| `This thread closed before anyone said a word.` | `Crickets… 🦗` | specific instead of a meme and emoji |
| `No bots yet, so nobody here answers to “{query}”.` | `404: bot not found` | worn-out IT joke |
| `Done. That took a while, but every step passed.` (long work finished successfully) | `Phew! Finally! 🎉` | exclamation marks, fake excitement |
| `Your agents, on your terms` (first run) | `Let’s get this party started!` | cliché |
| `Nothing new in that thread.` | `It’s quiet… too quiet.` | quoted cliché |
| `Could not reach the provider. Check the connection, then retry.` | `The internet ate your request 🍝` | humour in an error that costs time |
| `This permanently deletes “Fix login”.` | `Poof! Gone forever (well, almost)` | humour in a destructive action |
| `Up to date` | `Fresher than your morning coffee` | frequent status, forced joke |

## 7. Accessibility and translation readiness

- Meaning never lives only in humour, colour or an icon. Red text has a word
  (`Update failed`), an icon button has a label, and text never points at an icon's
  shape ("the pencil above"); it names the action (`New thread`).
- No idioms or wordplay in critical texts (errors, security, data).
- Full sentences with values in variables, never glued fragments. Expect longer
  translations (+30–40%) and long user-chosen names.
- Live statuses use `role="status"`; an aria-label says the same as what is visible.

## 8. Copy audit after a feature (checklist)

Run it for every feature that changes UI text, before opening the PR. The audit is a
gate, not a report: fix every failed item in the same PR before opening it. Put the
result (before → after, a short reason) in the PR description. Leave an item failing
only when the fix would be wrong; name it in the PR with the reason. No separate copy
review is needed.

1. Every new or changed text: one idea per sentence, length limits, active voice,
   sentence case, punctuation (§2).
2. Glossary (§3): no banned synonyms; a new term goes into the glossary.
3. Buttons and menu items start with a verb; a confirmation repeats the title's verb.
4. Every error: what happened, then what to do; details behind `Show details`; no jargon
   on the surface.
5. Empty states: a title, at most 2 sentences, at most one action.
6. Remove repeated wording that serves the same purpose. Preserve cues for navigation,
   accessibility and exact values. See the [Canopy UI review rules](ui-review.md).
7. Minor external gaps skipped; serious dependencies named with an action.
8. Sentences with "soul" marked, justified, in allowed places, at most one per screen.
9. Check short, typical and long values where they can change how the text fits.
   Check affected viewport widths when wrapping or truncation can vary with layout.
10. No text relies on colour, an icon's shape or position as its only cue.
