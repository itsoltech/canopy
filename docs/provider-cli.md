# CLI dostawców: wykrywanie, instalacja i aktualizacja

Status (2026-12-26, kod źródłowy). Worker rozpoznaje globalne instalacje mise uruchamiane przez skrypt
kont Omarchy na Linuksie oraz globalne pakiety Bun uruchamiane przez pliki `.exe` na Windows.
Dostępność w wydaniach zależy od [promocji](release.md).

[Narzędzia automatyzacji](automation-tools.md#aktualizacje-narzędzi)
zainstalowane przez Canopy korzystają z harmonogramu i ręcznych sprawdzeń Agent CLIs.
Na workerach, na których są włączone, można je aktualizować pojedynczo lub razem z CLI dostawców.

Podsumowania i liczniki aktualizacji CLI obejmują tylko workery online. Ostatni raport odłączonego workera pozostaje w jego szczegółach.

Canopy rozpoznaje domyślną instalację Codex Standalone na macOS i oba układy plików oficjalnego instalatora na Windows. Po wykryciu nowszej wersji udostępnia **Update**.

Agent CLIs obejmuje natywny program Antigravity i obsługiwane instalacje skonfigurowanych agentów ACP. Przy pobieraniu manifestu Antigravity worker może przejść z niedostępnego adresu IPv6 na IPv4 lub odwrotnie. Worker sprawdza wydania i po wybraniu **Update** aktualizuje instalację wskazaną przez właściciela. W web i Electronie pojedyncza aktualizacja ma ikonę pobierania. Podpowiedź wskazuje CLI i komputer. Agent zapisany pod własną nazwą zachowuje ją po aktualizacji. [Profile ACP](configured-acp.md) · [Dystrybucje i instalacja](acp-registry.md)

Skrót z Providers otwiera Agent CLIs dla wybranego workera albo całego konta.
Worker aktualizuje globalne instalacje mise i pozwala ponowić aktualizację Groka,
gdy launcher nadal używa poprzedniej binarki. Na Windows obsługuje skrypty
w katalogach ze spacjami oraz natywne instalacje Claude Code i Codex Standalone.
Stan trwającej instalacji pochodzi z bieżącego łącza workera, a powtórzenie akcji
dla tej samej wersji korzysta z wyniku aktywnej próby.

Odczyt statusu konta przez oficjalne CLI, jego ograniczenia oraz zasady
prywatności opisuje [provider-accounts.md](provider-accounts.md).

CLI dostawców instaluje się osobno na maszynie workera. Dotyczy to również
Canopy Desktop i obrazów Docker. Dla Claude Code (`claude`), Codexa (`codex`),
Groka (`grok`) i Antigravity (`agy`) Canopy pokazuje zainstalowaną wersję, sposób instalacji i dostępną
aktualizację. Właściciel może uruchomić instalację lub aktualizację dla jednego
workera albo wybrać „Update all” dla dostawcy. Instalację i pierwsze logowanie do Antigravity
opisuje [adapter Antigravity](antigravity-adapter.md).

W popoverze Updates w web i Electronie przy nazwie workera widać jego system operacyjny.
**View CLIs by worker** otwiera **Settings → Workers → Agent CLIs**. Lista **Agent CLIs by worker**
pokazuje stan połączenia i system każdego workera. Po wybraniu workera można sprawdzić także
wersje CLI, które nie wymagają aktualizacji. Raport dotyczy instalacji na wybranym workerze,
nawet jeśli panel jest otwarty na innym komputerze.

W popoverze Updates w web i Electronie oraz w App updates na telefonie sekcja aktualizacji agentów
pozwala sprawdzić wydania, uruchomić jedno **Update** lub wybrać **Update all CLIs**.
Przycisk **Update all** w sekcji Canopy obejmuje aplikacje, gateway i workery.
W web i Electronie Settings → Workers → Agent CLIs zawiera akcję zbiorczą dla
każdego dostawcy na workerach tego gatewaya, częstotliwość sprawdzania na koncie
i skróty do poszczególnych workerów. W Settings → Providers odnośnik Manage agent CLIs
prowadzi do tego tematu lub do wybranego workera, zgodnie z zakresem.
Instalacja i aktualizacja pojedynczego CLI są w Agent CLIs danego workera,
także na połączonym komputerze ze współdzieloną konfiguracją. W ustawieniach widać wersję,
sposób instalacji, przyczynę odmowy i wynik instalatora.

Kod: `apps/worker/src/cli-tools/*` (wykrywanie, przepisy, instalator), `apps/gateway/src/core/cli-tools.ts`
(najnowsze wersje, decyzje, RPC), UI w `apps/web/src/lib/features/workers/*Cli*`. Testy:
`tests/integration/provider-cli.test.ts` (prawdziwy proces workera, fałszywe CLI, npm, instalator i rejestr),
`tests/integration/mise-cli.test.ts` (izolowane instalacje mise, aktywacja, rollback i wspólny zasób) oraz
opcjonalny `provider-cli.live.test.ts` (`CANOPY_LIVE=1`, tylko odczyt najnowszych wersji).

## Kontrakt

### Narzędzie przypisane do profilu ACP

Worker z capability `cli_acp_updates_v1` raportuje osobny cel aktualizacji dla rozpoznanej instalacji ACP. `tool_id` wskazuje cel na danym workerze, `agent_id` identyfikuje produkt, a `label` pochodzi z konfiguracji instancji. Nazwa wyświetlana użytkownikowi może się zmienić. Źródło aktualizacji wynika z instalacji na maszynie workera. Sama nazwa instancji ani jej logo nie pozwalają instalować pakietów.

Wiersz zawiera ostatni wynik sprawdzenia wydania oraz `update_source`. Żądanie aktualizacji przekazuje ten sam identyfikator jako `expected_source`. Po zmianie polecenia właściciel dostaje wynik dla nowej konfiguracji. Wysłanie żądania ze starszego wiersza wymaga ponownego wyboru. Wersjonowane instalacje ACP na różnych workerach aktualizuje się niezależnie.

Tura blokuje aktualizację swojej instalacji i profili korzystających z tego samego pliku lub zasobu instalatora. Podczas aktualizacji nowe tury tych profili czekają na zakończenie instalacji i odświeżenie runtime’u. Niezależne profile mogą przyjmować tury w tym czasie.

Po zastosowaniu konfiguracji i po ponownym połączeniu worker wykrywa lokalne instalacje. Przy ścieżce bezwzględnej sprawdza wpis rejestru albo zgodność programu i argumentów z presetem oraz dane jego pakietu lub binarki. Własne polecenie pozostaje widoczne pod nazwą profilu. Worker pyta wydawcę o wersję na żądanie właściciela lub w wybranym odstępie. Na dysku zachowuje ostatnią poprawną wersję i czas ostatniej próby dla każdego źródła. Po restarcie przy włączonym harmonogramie sprawdza nowe i zaległe źródła w tle. Pozostałe czekają do terminu wynikającego z zapisanej próby.

W zarządzanej instalacji pierwotna ścieżka z profilu identyfikuje instalację także po ponownym uruchomieniu workera. Nowe wydanie jest przygotowywane w oddzielnym katalogu. Następna tura uruchamia je i wznawia sesję przez ACP, jeśli agent obsługuje jej wznowienie. Sekcja Agent CLIs korzysta z częstotliwości sprawdzania ustawionej dla workera. Wybór **Never (manual only)** pozwala sprawdzać wersje na żądanie. [Dystrybucje ACP](acp-registry.md)

Trwająca tura blokuje aktualizację używanej instalacji i profili, które ją współdzielą. Inny agent korzystający z osobnej instalacji może w tym czasie przejść na nowe wydanie.

Pi z katalogu ma dwa numery wersji. Canopy pokazuje wersję silnika Pi i adaptera OpenMA. W protokole dokładne wydanie ma postać `<adapter>+pi.<silnik>`. Aktualizacja jednego składnika może pozostawić drugi w tej samej wersji. Worker wymaga zgodnej pary. Dla Oh My Pi i Vercel fx źródłem wersji i sum kontrolnych są wydania producentów.

### Raport i polecenia

Addytywnie w `worker/v1` (blok 800), za capability workera **`cli_install`**:

| Wiadomość | Kierunek | Znaczenie |
|---|---|---|
| `WorkerMessage.cli_tools` (`CliToolsReport`) | worker → gateway | Wszystkie CLI: ścieżka, ścieżka po symlinkach, wersja, `CliInstallMethod`, czy jest przepis (`installable`), polecenie ręczne, ostatnia/trwająca instalacja (`CliInstallStatus`), `os`/`arch`. Zastępuje poprzedni raport. |
| `Command.install_cli` (`InstallCli`) | gateway → worker | Dostawca + wersja (`X.Y.Z[-pre]` albo `latest`) + `install_id`. **Nietrwała**: wysyłana bezpośrednio, nigdy z outboxa, więc stare kliknięcie nie zainstaluje niczego po restarcie. `CommandResult.ok` = przyjęta i rozpoczęta; odmowa: `CLI_TURNS_RUNNING`, `CLI_INSTALL_RUNNING`, `CLI_MANAGED_EXTERNALLY`, `INVALID_VERSION`. |
| `WorkerMessage.cli_install_progress` | worker → gateway | Zredagowane linie wyjścia instalatora, porcjami co 250 ms. |

`WORKER_LINK_PROTOCOL` **nie** rośnie: wszystko jest nowymi polami, a gateway wysyła `InstallCli` tylko workerom z
capability `cli_install`. Starszy worker po prostu nie ma sekcji CLI („Update this worker to install CLIs from
Canopy”), starszy gateway ignoruje nowe wiadomości.

UI (`ui/v1`): `Worker.cli_tools` (`WorkerCliTool`: raport + `latest`, `update_available`, `action` =
`install`/`update`/pusty, `blocked_reason`, `managed_by`, `running_turns`, `log`), `Worker.arch`, RPC
`InstallCli` (`worker_id` albo `all_workers`) i `CheckCliUpdates`. BFF: `POST /api/workers/cli/install|check`.
Raport gateway trzyma w istniejącym JSONB `workers.capabilities.cliTools` (bez migracji), więc wersje offline
workerów pozostają widoczne. Stan `running` obowiązuje dopiero po raporcie na bieżącym łączu;
zapisany raport trwającej instalacji pokazuje do tego czasu poprzednią wersję.
Linie postępu są tylko w pamięci gatewaya (ostatnie 200 dla próby workera i dostawcy)
i pojawiają się przy wyniku lub stanie o tym samym `install_id`.
Jeżeli instalacja kończy się podczas wykrywania CLI, worker odrzuca wynik rozpoczęty przed jej końcem
i ponownie odczytuje wersje. Status zakończonej instalacji nie może trafić do raportu ze starą wersją.

`InstallCliRequest.install_id` jest opcjonalnym UUID próby; pusty oznacza wygenerowanie go w gatewayu.
Gateway przekazuje go workerowi bez zmian. Raporty instalatora mają id tej samej próby. Id pozostaje niekwalifikowane
przez routing połączonych komputerów, a id workera nadal wskazuje jego dom.
Potwierdzenie startu nie jest wynikiem instalacji; brak potwierdzenia nie dowodzi niepowodzenia.
`InstallCliRequest.upgrade_only` jest przekazywane do workera z capability `cli_install_upgrade_only`.
Pole `WorkerCliTool.upgrade_only_supported` potwierdza obsługę na całej trasie do workera.
Klienci uwzględniają takie wiersze w aktualizacjach zbiorczych. Na starszych workerach
właściciel może nadal wybrać pojedyncze **Update** dla natywnego CLI.
Worker odczytuje bieżącą wersję przed uruchomieniem instalatora. Jeżeli osiągnęła cel,
odświeża raport i zwraca `CLI_ALREADY_CURRENT`, a gateway potwierdza żądanie bez nowej próby.
Jeżeli nie może odczytać wersji, odmawia startu.

## Wykrywanie na workerze

Kod: `apps/worker/src/cli-tools/shell-env.ts` (środowisko powłoki), `locations.ts` (miejsca), `managers.ts`
(menedżer), `discovery.ts` (wybór i sonda wersji). Test: `tests/integration/cli-discovery.test.ts`.

### Środowisko powłoki logowania

Worker uruchomiony z aplikacji desktop (macOS: z GUI, bez PATH z profilu powłoki), launchd albo systemd nie widzi
tego, co dopisuje profil użytkownika: `~/.bun/bin`, `~/.volta/bin`, shimów nvm/fnm/mise/asdf, prefiksu npm. Dlatego
`main.ts` raz na start procesu uruchamia `$SHELL -l -i -c` (przez governor, rodzaj `probe`, limit 8 s, stdin pusty,
`TERM=dumb`). Powłoka uruchamia `/bin/sh`, który wypisuje między dwoma losowymi znacznikami pary `nazwa=wartość`
rozdzielone bajtem NUL. Szum z plików startowych (powitania, prompt, sekwencje ANSI) przed i po znacznikach jest
pomijany, a wartość wieloliniowa nie podszyje się pod inną zmienną. Powłoka nie dostaje zmiennych `CANOPY_*` ani
zmiennych o nazwach jak token/secret/password/api key/auth.

Brana jest tylko lista: `PATH`, `BUN_INSTALL`, `VOLTA_HOME`, `PNPM_HOME`, `NVM_DIR`, `NVM_BIN`, `FNM_DIR`,
`FNM_MULTISHELL_PATH`, `MISE_DATA_DIR`, `ASDF_DIR`, `ASDF_DATA_DIR`, `NPM_CONFIG_PREFIX`, `npm_config_prefix`,
`NPM_CONFIG_USERCONFIG`, `HOMEBREW_PREFIX`, `N_PREFIX`. Pierwszeństwo:

1. `PATH`: najpierw wpisy powłoki logowania, potem wpisy procesu workera, których tam nie było (bez duplikatów).
2. Pozostałe zmienne: wartość procesu workera wygrywa; wartość powłoki uzupełnia tylko brakujące.
3. Gdy w `PATH` nie ma `node`, worker dopisuje **na końcu** pierwszy katalog ze znanych miejsc, w którym `node`
   jest (Volta, nvm, fnm, Homebrew…). Shimy JS (`#!/usr/bin/env node`) z npm, Bun, pnpm i Yarn wtedy działają, a
   własny `node` użytkownika nadal wygrywa.

Wynik trafia do `process.env`, więc te same `PATH` i zmienne widzą wykrywanie, sondy `--version`, instalatory i
procesy harnessów. Ponowne zapytanie powłoki: `ProbeProviders` („Check for updates”), najwyżej raz na minutę.
Bez powłoki (Windows, Docker, brak `$SHELL`, `CANOPY_LOGIN_SHELL_ENV=0`), po błędzie albo po przekroczeniu limitu
worker działa na własnym środowisku i znanych miejscach. Wykrywanie czeka na wynik, zanim sprawdzi CLI.

### Kolejność szukania

`executable_path` z konfiguracji dostawcy wygrywa i jest jedyną kandydatką. Inaczej worker zbiera pliki o nazwie
CLI (do 8, także zepsute symlinki; bez bitu wykonywania są pomijane) w tej kolejności:

1. `PATH` (po scaleniu: powłoka logowania, potem proces workera).
2. `~/.local/bin` (Claude: także `~/.claude/local`; Grok: `~/.grok/bin`).
3. Bun: `$BUN_INSTALL/bin`, `~/.bun/bin`.
4. Volta: `$VOLTA_HOME/bin`, `~/.volta/bin`.
5. pnpm: `$PNPM_HOME`, `~/Library/pnpm` (macOS) albo `${XDG_DATA_HOME:-~/.local/share}/pnpm`.
6. npm: `<prefix>/bin` dla `$NPM_CONFIG_PREFIX`, `$npm_config_prefix` i `prefix=` z `~/.npmrc`
   (albo `$NPM_CONFIG_USERCONFIG`; plik jest czytany, npm nie jest uruchamiany), potem `~/.npm-global/bin`.
7. Yarn: `~/.yarn/bin`, `${XDG_CONFIG_HOME:-~/.config}/yarn/global/node_modules/.bin`.
8. nvm: `$NVM_BIN`, trzy najnowsze `~/.nvm/versions/node/*/bin`; fnm: `$FNM_MULTISHELL_PATH/bin`,
   `aliases/default/bin` w `$FNM_DIR`, `~/.local/share/fnm` i `~/Library/Application Support/fnm`.
9. Shimy mise (`$MISE_DATA_DIR/shims`, `~/.local/share/mise/shims`) i asdf (`$ASDF_DATA_DIR/shims`, `~/.asdf/shims`).
10. Homebrew: `$HOMEBREW_PREFIX/bin`, `/opt/homebrew/bin` (Apple Silicon), `/usr/local/bin` (Intel),
    `/home/linuxbrew/.linuxbrew/bin`, `~/.linuxbrew/bin`.

Windows (`<cli>.exe`, npm-owe `<cli>.cmd` i `<cli>.bat`): `PATH`, `%APPDATA%\npm`, `%VOLTA_HOME%\bin`,
`%LOCALAPPDATA%\Volta\bin`, `~/scoop/shims`, Bun (`%BUN_INSTALL_BIN%`, `%BUN_INSTALL%\bin`, `~/.bun/bin`) i `%PNPM_HOME%`. Worker sprawdza
także `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin` dla Codexa, `%LOCALAPPDATA%\agy\bin`
dla Antigravity i `~/.local/bin`.
Worker przekazuje skrypty `.cmd` i `.bat` do `cmd.exe` bez ponownego cytowania przez Bun.
Skrypt npm przekazuje argumenty dalej przez `%*`, więc worker uwzględnia oba przebiegi
interpretacji powłoki, zachowując m.in. cudzysłowy w argumentach Codexa.

**Wybór:** kandydaci są sprawdzani po kolei przez `<plik> --version` (governor: ≤2 naraz, cache 60 s; ten sam klucz
dla raportu CLI i konfiguracji). Pierwsza kopia, która odpowie, wygrywa, więc działająca kopia z Bun wygrywa ze
starą kopią Homebrew wcześniej w `PATH`; przy kilku działających wygrywa ta, którą wskazuje powłoka. Gdy żadna nie
działa, worker używa pierwszej istniejącej i raportuje błąd. Zwykle wystarcza jedna sonda na CLI; dalszych kopii
worker nie uruchamia. Pozostałe kopie idą w `CliTool.alternatives` (ścieżka, ścieżka po symlinkach, metoda, wersja
lub problem: błąd `--version`, „points to a missing file”); kopie o tej samej ścieżce rzeczywistej są pomijane.
Sam zepsuty symlink to `NOT_INSTALLED` z informacją w `detail`.

**Wersja:** pierwsza linia `--version` (limit 10 s, 64 KiB, `NO_COLOR=1`). Błąd idzie w `CliTool.version_error`:
pierwsza linia stderr (np. `env: node: No such file or directory`), kod wyjścia albo przekroczony limit. UI pokazuje
„Couldn't run codex --version: …”. Przy nieznanej wersji nie ma odznaki „Up to date” ani przycisku aktualizacji.

**Jedno źródło:** raport CLI (`CliToolsReport`), lista Agents (`ConfigApplied.providers`, `prepareSystemProbe`) i
ustawienia aktualizacji CLI używają tego samego wyboru i tej samej sondy. Harness uruchamia wybraną kopię
(`findCli` zwraca ją, dopóki istnieje). Ścieżki z instancji (`ProviderProfileConfig.executable_path`) nie są osobno
raportowane.

### Sposób instalacji

Decyduje rzeczywista ścieżka (po symlinkach), typ shimu i ścieżka pakietu zapisana w shimie skryptowym, w tej
kolejności. Sam prefiks nie decyduje: `npm i -g` z node z Homebrew instaluje do `/opt/homebrew/lib/node_modules`.

| Metoda | Rozpoznanie | Aktualizacja |
|---|---|---|
| `DOCKER` | worker w kontenerze (`CANOPY_INSTALL_KIND=docker`, `/.dockerenv`, `/run/.containerenv`) | obraz |
| `MISE` / `ASDF` | `…/mise/installs/<narzędzie>/…`, `…/mise/shims/…`, także `$MISE_DATA_DIR` i skrypt kont Omarchy z potwierdzonym celem mise, `~/.asdf/installs|shims` | przepis mise poniżej / ręcznie `asdf install …` |
| `HOMEBREW` | `…/Cellar/<formuła>/…`, `…/Caskroom/<cask>/…` | `brew upgrade [--cask] <nazwa>` |
| `NATIVE` | Claude: `~/.local/share/claude/versions/…` lub `~/.local/bin/claude.exe` na Windows; Codex: domyślny launcher macOS lub Windows wskazujący wersję w `<CODEX_HOME>/packages/standalone/releases/…` (domyślnie `~/.codex`); Grok: `~/.grok/bin|downloads/…` | własny updater / skrypt |
| `VOLTA` | link do `volta-shim`, `…/.volta/tools/image/…`, `$VOLTA_HOME/tools/image/…` | `volta install <pakiet>@<w>` |
| `BUN` | `~/.bun/install/global/…`, `$BUN_INSTALL/install/global/…`, shim z tą ścieżką lub launcher Bun z odpowiadającym mu plikiem `.bunx` na Windows | `bun add -g <pakiet>@<w>` |
| `PNPM` | `…/pnpm/global/…`, `…/.pnpm/…`, shim skryptowy w `$PNPM_HOME` z `global/5/node_modules/<pakiet>` | `pnpm add -g <pakiet>@<w>` |
| `YARN` | `…/yarn/global/node_modules/…` | ręcznie: `yarn global add <pakiet>@<w>` |
| `NPM` | `<prefix>/lib/node_modules/<pakiet>/…` (Windows: `<prefix>/node_modules/…`), także pod prefiksem Homebrew, nvm i fnm; prefiks jest zapamiętany | `<prefix>/bin/npm install -g --prefix <prefix> …` |
| `HOMEBREW` | reszta pod `/opt/homebrew`, `/home/linuxbrew/.linuxbrew`, `/usr/local/Homebrew` | `brew upgrade <nazwa>` |
| `OTHER` | cokolwiek innego | ręcznie |
| `NOT_INSTALLED` | brak działającego pliku | instalacja |

Starszy gateway nie zna `VOLTA`/`PNPM`/`YARN`: pokazuje „Unknown”, a akcję wylicza z `installable` workera.

Na Windows worker sprawdza, czy plik `.exe` w globalnym katalogu poleceń Bun jest launcherem Bun.
Z sąsiedniego pliku `.bunx` odczytuje ścieżkę programu. Musi ona prowadzić do pliku zadeklarowanego
w polu `bin` pakietu danego dostawcy w globalnej instalacji. Worker uwzględnia `BUN_INSTALL_BIN`
i `BUN_INSTALL_GLOBAL_DIR`, przekazuje oba katalogi do `bun add --global` i sprawdza wersję
przez ten sam launcher. Brak lub niespójność metadanych pozostawia aktualizację użytkownikowi.

Raport idzie po każdym połączeniu, po `ProbeProviders` („Check for updates”), po każdej instalacji
i zgodnie z efektywnym `WorkerConfig.cli_update_check_minutes` (domyślnie 360; 0 wyłącza timer).
Bez ciągłego odpytywania.

## Najnowsze wersje (gateway)

| CLI | Źródło |
|---|---|
| Claude Code | `https://downloads.claude.ai/claude-code-releases/latest` (wskaźnik kanału natywnego instalatora) |
| Codex | `https://registry.npmjs.org/-/package/@openai/codex/dist-tags` → `latest` |
| Grok | `https://x.ai/cli/stable` (kanał stable oficjalnego instalatora) |
| Antigravity | Manifest aktualizatora Google dla systemu i architektury workera. |

Settings → Workers → Agent CLIs ustawia częstotliwość konta w web i Electronie (`UserSettings.cli_updates.interval_minutes`),
a Agent CLIs przy workerze opcjonalne nadpisanie (`SetWorkerCliUpdateSettings`, kontrola wersji konfiguracji).
Wybory: 60, 360 (domyślnie), 1440, 10080 minut lub 0 (Never). Gateway dostarcza efektywną wartość
w konfiguracji workera. Najnowszych wersji szuka gateway: osobny trwały snapshot i ostatni termin
sprawdzenia w `workers.capabilities.cliUpdateChecks` każdego własnego workera. Timer oraz raport workera
sprawdzają termin; samo raportowanie lokalnej wersji nie omija Never. Lookup uruchomiony raportem
pracuje w tle: nawet niedostępny rejestr nie zatrzymuje tur, zgód ani odpowiedzi na komendy workera.
Ręczny `CheckCliUpdates` omija
harmonogram. Zmiana częstotliwości konta nie modyfikuje cudzych workerów ani jawnych nadpisań.
UI pokazuje ostatni/następny termin, przy Never „manual only”. Nic nie instaluje się automatycznie. Tylko
HTTPS, odpowiedź ≤ 256 KiB, poprawny semver. Błąd zostawia poprzednią wersję i pokazuje „Couldn't check for
updates: …”; nic nie blokuje. Adresy można podmienić wyłącznie opcją `GatewayCoreOptions.cliLatest` (testy,
`allowHttpForTests`), nigdy zmienną środowiskową.

## Przepisy

**Antigravity.** Przy pierwszej instalacji worker uruchamia instalator Google. Dla rozpoznanej natywnej binarki używa jej polecenia `agy update` i sprawdza wynik na tej samej instalacji. Przed żądaniem o dokładną wersję porównuje cel z manifestem Google dla tej platformy. [Szczegóły adaptera](antigravity-adapter.md)

**Profile ACP.** Zarządzane pobrania aktualizują się w katalogu danych workera. Dla wcześniej zainstalowanego programu worker sprawdza jego źródło. Rozpoznane pakiety globalne npm i Bun aktualizuje w ich dotychczasowej instalacji. Dla instalacji zewnętrznej bez obsługiwanego sposobu aktualizacji panel podaje status lub polecenie dla jej menedżera.

Stałe, per dostawca i metoda (`apps/worker/src/cli-tools/recipes.ts`). Z UI przychodzi tylko dostawca i wersja,
sprawdzana na gatewayu i ponownie na workerze (`X.Y.Z[-pre]` albo `latest`). Bez `sudo`, bez łańcuchów powłoki:
tablica argv albo oficjalny skrypt instalatora pobrany z jego stałego adresu HTTPS do prywatnego katalogu
`<data_dir>/cli-install/<id>/` i uruchomiony przez Bash (POSIX) lub PowerShell (Codex Standalone na Windows), potem usunięty.

| Metoda | Claude Code | Codex | Grok |
|---|---|---|---|
| `NATIVE` | `claude install <wersja>` (własny updater) | macOS: `https://chatgpt.com/codex/install.sh --release <wersja>`, Windows: `https://chatgpt.com/codex/install.ps1` z `-Release <wersja>` w trybie nieinteraktywnym | `https://x.ai/cli/install.sh [wersja]` (POSIX) |
| `NPM` | `<prefix>/bin/npm install --global --prefix <prefix> @anthropic-ai/claude-code@<w>` | to samo z `@openai/codex` | to samo z `@xai-official/grok` |
| `BUN` | `<bun> add --global <pakiet>@<w>` (`bun` z PATH, `$BUN_INSTALL/bin`, `~/.bun/bin`) | jw. | jw. |
| `VOLTA` | `<volta> install <pakiet>@<w>` (`volta` z PATH, `$VOLTA_HOME/bin`, `~/.volta/bin`) | jw. | jw. |
| `PNPM` | `<pnpm> add --global <pakiet>@<w>` (`pnpm` z PATH, `$PNPM_HOME`) | jw. | jw. |
| `YARN` | brak przycisku: „Managed by Yarn” + `yarn global add <pakiet>@<w>` | | |
| `NOT_INSTALLED` | `https://claude.ai/install.sh [wersja]` (POSIX, do `~/.local`) | `npm install --global --prefix ~/.local @openai/codex@<w>`, bez npm: `bun add -g` | `https://x.ai/cli/install.sh [wersja]` (POSIX, do `~/.grok/bin`) |
| `HOMEBREW` | brak przycisku: „Managed by Homebrew — update it there” + `brew upgrade --cask claude-code` / `brew upgrade <formuła>` | | |
| `MISE` | `<mise> use --global --yes --pin <narzędzie>@<w>` (`claude`, także `claude-code`) | jw., `codex` | jw., `grok` |
| `ASDF` | brak przycisku: `asdf install <plugin> latest` | | |
| `DOCKER` | brak przycisku: „Managed by the image” | | |
| `OTHER` | brak przycisku: „Installed outside a known installer … Update it the way you installed it.” | | |

Na macOS worker rozpoznaje `~/.local/bin/codex`, gdy prowadzi przez link `current` w katalogu
`<CODEX_HOME>/packages/standalone` do wydania dla Apple Silicon lub Intela. Bezpośrednie wskazanie
pliku wydania pomija ten mechanizm. Worker uruchamia oficjalny instalator bez interakcji
i sprawdza wersję pod tym samym poleceniem. Przy nieudanej aktualizacji przywraca również
poprzedni cel linku `current`. Instalacje z Homebrew nadal aktualizuje się w Homebrew.

Na Windows domyślny launcher Codex Standalone może prowadzić do `bin/codex.exe` lub bezpośrednio
do `codex.exe` w katalogu wydania dla Windows x64 lub ARM64. W obu przypadkach worker używa
instalatora PowerShell. Wybranie pliku z katalogu wydania zamiast launchera pozostawia aktualizacje
użytkownikowi. Canopy Desktop przekazuje systemową zmienną `OS` do workera, a worker do `powershell.exe`.
Oficjalny instalator Codex Standalone sam sprawdza, czy zmienna ma wartość `Windows_NT`.
Claude bez instalacji pokazuje polecenie PowerShell (`irm https://claude.ai/install.ps1 | iex`); skrypty
bash nie działają. Przepisy macOS i Windows nie były sprawdzone na prawdziwych maszynach.

Mise obsługuje także backend npm każdego dostawcy (`npm:@anthropic-ai/claude-code`, `npm:@openai/codex`,
`npm:@xai-official/grok`). Worker odtwarza te identyfikatory ze stałej mapy pakietów,
nie aktualizuje Node, pod którym ktoś wykonał `npm install -g`. Sondy CLI i `mise which`
działają z katalogu domowego workera, tak jak instalator. `mise ls --json --global <narzędzie>` musi
potwierdzić jedną zainstalowaną globalną wersję, zgodną z wybranym CLI. Wynik `--current` musi
wskazywać tę samą wersję i źródłowy plik konfiguracji; nadpisanie projektu lub środowiska blokuje przepis.
Wybrana ścieżka zwykle jest shimem; bezpośrednia ścieżka przez `installs/` (także `latest`),
konfiguracja tylko projektu, wiele globalnych wersji, nieznane narzędzie lub brak mise zachowują
polecenie ręczne. Starszy worker bez przepisu również zachowuje polecenie ręczne.
Symlink mise `latest` wskazuje najwyższą zainstalowaną wersję, także po ponownej aktywacji starszej.
Worker może zaktualizować launcher `npm:@xai-official/grok` wykryty automatycznie
przez taki wpis w PATH, jeśli wskazuje też na niego `mise which grok` i mise obsługuje
`--tool-option`. W tym przypadku skrypt pakietu przełącza współdzieloną binarkę.
Jawnie wskazana ścieżka przez `installs/` nadal wymaga ręcznej aktualizacji.

Na Linuksie skrypt `~/.local/state/omarchy/agent-accounts/bin/claude` lub `codex` może wywoływać
`omarchy-agent-account-exec`. Worker zachowuje ten skrypt jako polecenie agenta. Sprawdza treść
skryptu i pierwszy program z `PATH` po pominięciu katalogów skryptów kont Omarchy.
Aktualizację umożliwia shim mise lub plik instalacji zgodny z `mise which`. Jeśli po restarcie
worker odziedziczy w `PATH` starszą wersję, rozpozna ją jako instalację mise i pozostawi
aktualizację użytkownikowi. Nadal obowiązuje warunek jednej aktywnej wersji globalnej.
Jeśli w `PATH` jest katalog konkretnej wersji, po aktualizacji
worker sprawdza nową ścieżkę przez ten sam skrypt i dopiero wtedy podmienia wpis we własnym
środowisku. Nie zmienia profilu powłoki ani ustawień kont. Po nieudanej weryfikacji przywraca
poprzedni wybór mise, nawet jeśli skrypt nadal uruchamia poprzednią wersję.

`mise use` instaluje i aktywuje wersję w konfiguracji globalnej, również gdy poprzednia była przypięta.
Dokładny cel używa `--pin`; cel `latest` pomija tę flagę i respektuje ustawienie pinów mise.
Jeśli mise obsługuje `--tool-option`, aktualizacja pakietu `npm:@xai-official/grok`
ponownie instaluje wybraną wersję i zezwala na skrypt instalacyjny tego pakietu
(`allow_builds`). Wyłącza również cache wyników skryptu aube na czas polecenia,
bo przełączenie binarki odbywa się poza katalogiem pakietu.
Zgodne globalne i aktywne wskazania mise pozwalają ponowić
aktualizację, gdy launcher wciąż uruchamia inną wersję binarki. Wynik instalacji
potwierdza wersja faktycznie uruchamianego Groka. Starsze mise nadal obsługuje
aktualizacje przez shim dotychczasowym poleceniem.
Poprzednie wersje pozostają zainstalowane. Po nieudanej weryfikacji worker ponownie aktywuje
poprzednią wersję tym samym przepisem; przywrócony wpis jest dokładnym pinem, także gdy wcześniej był `latest`.
Konfiguracja projektu nie jest przepisywana. Wszystkie aktualizacje mise na workerze współdzielą
zasób `mise:config`, obejmujący aktywację, weryfikację i ewentualny rollback.

## Zasady bezpieczeństwa

- **Egzekwuje gateway**, nie UI: tylko właściciel workera (`workers.owner_user_id`; cudzy i współdzielony worker =
  `NotFound`), worker online z `cli_install`, metoda z przepisem (Homebrew, asdf, Yarn, Docker i `OTHER` są
  odrzucane niezależnie od tego, co zgłosił worker), brak trwających tur dostawcy, jedna instalacja tego
  samego narzędzia naraz. Różne CLI mogą działać równolegle; worker szereguje tylko wspólny zasób
  przepisu (`CliTool.install_resource`), obejmując też rollback.
  O trwającej instalacji decyduje worker. Powtórne kliknięcie dla tej samej wersji śledzi wynik
  potwierdzonej aktywnej próby. Worker sygnalizuje ten przypadek kodem `CLI_INSTALL_SAME_TARGET_RUNNING`,
  a przy innym celu odmawia startu (`CLI_INSTALL_RUNNING`).
  Każde uruchomienie trafia do `audit_log` (`worker.cli.install`: id próby, dostawca, wersja, poprzednia, metoda).
- **Trwające tury: odmowa.** Gateway (tury `running` w bazie) i worker (własne tury i tury właśnie przyjmowane)
  odrzucają instalację z komunikatem „… has N running turns on this worker; try again when they finish”; UI
  pokazuje „Waiting for N running turns to finish” i wyłącza przycisk. Nic nie czeka w tle za kliknięciem.
  W trakcie instalacji nowe tury tego dostawcy na workerze czekają na jej koniec. Proces Codexa (app-server) po
  zmianie wersji restartuje się, gdy nie ma trwających tur.
- **Brak połowicznej instalacji w użyciu.** Po przepisie nowy plik musi odpowiedzieć na `--version` (z żądaną
  wersją, jeśli była dokładna). Inaczej worker przywraca poprzednią: symlink natywnego launchera (atomowy
  `rename`), a dla npm/Bun/Volta/pnpm/mise ponowna instalacja lub aktywacja poprzedniej wersji tym samym przepisem. Błąd brzmi np. „the installer
  exited with code 1; 0.160.0 is still in use”. Limit 10 minut (SIGTERM, po 5 s SIGKILL).
- **Sekrety.** Instalator działa bez zmiennych `CANOPY_*` i o nazwach jak token/secret/password/api key/auth;
  linie wyjścia są redagowane (ANSI, dane w URL, `Bearer`, `sk-…`, `ghp_…`, `token=…`, wartości usuniętych
  zmiennych) i przycinane do 400 znaków. Sekrety z `WorkerConfig` i tak są tylko w pamięci workera, nie w env.
- **Logowanie CLI nienaruszone.** Przepisy nigdy nie wywołują `login`/`logout` ani nie dotykają plików logowania.
- Test-only: `CANOPY_CLI_INSTALLER_BASE_URL` podmienia skrypty instalatorów, ale wyłącznie na adres loopback
  (`http://127.0.0.1|localhost`).
- Stan instalacji (`CliInstallStatus`) jest w pamięci procesu workera: restart workera zostawia tylko bieżące
  wersje, bez wyniku ostatniej instalacji.

## Dalsze prace

- Opcjonalna „automatyczna aktualizacja” per worker (wyłączona domyślnie; dziś każda instalacja wymaga kliknięcia).
- Raportowanie plików wykonywalnych ustawionych w instancjach dostawców, przepisy Windows (`install.ps1`) i
  sprawdzenie przepisów na macOS.
- Sprawdzenie na prawdziwym macOS: powłoka logowania z aplikacji desktop (zsh z oh-my-zsh/powerlevel10k, fish),
  shimy Volta i pnpm, `npm i -g` z node z Homebrew; Windows: npm/Volta/scoop.
