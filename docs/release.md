# Wydania: wersje, CI, artefakty

Status (2026-12-31, kod źródłowy). Czyste testy integracyjne domyślnie używają SQLite
(`startScriptedSqliteTestGateway` / `startSqliteInstanceFixture`), z opt-in trybem
`CANOPY_TEST_DUAL_DB=1` dla parytetu z PostgreSQL. W `release.yml` job `images-build`
pakuje gotowe linuksowe binaria z `binaries` przez cele `gateway-prebuilt` i `worker-prebuilt`
(z automatycznym fallbackiem dla starszych rewizji), `plan` skraca puste godzinowe przebiegi
`schedule` przed instalacją Bun/Node, gdy commit ma już opublikowane nightly w aktywnej serii,
retencja `nightly-hygiene.yml` działa wyłącznie w codziennym harmonogramie 04:30 UTC i przez
`workflow_dispatch` (bez wywołania po każdym nightly), a `nightly-recovery.yml` ponawia po
błędach infrastruktury GitHub zarówno `schedule`, jak i `workflow_dispatch` na `dev`.
Shardy `scripts/test-shards.ts` pomijają testy `*.live.test.*`
oraz `scripts/bench/**`, a wagi w `scripts/test-timings.json` zostały odświeżone z pełnych
przebiegów Push CI. W PR-ach `select-checks.ts` bramkuje natywne joby (`native`) i pełną
macierz pięciu wersji Windows Codex CLI (`codex_matrix`), `static` pomija ciężkie kontrole
przy zakresie `docs` i zrównolegla kontrole read-only po pojedynczym `svelte-kit sync`,
`clients` uruchamia PostgreSQL tylko przy zmianach `mobile` (`CANOPY_TEST_NO_POSTGRES=1`)
oraz zachowuje bezpieczne usunięcia plików klienckich w zakresie `clients`, shardy `tests`
cache’ują rozszerzenie `prepare-sqlite-reads.ts`, `native-checks.yml` cache’uje archiwa
Windows Codex z weryfikacją SHA-512 i grupuje niezależne testy per OS, `PR title` korzysta
z `.github/actions/setup-bun` i `commitlint` pod Bun, a `Push CI` anuluje starsze przebiegi
w toku na `dev` (zachowując niezależność `next` i `main`).

Status (2026-12-17, kod źródłowy). Natywny test odmowy uruchomienia niepodpisanego
pomocnika Windows kompiluje go tym samym poleceniem co Release.

Status (2026-12-17, kod źródłowy). Pełne CI na Windows x64 sprawdza
[rozmiar gatewaya Desktopu](desktop.md#limity-rozmiaru-pakietu) przed wydaniem.

Status (2026-12-14, kod źródłowy). [Notatki wydań](#limit-notatek-i-odzyskiwanie-po-awarii-draftu)
obejmują też zmiany z pominiętych rezerwacji i nieopublikowanych draftów.

Status (2026-12-14, kod źródłowy). Pełne CI na Windows sprawdza, czy PowerShell instalatora
Codex dziedziczy zmienną `OS` z Desktopu. Release powtarza tę kontrolę w zainstalowanym pakiecie,
gdy rewizje kodu i pakietu są zgodne.

Status (2026-12-14, kod źródłowy). [Binaria gatewaya](#binaria-gateway-i-worker) zawierają moduł DAVE dla głosu na Discordzie.

Status (2026-12-12, kod źródłowy). Gdy bot uruchamia Release przez `workflow_dispatch`,
ostatni job przekazuje numer przebiegu do [Mobile release](#wydania-aplikacji-mobilnej).
Po pełnym nightly lub becie zleca też Release fallback sprawdzenie promocji po okresie obserwacji.

Status (2026-12-12, kod źródłowy). CI dobiera testy także dla modułów TypeScript
interfejsu web i testów web. Lokalnie tę samą listę pokazuje [`test:affected`](contributing.md#lokalna-kontrola).
Push CI wyznacza zakres od ostatniego udanego przebiegu na tej samej gałęzi.

Status (2026-12-12, kod źródłowy). Release ogranicza liczbę wywołań `codesign` przy
[pakowaniu macOS](desktop.md#podpisywanie-macos-i-gatekeeper) i pomija ponowną kompresję
archiwów Desktop w Actions. [Pomiar czasu wydania](#oczekiwane-czasy)

Status (2026-12-12, kod źródłowy). Gdy GitHub pomija godzinowe harmonogramy,
**Release fallback** uruchamia nightly po udanym Push CI i ponawia ocenę promocji
po pełnej publikacji nightly lub bety. [Konfiguracja opóźnień](#opóźnienia-w-release-fallback)

Status (2026-12-10, kod źródłowy). Ręczne Promote obsługuje jednorazową promocję
`v0.13.0-nightly.96` do stable `v0.13.0`. Publiczne wydanie serii `0.14.x`
otwiera kolejne nightly od `0.16.0-nightly.1`. [Ręczna promocja](#promocja-i-okres-stabilizacji-burn-in)

Status (2026-12-05, kod źródłowy). Nightly ze zmianami wyłącznie w Mobile
przechodzi Push CI, rezerwuje wspólny numer i trafia do Expo. Joby Desktopu,
binarek i obrazów serwera są wtedy pomijane. [Wydania mobilne](#wydania-aplikacji-mobilnej)

Status (2026-12-03, kod źródłowy). Oba etapy publikacji mogą podpisywać manifest kluczem Ed25519 środowiska `release-publication`. Podpisy pojawią się w kanałach po skonfigurowaniu klucza i publikacji wydania. [Podpis wydawcy](#podpis-wydawcy)

Status: opis zaimplementowanego workflow (2026-11-24). Push CI weryfikuje dokładny commit źródłowy.
Aktualizacja (2026-12-03). Testy PR-a na Linux x64 kompilują rozszerzenie SQLite do przerywania odczytów dla Linux ARM64 i Windows x64 oraz sprawdzają typ i architekturę obu bibliotek.
Aktualizacja (2026-12-02). Rulesety gałęzi wydaniowych wymagają akceptacji `@nixuuu` dla PR-ów innych autorów, gdy gałąź docelowa zawiera `CODEOWNERS`. PR-y wystawione przez `@nixuuu` mogą scalić się bez review po spełnieniu pozostałych wymagań.
Aktualizacja (2026-12-01). Gateway na macOS zawiera przypiętą kompilację SQLite. Pełne CI PR-a sprawdza na macOS 15 start, ponowne otwarcie i aktualizację bazy oraz uruchamia skompilowany gateway.
Aktualizacja (2026-12-01). Na gałęzi migracji testy binarek i obrazu gatewaya sprawdzają SQLite. Wydania z tym formatem bazy czekają na publikację. [Stan migracji](migracja-sqlite.md)
Aktualizacja (2026-11-30). Blokady od poprawek wymagają stopki `Blocks-Promotion`
lub standardowej wiadomości revertu i wygasają po 4 godzinach od kwalifikacji blokowanej zmiany.
Aktualizacja (2026-11-29). Raport Push CI wskazuje nieudane kroki i odróżnia brak logu od braku błędu testu w logu.
Natywne CI instaluje przypiętego Electrona z cache przed uruchomieniem testu.
Smoke binarek ponawia przerwany transfer artefaktu i wymaga zgodnej sumy kontrolnej.
Aktualizacja (2026-11-27): Push CI recovery raz ponawia nieudane joby testowe na chronionych gałęziach
i zgłasza testy, które przeszły po ponowieniu, w issue **Flaky tests in Push CI**.
Aktualizacja (2026-11-26): Pages przebudowuje stronę OAuth także po zmianach logotypu i tokenów wyglądu.
Aktualizacja (2026-11-25): natywne zadania CI mają 15 minut na testy i zapis cache Bun.
Aktualizacja (2026-11-25): upload artefaktów używa identyfikatora draftu z REST API GitHuba.
Po błędzie przejściowym sprawdza zapisany plik przed ponowieniem wysyłki.
Aktualizacja (2026-11-26): natywne CI macOS wykonuje jeden wariant testu pakowania na runnerze danej architektury.
Aktualizacja (2026-11-26): Release uruchamia pakowanie osobno dla każdego gotowego runtime’u Desktop.
Release przekazuje sekrety podpisu do wywoływanego workflow Desktop, aby `package` mógł podpisać instalatory.
Job pakowania macOS instaluje zależności z workspace’u Desktop i ma osobny cache Bun.
Wagi shardów można odświeżyć medianą z pełnych przebiegów po weryfikacji raportów.
Pełne CI używa dwunastu shardów z wagami odświeżonymi z pomiarów po skróceniu fixture.
Natywne testy źródłowe PR-a startują równolegle z buildem. Smoke pobiera wyłącznie
binaria dla własnego systemu i architektury.
Instalacja zależności testów natywnych na Windows pomija skrypty pakietów.
Zaplanowane nightly raz ponawia nieudane zadania po potwierdzonej utracie łączności runnera
lub wyczerpaniu prób utworzenia artefaktu wskutek timeoutu GitHub Actions.
Smoke obrazów i natywne testy źródłowe startują równolegle z buildem binariów.
Desktop jest pakowany w Release, a instalator Windows jest testowany na runnerze, który go zbudował.
Desktop, gateway i worker mają osobne cele wydania dla macOS Intel i Apple Silicon.
Nightly, beta i stable wymagają sukcesu Push CI przed buildem, tagowaniem, podpisywaniem i publikacją.
Buildy publikują wykazy licencji zależności. Automat sprawdza promocje co godzinę.
Po okresie obserwacji publicznej bety raport promocji do stable wskazuje nieudany Release dla jej SHA i zadania, które zawiodły.
Web, Desktop i mobile używają ikony danego wydania. Lokalny Dev ma własny niebieski wariant.
Drzewo kanału w tle sidebara zanika przy wyszukiwarce. W Nightly, Becie i Dev
pod drzewem widać także gradient na całą szerokość nagłówka.
Natywne CI na macOS sprawdza odczyt małych reprezentacji ikony Dev i nazwę
wyświetlaną przez Finder. Wydania macOS i iOS kompilują ikony z projektów Icon Composer.
Przed publikacją Release sprawdza nazwę i grafikę także w podpisanej paczce.
Pakowanie macOS i test natywny CI kompilują ikony na `macos-26` lub `macos-26-intel`, zgodnie z architekturą aplikacji.
Każdy natywny job macOS raz kompiluje ikonę Nightly i raz sprawdza nazwę oraz grafikę pakietu w Swift.
Na runnerze Intel test pakowania ma limit 300 s, aby uwzględnić zimny start narzędzi Apple.
Testy na Linuksie nadal sprawdzają reguły pakowania dla obu architektur na danych testowych.
Zmiana tego testu uruchamia pełne CI PR-a, w tym natywne zadania macOS.
GitHub Pages udostępnia film demonstracyjny Canopy w formatach 16:9 i 4:5 oraz kadry startowe obu wersji.
Release buduje i publikuje osobny obraz `canopy-push-relay` dla rewizji zawierających ten cel.
Pakowanie Desktop i generowanie fingerprintu Expo używają poprawionego `minimatch`.
Test integracyjny parowania czeka na zapis trasy Network access przed restartem workera.
Smoke Windows po aktualizacji przez instalator sprawdza, czy BFF
podaje ikonę sidebara Nightly bez kompresji oraz z Brotli i gzip.
Release przekazuje klucz automatyzacji repozytorium do wywoływanego workflow Back-merge.
Manifesty i indeksy obrazów OCI podają SHA wydawanych źródeł także przy wznowieniu z innej gałęzi.
Domyślne okresy obserwacji to 6 h na dev i 24 h od gotowości bety. Publikacja bety
otwiera kolejną serię nightly. Stable zachowuje wersję bazową i SHA przetestowanej bety.
Do serii 0.7 przeniesiono przekazywanie klucza do Back-merge oraz zapis SHA wydawanych źródeł w adnotacjach manifestów i indeksów OCI.
CI dla PR-ów dobiera testy mobile, interfejsu web i powłoki Electron według zmian.
Release ponawia pakowanie macOS i Windows po błędzie. Beta publikuje zgodne OTA
i pomija build oraz wysyłkę iOS do TestFlight. Kod sprawdza rewizję
Release przed checkoutem źródeł, a podpisywanie i publikacja działają na artefaktach
w środowiskach chronionych. Pełne Push CI wykonuje smoke binariów i obrazów bez sekretów podpisu.
Konfigurację środowisk utrzymuje maintainer.

Jedna wersja dla wszystkich aplikacji (gateway, worker, web, desktop, mobile, relay push). Wersję wyznacza
semantic-release z commitów Angular po squash merge. Wdrożenie: [deploy.md](deploy.md).
Zasady commitów i wybór gałęzi: [contributing.md](contributing.md).

Drzewo sięga górnej krawędzi sidebara. Koronę widać za nagłówkiem i przełącznikiem Threads/Bots.
Pionowy gradient wygasza cały rysunek przy wyszukiwarce, przed pierwszym wątkiem lub botem.
Wszystkie aplikacje korzystają ze [wspólnych grafik tła](../packages/ui/src/sidebar-art.ts).
W Dev drzewo ma postać
niebieskiego rysunku technicznego z siatką i linią wymiarową. W Nightly drzewu
towarzyszą fioletowe gwiazdy. W Becie obok gładkiej bursztynowej korony opadają
dwa liście. Stable pokazuje jednobarwną sylwetkę znaku. Dev, Nightly
i Beta mają też nazwę kanału pod nazwą aplikacji.

W web i desktop o ikonie i tle nagłówka decyduje `CANOPY_VERSION` **uruchomionego frontendu**.
Wersję można odczytać w podpowiedzi nagłówka i w Settings. Wąski drawer webowy
korzysta z tego samego tła. Na telefonie ikona i tło odpowiadają wariantowi aplikacji mobilnej.

## Schemat wersji

| Build | Wersja (`CANOPY_VERSION`) | Kanał | GitHub Release | Tagi obrazów Docker |
| --- | --- | --- | --- | --- |
| `main` | `X.Y.Z` | `stable` | wydanie `vX.Y.Z` | `vX.Y.Z`, `vX.Y`, `vX`, `latest`, `stable` |
| `next` | `X.Y.Z-beta.N` | `beta` | pre-release `vX.Y.Z-beta.N` | `vX.Y.Z-beta.N`, `beta` |
| `dev` | `X.Y.Z-nightly.N` | `nightly` | pre-release `vX.Y.Z-nightly.N` | `vX.Y.Z-nightly.N`, `nightly` |

- Startujemy od **0.1.0**. `feat` zwiększa minor; `fix`/`perf` i rozpoznany revert — patch.
  Pozostałe typy bez `BREAKING CHANGE` nie publikują wydania. W 0.x breaking zwiększa minor, np. 0.1.0 → 0.2.0;
  od 1.0.0 zwiększa major. Wrapper `release-analyzer.mjs` przekazuje odpowiednie `releaseRules`
  do `@semantic-release/commit-analyzer` na podstawie ostatniej wersji. Przejście na 1.0.0
  jest świadomą decyzją maintainera i wymaga osobnej zmiany polityki/wyznaczenia tego wydania.
- Po publikacji bety lub stable `X.Y.Z` następne nightly zaczynają się co najmniej od
  `X.(Y+1).0-nightly.1`. Wyższy wynik analyzera i dotychczasowej numeracji, np. skok major,
  zachowujemy. Sama publikacja bety lub stable bez wydawalnej zmiany na `dev` nie tworzy nightly.
  Przykład: z `0.6.0-nightly.4` powstaje `0.6.0-beta.1`. Kolejna zmiana na `dev` otwiera
  `0.7.0-nightly.1`. Po publikacji stable `0.6.0` automat może promować gotowy nightly `0.7`
  do `0.7.0-beta.1`, a jej publikacja otwiera serię `0.8` dla następnych nightly.
- `release.config.mjs`: Angular analyzer, Angular release notes i `@semantic-release/github`.
  Nie używamy `@semantic-release/git`, npm publish ani commitowanego CHANGELOG-a. Notatki są
  w GitHub Releases; bot nie dopisuje commitów wersji, więc promocje zachowują wspólną historię.
- **`latest` oznacza teraz najnowsze stable.** Nie powstaje rolling GitHub pre-release `latest`,
  tag `latest` ani obrazy `sha-*`. Tagi wersji pozostają niezmienne. Nie publikujemy poprawek
  starszych linii po nowszym stable bez osobnej polityki obsługi aliasów Docker.
- Updater: `stable` wybiera najwyższe stable, `beta` najwyższe stable/beta,
  `nightly` najwyższe nightly. Porównuje SemVer. Piny `vX`, `vX.Y`, `vX.Y.Z` wybierają tylko stable.
  Starsze ustawienie `latest` jest zapisywane jako `stable` przy starcie gatewaya.
- Samo utworzenie gałęzi na istniejącym tagu i merge `docs:` nie publikuje nowej wersji.
  `scripts/semantic-release.mjs` blokuje automatyczne pierwsze wydanie przed tagiem bootstrap.

`scripts/version.ts` liczy wszystko lokalnie i w CI:

```sh
bun scripts/version.ts                 # JSON: version, channel, releaseTag, prerelease, commit, shortSha, dockerTags
bun scripts/version.ts --field version # jedno pole
bun scripts/version.ts --github-output # klucze do $GITHUB_OUTPUT
```

W Release wszystkie buildy dostają dokładną wersję wyjściową semantic-release. Lokalnie skrypt czyta
tag na HEAD; bez niego zwraca niepublikowaną wersję `X.Y.Z-dev.<sha7>` i pustą listę tagów Docker.

## Wstrzykiwanie wersji

Stała `CANOPY_VERSION` z `@canopy/domain/release/version` czyta `process.env.CANOPY_VERSION`
(zapis z kropką, aby bundlery mogły go podmienić); uruchomienie ze źródeł pokazuje `0.0.0-dev`.

- binaria: `bun build --compile --define process.env.CANOPY_VERSION="…"` (`scripts/build-binaries.ts`),
- obrazy: `ARG`/`ENV CANOPY_VERSION` + etykiety OCI `org.opencontainers.image.version/revision/source`,
- web: Vite `define` (`apps/web/vite.config.ts`); widoczna w **Settings** (dół nawigacji) i w `GET /api/health`,
- desktop: `CANOPY_VERSION` → `-c.extraMetadata.version` (wersja aplikacji Electron, nazwy plików, `Version` deb)
  i `define` w sidecarach (`apps/desktop/scripts/build.ts`),
- mobile: `scripts/mobile-version.sh <tag>` zapisuje pełną wersję w roboczym
  `apps/mobile/canopy-version.json`; mobilne `src/version.ts` eksportuje ją jako `CANOPY_VERSION`.
  Metro bundluje plik dla zdalnych buildów EAS oraz OTA; `expo.extra.canopyVersion` pokazuje
  tę samą wartość w publicznym configu. Lokalnie domyślna wersja to `0.0.0-dev`.
  Nie wymaga zmiennej środowiskowej na zdalnym builderze i nie zmienia fingerprintu runtime,
- worker zgłasza ją gatewayowi w `Hello.host.worker_version` (kolumna `workers.version`),
- `canopy-gateway --version`, `canopy-worker --version`.

## Artefakty

### Licencje zależności

W buildach web, desktop i binarek Canopy odczytuje skład bundli z metadanych
Vite i Bun. Dołącza też noty dostarczane z pakietami natywnymi, runtime'em Bun
i używanymi ikonami. Brakujące teksty upstream można dodać w
`licenses/<nazwa pakietu>/<wersja>/` wraz z informacją o źródle.
W webie i desktopie wykaz jest dostępny w **Settings → Open-source licenses**.
Desktop zawiera też tekstowy wykaz w `resources/runtime/THIRD_PARTY_NOTICES.txt`.
Weryfikacja pakietu wymaga obu wygenerowanych wykazów, gdy przygotowany runtime zawiera
co najmniej jeden z nich. Dla rewizji sprzed wprowadzenia generatora wymaga wykazu Markdown.
Mobilne wydania i OTA generują plik offline podczas bundlowania Metro
([mobile.md](mobile.md#licencje-open-source)).

GitHub Release zawiera plik `<nazwa-binarki>.licenses.txt` dla każdej binarki
gatewaya i workera. `checksums.txt` obejmuje te pliki. Aktualizator nadal odczytuje
binaria z `manifest.json`. Obrazy Docker przechowują odpowiadający im plik w
`/usr/share/doc/canopy/THIRD_PARTY_NOTICES.txt`. Licencje pakietów systemowych
pozostają w katalogach dokumentacji dystrybucji.

Wykaz odtwarza dostępne noty. Obowiązki dystrybucji źródeł i ponownego linkowania
(np. dotyczące LGPL w Bun i libvips) trzeba ocenić dla użytych binariów i wersji.

### Binaria gateway i worker

```sh
bun scripts/build-binaries.ts                       # host → dist/release/canopy-{gateway,worker}-<os>-<arch>
bun scripts/build-binaries.ts --target all          # linux/darwin × x64/arm64 + windows-x64 (cross-compile)
bun scripts/build-binaries.ts --app worker --target linux-arm64 --outdir /tmp/out
bun scripts/build-web.ts && bun scripts/build-binaries.ts --target all --web dist/web   # gateway z web (Release)
```

Nazwy: `canopy-<gateway|worker>-<linux|darwin|windows>-<x64|arm64>`, `.exe` na Windows,
bez kompresji. Zawartość:

- cały JavaScript zbundlowany; migracje SQL to importy tekstowe (`packages/db`), kontrakty proto
  to wygenerowany TS — nic nie jest czytane z dysku w runtime,
- gateway osadza moduł natywny `@snazzah/davey` dla systemu i architektury celu.
  Skrypt sprawdza integralność pobieranych pakietów npm i dołącza informacje o licencjach.
  [Desktop](desktop.md#limity-rozmiaru-pakietu) umieszcza moduł obok skryptu gatewaya,
- **sharp** osadzony razem z libvips dla danego celu. Przy starcie pliki
  trafiają do `CANOPY_NATIVE_DIR`, domyślnie `~/.cache/canopy/native/<hash>` (macOS
  `~/Library/Caches/…`, Windows `%LOCALAPPDATA%\canopy\native`), z układem katalogów
  zachowującym rpath sharp; przy braku zapisu — unikalny katalog w `TMPDIR`.
  Pakiety sharp innych platform pobierane są z rejestru npm i weryfikowane `dist.integrity`
  (cache w `.tmp/release-native`),
- gateway na każdej z pięciu platform osadza rozszerzenie do przerywania odczytów SQLite.
  Kompilacja korzysta z nagłówków C dostarczanych przez kompilator (`-ffreestanding`), a SQLite przekazuje rozszerzeniu tablicę funkcji przy ładowaniu.
- gateway dla macOS osadza SQLite z FTS5 z przypiętego archiwum źródłowego weryfikowanego sumą SHA3-256.
  Przy operacji na bazie ładuje bibliotekę z prywatnego katalogu tymczasowego. Na macOS kompiluje ją `cc` z Xcode Command Line Tools.
  Budowanie gatewaya dla macOS na innym systemie wymaga `zig` 0.15.2 w `PATH`. CI instaluje tę wersję przed kompilacją dla wielu platform.
  Do uruchomienia gatewaya ze źródeł na macOS 15 ustaw `CANOPY_SQLITE_LIBRARY` na ścieżkę zwróconą przez `bun scripts/macos-sqlite.ts`,
- worker uruchamia CLI agentów (`claude`, `codex`, `grok`) z `PATH` (albo ścieżek z konfiguracji);
  nie są częścią binarki. Claude Agent SDK jest zbundlowany jako JS i dostaje ścieżkę `claude`,
- gateway z `--web <katalog>` osadza wynik `scripts/build-web.ts` tej samej wersji
  (`canopy-web.json`, inaczej build kończy się błędem) jako jedno archiwum zstd (ok. 13 MiB);
  web jest niezależny od celu, więc Release buduje go raz. Gateway rozpakowuje je do
  `CANOPY_WEB_DIR` i ładuje `handler.js` (handler adapter-node) we własnym procesie; `canopy-gateway web`
  uruchamia sam web (smoke) ([deploy.md](deploy.md#gateway-z-wbudowanym-web-jedna-binarka)).
  Bez `--web` gateway jest headless — tak budowany jest obraz Docker `canopy-gateway`.

Rozmiary (Bun 1.4.4, 0.0.0-main): linux-x64 124 MiB, linux-arm64 124 MiB,
darwin-arm64 105 MiB, windows-x64 131 MiB (ok. 95 MiB to runtime Bun, 18 MiB libvips).
Wbudowany web dodaje do gatewaya ok. 13 MiB (linux-x64 0.3.0-dev: 131,0 → 144,1 MiB).

### Obrazy Docker

Jeden `Dockerfile` z kontekstem w katalogu głównym repozytorium definiuje cele
`gateway` (z wbudowanym web), `worker` i `push-relay`, a także warianty
`gateway-prebuilt` oraz `worker-prebuilt` współdzielące `gateway-base`/`worker-base`
i przyjmujące gotowe binaria Linux (`x64`/`arm64`) z osobnego kontekstu `--build-context prebuilt=...`
(używane przez `release.yml`, aby nie kompilować binariów drugi raz).

```sh
V=$(bun scripts/version.ts --field version)
docker buildx build --target gateway --build-arg CANOPY_VERSION=$V --build-arg CANOPY_REVISION=$(git rev-parse HEAD) \
  --platform linux/amd64,linux/arm64 -t ghcr.io/itsoltech/canopy-gateway:dev .
```

| Obraz | Baza | Zawartość | Użytkownik | Healthcheck |
| --- | --- | --- | --- | --- |
| `canopy-gateway` | `debian:bookworm-slim` + git, ca-certificates, libstdc++6 | binarka gateway z wbudowanym web (`--web`, porty 7443 i 3000, `CANOPY_INSTALL_KIND=docker`, `CANOPY_WEB_HOST=0.0.0.0`); Git do źródeł skilli | `canopy` (65532), HOME `/home/canopy` | `canopy-gateway healthcheck` (TCP na `CANOPY_PORT` i `/api/health` web tej wersji) |
| `canopy-worker` | `debian:bookworm-slim` + git, curl, ssh, tini | binarka worker | `canopy` (10001) | `canopy-worker healthcheck` (link online wg `CANOPY_WORKER_STATUS_FILE`) |
| `canopy-push-relay` | `oven/bun:<wersja>-slim` | pakiet relaya uruchamiany przez Bun, HTTPS na 24444 | UID i GID 65532 | — |


Zmienne runtime Canopy mają prefiks `CANOPY_`. Relay pobiera poświadczenie Expo
z `EXPO_ACCESS_TOKEN` zgodnie z [instrukcją wdrożenia](deploy.md#relay-powiadomień-push).

Obraz `canopy-web` nie jest już budowany ani wydawany: web jest częścią `canopy-gateway`
(przejście dla Compose: [deploy.md](deploy.md#docker-compose-jeden-host)). Istniejące wersje i aliasy
`canopy-web` w GHCR zostają nietknięte — release ich nie przesuwa, a retencja nightly ich nie usuwa;
ewentualne sprzątanie pakietu należy do maintainera.

Kompilacja binarek i bundlowanie relaya odbywają się na `BUILDPLATFORM`.
Bundle relaya działa z Bun dla architektury obrazu docelowego.
Etap instalacji pakietów systemowych używa architektury docelowej.

### Desktop

`bun run --cwd apps/desktop package:<linux|mac|windows>` na hoście danego OS/arch
([desktop.md](desktop.md)). Z `CANOPY_VERSION` pliki nazywają się
`Canopy-<wersja>-<linux|darwin|windows>-<x64|arm64>.<AppImage|deb|dmg|zip|exe>`.
Jedna aplikacja `app.canopy.desktop` / Canopy współdzieli userData i `canopy://`.
Nazwy widoczne to `Canopy`, `Canopy (Beta)` i `Canopy (Nightly)` z ikoną danego
kanału. `productName`, wewnętrzna nazwa Electrona, nazwy plików i identyfikatory
instalacji pozostają stałe, aby aktualizacje i zmiana kanału zastępowały tę samą aplikację.
Pola poszczególnych OS opisuje [desktop.md](desktop.md#jedna-instalacja-i-kanały).
Kanał desktopu wybiera się lokalnie w **Settings → App updates → Update preferences**.
Domyślnie odpowiada zainstalowanemu buildowi.
To niezależna preferencja od polityki aktualizacji gatewaya/workera.
Stare Canopy Beta/Nightly wymagają jednorazowej ręcznej instalacji Canopy — Squirrel
nie aktualizuje między różnymi bundle ID. [Migracja](desktop.md#przejście-ze-starych-canopy-beta--canopy-nightly)
nie usuwa ani nie importuje starych danych.
Desktop publikuje też feedy electron-updater i pliki `.blockmap`. Feedy z runnerów są scalane
przed uploadem i sprawdzane względem SHA-512 assetów. Stable publikuje feedy `latest`
i `beta` dla tych samych instalatorów. Wydania beta publikują `beta`, a wydania nightly `nightly`.
Stable widzi wydania stable, Beta widzi stable i beta, a Nightly widzi tylko nightly.
Resolver dopuszcza ten sam commit lub jego potomka. Niższy SemVer jest możliwy przy
przejściu z Nightly do Beta, gdy beta zawiera kod uruchomionego buildu. Manifest nadal oznacza instalatory
`app: desktop`; feedy/blockmapy są w checksumach. ZIP i blockmapy macOS pozostają
wymagane; niepodpisane/ad-hoc macOS nie emituje feedu.
Na macOS każda architektura ma własny DMG, ZIP oraz binaria gatewaya i workera.
Dla Maca z Intelem wybierz `darwin-x64`, a dla Apple Silicon `darwin-arm64`.
Dostępność w danej wersji określa lista plików jej GitHub Release.

### Ikony kanałów

Źródłem ikon są [cztery pliki SVG](../design/brand/app-icons). Stable ma ciemnozielone
drzewo na szałwiowym tle, Beta dwa liście na bursztynowym tle, Nightly półksiężyc
i gwiazdy na fiolecie, a lokalny Dev niebieski rysunek techniczny. Automaty wydawnicze
nadal publikują trzy kanały. Gałąź `dev` publikuje Nightly.

Na całej szerokości sidebara fioletowe tło Nightly i bursztynowe tło Bety
przechodzą od 10% krycia u góry przez 4% w połowie gradientu do przezroczystości.
Dev używa neutralnej szarości z kryciem 8%, 3% i 0%. W Stable tło pod drzewem jest jednolite.

`bun scripts/icons/channel-icons.ts` odtwarza zasoby w
`apps/web/static/channels/{stable,beta,nightly,development}` i domyślne ikony Stable
w katalogu `static`. Kafelki 256 px dla Metro zapisuje w `apps/mobile/assets/channels`.
Opcja `--previews <katalog>` zapisuje plansze, małe rozmiary
na jasnym i ciemnym pasku oraz podglądy pod maskami iOS i Androida.
Repozytorium zawiera gotowe SVG, PNG, ICO, ekrany startowe i warstwy ikon
adaptacyjnych. Wydania macOS i iOS kompilują [projekty Icon Composer](../design/brand/apple)
za pomocą Xcode 26 lub nowszego. Build macOS Dev ma własny ICNS, którego reprezentacje
16 i 32 pt w skali 1× i 2× sprawdza natywne CI.

Web wybiera ikonę karty i PWA według wersji gatewaya z `GetClientCapabilities`
(cache 5 s, timeout 750 ms). Przy starcie BFF korzysta z `CANOPY_CHANNEL` albo z wersji
własnego buildu. Jawne ustawienie kanału działa również z deweloperskim gatewayem.
Przy utracie połączenia BFF zachowuje ostatni rozpoznany wariant.
HTML podaje adresy ikon i nazwę aplikacji przed uruchomieniem SPA.
Manifest PWA używa tego samego wariantu oraz stałych `id` i `start_url`.
Ekrany konfiguracji i pierwszego uruchomienia w Electronie korzystają z ikony
zainstalowanej aplikacji. Na telefonie nowe ikony launchera i splash trafiają do
użytkownika wraz z instalacją kolejnego IPA lub APK. [Ikony mobilne](mobile.md)

### checksums.txt i manifest.json

`bun scripts/release-manifest.ts <katalog>` liczy z assetów w katalogu (odrzuca nieznane nazwy):

Wymaga tagu wydania na HEAD albo jawnych `CANOPY_VERSION` i `CANOPY_RELEASE_TAG`.
Kanał wynika z tagu; sprzeczny `CANOPY_CHANNEL` lub numer wersji zatrzymuje publikację.

- `checksums.txt`: linie `sha256  nazwa` dla wszystkich assetów (z pominięciem generowanych `checksums.txt`, `manifest.json` i `manifest.json.sig`),
- `manifest.json`:

```json
{
  "schema": 1,
  "version": "1.2.3",
  "channel": "stable",
  "commit": "<sha>",
  "published_at": "<iso>",
  "protocol": { "worker_link": 1, "update": 1 },
  "assets": [
    { "app": "worker", "os": "linux", "arch": "x64", "name": "canopy-worker-linux-x64",
      "url": "https://github.com/itsoltech/canopy/releases/download/v1.2.3/canopy-worker-linux-x64",
      "sha256": "…", "size": 130504984 }
  ]
}
```

`protocol.worker_link` / `protocol.update` to `WORKER_LINK_PROTOCOL` / `UPDATE_PROTOCOL`
z `packages/domain/src/release/protocol.ts`, jeśli plik istnieje; inaczej `1`.
Assety desktop mają `app: "desktop"` (kilka formatów na jedną parę os/arch).
Feedy `latest*.yml`, `beta*.yml`, `nightly*.yml` i blockmapy nie wchodzą do tablicy
`manifest.assets`, bo nie mają pojedynczego os/arch. Obejmuje je `checksums.txt`.
Format manifestu i zamrożony protokół aktualizacji gatewaya/workera pozostają bez zmian.
Ukryty draft dostaje oba pliki dwukrotnie: najpierw z samymi binariami (`publish-server`), potem
przeliczone z assetami desktop (`publish-desktop`); wpisy serwerowe w obu wersjach są identyczne.
Publiczny release od początku zawiera komplet assetów i feedów wszystkich wymaganych platform.

### Podpis wydawcy

Opcjonalny asset `manifest.json.sig` zawiera JSON z polami `schema: 1`, `algorithm: "ed25519"`,
`key_id` oraz `signature` (64 bajty podpisu w standardowym base64 z dopełnieniem).
Wiadomość podpisywana przez Ed25519 składa się z bajtów UTF-8 tekstu
`canopy-release-manifest-v1`, pojedynczego bajtu LF i całej zawartości `manifest.json`,
włącznie z końcowym LF. Podpis powstaje od nowa i przechodzi samoweryfikację zarówno
dla plików serwera, jak i dla końcowego manifestu z instalatorami desktopu.

1. W prywatnym katalogu poza repozytorium utwórz parę Ed25519 i wyeksportuj klucz publiczny SPKI.

   ```sh
   umask 077
   openssl genpkey -algorithm ED25519 -out publisher-private.pem
   openssl pkey -in publisher-private.pem -pubout -out publisher-public.pem
   ```

2. Wybierz stabilny identyfikator (1–128 liter ASCII, cyfr, kropek, podkreśleń lub łączników).
   Dodaj parę identyfikator i treść `publisher-public.pem` do mapy `PUBLISHER_MANIFEST_KEYS`
   w `packages/updater/src/manifest-signature.ts`. Wydaj updater z tym wpisem.
3. Dla środowiska GitHub Actions `release-publication` ustaw zmienną
   `CANOPY_RELEASE_SIGNING_KEY_ID` na ten identyfikator. Zawartość prywatnego PEM
   zapisz jako sekret bez wypisywania jej w terminalu. Skrypt przyjmuje również base64 całego pliku PEM.

   ```sh
   gh secret set CANOPY_RELEASE_SIGNING_KEY --env release-publication < publisher-private.pem
   ```

Bez obu ustawień workflow publikuje zwykły manifest. Ustawienie wyłącznie jednego
z nich zatrzymuje generowanie. Przy wznowieniu draftu publikacja zastępuje podpis aktualnym
albo usuwa poprzedni podpis, jeśli końcowy manifest powstał bez klucza. Przy rotacji najpierw wydaj updater z oboma kluczami i poczekaj na jego wdrożenie.
Następnie zmień klucz i identyfikator w publikacji. Zachowaj stary klucz publiczny tak długo,
jak długo updater ma weryfikować wydania nim podpisane.

Etap 1 domyślnie obsługuje wydania bez podpisu. Etap 2 przewiduje włączenie
`requireSignature: true` po adopcji. [Weryfikacja podczas aktualizacji](updates.md#podpis-manifestu)

## Workflowy GitHub Actions

Reguły w głównym `package.json` przypinają `minimatch` 11.0.9 dla konkretnych
wersji `app-builder-lib`, `@electron/universal` i `@expo/fingerprint`.
Usuń daną regułę, gdy nadrzędny pakiet zacznie pobierać wersję z poprawką
[CVE-2026-118764](https://github.com/advisories/GHSA-g3hv-75wg-m249).

Pełny audyt nadal wykazuje
[CVE-2026-118773](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4)
i CVE-2026-118764 w kopiach `glob` i `minimatch` osadzonych w paczce
`npm` dostarczanej przez `@semantic-release/npm`. Bun instaluje te pliki z paczki
nadrzędnej nawet wtedy, gdy reguła rozwiązywania zależności zmieni wersję
w lockfile. `release.config.mjs` publikuje artefakty przez plugin GitHuba.

Workflow **Push CI** (`.github/workflows/push-ci.yml`) działa po pushu na chronioną
gałąź wydania. Przy promocji tego samego SHA na `next` korzysta z jego przebiegu na
`dev`, a na `main` szuka go najpierw na `dev`, potem na `next`. Release nadal wymaga
udanego wyniku dla dokładnego SHA. Promocja z pominiętymi jobami nie stanowi
samodzielnej podstawy do zawężenia testów kolejnego pushu.

Gdy push wymaga własnego CI, [`verify-push-ci.sh --find-base`](../.github/scripts/verify-push-ci.sh)
szuka najnowszego wcześniejszego Push CI na **tej samej gałęzi** w tym repozytorium.
Wymaga sukcesu workflow i joba `checks / Typecheck, tests, builds` oraz sprawdza
w Git, czy bieżący commit zawiera wskazaną rewizję w swojej historii.
Wybrany SHA trafia do selektora i do joba testów. Porównanie drzew obejmuje
także zmiany z pushów, które jeszcze trwają, nie przeszły lub zostały anulowane.
Gdy drzewa są identyczne, wystarczą kontrole statyczne, w tym tytuł commita.
Brak potwierdzonej bazy, błąd API lub przekroczenie czasu wyszukiwania oznacza pełne CI.

Push CI i PR-y korzystają z tych samych reguł wyboru w `.github/workflows/ci.yml`.
W pełnym przebiegu działają następujące joby.

- `static` zależy od `changes`. Zawsze uruchamia `test-shards.ts --check` i `format:check` (a przy pushu także `commitlint` pod Bun). Dla zmian kodu wykonuje `gen:check`, raz `svelte-kit sync`, a następnie równolegle kontrole read-only (`typecheck`, `svelte-check`, `lint`, `oxlint --type-aware`, `format:check`). Dla samego zakresu `docs` pomija ciężkie kontrole kodu.
- Dwanaście jobów `tests` cache’uje skompilowane rozszerzenie SQLite (`prepare-sqlite-reads.ts`), uruchamia własne `check:tmp`, generuje raporty JUnit i mierzy czas poszczególnych plików.
- `builds` kompiluje web i binaria. W PR-ach z `scope=full` buduje i wysyła binaria macOS/Windows tylko przy `native=true` (web i binaria Linux x64 buduje zawsze). W Push CI buduje wszystkie cele, a `push-native` zawsze uruchamia pełne testy źródłowe na macOS i Windows (w tym wszystkie pięć wersji Windows Codex CLI) równolegle z kompilacją.

Pełne Push CI uruchamia smoke artefaktów dla tego samego SHA.

- **Binaria.** `binary-smoke.yml` pobiera artefakt z `builds`. Na linux-x64, linux-arm64, darwin-arm64,
  darwin-x64 i windows-x64 smoke sprawdza `--version` gatewaya i workera, eksport obrazu
  w `canopy-worker self-check` i wersję zwracaną przez
  `/api/health` wbudowanego web. System przydziela wolny port na `127.0.0.1`.
  Na każdym z tych systemów test tworzy bazę SQLite i sprawdza jej tożsamość po ponownym otwarciu.
  Na linux-x64 uruchamia również cały gateway z supervisorem.
- **Obrazy.** `artifact-smoke.yml` buduje własne obrazy równolegle z `builds`.
  Na linux/amd64 test startuje obraz gatewaya ze świeżą bazą SQLite i sprawdza dostęp do web.
  Relay musi odpowiedzieć przez HTTPS i odrzucić żądanie bez poświadczeń.

Końcowy job **Typecheck, tests, builds** wymaga powodzenia wszystkich wybranych części.
W pełnym przebiegu pobiera też raporty shardów i sprawdza, czy każdy plik testowy wystąpił dokładnie raz.
Workflow **Push CI recovery** (`.github/workflows/push-ci-recovery.yml`) raz ponawia nieudane
joby pierwszej próby Push CI na `dev`, `next` lub `main`, jeśli wszystkie należą do testów:
shardy `Tests`, krok `Run affected tests` w `Affected client checks`, `push-native`,
`binary-smoke` albo `artifact-smoke`. Błąd statycznych checków,
buildów, anulowany job albo druga nieudana próba zostają czerwone do decyzji maintainera.
Gdy ponowienie przejdzie, workflow dopisuje komentarz do otwartego issue **Flaky tests in Push CI**
(albo zakłada nowe). Komentarz podaje SHA, link do pierwszej próby, nieudane joby i ich pierwsze nieudane kroki.
Z pobranego logu odczytuje unikalne nazwy testów z linii `(fail)` Buna.
Jeśli pobranie logu się nie uda, komentarz podaje ten stan osobno.
Po naprawieniu zgłoszonych przyczyn zamknij issue. Następny udany retry otworzy nowe.

PR lub push zmieniający wyłącznie Markdown lub obrazy dokumentacji w `docs/` (PNG/JPEG/WebP/GIF/SVG)
pomija testy, buildy oraz ciężkie kontrole kodu w `static` (nadal działają `test-shards.ts --check`,
`format:check`, a przy pushu również `commitlint`).

Dla zmian w poniższych obszarach CI uruchamia `static` i jeden job `Affected client checks`.
Zakresy można łączyć i dołączać do nich dokumentację. Job `clients` pobiera `postgres:17`
i uruchamia testowego PostgreSQL w `check:tmp` tylko przy `mobile=true`; dla pozostałych
zmian klienckich ustawia `CANOPY_TEST_NO_POSTGRES=1`.

| Zmienione pliki | Sprawdzenia klienta |
| --- | --- |
| Komponenty Svelte i CSS w `apps/web/src/` oraz TypeScript w `apps/web/src/lib/features/` i `apps/web/src/lib/shared/` poza katalogami `server/` i plikami `*.server.ts`, `*.worker.ts`, `*.d.ts` | Build interfejsu wspólnego dla przeglądarki i Electronu. |
| `apps/web/test/**/*.test.ts` | Zmienione testy i testy zależne. Sam test web nie wymaga buildu. |
| TypeScript powłoki w `apps/desktop/src/`, testy `apps/desktop/test/*.test.ts` i `tests/integration/desktop-*.test.ts` | Build powłoki Electron. Zmiana `desktop-main.ts` uruchamia też test tożsamości kanału, który czyta ten plik z dysku. |
| `apps/mobile/`, testy integracyjne `mobile-*.test.ts` i `*-mobile.test.ts`, skrypty wersjonowania i publikacji mobile oraz ich testy i fixture EAS | Zestaw mobilny i test tożsamości kanału sprawdzający m.in. konfigurację Expo. |

[`select-checks.ts`](../scripts/select-checks.ts) ustala zakres PR-a lub pushu.
[`test-affected.ts`](../scripts/test-affected.ts) zaczyna od tej samej listy plików
testowych co pełne CI. Odczytuje importy przez `Bun.Transpiler`, a ścieżki względne,
aliasy takie jak `#lib` i eksporty pakietów `@canopy/*` rozwiązuje przez `Bun.resolveSync`.
Od zmienionych plików przechodzi wstecz do wszystkich testów zależnych bezpośrednio
lub pośrednio. Dolicza wejścia procesów pomocniczych BFF i synchronizacji oraz testy
czytające pliki z dysku, m.in. kontrolę dostępu do modeli i sekretów BFF.
Cała lista bez duplikatów trafia do jednego `check:tmp`. Błąd odczytu grafu blokuje job.

Przykładowo poprawka samego limitu w `apps/web/src/lib/shared/model-preview.ts`
uruchamia testy zasobów modelu i strumieniowania pliku, obie kontrole źródeł oraz build web.
CI pomija wtedy shardy platformy, kompilację gatewaya i workera oraz natywne smoke.
Kontroler desktopu, katalog `runtime/` i punkty wejścia procesów gatewaya i workera, pakowanie, kod natywny, wspólne
pakiety, kontrakty, lockfile oraz usunięcia i przeniesienia spoza bezpiecznych ścieżek klienckich wybierają pełne CI.
Usunięcia wyłącznie wewnątrz ścieżek klienckich (komponenty/źródła web, `apps/web/test/*.test.ts`, `apps/mobile/**`,
`apps/desktop/test/*.test.ts` poza `packaging.test.ts`) pozostają w zakresie `clients`, bez zgłaszania błędu
brakującego pliku dla usuniętego testu.
Kontroler uruchamia osobne procesy i ładuje gotowy BFF. Te zależności wykraczają poza graf importów.

`.github/workflows/pages.yml` uruchamia się po zmianach źródeł strony, skryptów budowania,
logotypu, wspólnych tokenów wyglądu lub `packages/domain/src/oauth-return.ts` na `dev`.
Można go też uruchomić ręcznie. Workflow buduje `site/` skryptem `scripts/build-site.ts`
do `dist/site` i publikuje wynik przez `actions/deploy-pages`. Strona
przekierowania OAuth trafia pod `https://itsoltech.github.io/canopy/oauth/callback`
([konektory](connectors.md#stały-redirect-oauth)).
Katalog `site/demo/` trafia w całości do `dist/site/demo/`. README prowadzi do
[filmu 16:9](https://itsoltech.github.io/canopy/demo/canopy-demo.mp4).
[Montaż 4:5](https://itsoltech.github.io/canopy/demo/canopy-demo-mobile.mp4) ma ten sam dźwięk i czas trwania,
więc oba filmy korzystają na stronie z tych samych napisów WebVTT. Kadry startowe
`canopy-demo-poster.webp` i `canopy-demo-mobile-poster.webp` są dostępne pod tą samą ścieżką co filmy.
Zmiany `.github/**` zawsze wymagają całości, również przy rozszerzeniu `.md`.
Zakres PR-a liczymy od wspólnego przodka z gałęzią bazową. Porównanie obejmuje oba końce rename.
Błąd odczytu zmian w Git blokuje CI.
Testy live są opt-in (`CANOPY_LIVE`, prywatne klucze) i nie mają sekretów w CI.
Nowy push do PR anuluje jego poprzedni przebieg, łącznie z shardami. W `Push CI`
nowy push na `dev` anuluje wcześniejszy przebieg `dev` w toku (kolejny przebieg porównuje
drzewo od ostatniego zielonego Push CI na `dev`, a anulowany przebieg nie wyzwala recovery).
Przebiegi `Push CI` na `next` i `main` pozostają niezależne. Bun, cache pakietów i zamrożoną
instalację zapewnia wspólna akcja `.github/actions/setup-bun` (w tym w `PR title`).

W pełnym CI PR-a `select-checks.ts` wyznacza flagi `native` i `codex_matrix`. Gdy PR
dotyka ścieżek natywnych/platformowych (`apps/desktop/`, `apps/worker/`, `packages/process-governor/`,
SQLite w `packages/db/` i `apps/gateway/src/sqlite-*`, skryptów binarek/wersji, `.github/`,
lockfile/manifestu, ikony Dev lub testów wywoływanych w `native-checks.yml`, a także w trybie
fallback bez bazy), `builds` kompiluje też workera na darwin-arm64, darwin-x64 i windows-x64
oraz gatewaya z wbudowanym webem na windows-x64, a job `native` uruchamia kontrole na macOS
i Windows. Pozostałe pełne PR-y (np. zmiany czysto serwerowe w `apps/gateway/` czy `packages/domain/`)
pomijają ten koszt w PR; po scaleniu Push CI zawsze uruchamia `push-native`.
W `native-checks.yml` niezależne testy źródłowe są pogrupowane per OS, a na Windows archiwa
`@openai/codex` trafiają do cache Actions z weryfikacją sumy SHA-512 także przy trafieniu cache.
Gdy `codex_matrix=false` w PR, krok Windows CLI testuje przypiętą najnowszą wersję (`0.178.0`);
dla zmian Codex/sekretów/workflow (`codex_matrix=true`) oraz w każdym pełnym Push CI testuje
wszystkie pięć przypiętych wersji.
Natywne joby od razu wykonują testy źródłowe. Przed smoke sprawdzają zakończenie
buildu w tym samym przebiegu, pobierają artefakt `native-binaries-<cel>` i porównują
wersję zapisaną w buildzie z wersją binarki. `canopy-worker self-check` uruchamia na
każdym systemie natywne API obrazów przez `bun:ffi`. Windows sprawdza też odpowiedź
wbudowanego webu. W Push CI joby smoke pobierają parę gateway–worker dla swojego
celu, a natywne testy źródłowe wykonują się równolegle.
Na Windows instalacja pod testy źródłowe pomija skrypty pakietów. Test powłoki
pobiera binarkę dla wersji Electron zapisanej w lockfile, a smoke dostaje skompilowane
binaria z joba `builds`. Eliminuje to kompilację opcjonalnych modułów SSH na
runnerze testowym.

Na Windows test niepodpisanego pomocnika korzysta z `build.ts --build-windows-input`,
żeby sprawdzić także uruchomienie skryptu kompilacji po załadowaniu SDK.
W pełnym CI PR-a i Push CI krok `Check the Windows desktop gateway size` uruchamia
`apps/desktop/scripts/build.ts --check-gateway`. Buduje tylko skrypt gatewaya w katalogu
tymczasowym, bez pakowania aplikacji. Wypisuje rozmiar i zapas w bajtach. Release
używa tej samej kontroli przy budowie na każdej platformie z docelową wersją wydania
oraz sprawdza pliki gotowej aplikacji przed podpisaniem.

`scripts/test-shards.ts` przypisuje najdłuższe pliki do najmniej obciążonego sharda,
z deterministycznym rozstrzyganiem remisów i jawną listą ścieżek dla Bun.
`scripts/test-timings.json` zawiera zmierzone czasy całych plików w milisekundach,
łącznie z hookami; nowy plik dostaje domyślnie 1000 ms i automatycznie trafia do podziału.
Do diagnozowania konkretnego błędu CI można lokalnie uruchomić dany shard przez
`bun scripts/test-shards.ts 1` (analogicznie 2–12). Nie jest to obowiązkowa kontrola
przed PR; lokalną weryfikację dobieramy według [AGENTS.md](../AGENTS.md#testing-policy).
`--check` kontroluje podział, a `--verify-reports <katalog>` sprawdza dwanaście raportów
`timings-1.json` … `timings-12.json`. Raporty JUnit i natywne pomiary Bun są artefaktami CI
`test-profile-<numer>` (7 dni).

Odśwież wagi, gdy pomiary pokazują nierówny rozkład pracy, zwłaszcza po skróceniu
długiego scenariusza albo dodaniu grupy integracji. Zbierz dwanaście plików
`timings-*.json` z jednego udanego, pełnego CI w osobnym katalogu. Możesz użyć
kilku takich katalogów z tym samym zestawem plików. Polecenie odrzuca brakujące
lub powtórzone pliki i zapisuje do `scripts/test-timings.json` medianę dla każdego
testu. Porównuj czas najdłuższego sharda z innymi jobami, w tym natywnymi i smoke.

```sh
bun scripts/test-shards.ts --refresh-timings /tmp/ci-first /tmp/ci-second
```

Pełne CI PR-ów i chronionych gałęzi przypisuje każdy plik do jednego z dwunastu shardów.
Końcowa bramka wymaga kompletu raportów oraz sukcesu każdej wybranej części CI.
Statyczne checki i buildy biegną równolegle, a Push CI dodaje smoke binariów i obrazów.
Większa liczba shardów skraca testy na ścieżce krytycznej i zwiększa liczbę checkoutów,
instalacji i osobnych baz. Pomiary po zmianie obejmują czas kolejki i najdłuższy job,
w tym równoległe kontrole natywne.

`check:tmp` zarządza jednym PostgreSQL 17 na przebieg/shard i usuwa kontener po zakończeniu
procesu testowego. Każdy fixture dostaje osobną bazę. Gatewaye klonują niemodyfikowalny,
zmigrowany szablon; testy migracji nadal zaczynają od pustej bazy i wykonują prawdziwe migracje.
Bezpośrednie `bun test <plik>` nadal działa z własnym kontenerem fixture'a.

`.github/workflows/release.yml` ma harmonogram nightly z `dev` na minutę 40 każdej godziny UTC
(`40 * * * *`). Większość zmian trafia na telefony jako aktualizacja OTA, więc wychodzą wkrótce po scaleniu.
Nietypowa minuta :40 omija zatłoczone pełne godziny i połówki na GitHubie. Dla zdarzenia `schedule`
`plan` najpierw sprawdza po samym checkoutcie (przed instalacją Bun i Node), czy `EXPECTED_SHA` ma
już pojedynczy tag `v*-nightly.*` powyżej bieżącej granicy serii z opublikowanym GitHub Release —
wtedy od razu zwraca `published=false` bez uruchamiania `semantic-release`. W pozostałych przypadkach
`plan` wykonuje dry run semantic-release: brak nowych commitów lub
wyłącznie commity bez wpływu na wersję (`docs`, `ci`, `chore`, `test`, `refactor`, `style`, `build`
bez `BREAKING CHANGE`) daje `published=false`. W każdym kanale Release pomija wtedy odczyt
wyniku CI, buildy i publikację. To ten sam analyzer i historia kanałów co przy publikacji,
bez osobnego przybliżania reguł commitów lub porównywania wyłącznie plików.

| Zdarzenie / ref | Zachowanie |
| --- | --- |
| push do `dev` | CI dla SHA pushu ze sprawdzeniami dobranymi od ostatniego udanego Push CI na `dev` |
| udany Push CI po pushu do `dev` | Release fallback po 30 minutach sprawdza, czy harmonogram objął najnowszy SHA z udanym Push CI |
| schedule na domyślnej gałęzi `dev` | plan, a dla nowego nightly weryfikacja wyniku CI i budowa wydania |
| dispatch na `dev` | wydanie od razu, przez tę samą bramkę; wymagany `expected_sha` z historii gałęzi |
| push na `next` lub `main` | beta / stable dla SHA zdarzenia push, także po promocji i hotfix PR |
| dispatch na `next` lub `main` | ręczne wydanie z wymaganym `expected_sha` z historii gałęzi |
| push chronionego tagu `vX.Y.Z` | ręczne stable z historii `main`, z wymaganym wynikiem CI dla tego SHA |

Po zaplanowaniu wydania w każdym kanale job **Verified CI** odczytuje z Actions
pierwotny przebieg `push-ci.yml` dla dokładnego `EXPECTED_SHA` ze zdarzenia
`push` na chroniony `dev`, `next` lub `main` w tym repozytorium.
Przy dispatchu starszej rewizji szuka wyniku dla wydawanych źródeł, nawet jeśli
sam workflow ma nowszy SHA.

Jeśli Push CI czeka w kolejce lub trwa, Verified CI czeka na wynik w ramach 60-minutowego
limitu joba. Log wskazuje obserwowany przebieg. Budowa wydania, tagowanie, podpisywanie
i publikacja wymagają sukcesu zarówno tego przebiegu, jak i jego zbiorczego joba
`checks / Typecheck, tests, builds`.
Brak przebiegu, nieudane lub pominięte wymagane sprawdzenia, niepełne dane albo błąd API
blokują wydanie. Historyczny SHA bez wyniku Push CI również nie przechodzi tej bramki.
Przebieg PR-a i pominięty zestaw testów na gałęzi docelowej promocji
nie zastępują pierwotnego wyniku. Release korzysta z tego wyniku i sprawdza własny instalator Windows.

Push przez deploy key uruchamia Release, dlatego Promote i Back-merge do `next` nie wykonują
dodatkowego dispatchu. Back-merge do `dev` nadal dispatchuje Release z `expected_sha` commita merge.
Job `verify` dopuszcza wyłącznie chronione refy i sprawdza pełne `EXPECTED_SHA`
z dispatchu albo `github.sha` względem historii wybranej chronionej gałęzi
(w przypadku tagu: `main`). Pobiera tylko historię do osobnego bare repozytorium
z prawem odczytu. Dopiero po sprawdzeniu historii Release może pobrać zatwierdzone źródła.
Plan, tagowanie, pakowanie desktopu i publikacja wykonują narzędzia z rewizji
workflow. Manifest czyta wersje protokołów z zatwierdzonego SHA jako dane.
`release` ponawia sprawdzenie historii tuż przed pushem tagu. Nowe commity na
gałęzi trafiają do następnego przebiegu.

`scripts/semantic-release.mjs` przygotowuje prywatne bare lustro z gałęziami, wszystkimi tagami
i notes. Wyłącznie ref wydawanej gałęzi w lustrze wskazuje `EXPECTED_SHA`. semantic-release
25.0.9 dostaje to lustro jako `repositoryUrl`, więc jego kontrola pushu nie odrzuca starszego
SHA ani nie podciąga nowszych commitów. Wrapper czyta publiczne wydania z paginowanego API
GitHuba. Dla nightly pomija SHA już zawarte w najwyższych publicznych wydaniach beta lub stable.
Numeracja używa tego snapshotu i bazowego wyniku semantic-release. Generator notatek dostaje prawdziwy URL
repozytorium, aby zachować linki porównań i commitów. Plugin GitHub jest wyłączony w tym
wywołaniu: z lokalnego URL nie odczytałby owner/repo i sprawdzałby dostęp także w dry runie.

Przypięte semantic-release 25.0.9 ma poprawkę Bun w `patches/semantic-release@25.0.9.patch`:
czyta metadane każdego tagu z jego własnego refa `refs/notes/semantic-release-<tag>`;
wspólny stary ref `refs/notes/semantic-release` służy tylko jako fallback. Bez poprawki
`getTagsNotes` parsuje `git log --format=%d%x09%N --notes=refs/notes/semantic-release*`:
dla kilku tagów na jednym commicie przypisuje pierwszą notatkę wszystkim tagom,
a kolejne notatki pomija. Po promocji nightly → beta może więc przypisać nightly kanał beta;
`getLastRelease` odrzuci wtedy najnowsze nightly i wyliczy ponownie jego zajęty numer.
`git tag --merged`, fetch notes, przypięte lustro i analyzer nie gubią tagu.
Poprawka zachowuje osobne kanały przy promocjach, wspólnych tagach stable/beta/nightly
i back-merge. Pozwala też wrapperowi wybrać ostatni opublikowany commit jako punkt odniesienia,
pominąć zamknięte rezerwacje i zastosować granice wersji przed jej weryfikacją,
generowaniem notatek i tagowaniem. Plan i release używają tych samych narzędzi i przypiętej
zależności z rewizji workflow.

Po checkach semantic-release tworzy tag i notes w lustrze. Wrapper atomowo wysyła do origin
wyłącznie tag wydania i notes, bez force i bez pushu gałęzi. Dla pełnego wydania API GitHuba tworzy
ukryty draft z tym samym tytułem, notatkami i flagą prerelease, wskazujący przypięty SHA.
Artefakt Actions `release-revision` przekazuje ten SHA, gałąź kanału i zakres wydania do osobnego workflow Mobile release.
Promocja korzysta z SHA i gałęzi kanału.
`workflow_run.head_sha` może być inne przy dispatchu starszego commita. Przed checkoutem Mobile
i przed ustawieniem opóźnienia promocji wspólny workflow `release-revision.yml` sprawdza
repozytorium, ścieżkę workflow, zdarzenie i gałąź źródłowego Release. Czeka na sukces całego
przebiegu i pobiera artefakt tylko po udanym jobie `release`.
Promocja rozpoznaje również recovery dispatch uruchomiony z nowszym toolingiem na `dev`
dla starszego SHA na `next`: czyta `release-sha` i `release-branch` z artefaktu tego konkretnego
przebiegu, zamiast przypisywać mu `head_sha`/`head_branch` refa dispatchu. Nie wymaga odczytu inputs API.
Wymaga pełnego SHA, zgodnej gałęzi, publicznego wydania z manifestem na tym SHA oraz sukcesu
`Verified CI`, `release` i `publish-desktop` w zakończonym przebiegu. W historycznych
przebiegach recovery sprawdza dawny zbiorczy job CI i cztery joby smoke binariów.
Sam zarezerwowany tag, artefakt albo zielony przebieg z pominiętą publikacją nie wystarcza.
Artefakt rewizji zachowujemy 90 dni; starsze artefakty z retencją 7 dni działają do wygaśnięcia.
Brak, niepełna rewizja (starszy artefakt bez gałęzi) lub wygaśnięcie artefaktu nie daje dispatchowi
dowodu gotowości. Zwykłe push/schedule nadal używają SHA zdarzenia.
Podsumowanie promocji podaje wybrany recovery run i wynik jego bramki dla kandydata C0,
także gdy niezależny hold zatrzymuje samą promocję.
Lustro jest usuwane również po błędzie. Konflikt istniejącego tagu lub notes zatrzymuje push.
Awaria API po pushu może zostawić tag i notes bez GitHub Release; ponowienie odzyskuje
tę rezerwację według procedury poniżej.

### Limit notatek i odzyskiwanie po awarii draftu

Tag rezerwuje numer wersji nawet wtedy, gdy publikacja się nie uda. Dlatego wrapper
osobno wybiera początek zakresu notatek i linku porównania. Bierze pod uwagę publiczne
wydania z historii `EXPECTED_SHA`. Dla nightly stosuje tę samą granicę co przy promocji
(`nightlyBaseTag`), dla bety wybiera najwyższą opublikowaną betę lub stable, a dla stable
tylko poprzednie publiczne stable. Jeśli po publicznym nightly.28 zarezerwowano numery
29–31 bez publikacji, notatki nightly.32 obejmują cały zakres od nightly.28.
Dotyczy to także rezerwacji wyłącznie dla Mobile. Jeśli w historii nie ma jeszcze
publicznego wydania, pozostaje dotychczasowy zakres semantic-release.

Notatki zawierają wyłącznie nagłówki commitów, bez opisów PR i treści `BREAKING CHANGE`.
Sekcje pozostają zgodne z parserem What's new: Features, Bug Fixes i Performance Improvements,
w tej kolejności. Wersję nadal wyznacza analyzer na pełnych commitach, łącznie z breaking changes.
Wspólny limit `scripts/release-body.mjs` wynosi 124 000 jednostek UTF-16, poniżej limitu
GitHuba 125 000 znaków. Zbyt długi wynik zachowuje całe wpisy, zaczynając od funkcji i poprawek,
oraz dopisuje „… and N more changes” i link porównania. Limit obejmuje tworzenie draftu,
zastępcze generowanie notatek przy uploadzie, końcowy PATCH publikacji i snapshot release-index
(także po późniejszej ręcznej edycji body). Błąd API pokazuje komunikat oraz pola walidacji
z odpowiedzi JSON; nie wypisuje żądania, środowiska procesu ani wartości credentiali.

Przed semantic-release wrapper szuka tagu bieżącego kanału **dokładnie na `EXPECTED_SHA`**.
Jeśli GitHub Release nie istnieje, wymaga zgodnych notes `semantic-release-<tag>` i odtwarza
notatki według tych samych zasad co przy tworzeniu draftu. Zapisany `lastReleaseTag`
może wskazywać nieopublikowaną rezerwację. Wrapper sprawdza jego obecność w historii,
ale do notatek używa publicznego wydania, jeśli jest dostępne. Dry run zwraca tę samą wersję,
tag i kanał z `published=true`, bez zapisów; właściwy job tworzy brakujący draft.
Nie wywołuje wtedy semantic-release, nie tworzy kolejnego numeru, nie przesuwa tagu ani notes.
Istniejący draft wznawia publikację bez ponownego POST; wydanie publiczne kończy plan bez
nowego wydania. Niezgodny `EXPECTED_VERSION`, brak metadanych kanału, wiele pasujących tagów
lub przepisana historia kończą przebieg błędem. Błąd odczytu API nie oznacza braku wydania.
Po publikacji stable wrapper pomija rezerwacje nightly poniżej nowej granicy. Jeśli SHA
zawiera zmianę wpływającą na wersję od stable, można zaplanować ten sam commit pod nowym
numerem. Stary tag, notes i draft pozostają, a wznowienie wybiera już tylko rezerwację z
otwartego zakresu wersji. SHA sprzed publicznego stable kończy plan bez nowego nightly.

`workflow_dispatch.release_branch` wybiera `dev`, `next` lub `main`; domyślne `current`
zachowuje wybór z ref workflowu. Wspólne blokady używają **gałęzi wydania**, także gdy kod
workflowu pochodzi z `dev`. Joby plan/release oraz upload używają narzędzi z `github.workflow_sha`,
a źródła aplikacji i wszystkie artefakty pochodzą z `EXPECTED_SHA`. Tego samego SHA
wymaga `Verified CI`.
Artefakt `release-revision` przekazuje Mobile release także gałąź kanału, żeby recovery z `dev`
nie wybierało nightly zamiast beta/stable. Starsze artefakty nadal korzystają z ref przebiegu.
Jeśli rezerwacja nadal jest otwarta, pozwala to naprawić publikację starego SHA bez zmieniania
jego tagu ani gałęzi kanału.

Aby wznowić osieroconą betę, maintainer uruchamia nowy dispatch z `dev`.
W zmiennej `SHA_BETY` ustawia pełny SHA rezerwacji z udanym Push CI.

```sh
gh workflow run release.yml --repo itsoltech/canopy --ref dev \
  -f release_branch=next \
  -f expected_sha="$SHA_BETY"
```

Zwykłe Re-run starego przebiegu ani dispatch z niezmienionego `next` nie wczytają poprawki.
Nie trzeba tworzyć/usuwać tagu, zmieniać notes ani ponownie wykonywać Promote.
Plan poda zarezerwowaną wersję. Po potwierdzeniu wcześniejszego CI job `release`
utworzy draft na istniejącym tagu. Dalej obowiązuje zwykła kolejność images →
publish-server → publish-desktop → release-index. Publikacja wymaga podpisów zgodnych
z polityką kanału oraz kompletnego zestawu zweryfikowanych artefaktów.

Wszystkie przebiegi danej gałęzi (push, schedule i dispatch) mają wspólną grupę całego workflow
z `cancel-in-progress: false`: aktywny przebieg kończy się bez anulowania, a spośród oczekujących
pozostaje tylko najnowszy. Kolejny cykl czeka lub zostaje zastąpiony nowszym oczekującym,
nigdy nie publikuje równolegle. Ceną jest oczekiwanie także na desktop/notaryzację aktywnego nightly.
Nie wolno włączyć `cancel-in-progress: true`: aktywny przebieg może już publikować.
`dev`, `next`, `main` i poszczególne tagi mają odrębne grupy `release-<ref>`, więc różne kanały
zachowują równoległe buildy. Push i ręczny dispatch tej samej gałęzi nie publikują równolegle.
Joby ustalające wersję mają blokady per gałąź. Wspólna kolejka `release-branch-mutations`
serializuje zapis na drafcie, końcową publikację i przesunięcia gałęzi przez promocję.
GitHub uruchamia schedule wyłącznie z domyślnej gałęzi; musi nią pozostać `dev`.
Guard nie pozwala schedule wydać beta/stable po zmianie gałęzi domyślnej.
Cron może się opóźnić lub zostać pominięty. Dlatego pierwszy udany Push CI na `dev`
uruchamia w `release-fallback.yml` odliczanie 30 minut. Kolejne sukcesy nie przesuwają
terminu. W kolejce zostaje najwyżej jeden przebieg, który po zakończeniu bieżącego
rozpocznie kolejne 30 minut. Timery promocji działają niezależnie.
Po odliczeniu workflow wybiera najnowszy push na `dev` z udanym Push CI, nawet gdy
testy kolejnego commita jeszcze trwają. Sprawdza ostatni zaplanowany Release dla
wybranego SHA. Jeśli ten przebieg trwa
lub się powiódł, kończy pracę. W przeciwnym razie wysyła dispatch Release na `dev`
z tym SHA jako `expected_sha`. Dispatch może dotyczyć innej rewizji lub kanału, więc
nie zastępuje harmonogramu w tym sprawdzeniu. W razie zbiegu zdarzeń blokada gałęzi
i ponowne planowanie chronią przed podwójną publikacją.
Godzina nie jest gwarancją czasu dostępności aktualizacji. Pilne wydanie uruchamia maintainer
przez dispatch na `dev` z aktualnym SHA (również czeka na aktywny nightly).
Desktop przywraca cache Electron/electron-builder przed instalacją zależności;
cache pakietów Bun jest rozdzielony według OS, architektury i lockfile. Pakowanie macOS
korzysta z osobnego cache dla zależności workspace’u `@canopy/desktop`.
Każdy cel wywołuje `.github/workflows/release-desktop.yml`. Job `build` buduje runtime raz bez
sekretów podpisu. Job `package` czeka na artefakt z własnego `build`, więc może zacząć
podpisywanie i notaryzację, kiedy inne cele wciąż budują runtime. Wspólna akcja
`.github/actions/package-desktop` pakuje przygotowaną aplikację w osobnym jobie
po zielonym CI, a macOS i Windows ponawia maksymalnie dwa razy po przerwach
30 i 60 sekund.
Obejmuje to podpisywanie, notaryzację i tworzenie instalatorów. Ponawianie reaguje
na niezerowy kod wyjścia pakowania, bez dopasowywania komunikatów usług Apple/Azure;
błąd kompilacji kończy job od razu. Przed ponowną próbą usuwa cały katalog
`apps/desktop/release/<kanał>`, zachowując runtime i cache pobrań. Linux ma jedną próbę.
Anulowanie nie jest ponawiane; po ostatnim błędzie job zachowuje kod wyjścia pakowania.
Po udanym pakowaniu Release sprawdza podpisy przed przekazaniem plików do publikacji.
Job Windows uruchamia smoke po weryfikacji podpisu i przed wysłaniem artefaktu.
Sprawdza instalację, aktualizację przy działającym procesie Bun, wersje sidecarów i deinstalację.
Testy źródłowe, w tym kontrola ikony BFF, wymagają zgodności rewizji checkoutu z runtime.
Przy wznowieniu wydania ze starszej rewizji smoke nadal sprawdza instalator i wersje sidecarów.
Ta sama akcja działa w ręcznym `desktop-windows.yml`; lokalne polecenia `package:*`
zachowują pojedynczą próbę.

```mermaid
flowchart LR
    verify --> plan --> ci["Verified CI"]
    ci --> release --> images
    ci --> binaries --> images-build --> images
    ci --> macBuild["Build macOS"] --> macPackage["Package macOS"]
    ci --> linuxBuild["Build Linux"] --> linuxPackage["Package Linux"]
    ci --> windowsBuild["Build Windows"] --> windowsPackage["Package Windows"]
    images --> publish-server
    binaries --> publish-server
    publish-server --> publish-desktop
    macPackage --> publish-desktop
    linuxPackage --> publish-desktop
    windowsPackage --> publish-desktop
```

| Job Release | Wynik |
| --- | --- |
| `verify` | Sprawdza chroniony ref, pełne SHA i przynależność do historii gałęzi wydania. |
| `plan` | Skraca puste przebiegi `schedule` dla już wydanego SHA, a inaczej wykonuje dry run semantic-release na przypiętym lustrze, określa zakres Nightly i wybiera cele desktopu oraz obrazów (w tym `prebuilt_images`). Dla nowego stable sprawdza SHA względem publicznej bety tej serii. |
| `checks` (Verified CI) | Dla zaplanowanego wydania sprawdza wcześniejszy wynik CI po pushu na chronioną gałąź. |
| `binaries` | Buduje web i osadza go w binariach gatewaya. Kompiluje binaria gatewaya i workera dla wszystkich celów. |
| `images-build` | Buduje archiwa OCI dla amd64 i arm64 z SBOM i proweniencją; dla `gateway` i `worker` pakuje gotowe binaria Linux z `binaries` (z fallbackiem dla starszych rewizji). |
| `desktop` | Dla każdego celu buduje runtime i pakuje go w dwóch jobach. Podpisy i notaryzacja wymagają udanej bramki CI. Windows sprawdza instalator przed wysłaniem artefaktu. |
| `release` | Po sukcesie Verified CI rezerwuje wersję, wysyła tag oraz notes i tworzy ukryty draft dla pełnego wydania. |
| `images` | Kopiuje archiwa OCI do GHCR pod niezmiennym tagiem wydania. |
| `publish-server` | Wgrywa binaria, `checksums.txt` i `manifest.json` na draft. |
| `publish-desktop` | Dodaje instalatory, scala feedy, aktualizuje manifest i weryfikuje assety. Publikuje kompletny release i przesuwa aliasy obrazów. |
| `stop-builds` | Zatrzymuje pozostałe buildy, gdy rezerwacja wersji zawiedzie albo nie dojdzie do wydania. |
| `release-index`, `backmerge` | Po publikacji aktualizują indeks Pages oraz wykonują back-merge bety/stable. Retencja nightly działa niezależnie w codziennym `nightly-hygiene.yml`. |

**Wersja z planu.** Buildy dostają wersję z `plan`. `release` uruchamia semantic-release
z `EXPECTED_VERSION`; plugin `scripts/release-expected-version.mjs` (krok `verifyRelease`, przed
utworzeniem tagu) odrzuca inną wersję, a krok po nim porównuje wynik jeszcze raz. Rozjazd kończy
przebieg błędem bez tagu: użyj **Re-run all jobs** (nowy plan i buildy). `plan` i `release`
dzielą grupę `release-version-<ref>`. Blokada całego workflow `release-<ref>` obejmuje również
czas między planem a tagowaniem: drugi przebieg tej gałęzi zaczyna plan dopiero po zakończeniu
pierwszego i pobiera jego tagi/notes. Nie ma okna na dwa plany tej samej wersji w jednej gałęzi.

Ten sam hook `verifyRelease` sprawdza dokładny ref `refs/tags/<nextRelease.gitTag>`,
także w dry runie i bez `EXPECTED_VERSION`. Istniejący tag zatrzymuje plan przed generowaniem
notatek, prepare i tagowaniem, z komunikatem o zajętym numerze i sprawdzeniu metadanych kanału.
Nie pomijamy automatycznie numerów: konflikt może oznaczać niewłaściwy zakres commitów,
inną historię albo uszkodzone metadane, więc sam wolny kolejny numer nie dowodzi poprawności.
Nieudany odczyt refa również blokuje wydanie. Wyścig po sprawdzeniu nadal zabezpiecza
atomowy push bez force. Odzyskiwanie istniejącego tagu na dokładnym SHA pozostaje osobną
ścieżką: wznawia tę samą rezerwację, bez próby ponownego tagowania.

Po scaleniu poprawki odczytu kanałów do `dev` nie trzeba wykonywać żadnego polecenia
odzyskiwania, przesuwać tagów ani ponawiać Promote. Najbliższy harmonogram o :40 UTC
zobaczy istniejące `v0.2.0-nightly.147` i dla kolejnych releasowalnych commitów zaplanuje
`0.2.0-nightly.148`, o ile wcześniejszy przebieg nie zarezerwował już tego numeru.

**Przesunięta gałąź.** Nowy commit przed `plan` albo podczas checków nie anuluje aktywnego
wydania. Tag nadal wskazuje SHA startowe. Jeśli rezerwacja wersji zawiedzie,
np. z powodu przepisanej historii, `stop-builds` zatrzymuje rozpoczęte buildy i notaryzację. GitHub nadal
zastępuje starszy oczekujący przebieg nowszym; aktywnego nie anuluje. Na `dev` późniejsze
commity zbiera następny cykl godzinowy lub dispatch, także z Release fallback.

**Atomowa publikacja dla updaterów** (`scripts/release-upload.ts`, oba etapy można powtarzać):

1. Tag musi wskazywać `EXPECTED_SHA` (przekazane jako `GITHUB_SHA` do skryptów publikacji),
   a wersja, kanał i flaga prerelease muszą się zgadzać.
   Wrapper tworzy **draft**, zachowując semantykę `draftRelease: true`; ścieżka tagowa tworzy draft przy
   pierwszym uploadzie. Hook `addChannel` jest wyłączony: plugin GitHub może w nim utworzyć
   publiczny release mimo `draftRelease`. Promocje beta/stable budują własną wersję przez ten
   sam workflow, bez publikowania pustych kopii ani przełączania istniejących wydań.
2. `publish-server` wgrywa binaria i pliki zbiorcze wyłącznie na draft. Nie udostępnia jeszcze
   aktualizacji gatewaya/workera, instalatora workera ani nowych aliasów obrazów.
3. Kolejność uploadu: binaria/instalatory/blockmapy i opcjonalny podpis → feedy `*.yml` → `checksums.txt` → `manifest.json`.
   Skrypt odczytuje identyfikator draftu z paginowanej listy wydań i wysyła pliki przez REST
   bezpośrednio pod ten identyfikator. Przy ponowieniu pomija pasujące pliki, a pozostałe
   zastępuje wyłącznie na drafcie. Po przejściowym błędzie uploadu sprawdza stan i sumę pliku
   na GitHubie, usuwa ewentualny niekompletny zapis i ponawia tylko brakujący plik.
4. `publish-desktop` pobiera ponownie artefakt `binaries` i wszystkie gotowe `desktop-*`, scala feedy,
   liczy `checksums.txt`/`manifest.json` od nowa (wpisy serwerowe są identyczne, dochodzą `app: desktop`),
   wgrywa brakujące lub zmienione pliki. `--publish` wymaga wszystkich binariów, instalatorów,
   blockmap macOS/Windows oraz feedów dla Windows (`<kanał>.yml`), macOS (`<kanał>-mac.yml`)
   i Linux (`<kanał>-linux.yml`). Stable wymaga feedów `latest` i `beta`, beta wymaga `beta`,
   a nightly wymaga `nightly`. Przy wznowieniu draftu stable lub beta skrypt usuwa jego stare aliasy
   `nightly`. Obecny eksperymentalny linux-arm64 musi mieć też swój instalator i feedy.
   Po uploadzie skrypt sprawdza przez paginowane API **stan `uploaded`, rozmiar i SHA-256 każdego
   pliku**, łącznie z feedami i plikami zbiorczymi. Dopiero potem jednym PATCH ustawia `draft=false`;
   prerelease nigdy nie staje się `latest`, stable korzysta z wyboru GitHuba według wersji.
   Bezpośrednio przed PATCH, w tej samej kolejce co publikacja stable, nightly sprawdza
   aktualne najwyższe publiczne stable i jego SHA. Draft poniżej granicy następnego minor
   lub poza historią tego stable zostaje ukryty, nawet jeśli build zakończył się sukcesem.
   Po zmianie granicy wybierz **Re-run all jobs**, aby przeliczyć wersję i przebudować artefakty.
5. Aliasy obrazów (`nightly`, `beta`, `stable`, `latest`, `vX`, `vX.Y`) przesuwa
   `scripts/image-aliases.ts` (`docker buildx imagetools create`) **tylko do przodu**: alias wskazujący
   nowszą wersję (adnotacja `org.opencontainers.image.version` indeksu) zostaje. `publish-desktop`
   działa we wspólnej kolejce, więc dwa przebiegi nie cofną aliasu. Poprawka starszej linii stable
   przesuwa `vX.Y`, ale nie `latest`/`stable`. Aliasy zmieniają się dopiero po publikacji release.

Po sukcesie `publish-desktop` job `release-index` wywołuje `.github/workflows/pages.yml`.
Skrypt `scripts/release-index.ts` pobiera wszystkie strony Releases przez uwierzytelnione
`gh` z `GITHUB_TOKEN` joba. Zapisuje `dist/site/releases/v1.json` (`schema: 1`): tagi,
prerelease, daty publikacji, notatki i nazwy/URL-e assetów. Pomija drafty, wydania bez
manifestu/sum oraz pliki w stanie innym niż `uploaded`; wymaga obecności właśnie
opublikowanego tagu. Katalog pokazuje feed `nightly` wyłącznie przy wydaniach nightly.
Dzięki temu starszy desktop korzystający z Pages pomija dawne aliasy w wydaniach stable i beta.
Waliduje wynik tym samym dekoderem co klient przed uploadem Pages.
Weryfikacja rozmiarów i hashy oraz kompletności platform nadal odbywa się w
`release-upload.ts` **przed** upublicznieniem release; indeks jest tylko listą.

Ten sam krok zapisuje `dist/site/releases/notes-v1.json` (`schema: 1`). Generator
`scripts/release-notes.ts` parsuje sekcje Features, Performance Improvements i Bug Fixes
z tych samych publicznych GitHub Releases. Zapisuje wersję, datę i wpisy: typ
`feat`/`perf`/`fix`, scope, tekst bez prefiksu Angular oraz numer i URL PR-a (lub null).
Usuwa odnośniki do commitów, zachowuje tekst etykiet Markdown i kapitalizuje początek.
Generator scala bieżące wydania z poprzednim indeksem notatek Pages, więc retencja
GitHub Releases nie usuwa już opublikowanej historii. Bieżący body zastępuje starszy
wpis tej samej wersji. Tylko HTTP 404 oznacza pierwsze wdrożenie; inny błąd odczytu
przerywa publikację, zamiast skasować archiwum. Każdy kanał zachowuje najwyżej 200
najnowszych wersji; `truncated` wymienia kanały ze starszą, pominiętą historią.
Pierwszy indeks obejmuje dostępne wówczas wydania; nie odtwarza usuniętych bodies.
Notatki nie zastępują pełnego indeksu pobrań ani
GitHub Releases. Generator i parser są testowane lokalnie na fixture bodies,
bez publikacji tagów lub wykonywania workflowu wydania.

Pages wdraża stronę i indeks jednym artefaktem, serializowanym wspólną grupą `pages`
dla wszystkich kanałów i zwykłych zmian strony. Strona/skrypty pochodzą z bieżącego `dev`,
żeby wydanie starszej linii stable nie cofnęło strony OAuth. Zwykłe wdrożenie Pages
również odtwarza indeks z publicznych wydań, więc go nie usuwa. Awaria generowania
lub wdrożenia zachowuje poprzedni snapshot. Repo musi mieć Pages w trybie GitHub Actions;
workflow nie zmienia ustawień repozytorium. Klienci nie dostają tokena.

Klient sprawdzający kanał w dowolnej chwili widzi poprzedni release albo nowy z kompletem plików.
Dotyczy to również resolvera gatewaya/workera, instalacji workera i pobrań dokładnego tagu;
tag git może istnieć wcześniej, ale draft nie jest publicznym źródłem pobrań. Awaria wymaganego
desktopu lub weryfikacji pozostawia cały release ukryty. Ponowienie kontynuuje ten sam draft.
Po udanym PATCH, także gdy odpowiedź zaginęła lub zawiódł późniejszy krok aliasów, skrypt rozpoznaje
publiczny release i nie zmienia już jego assetów. Przejściowe błędy odczytu GitHuba nadal korzystają
z retry z #320; wyczerpanie retry przerywa publikację, zamiast udawać brak release.
Zapisów nie ponawiamy automatycznie — ich skutek sprawdza ponowiony job.
`promote.ts` nadal wymaga zielonego Release i liczy burn-in od późniejszego z `published_at`
oraz `manifest.json.updated_at`. Mobile uruchamia osobny pipeline EAS/TestFlight/OTA po
zielonym Release, który dla Nightly wyłącznie mobilnego kończy się po rezerwacji tagu. Opcjonalny krótszy retry
desktopu pominięto: nowy przepływ usuwa stan „publiczny release bez feedu”, a zmiana trwałego
harmonogramu sprawdzeń wymagałaby osobnej polityki.

**Cele desktopu.** linux-x64, darwin-arm64, darwin-x64 i windows-x64 są pełnymi, wymaganymi celami
nightly, beta i stable. Tylko linux-arm64 pozostaje eksperymentalny (`continue-on-error`):
buduje go beta i stable, a nightly tylko przy ręcznym dispatchu z `desktop_all_targets: true`
(dispatch wymaga `expected_sha` z historii gałęzi i wydaje tylko, gdy są niewydane commity).
Workflow buduje runtime na `macos-15` (Apple Silicon) i `macos-15-intel` (Intel).
Pakuje aplikacje odpowiednio na `macos-26` i `macos-26-intel`, gdzie `actool` ma frameworki potrzebne do kompilacji ikon.
Przy wznawianiu wydania lista wymaganych architektur macOS pochodzi z konfiguracji Desktop w wydawanej rewizji.

**Cache.** Pakiety Bun (`~/.bun/install/cache`, klucz z `bun.lock`) we wszystkich jobach z instalacją;
osobne klucze dla instalacji tylko workspace’u Desktop podczas pakowania macOS;
pobrania Electron/electron-builder w jobach desktop; warstwy obrazów w cache GHA per aplikacja.
Bundla web nie współdzielimy między jobami desktop: osobny job buildu opóźniłby start macOS
(ścieżka krytyczna desktopu) bardziej, niż oszczędza (~1 min na runner).

Akcja `upload-artifact` używa `compression-level: 0` dla archiwów `runtime-*` i `desktop-*`.
Runtime jest już w `tar.gz`, a instalatory i archiwa aktualizacji mają własną kompresję.
Format plików w wydaniu pozostaje bez zmian.

### Oczekiwane czasy

Mediana czasu siedmiu pełnych wydań z 10–12 grudnia 2026 przed optymalizacją podpisywania
wyniosła 38 minut. W każdym z nich publikacja czekała najdłużej na pakiet macOS x64.
W wydaniach [0.16.0-nightly.1](https://github.com/itsoltech/canopy/actions/runs/48953041455) i
[0.16.0-nightly.2](https://github.com/itsoltech/canopy/actions/runs/48966641896) od początku podpisywania
do znacznika czasu podpisu głównej aplikacji Intel minęło odpowiednio około 14 i 8 minut.
Po podpisaniu do komunikatu o powodzeniu notaryzacji upłynęło jeszcze około 9 i 5 minut.
Aby ocenić efekt zmiany, porównuj krok `Package` na obu architekturach i czas do
`publish-desktop`. Czas oczekiwania na Apple i dostępność runnerów są zmienne.

Merge do `dev` czeka na cykl godzinowy lub dispatch, a nowy przebieg dodatkowo na zakończenie
całego aktywnego nightly. Ręczny dispatch omija oczekiwanie na cron, ale nie blokadę przebiegów.

### Ponowienia i błąd notaryzacji

- **Nightly release recovery** ponawia nieudane zadania pierwszej próby Release na `dev`
  zarówno dla `schedule`, jak i `workflow_dispatch`, gdy na każdym nieudanym zadaniu GitHub zgłosił utratę łączności
  hostowanego runnera albo wyczerpanie prób `CreateArtifact` wskutek timeoutu.
  Ponowienie zachowuje SHA, wyniki ukończonych zadań i rezerwację wersji.
  Kolejną awarię i błędy z inną przyczyną obsługuje maintainer.
- Gdy Verified CI zatrzyma wydanie, sprawdź przebieg Push CI dla źródłowego SHA.
  Jeśli pierwsza próba zakończyła się mniej niż 5 minut wcześniej, Verified CI czeka na ponowienie
  z Push CI recovery i ocenia jego wynik. Starszej porażki nie czeka.
  Po naprawieniu przejściowej awarii i udanym ponowieniu tego CI ponów Release albo poczekaj na kolejny cykl.
- Po błędzie buildów albo publikacji użyj **Re-run failed jobs**: zachowuje wyjścia `plan`/`release`
  i powtarza nieudane joby z zależnymi. Ponowienie całego workflow po utworzeniu tagu kończy się
  „no release”, bo tag już istnieje. Artefakty buildów Actions żyją 7 dni, a artefakt rewizji 90 dni.
  Ponowiony job `release` może też zwrócić „no release”, gdy inne recovery opublikowało już tag.
  Wtedy `stop-builds` nadal anuluje cały przebieg, aby zatrzymać kosztowne buildy i notaryzację;
  API Actions nie pozwala anulować samych pojedynczych jobów. Nie zamieniamy tego w zielony
  dowód nowej publikacji. Promocja wybiera nowszy recovery po numerze przebiegu, a dopiero
  przy tym samym numerze porównuje próbę: późniejsze ponowienie starszego pushu nie zastępuje recovery.
- **Notaryzacja macOS zawiodła** (timeout Apple, odrzucenie, wygasła umowa/klucz): release pozostaje
  draftem, wszystkie updatery i aliasy obrazów zostają na poprzedniej wersji.
  Sprawdź log zadania `desktop` dla odpowiedniej architektury (status zgłoszenia `notarytool`,
  ważność sekretów i umów Apple), napraw przyczynę i użyj **Re-run failed jobs** — ponowi pakowanie macOS z zachowanego runtime
  i powtórzy `publish-desktop`, który dopisze assety mac, przeliczy feedy, sumy i manifest,
  zweryfikuje cały zestaw i opublikuje draft.
  Ponowienie działa także po tym, jak nowszy przebieg wydał już kolejny nightly.
- Ręczny stabilny tag musi należeć do historii `main`; ścieżka tagowa tworzy release przy uploadzie.

### Do potwierdzenia na pierwszych przebiegach

GitHub Actions nie da się uruchomić lokalnie. Na pierwszych przebiegach `dev` sprawdź:
`plan` (dry run z `contents: read`) podaje wersję i nie tworzy tagu; `release` rezerwuje tę samą wersję;
`images` kopiuje wieloarchitekturowe archiwa OCI z `images-build`; `imagetools inspect` czyta adnotację wersji
aliasu (log `stays at`/`→`), a `imagetools create` zachowuje obie platformy i SBOM; `release-upload.ts`
podmienia `manifest.json`/`checksums.txt` przez `.next` (brak pozostałych plików `.next`);
`publish-desktop` widzi artefakty z poprzedniej próby po **Re-run failed jobs**; `stop-builds`
anuluje przebieg po nieudanej rezerwacji wersji. Gdy podczas aktywnego nightly trafi zwykły merge,
sprawdź, że tag, manifest i rewizja obrazu nadal wskazują SHA startowe, draft pozostaje ukryty
do pełnej weryfikacji, a kolejny naturalny cykl obejmuje późniejszy commit z kolejnym numerem
nightly. Nie wymaga to force pushu ani ręcznego dispatchu. Dwa merge'e przed cyklem dają jeden nightly z obu commitów;
kolejny cykl na tym samym SHA albo po samych `docs` pomija `checks` i buildy.
Sprawdź też wspólną kolejkę schedule/dispatch i wywołanie Mobile release tylko po rzeczywistej publikacji.

Bez certyfikatu macOS otrzymuje podpis ad-hoc. Windows beta/stable wymagają Azure
Trusted Signing; nightly podpisuje przy komplecie trzech sekretów Azure, a bez
niego buduje unsigned z notice. Podjęta próba podpisania zawsze wymaga poprawnego
wyniku. Instalator i wszystkie `.exe` paczki (w tym aplikacja i Bun sidecarów)
muszą przejść `Get-AuthenticodeSignature` ze statusem `Valid` i wydawcą ITSOL;
błąd blokuje upload Windows. Szczegóły: [desktop.md](desktop.md#podpisywanie-windows).
PR-y nie budują Windows. Ręcznie uruchamiany `desktop-windows.yml` (`workflow_dispatch`) buduje
na `windows-2025`, podpisuje i weryfikuje podpisy.
Instaluje NSIS, sprawdza `--version` zainstalowanych gatewaya/workera i zachowuje
artefakt przez 3 dni, bez publikacji wydania. Nie potwierdza zachowania SmartScreen.
Konfiguracja certyfikatu macOS włącza obowiązkowy signing,
a kompletny zestaw notaryzacji włącza wbudowane `mac.notarize` i stapling przed zip/dmg.
Release sprawdza app przez `codesign --verify --deep --strict`, każdy runtime Mach-O
oddzielnie, Developer ID przez requirement i `spctl -a -vv` dla podpisanych buildów.
Notaryzowany build musi przejść Gatekeeper i `xcrun stapler validate`.
Patch Bun do `@electron/notarize@2.5.0` ponawia samo `staple` z walidacją do pięciu
razy (15/30/60/60 s), przed utworzeniem zip/dmg. Nie ponawia zgłoszenia ani nie
pomija notaryzacji; trwały błąd nadal zatrzymuje job. Szczegóły: [desktop.md](desktop.md#podpisywanie-macos-i-gatekeeper).
Scalanie feedów przyjmuje zarówno katalogi per cel, jak i płaski wynik
`download-artifact@v5`, gdy tylko jeden cel desktopu zakończył się powodzeniem.
Bez notaryzacji odmowa `spctl` jest oczekiwana i raportowana; sam podpis musi być poprawny.

### Sekrety podpisywania desktop

Sekrety dodaje maintainer do GitHub → Settings → Secrets and variables → Actions
(środowisko `release-signing`). Klucze pozostają w jobie podpisywania.
Do pobierania publicznych aktualizacji aplikacja nie potrzebuje tokena GitHub.

W **Settings → App updates → Releases** desktop pokazuje publiczne notatki GitHub Releases.
Dla pobieranej aktualizacji uwzględnia wydania od wersji docelowej do pierwszej nowszej
od zainstalowanej. Pobrane notatki przechowuje krótko w pamięci podręcznej.
Notatki stosują te same reguły kanałów co wybór aktualizacji. Starsze wydania mogą
nie mieć feedu danej platformy; klient nadal je pomija. Nowe wydania są publiczne dopiero
po przygotowaniu desktopu, więc brak feedu nie jest już zwykłym etapem publikacji.

1. Dołącz do **Apple Developer Program** i zaakceptuj aktualne umowy Apple.
   Na Macu w Keychain Access utwórz Certificate Signing Request, a w Apple Developer
   → Certificates, Identifiers & Profiles utwórz **Developer ID Application**.
   To certyfikat dystrybucji poza App Store; nie wybieraj Developer ID Installer
   ani Apple Distribution. Tworzenie może wymagać roli Account Holder lub uprawnienia
   do certyfikatów Developer ID. Zainstaluj pobrany certyfikat w pęku z kluczem prywatnym.
2. W Keychain Access → My Certificates wyeksportuj certyfikat **razem z kluczem prywatnym**
   jako `.p12`, zabezpiecz hasłem. Zakoduj plik do base64 (jedna linia, np.
   `base64 -i /secure/DeveloperID.p12 | tr -d '\n' > /secure/DeveloperID.p12.base64`).
   Sekrety `MAC_CSC_LINK` i `MAC_CSC_KEY_PASSWORD` przechowują odpowiednio base64 i hasło.
   Workflow mapuje je na `CSC_LINK` / `CSC_KEY_PASSWORD` electron-buildera.
3. Preferowana notaryzacja: App Store Connect → Users and Access → Integrations
   → App Store Connect API → Team Keys. Account Holder może najpierw zatwierdzić dostęp API.
   Utwórz klucz zespołowy z rolą **App Manager**, pobierz `.p8` (tylko raz), zapisz
   Key ID i Issuer ID. `APPLE_API_KEY` przechowuje **base64 zawartości `.p8`**, nie ścieżkę;
   `APPLE_API_KEY_ID` i `APPLE_API_ISSUER` identyfikatory. Na runnerze `.p8` jest dekodowany
   poza repozytorium z uprawnieniami 0600, przekazywany Apple jako ścieżka i usuwany po jobie.
4. Alternatywnie użyj Apple ID z dostępem do zespołu: `APPLE_ID`, app-specific password
   wygenerowane na account.apple.com → Sign-In and Security (`APPLE_APP_SPECIFIC_PASSWORD`)
   oraz Team ID z Apple Developer Membership (`APPLE_TEAM_ID`). Nie używaj zwykłego hasła
   konta. Pełny zestaw API ma pierwszeństwo; Apple ID nie jest wtedy przekazywane do buildera.
5. Windows: `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` należą do
   service principal Azure konta Trusted Signing **ITSOL**, z rolą **Trusted Signing
   Certificate Profile Signer** na profilu `canopy`. Wszystkie trzy są obowiązkowe
   dla beta/stable; nightly bez pełnego kompletu jest unsigned. Jawne pola
   `publisherName`, `endpoint`, `certificateProfileName` i `codeSigningAccountName`
   są w `build.win.azureSignOptions`; [wartości i kontrola podpisu](desktop.md#podpisywanie-windows).

Dokładna lista sekretów (wartości wprowadzaj przez bezpieczny prompt `gh`, nigdy do repo):

```sh
# Obowiązkowe dla Developer ID; gh odczyta base64 z bezpiecznie przechowanego pliku.
gh secret set --env release-signing MAC_CSC_LINK < /secure/DeveloperID.p12.base64
gh secret set --env release-signing MAC_CSC_KEY_PASSWORD

# Preferowany komplet notaryzacji — trzy sekrety.
gh secret set --env release-signing APPLE_API_KEY < /secure/AuthKey.p8.base64
gh secret set --env release-signing APPLE_API_KEY_ID
gh secret set --env release-signing APPLE_API_ISSUER

# Alternatywny komplet notaryzacji — zamiast powyższego.
gh secret set --env release-signing APPLE_ID
gh secret set --env release-signing APPLE_APP_SPECIFIC_PASSWORD
gh secret set --env release-signing APPLE_TEAM_ID

# Windows Azure Trusted Signing: obowiązkowe dla beta/stable, opcjonalne dla nightly.
gh secret set --env release-signing AZURE_TENANT_ID
gh secret set --env release-signing AZURE_CLIENT_ID
gh secret set --env release-signing AZURE_CLIENT_SECRET
```

`AuthKey.p8.base64` przygotuj tak samo jak `.p12`, z pliku `.p8`. Do pełnej dystrybucji
macOS potrzeba **2 sekretów certyfikatu + jednego pełnego kompletu 3 sekretów notaryzacji**.
Brak sekretów daje ad-hoc; sam certyfikat daje Developer ID bez notaryzacji.
Niepełny komplet notaryzacji nie uruchamia wysyłki do Apple i jest widoczny w logu joba.
Błąd kompletnych poświadczeń przerywa build zamiast publikować po cichu gorszy wariant.

Gatekeeper dla Developer ID + notarization + staple pokazuje standardowe potwierdzenie
pobrania aplikacji z Internetu. Bez notaryzacji lub przy ad-hoc blokuje uruchomienie
i może wymagać Privacy & Security → Open Anyway albo usunięcia quarantine po weryfikacji
źródła. Stare niepodpisane 0.1.0 na Apple Silicon może zgłaszać „damaged”. Ad-hoc naprawia
brak podpisu maszynowego, ale nie nadaje zaufania Apple i nie gwarantuje konkretnego tekstu
dialogu na każdej wersji macOS. Szczegółowa tabela i lokalne obejście:
[desktop.md](desktop.md#podpisywanie-macos-i-gatekeeper).

### Pierwszy przebieg CI na macOS

1. Na runnerach Intel i Apple Silicon sprawdź liczbę runtime Mach-O w logu,
   użycie Developer ID Application, powodzenie notaryzacji/staplingu oraz krok
   `Verify macOS signatures and notarization`. Ich błąd blokuje publikację całego release,
   przesunięcie aliasów obrazów i promocję; binaria pozostają na drafcie.
2. Pobierz dmg i zip z GitHuba na czystego Maca z quarantine. Uruchom app bez `xattr`,
   sprawdź utworzenie lokalnej bazy SQLite, start gatewaya, workera i web oraz zamknięcie procesów.
   Sprawdź `codesign -d --entitlements :-` dla app, helpera i jednego `runtime/bun`.
   Usługi są plikami JS; w app nie może być PostgreSQL ani CLI agentów.
3. Potwierdź jedną `Canopy.app`, `app.canopy.desktop`, wspólne userData i `canopy://`.
   Przełącz stable → beta → nightly i sprawdź wersję/kanał buildu po restarcie.
   Stare Canopy Beta/Nightly, w tym 0.2.0-nightly.2, zastąp ręcznie; zachowaj ich dane.
4. Sprawdź, czy każdy wymagany feed `*-mac.yml` wymienia oba ZIP-y, arm64 i x64.
   Feedy i blockmapy są uploadowane przed końcowym `manifest.json`; prerelease muszą
   pozostać oznaczone jako prerelease. Stary klient bez updatera wymaga instalacji ręcznej.
5. Sprawdź pobieranie, postęp, „Restart to update”, czysty shutdown i zachowanie danych.
   Beta powinna przyjąć nowsze stable, Stable wybiera wyłącznie stable. Sprawdź przejścia
   nightly → beta/stable oraz beta → stable. Klient czeka, gdy kandydat ma starszy lub rozbieżny
   commit. Zweryfikuj Squirrel i ten sam Developer ID oraz
   designated requirement. Osobno build ad-hoc: „Updates need a signed build”.

Podpisywania, polityki Gatekeepera, ticketów Apple i rzeczywistej instalacji aktualizacji
nie da się potwierdzić na Linuxie; walidacja konfiguracji buildera tego nie zastępuje.

Po zmianie układu runtime i pobieraniu PostgreSQL sprawdź dodatkowo:

1. Sprawdź raport `package-sizes-darwin-<arch>.json` obu paczek, brak `app.asar.unpacked` i node_modules w asar,
   jeden Bun, brak PG/CLI w app i zgodność architektury Mach-O z paczką. Framework Electron zostaje.
   Test integracyjny spakowanego runtime można uruchomić, wskazując katalog
   `Contents/Resources/runtime` przez `CANOPY_DESKTOP_RUNTIME` i wykonując
   `bun run check:tmp ./apps/desktop/test/runtime.integration.test.ts` z katalogu repozytorium.
   Test sprawdza rejestrację workera, start, zatrzymanie i ponowne otwarcie bazy.
2. Na czystych Macach Intel i Apple Silicon **bez Xcode/CLT** pobierz notarized dmg/zip w przeglądarce
   z quarantine i uruchom normalnie z Findera. Nowy profil Local ma uruchomić usługi z SQLite.
   Na osobnej kopii profilu PostgreSQL sprawdź automatyczny import, również gdy trzeba pobrać przypięty pakiet PG. Nie używaj
   `xattr -d`, wyłączania zabezpieczeń ani ręcznych podpisów. Zapisz ewentualny błąd
   polityki; test pod Bun w terminalu CI nie rozstrzyga śledzenia pochodzenia plików.
3. W cache PG użytym przy imporcie potwierdź względne symlinki ICU zamiast trzech kopii, jeden slice zgodny z CPU,
   `codesign --verify --strict` wszystkich Mach-O oraz `postgres --version`.
   Zmierz osobno rozmiar app, instalatora i cache PG; oszacowania z Linuxa nie są
   pomiarem macOS. Po imporcie wyłącz sieć i sprawdź ponowny start z SQLite.
4. Na świeżym katalogu danych remote nie może utworzyć cache ani pobierać PG.
   Brak zainstalowanego `claude` ma pokazać jasny status; własna ścieżka/PATH i login
   mają działać bez pobierania CLI. Osobno sprawdź Codex i Grok oraz zwykłe tury.
5. Podczas aktualizacji starszego profilu przerwij pobieranie pakietu PG i zamknij app. Ponowienie ma wznowić instalację, bez użycia
   częściowych plików i bez procesów sierot. Na kopii danych testuj major mismatch:
   odmowa startu, brak pobrania/usuwania danych i starych binariów. Po aktualizacji
   tej samej głównej wersji stare cache mają zniknąć dopiero po poprawnym starcie.

## Promocja i okres stabilizacji („burn-in”)

Nightly zbiera niewydane zmiany `feat`/`fix`/`perf` na `dev` w cyklu godzinowym lub po dispatchu
(zmiany bez wpływu na wersję nie publikują buildu). Gdy automat wybierze kandydata do bety,
`next` stabilizuje tę serię aż do publikacji stable. `dev` po publikacji bety wydaje zmiany
w kolejnej serii nightly. Stable powstaje z SHA gotowej bety tej samej wersji bazowej.
Promocja przebudowuje ten sam commit z nowym numerem wersji, nie kopiuje binariów między kanałami.
Okres obserwacji `dev → next` wynosi **6 h od daty commitera każdego commita**
(`landedAt` z `git show --format=%ct`).
Godzinowe grupowanie oznacza mniej commitów z własnym zielonym Release; promocja może wybrać
starszy ukończony nightly lub poczekać, aż cały nowszy prefiks dojrzeje i przejdzie Release.
Wynik samego CI gałęzi nie potwierdza publikacji wydania.

**Automatic promotion** (`promotion-review.yml`) ma harmonogram na minutę 17 każdej godziny UTC (`17 * * * *`).
Najpierw wykonuje **next → main**, potem **dev → next**, w jednej grupie
`release-branch-mutations`, wspólnej z ręcznym Promote, Back-merge i publikacją. Nie wymaga decyzji
maintainera w zwykłym cyklu. Po udanym Release z udanym jobem `publish-desktop`
Release fallback odczytuje gałąź z artefaktu `release-revision`. Dla nightly po 6 h,
a dla bety po 24 h od zakończenia przebiegu wywołuje Automatic promotion z `dry_run=false`.
Takie sprawdzenie działa też bez kolejnego pushu. Nie zmienia początku ani wymaganej
długości obserwacji. Automat ponownie ocenia oba kanały, ich blokady i aktualne SHA.
Oba workflowy instalują zamrożone zależności, aby prognoza używała tego samego analyzera
Angular co Release; nie uruchamiają `semantic-release --dry-run`, który sprawdzałby prawo pushu.

1. **Cutoff C0.** Dla dev wybieramy najnowszy ciągły prefiks historii first-parent, którego
   każdy commit ma datę commitera squasha starszą o co najmniej **6 h**. Dla next kandydatami
   są commity z opublikowaną betą i gotowym manifestem od co najmniej **24 h**
   (zmienna repozytorium `BETA_BURN_IN_DAYS`, domyślnie 1 doba). Początek obserwacji to późniejszy
   z `release.published_at` i `manifest.json.updated_at`. Dopisanie desktopu do manifestu
   zaczyna obserwację tej bety ponownie. Poprawka na `next` tworzy następną betę. Automat
   czeka na jej publikację, udany Release i pełny okres obserwacji nowego SHA.
2. **Poprawki i hold.** `fix` lub `perf` z odwołaniem `Blocks-Promotion` oraz revert
   mogą zatrzymać wskazaną zmianę w `(target, C]`. Cofamy cutoff przed najwcześniejszą
   taką zmianę i ponownie sprawdzamy wykluczone poprawki, także po wyborze starszego
   zielonego CI. Etykieta `promotion-hold` na scalonym PR zatrzymuje jego squash i wszystkie
   późniejsze commity. Jeżeli oryginał i poprawka mieszczą się w cutoffie, idą razem.
   Dla stable sprawdzamy także poprawki na `dev`, których nie ma jeszcze w `next`.
   Zatrzymują one promocję istniejącej bety, jeśli wskazują zawartą w niej zmianę.
   Aby uwzględnić poprawkę w stable, trzeba najpierw opublikować betę na SHA z poprawką
   i odczekać jej okres obserwacji.
   Blokada od poprawki wygasa po **4 h od kwalifikacji czasowej wskazanej zmiany**,
   zarówno w automacie, jak i w ręcznym Promote. Dla bety kwalifikacja następuje po
   6 h od daty commitera, a dla stable po okresie obserwacji najwcześniejszej gotowej bety,
   która zawiera zmianę. Każdy commit ma własny termin, którego kolejne powiązane poprawki
   nie przesuwają. Po upływie blokady najbliższy cykl może promować kandydata bez poprawki.
   Etykieta `promotion-hold`, otwarte zgłoszenie `release-blocker` i pauza `AUTO_PROMOTION=off`
   obowiązują do odwołania. Wymagania okresu obserwacji, gotowości Release dla C i wspólnej
   promocji oryginału oraz revertu, gdy oba mieszczą się w czasowym cutoffie C0,
   obowiązują niezależnie od limitu blokad od poprawek.
3. **Gotowość C.** Najnowszy przebieg Release **dokładnie dla C** na gałęzi źródłowej musi być
   zakończony sukcesem. Późniejszy zielony commit nie dowodzi poprawności wcześniejszego drzewa.
   Promocja do bety wybiera SHA z opublikowanym nightly otwartej serii. Oczekujące zmiany,
   które zdążyły ukazać się przed zamknięciem poprzedniej serii, mogą zostać wydane przez Nightly
   w nowej serii. Promocja do stable
   wymaga najnowszej publicznej bety stabilizowanej serii z udanym Release dokładnie dla jej SHA.
   Jeśli okres obserwacji już minął, a ten przebieg zakończył się błędem, decyzja podaje
   wersje stable i bety, SHA oraz odsyłacz do konkretnej próby Release. Raport linkuje
   nieudane wymagane zadania, także po publikacji (np. `backmerge / backmerge`).
   Błędy eksperymentalnych zadań desktopu dla Linux ARM64 wymienia osobno.
   Gdy API nie udostępnia szczegółów zadań, pozostaje odsyłacz do próby.
   Automat czeka na niewydane poprawki i aktywną publikację stable. Publiczne nightly z kolejnej
   serii nie wpływają na wybór kandydata. Otwarte issue `release-blocker`
   blokuje obie ścieżki. Zmienna repo
   **`AUTO_PROMOTION=off`** wstrzymuje promocje (brak/inna wartość włącza automat).
4. **Push i raport.** Target musi być przodkiem C. Kandydat C leży na historii first-parent
   źródła; po back-merge hotfixu target może być jego przodkiem przez drugi rodzic merge'a.
   Nie wybieramy wtedy cutoffu sprzed merge'a, który włączył hotfix.
   Tuż przed zapisem ponownie sprawdzamy referencje, publikacje, PR-y, blokery i CI. Zwykły push
   `<C>:refs/heads/<target>` bez force nigdy nie cofa gałęzi; rozbieżność wymaga Back-merge.
   Push przez deploy key uruchamia dokładnie jeden Release z `EXPECTED_SHA=C` ze zdarzenia push;
   skrypt nie wykonuje dispatchu po udanym pushu. Poprawka scalona do `next` uruchamia Release bety.
   `C == target`, brak bootstrapu stable lub zakres bez zmiany wersji oznacza no-op; docs-only
   nie tworzy bety. Każdy przebieg zapisuje C0, C, wersję oczekiwaną, listę włączoną i wykluczoną
   oraz przyczyny i terminy blokad w job summary, w tym wygasłe blokady jako
   `hold expired after 4 h: <reason>`. Prognoza wersji korzysta z tego samego analyzera Angular
   i granicy wynikającej z publicznych prereleases w historii kandydata.
   Release wyznacza wersję ponownie. Issue `Promotion history: <path>` przechowuje historię planów
   przed pushem (nie stanowi dowodu udanej publikacji; dowodem jest przebieg Release).
   Jeśli plan przekracza 64 000 znaków, zgłoszenie zawiera początek planu i odsyłacz do
   pełnego raportu w przebiegu promocji. Pozostałe miejsce mieści potwierdzenie pushu.
5. **Brak postępu.** Jeśli nadal aktywny hold lub `release-blocker` zatrzymuje zmianę przez co najmniej
   **7 dni od jej kwalifikacji czasowej**, tworzymy/aktualizujemy `Promotion stalled: <path>`
   z SHA i powodem (konkretna poprawka oraz PR/SHA albo etykieta/bloker). Wygasłe holdy
   nie wywołują tego alertu; etykiet i blokerów nie obchodzimy automatycznie.

**Publikacja stable.** Release weryfikuje zgodność SHA z najnowszą publiczną betą dla tej wersji bazowej
przed uruchomieniem buildów i ponownie po weryfikacji wszystkich assetów, tuż przed
upublicznieniem draftu. Dotyczy to także pushu do `main`, ręcznego dispatchu, recovery
oraz chronionego tagu stable. Po przesunięciu `main` do kandydata stable jego wersja bazowa
jest zamknięta. Późna poprawka bety używa kolejnej dostępnej wersji patch w tej linii.
Przed upublicznieniem nightly Release ponownie sprawdza dolną granicę od publicznej bety lub stable.
Jeżeli seria została zamknięta podczas buildu, wydanie pozostaje w drafcie, a kolejny plan
używa otwartej serii. Ponowienie zakończonej publikacji
pozostawia publiczne wydanie bez zmian. Do wznowienia starszej rewizji użyj nowego dispatchu
z `dev` zawierającego aktualną bramkę. Ponowienie historycznego przebiegu używa jego
pierwotnej definicji workflow.

**Koszt odczytu.** Skrypt stronicuje listę przebiegów `release.yml` i zamkniętych PR-ów
do `dev`/gałęzi źródłowej, a następnie wiąże je lokalnie przez dokładny SHA. Listę przebiegów
filtruje lokalnie, aby nie obciąć historii na limicie 1000 wyników filtrowanego wyszukiwania
Actions. Artefakt rewizji pobiera tylko dla dispatchów z zaufanych gałęzi wydania.
Dla rozważanego kandydata może pobrać joby Release, by sprawdzić bramkę CI i publikację.
Obsługuje również historyczne przebiegi z testami smoke w Release.
Recheck ponownie odczytuje publikacje, PR-y, CI i blokery oraz używa ponownie niezmiennych
danych git z pierwszego odczytu. Limit workflow wynosi 10 minut.

**Oznaczanie blokującej poprawki.** Dodaj osobną linię w treści commita lub opisie PR-a.

```text
fix(worker): handle reconnect after suspend

Blocks-Promotion: #68
```

Stopka wskazuje PR z tego repozytorium albo SHA squasha, np. `Blocks-Promotion: abc1234567890`.
Akceptuje 7–40 znaków hex. Revert zachowuje standardową linię `This reverts commit <sha>.`.
`Fixes`, `Refs`, `Related` i wcześniejsza linia szablonu `Fixes an earlier change` nie blokują
promocji. Automat nie wyciąga powiązań z edytowanych linii ani z `git blame`.
Aby wstrzymać wydania niezależnie od limitu 4 h, użyj otwartego zgłoszenia z etykietą
`release-blocker`.

Automat korzysta z wyniku CI po pushu, które obejmuje testy updatera i uruchomienie
binariów na czterech celach serwerowych. Release potwierdza ten wynik dla wydawanego SHA
i publikuje zweryfikowane artefakty. Promocja do stable wymaga również publikacji bety
oraz zakończenia jej okresu obserwacji. Testy live dostawców i ręczny scenariusz
self-update/rollback na realnej instalacji pozostają opcjonalne.

**Ręczny Promote.** Uruchom dispatch na chronionym `dev`. Nadal wybiera `dev-next`/`next-main` tym samym algorytmem.
`dry_run` (domyślnie true) wypisuje plan bez pushu, dispatchu i zapisu issue. Opcjonalne
przewidywanie następnego terminu w dry-runie zmienia wyłącznie czas na tym samym snapshotcie
historii/CI/etykiet: podaje próg soak, najbliższy cykl o :17 UTC i SHA. Nie zakłada przyszłego
powodzenia CI ani nie gwarantuje publikacji, jeśli stan repozytorium się zmieni. Parametr
`override=true` pozwala maintainerowi pominąć soak, pauzę i `promotion-hold`.
Termin wygaśnięcia blokady od poprawki jest nadal liczony od końca zwykłego okresu
obserwacji. Promote weryfikuje też zielone CI, ukończoną betę na SHA kandydata stable,
aktywną linię beta, blokery i fast-forward.
Stare wejścia `live_smoke`/`update_smoke` zachowano dla kompatybilności dispatchu, ale nie są
już bramkami. Zmienne `AUTO_PROMOTE_DEV_TO_NEXT` i `NIGHTLY_SMOKE_SHA` nie są używane.
Odczyt lokalny: `GITHUB_REPOSITORY=itsoltech/canopy bun scripts/promote.ts --automatic --dry-run`.
Polecenie fetchuje referencje/tagi i tylko czyta GitHub (autoryzacja `gh`), bez publikacji.
Gdy zapis historii po udanym pushu zawiedzie, następny cykl naprawia wyłącznie issue z planem
i SHA. Nie ponawia pushu ani nie dispatchuje Release, również dla istniejących znaczników
`canopy-promotion-pending`. Historia odróżnia zamiar przed pushem od jego potwierdzenia;
wynik publikacji pozostaje w Release. Po potwierdzonym pushu bez przebiegu Release przez godzinę
albo w przypadku zastąpionej rezerwacji bety automat może uruchomić jedną próbę wznowienia
z `dev`, z wybraną gałęzią i dokładnym SHA. Aktywny przebieg odkłada wznowienie.
Nieudane testy i pozostałe awarie Release wymagają usunięcia przyczyny przed publikacją.

**Bezpośrednia promocja `v0.13.0`.** Ręczny Promote na `dev` z `promotion=nightly-main`
sprawdza opublikowany `v0.13.0-nightly.96` i udane Release oraz Push CI dla SHA
`440d78a751e84de9339e4bb0deb9dea7eebb2c29`. Przy `dry_run=false` i braku otwartych
`release-blocker` wykonuje fast-forward `main` do tego commita. Ukończenie poprzedniej
bety i publikacja bety na SHA kandydata są pomijane dla tego jednego wydania.
Po potwierdzeniu pushu uruchom aktualny Release z chronionego `dev`:

```sh
gh workflow run release.yml --ref dev -f release_branch=main \
  -f expected_sha=440d78a751e84de9339e4bb0deb9dea7eebb2c29
```

Wydanie używa pełnego podpisywania i weryfikacji artefaktów stable.
Pierwsze zmiany po `v0.13.0` otwierają serię nightly `0.14.0`, z której
powstaje `0.14.0-beta.1`. Po publikacji bety kolejne nightly zaczynają się
od `0.16.0-nightly.1`.

Po publikacji bety **Back-merge** przenosi jej opublikowany SHA z `next` do `dev`.
Po stable zachowuje ścieżkę `main` → `next` → `dev` dla poprawek z `main`.
Push do `next` uruchamia Release; po pushu do `dev` skrypt wykonuje jeden dispatch z SHA merge'a,
bo `dev` nie ma triggera push Release. Dla promocji bez rozbieżności jest to no-op.
Przy konflikcie otwiera PR i zatrzymuje dalsze przenoszenie. Po rozwiązaniu konfliktu i squash
merge PR uruchom Back-merge ponownie: dopisze merge commit przywracający relację przodków.
PR utworzony przez `GITHUB_TOKEN` nie uruchamia workflowów PR. Jeśli brakuje wymaganych
checków, maintainer zamyka i ponownie otwiera PR, aby uruchomić CI oraz commitlint przed scaleniem.

## Retencja nightly

**Nightly hygiene** (`scripts/prune-nightly.ts`, workflow `nightly-hygiene.yml`) działa codziennie
o 04:30 UTC oraz na żądanie (`workflow_dispatch`); grupa `nightly-hygiene` nie dopuszcza dwóch
przebiegów naraz. Nie jest już wywoływany po każdym wydaniu w `release.yml`. Nic, co
powstało lub zmieniło się w ciągu ostatnich **6 h**, nie jest usuwane (publikacja w toku albo do
„Re-run failed jobs”).
Codzienny cron sprząta niezależnie od liczby wydań w ciągu doby. Limit 10 ukończonych wydań
oznacza liczbę wersji, nie gwarantowane 10 godzin historii.

1. **GitHub Releases.** Zachowuje 10 najnowszych ukończonych (z `manifest.json`) prereleases nightly
   i usuwa starsze. Nieukończony nightly (bez `manifest.json`: publikacja nieudana/anulowana, niewidoczny
   dla updaterów) usuwa, gdy istnieje nowszy ukończony nightly i minęło 6 h; inaczej zostaje do
   ponowienia. Pozostawia tagi git i notes semantic-release: są potrzebne do numeracji oraz historii
   kanałów. Cache gatewaya zachowuje manifest/binarie jego wersji. Starszy nightly na zimnym cache może
   wymagać ręcznego przejścia na zachowany release.
   Drafty są pomijane przez retencję, także gdy mają już serwerowy `manifest.json`;
   pozostają do ponowienia albo ręcznego porządkowania przez maintainera.
2. **GHCR** (`canopy-gateway`, `canopy-worker`, `canopy-push-relay`, REST
   `/orgs/{org}/packages/container/{name}/versions`). Usuwa wersję pakietu (digest) tylko gdy:
   - wszystkie jej tagi to wersje `vX.Y.Z-nightly.N`, których nightly nie jest już zachowany
     (także sprzed lat, bez release'u) i które są starsze od najnowszego ukończonego nightly;
   - nie ma żadnego innego tagu (`nightly`, `beta`, `latest`, `stable`, `vX`, `vX.Y`, wersja
     beta/stable, `buildcache`…), więc beta i stable nigdy nie podlegają retencji;
   - nie jest celem aliasu `nightly`/`beta`/`latest`/`stable` — po digeście (wspólna wersja) i po
     adnotacji `org.opencontainers.image.version` indeksu aliasu;
   - jej `updated_at` jest starsze niż 6 h (przesunięcie aliasu też liczy się jako zmiana).

   Nieotagowane wersje (manifesty platform, manifesty atestacji SBOM/provenance) skrypt czyta z indeksu
   OCI przez API rejestru (`/v2/.../manifests/<digest>`, token pull z `ghcr.io/token`). Usuwa je tylko,
   gdy wskazuje je usuwany indeks, a żaden pozostający indeks (otagowany lub nie, np. stary indeks aliasu)
   — przed samym indeksem, więc przerwany przebieg dokończy następny. Nieotagowanych wersji bez
   usuwanego rodzica (pochodzenie nieustalone) nie rusza; takie sieroty, np. po ręcznym usunięciu
   indeksu, usuwa administrator. Błąd odczytu rejestru pomija cały pakiet. Wycofany pakiet `canopy-web`
   nie jest przeglądany: jego wersje zostają.
   Niedostępny pakiet relaya z odpowiedzią HTTP 404 jest pomijany, także przed pierwszą publikacją.

Najpierw releases, potem GHCR: brak dostępu do pakietu kończy job błędem z opisem dopiero po
przycięciu releases (nie wpływa na przebieg `release.yml`, bo retencja działa w osobnym dziennym workflow).
Ręcznie: workflow dispatch
`Nightly hygiene` z `dry_run: true` albo lokalnie `GH_TOKEN=… GITHUB_REPOSITORY=itsoltech/canopy bun
scripts/prune-nightly.ts --dry-run` — wypisuje tylko plan (nazwy, tagi, id). Harmonogram działa naprawdę.

**Uprawnienia GHCR.** Job ma `packages: write`, ale `GITHUB_TOKEN` może listować i usuwać wersje
pakietu organizacji tylko, gdy repozytorium ma do niego rolę **Admin**: w ustawieniach każdego
pakietu (`canopy-gateway`, `canopy-worker`) → *Manage Actions access* → dodaj
`itsoltech/canopy` z rolą **Admin** (domyślna rola połączonego repozytorium to Write, która wystarcza
do pushu, nie do usuwania). Bez tego job zgłasza `GHCR canopy-…: no access to package versions`.

## Ustawienia repozytorium (stosuje maintainer/rodzic)

- Feature PR: wyłącznie **squash merge**, tytuł PR jest tytułem commita. Wymagane checki:
  `Typecheck, tests, builds` i `commitlint` (workflow PR title), oba z integracji GitHub Actions
  **15368**. Stopka `BREAKING CHANGE` musi zostać w body squasha.
- Promocje są pushami **fast-forward**, back-merge bezpośrednimi commitami merge bota — nie
  korzystają z przycisku merge PR. Nie wymagaj linear history dla back-merge. Rulesety gałęzi
  nie obejmują tagów ani notes semantic-release.
- Actions: joby żądają `contents: write`, `packages: write`, `actions: write`, `issues: write`
  lub `pull-requests: write` według potrzeby. Włącz „Allow GitHub Actions to create and approve
  pull requests” dla PR konfliktowych. Utwórz etykiety **release-blocker** i **promotion-hold**. Proponowana gałąź
  domyślna: **dev** (również dla workflowów schedule/dispatch).
- Pierwszy push tworzy pakiety GHCR prywatne: w ustawieniach pakietów `canopy-gateway`
  i `canopy-worker` ustaw **Public** (albo daj dostęp konkretnym użytkownikom)
  i połącz je z repozytorium (etykieta `org.opencontainers.image.source` robi to automatycznie).
  W *Manage Actions access* nadaj repozytorium rolę **Admin** (retencja nightly usuwa wersje,
  [Retencja nightly](#retencja-nightly)).
  Runnery `ubuntu-24.04-arm`, `macos-15`, `macos-15-intel`, `macos-26`, `macos-26-intel` i `windows-2025` muszą być dostępne.
- Pages: w *Settings → Pages* ustaw źródło **GitHub Actions** (workflow `pages.yml`).
- GitHub „immutable releases” pozostaw wyłączone ze względu na retencję nightly, która usuwa
  stare wydania i zachowuje tagi. Upload kończy się przed publikacją; ponowienia nie zmieniają
  publicznych assetów. Zmiana ustawienia nie jest częścią tej procedury.

### Opóźnienia w Release fallback

W **Settings → Environments** utwórz trzy środowiska bez sekretów. Ogranicz każde
do gałęzi `dev` i ustaw **Wait timer** w minutach.

| Środowisko | Minuty | Co sprawdza automat |
| --- | ---: | --- |
| `nightly-delay` | 30 | Czy uruchomić Release dla najnowszego commita na `dev` z udanym Push CI |
| `beta-delay` | 360 | Czy można promować nightly |
| `stable-delay` | 1440 | Czy można promować betę |

GitHub odlicza czas bez zajmowania runnera. `deployment: false` pomija wpis
w historii wdrożeń. Bez ustawionego timera job ruszy od razu. Przy zmianie
`BETA_BURN_IN_DAYS` dostosuj też `stable-delay`, żeby dodatkowe sprawdzenie
wypadło po okresie obserwacji. Godzinowy harmonogram pozostaje aktywny.

### Rulesety i deploy key

Maintainer konfiguruje rulesety poza repozytorium. Aktywny ruleset
**Release branches: no deletion or force-push** chroni `dev`, `next`, `main` przed usunięciem
i force-pushem. Ruleset **dev: pull requests with green checks** zachowuje na `dev`
obydwa wymagane checki i squash. Ruleset **next and main: code owner review** obejmuje
gałęzie beta i stable. Oba rulesety PR mają te same ustawienia review:

- [`.github/CODEOWNERS`](../.github/CODEOWNERS) przypisuje wszystkie pliki do `@nixuuu`.
  GitHub wymaga akceptacji code ownera od PR-ów innych autorów i unieważnia ją po zmianie diffu.
- Liczba ogólnych akceptacji wynosi zero. GitHub pomija wymóg akceptacji code ownera,
  gdy jedyny code owner sam wystawił PR. Auto-merge nadal czeka na wymagane checki.
- Bypass **DeployKey / always** obsługuje pushe promocji i back-merge.
  Administratorzy repozytorium podlegają wymaganiom PR przy scalaniu.

GitHub czyta `CODEOWNERS` z gałęzi docelowej. `next` i `main` zaczną wymagać tej
akceptacji, gdy plik dotrze na nie w zwykłej promocji. Dla stosów bazujących na
`dev` operacja `gh stack merge` kieruje scalenie do chronionego `dev`.

GitHub nie przyjmuje GitHub Actions (`GITHUB_TOKEN`) jako aktora bypass rulesetu. Zapis gałęzi
wykonują przez SSH joby `promote`, `review` i `backmerge` z write deploy key
**Release automation (promote, back-merge)**. Zapisz prywatny klucz jako
`RELEASE_DEPLOY_KEY` w środowisku `release-automation`. Back-merge używa sekretu
środowiska w pierwszej kolejności. Release przekazuje także sekret repozytorium
do wywołania Back-merge na czas przenoszenia klucza do środowiska. Checkout z chronionej
rewizji workflow utrzymuje poświadczenie SSH do końca joba. Brak klucza zatrzymuje
mutację z komunikatem. Dry run Promote/Automatic promotion działa bez klucza.

Przed użyciem skonfiguruj w GitHub środowiska `release-automation`,
`release-signing` i `release-publication` z polityką wdrożeń ograniczoną do
`dev`, `next`, `main` oraz chronionych tagów stabilnych. Osobny ruleset tagów
stabilnych powinien ograniczać tworzenie do maintainerów i blokować zmianę oraz
usunięcie tagu. Ograniczenia refów są potrzebne także dla historycznych rewizji
workflow. Do `release-signing` przenieś poświadczenia Apple i Azure używane przez
desktop. Po wdrożeniu workflow na wszystkich obsługiwanych refach usuń kopie
sekretów z poziomu repozytorium i organizacji. `release-publication` używa
wbudowanego tokenu joba. Rewizję historyczną weryfikuje aktualny workflow, a
pakowanie wymaga zgodności jej artefaktów z bieżącym formatem runtime desktopu.

`GITHUB_TOKEN` nadal obsługuje API (issue, PR, dispatch `dev`). Pozostałe joby Release używają
go do tagów, notes i GitHub Releases; konfiguracja semantic-release nie zawiera pluginu git
ani CHANGELOG-a i nie tworzy commitów na gałęziach. Nie dostają deploy key.
Nightly hygiene usuwa wyłącznie wydania nightly i wersje GHCR, pozostawiając tagi/notes;
Mobile release ustawia wersje jedynie w roboczych `app.json` i `canopy-version.json`, a build number prowadzi EAS;
Pages publikuje przez API Pages, bez pushu gałęzi. Te workflowy nie wymagają bypassu.

Automat promuje wydania bez ręcznego dispatchu. Maintainer może użyć **Promote**
z zachowaniem obowiązkowych bramek. Funkcje trafiają do `dev`, a poprawkę do stabilizowanej
serii można scalić do `next`. Release publikuje betę, uruchamia Back-merge i rozpoczyna okres
obserwacji. Publikacja stable wymaga dokładnego SHA bety tej samej wersji bazowej.

### Wydania aplikacji mobilnej

Workflow `Mobile release` (`mobile-testflight.yml`) obsługuje wszystkie kanały
(`dev` → `nightly`, `next` → `beta`, `main`/stabilny tag → `stable`). Wymaga sukcesu
joba `release` i właściwego tagu na SHA. Dla pełnego wydania wymaga też udanego `publish-desktop`.

Po harmonogramie, pushu i ręcznym uruchomieniu Release wyzwalaczem jest `workflow_run`.
Po wywołaniu Release przez bota z `GITHUB_TOKEN` GitHub może pominąć to zdarzenie.
Dlatego przy takiej publikacji końcowy job `notify-consumers` wywołuje Mobile release na `dev`
z parametrem `release_run_id`. Po pełnym nightly lub becie wywołuje też Release fallback
z tym samym numerem. Oba workflowy czekają na wynik Release i odczytują jego artefakt
`release-revision`. Jeśli GitHub dostarczy również `workflow_run`, sukces `notify-consumers`
powstrzymuje drugie uruchomienie publikacji i timera. Przebieg bez rezerwacji wersji
nie wywołuje żadnego z tych zadań.

Pominiętą publikację mobilną można ponowić niezależnie od Desktopu poleceniem
`gh workflow run mobile-testflight.yml --ref dev -f release_run_id="$RELEASE_RUN_ID"`.
Podaj ID udanego przebiegu Release z dostępnym artefaktem zawierającym SHA, gałąź i zakres.
Nadal obowiązują filtr zmian, zgodność runtime i sprawdzanie historii EAS.

Jeśli różnica względem najnowszego pełnego Nightly w historii ogranicza się do zmian w `apps/mobile/`
i ewentualnie `docs/mobile.md`, `Release` po Verified CI rezerwuje tag oraz notes bez tworzenia
GitHub Release. Mobile publikuje tę wersję w Expo według zwykłych reguł zgodności runtime.
Instalatory, binaria serwera, obrazy, feedy i indeks pobrań pozostają przy poprzednim pełnym Nightly.
Pełne wydania są podstawą promocji. Zmiany w pakietach współdzielonych, lockfile albo brak
pełnego punktu odniesienia uruchamiają pełny Nightly. Aby opublikować pełne wydanie,
ustaw `SHA_NIGHTLY` na pełne SHA i uruchom
`gh workflow run release.yml --ref dev -f expected_sha="$SHA_NIGHTLY" -f full_release=true`.
Jeśli ten SHA ma zarezerwowany tag Nightly, Release wznawia tę samą wersję.

Mobile release filtruje zmiany ścieżek mobile oraz zależnych workspace'ów. Wersja marketingowa pochodzi
z tagu bez prerelease (`v0.2.0-beta.1` → `0.2.0`), a numer natywny zwiększa EAS.
Wspólny krok `scripts/mobile-version.sh <tag>` zapisuje równocześnie pełną wersję Canopy
do modułu JSON bundlowanego z JS (`0.2.0-beta.1`). Settings pokazuje wersję działającego
bundle, więc także OTA aktualizuje ten numer. Plik JS nie jest wejściem natywnego fingerprintu,
a hook usuwa z niego wyłącznie `extra.canopyVersion`, zachowując pozostałą konfigurację.
Zmiana samego numeru nie wymusza nowego IPA/APK. Ręczne buildy Androida muszą
wywołać ten sam krok przed `eas build`; instrukcja i reset do `0.0.0-dev` są w
[mobile.md](mobile.md#wersja-działającego-bundle).

Fingerprint natywnego runtime jest liczony osobno dla iOS i Androida. Jeśli na kanale istnieje
ukończony store build iOS o tym runtime, wydanie JS trafia jako niepodpisane OTA zamiast nowego IPA.
Inaczej dla nightly i stable EAS buduje iOS i wysyła do TestFlight. Beta nie tworzy ani nie wysyła
buildów iOS, także przy ręcznym dispatchu z `force`; nowy runtime bety wymaga ręcznego buildu.
Zgodne OTA bety nadal są publikowane. Android jest zawsze budowany ręcznie; zgodny
zainstalowany APK otrzymuje OTA razem z iOS (`--platform all`). Kanały nie współdzielą gałęzi OTA.
Ponowienia korzystają z historii EAS i pełnego SHA w wiadomości; aktywne buildy są deduplikowane.
Pierwsze wydanie z `expo-updates` musi zbudować nową binarkę, OTA rusza od następnej zmiany JS.

EAS Starter nie obsługuje podpisywania OTA (wymaga Production lub Enterprise), co zablokowało
publikację `nightly.104` po PR #357/#360. Decyzją maintainera publikujemy bez podpisu kodu;
zaufanie opiera się na EAS i HTTPS, bez niezależnej weryfikacji podpisu Canopy. Przejęcie konta
lub usługi EAS może pozwolić na podmianę JS. `EXPO_TOKEN` nadal autoryzuje EAS. Sekret Actions
`EXPO_UPDATES_PRIVATE_KEY` pozostaje nieużywany na przyszły powrót podpisywania; workflow go
nie odczytuje. Usunięcie certyfikatu i metadanych podpisu zmienia fingerprint, więc następne
wydanie wymaga pełnego buildu iOS. IPA z `nightly.104` przyjmuje tylko podpisane aktualizacje
i nie otrzyma nowych OTA do czasu zastąpienia go nową binarką.

URL aktualizacji jest w `apps/mobile/app.json`, a wszystkie operacje OTA w
`scripts/mobile-publish-update.sh`; te dwie granice przygotowują migrację na firmowy serwer
protokołu Expo Updates. Wraz z nim wróci podpisywanie: konfiguracja certyfikatu, jego wejście
fingerprintu i nowe binarki weryfikujące podpisy. Szczegóły kanałów, ponowień i rollbacku:
[mobile.md](mobile.md#wydania-mobilne-testflight-i-ota).

## Historyczny bootstrap 0.1.0

1. Po zielonym PR scal tę zmianę do `main` i pobierz jego HEAD. Przed pierwszym stabilnym tagiem
   push main kończy się „no release” (guard bootstrap), nawet jeśli squash ma typ `feat`.
2. Na HEAD main utwórz `git tag -a v0.1.0 -m 'Canopy 0.1.0'`, potem
   `git push origin main v0.1.0`. Tylko przebieg tagowy publikuje **0.1.0 stable**; przebieg main
   widzi tag na HEAD i brak nowych commitów. CI, wszystkie binaria/smoke i obrazy muszą przejść
   przed publicznym release; desktop, wszystkie feedy i manifest muszą być kompletne przed
   publikacją draftu. Sprawdź `v0.1.0/manifest.json` i publiczną widoczność GHCR.
3. Utwórz `git branch next v0.1.0` oraz `git branch dev v0.1.0`; wykonaj
   `git push origin next dev`. Obie gałęzie kończą się **no release** aż do nowych commitów
   wpływających na wersję. Nie twórz tagów beta/nightly ręcznie.
4. Ustaw domyślną gałąź `dev`, ustawienia opisane wyżej i ewentualne zmienne promocji.
5. Przykładowy dalszy cykl: `feat` do dev → **0.2.0-nightly.1** → automatyczna
   **0.2.0-beta.1**. Kolejna zmiana otwiera **0.3.0-nightly.1**. Po dobie obserwacji bety
   i smoke automat wydaje **0.2.0** z SHA bety. Sam `docs` bez breaking → **no release**.

## Weryfikacja kanałów

`bun test scripts/release.test.ts` tworzy lokalny bare origin i jego klon z tagiem `v0.1.0`.
Uruchamia w klonie **`bunx --no-install semantic-release --dry-run --no-ci`**, z rzeczywistą
konfiguracją i wyłączonym wyłącznie pluginem GitHub (brak tokena/publikacji do GitHuba).
Origin używa `file://`, aby generator notatek miał poprawny URL. Sprawdza brak wydania na
main/next/dev, feat → 0.2.0 / 0.2.0-beta.1 / 0.2.0-nightly.1 oraz breaking w 0.x i po 1.0.0.
Osobny test publikuje wyłącznie do tego lokalnego bare origin, sprawdzając pełen cykl promocji
nightly → beta → stable i brak wydania po docs-only. Fixture nie tworzy tagów w repozytorium roboczym.
Regresja z nightly.146 oraz nightly.147/beta.1 na jednym commicie wymaga nightly.148;
obejmuje lekki i adnotowany tag promocji. Kolejne publikacje sprawdzają ponowne promocje
oraz rozbieżne gałęzie z back-merge hotfixa stable. Zajęty tag spoza historii gałęzi blokuje
dry run i publikację, zarówno bezpośrednio przez konfigurację, jak i przez przypięte lustro,
bez zmiany refów lub utworzenia draftu.
Testy wrappera przesuwają gałąź przed planem i podczas checków dla nightly, beta oraz stable.
Pierwszy tag wskazuje przypięty SHA, notatki pomijają późniejsze commity, a drugi przebieg
wydaje późniejszy SHA z kolejnym numerem bez luk ani duplikatów. Draft zapisuje lokalny adapter
zamiast GitHuba. Inna niż zaplanowana wersja i SHA usunięty przez force push są odrzucane bez tagu.
Test etapów publikacji liczy sumy i manifest z samymi binariami, potem z jednym celem desktop, potem
po „ponowieniu” z brakującym celem: każdy asset manifestu istnieje i ma zgodny SHA-256, `checksums.txt`
obejmuje wszystkie pliki, wpisy serwerowe się nie zmieniają, a powtórka daje ten sam wynik.
`bun test scripts/release-upload.test.ts` sprawdza widoczność poprzedniej wersji aż do
końcowej publikacji dla wszystkich kanałów, brakujące platformy/aliasy/blockmapy,
przerwane uploady, utraconą odpowiedź publikacji, niezmienność publicznych assetów oraz
odmowę publikacji przy błędnym stanie, rozmiarze lub SHA-256 w API oraz pozostawienie stable
w drafcie, gdy podczas buildu ukaże się nowsze nightly z innym SHA.
Testy promocji sprawdzają brak cofnięcia do starszej bety po zmianie publicznego nightly,
ponowny odczyt przed pushem i obowiązywanie tej samej bramki przy override.
Regresja numeracji sprawdza publikację `0.5.0` stable na SHA `0.5.0-nightly.4`,
przebudowanie starej rezerwacji `0.5.0-nightly.5` jako `0.6.0-nightly.1` na tym samym
SHA poprawki oraz promocje do `0.6.0-beta.1` i `0.6.0`. Test uploadu sprawdza odmowę
publikacji starego draftu, gdy stable pojawiło się w trakcie buildu.
Testy updatera używają lokalnego fixture HTTP
z prereleases, paginacją i manifestami. Pełna publikacja wymaga uruchomienia workflow na GitHubie.
