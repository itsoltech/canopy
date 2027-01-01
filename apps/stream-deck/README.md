# Canopy for Stream Deck

Use Stream Deck keys to open Canopy Desktop and follow agent work while you use another app.
The plugin is free. It supports the **Local** and **Remote** modes of Canopy Desktop.

## Set up

1. Use Stream Deck 7.1 or later on Windows 10 or later, or macOS 14 or later.
2. Open [Canopy Desktop](https://canopy.itsol.tech/) on the same computer. Use the default desktop profile.
3. Right-click the Canopy icon in the Windows system tray or open the Canopy menu on macOS. Check **Enable Stream Deck**.
   If the menu item is missing, your build needs the Stream Deck integration.
4. Install the plugin in Stream Deck. For a local package, double-click `tech.itsol.canopy.streamDeckPlugin`.
5. Drag an action from **Canopy** to a key. Select the key to choose what it shows. Changes save automatically.

Keep the main Canopy window open. You can minimize it. To disconnect, clear **Enable Stream Deck**.

## Choose a layout

| Action | Key choices | On press |
| --- | --- | --- |
| Open Canopy | Show Canopy, New thread, Commands, Decisions, Activity, Automations | Bring the window forward or open the selected view. New thread uses the current project when available. |
| Track work | Working, Approvals, Questions, Unread results, Failures | Open the next matching thread or bot. Press again to cycle through matches. |
| Check workers | Online workers out of all workers | Open worker settings. |
| Check provider limit | Codex, Claude, Grok, Antigravity | Open provider limits. The percentage left follows the indicator you chose in Canopy. |
| Check today’s usage | Tokens or cost in USD | Open the usage report. Select **Today** there to compare the same period. |

For a three-key layout, try **New thread**, **Approvals** and **Unread results**.
For a second row, add **Questions**, **Working** and your provider’s limit.
Opening a request leaves the decision to you in Canopy.

Work counts follow the activity notch rules even when the notch is off.
They count threads and bots, not individual messages. A thread waiting for input moves out of Working.
Snoozed and archived threads stay out of these counts. Canopy skips automatic threads
except when a research run needs your approval or an answer.
The separate Decisions view can include other requests.

Usage covers the current UTC day. Tokens include input and output.
Cost can include estimates and may differ from your bill. A dash means the value is unavailable.
This also covers hidden provider indicators, partial costs and the first usage refresh.
Activity refreshes about every two seconds. Usage refreshes once a minute while a usage key is visible.

## Troubleshooting and privacy

- **Offline** means the plugin cannot read a live overview. Check that the main window is open,
  **Enable Stream Deck** is checked, and Canopy is connected to its gateway.
- A warning triangle means the action failed. Check for matching work or enable the relevant feature in Canopy.
- The plugin only talks to Stream Deck and Canopy Desktop on your computer. Remote mode uses Desktop’s existing gateway connection.
  The plugin receives aggregate numbers and action outcomes. It never needs a gateway address, API key or account login.
- Key choices stay in the Stream Deck profile. Anyone who can see your keys can see the selected counts and costs.
  Local processes with access to your Canopy profile can use the integration while enabled.

## Build from source

From the repository root with Bun and Node.js 24 available, run:

```sh
bun install --frozen-lockfile
bun run --filter @canopy/stream-deck pack
bun run --filter @canopy/stream-deck marketplace
```

The first build command runs the Elgato validator and creates the installer in `apps/stream-deck/dist/`.
The second generates the icon, thumbnail and three gallery images under `dist/marketplace/` with sample values.
Use [the product description](./listing.txt) and choose **Free** in [Maker Console](https://maker.elgato.com/).
Confirm that the author matches your Maker organization and that the name is available before submitting.
Keep the plugin UUID and action UUIDs stable after publication.
