# Canopy mobile

Natywna aplikacja iOS/Android: Expo SDK 58, TypeScript, Expo Router i development client.
Expo web i Expo Go nie są wspierane. Bundle ID iOS: `tech.itsol.canopy-remote`; Android package: `tech.itsol.canopy_remote` (Android nie dopuszcza myślnika).

Na gałęzi migracji po imporcie z PostgreSQL do SQLite aplikacja pokazuje komunikat
z katalogiem bazy serwera przed otwarciem wątku, również z linku lub powiadomienia.
**Accept and continue** zapisuje potwierdzenie na gatewayu. Telefon pokazuje
wcześniej pobrany komunikat także po utracie połączenia. Lokalny gateway Desktop
pomija ten krok.

Z root wykonaj `bun install`, potem z tego katalogu:

```bash
bunx expo run:android
# albo na Macu
bunx expo run:ios --device
```

Kolejne sesje Metro: `bun run start`. Projekty `android/` i `ios/` generuje CNG;
nie są commitowane. Po zmianie modułu native/configu przebuduj development client.

[Pełna instrukcja](../../docs/mobile.md) opisuje parowanie, prywatny Tailscale HTTPS,
Android Emulator (`10.0.2.2`), iPhone/EAS, transport Connect i weryfikację bez urządzeń.
