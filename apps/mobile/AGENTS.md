# Canopy mobile

Native development builds for iOS/Android only. Do not add Expo web, react-native-web
or Expo Go compatibility work. Architecture and device setup: `../../docs/mobile.md`.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

The `development` EAS profile builds an internal development client for both platforms.
Run EAS CLI as `bunx eas-cli <command>` in this Bun project. Release profiles, unsigned OTA
and TestFlight automation are documented in `../../docs/mobile.md`. Builds, submission
and OTA publication ship to users and require explicit authority; Android builds stay manual.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md
- Keep device tokens in SecureStore. Never put the BFF service token in this application.
- Use StyleSheet, shared color tokens, system light/dark, safe areas and accessible labels.
- Follow the [repository testing policy](../../AGENTS.md#testing-policy) and choose checks for the affected behavior. Use scoped lint or typechecking when useful, Expo Doctor for dependency or SDK issues, CNG prebuild for changes to native project generation, and a bundle export when the affected bundle needs verification. Check one native platform for shared UI behavior and add the other when the change affects a distinct native path there.
- Before implementing or reviewing mobile changes, check [mobile review guidelines](../../docs/mobile-review.md) to avoid render cascades, RPC/stream storms, sync JSI disk I/O, Reanimated/iOS scroll regressions, status-bar mismatches and native bridge contention.
- No UI tests. The pure-TS transport is covered by `tests/integration/mobile-devices.test.ts`, the `mobile-route*` tests and `mobile-pinned-*.test.ts`, which fake only the native `CanopyPinnedFetch` bridge.
