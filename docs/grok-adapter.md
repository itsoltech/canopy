# Adapter Grok

Status (2026-12-16, kod źródłowy). Po [zmianie worktree lub projektu](worktrees.md#zmiana-worktree-przez-agenta) worker używa `session/new` w katalogu docelowym. Grok dostaje historię wątku z Canopy. Dostępność zależy od [wydania](release.md).

Aktualizacja (2026-11-28). Po turze ACP worker zapamiętuje tożsamość, długość
i skrót końcówki pliku historii. Przy zmianie instancji sprawdza ten zapis,
`cwd`, id sesji, format i ochronę sekretów. Do prywatnego katalogu celu kopiuje
wyłącznie `chat_history.jsonl` i `summary.json`, a CLI otwiera sesję przez
`session/load`. Istniejący katalog kolidującej sesji lub brak zgodnego zapisu
powoduje użycie `session/new`. Test na rzeczywistym CLI sprawdza żądanie do
modelu i zapis następnej tury także po restarcie. [Zmiana dostawcy](thread-provider-switching.md)

Aktualizacja (2026-11-24): Grok i [Antigravity](antigravity-adapter.md) używają wspólnego klienta ACP stdio.

Aktualizacja (2026-11-24): adapter maskuje znane wartości sekretów w wynikach
narzędzi dla modelu przez synchroniczny hook w izolowanej sesji ACP.

Aktualizacja (2026-11-22): Usage pokazuje szacunkowy koszt tokenów Groka według
podstawowych stawek API xAI. Gateway sprawdza grant projektu przy wywołaniu
konektora z wątku.

Aktualizacja (2026-11-21): boty na Linuksie mogą zapisywać trwałe sesje także
poza katalogiem tymczasowym workera. Dostępność wynika z promocji wydań.

Aktualizacja (2026-11-21) obejmuje obsługę preferencji instancji zapisanych
w [ustawieniach CLI Canopy](worker-config.md#ustawienia-cli-zapisane-w-canopy).

Aktualizacja (2026-11-19): `accept_edits` zatwierdza automatycznie tylko edycje ze ścieżkami w `cwd` wątku (tabela trybów niżej).

Status (2026-11-17): runtime ACP, lokalny MCP automatyzacji i rozliczenia tokenów
z metadanych zakończonego promptu są zaimplementowane; zweryfikowano brak niezależnych
poziomów szybkości w obsługiwanym kontrakcie CLI/ACP;
dostępność kanałów według [release.md](release.md).

Snapshoty zużycia zaakceptowanych promptów wątków, botów i `GenerateText` mają
`requestedServiceTier: default`, bo obsługiwany kontrakt ACP nie udostępnia
niezależnej szybkości. Pole opisuje zaakceptowany wybór żądania, nie rzeczywisty
poziom rozliczeń dostawcy; odzyskiwanie nie wnioskuje go z późniejszych ustawień.

Opis protokołu dotyczy CLI `grok 1.0.70 (f50904eaee6c)`.

## Źródła i możliwości

- [Headless i ACP](https://docs.x.ai/build/cli/headless-scripting): `grok agent stdio`, JSON-RPC 2.0, jedna wiadomość JSON na linię, odpowiedź tekstowa przez `session/update`, zakończenie przez odpowiedź na `session/prompt`.
- [ACP v1](https://agentclientprotocol.com/protocol/v1/overview): `initialize`, opcjonalne `authenticate`, `session/new` (`cwd`, `mcpServers`), opcjonalne `session/load`, `session/prompt`, `session/cancel` (notyfikacja), `session/set_mode`. `session/set_model` jest rozszerzeniem używanym przez agentów obsługujących wybór modelu. Capabilities rozstrzygają dostępność obrazów, resume, MCP HTTP, plików i terminala.
- Dokumentacja dołączona do CLI: `~/.grok/docs/user-guide/{02-authentication,05-configuration,11-custom-models,15-agent-mode,22-permissions-and-safety,26-config-reference}.md`. Jest dokładniejsza od skróconej dokumentacji WWW i odpowiada zainstalowanej wersji.

`grok agent --help` potwierdza `--no-leader`, `--model`, `--reasoning-effort`, `--always-approve`, `--xai-api-base-url`, `--cli-chat-proxy-base-url`. Opcje agenta stoją **przed** `stdio`. Główne CLI ma tryby uprawnień `default`, `acceptEdits`, `auto`, `dontAsk`, `bypassPermissions`, `plan`. Nie zakładamy, że wszystkie są identyfikatorami trybów ACP: źródłem prawdy jest `session/new.modes`.

`grok models` bez loginu pokazuje fallback `grok-4.6` (domyślny), `grok-4.5`.
To nie jest pełny katalog konta. Nie odczytujemy ani nie wypisujemy wartości tokenów.

Katalog workera pochodzi z ACP `initialize._meta.modelState.availableModels` (nazwy,
domyślny model i metadane wysiłku). Z proxy lista jest przecinana z `/v1/models`:
zostaje rodzina xAI/Grok zgodna z `chat_completions`, a dodatkowe modele dostają
nazwę proxy lub czytelny formatter id. Filtry modalności oraz rodziny/protokołu,
nazwy i grupa starszych wersji: [protocol.md](protocol.md#modele-effort-i-steer).

Grok 1.0.70 nie raportuje niezależnych poziomów szybkości w ACP `modelState`,
a opcje agenta i referencja konfiguracji nie udostępniają odpowiednika service tier.
Dlatego katalog Canopy ma pustą listę `service_tiers`; identyfikatory modeli
zawierające `fast` pozostają osobnymi modelami. Worker i bot odrzucają
niepusty poziom inny niż `default`, zamiast ignorować wybór użytkownika.
Puste pole i `default` używają zwykłego zachowania modelu.
`providers/grok/service-tiers.test.ts` sprawdza katalog, odmowę przed wysłaniem
promptu i start ze zwykłą szybkością przez skryptowany ACP.

## Endpointy i izolacja

Ustawienia wspólne i nadpisania workera są scalane według kluczy w tabelach
`[models]` i `[session]`. Worker zapisuje wynik w prywatnym `config.toml`
nowego procesu ACP. Jawny wybór wysiłku ma pierwszeństwo przed
`models.default_reasoning_effort`, jeśli model obsługuje wybór wysiłku.
Ustawienia logowania, endpointu i uprawnień pozostają zarządzane przez Canopy.

Grok obsługuje backendy `chat_completions` (domyślnie), `responses`, `messages`. Konfiguracja `[model.<id>]` przyjmuje `model`, `base_url` (z `/v1`), `env_key`, `api_backend`. Per-model `env_key` ma pierwszeństwo przed loginem. `GROK_HOME` zmienia katalog konfiguracji, a `GROK_AUTH_PATH` wskazuje plik loginu. `GROK_CONFIG` jest ograniczoną nakładką JSON: **nie** służy do zmiany endpointów ani auth; nie wkładamy tam sekretów.

Wątki zachowują `HOME`, `USERPROFILE` i XDG, żeby ich shell widział git identity,
SSH, gh i konfigurację narzędzi. Prywatne `GROK_HOME` odcina globalne `~/.grok/AGENTS.md`.
Flagi `GROK_{CLAUDE,CURSOR}_{AGENTS,RULES,SKILLS}_ENABLED=0`, `GROK_MEMORY=0`
i `[compat.codex] skills=false` wyłączają źródła zgodności i pamięć.
Ponieważ `.agents` jest też natywnym źródłem Groka, `[skills] ignore` wyklucza
bezwzględną ścieżkę domowego `.agents`. Skille biblioteki pod prywatnym
`GROK_HOME/skills` pozostają dostępne. Login native wskazuje bezwzględne `GROK_AUTH_PATH`
wyznaczone z oryginalnych ustawień instancji, także na macOS. Instrukcje wątku i reguły projektu
pozostają dostępne; kontrola zaufania do folderu Groka nadal obowiązuje.
Scratch wymusza włączony folder trust w świeżym prywatnym GROK_HOME bez zaufanych
projektów, więc nie ładuje reguł nadrzędnego repozytorium, nawet gdy data dir leży
wewnątrz niego i profil wyłącza folder trust dla zwykłych projektów.
Biblioteka dokumentów Canopy obsługuje obecnie Claude/Codex, nie dokumenty Groka.
Test `providers/instruction-isolation.test.ts` przechwytuje CLI 1.0.70 z tymczasowym
HOME urządzenia i lokalnym endpointem; tylko fixture projektu jawnie wyłącza folder trust,
żeby potwierdzić obecność reguł repozytorium bez zmiany polityki produkcyjnej.
`providers/thread-environment.test.ts` potwierdza odczyt fixture `~/.gitconfig`
przez proces potomny ze środowiskiem wątku. Tylko boty bez shella zmieniają HOME.
Ograniczenie CLI 1.0.70: przełączniki zgodności nie rozdzielają źródeł globalnych
i projektowych. Wyłączenie Claude/Cursor rules i skills wyłącza też projektowe
`.claude/rules`, `.cursor/rules` oraz skille tych dostawców. Natywne `.grok/rules`,
skille `.grok`/`.agents` projektu i repozytoryjne `CLAUDE.md`/`AGENTS.md` pozostają
dostępne. Samo `CLAUDE_CONFIG_DIR` nie przenosi globalnych reguł Claude czytanych
przez Groka; nie zastępujemy HOME ze względu na komendy użytkownika.

Instancja CLIProxyAPI używa odizolowanego `GROK_HOME` i konfiguracji modelu z `env_key`, kluczem wyłącznie w env procesu. Nie przekazujemy klucza w argv, logach, repozytorium ani globalnej konfiguracji użytkownika. Tymczasowe pliki mają 0600, katalog 0700; cleanup po zakończeniu procesu. Backend `chat_completions` używa `/v1/chat/completions`, a katalog modeli `/v1/models`. Własny endpoint ma pierwszeństwo przed loginem urządzenia. Guard auth CLI wymaga dodatkowo `XAI_API_KEY` z tym samym kluczem; samo `env_key` nie wystarcza do utworzenia sesji.

### Maskowanie sekretów w wynikach narzędzi

Proces otrzymuje wpis w prywatnym `GROK_HOME/hooks/`, który prowadzi do
unikalnego adresu HTTP workera na loopbackie. Wpis zawiera jedynie konfigurację
hooka. Gotowość do wydania sekretu projektu wymaga Groka co najmniej 1.0.92
w serii 1.x i rzeczywistego callbacku `UserPromptSubmit` z id bieżącej sesji ACP.
Worker resetuje gotowość po zamknięciu procesu. Narzędzia wywołane w tej sesji
przekazują wynik do synchronicznego `PostToolUse`. Zastąpienie tekstu dotyczy
kontekstu modelu. Natywny lokalny transkrypt Groka może zachować oryginał.
Test z lokalnym endpointem modelu na Groku 1.0.92 potwierdza gotowość przed
pierwszym wywołaniem o sekret, maskowanie stdout i stderr po zwykłym
i niezerowym wyjściu powłoki oraz historię po wznowieniu.
Przy dostępnej wartości sekretu projektu hook odmawia uruchomienia powłoki jawnie w tle
oraz startu narzędzia monitorującego.

Hook działa wewnątrz istniejącej binarki workera i respektuje konfigurację
zaufania do folderów. Linuksowy profil `read-only` Groka odrzuca prywatne
hooki HTTP. W tym profilu adapter nie zgłasza gotowości do sekretów projektu.
Podmiana błędów `PostToolUseFailure` zależy od ścieżki wykonania w Groku.
Własne odpowiedzi MCP Canopy worker maskuje także u źródła, w tym błędy.
Filtr obejmuje także ręczne sekrety tego wątku, które zachowują dotychczasową
ścieżkę dostępu.

## Boty: izolacja zapisu sesji

Boty używają Grok CLI przez ACP na workerze, z loginem urządzenia lub przez proxy.
Na Linuksie prywatny profil sandboxa rozszerza `read-only` o zapis pod rzeczywistą
ścieżką do katalogu sesji danej rozmowy i instancji. Landlock sprawdza cel
dowiązania `GROK_HOME/sessions`, więc zapis musi być dozwolony także poza
tymczasowym domem procesu. Katalog roboczy bota nadal podlega profilowi
`read-only`. Przy każdym starcie worker odtwarza profil sandboxa i może wznowić
istniejącą sesję z tego samego katalogu.

## SDK

`packages/acp` posiada proces CLI i jego grupę procesów, inicjalizację, typowane sesje, wybór modelu/trybu i asynchroniczny strumień promptu. Żądania mają unikalne ID i timeouty; obsługa callbacków nie blokuje odbioru odpowiedzi. Zapis czeka na flush stdin, kolejka zdarzeń i ramki są ograniczone. Crash/EOF/nieprawidłowa ramka kończą oczekujące żądania. Dispose wysyła TERM, następnie KILL i czeka na zebranie procesu; przerwany konsument nie pozostawia działającej tury. Stderr jest ograniczony i redagowany. Możliwości fs i terminal są ogłaszane wyłącznie, gdy klient dostarcza ich implementację.

Testy fake agenta sprawdzają podzielone ramki UTF-8, kolejne tury, wznowienie, permission round-trip, anulowanie, crash, redakcję i timeout. Testy prawdziwego CLI wymagają `CANOPY_LIVE=1`.

## Adapter workera

`GrokThreads` ma operacje create/startTurn/interrupt/unload/listModels analogiczne do rejestrów pozostałych SDK. Jeden proces obsługuje jeden wątek. Worker zapisuje każdy event do trwałego journalu przed publikacją do gatewaya. Model, effort lub tryb zmieniony między turami powoduje restart procesu i `session/load`. Sesje są trwałe w `<data_dir>/grok/<instance>/sessions`; tymczasowy home procesu ma do nich symlink. Po restarcie workera `provider_thread_id` wskazuje sesję do załadowania. Załadowanie sesji odtwarza jej stan także po usunięciu tymczasowego home. Replay historii podczas load nie tworzy duplikatów itemów.

`StartTurn` ponowiony po zerwaniu łącza dla tej samej nadal działającej tury jest potwierdzany bez uruchamiania drugiego promptu. Dotyczy to także tury czekającej na zgodę: powrót łącza nie kończy jej błędem ani nie wygasza interakcji. Sprawdza to integracja `tests/integration/interaction-reconnect.test.ts` z prawdziwym workerem i fake agentem ACP.

Nie ma sprawdzonego mid-turn steer w bazowym ACP: worker odrzuca go `STEER_REJECTED`, a istniejący gateway przenosi wejście do następnej tury. Cancel przerywa callbacki zgód i wysyła `session/cancel`; brak odpowiedzi przez 5 s kończy proces. Dispose zbiera proces oraz kończy jego grupę (TERM, po 1,5 s KILL). Bezczynne sesje są zwalniane według `idle_unload_seconds`. Gwałtowne SIGKILL całego workera nie daje szansy na wykonanie jego cleanup; nie należy zastępować nim normalnego shutdown.

| ACP | Item / zdarzenie Canopy |
| --- | --- |
| `agent_message_chunk` | `agentMessage`, `itemStarted` + tekstowe `itemDelta`, na końcu `itemCompleted` |
| `agent_thought_chunk` | `reasoning`, ten sam cykl streamingu |
| `tool_call`, `tool_call_update`, `execute` lub `run_terminal_command` | `commandExecution`: command, cwd, output, exit code |
| `content.type=diff` | `fileChange`: ścieżka i stary/nowy tekst jako diff |
| Pozostałe tool calls | `toolCall`: nazwa, input JSON, output, błąd; patche zachowują poprzednie pola |
| `plan` | `plan`, statusy kroków |
| MCP Canopy | `agentBusCall` z wynikiem gatewaya; wrapper `use_tool` zostaje wyłącznie w raw transcript |
| `usage_update` | bieżący kontekst `used`/`size`; sesyjny koszt USD służy wyłącznie do różnicowania przy znanej bazie |
| wynik `session/prompt` | `_meta.usage` → per-modelowe zużycie promptu; `turnFinished`: completed, failed (refusal/limit), interrupted (cancel) |
| crash/timeout | failed, przerwanie użytkownika → interrupted |

CLI 1.0.70 raportuje `loadSession`, obraz i embedded context, MCP HTTP/SSE oraz rozszerzenia x.ai. `session/new` może nie zwrócić listy `modes`, mimo obsługi `session/set_mode` i `session/set_model`. Nie traktujemy braku listy trybów jako zgody na zgadywanie identyfikatorów ani jako dowodu wymuszania polityki. Metody są dostępne w SDK, a adapter uprawnienia realizuje przez własne callbacki i konfigurację procesu. Narzędzia prawdziwego CLI mogą nie mieć `kind`; komendy mogą mieć `title=run_terminal_command`, a MCP może być wykonywane przez `search_tool` / `use_tool`.

Handshake ogłosił metodę auth `grok.com` („Sign in with Grok”), `image=true`, `audio=false`, `embeddedContext=true` i rozszerzenia sesji list/resume/close. SDK udostępnia bazowe `session/load`; nie opiera trwałości na nieprzenośnych rozszerzeniach resume. Klient nie ogłasza obsługi fs/terminal w adapterze workera: CLI wykonuje własne narzędzia, a SDK potrafi przekazać te callbacki aplikacji, która je implementuje. Alternatywny headless tryb CLI (`grok -p`, formaty `plain`, `json`, `streaming-json`, `streaming-messages-json`, flaga `--include-partial-messages`) nie jest transportem adaptera — interaktywne zgody i MCP idą przez ACP.

### Zużycie i koszt

CLI 1.0.70 zwraca w zakończeniu `session/prompt` rozszerzenie `_meta.usage`:
`inputTokens`, `outputTokens`, `cachedReadTokens`, `cacheCreationTokens`,
`reasoningTokens` oraz mapę `modelUsage`. Są to liczniki pojedynczego promptu,
bez tokenów odziedziczonej sesji. Potwierdza to test prawdziwego CLI z lokalną
atrapą endpointu: dwa kolejne prompty, także po `session/load`, raportują
oddzielne zużycie. Przy braku lub pustej mapie modeli adapter używa `_meta.modelId`.

Adapter publikuje te dane jako `usageUpdated` ze `scope=TURN` osobno dla każdego
modelu; input obejmuje cache read/write, a reasoning jest podzbiorem outputu.
Zakończenie błędne lub `cancelled` także zachowuje zgłoszone metadane.
Ukryte boty i `GenerateText` korzystają z tego samego parsera. Z samego tekstu
streamingu i `usage_update.used`/`size` nie wyliczamy przepływu tokenów.
Zużycie pojawia się dopiero z metadanymi promptu; awaria bez zakończenia może
pozostawić nieznane liczniki. Prawdziwy proxy smoke nie emitował tokenów live.

`usage_update.cost` jest sesyjną kwotą; adapter przyjmuje wyłącznie poprawne,
nieujemne USD i odejmuje bazę z początku promptu. Nowa sesja zaczyna od zera;
pierwszy prompt po wznowieniu bez znanej bazy nie dostaje odziedziczonego kosztu.
Kwota trafia do opcjonalnego `reportedCostUsd` tylko przy jednoznacznym modelu
z metadanych zakończenia. Przy wielu modelach bez kosztów per model pozostaje
nieznana; nie rozdzielamy jej proporcją tokenów. Brak kwoty i znane zero są
odrębne.

Worker zapisuje `estimatedCostUsd` i `pricingVersion` dla poszczególnych modeli
raportowanych przez CLI. Stawki wejścia, cache i wyjścia pochodzą z
[katalogu xAI w models.dev](https://github.com/anomalyco/models.dev/tree/dev/providers/xai/models)
i mają trwały cache na workerze. Stawki podstawowe dają porównywalną wycenę
sum promptu także wtedy, gdy złożyło się na nie kilka wywołań API. Przy braku
kompletnej stawki dla modelu i zaobserwowanych tokenów szacunek pozostaje nieznany.
Usage wybiera w pierwszej kolejności pełny koszt zgłoszony przez CLI.
Szczegóły agregacji: [Usage](usage.md#koszt-i-pokrycie).

## Uprawnienia i narzędzia platformy

| Canopy | Grok |
| --- | --- |
| ask | ACP permission → istniejące karty UI Allow/Deny |
| read_only | sandbox `read-only`, jawne deny dla edycji i shella oraz odmowa callbacków; odczyty plików pozostają dostępne |
| accept_edits | automatyczna zgoda dla `write_file`/`edit_file`/`str_replace_editor`, gdy każda ścieżka z argumentów leży w `cwd` wątku (po rozwiązaniu dowiązań, także dla nowych plików); `apply_patch`, brak ścieżki lub ścieżka poza `cwd` oraz pozostałe zgody idą przez UI |
| full_auto | sandbox `workspace`, automatyczny wybór `allow_once`; reguły deny i wymagania CLI nadal obowiązują |
| full_access | sandbox `off` (`GROK_SANDBOX=off`, jawnie, CLI 1.0.70: profil bez ograniczeń plików i sieci), automatyczny wybór `allow_once`; reguły deny i wymagania CLI (`requirements.toml` urządzenia) nadal obowiązują |

Różnica full_auto i full_access w Groku to tylko profil sandboxa (`workspace`: zapis w cwd, `~/.grok`, `/tmp`, `/var/tmp`, sieć dozwolona; `off`: bez ograniczeń); zgody wyglądają tak samo. Zmiana trybu startuje nowy proces CLI (tryb jest w kluczu ustawień procesu). Grok automatycznie dopuszcza część bezpiecznych komend (także mkdir/touch) przed callbackiem ACP. Dlatego read_only ma jawne reguły deny, również gdy cwd leży w `/tmp`, które sandbox dopuszcza do zapisu. Nie ma heurystycznego auto-review w Canopy. „Allow for this session” pamięta dokładną parę nazwa+argumenty w pamięci procesu; nie włącza globalnego bypass i nie zapisuje trwałych grantów. `GROK_DEFAULT_SELECTED_PERMISSION=reject` wybiera tylko domyślny wiersz interfejsu CLI — nie jest trybem uprawnień.

`grokBus` udostępnia lokalny Streamable HTTP MCP, na loopback z losowym bearerem per wątek, przekazany przez ACP `mcpServers`. Używa tych samych `agentBusToolSpecs/agentBusToolsFor` co Claude MCP i Codex dynamicTools. Gateway nadal autoryzuje ask_user, request_secret, spawn_thread, harmonogramy i inne narzędzia. `view_image` korzysta z istniejącego workera, normalizacji obrazów i ograniczeń ścieżek cwd/załączników. Uprawnienia i błędy narzędzi wracają do modelu. Serwer jest zamykany razem z CLI.

Ten sam mechanizm sesji dołącza lokalne narzędzia automatyzacji: worker uruchamia
przypięte binarki przez stdio, a ACP dostaje prywatne endpointy HTTP per
`threadId`. Każdy call przechodzi przez autoryzację gatewaya; klucze modelu nie
trafiają do procesu automatyzacji. Szczegóły: [automation-tools.md](automation-tools.md).

Ten sam serwer wystawia platformowe connectory z `ThreadSpec.connectorTools`. Wywołanie zawiera identyfikator konta, a item zachowuje nazwę konta i typ connectora. Gateway sprawdza grant projektu wątku. Zmiana katalogu narzędzi powoduje restart/load sesji z aktualnym MCP dopiero na granicy tur, z zachowaniem ID i historii. Worker raportuje zastosowany katalog, a notatka `[canopy]` opisuje zmianę przy następnej wiadomości. Test `bus.test.ts` pokrywa bearer, zakres dostępnych narzędzi, konto i metadane transkryptu. Wyłączenie zewnętrznych MCP poniżej dotyczy konfiguracji urządzenia, nie connectorów Canopy.

Załączniki obrazowe są wysyłane jako ACP image tylko po zadeklarowaniu capability; pozostałe jako ścieżki. Obraz umieszczony w tekście idzie zaraz za swoim znacznikiem, a umieszczony plik zostaje znacznikiem z numerem z notatki (`acp/input.ts`, [protocol.md](protocol.md#załączniki-w-tekście)). Zewnętrzne MCP z konfiguracji Claude/Cursor i managed MCP są wyłączone w tym procesie. Klucze modelu są wykluczone ze środowiska shella. Natywne subagenty, workflows i goals Groka są wyłączone; delegowanie odbywa się przez platformowe `spawn_thread`.

## Katalog, UI, boty i tytuły

Native pobiera modele/efforts z `_meta.modelState` odpowiedzi initialize, bez płatnej tury. Proxy pobiera `/v1/models`, filtruje modele nieagentowe i uzupełnia efforts tylko dla modeli znanych z metadanych CLI. Dla innych modeli lista efforts jest pusta (nie oznacza to dowodu braku rozumowania). Nie utrzymujemy ręcznej listy poziomów wysiłku per model. UI, harmonogramy i domyślne ustawienia używają wspólnego katalogu. Hello/config-applied pokazuje wersję Groka na liście Agents.

Instancje mają ten sam mechanizm native/CLIProxyAPI, szyfrowane sekrety i synchronizację na workery co pozostałe harnessy. Enum `PROVIDER_GROK=3`, `WorkerConfig.grok=640`, migracja `0043_grok_provider.sql` (przy merge przenumerowana z 0042). Picker, sidebar, ustawienia providerów i karty subagentów mają markę Groka ([LobeHub icons, MIT i notice](third-party-notices.md#lobehub-icons)).

`spawn_thread` obsługuje `grok/<instance>` w obu kierunkach z Claude/Codex. Botowe
`start_thread` przyjmuje `provider: grok`. Boty native i proxy działają wyłącznie przez
CLI/ACP na przypiętym workerze, z osobnym home, `session/load` i Canopy MCP przez
szynę. Curated agent i `--tools search_tool,use_tool` usuwają lokalne narzędzia;
callbacki zgód ACP zawsze odmawiają. Zgody na efekty Canopy wykonuje gateway.
Czytnik `grok/transcript.ts` odtwarza odpowiedź oraz `turn_completed` z własnego
`updates.jsonl` CLI po awarii. Szczegóły: [bots.md](bots.md).

Tytuły i semantyczne nazwy gałęzi używają wspólnego `GenerateText`: gateway wybiera instancję i mały model z jej katalogu, a worker uruchamia krótkotrwały Grok CLI przez ACP. Natywny login i proxy są równoprawne; nie ma ograniczenia do `grok-3-mini`. Automatyczny dobór preferuje mini, potem fast/flash/lite i najnowszą wersję w danej rodzinie; jawny wybór użytkownika wygrywa. Canopy nie wykonuje tutaj żądań inferencji HTTP.

Każda generacja ma osobny home i pusty cwd, bez trwałych sesji, skills, MCP i narzędzi klienta. Pełna definicja agenta ACP wyłącza wstrzykiwanie narzędzi domyślnych i jawnie usuwa narzędzia rdzenia: samo puste `tools` w CLI oznacza zestaw domyślny. Worker odmawia każdej zgody, a reguły CLI blokują wszystkie klasy narzędzi. Argumenty startowe instancji są pomijane w tym trybie; executable, model, effort i login/proxy nadal pochodzą z instancji. Limit czasu wynosi 30 s łącznie z inicjalizacją, limit tekstu odpowiedzi i rozumowania 16 KiB. Wynik wymaga `end_turn`; błędy i limity nie zwracają częściowego tekstu. Proces, jego grupa i scratch są sprzątane również przy anulowaniu. Szczegóły: [thread-titles.md](thread-titles.md).

## Włączenie na stosie użytkownika

1. Zaktualizuj gateway i worker oraz wykonaj migracje. Na urządzeniu workera zainstaluj `grok`, sprawdź `grok --version`.
2. W zdalnym WorkerConfig włącz `grok: { enabled: true, executablePath: "grok" }` (binarka musi być w PATH procesu workera). Przy natywnym loginie zostaw `deviceLogin` domyślne; dla wyłącznie proxy ustaw `deviceLogin: NONE`. Istniejący worker potrzebuje jawnego włączenia tego harnessu. Nowy `worker add` włącza już wszystkie trzy.
3. Native: wykonaj `grok login` jako użytkownik OS workera albo wybierz **Sign in** w aplikacji (oficjalne `grok login --device-auth`); domyślnie czytane jest `~/.grok/auth.json`. **Sign out** wykonuje oficjalne `grok logout` po potwierdzeniu komputera. Alternatywnie instancja native może mieć sekretny `XAI_API_KEY`. Przy innym koncie ustaw Home path na katalog tego loginu. Własny login pozostaje w izolowanym katalogu instancji. Nie kopiuj tokenów do repo.
4. Proxy: dodaj połączenie CLIProxyAPI lub OpenAI-compatible w Settings → Proxies, potem Settings → Providers → Add → Grok → Proxy i wybierz zapisane połączenie oraz worker. URL może być bazowy lub kończyć się `/v1`; gateway normalizuje oba warianty. Model wybierz z katalogu, np. sprawdzony `grok-4.7-build-fast`. Worker sam ustawia prywatny home, custom model, `CANOPY_GROK_API_KEY` i `XAI_API_KEY`; nie wymaga dodatkowych env. [Mapowania i sekrety](proxies.md).
5. Zaczekaj na Agents → Grok 1.0.70 oraz dostępność instancji. Utwórz wątek z Grokiem i wybranym modelem. Text generation automatycznie wybiera mały/szybki model; możesz też jawnie wskazać model instancji native lub proxy.

Przy ręcznej rejestracji nowego workera istniejące polecenie `worker add --cliproxy-url <URL> --cliproxy-key-env <NAZWA_ENV>` rejestruje też instancję Groka. Wartości są pobierane z prywatnego środowiska; nie umieszczaj ich w skryptach repo ani logach. Na istniejącym workerze użyj instancji i zdalnego configu; nie rejestruj kolejnego workera tylko po to, aby dodać Groka.

Fragment zdalnego WorkerConfig dla wyłącznie proxy (zachowaj pozostałe pola configu, szczególnie allowedRoots i limits):

```json
{
  "grok": {
    "enabled": true,
    "executablePath": "grok",
    "deviceLogin": "DEVICE_LOGIN_NONE"
  }
}
```

Native: pomiń `deviceLogin` albo użyj `DEVICE_LOGIN_LINK`. Proces workera musi widzieć binarkę i katalog loginu użytkownika OS; dla niestandardowej lokalizacji ustaw Home path instancji lub `GROK_HOME` środowiska workera. Proxy nie wymaga ręcznego ustawiania `XAI_API_KEY`, `CANOPY_GROK_API_KEY` ani `GROK_HOME` workera — wrapper ustawia je tylko w potomnym procesie z zaszyfrowanej konfiguracji instancji.

## Weryfikacja i granice

- SDK: deterministyczny fake ACP, framing Unicode, kolejne tury/load, permission deny, cancel/reuse, crash/redakcja, timeout, nieposłuszne anulowanie i abort callbacka.
- `tests/integration/grok-provider.test.ts`: prawdziwy gateway/PostgreSQL + WorkerHost + fake Grok, native i endpoint instance, MCP, itemy, zgody/odmowy, interrupt, steer→queue, restart/load.
- `apps/worker/src/providers/grok/generate-text.test.ts` i `tests/integration/grok-text-generation.test.ts`: izolowana generacja, odmowy, limity, sprzątanie i pełna ścieżka tytułu/nazwy gałęzi. Test z rzeczywistym CLI przechwytuje request na lokalnym endpointcie bez inferencji i sprawdza brak schematów narzędzi.
- Boty: `tests/integration/bots-harness.test.ts`, fake ACP przez rzeczywisty WorkerHost;
  izolację schematów i format transkryptu prawdziwego CLI bez płatnej inferencji
  pokrywają `apps/worker/src/bots/{isolation,grok-transcript}.test.ts`.
- Opt-in `CANOPY_LIVE=1`: `packages/acp/src/client.live.test.ts`, `apps/worker/src/providers/grok/launch.live.test.ts`. Env testowe: `CANOPY_LIVE_CLIPROXYAPI_URL`, `CANOPY_LIVE_CLIPROXYAPI_KEY`; opcjonalnie `CANOPY_LIVE_GROK_MODEL`, `CANOPY_GROK_EXECUTABLE`. Prywatny plik dev-live.env nie jest częścią repo. Nie ma publicznego hosta ani przykładowego prawdziwego klucza w dokumentacji.

Ograniczenia: brak ACP fork, goals i mid-turn steer (odrzucane w gatewayu, kompozytor i kolejka działają od razu w trybie kolejki), brak native background-task lifecycle/stopTask. Ukryte sesje botów odzyskują zapisany koniec tury z transkryptu; wątki projektowe nadal korzystają ze wspólnego fallbacku workera po awarii, a sesja pozostaje wznawialna. Nie odtwarzamy niezgłoszonych tokenów input/output ani nie zgadujemy usage z context occupancy. Natywny płatny smoke pominięto z powodu braku loginu. Live nie obejmował obrazów, rzeczywistych diffów CLI ani mieszanego spawn Claude/Codex↔Grok; obrazy/diffy mają fake integrację, a wybór spawn test resolvera. ASK ma fake round-trip zgody/odmowy/anulowania; live proxy pracował w FULL_AUTO, bez pełnej macierzy READ_ONLY/ACCEPT_EDITS/FULL_AUTO. Nie należy deklarować pełnego live parytetu.
