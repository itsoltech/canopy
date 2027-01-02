# Adapter Codex (app-server)

Status (2027-01-02, kod źródłowy). Worker przekazuje gatewayowi bezpieczny opis pól i opcji
formularza `mcpServer/elicitation/request`. [Webhook](webhooks.md) może pokazać
pytanie nawet odbiorcy bez dostępu do serwera MCP. Prywatne formularze,
domyślne wartości, dane logowania i adresy autoryzacji pozostają poza tym opisem.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-30, kod źródłowy). Po przekroczeniu łącznego limitu audio
można [kontynuować pracę w tym samym wątku](thread-provider-switching.md#łączny-limit-audio-w-codexie).
Dostępność zależy od [wydania](release.md).

Status (2026-12-28, kod źródłowy). Jeśli Codex sam rozpocznie turę podczas
przygotowywania wiadomości, worker zachowuje jej identyfikator i odracza
wysłanie wiadomości. Dostępność zależy od [wydania](release.md).

Status (2026-12-28, kod źródłowy). Własne hooki ochrony sekretów projektu
nie odbierają dostępu do [stałych powłok wątku](execution.md#stała-powłoka-wątku)
przy starcie sesji ani po kompakcji kontekstu. Dostępność zależy od [wydania](release.md).

Status (2026-12-25, kod źródłowy). Przy wznowieniu, przywróceniu i rozwidleniu sesji worker
pomija pobieranie kopii historii w odpowiedzi RPC. Dostępność zależy od [wydania](release.md).

Status (2026-12-23, kod źródłowy). Po użyciu pliku sekretu lub loginu projektu
fork Codexa korzysta z [historii Canopy](#sekrety-projektu). Dostępność zależy od [wydania](release.md).

Status (2026-12-23, kod źródłowy). Worker odczytuje pominięty koniec tury także podczas pracy app-servera.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). [Izolowane sesje przeglądarki bota](#izolacja-sesji-przeglądarki)
działają z każdą wersją Codex CLI, która potwierdzi wymaganą konfigurację,
politykę i katalog narzędzi. Przy [plikach sekretów projektu](#sekrety-projektu)
worker sprawdza działanie ochrony w każdej turze. Oba mechanizmy działają
bez listy dozwolonych wersji CLI. Dostępność zależy od [wydania](release.md).

Status (2026-12-14, kod źródłowy). [Rozmowa głosowa w wątku](#rozmowy-głosowe)
może rozpocząć się w trakcie pracy agenta. Przyjmuje powiadomienia i odpowiedzi
na pytania bez rozłączania WebRTC. Pierwsza wypowiedź użytkownika w nowym
wątku uruchamia [automatyczne nadawanie nazw](thread-titles.md).

Status (2026-12-14, kod źródłowy). Po wznowieniu sesji worker może potwierdzić początek tury na podstawie echa wysłanej wiadomości. Wywołania [szyny agentów](agent-bus.md) czekają na publikację początku tej samej tury. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-14, kod źródłowy). Po użyciu pliku sekretu worker wznawia
tę samą sesję Codexa także po utracie wzorców maskowania. [Filtrowanie historii](#sekrety-projektu)

Status (2026-12-14, kod źródłowy). [Pliki sekretów projektu](#sekrety-projektu)
działają także przy natywnym logowaniu na Linuksie i macOS, w tym w wątkach
bocznych Canopy. Adapter obsługuje również Codex CLI 0.177.4.

Status (2026-12-14, kod źródłowy). W [rozmowie na Discordzie](bots.md#kanał-głosowy-discorda) klientem WebRTC jest gateway. Worker uruchamia izolowaną sesję Realtime V3 i przekazuje zmiany uczestników oraz mówców przez `thread/realtime/appendText`. Wymagany jest Codex CLI od 0.177.4.

Status (2026-12-12, kod źródłowy). Worker zwalnia treść wejścia ze wzmiankami
po zapisaniu końcowego echa w dzienniku lub po jednoznacznej odmowie RPC.

Status gałęzi rozwojowej (2026-12-13). [Rozmowy głosowe](#rozmowy-głosowe) w wątkach i prywatnych czatach z botami Codex korzystają w webie, Desktopie, na iOS i Androidzie z Realtime V3 przez WebRTC, również przez zgodne proxy. Worker rozpoznaje przekroczenie czasu przy otwieraniu kanału sterującego po odpowiedzi SDP.

Status gałęzi rozwojowej (2026-12-12). Po zakończeniu procesu Codexa worker
rozlicza również polecenia przyjęte przez `turn/start`, dla których nie dotarło
`turn/started`. Dzięki temu wątek może wyjść ze stanu „Starting”.

Status gałęzi rozwojowej (2026-12-12). Worker wycenia odpowiedzi modeli takich
jak `gpt-6.3-astra` również wtedy, gdy plik ze stawkami tekstowymi zawiera
mnożniki audio i Batch. [Wycena odpowiedzi](#szacunek-równowartości-api-openai)

Status gałęzi rozwojowej (2026-12-12). Dla modeli CLIProxyAPI bez poziomów rozumowania w lokalnym katalogu Codexa worker sprawdza katalog pośrednika dla wersji uruchomionego CLI. [Katalog modeli](protocol.md#modele-effort-i-steer)

Status gałęzi rozwojowej (2026-12-12). Adapter przekazuje krótkie nagrania
do modeli obsługujących dźwięk. Modele mogą też odczytać fragment filmu
z klatkami i ścieżką dźwiękową. Narzędzia nagrań działają też po wznowieniu
starszego wątku i w jego forkach. [Załączniki i obrazy](#załączniki-i-obrazy)

Aktualizacja (2026-12-11, kod źródłowy). Ręczne odświeżenie modeli działa na uruchomionym app-serverze, również podczas tury. Worker oznacza znacznik czasu w rozpoznanym pliku `models_cache.json` w `CODEX_HOME` natywnej instancji jako wygasły i ponawia stronicowane `model/list`. Dane poprzedniego katalogu pozostają w pliku do chwili, gdy Codex zapisze nową listę. Przy współdzielonym katalogu CLI z tego samego pliku korzysta CLI na urządzeniu. Pliki niestandardowe i dowiązania pozostają na miejscu, a Canopy sygnalizuje, że lista może pochodzić z pamięci podręcznej.

W Codex CLI 0.164.0 i 0.177.1 samo `model/list` akceptuje katalog z ostatnich pięciu minut. O pobraniu z sieci decyduje CLI według konfiguracji i dostępu danego konta. Przy błędzie sieci CLI może zwrócić poprzedni katalog. Jeśli sprawdzany plik nadal ma wygasły znacznik czasu, Canopy pokazuje wynik jako niepełny. Test adaptera z lokalnym dostawcą dodaje model podczas aktywnej tury i sprawdza jego odkrycie oraz zakończenie tej samej tury. [Obsługa model/list](https://github.com/openai/codex/blob/rust-v0.177.1/codex-rs/app-server/src/request_processors/catalog_processor.rs#L308-L322) · [Odczyt katalogu](https://github.com/openai/codex/blob/rust-v0.177.1/codex-rs/models-manager/src/manager.rs)

Aktualizacja (2026-12-09, kod źródłowy). Codex na Windows obsługuje pliki
sekretów projektu przez CLIProxyAPI i przy natywnym logowaniu.
[Sekrety projektu](#sekrety-projektu)

Aktualizacja (2026-12-05, kod źródłowy). Wolny katalog pluginów lub aplikacji
nie wstrzymuje listy skilli w kompozytorze. [Wzmianki](#wzmianki)

Aktualizacja (2026-12-03, kod źródłowy). Worker ponawia usuwanie katalogu
tymczasowego po izolowanej generacji tekstu. Gdy nadal nie może go usunąć,
przekazuje gotową odpowiedź doradcy, a w logu zapisuje `scratch_cleanup`
i rozpoznany kod systemowy z zamkniętej listy. Ścieżki i treść wyjątku nie
trafiają do logu. Błąd generowania lub zamknięcia app-servera nadal kończy
operację błędem.

Aktualizacja (2026-12-03, kod źródłowy). Steer korzysta z szybkości aktywnej
tury, także tury rozpoczętej przez natywny cel Codexa. Gateway przekazuje
wiadomość bez nadpisania szybkości.

Status gałęzi rozwojowej (2026-12-03). Worker zapisuje w logu etap
błędu izolowanego generowania tekstu, w tym konsultacji doradcy. Rozróżnia
przygotowanie, inicjalizację app-servera, żądania i przetwarzanie zdarzeń tury
oraz zamykanie procesu i usuwanie katalogu tymczasowego. Gdy sprzątanie też
się nie powiedzie, trafia do logu jako informacja dodatkowa. Log zawiera
wyłącznie ustalone etykiety. Przy awarii konsultacji interfejs doradcy
wyświetla ogólny komunikat.

Status (2026-12-01). Dla wątku z doradcą adapter sprawdza, czy app-server potwierdza lokalne
środowisko, wbudowany zakres odczytu i zgodną konfigurację zabezpieczeń dla tej tury.
Zmiana powiązania sesji lub utrata potwierdzenia zamyka dostęp doradcy do nowych plików.
[Doradca wątku](threads.md#doradca-wątku)

Aktualizacja (2026-11-28). Natywne `request_user_input_async` dostarcza opcje w polu
`questions` zakończonego itemu `agentMessage`. Worker przesyła tytuły i opcje
przez `AgentMessage.async_questions`, razem z tekstem wiadomości. Gateway otwiera
formularz, a odpowiedź może trafić do Codexa już w trakcie tej samej tury.
Codex oznacza pytanie jako `final_answer`. Adapter przypisuje mu fazę `commentary`,
żeby nagłówek nadal pokazywał czynność wykonywaną w tej turze.
Blokujące RPC `item/tool/requestUserInput` przekazuje do formularza pytania z ich
identyfikatorami, opcjami i opisami. [Interakcje z użytkownikiem](execution.md#6-interakcje-z-użytkownikiem) · [Format zdarzenia Codexa](https://github.com/openai/codex/blob/rust-v0.164.0/codex-rs/core/src/tools/handlers/request_user_input_async.rs)

Aktualizacja (2026-11-28). Przy zmianie instancji worker porównuje ścieżkę rolloutu,
id sesji i ostatnią zakończoną turę z dziennikiem workera. We wspólnym domu i przy
zgodnym `model_provider` sprawdza stan celu przez `thread/goal/get`. Tylko sesję bez celu
lub z celem wstrzymanym bądź zakończonym może wznowić w miejscu. Do prywatnego domu celu może skopiować
zweryfikowany rollout pod nowym id, dostosowując pola sesji i providera. Po
`thread/resume` sprawdza id, ścieżkę, providera i sandbox. Oznaczenie sekretu
projektu, nieobsługiwany zapis lub brak potwierdzonej tury powoduje otwarcie nowej
sesji. Testy rzeczywistego app-servera sprawdzają treść żądania w docelowym API,
zimne wznowienie i ochronę historii we wspólnym domu. [Zmiana dostawcy](thread-provider-switching.md)

Aktualizacja (2026-11-26): migracja loginów rozpoznaje stare twarde dowiązania
po urządzeniu, inodzie i ścieżkach katalogów. Na macOS odczyt ścieżki całego
pliku przez Bun mógł zwrócić nazwę innego dowiązania do tego samego inodu.

Aktualizacja (2026-11-26): `start_thread` i filtrowane `list_agents` są dostępne
w odświeżanym katalogu MCP Canopy, także po wznowieniu starszej sesji Codexa.

Aktualizacja (2026-11-25): worker wznawia sesje w katalogu CLI także po utracie
powiązania w dzienniku. Na Windows rozpoznaje ścieżki aktywnych sesji z oboma
separatorami katalogów.

Aktualizacja (2026-11-24): boty używają bieżącego loginu instancji przez RPC
i nietrwały magazyn poświadczeń. Migracja logowania instancji izolowanych na
Windowsie zachowuje dotychczasowe powiązanie przy odmowie utworzenia dowiązania
symbolicznego do loginu lub jego blokady. Na Windowsie boty z długimi ścieżkami
zapisują stan SQLite w krótszym katalogu prywatnym.

Aktualizacja (2026-11-24): adapter chroni granty sekretów projektu w
zweryfikowanych sesjach CLIProxyAPI przez HTTP. Po oznaczonej turze następna
tura zachowuje wątek Canopy i otwiera nową sesję Codexa z instrukcjami
odzyskiwania, także po restarcie workera.

Aktualizacja (2026-11-23): worker przywraca zapis historii Codexa potrzebny do
forka po archiwizacji.
Wątki wbudowanej instancji `codex/native` z logowaniem urządzenia domyślnie
korzystają z loginu i konfiguracji CLI bez dowiązań na wszystkich trzech systemach.
Błąd dowiązania w trybie izolacji trafia do statusu konta i do wątku.

Aktualizacja (2026-11-22): nazwany profil offline używa osobnego identyfikatora
uprawnień w Codexie. Adapter porównuje politykę przy starcie i przy wznowieniu.
Wymagania wersji, workera i administratora opisuje [Profile Sandbox](sandbox-profiles.md).

Aktualizacja (2026-11-21) obejmuje obsługę preferencji instancji zapisanych
w [ustawieniach CLI Canopy](worker-config.md#ustawienia-cli-zapisane-w-canopy).

Aktualizacja (2026-11-19): karty zgód pokazują faktyczną treść żądania (sekcja „Treść zgód”), a podglądy obrazów natywnych i wygenerowanych dotyczą tylko ukończonych elementów w zakresie wątku.

Status (2026-11-21): runtime wątków, lokalny MCP z narzędziem wiadomości do delegującego bota, poziomy szybkości z katalogu konta,
bezstratny zapis obrazów wyników trybu kodu oraz per-modelowe liczniki tokenów i kosztów USD tur
oraz szacunki równowartości API OpenAI z trwałym cache cennika są zaimplementowane.
Rekoncyliacja odczytuje rollout przeniesiony przez Codexa między `sessions`
i `archived_sessions`, również w formacie `.jsonl.zst`.
Codex ponawia przerwane żądania proxy w bieżącej turze. Na Windows worker uruchamia
app-server także przez skrypt npm z katalogu ze spacjami i ustawia domyślny backend sandboxa dla wątków.
Dostępność wydań według [release.md](release.md).

Gotowe:
- typy protokołu z przypiętej wersji: `packages/codex-protocol` (Codex 0.164.0),
- klient JSON-RPC: `apps/worker/src/providers/codex/rpc.ts`,
- serwis procesu: `CodexAppServer` w `app-server.ts`,
- mapowanie powiadomień na zdarzenia transkryptu: `CodexEventMapper` w `mapping.ts`,
- runtime wątków: `CodexThreads` w `threads.ts` (create, fork, resume po restarcie procesu, tury, przerwanie; zdarzenia najpierw do dziennika, potem publikacja; zgody, pytania i elicitation do brokera interakcji),
- tryby uprawnień platformy → polityka zgód i sandbox Codexa: `permissions.ts`,
- testy na żywo: `app-server.live.test.ts`, `threads.live.test.ts`.

- podpięcie do workera: `WorkerHost` i `serveLink` (`apps/worker/src/runtime`): komendy z gateway (`CreateThread`, `StartTurn`, `InterruptTurn`, `ListDirectory`), kontrola `cwd` względem dozwolonych katalogów, interakcje przez link (ponawiane po ponownym połączeniu), przebudowa runtime'u Codexa przy zmianie konfiguracji, ale nigdy pod turą w toku.

- szyna agentów: narzędzia jako `dynamicTools` przy `thread/start`, wywołania `item/tool/call` przekazywane do gateway (`AgentToolCall`) i odpowiadane wynikiem ([agent-bus.md](agent-bus.md)).
- `message_delegating_bot` korzysta z katalogu MCP `canopy_connectors` przypisanego do konkretnego wątku. Dzięki temu dostaje je również wznowiony wątek założony przez bota, a fork właściciela ma własny katalog.
- konektory: prywatny lokalny MCP `canopy_connectors`; aktualizacja na granicy tur przez unsubscribe/resume tej samej sesji z historią i sprawdzenie jej natywnego katalogu. Sam reload MCP nie odświeża niezmienionego połączenia w 0.164.0 ([connectors.md](connectors.md#ograniczenia-sesji-harnessów)).
- lokalna automatyzacja: ten sam workerowy bridge wystawia gotowe `agent-browser`, `agent-desktop` i `agent-device` jako prywatne MCP HTTP per `threadId`; gateway autoryzuje każdy call ([automation-tools.md](automation-tools.md)).

- modele, wysiłek i steer: `model/list` (katalog dla każdego profilu; profil CLIProxyAPI także `GET /v1/models` pośrednika, `providers/models.ts`), `turn/start` z `model` i `effort`, `turn/steer` ([protocol.md](protocol.md#modele-effort-i-steer)).

- cele: komenda `SetGoal` → `thread/goal/set` (`origin: user`, z `objective` i `tokenBudget` przy nowym celu, sam `status` przy pauzie i wznowieniu) albo `thread/goal/clear`; wątek nieznany procesowi jest najpierw wznawiany ([goals.md](goals.md)),
- procesy w tle: komenda unified exec, która trwa po `turn/completed`, dostaje item `background_task`; `StopTask` → `thread/backgroundTerminals/terminate` ([execution.md](execution.md#4-zadania-w-tle)).

## Runtime wątków

- **Stałe powłoki.** Prywatny serwer MCP obsługuje `thread_shell` i `ssh_shell`.
  Ponieważ żądanie HTTP nie zawiera natywnego ID tury, adapter wymaga jednej
  jednoznacznej tury z komendy Canopy. Czeka na publikację jej startu. Odrzuca
  wywołania z tur natywnych, kończonych i przerywanych. Ponownie sprawdza
  powiązanie po uzyskaniu zgody. Wymaga potwierdzonego środowiska lokalnego,
  zgodności trybu i odczytu polityki przez app-server. Natywne reguły wykonania,
  hooki, wymagania administratora, wyłączenie powłoki lub dodatkowa polityka
  jej środowiska mogą wymagać użycia natywnego narzędzia. Zmiana obserwowanych
  plików konfiguracji unieważnia dostęp do stałych powłok.

  Codex może ponownie uruchomić `SessionStart` po kompakcji kontekstu.
  Adapter rozpoznaje synchroniczne hooki `SessionStart` i `PostToolUse`, które
  sam dodał do ustawień sesji w ramach [ochrony sekretów projektu](#sekrety-projektu).
  Sprawdza źródło, ścieżkę konfiguracji, rodzaj i zakres hooka. Przy wywołaniu
  powłoki i ponownie po zgodzie wymaga tego samego filtra przypisanego do wątku
  i sesji Codexa oraz potwierdzenia, że filtr obsługuje bieżącą turę.
  Pozostałe hooki nadal unieważniają dostęp. Uruchomienie własnego hooka nie
  przywraca cofniętych uprawnień. Prywatny plik sekretu nadal blokuje obie powłoki.

- **Start procesu:** na Windows argumenty `-c` (m.in. wybór providera, konfiguracja proxy i selektory skilli)
  zachowują cudzysłowy przy starcie przez `codex.cmd`, także gdy ścieżka zawiera spacje.
  Log workera podaje etap awarii startu i kod wyjścia procesu, jeśli jest dostępny.
  Windowsowy app-server wątków dostaje domyślny backend sandboxa z ograniczonym tokenem.
  Codex traktuje `features.experimental_windows_sandbox=true` jako zapasowy wybór `unelevated`, po jawnym `windows.sandbox` i starszym ustawieniu backendu z podwyższonymi uprawnieniami. Wymagania zarządzane Codexa nadal rozstrzygają o dopuszczalnym backendzie. Argumenty instancji są stosowane po domyślnym argumencie workera.
  Worker rozwiązuje ścieżkę katalogu roboczego przed przekazaniem jej do Codexa na Windows, żeby obie reprezentacje zapisywalnych katalogów w sandboxie używały tej samej ścieżki, także przy krótkich nazwach 8.3.
  Bez backendu Codex odrzuca w trybie Full auto także zwykłe odczyty wymagające sandboxa. Ask First może w tym przypadku poprosić o zgodę. Reguły zakazujące uruchomienia konkretnej komendy obowiązują w obu trybach. [Polityka wykonania w Codexie 0.165.0](https://github.com/openai/codex/blob/rust-v0.165.0/codex-rs/core/src/exec_policy.rs#L799-L818).

- **Konfiguracja instancji:** jeden app-server per instancja, także bez własnych zmiennych. Każda zmiana oznacza runtime jako nieaktualny; nowa praca czeka na koniec jego tur i zadań w tle, potem jeden restart stosuje najnowszą konfigurację. Inne instancje działają dalej. W trybie izolowanym ścieżka `CODEX_HOME` nie zależy od rodzaju połączenia, a proxy jest wpisem `model_providers` przez `-c`. `thread/resume` jawnie wybiera bieżący provider (`openai` po powrocie do Device login). Równoczesne wznowienia tej samej sesji korzystają z jednego rejestru.

- **Zmiana połączenia:** wątek zachowuje `provider_profile_id` (id instancji), a jawna zmiana jej połączenia obejmuje kolejne tury istniejących wątków. Device login używa providera `openai`, proxy — `canopy_<id instancji>` (myślniki zamienione na podkreślenia). `canopy_native` oznacza zatem proxy instancji o id `native`, nie logowanie urządzenia. App-server dostaje również `-c model_provider=…` z tym samym wyborem: samo `modelProvider` w żądaniu nie wystarcza wersjom CLI sprawdzającym bieżący provider procesu przy `turn/start`. Sekrety nadal trafiają wyłącznie do env; plik konfiguracyjny domu CLI urządzenia pozostaje bez zmian.
- **Historia przy zmianie połączenia:** Codex 0.164.0 obsługuje jawne `modelProvider` w zimnym `thread/resume`, więc id sesji, pełna historia i referencje tur pozostają te same. Nie potrzeba nowej sesji, skrótu historii z importu ani notatki o takim przeniesieniu. Źródła przypiętego tagu: [app-server — wznowienie i fork](https://github.com/openai/codex/blob/rust-v0.164.0/codex-rs/app-server/src/request_processors/thread_processor.rs), [core — wznowienie z historią](https://github.com/openai/codex/blob/rust-v0.164.0/codex-rs/core/src/thread_manager.rs), [kontrola wymagań providera](https://github.com/openai/codex/blob/rust-v0.164.0/codex-rs/app-server/src/config_manager.rs). Fork także przyjmuje provider, ale tworzyłby zbędną nową tożsamość sesji. Zarządzane wymagania Codexa mogą nadal zabronić danej trasy; Canopy ich nie omija. Odmowa „This chat uses …, but your current provider is …” ma klasę `connection_changed`, opis przywrócenia poprzedniego połączenia i akcję ustawień, zamiast komunikatu o błędzie wewnętrznym.
- **Pokrycie:** `connections.test.ts` uruchamia prawdziwy app-server z lokalnymi atrapami API, prywatnym home i sztucznym kluczem: Device login → proxy → inne proxy → inny profil → Device login, z zachowaniem całej historii. `tests/integration/instance-changes.test.ts` sprawdza przełączenia i drain wszystkich trzech harnessów; atrapa Codexa sprawdza zgodność providera procesu i wątku. `codex-connections.test.ts` sprawdza wznowienie po restarcie i prezentację odmowy przez gateway↔worker. Te testy nie wykonują płatnej inferencji.
- **Import z obcym providerem:** Codex 0.166 sprawdza zapisany provider przed nadpisaniem w `thread/resume` ([źródło](https://github.com/openai/codex/blob/rust-v0.166.0/codex-rs/app-server/src/config_manager.rs)). Dla importów worker przygotowuje wyłącznie kopię potwierdzoną manifestem oraz jej wiersz w prywatnym indeksie Codexa; szczegóły w [import.md](import.md#codex-natywnie). Wcześniejsze importy naprawiają się przy następnej turze. `codex-resume.test.ts` sprawdza Device login i proxy, obcy provider, ponowne zimne wznowienie, pełną historię oraz nienaruszone źródło; na 0.166 także odmowę przed naprawą. `codex-provider.test.ts` sprawdza zakres aktualizacji indeksu, dowiązania, idempotencję i Undo. Odmowa „which is no longer configured” również trafia do `connection_changed`.

- **Tury platformy:** `turn/start` dostaje `clientUserMessageId = turn_id`. Wyłącznie odpowiedź tego RPC wiąże ID tury Codexa z turą platformy. Powiadomienia wątku przychodzące przed odpowiedzią czekają w buforze tego wątku (inne wątki działają dalej), a potem trafiają do dziennika w pierwotnej kolejności. Samoczynne `turn/started` (np. kontynuacja celu) dostaje własne ID i `origin = PROVIDER`, nawet gdy wyprzedzi odpowiedź na start użytkownika. Odmowa RPC również zwalnia bufor; pobudka nie przejmuje wtedy odrzuconego wejścia. Ponowny koniec lub późny output modelu zachowuje stare ID tury i daje najwyżej jeden log `codex_late_turn_event` na turę; zwykły output procesów w tle nie ostrzega.
- **Ponownie dostarczony `StartTurn`** z tym samym `turn_id` nie startuje drugiej tury.
- **Start celu podczas przygotowania wiadomości.** Tuż przed `turn/start` worker pod blokadą zapisu powiadomień sprawdza, czy trwa tura rozpoczęta samodzielnie przez Codexa. Jeśli tak, worker zgłasza zajętą turę przed wysłaniem RPC. Kolejne itemy, steery i koniec pracy nadal trafiają do pierwotnej tury celu. Gateway [ponawia polecenie](durability.md#42-outbox-komend) z tym samym ID tury użytkownika. Jeśli sprawdzenie pozwala na start, worker włącza buforowanie przed zwolnieniem blokady. Tury zlecone przez Canopy nadal przechodzą przez kolejkę workera.
- **Brak lub opóźnienie `turn/started`.** Gdy Codex odsyła `userMessage` w `item/started` lub `item/completed`, worker porównuje `turnId` z odpowiedzią `turn/start` i `clientId` z ID tury w Canopy. Przy zgodności obu identyfikatorów w aktywnej turze zapisuje brakujące `turn_started` przed echem wiadomości. Późniejsze `turn/started` pozostaje w surowej historii. Samo przyjęcie RPC, echo steera ani wiadomość zakończonej tury nie uruchamiają tego mechanizmu.
- **Zerwany strumień Responses:** wspólna konfiguracja app-servera dla wątków i botów ogranicza liczbę prób jednego kroku przez proxy. Ponowienia odbywają się wewnątrz CLI z wynikami narzędzi w historii. Testy `stream-retries.test.ts` i `bots/codex-tools.test.ts` sprawdzają wyczerpanie limitu oraz wznowienie po wywołaniu narzędzia przy użyciu rzeczywistego CLI i lokalnego serwera Responses. [Limity prób i backoff](proxies.md#ponawianie-kroku-codexa)
- **Koniec procesu przed powiadomieniem o starcie.** Po potwierdzonym zakończeniu procesu worker odczytuje końcowe odpowiedzi i powiadomienia z jego wyjścia. Jeśli inny proces odziedziczył otwarty potok, worker czeka na dane najwyżej sekundę od zakończenia app-servera. Worker zapisuje przyjęcie polecenia w dzienniku już po odpowiedzi RPC. Po przetworzeniu bufora sprawdza, które tury tego procesu nadal czekają na wynik. Pierwszeństwo ma wynik z `turn/completed`, następnie zapis w rolloucie. Przy braku wyniku worker zapisuje `turn_finished` z kodem `process_exit`. Sam komunikat o limicie pozostawia turę aktywną. Jeśli końcowy błąd limitu określa termin odnowienia, gateway uwzględnia go przy dopuszczaniu kolejnych wiadomości także bez `turn/started`. [Odzyskiwanie starszych wątków](durability.md#34-start-po-awarii)
- **Regresje granic tur:** `turn-boundaries.test.ts` używa skryptowanego app-servera: pobudka przed odpowiedzią RPC, odmowa startu, koniec procesu po przyjęciu komendy przed `turn/started` z końcowym wynikiem i bez niego, późne wiadomości i koniec poprzedniej tury oraz nowe wejście przy zajętych slotach harnessów governor’a. To wymuszone sekwencje protokołu, bez płatnej inferencji; nie są nagraniem incydentu z urządzenia.
- **Model i wysiłek:** `turn/start` zawsze dostaje `model` i `effort`: wartości ze `StartTurn`, a bez nich domyślny model katalogu (`model/list`, `isDefault`) i jego domyślny wysiłek: `model_reasoning_effort` z `config.toml` urządzenia (z profilu wybranego przez `profile`, potem główny), jeśli model go oferuje, inaczej `defaultReasoningEffort`. Izolowany `CODEX_HOME` nie ma tych ustawień, więc czyta je worker (tylko odczyt, [protocol.md](protocol.md#modele-effort-i-steer)). Nadpisanie w Codexie obowiązuje „tę i kolejne tury”, więc bez jawnych wartości tura po nadpisaniu zostałaby na poprzednim modelu.
- **Katalog:** `model/list` zwraca katalog procesu instancji. Metadane poziomów szybkości zależą od jego konta; nie przenosimy uprawnień między instancjami. Dla profilu CLIProxyAPI worker pyta pośrednika (`GET /v1/models`, a o modalności `GET /v1beta/models`): modele katalogu, których pośrednik nie obsługuje, odpadają; pozostałe modele agenta pośrednika też trafiają na listę, a modele obrazów, wideo, mowy, embeddingów itd. są pomijane (`isAgentModel`). Gdy brakuje poziomów wysiłku, worker dodatkowo pyta o `GET /v1/models?client_version=<wersja CLI>`. Dla zgodnego `slug` odczytuje `supported_reasoning_levels` i `default_reasoning_level`. Nie dodaje modeli z tej odpowiedzi ani nie zastępuje poziomów znanych z `model/list`. Gdy pośrednik nie udostępnia tych danych, model pozostaje na liście bez suwaka. Po wyzerowaniu wyboru w kolejnej turze worker przywraca domyślny poziom z katalogu instancji. `default_effort` każdego modelu to skonfigurowany domyślny wysiłek, jeśli model go oferuje, inaczej `defaultReasoningEffort`.
- **Szybkość:** `ModelInfo.service_tiers` kopiuje `model/list.serviceTiers` (identyfikator, nazwa i opis), np. `fast` lub `ultrafast` tylko wtedy, gdy oferuje je konto i model. Przestarzałe `additionalSpeedTiers` nie jest źródłem uprawnień. Katalog pośrednika nie dziedziczy poziomów konta OpenAI; brak potwierdzonego mechanizmu odkrywania poziomów przez proxy daje pustą listę. `thread/start`, `thread/resume`, `thread/fork` oraz każde `turn/start` dostają jawne `serviceTier`: wybór tury, w przeciwnym razie wybór wątku, w przeciwnym razie `default`. Wartość `default` wymusza zwykłą szybkość również po wznowieniu lub forku sesji fast; puste pole tury dziedziczy wybór wątku. Worker odrzuca poziom spoza katalogu bieżącego modelu/konta. Gateway wysyła steer bez nadpisania szybkości, więc `turn/steer` dołącza wejście z ustawieniami aktywnej tury. Przy komendzie ze starszego gatewaya worker nadal rozpoznaje jawne nadpisanie i odmawia, gdy szybkość różni się od aktywnej. Boty przekazują wybór również przy starcie/wznowieniu sesji i przy każdej turze. Przed dopuszczeniem botowej tury z niestandardową szybkością świeże `model/list` procesu potwierdza poziom dla modelu i konta; brak uprawnień kończy ją błędem `SERVICE_TIER_UNAVAILABLE` bez `turn/start`. `service-tiers.test.ts` sprawdza katalog konta, brak zgadywania z `additionalSpeedTiers`, start/resume/fork, reset i steer na granicy procesu.
- **Steer:** `turn/steer` z `expectedTurnId` (Codex odmawia, gdy aktywna jest inna tura albo żadna) i `clientUserMessageId = input_id`. Codex emituje item `userMessage` z `clientId`, mapowany na `UserMessage.client_id`, i kontynuuje turę z tym wejściem (wejście przyjęte w trakcie odpowiedzi też trafia do tej tury). Tura już zakończona: `STEER_NOT_RUNNING`.
  Eksperymentalne `turn/settings/update` Codexa jest osobnym RPC do ustawień
  kolejnych kroków aktywnej tury. Adapter Canopy go nie wywołuje.
- **Wznowienie:** wątek nieznany bieżącemu procesowi jest wznawiany przez `thread/resume` z `ThreadSpec.provider_thread_id` (źródłem prawdy jest gateway).
  Worker przekazuje `excludeTurns: true` w `thread/resume` i `thread/fork`, także przy cofaniu i przywracaniu wątku.
  Parametr pomija wyłącznie zawartość `thread.turns` w odpowiedzi. Codex nadal wczytuje historię sesji,
  a przy rozwidleniu zachowuje tury do wskazanego `lastTurnId` włącznie. Worker rejestruje sesję na podstawie
  metadanych i odczytuje kolejne wpisy od końca istniejącego pliku. Czytnik JSON-RPC szuka końca wiersza
  tylko w nowym fragmencie strumienia i łączy fragmenty raz na wiersz.
- **Pominięte zakończenie w działającej sesji.** Co 5 sekund worker sprawdza przyrost rolloutu aktywnych tur. Gdy w dwóch kolejnych odczytach widzi pełny wpis `task_complete` albo `turn_aborted` dla tej samej otwartej tury, odczytuje jej wynik i brakujące itemy z historii. Po odczycie pod blokadą powiadomień sprawdza powiązanie sesji, tury i pliku z dziennikiem. Stosuje ochronę sekretów z [odzyskiwania po restarcie](durability.md), zachowuje działające procesy w tle i publikuje zapisany wynik. Spóźnione `turn/completed` nie kończy tury drugi raz. Cisza, stan `idle`, niepełna linia i wynik innej tury nie uprawniają do zakończenia ani powtórzenia polecenia.
- **Rekoncyliacja z rolloutu:** każda tura zapisuje w dzienniku workera ścieżkę rolloutu i id tury Codexa (`turn_harness`). Gdy worker przegapi koniec tury (restart, awaria app-servera), czyta rollout (`transcript.ts`): `event_msg item_completed` przez ten sam mapper co na żywo, koniec z `task_complete` (z `error`: błąd harnessu, kod z `codex_error_info`) albo `turn_aborted`. Gdy app-server kończy się sam, jego tury są rozliczane od razu (bez zapisanego końca: `failed`, `process_exit`), a następna komenda startuje nowy app-server. Przerwanie bez `turn/interrupt` od platformy jest systemowe (Codex przerywa turę także, gdy zamknie mu się wejście). Szczegóły: [durability.md](durability.md#35-rekoncyliacja-z-transkryptu-harnessu).
- **Przeniesiony rollout.** Dla kanonicznej nazwy z identyfikatorem sesji z dziennika worker szuka tej samej nazwy
  w katalogu zapisanym przez Codexa, a następnie w drugim katalogu tego samego domu. W każdym katalogu
  pierwszeństwo ma `.jsonl` przed `.jsonl.zst`. Odczyt nie podąża za dowiązaniami wewnątrz domu.
  Dekoder Zstandard stosuje zapisany offset do bajtów po dekompresji i przyjmuje do 64 MiB danych od tego offsetu.
  Nieczytelny plik rozlicza się zgodnie z regułą braku zapisu. Testy `reconcile.test.ts` sprawdzają offset,
  przeniesienie w obie strony, jednoczesną obecność obu wersji, uszkodzony plik i dowiązanie.
- **Wątek bez rolloutu:** Codex zapisuje rollout wątku dopiero z pierwszą turą, więc wątek utworzony tuż przed restartem workera i bez żadnej tury nie da się wznowić (`thread/resume` → `no rollout found for thread id …`). Worker zaczyna wtedy nowy wątek (`thread/start` z tymi samymi parametrami i narzędziami szyny), zapisuje go pod tym samym `thread_id` platformy i zgłasza `thread_ready` z `replaces_provider_thread_id` = stary id; gateway podmienia `provider_thread_id` (dozwolone tylko przed pierwszą turą). Nic nie ginie: stary wątek nie miał historii. Fork bez tury (z historią źródła) wznawia się normalnie. Potwierdzone na żywo (`threads.live.test.ts`, 2026-11-01): pusty wątek i pusty fork po restarcie, potem trzeci proces wznawia nowy wątek.
- **Przerwanie tury spoza procesu:** `InterruptTurn` dla tury, której ten proces workera nie prowadzi, kończy się `TURN_NOT_RUNNING` (sprawdza `WorkerHost`, wspólnie dla Codexa i Claude).
- **Wyścig końca z przerwaniem:** adapter sprawdza rejestr aktywnych tur, zanim wyśle `turn/interrupt`.
  Ten sam rejestr służy do obsługi steer i kierowania wywołań konektorów.
  Powiązania identyfikatorów zakończonych tur pozostają dostępne do obsługi
  spóźnionych zdarzeń. Ponowne Stop tej samej tury nie wysyła drugiego RPC. Otrzymane `turn/completed` oznacza koniec przed odczytem rolloutu i zapisem końcowych zdarzeń. Steer nadal używa wyłącznie `turn/steer`, także dla notatek zadań w tle. Odmowa RPC usuwa znacznik przerwania, aby można było ponowić Stop.
- **Uprawnienia:**

  | Tryb | Polityka zgód | Sandbox |
  |---|---|---|
  | `ASK` (i nieustawiony) | `on-request` | `read-only`, każdy zapis pyta |
  | `ACCEPT_EDITS` | `on-request` | `workspace-write` |
  | `READ_ONLY` | `never` | `read-only` |
  | `FULL_AUTO` | `never` | `workspace-write`, nigdy `danger-full-access` domyślnie |
  | `FULL_ACCESS` | `never` | `danger-full-access` (w turze `sandboxPolicy: { type: "dangerFullAccess" }`), tylko jawny wybór |

  Ta tabela obowiązuje przy `thread/start`, `thread/resume` i `thread/fork`. Każde `turn/start` ponownie przekazuje `approvalPolicy` i `sandboxPolicy` z `StartTurn.permission_mode`, bo Codex zachowuje nadpisania między turami. Zmiana trybu działa od kolejnej tury, również w już załadowanej sesji ([protocol.md](protocol.md#modele-effort-i-steer)).
  `windows-sandbox.test.ts` używa rzeczywistego app-servera i lokalnej atrapy modelu. Sprawdza odczyt Git, zmianę trybu w tej samej sesji, wznowienie po restarcie oraz zachowanie jawnej odmowy z reguł Codexa. Na Windows test wymaga `codex.exe` w `PATH`.

- **Treść zgód:** karta zgody pokazuje faktyczną treść żądania Codexa w istniejącym kontrakcie `requestJson` (`command`, `reason`, `permissions`). Worker składa `reason` z powodu, rodzaju akcji, katalogu roboczego, środowiska, katalogu z dodatkowym zapisem, kontekstu sieci i dodatkowych uprawnień, więc użytkownik widzi je także, gdy oś czasu ma już komendę lub diff. Zgoda na `item/permissions/requestApproval` przyznaje dokładnie żądane uprawnienia; anulowanie lub odmowa daje pusty zestaw, a zakres sesji tylko po jawnej zgodzie.
- **Żądania serwera:** zgody na komendy i zmiany plików, uprawnienia, pytania i elicitation idą do brokera interakcji, a `item/tool/call` (narzędzia szyny) do gateway. Inne żądania kończą się błędem JSON-RPC.

**Fork od tury** ([threads.md](threads.md#fork-od-tury-fork-from-here)): `thread/fork { threadId: źródło, lastTurnId: provider_turn_ref tury }` (codex-cli 0.164, schemat v2 `ThreadForkParams.lastTurnId`: tury po niej są pominięte; nie z tury w toku, a tury nieudane i przerwane są dozwolone). `thread/rollback` nie jest potrzebny. Bez `after_provider_turn_ref` przy podanej turze worker odmawia (`FORK_POINT_UNKNOWN`) zamiast forkować całą historię. Na żywo: `fork-from-turn.live.test.ts` (trzy tury, fork od drugiej pamięta drugą jako ostatnią).

Po użyciu [sekretu projektu](#sekrety-projektu) worker tworzy fork z wiadomości Canopy.
Gdy Codex odrzuci `thread/fork` z powodu zarchiwizowanej sesji źródłowej,
worker przywraca jej rollout przez `thread/unarchive` i raz ponawia żądanie
z tym samym `lastTurnId`. Dotyczy też cofania historii opartego na `thread/fork`.
Przywrócenie rolloutu nie ładuje wątku źródłowego ani nie uruchamia jego tur.

## Kompresja historii na dysku

**Odłożone:** automatyczna kompresja plików sesji przez Canopy. Eksperymentalne
`rollout/compress` w Codexie 0.171.0 uruchamia w tle przegląd obu katalogów,
`sessions` i `archived_sessions`, w całym `CODEX_HOME`. RPC potwierdza zlecenie
przed końcem operacji. Zapisem `.jsonl.zst` dla plików starszych niż siedem dni
i koordynacją z natywnymi writerami zarządza Codex. Włączenie wymaga zgodności
wszystkich czytników, także importu, naprawy i cofania kopii, trwałego usuwania oraz
starszych CLI po zmianie wersji. Obsługa tego formatu w workerze obejmuje odczyt
podczas rekoncyliacji. [RPC Codexa](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/app-server/src/request_processors/rollout.rs),
[implementacja kompresji](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/rollout/src/compression.rs).

`thread_history_1.sqlite` przechowuje stronicowaną historię Codexa. W wersji 0.171.0
mechanizm odzyskiwania wolnych stron dostawcy pomija tę bazę. Canopy nie otwiera jej
do konserwacji ani nie wykonuje na niej `VACUUM`.
[Konfiguracja baz Codexa](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/state/src/sqlite.rs).

## Mapowanie zdarzeń

`CodexEventMapper` (jeden na wątek) zamienia każde powiadomienie wątku na co najmniej jedno zdarzenie `ThreadEvent` z `raw_json`. Bez mapowania zdarzenie nie ma ciała, ale nie ginie. Testy odtwarzają nagrane strumienie z fixture'ów (`fixtures/*.jsonl`, bez ścieżek lokalnych i metadanych moderacji) i przepuszczają wynik przez tę samą projekcję co gateway i UI (`reduceItem`).

| Codex | Zdarzenie platformy |
|---|---|
| `turn/started` | `turn_started` (`provider_turn_ref`, `origin`: komenda platformy albo tura dostawcy, np. kontynuacja celu) |
| `turn/completed` | `turn_finished` (wynik, powód błędu, ostatnie zużycie tokenów) |
| `thread/status/changed` | `activity` (`active` → running, z flagami → waiting_input, `systemError` → failed) |
| `item/started` / `item/completed` | `item_started` / `item_completed` z itemem: wiadomość (z `phase`: komentarz / odpowiedź końcowa), rozumowanie, komenda, zmiana plików, MCP, narzędzie dynamiczne (narzędzia szyny → `agent_bus_call`), wyszukiwanie, plan, obraz, kompaktowanie, subagent; reszta → `provider_item` |
| `item/agentMessage/delta`, `item/reasoning/*Delta`, `item/commandExecution/outputDelta` | `item_delta` (`text`, `summary`, `output`) |
| `turn/plan/updated` | item `plan:<turn>` z krokami (każda aktualizacja zastępuje stan) |
| `thread/tokenUsage/updated` | `usage_updated`: przyrost zużycia sesji przypisany do bieżącej tury; kontekst osobno z `last` |
| `rawResponse/completed` | per-response tokeny scalane bez podwójnego naliczania; `usageMetadata.amount` jest kosztem odpowiedzi w USD, z rozróżnieniem zera i braku kwoty |
| `error` | Ponawiane połączenie strumienia (`willRetry` i kod `responseStreamDisconnected` lub `responseStreamConnectionFailed`) trafia tylko do `raw_json`. Pozostałe zdarzenia tworzą `notice` z poziomem `warning` przy ponowieniu lub `error`. |
| `thread/goal/updated` / `cleared` | `goal_state` (status, `objective`, `tokensUsed`, `timeUsedSeconds`, `tokenBudget`; `cleared`) |
| `commandExecution` z `processId` w toku przy `turn/completed` | item `background_task` `bg:<id>` (`kind = PROCESS`, `task_id = processId`) tuż przed `turn_finished`; dalsze `outputDelta` i `item/completed` (kod wyjścia, zatrzymanie) trafiają do niego, bez `turn_id` |
| rollout: `custom_tool_call` `exec` + `custom_tool_call_output`, `function_call` `wait` | item `tool_call` (komórka trybu kodu: skrypt i pełny wynik), patrz [Tryb kodu](#tryb-kodu-code-mode) |
| rollout: `function_call` `exec_command` bez itemu Codexa | `command_execution` złożony z wywołania i wyniku (kod wyjścia, output), na końcu tury |
| hooki, `readState`, metadane moderacji, diff tury, ... | zdarzenie bez ciała, tylko `raw_json` |

`error` nigdy nie kończy tury, również przy `willRetry = false`: dalsze itemy
pozostają w tej samej turze, a wynik określa dopiero `turn/completed.status`.
Diagnostyka z pustym `turnId` dostaje ID ostatniej rozpoczętej tury tego mappera,
także tuż po jej końcu; jawne ID starej tury pozostaje nadrzędne. Powiązanie jest
zapisywane w journalu i gatewayu, więc nie zależy od aktualnego stanu interfejsu.
`systemError`/`idle` w aktywności nie zeruje działającej tury gatewaya. Późny
koniec starej tury nie zmienia statusu nowszej. `provider-errors.test.ts`
odtwarza skryptowane sekwencje app-servera, a `provider-error-turns.test.ts`
sprawdza ich ingest przez gRPC, snapshot/live, pobudkę po `worker_shutdown`
i położenie stopki starej tury przed działającym foldem. To sekwencje regresji,
nie nagranie incydentu. Transport proxy: [proxies.md](proxies.md#codex-przerwanie-odpowiedzi-przez-proxy).
`codex-provider-warnings.test.ts` sprawdza prawdziwy WorkerHost i łącze gRPC ze
skryptowanym app-serverem: koniec zadania w tle dostarcza jeden platformowy steer
bez Stop, trzy błędy proxy bez ID zachowują turę, a poprawny koniec daje jedno
ostrzeżenie po live sync i ponownym odczycie. Spóźnione Stop i steer nie dochodzą
do app-servera. Nie odtwarza to połączenia upstream ani konkretnego urządzenia.

### Rozliczanie zużycia

`Usage.scope=TURN` oznacza narastający snapshot jednej tury platformy i jednego
modelu, a nie przyrost do bezwarunkowego dodania. `inputTokens` zawiera tokeny
cache read/write; `reasoningOutputTokens` jest podzbiorem `outputTokens`.
Nie dodajemy rozumowania ponownie do outputu. `reportedCostUsd` jest opcjonalną
kwotą przekazaną przez dostawcę; znane zero pozostaje zerem, brak kwoty jest
nieznanym zgłoszonym kosztem. Osobny szacunek `estimatedCostUsd` korzysta z cennika OpenAI opisanego niżej.

`thread/tokenUsage/updated.total` jest licznikiem sesji. Adapter odejmuje poprzedni
snapshot; przy pierwszej obserwacji bez bazowego licznika przyjmuje wyłącznie
`last`, a historyczne powiadomienie po resume/fork służy tylko jako baza.
Późne liczniki wcześniejszej tury nie zmieniają bazy trwającej tury. Dzięki temu
odziedziczona historia i fork nie zwiększają zużycia. Rekoncyliacja rolloutu
stosuje tę samą zasadę i zachowuje reasoning jako podzbiór outputu.
Odzyskane snapshoty są niezależne od zapisanego zakończenia tury i trafiają do
dziennika przed jej zamknięciem. Model musi być udowodniony w źródle; sam
`turn_context.model` jest żądanym modelem, a model-less `token_count` nie pozwala
przypisać sumy po reroute. Taki niejednoznaczny pomiar nie tworzy drugiego
licznika pod żądanym modelem. Niejednoznacznego zużycia po awarii nie szacujemy.

Nowe wątki włączają `experimentalRawEvents`. Każde `rawResponse/completed`
dostarcza tokeny jednej odpowiedzi i ewentualne `usageMetadata.amount`; adapter
deduplikuje `responseId`. Liczniki raw i sesyjne opisują te same wywołania,
więc nie są do siebie dodawane. Model pochodzi z konfiguracji tury oraz
`model/rerouted`; zmiana modelu zachowuje osobne snapshoty.
`usageMetadata.amount` jest dziesiętną kwotą USD jednej odpowiedzi. Adapter sumuje
te kwoty per tura/model, bez przeliczania według szybkości. Jawne `"0"` oznacza
znany zerowy koszt; null, brak, kwota ujemna lub niepoprawna pozostają nieznane.
`reportedCostUsd` jest dostępny, gdy wszystkie odpowiedzi mają poprawne kwoty,
a liczniki sesyjne nie wskazują dodatkowego zużycia poza odpowiedziami raw.
Opóźnione metadane raw mogą uzupełnić wycenę; odtworzenie tej samej odpowiedzi
nie dodaje kosztu ponownie.
Natywne raw itemy pozostają w historii, ale ich normalizacja nie dubluje
itemów odczytanych z rolloutu.

`thread/resume` i `thread/fork` nie udostępniają przełącznika raw, więc po
zimnym wznowieniu/forku tokeny nadal są rozliczane z liczników sesji, a zgłoszony koszt
pozostaje nieznany bez raportów `usageMetadata.amount`. Pojedyncze udowodnione
odpowiedzi mogą otrzymać osobny szacunek API opisany niżej. Snapshoty
napływają w trakcie pracy także dla tur później przerwanych lub błędnych;
niezgłoszonego zużycia po awarii nie szacujemy. Tury ukrytych botów emitują
te same snapshoty, a izolowane `GenerateText` przekazuje je do workera przez
callback rozliczeń.

Każdy snapshot ma `requestedServiceTier`: zaakceptowany wybór przechwycony
przy wysłaniu tury, zachowany także po zmianie ustawień wątku. Wartości natywne
(np. `priority`) pozostają bez zmian; `GenerateText` jawnie żąda `default`.
To atrybucja żądanej szybkości, nie dowód rzeczywistego poziomu rozliczeń.
Odzyskiwanie nie zgaduje tego pola z bieżących ustawień; brakujące dane może
uzupełnić tylko trwały zapis pierwotnej tury.

## Rozmowy głosowe

Poniższy przebieg dotyczy wątków i prywatnych rozmów. Dla Discorda obowiązują
[odrębne zasady izolacji](bots-harness.md#rozmowa-głosowa) i
[sygnalizacji](protocol.md#połączenia-głosowe-codexa). Worker wyłącza
`flushTranscriptTailOnSessionEnd`. Zmiany kontekstu wysyła po odpowiedzi SDP
jako `session.context.append` przez CLI. Oczekując na wysłanie, przechowuje tylko
ostatnią aktualizację. Dane uczestników nie uprawniają do wywołania narzędzi.

[Przewodnik po app-serverze](https://developers.openai.com/codex/app-server/) opisuje sesje i tury.
Rozmowa korzysta z eksperymentalnego [protokołu Realtime](https://github.com/openai/codex/blob/rust-v0.177.1/codex-rs/app-server-protocol/src/protocol/v2/realtime.rs)
i [obsługi WebRTC oraz delegowania zadań](https://github.com/openai/codex/blob/rust-v0.177.1/codex-rs/app-server/tests/suite/v2/realtime_conversation.rs).
Worker wymaga Codex CLI od 0.164.0. Dostęp zależy od konta i usługi obsługującej Realtime.
Obsługa plików audio przez model tekstowy nie przesądza o dostępności rozmów.

Worker jawnie wybiera `version: "v3"` w `thread/realtime/start`.
[Codex](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/core/src/realtime_conversation.rs)
wysyła wtedy `OpenAI-Alpha: quicksilver=v2` przy tworzeniu rozmowy i otwieraniu WebSocketu.
Pominięcie wersji przy WebRTC wybiera V1, a Realtime V2 nie obsługuje tego transportu.
Canopy udostępnia dziewięć głosów z listy `voices.v3` zwracanej przez
`thread/realtime/listVoices`. Klient zapamiętuje wybór lokalnie na urządzeniu
i wysyła go przy starcie każdej zgodnej sesji. Worker stosuje go tylko w tej sesji.
Ustawienia konta pozostają bez zmian. **Default** pomija wybór głosu.
Przy nieznanej wersji CLI oraz od wersji 0.174 klient pomija wybór bez kasowania preferencji.

- W Codex CLI od 0.164 do 0.173 worker podaje `voice` w [żądaniu startu](https://github.com/openai/codex/blob/rust-v0.173.0/codex-rs/app-server-protocol/src/protocol/v2/realtime.rs).
- Od [0.174](https://github.com/openai/codex/blob/rust-v0.174.0/codex-rs/app-server-protocol/src/protocol/v2/realtime.rs)
  app-server nie przyjmuje tego pola. Worker uruchamia rozmowę z głosem domyślnym.
  Klient nie wysyła `session.update` przez kanał danych WebRTC. W Realtime V3
  próba zmiany głosu po starcie kończy rozmowę błędem `immutable_field_update`.

1. Worker może dołączyć rozmowę do trwającej tury bez wywołania `thread/resume`.
   Sprawdza przypisanie sesji, instancję, katalog roboczy i zweryfikowane uprawnienia.
   Jeśli tura ma inny tryb uprawnień niż wątek, worker odmawia połączenia.
   Przy bezczynnym wątku odświeża ustawienia otwartej sesji, bo poprzednia tura
   mogła używać innych uprawnień. Sprawdza politykę zatwierdzania i piaskownicę
   zwróconą przez Codexa lub zweryfikowany profil piaskownicy.
2. Worker przekazuje ofertę klienta przez `thread/realtime/start` z `outputModality: "audio"`
   i transportem `webrtc`. Odpowiedź `thread/realtime/sdp` wraca do klienta.
   WebRTC przenosi dźwięk bezpośrednio między klientem i usługą. App-server wybiera model
   głosowy i utrzymuje osobne połączenie WebSocket do obsługi rozmowy.
   Dla CLIProxyAPI worker ustawia oba [adresy Realtime](https://github.com/openai/codex/blob/rust-v0.177.1/codex-rs/core/src/realtime_conversation.rs)
   na bazę API tej instancji. Pośrednik musi obsłużyć `POST /v1/live` i WebSocket
   `/v1/live/{call_id}` oraz przekazać nagłówek `OpenAI-Alpha` na obu trasach.
   Sama obsługa `/v1/responses` nie potwierdza zgodności z trybem głosowym.
   Odpowiedź SDP może nadejść przed otwarciem WebSocketu. Jeśli potem
   `thread/realtime/error` zgłasza HTTP 504 przy uzgadnianiu tego połączenia,
   worker [sygnalizuje przekroczenie czasu](protocol.md#połączenia-głosowe-codexa).
   Nie przekazuje treści błędu dostawcy ani nie wznawia rozmowy.
3. Worker ustawia `includeStartupContext: false`, bo [automatyczny kontekst Codexa](https://github.com/openai/codex/blob/rust-v0.177.1/codex-rs/core/src/realtime_context.rs)
   może obejmować inne lokalne sesje i pliki. Model głosowy otrzymuje instrukcję,
   żeby zlecać pracę i pytania o historię agentowi w bieżącym wątku.
   Codex sam uruchamia te tury. W wątku Canopy widać ich narzędzia, pytania o zgodę i wyniki.
   [Bot](bots-harness.md#rozmowa-głosowa) korzysta z własnej izolowanej sesji.
4. Zdarzenia `thread/realtime/transcript/done` tworzą w historii osobne wypowiedzi
   użytkownika i asystenta. Worker oznacza wypowiedzi użytkownika polem
   `UserMessage.voice_transcript`, żeby gateway mógł nadać tytuł i nazwę
   gałęzi także bez delegowania zadania. Gdy Codex przekazuje polecenie głosowe do już trwającej
   tury tekstowej, worker pomija techniczne echo `<realtime_delegation>` bez identyfikatora
   wiadomości klienta. Canopy nie nagrywa rozmowy. Worker pomija surowe zdarzenia
   Realtime w dzienniku. Przy rozłączeniu wywołuje `thread/realtime/stop` i czeka do 4 s
   na `thread/realtime/closed`. Opcja `flushTranscriptTailOnSessionEnd` pozwala Codexowi
   dopisać końcówkę rozmowy. Po braku potwierdzenia zamknięcia ponowne połączenie
   z tym samym identyfikatorem sesji wymaga nowego procesu app-servera.

Tekstowe aktualizacje wątku, w tym powiadomienia o konfliktach i wynikach CI,
trafiają do kontekstu Realtime przez `thread/realtime/appendText`. Nie żądają
wypowiedzi ani nie otwierają nowego połączenia. W trakcie pracy agent dostaje
też wiadomość przez `turn/steer`. Worker przekazuje ją do rozmowy po potwierdzeniu
odbioru przez Codexa. Jeśli aktualizacja wymaga osobnej tury, np. ma załączniki,
czeka na koniec połączenia.

Pytania dla użytkownika z `ask_user` i `request_user_input` trafiają pojedynczo
do sesji wątku przez `thread/realtime/appendSpeech`, żeby model mógł je
wypowiedzieć. Gateway dopasowuje odpowiedź tylko do bieżącego pytania.
Zestawy z polami poufnymi, zgody i formularze MCP pozostają w interfejsie.

[Obsługa w interfejsie](ui-api.md#tryb-głosowy) · [Sygnalizacja i czas życia połączenia](protocol.md#połączenia-głosowe-codexa)

## Załączniki i obrazy

- Pliki leżą poza repozytorium (`<data_dir>/attachments/...`); sandbox Codexa (`read-only`, `workspace-write`) czyta cały dysk, więc nic nie trzeba dodawać.
- `view_image` platformy: narzędzie dynamiczne `canopy` › `view_image` ([agent-bus.md](agent-bus.md#view_image)); item `dynamicToolCall` z tą przestrzenią nazw → item `image` (`source = view_image`), podgląd z `contentItems[].inputImage`.
- Wbudowane `view_image` Codexa → item `imageView` → `image` (`source = native`), podgląd z pliku (`path`). Wygenerowane obrazy (`imageGeneration`, `savedPath`) → `source = generated`.
- Obrazy w wynikach narzędzi MCP (`result.content[].type = image`) → `ToolCall.images`.
- Tryb kodu: `custom_tool_call_output` i wynik `wait` (`function_call_output`)
  z `output[].input_image.image_url` → `ToolCall.images`, powiązanie przez `call_id`.
  Dokładne bajty PNG/JPEG/WebP/GIF do 8 MiB trafiają do blobu przed journalem;
  dopiero po wzbogaceniu itemu `raw_json` zastępuje inline URI obiektem
  `{canopyBlob: {sha256, sizeBytes, mimeType}, dataUrlPrefix}`. Szczegóły audytu,
  fallbacku i ochrony plików przed sprzątaniem: [transcript.md](transcript.md#obrazy).
- Worker sprawdza `inputModalities` w stronicowanym `model/list` instancji.
  Przy każdej turze, także po wznowieniu, liczy się wybrany model. Dalsze
  wiadomości w `turn/steer` i wyniki narzędzi korzystają z możliwości aktywnej
  tury. Adapter uwzględnia też `thread/settings/updated` i `model/rerouted`.
  Brak danych o obsłudze audio wyłącza wysyłkę dźwięku.
- Przy `image` i `supports_image_detail_original: true` dla tego samego modelu
  w rozpoznanym `models_cache.json` worker dodaje `detail: "original"` do
  `localImage` (załączniki w tekście i wzmianki o plikach). W pozostałych
  przypadkach szczegółowość wybiera Codex. CLI 0.177.3 pomija tę flagę w
  `model/list`.
- Przy `audio` worker przekazuje jako `localAudio` pliki do 2 MiB każdy
  (`.wav`, `.mp3`, `.m4a`, `.ogg`, `.webm` z typem audio). Przy ogólnym
  typie MIME sprawdza też nazwę. To limit rozmiaru pliku, a długość nagrania
  i koszt jego przetworzenia zależą od kodeka. Pozostałe pliki można odczytać
  ze ścieżek w notatce o załącznikach.
- Za znacznikiem `[Attachment N: nazwa]` adapter wstawia obraz lub dźwięk.
  Nagrania bez znacznika trafiają na koniec wejścia. Echo `userMessage`
  zachowuje wysłany tekst i zakresy wzmianek
  ([protocol.md](protocol.md#załączniki-w-tekście)).
  Sam koniec tury, utrata odpowiedzi RPC i nieudany zapis do dziennika
  pozostawiają treść do obsługi opóźnionego echa. Po udanym zapisie adapter
  zachowuje identyfikator wejścia do zwolnienia sesji. Powtórzone echo trafia
  do surowej historii bez nadpisywania zapisanego tekstu i zakresów wzmianek.
- Worker udostępnia `media_info`, `listen_audio` i `view_video` przez prywatny
  MCP `canopy_connectors` przy tworzeniu, wznowieniu i forku wątku. Przed turą
  sprawdza ich obecność w katalogu Codexa. Jeśli sesja zachowała wcześniejsze
  narzędzia dynamiczne `canopy`, model widzi obie wersje i worker obsługuje
  obie. Opisy narzędzi zalecają krótkie fragmenty i unikanie powtórzeń, bo
  model może otrzymać także dźwięk z wcześniejszych wywołań.
  Opis `listen_audio` w MCP zaleca bezpośredni odsłuch, zgłoszenie
  problemów z odczytem i transkrypcję tylko na życzenie użytkownika.
- Dłuższe nagrania, w tym załączniki Opus, model może odsłuchać bez transkrypcji
  w odcinkach do 60 s. [Odczyt nagrań](agent-bus.md#odczyt-nagrań) wymaga FFmpeg
  i ffprobe na workerze. Plik spoza katalogu pracy trzeba dołączyć do wątku.
  Bez obsługi audio model dostaje same klatki filmu, a `listen_audio` zwraca
  informację o ograniczeniu.
- W trybie kodu model przekazuje bloki MCP z `result.content` do `audio(block)`
  i `image(block)` według typu. W rolloucie Codex zapisuje bloki `input_audio`
  z `audio_url` lub `file_id`.
  Tekst wyniku zawiera znacznik zamiast danych nagrania.
- Limit łącznego wejścia audio obejmuje też nagrania z historii sesji.
  Po błędzie `The combined audio input is too large` samo wznowienie tej
  sesji może ponownie wysłać te same nagrania nawet przy wiadomości tekstowej.
  Gateway rozpoznaje ten komunikat w końcowym błędzie tury Codexa. Sam kod
  `badRequest` nie wystarcza do zmiany sesji.

## Wzmianki

- **Katalog** (`codex/catalog.ts`, `ListMentionCatalog`): `skills/list { cwds: [folder wątku], forceReload }` → skille (`enabled`; `interface.displayName`, `shortDescription`, `iconSmall` jako data URI do 24 KB, `brandColor`; zakres `repo` jako `project`), `plugin/list` → zainstalowane i włączone pluginy (`plugin://<id>`), `app/list` → dostępne i włączone aplikacje (`app://<id>`), tylko gdy worker włączył konektory. Komend Codex nie ma (jego `/komendy` to TUI).
- Odczyt skilli korzysta z limitu czasu całego zapytania gatewaya. Worker czyta
  pluginy i aplikacje równolegle. Gdy po 2 s dalej czeka na wynik,
  podaje skille i ewentualne wcześniejsze wyniki. Dokończenie odczytu ma limit
  35 s i działa w zakresie procesu danej instancji. Równoczesne odczyty
  współdzielą odpytywanie o pluginy dla folderu i o aplikacje dla instancji.
  Spóźniona odpowiedź może uzupełnić kolejny odczyt z workera.
- **Wejście** (`codex/input.ts`): tekst z `text_elements` (zakres bajtów UTF-8 + znacznik, jak zapisuje je kompozytor Codexa), itemy `skill`, `mention` i `localImage` (wspomniany plik obrazu). Plik zostaje jako `@ścieżka` w tekście.
- **Skille użytkownika:** proces platformowy zachowuje `HOME` i konfigurację narzędzi shella. Przy starcie app-servera worker wyłącza znalezione `~/.agents/skills/**/SKILL.md` przez natywne `skills.config` z selektorami ścieżek. Zachowuje skille biblioteki w izolowanym `$CODEX_HOME/skills`, skille projektu i własne skille systemowe w `$CODEX_HOME/skills/.system`; katalog pokazuje ich źródło. CLI 0.164.0 nadal odkrywa skille, gdy rozszerzenie ich wymaga, mimo `features.skip_host_skill_discovery=true`, więc ta flaga nie wystarcza. Lista wyłączeń jest snapshotem przy starcie procesu; po dodaniu skilli urządzenia trzeba zrestartować app-server (worker).

## Izolacja sesji przeglądarki

Przy tworzeniu [delegacji Browser](bots.md#zakres-izolacji) i przed każdą
turą worker sprawdza konfigurację uruchomionego procesu przez `config/read`.
Wymaga m.in. wyłączonych narzędzi lokalnych, hooków, wyszukiwania w sieci
i instrukcji projektu oraz braku dodatkowych serwerów MCP. Porównuje plik
`bot-model.json` z katalogiem wygenerowanym dla tej sesji. `model/list`
ma zwrócić tylko wybrany model, bez trybu wieloagentowego.

Lista MCP pomija narzędzia wbudowane w CLI. Dlatego przed utworzeniem
lub wznowieniem sesji, jeszcze przed przekazaniem loginu natywnego, worker
otwiera w tym samym procesie tymczasowy wątek z wybranym modelem i tymi
samymi serwerami MCP. Jako dostawcę wskazuje jednorazowy lokalny serwer
HTTP. Dopiero po potwierdzeniu przez Codexa tego dostawcy, trybu tymczasowego
i ograniczeń sesji worker wysyła stały tekst próbny. Serwer sprawdza narzędzia
w żądaniu Responses i zwraca pustą odpowiedź. Próba nie wymaga wywołania
modelu ani treści rozmowy. Sprawdza zachowanie CLI przy otwieraniu sesji.
Rzeczywiste żądania do dostawcy omijają serwer próbny.

W obu wątkach Codex musi potwierdzić model, dostawcę, prywatny katalog
roboczy, brak zewnętrznych źródeł instrukcji, tryb tylko do odczytu bez
sieci i `approvalPolicy: never`. Przed każdą właściwą turą worker sprawdza
przez `mcpServerStatus/list` oba połączenia, listy narzędzi i brak zasobów
oraz szablonów. Dopuszcza tylko wybrane funkcje Browser, `ask_user`
i `message_delegating_bot`. Codex może też pokazać trzy standardowe funkcje
obsługi zasobów MCP. Brak potwierdzenia zatrzymuje zadanie bez przejścia
do zwykłego wątku.

## Sekrety projektu

Status (2026-12-15, testy adaptera). W [teście ciągłości sesji](../apps/worker/src/providers/codex/connections.test.ts)
worker dwukrotnie zapisuje w dzienniku znacznik logowania w przeglądarce.
Test sprawdza kolejność wcześniejszych ustaleń i korekty w żądaniu do lokalnej
atrapy modelu oraz dalsze odpowiedzi w pliku pierwotnej sesji po restartach
adaptera. Uruchamia ten sam scenariusz osobno dla profilu natywnego i proxy.
Nie wypełnia formularza w przeglądarce. Zmiana dostawcy modelu jest osobną
operacją. Codex 0.177.4 może odrzucić bezpośrednie `thread/resume` z innym
`modelProvider`, również w rozmowie bez sekretów.

Status (2026-12-09, kod źródłowy). Komunikat odmowy dotyczy dostępu do pliku
sekretu. Przy logowaniu w Agent Browser worker używa przydziału w pamięci
po sprawdzeniu zgody i originu. Tura po takim logowaniu zachowuje identyfikator
sesji Codexa i poprzednie odpowiedzi, także po restarcie workera. Dotyczy to obu
profili Codexa. [Loginy projektu](secrets.md#loginy-projektu)

Status (2026-12-14, kod źródłowy). Po przydziale pliku sekretu kolejne tury
korzystają z tej samej sesji Codexa. Dotyczy to również starszych wątków,
w których brak wzorców maskowania blokował wznowienie.

Codex może udostępnić plik sekretu projektu w wątku z włączoną szyną agentów.
Obsługiwane są sesje CLIProxyAPI oraz sesje natywne z kluczem API
lub logowaniem ChatGPT. Sam numer wydania CLI nie decyduje o dostępie do pliku.
Mechanizm wymaga lokalnego `curl` (systemowego `curl.exe` na Windows),
synchronicznych hooków i bezpośredniego połączenia z loopbackiem.
Chroniona sesja profilu WebSocket przechodzi na HTTP/SSE po odpowiedzi 426
z listenera. Pliki projektu są niedostępne między innymi przy niestandardowym
profilu sandboxa i przy włączonych natywnych subagentach Codexa.
Subagent Canopy uruchomiony przez `spawn_thread` ma własną sesję i może
poprosić o osobny przydział. Zwykłe tury i jednorazowe pliki wątku mają
odrębne zasady dostępu.

Testy adaptera z rzeczywistym CLI sprawdzają CLIProxyAPI
oraz oba warianty natywnego logowania z lokalną atrapą modelu. Obejmują odczyt
i usunięcie pliku, maskowanie wyników oraz zachowanie identyfikatora i kontekstu
sesji w następnej turze.

Worker dodaje wyłącznie w ustawieniach danej sesji dwa hooki z jawnie
przypiętymi odciskami. Do wydania pliku potrzebne są potwierdzenie wykonania
`SessionStart` w tej sesji oraz przejście żądania Responses przez prywatny
listener na loopbackie w bieżącej turze. Przy zdarzeniu `turn/started` worker
zeruje gotowość filtra, zachowując wzorce maskowania i identyfikator sesji.
Listener przy każdym żądaniu `responses` porównuje nagłówek `thread-id`
z identyfikatorem sesji Codexa i sprawdza model oraz format listy `input`.
Przy niezgodności zatrzymuje żądanie przed wysłaniem do dostawcy.
Worker porównuje także `turn_id` z nagłówka `x-codex-turn-metadata`
z identyfikatorem tury podanym przez app-server. Żądanie bez identyfikatora
lub spóźnione żądanie poprzedniej tury nie otwiera dostępu do pliku.

`PostToolUse` zastępuje ukończony wynik przez
`decision: block` z zamaskowaną treścią. Codex pomija ten hook dla części
wyników podczas działania `exec_command` i `write_stdin` oraz dla pewnych
błędów. Listener dlatego sprawdza także żądania do modelu, w tym wyniki
trybu kodu, i przepuszcza rozpoznane żądania JSON inferencji.
W profilu natywnym listener obsługuje również odczyt katalogu modeli.
Worker potwierdza trasę na podstawie konfiguracji, polityk i stanu konta
z app-servera. Przy domyślnym adresie API rozpoznaje starszy sposób wyboru
adresu sprzed CLI 0.172.0. Dla nowszych i nierozpoznanych wersji uwzględnia
prefiks klucza FedRAMP. Dla logowania ChatGPT sprawdza też identyfikator konta
w przekazywanym żądaniu. Zmiana konta unieważnia dotychczasową trasę
przed następnym użyciem. Ruch związany z logowaniem biegnie poza listenerem.

Codex zapisuje część natywnych wyników w lokalnym rolloucie przed redakcją
żądań do modelu. Worker zapisuje marker tury z rodzajem przydziału przed
udostępnieniem wartości. Przydział plikowy ma pierwszeństwo, gdy w tej samej
turze nastąpi też logowanie w przeglądarce. Worker rejestruje wzorce
maskowania przed zapisaniem pliku. Zachowuje je w pamięci ochrony danej sesji
i maskuje też ponownie wysyłaną historię. Plik i dostęp do niego wygasają według
reguł przydziału.

Po utracie wzorców worker wywołuje `thread/resume` z dotychczasowym
identyfikatorem. Nie tworzy nowej sesji ani streszczenia rozmowy. Próbuje
przywrócić filtr żądań także po usunięciu sekretu z projektu i gdy nie może
zainstalować hooków do nowych przydziałów. Zmiana konta wymaga ponownego
potwierdzenia trasy. Wzorce dostępne w pamięci przechodzą na nową trasę
tylko w obrębie tej samej sesji i wątku.

Dla wyników `function_call_output` i `custom_tool_call_output` w polu `input`
worker zapisuje w lokalnym dzienniku skrót identyfikatora wywołania, skrót
zamaskowanego wyniku i pozycje zamian. Zapis obejmuje do 1024 wyników na
sesję, bez wartości sekretu i treści wyników. Po utracie wzorców filtr
odtwarza zamiany i sprawdza skrót. W razie braku wpisu lub niezgodności
przekazuje modelowi `[REDACTED]` w miejscu wyniku. Rozpoznaje bieżące
wywołania po identyfikatorach ze strumienia Responses. Nie zmienia rolloutu.

Gdy trasa modelu nie obsługuje filtra, zwykła tura nadal wznawia sesję.
Wtedy surowe wyniki z rolloutu mogą trafić do modelu, jeśli program
wypisał sekret. Nowy plik sekretu nadal wymaga potwierdzenia hooka
i filtra żądań. Podczas odzyskiwania przerwanej tury z natywnego zapisu
worker pomija surowe wyniki także w późniejszych turach tej sesji.
Markery obu rodzajów nadal blokują użycie surowej historii przy rewindzie,
transferze wątku i przygotowaniu sesji dla innego profilu. Rewind do pustej sesji jest dostępny.

Jeżeli dziennik workera wskazuje użycie loginu lub pliku sekretu projektu
w sesji źródłowej, worker tworzy nową sesję przez `thread/start`. Dotyczy to
również forka do tury sprzed przydziału. Worker nie otwiera rolloutu źródła.
Przed ogłoszeniem `thread_ready` zapisuje w nowej sesji przez `thread/inject_items`
wiadomości z `ForkSpec.prior_context`, dodatkowo maskując znane wartości źródła.
Osobna instrukcja oznacza cytat jako dane historyczne. Dawne zgody nie uprawniają
do nowych działań. Fork nie dziedziczy plików sekretów ani przydziałów.
Bez znacznika worker nadal używa `thread/fork` z wybraną granicą tury.

## Tryb kodu (code mode)

**Czym jest:** zamiast osobnych narzędzi model dostaje jedno narzędzie `exec` (custom tool), któremu podaje skrypt JavaScript. Skrypt działa w izolacie V8 i woła narzędzia Codexa przez `tools.*` (`tools.exec_command`, `tools.apply_patch`, MCP, ...), także równolegle. Wynik skryptu (`text(...)`, `notify(...)`) wraca do modelu jako `custom_tool_call_output`. Długi skrypt może oddać sterowanie (`Script running with cell ID ...`), a model wraca do niego narzędziem `wait`.

**Kto go włącza:** model, nie flagi. W katalogu modeli Codexa 0.164.0 (`codex debug models`) każdy aktualny model (`gpt-6.1-sol`, `gpt-6-*`, `gpt-5.6-*`) ma `"tool_mode": "code_mode_only"`. Wyjątek to `gpt-5.5` (`tool_mode: null`). Dlatego `codex features list` pokazuje `code_mode false`, a model i tak używa trybu kodu.

**Brakujące itemy komend:** użytkownik prosi o `ping 8.8.8.8`, `ls -lah` i `git status` w `workspace-write`; UI pokazuje tylko `ls` i `git status`. Przyczyny są dwie:

1. **App-server nie ma itemu dla komórki `exec`.** W protokole v2 (`ThreadItem`) nie ma typu dla custom tool call. Zagnieżdżone komendy przychodzą jako `commandExecution` (źródło `unifiedExecStartup`), ale skrypt i jego łączny wynik nie trafiają w żadne powiadomienie.
2. **Codex gubi item komendy, której wynik wygląda jak odmowa sandboxa.** To błąd Codexa, niezależny od trybu kodu. W trybie bezpośrednim (katalog bez `tool_mode`, jedno `exec_command` na komendę) `false`, `ls /brak`, `sh -c "exit 3"` i `nonexistent-cmd` (127) mają item. `ping` (`socket: Operation not permitted`, kod 2) i nawet `echo "Operation not permitted" >&2; exit 1` nie mają ani `item/started`, ani `item/completed`, także w rolloucie i w `turn/completed.items`. Model dostaje pełny wynik, transkrypt nic.

**Rozważone i odrzucone:**
- `features.code_mode_host=false`: model dalej dostaje `exec`, ale każde wywołanie kończy się `code-mode host is disabled`, więc agent nie może uruchomić żadnej komendy.
- Wyłączenie trybu kodu podmienionym katalogiem (`model_catalog_json` z `tool_mode` usuniętym): działa, ale zamraża katalog modeli, idzie wbrew temu, do czego model jest trenowany (Codex ostrzega o gorszej jakości), a luka nr 2 zostaje.
- `thread/start { experimentalRawEvents: true }` (powiadomienia `rawResponseItem/completed`): mają komórkę i wywołania, ale tylko w wątku utworzonym w tym procesie. Po `thread/fork` i po `thread/resume` w nowym procesie surowych zdarzeń już nie ma, a resume zdarza się po każdym restarcie workera.

**Odtwarzanie z rolloutu:** zachowujemy tryb kodu. Źródłem brakujących itemów jest rollout wątku, czyli własny zapis Codexa (`Thread.path`, `rollout.ts`). Działa tak samo po starcie, forku i wznowieniu:
- worker czyta przyrost pliku okresowo w aktywnej turze, przy `item/started|completed` i przed `turn/completed` (czeka, aż w pliku będzie koniec tury). Linie tur spoza tego procesu (historia forka lub wznowienia) są pomijane,
- `ResponseItem` z rolloutu trafia do mappera jako `rawResponseItem/completed` (ten sam kształt co surowe zdarzenia protokołu, `raw_json` w dzienniku),
- komórka `exec` → item `tool_call` (`name = exec`, `input_json = {"code": ...}`, wynik ze wszystkich `custom_tool_call_output`). Startuje przed zagnieżdżonymi komendami, a jej wynik zawiera każdą komendę, także nieudaną, z `exit_code`. `wait` → `tool_call` z kolejną porcją wyniku,
- `exec_command` / `shell_command` / `shell`, dla których do końca tury nie przyszedł item Codexa o tym samym id (`call_id`), → `command_execution` z komendą, kodem wyjścia i outputem z wyniku wywołania. Rozstrzygane dopiero na końcu tury, bo rollout bywa przeczytany przed powiadomieniem o itemie tego samego wywołania,
- pozostałe elementy rolloutu (wiadomości, rozumowanie, narzędzia z itemami) nie dają zdarzeń, bo pokrywają je itemy app-servera.

Powiadomienia z jednego odczytu rolloutu są mapowane, wzbogacane i zapisywane
kolejno. Mapper zapamiętuje referencje obrazów po zapisie do journalu, więc
późniejszy wynik tekstowy tej samej komórki nie usuwa obrazów z jej projekcji.
Sam mapper zachowuje oryginalny `raw_json`; skracanie jest osobnym, czystym krokiem
po ekstrakcji obrazów. Pozostałe dane surowe i cały tekst wyniku pozostają bez zmian.

`images.test.ts` uruchamia skryptowany app-server i prawdziwy odczyt rolloutu:
kilka wyników w jednej paczce, `exec` i `wait`, obraz ponad 4 MiB, deduplikacja,
odtworzenie oryginalnego JSON i obrazów po restarcie journalu oraz upload per wątek.
`images/codex-output.test.ts` sprawdza zachowanie nieznanych i nieobrazowych pól,
brakujące referencje, niepoprawne dane, limit transportu i błąd zapisu.
`images/previews.test.ts` obejmuje też ochronę starych plików przez pending/held
journal i ich sprzątanie po ACK. To syntetyczne sekwencje adaptera, bez inferencji.

Ograniczenie: w trybie kodu nieudana komenda jest widoczna w wyniku komórki `exec`, a nie jako osobny `command_execution`. Skrypt jest dowolnym JS, więc nie da się go wiarygodnie rozłożyć na komendy. Osobny item dla każdej komendy wymaga naprawy w Codexie (patrz niżej).

Do zgłoszenia w Codexie:
- item `commandExecution` (z `exitCode`) także dla komendy, której wynik wygląda jak odmowa sandboxa, przy `approvalPolicy: never`,
- item v2 dla komórki trybu kodu (`exec`, `wait`),
- `experimentalRawEvents` także w `thread/resume` i `thread/fork`.

## Protokół (zaobserwowany na 0.164.0)

- **Ramki:** jeden obiekt JSON na linię przez stdio, bez pola `jsonrpc`.
  - Klient → serwer: żądania `{id, method, params}` i powiadomienia `{method, params}`.
  - Serwer → klient: odpowiedzi `{id, result | error}`, powiadomienia `{method, params}` i żądania `{id, method, params}` (zgody, pytania, narzędzia dynamiczne), które czekają na odpowiedź.
- **Handshake:** `initialize { clientInfo, capabilities: { experimentalApi: true } }`, potem powiadomienie `initialized`. `experimentalApi` jest potrzebne dla `dynamicTools` (szyna agentów).
- **`thread/start`** zwraca wątek od razu, bez wywołania modelu.
- **Cele** (`thread/goal/set|get|clear`) działają bez wywołań modelu, dopóki cel nie jest `active`.

Przebieg tury (nagranie, odpowiedź „OK”):

```text
thread/status/changed (active) → turn/started → [mcpServer/startupStatus/updated, hook/*]
→ item/started|completed (userMessage) → item/started (agentMessage) → item/agentMessage/delta
→ turn/moderationMetadata → item/completed (agentMessage, pełny tekst) → thread/tokenUsage/updated
→ thread/readState/changed → thread/status/changed (idle) → turn/completed (items, status)
```

Błąd konfiguracji dostawcy: `thread/status/changed (systemError)` → `error { error: { message, codexErrorInfo }, willRetry }` → `turn/completed { status: failed, error }`.

## Szacunek równowartości API OpenAI

Wątki, boty i generowanie tekstu współdzielą jeden `OpenAiPricingCatalog` workera,
inicjalizowany z `dataDir`; plik `pricing/openai.json` zachowuje ostatni poprawny
cennik, brakujące modele i cooldown także po restarcie. To wycena tokenów według
API OpenAI, nie rachunek za subskrypcję ani deklaracja kosztu proxy. Kwota
`usageMetadata.amount` pozostaje niezależnym `reportedCostUsd`.

Przed obsługą własnej odpowiedzi `rawResponse/completed` lub bieżącego licznika
`thread/tokenUsage/updated` adapter przygotowuje cennik
dokładnego identyfikatora modelu. Pobiera wyłącznie pliki TOML z katalogu
`providers/openai/models/` w repozytorium [models.dev](https://github.com/anomalyco/models.dev),
bez szukania modelu u innych dostawców i bez zgadywania aliasów. Jedno pobranie
jest współdzielone między równoległymi wywołaniami; cały cache ma najwyżej 256 modeli,
a odpowiedź HTTP limit 256 kB i timeout 4 s. Worker ponawia sprawdzenie przy
kolejnym użyciu modelu po dobie od pobrania cen lub po godzinie od HTTP 404.
Błąd parsowania wstrzymuje próby tylko dla danego modelu na pięć minut.
Pozostałe błędy HTTP i awarie sieci wstrzymują pobieranie dla całego dostawcy
na pięć minut. Worker zapisuje termin kolejnej próby przed żądaniem.
Błąd nie przerywa tury. Ostatnie poprawne ceny pozostają dostępne również
podczas awarii. Liczniki odzyskane z historii nie wywołują pobrania.

Obsługiwany jest schemat 2: ceny tekstowego wejścia i wyjścia, odczyt cache,
zapis cache oraz nadpisania `when.context.gt`. Próg dotyczy wejścia jednej
odpowiedzi, nigdy sumy całej tury. Tokeny cache są podzbiorami wejścia; reasoning
jest już częścią wyjścia i nie jest doliczany drugi raz. Codex nie przekazuje TTL
zapisu cache: jeżeli stawki zapisu zależą od TTL (np. `30m` i `12h`), odpowiedź
z zapisami pozostaje bez szacunku. Z mnożników obejmujących kilka typów
tokenów worker odczytuje `factor.text`. Pomija stawki dla zadań wsadowych
(`batch.equals = true`) i dopłaty regionalne.
Obsługiwane mnożniki `service_tier` pochodzą z katalogu; `fast` mapuje się na
`priority` wyłącznie na potrzeby wyceny. Natywne identyfikatory `fast`, `priority`,
`ultrafast` i `default` zachowują osobną tożsamość w żądaniach i agregatach.
Warunki czasowe mnożników (`date.lt`, `date.gte`) stosują datę zaobserwowania
odpowiedzi w `America/Los_Angeles`, zgodnie z granicą Pacific time w cenniku OpenAI.
Adapter zamraża ten czas przed ewentualnym pobieraniem katalogu; przekroczenie
granicy w trakcie pobierania ani późniejszy duplikat nie zmienia wcześniejszej wyceny.
Punktem odniesienia jest [oficjalny cennik OpenAI](https://developers.openai.com/api/docs/pricing).

Każda odpowiedź zamraża kwotę i pochodzenie cennika: URL, datę źródła i SHA-256
treści. `estimatedCostUsd` sumuje zamrożone kwoty w obrębie modelu i tury,
a `pricingVersion` przechowuje do 16 opisów wersji oraz skrót dalszych wersji.
Odświeżenie stawek nie przelicza wcześniejszych odpowiedzi. Brak surowego usage,
nieobsługiwana cena lub licznik zbiorczy przewyższający pokrycie surowych
odpowiedzi oznaczają nieznany szacunek, analogicznie do pokrycia zgłoszonego kosztu.
Po wznowieniu bez raw adapter może wycenić pojedynczą odpowiedź z `last`, jeśli
przyrost każdego licznika sesji jest dokładnie równy `last` (z wcześniejszym
baseline lub dla sesji, której `total` równa się `last`). Powtórzony snapshot nie
dodaje kosztu. Przyrost obejmujący kilka odpowiedzi albo brak baseline pozostaje
bez szacunku; nigdy nie wyceniamy sumy tury jako jednego kontekstu. Surowy i
zbiorczy strumień mają osobne sumy oraz współdzielą zamrożone wyceny odpowiadających
sobie odpowiedzi; żaden snapshot nie sumuje obu źródeł.

`providers/pricing/openai-catalog.test.ts` i `providers/codex/pricing.test.ts`
sprawdzają cache HTTP, restart i adaptery na lokalnym serwerze oraz skryptowanym
app-serverze, bez płatnej inferencji.

## Testy na żywo

Opt-in, bo zużywają limity kont: `CANOPY_LIVE=1 bun test apps/worker/src/providers/codex/app-server.live.test.ts`.

- `CANOPY_LIVE_CLIPROXYAPI_URL`, `CANOPY_LIVE_CLIPROXYAPI_KEY`: tura przez profil CLIProxyAPI platformy. Lokalnie trzymane w pliku poza repozytorium (`~/.config/canopy/dev-live.env`, `0600`).
- `CANOPY_LIVE_NATIVE=1`: tura z konfiguracją Codexa właściciela urządzenia (wymaga, żeby działała bez interakcji).
- Nagrania strumieni: `CANOPY_LIVE_RECORD_DIR` (domyślnie `/tmp/canopy-codex-recordings`), materiał do mapowania zdarzeń.
- Testy przez gateway (`tests/integration/*.live.test.ts`) zakładają proxy jak produkt: `useLiveProxy` (`tests/integration/support/live.ts`) zapisuje workerowi jego część konfiguracji (katalogi, harnessy, bez logowania urządzenia) i globalną instancję `cliproxyapi` każdego harnessu przez API UI, włączoną na tym workerze ([worker-config.md](worker-config.md), sekcja 9).

## Izolacja od konfiguracji właściciela urządzenia

Bez `CODEX_HOME` app-server czyta `~/.codex` właściciela urządzenia: jego provider,
model, serwery MCP, wtyczki i hooki działałyby także w wątkach platformy.
Taka konfiguracja może też wymagać zmiennych środowiskowych niedostępnych workerowi.
Izolowany katalog zapobiega dziedziczeniu prywatnej konfiguracji i dodatkowego kontekstu.

### Korzystanie z katalogu CLI

Tryb **Use CLI home** jest domyślny dla wbudowanej instancji `codex/native`
z logowaniem urządzenia, także po aktualizacji workera. Zapisany wybór
**Isolated** dla instancji lub workera zachowuje pierwszeństwo względem
tej wartości domyślnej. **Use CLI home** uruchamia proces wątków z
`CODEX_HOME` ustawionym na katalog logowania instancji. Domyślnie jest to
`CODEX_HOME` w środowisku workera lub `~/.codex` konta systemowego workera.
Codex otwiera skonfigurowany w CLI magazyn poświadczeń i sam obsługuje
odświeżanie tokenów. Ustawienia użytkownika, instrukcje, MCP i hooki tego
katalogu mogą działać w wątkach. Nadpisania instancji i uprawnienia wątku
są przekazywane jak dotychczas. Canopy nie zapisuje ustawień instancji do
pliku `config.toml` użytkownika.

Proces otrzymuje `sqlite_home` wskazujący prywatny katalog instancji.
Pozwala to wznowić wcześniejsze zwykłe wątki z ich indeksem i historią.
Nowo tworzone pliki sesji zapisuje Codex pod wybranym katalogiem CLI.
Gdy dla sesji brakuje wpisu w dzienniku workera, worker sprawdza plik wskazany
przez Codexa względem prywatnego katalogu instancji i aktualnego katalogu CLI.
Jeśli Codex wskazuje plik w katalogu CLI, worker zapisuje to powiązanie na kolejne
wznowienia. Jeśli w prywatnym katalogu pozostała kopia tego samego pliku,
worker zgłasza konflikt przed przypisaniem sesji do CLI. Historię wskazaną przez Codexa
w prywatnym katalogu worker wznawia z jej dotychczasowej lokalizacji.
Do kontynuacji wątku zapisanego w katalogu CLI po przełączeniu instancji na katalog izolowany
trzeba ponownie wybrać jego katalog CLI. Sprzątanie danych Canopy dotyczy
wyłącznie prywatnych plików zarządzanych przez worker.
Import w trybie **Use CLI home** zachowuje historię z możliwością kontynuacji
w nowym wątku. Natywne kopie z wcześniejszych importów pozostają w katalogu prywatnym. Dla takich
wątków należy wybrać **Isolated**, aby kontynuować pracę na zaimportowanej kopii.

Bot uruchamia Codexa z prywatnym `CODEX_HOME` rozmowy. Na Windowsie, gdy domyślna
ścieżka pliku pomocniczego SQLite osiąga limit Win32, worker podaje krótszy
[katalog SQLite rozmowy i instancji](bots-harness.md#sesja-i-kontekst) jako
wartość domyślną środowiska Codexa.
Worker pobiera obsługiwane poświadczenia z magazynu wybranej instancji
przez lokalne RPC i przekazuje je do
pamięci procesu tury po sprawdzeniu efektywnych adresów docelowych obu procesów
i obsługi wymagań zarządzanych. Przy **Use CLI home** źródłowa instancja otwiera
magazyn CLI bez dowiązań.
Przy **Isolated** z logowaniem urządzenia źródłowa instancja nadal wymaga
dowiązań do plików terminala. **Own login** korzysta z własnego magazynu instancji.
Zasady odświeżania i migracji katalogów botów opisuje [logowanie harnessów](bots-harness.md#logowanie-harnessów).

Generator tytułów uruchamia osobny app-server z tymczasowym `CODEX_HOME`. Do użycia
plikowego loginu natywnego przygotowuje dowiązania do loginu instancji i jego blokady,
również gdy zwykłe wątki używają **Use CLI home**. Połączenie CLIProxyAPI
korzysta z klucza endpointu.

### Konfiguracja izolacji

Preferencje `config.toml` zapisane w Canopy trafiają jako argumenty `-c`
przed jawnymi **Launch arguments**. W trybie izolowanym proces wykorzystuje prywatny `CODEX_HOME`.
Po zmianie efektywnych preferencji worker czeka na zakończenie pracy procesu,
po czym uruchamia nowy app-server instancji z dotychczasowym katalogiem sesji.
Przy ustawionym w Canopy `model_reasoning_effort` worker bierze domyślną
wartość z konfiguracji uruchomionego procesu, jeśli model ją obsługuje.

1. **W trybie izolowanym worker uruchamia app-server z własnym `CODEX_HOME`** (`<data_dir>/codex-home`, `0700`, `prepareCodexHome`). Konfiguracja (dostawcy, MCP, instrukcje) przychodzi z platformy.
   Wątki zachowują `HOME`, `USERPROFILE` i XDG: komendy potomne nadal widzą git identity, SSH, gh i konfigurację narzędzi użytkownika. Globalne instrukcje Codexa pozostają poza izolowanym `CODEX_HOME`; skille urządzenia wyłączają selektory opisane wyżej. Wątki scratch przekazują `project_root_markers=[]`, aby nie odczytywać nadrzędnego `~/AGENTS.md`; projekty zachowują wykrywanie korzenia Git i repozytoryjne instrukcje. Dowód: przechwycenie żądań CLI 0.164.0 w `providers/instruction-isolation.test.ts` i odczyt fixture git identity przez proces potomny w `providers/thread-environment.test.ts`. Źródło i ścieżka loginu nie zmieniają się; samodzielny login istniejący wyłącznie w keyringu nie jest przenoszony przez plik `auth.json`. Prywatne HOME pozostaje tylko dla botów bez shella.
2. **Logowanie właściciela urządzenia używa dowiązania symbolicznego**
   (`codex-home/auth.json` wskazuje na `~/.codex/auth.json`). Oba katalogi
   współdzielą też `auth.lock`. Codex 0.171 wyznacza położenie drugiej blokady
   `auth.json.lock` z docelowej ścieżki pliku. Blokady chronią zapis.
   Dwa procesy mogą równocześnie wysłać żądanie odświeżenia do dostawcy.
   [Implementacja zapisu](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/login/src/auth/storage.rs)
   i [przebieg odświeżenia](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/login/src/auth/manager.rs#L3744-L3791).
   Codex może
   atomowo zastąpić plik źródłowy podczas zapisu logowania lub odświeżenia.
   Przy wczytaniu konfiguracji na Windowsie worker rozpoznaje twarde dowiązania
   także w nieaktywnych katalogach instancji. Jeśli konfiguracja nadal
   wskazuje to samo źródło, worker zachowuje istniejący plik do czasu przygotowania
   dowiązań symbolicznych loginu i jego blokady. Odmowa utworzenia dowiązania
   pozostawia poprzednie powiązanie, ale izolowany Codex zgłasza błąd, ponieważ
   twarde dowiązanie może blokować zapis lub przestać wskazywać bieżący login.
   Worker usuwa rozpoznane aliasy, których konfiguracja już nie używa. Na każdym systemie,
   jeśli wybrano login urządzenia, jego źródło jest dostępne, a po
   wymianie pliku źródłowego w zarządzanym katalogu pozostał odłączony
   `auth.json`, worker podczas przygotowania katalogu zachowuje go jako
   `auth.json.canopy-backup-…` i dowiązuje bieżący plik. W niestandardowym
   katalogu poza danymi workera zastany niezależny plik wymaga wyboru własnego
   logowania, przeniesienia pliku lub wskazania innego katalogu.
   Gdy Windows odmawia utworzenia dowiązania symbolicznego, wątki mogą korzystać
   z **Use CLI home** na tej samej instancji. Przy zachowaniu prywatnego katalogu
   opcja **Own login** umożliwia odrębne logowanie kodem urządzenia.
   Gdy gateway
   ustawia `WorkerConfig.codex.device_login = NONE`, worker usuwa dowiązanie.
3. **Natywni subagenci są wyłączeni** także dla modeli z `multi_agent_version: "v2"` w katalogu: `-c agents.enabled=false` obok `features.multi_agent*=false` (same feature'y nie wygrywają z katalogiem; [agent-bus.md](agent-bus.md#1-natywna-orkiestracja-dostawców-wyłączona)).
4. **Konektory konta są wyłączone** (`features.apps=false`). Po zalogowaniu kontem ChatGPT Codex uruchamia wbudowany serwer MCP `codex_apps` z aplikacjami połączonymi z kontem właściciela. W wątkach platformy byłby to dostęp do jego prywatnych kont. Można je świadomie włączyć (`NativeToolsConfig.connectors`).
