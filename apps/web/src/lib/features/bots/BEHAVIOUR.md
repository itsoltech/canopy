# Living mascots

`MascotFace` owns the SVG drawing for both explicit appearances and legacy hashed avatars.
`BotAvatar`, stacks, pinned tiles, message rows, shape choices and the wizard all use it.
Existing required props are unchanged, including the saved `participant.shape` / `participant.color`
from bots-core. Images and user initials have no behaviour.

## Optional controls

- `alive={false}` opts an individual mascot out. Actual rendered sizes below 24 px are static;
  `BotAvatar` also opts its 20 px `xs` size out explicitly.
- `state` accepts `idle`, `working`, `typing`, `waiting`, `done`, `error`. Working eyes read down-left;
  waiting eyes look toward the chat's composer. Hover temporarily takes precedence.
- Change `event` on a sent/received message for a brief squint. Initial mounting is quiet.
  Change `reaction` on `MascotFace` for the same expression. `playful` adds a gentle rocking motion
  to the idle pose in appearance previews. The preview button supports pointer, touch, Enter and Space.
- `blink` remains accepted on `MascotFace` for source compatibility; the shared random scheduler now
  controls all natural blinking. No independent CSS blink loops remain.
- `ChatView` shows private bot activity in one status row above the composer. The gateway supplies
  the activity and the row uses a still mascot. The latest message or error drives the header expression.

## Motion and restraint

`behaviour.ts` shares pointer listeners, an IntersectionObserver, a ResizeObserver and a clock.
One timer wakes the next idle gesture. The clock requests display frames during a gesture or
pose change and updates only the SVG groups whose rounded transforms or opacity changed.
After the working spring settles, `MascotWave` moves the three dots on HTML layers. During
typing and waiting, `MascotLayers` applies the same pose matrices to the glass, eyelids and
eyes separately. The browser can reuse the glass while the eyes move. The SVG handles
expression transitions and cheers. The action updates component state only when switching
rendering modes or changing wave speed. Geometry is cached and read in a batch after scroll, resize or
intersection changes. Visible mascots keep moving when another window has focus.
Hiding the tab or enabling reduced motion stops the clock and restores the static drawing.
Unmounting the last mascot releases the listeners.

The appearance preview keeps breathing at rest. Other idle mascots sleep between gestures.
Blinks are independently sampled
at 3.6–8.2 seconds. Small idle glances occur at 12–24 second intervals after at least five seconds
without pointer motion. Touch taps and focus give a one-second glance, then return to idle.
Eye offsets use an elliptical clamp, with tighter envelopes for spark, star, diamond and triangle;
legacy pupils keep extra space inside their sclera. One screen-wide owner admits attention cues
(a brief hop and squint). Bot failures use status text and a lowered pose. Only an offending form field shakes on validation.
State changes cause one cue, never a repeating attention loop. Durations read existing motion tokens.

The **Animated mascots** preference defaults on and updates across tabs on this device.
Disabling mascots or interface animations restores neutral SVG transforms. Reduced motion does
the same, whether requested by the operating system or in Accessibility. Animation speed scales
breathing, blinks, gaze movement and expressions.

## Verification

```sh
bun install
bun test apps/web/src/lib/features/bots/behaviour-math.test.ts apps/web/src/lib/features/bots/mascot.test.ts
CANOPY_MASCOTS_BROWSER=1 bun test apps/web/src/lib/features/bots/gallery/behaviour.browser.test.ts
bun run typecheck
bun run check:tmp
bun run --filter @canopy/web build
```

The opt-in browser suite owns Vite on **5196**, uses `/usr/bin/chromium` and Playwright from
`tests/integration`, and stubs only the shell transport. It checks actual `/dev/bots` components:
pointer following in light/dark, 50 visible mascots, frame intervals and Performance API long tasks,
static tiny/disabled avatars, expression direction, single attention ownership, off-screen suspension,
visibility lifecycle, reduced motion at boot and live, preference persistence, touch and wizard play.
It saves PNG frames, performance JSON and local logs under `.tmp/living-mascots/` (ignored by git).
No production stack, database or real model endpoint is needed for this browser suite.

The componentize pass keeps drawing and behaviour shared, extracts the gallery and settings row,
and reuses the app's existing `Switch`, `Select`, `Button` and `SettingsRow` components. Call sites own
spacing; new components accept `class`. The preview morphs one SVG outline between shapes. A new
selection starts from the displayed contour and eye position. At rest it uses the original SVG path.

Acceptance on 2026-11-02: focused Chromium suite **5 passed**, all 50 mascots active, light/dark
frame P95 **16.8 / 16.7 ms**, mean **16.67 ms**, **zero long tasks** in either 180-frame sample.
The full `check:tmp` run passed **913** tests (184 opt-in skips) and left no test temp entries.
After incorporating main through `8eb4f05`, the web checks passed **334** tests (7 opt-in skips)
with clean temp storage; workspace typecheck had zero errors/warnings and the web build succeeded.
These are local Chromium measurements with mocked shell transport, not a live-provider load test.
