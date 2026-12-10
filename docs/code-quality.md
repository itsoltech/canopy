# Jakość kodu: lint, formatter, limity rozmiaru

`bun run lint` (oxlint + anti-slop + limity rozmiaru), `bun run lint:typed` i `bun run format:check`
(oxfmt) są wymagane przez CI oraz root `check`. Reguły dla nowego kodu opisuje
także [AGENTS.md](../AGENTS.md).
Lokalnie stosujemy [kontrole dobrane do zmiany](contributing.md#lokalna-kontrola),
bez powtarzania pełnej bramki CI.

Status (2026-12-05, kod źródłowy). CI traktuje diagnostyki z kategorii
`correctness` jako błędy. Odrzuca m.in. jawne `any`, nieuzasadnione dyrektywy
TypeScript i callbacki metod tablicowych, które pomijają wynik. Porównania
`value == null` i `value != null` są dozwolone. Kontrola importów dopuszcza
rekurencyjne komponenty Svelte. Reguły testowe rozpoznają importy z `bun:test`,
w tym aliasy. Odrzucają skupienie zestawu na wybranym teście przez `.only`
i podmianę modułu przez `mock.module`.

Status (2026-12-05, kod źródłowy). Oxlint odrzuca `Array.prototype.toSorted`
w `apps/mobile/src/` oraz w źródłach pakietów `client-state`, `contracts`,
`domain`, `syntax` i `ui`, które trafiają do Expo. Użyj `[...items].sort(compare)`,
żeby zachować tablicę wejściową i zgodność z Hermesem.

Status (2026-12-04, kod źródłowy). Linter chroni granice ośmiu domen wydzielonych z `GatewayCore` oraz współdzielonych modułów. Test grafu importów wykrywa nowe cykliczne zależności. Gateway wykonuje operacje bazy przez
`actions.run` lub `runDatabase(runtime, effect)`. Oba wywołania zachowują
połączenie otwartej akcji dla danego runtime’u. Pracę zależną od zapisu
rejestrujemy przez `actions.defer` lub `afterDatabaseCommit`. Niezależne zadanie
lub pętlę uruchamiamy przez `detachDatabaseScope`, także gdy rozpoczyna je timer
lub synchroniczny listener. Reguła `canopy/no-raw-runtime` sprawdza metody
uruchamiania efektów w `apps/gateway/src/core/`, z wyjątkiem kontekstu i testów.
SQLite kolejkuje żądanie nowej dzierżawy. Jeśli po `reentrancyTimeoutMs`
(domyślnie 10 s) wciąż trzyma ją przodek wywołania, próba kończy się błędem.
Niezależna praca uruchamiana bezpośrednio przez adapter może jawnie wyjść
z tego kontekstu przez `detachSqliteLease`. Zagnieżdżona transakcja na tym
połączeniu używa savepointu. Jeśli odbiorca `sql.stream` potrzebuje tej samej
bazy, całość odczytu i obsługę wierszy obejmujemy jednym `withTransaction`
i przekazujemy dalej jego kontekst. Odbiorca samodzielnego strumienia może działać
poza kontekstem dzierżawy producenta.

## Narzędzia i polecenia

| Narzędzie | Pin | Rola |
| --- | --- | --- |
| `oxlint` / `@oxlint/plugins` | 1.94.0 / 1.94.0 | linter i API pluginów JS |
| `oxlint-tsgolint` | 7.0.2007 | analiza typów dla reguł oxlint |
| [anti-slop](https://github.com/dmmulroy/anti-slop) | `13909c9e07590f5a85d93c62712259fe14a883f7` (v0.1.2) | vendorowane reguły w `tools/oxlint/anti-slop/` |
| `oxfmt` | 0.79.0 | formatter TS, TSX, Svelte, JSON, CSS, YAML |

Pochodzenie, licencje MIT i odstępstwa opisują `tools/oxlint/anti-slop/UPSTREAM.md`
oraz `vendor/eslint-stylistic/{LICENSE,UPSTREAM.md}` wewnątrz pluginu.
Aktualizacje porównujemy trójstronnie z przypiętym upstreamem. Politykę zmieniamy
w konfiguracji lub regule, zachowując lokalne poprawki.

- `bun run lint` stosuje główną konfigurację do całego kodu.
- `bun run lint:typed` odświeża typy SvelteKit i uruchamia reguły z
  `oxlint.typed.config.ts`. Wymagają m.in. obsłużenia obietnic i zgodności
  callbacków z kontraktem `void`. Wewnątrz `try` lub przy zasobie `using`
  stosujemy `return await`, gdy obsługa błędu lub zwolnienie zasobu zależy
  od zakończenia operacji. Poza tymi miejscami sposób zapisu pozostaje dowolny.
  Przy pracy w tle `void` oznacza świadome odłączenie; odrzucenia obsługuje
  właściciel operacji. W testach czekamy również na zamknięcie serwerów i zapis danych.
- Analiza typów obejmuje moduły TS/TSX, w tym `.svelte.ts`; skrypty komponentów
  `.svelte` podlegają kontroli składniowej i `svelte-check`. Reguły hooków
  i kluczy list React działają w mobilnych plikach TS/TSX. Reguła kompletności
  `switch` obejmuje domenę i mapowania `range-*` synchronizacji komputerów.
  Jawny `default` może obsłużyć nieznaną wartość z nowszego protokołu.
- W `apps/gateway/src/store/` (poza testami) oraz w `apps/gateway/src/sql-values.ts` i `apps/gateway/src/diagnostics/query-context.ts` reguła `canopy/no-store-upward-imports` odrzuca importy, reeksporty, `import()` i `require()` spoza `store/` i tych dwóch plików, także przez `@canopy/gateway`. Zachowanie innych modułów wstrzykuj przez `store/hooks.ts` ([zasady zależności](architecture.md#zasady-zależności)).
- W `apps/gateway/src/api/` i `apps/gateway/src/core/` (poza testami) reguła `canopy/no-sql-in-core-api` odrzuca importy, reeksporty, `import()`, `require()` i typy z `effect/sql` (także podścieżek), pakietów `@effect/sql…`, `@canopy/db/sql-dialect` oraz `store/storage-sql` (z rozszerzeniem `.ts`, `.js` lub bez, także zapisanego z `\`). Kod przekazuje do `actions.run` lub `runDatabase` efekt repozytorium, które samo pobiera `SqlClient`: ogólne zapytania leżą w `store/`, a zapytania zależne od typów domeny w jej module (np. `bots/store-*.ts`, `drafts/repository.ts`, `config-sync/owner-ids.ts`).
- Od 2026-12-04 w `apps/gateway/src/worktrees/`, `apps/gateway/src/github/`, `apps/gateway/src/connectors/`, `apps/gateway/src/messengers/`, `apps/gateway/src/bots/`, `apps/gateway/src/diagnostics/`, `apps/gateway/src/config-sync/` i `apps/gateway/src/computers/` (poza testami) reguła `canopy/no-core-imports` odrzuca importy, reeksporty, `import()`, `require()` i typy z `apps/gateway/src/core/`, także przez `@canopy/gateway/core…` i ścieżkę zapisaną z `\`, a także ścieżki wyliczane. Brakującą operację dodaj do portu hosta usługi (`worktrees/ports.ts`, `github/ports.ts`, `connectors/ports.ts`, `messengers/ports.ts`, `bots/ports.ts`, `diagnostics/ports.ts`, `computers/ports.ts` lub `config-sync/host.ts`), a wspólne błędy importuj z `apps/gateway/src/errors.ts` ([usługi domenowe](architecture.md#zasady-zależności)). Kolejna wydzielana domena dopisuje swój katalog do tej reguły w `oxlint.config.ts`.
- Tę samą kontrolę zależności od `core/` stosujemy w `attachments/`, `device-artifacts/`, `maintenance/`, `migration/`, `proxies/`, `usage/`, `web/`, `worker-link/` i w pliku `database-runner.ts`. W `web/server.ts` jeden import wyliczany wczytuje `handler.js` z rozpakowanego wydania aplikacji web.
- `canopy/no-gateway-dir-cycles` sprawdza w produkcyjnych plikach gatewaya importy wartości, reeksporty, `import()` i `require()`. Wymaga literalnej ścieżki ładowanego modułu, aby test architektury mógł ustalić cel importu. Dopuszcza importy samych typów. Siedem wydzielonych domen nie może ładować `api/`; połączone komputery używają trasowanego API. Pełna lista zabronionych par katalogów oraz czterech dozwolonych liści diagnostyki dla `computers/` znajduje się w [regule](../tools/oxlint/gateway.ts).
- [Test architektury gatewaya](../tools/gateway-architecture.test.ts) korzysta z parsera Bun i uwzględnia statyczne importy oraz reeksporty wartości (`import` i `export … from`), importy dla efektów ubocznych, dynamiczne `import()` i wywołania `require()` z literalną ścieżką. Pomija importy i reeksporty samych typów, także specyfikatory oznaczone `type` w deklaracjach mieszanych. Publiczne wejścia ośmiu domen, `core/core.ts`, plik kompozycji i adaptery `core/core-*-host.ts`, repozytoria `store/`, moduły `worktrees/`, `github/`, `messengers/`, `diagnostics/` oraz liście transakcji, wykonania zapytań i błędów muszą pozostać poza cyklami. Test sprawdza także osiągalność `core/` z `database-runner.ts` i zależności między komunikatorami a botami oraz komputerami a diagnostyką. [Wzorzec](../tools/gateway-architecture.baseline.txt) zawiera dozwolone krawędzie wewnątrz cyklicznych składowych plików. Jego druga część obejmuje tylko te krawędzie cykli plików, które przekraczają granicę katalogu pierwszego poziomu. Plik w katalogu głównym zachowuje własną nazwę w obu grafach. Test zgłasza każdą nową cykliczną krawędź spoza wzorca. Usuwanie krawędzi i rozbijanie cykli przechodzi również wtedy, gdy równoległy PR korzysta jeszcze ze starszego wzorca.
- W `apps/<aplikacja>/src` reguła `canopy/no-cross-app-imports` odrzuca importy i reeksporty z innej aplikacji, także przez nazwę pakietu, `import()` lub `require()`. Testy przekrojowe w `apps/*/test` i `tests/integration` mogą łączyć aplikacje.
- W `packages/**` (poza `packages/ui`) oraz w `apps/gateway`, `apps/worker` i `apps/push-relay`, łącznie z testami i skryptami, reguła `canopy/no-ui-imports` odrzuca importy, reeksporty, `import()` i `require()` z `@canopy/ui`, także ścieżką względną do `packages/ui`. Czyste dane przenieś do `@canopy/domain/design/*` i reeksportuj je z `@canopy/ui`. W tych samych plikach (poza `packages/client-state`) reguła `canopy/no-client-state-imports` w ten sam sposób odrzuca `@canopy/client-state`; regułę potrzebną także gatewayowi lub workerowi zostaw w `@canopy/domain`. Zależności w `package.json`, także pośrednie, sprawdza `tools/workspace-dependencies.test.ts`. Wspólne odczytywanie źródeł importów reguł Canopy leży w `tools/oxlint/import-sources.ts`, a testy uruchamiają oxlint na tymczasowym repozytorium z `tools/oxlint/lint-fixture.ts`.
- `bun run lint:spacing` poprawia wyłącznie `require-readable-spacing` przez
  `oxlint.spacing.config.ts`. Nie uruchamiaj globalnego `oxlint --fix`.
- `bun run format -- <pliki>` zapisuje formatowanie edytowanych plików;
  `bun run format:check` sprawdza całe repo w CI. Markdown jest ignorowany.
- `bun run typecheck` obejmuje także `tools/tsconfig.json` z pluginem i konfiguracją.

Osobny config spacing współdzieli `ignorePatterns` z głównym i wyłącza domyślną
kategorię `correctness`. Samo `-A all` nie wyłącza jawnie skonfigurowanych reguł
pluginów JS; do poprawiania odstępów używaj dedykowanej komendy.

`.oxfmtrc.json` ustawia `printWidth: 120`, `svelte: true`, `sortPackageJson: false`.
Sortowanie klas Tailwind korzysta z `apps/web/src/routes/layout.css` (v4 i własne
utility); kolejność klas w atrybucie nie zmienia ich priorytetu w CSS. Nie dodajemy
`max-len`: długie stringi, komentarze i atrybuty mogą pozostać w jednej linii.
Kod generowany, vendorowany, katalogi agentów i wyjścia buildów są ignorowane.
Formatter pomija też `packages/domain/src/design/palette.json` oraz dokumentację Markdown.

## Reguły i typy

- `anti-slop/no-shape-in-symbol-names` jest wyłączone: typy protobuf-es i kształt
  maskotki mają rzeczywiste znaczenie domenowe.
- `require-safety-comment-for-type-assertion` obowiązuje w źródłach, bez testów.
  Najpierw używamy dekodera, `satisfies` lub konkretnego typu; konieczne asercje
  wymagają komentarza `SAFETY:` opisującego invariant.
- `no-runtime-typeof` dopuszcza nazwane type guardy. Zewnętrzny JSON dekodujemy
  na granicy I/O. `JsonObject` / `JsonValue` z `@canopy/domain` służą rzeczywistemu
  JSON, a nie zastępowaniu dowolnego kontraktu danych wejściowych.
- Reguły `anti-slop-effect/*` obowiązują w pakietach z bezpośrednią zależnością
  `effect`; `prefer-effect-match` jest wyłączone w Svelte. Mobile zachowuje ESLint Expo/React.

`no-array-filter-map` poprawiamy przez `flatMap`. Iterator helpers nie są dostępne
przy `lib: ["ES2024"]`, a mobile używa Hermesa. W `.catch` zachowujemy jawny typ
i nazwę `cause`; usunięcie adnotacji nie może wprowadzać `any`.
Przy warunkowych spreadach uwzględniamy `exactOptionalPropertyTypes`.
Celowe sanitizery wymagają lokalnego uzasadnienia wyłączenia `no-control-regex`.
Nie wyłączamy reguł zbiorczo, aby ukryć naruszenia.

## Rozmiar i bezpieczne podziały

Limit pliku to 400 linii kodu bez pustych linii i komentarzy; funkcji 120,
również dla IIFE. Testy mają limit 800 linii pliku bez limitu funkcji.
Ręczne tabele SVG `packages/ui/src/icons.ts` i `mascot.ts` są wyłączone z limitów.
Oxlint mierzy w Svelte tylko bloki `<script>`, bez szablonu i stylów.
Zagnieżdżony generator Effect i jego fabryka mogą powodować osobne zgłoszenia.

Dzielimy pliki według odpowiedzialności i stabilnych kontraktów. Przy wydzielaniu
serwisów zachowujemy owner scoping, kolejność blokad, idempotencję, kursory,
transakcje i sprzątanie zasobów. Nie zastępujemy dużego komponentu sztucznymi
helperami JSX ani nie wyłączamy limitów rozmiaru.

Autofix `unicorn/no-useless-spread` może zmienić `[...string.slice(...)]` w string,
który nie ma `.join()`. `Array.from(string.slice(...))` zachowuje tablicę code pointów.
Svelte typecheck i web build wykonuj kolejno: oba zapisują `.svelte-kit`.
Tworzenie/usuwanie kontenerów może zmieniać interfejsy hosta i przerywać pobieranie
modułów przeglądarki (`ERR_NETWORK_CHANGED`); oddziel takie sprawdzenia od oględzin UI.

Historia mechanicznego formatowania jest w `.git-blame-ignore-revs`. Lokalnie
można ustawić `git config blame.ignoreRevsFile .git-blame-ignore-revs`.
