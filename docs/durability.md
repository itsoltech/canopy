# Trwałość, graceful shutdown i aktualizacje w trakcie działania

Status (2026-12-23, kod źródłowy). Worker [odzyskuje zakończenie tury Codexa](codex-adapter.md) również bez restartu.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Worker Desktopu zachowuje powód `worker_update` przy [instalacji aktualizacji](updates.md#zdalna-aktualizacja-aplikacji-desktopowej). Dostępność zależy od [wydania](release.md).

Status (2026-12-17, kod źródłowy). Gateway [rozlicza przeterminowane polecenia startu](#34-start-po-awarii) po połączeniu workera i odtworzeniu dziennika. Dostępność zależy od [wydania](release.md).

Status (2026-12-14, kod źródłowy). [Pule workerów](worker-pools.md) zapisują w SQLite konfiguracje z kreatora, zaszyfrowane poświadczenia infrastruktury i klucze Git projektów, zatwierdzone SHA klonów, przydziały, powiązania rejestracji i okresy rozliczeniowe. Każde uruchomienie próbne ma trwały identyfikator żądania. Zachowaj razem z kopią bazy właściwy klucz instalacji w osobnym, bezpiecznym miejscu. Po restarcie gateway zachowuje identyfikator zasobu. Schemat v27 przechowuje także osobny identyfikator zadania tworzącego [wzorzec Boat](worker-pool-drivers.md#boat), powiązanie z pulą i przydziałem, wersję, identyfikator maszyny oraz potwierdzonej operacji zatrzymania. Gateway sprząta przerwaną instalację przed ponownym użyciem puli. Schemat v26 zapisuje również typ i identyfikator zlecającego, wersję dostępu do puli, gałąź SSH i limit zadania. Zlecenie automatyczne wymaga aktywnego wywołania podczas oczekiwania i przygotowania. Jeżeli do czasu obsługi kolejki wywołanie nie odzyskało uprawnień po restarcie, gateway odmawia startu lub sprząta niedokończony przydział. Gotowe maszyny nadal podlegają zasadom retencji. [Zasady odzyskiwania pracy](worker-pool-recovery.md).

Status (2026-12-12, kod źródłowy). Gateway wiąże przerwania z konkretną aktualizacją workera i po jej powodzeniu może zakolejkować jedną kontynuację wątku użytkownika.

Status gałęzi rozwojowej (2026-12-12). Worker zapisuje przyjęcie polecenia przez Codexa przed powiadomieniem o starcie. Po restarcie workera gateway może też odblokować kolejkę starszego wątku w stanie „Starting”. [Start po awarii](#34-start-po-awarii)

Status (2026-12-06, kod źródłowy). Gdy w buforze workera czeka kilka kolejnych potwierdzeń `EventAck`, worker usuwa potwierdzone zdarzenia w jednej transakcji SQLite. Paczka obejmuje najwyżej 32 potwierdzenia i kończy się przed następną ramką innego rodzaju. Dopiero po zatwierdzeniu transakcji worker zwalnia miejsce w oknie wysyłki.

Status (2026-12-04, kod źródłowy). Dziennik workera zachowuje powód zatrzymania zadań w tle przy aktualizacji i odtwarza ich koniec na łączu nowego procesu.

Status (2026-12-04, kod źródłowy). Gateway rozpoznaje zdarzenia tur botów jednym odczytem przydziałów na paczkę. Zdarzenia zwykłych wątków omijają transakcje zapisu botów. [Zapis zdarzeń](#432-skutki-po-zapisie-zdarzeń)

Status (2026-12-03, kod źródłowy). Gateway wykonuje niezależne odczyty SQLite w trakcie zapisu, a kosztowne odczyty może przenieść do osobnego wątku. [Połączenia SQLite gatewaya](#połączenia-sqlite-gatewaya)

Status (2026-12-03, kod źródłowy). Gateway zwalnia transakcję SQLite, zanim akcja bota wyśle do workera operację plikową, sprawdzenie katalogu workspace’u lub przygotowanie worktree. W tym czasie inne żądania mogą zapisywać dane i odnawiać dzierżawy. Strażnik w połączeniu workera odrzuca bezpośrednie RPC z `actions.transaction` i `actions.action`. Dostępność w kanałach publikacji opisują [wydania](release.md).

Status (2026-12-03, kod źródłowy). Adaptery workera korzystają ze wspólnego magazynu stanu sesji, który obsługuje trwałe usunięcie wątku i unieważnienie checkpointów przy jego przeniesieniu. Starsze i nowsze wersje odczytują te same powiązania w dzienniku SQLite. Rekoncyliacja wybiera czytnik transkryptu według identyfikatora adaptera. Dostępność w kanałach publikacji opisują [wydania](release.md).

Status (2026-12-03, kod źródłowy). Błąd skutku po zatwierdzeniu i potwierdzeniu zdarzeń (`EventAck`) nie jest już błędem zapisu: gateway nie loguje `worker events not stored` i nie ponawia paczki, tylko planuje celowaną naprawę wątku z krótkim backoffem (§4.3.2). Dostępność w kanałach publikacji opisują [wydania](release.md).

Status (2026-12-02, kod źródłowy). Trwała odmowa `StartTurn` kończy turę i od razu
pobudza kolejkę wątku, również gdy nie ma nic do posprzątania. Gateway zapisuje
`turn_finished` ze statusem `failed` dla tury zakończonej przez odmowę.

Status (2026-12-01). Przy sprawdzaniu kolejki i wznawianiu wątków po restarcie gateway na gałęzi rozwojowej wyszukuje cel wstrzymany przez wyłączenie modułu po identyfikatorze wątku w indeksie otwartych celów SQLite.

Status (2026-12-01). Przy ponownej dostawie komend na gałęzi rozwojowej gateway oblicza budżet strony podczas odczytu indeksu outboxa w kolejności `(created_at, id)`. Strona mieści do 2048 komend i kończy się, gdy ich łączny rozmiar osiągnie lub przekroczy 512 KiB. Dzięki temu nawet pojedyncza większa komenda trafia do workera.

Status (2026-12-01). Gateway na gałęzi migracji utrwala komendy, zdarzenia i kursory w lokalnym SQLite z WAL i `synchronous=FULL`. Test przez gRPC obejmuje restart gatewaya i workera, ponowienie zdarzenia i wykonanie następnej tury. Przełączenie oczekuje na wydanie. Pomiary opóźnienia ACK przy szczytowej liczbie równoczesnych zapisów są osobnym etapem. [Test restartu WorkerLink](../tests/integration/sqlite-worker-restart.test.ts) · [Stan migracji](migracja-sqlite.md)

Kopia workspace'u używa nietrwałych porcji i receiptów tożsamości katalogów
na workerze. Restart sprząta częściowy transfer, zachowując katalog po rename
do finalizacji. Treści nie trafiają do journalu ani bazy gatewaya.
Szczegóły: [workspace-copy.md](workspace-copy.md).

Boty mają odrębną kolejkę `bot_turns` i checkpoint pętli narzędzi w bazie gatewaya.
Token dzierżawy blokuje zapis starego wykonawcy. Gateway zatwierdza mutację bazy i wynik narzędzia razem.
Operacja na dysku workera może się zakończyć przed utratą dzierżawy lub awarią gatewaya.
Po przejęciu dzierżawy zapis albo usunięcie pliku ze stanem `running` otrzymuje wynik
`interrupted`, tak samo jak przerwane wywołanie MCP. Gateway nie ponawia tych operacji.
Szczegóły implementacji i testów: [bots.md](bots.md#3-wykonanie-i-odtwarzanie).

Kanały botów Slack mają trwały inbox, deduplikację zdarzeń, zegary buforów
i outbox odpowiedzi. Socket Mode potwierdza zdarzenie dopiero po commicie;
lease konta z tokenem odcina starego odbiorcę. Steer jest nietrwały i nie jest
ponawiany po utracie odpowiedzi. Zapisane potwierdzenie harnessu rozstrzyga
konsumpcję, a niepotwierdzona paczka po zakończeniu tury wraca jako kolejne
wejście z informacją o niepewnym dostarczeniu. Nieznany wynik wysyłki do Slacka
pozostaje niepewny, bez automatycznego ponowienia wiadomości.
Konfiguracja nasłuchiwania i instrukcje reakcji zapisane przez bota są atomowe
z wynikiem jego narzędzia i deduplikowane po wywołaniu. Wynik zleconej pracy
dziedziczy UUID rozmowy źródłowej; usunięcie subskrypcji blokuje późniejsze
doręczenie zamiast przenosić je do prywatnego czatu.

Status: **w części zaimplementowany** (2026-11-21), w tym jednokrotna kontynuacja rozmowy po potwierdzonym OOM usługi workera, trwałe agregaty tokenów i kosztów, trwały odbiór kanałów Slack, potwierdzenia aktualizacji botów, trwałe przypisanie domu sesji Claude i ochrona jego historii podczas purge, zatrzymanie workera bez ponownego uruchamiania cyklicznych sprawdzeń CLI oraz trwała blokada startu i opróżnianie pracy przy przeniesieniu gatewaya (§4.6.1). Pozostałe plany oznaczono w sekcjach. Wymaganie: zatrzymanie lub aktualizacja dowolnego procesu nie gubi stanu i nie kończy się błędem widocznym dla użytkownika. Wyjątkiem jest tura agenta przerwana twardym zabiciem procesu (patrz [macierz awarii](#9-macierz-awarii)).
Aktualizacja (2026-11-26): zapis próby dostarczenia `StartTurn` i `SteerTurn` blokuje wątek przed komendą (§4.2).

Aktualizacja (2026-11-26): przy zamykaniu gateway przerywa okresowy skan worktree (§4.6).

Powiązane: [architecture.md](architecture.md), [protocol.md](protocol.md), [data-model.md](data-model.md).

## 1.1 Oczyszczanie lokalnego magazynu po trwałym usunięciu

Gateway wysyła przez addytywną wiadomość `thread_storage_cleanup` wyłącznie identyfikator
wątku po zakończeniu autorytatywnego, trwałego purge. Zakres zawiera dostawcę, profil
i dokładne identyfikatory sesji; nie zawiera ścieżek. Worker zapisuje grant w swoim
journalu SQLite, a po restarcie ponawia go aż do bezpiecznego zakończenia.

Przy okresowej kontroli worker najpierw sprawdza granty w journalu. Gdy ich brak,
polecenia mogą przejść przez kontrolę magazynu także podczas uruchamiania procesu dostawcy.

Worker zapisuje lokalnie wyliczony dom, a wykonanie grantu czeka na zastosowanie konfiguracji.
Dla Claude źródłem ścieżki jest trwałe przypisanie wątku lub kopii importu w journalu,
także po usunięciu profilu. Przed wykonaniem worker ponownie porównuje zapisany grant
z tymi przypisaniami; sprzeczne albo nieznane ścieżki pozwalają usunąć tylko załączniki.
Grant czeka, gdy trwa tura, zadanie, interakcja, wejście shell, rekoncyliacja
journala albo proces dostawcy. Przed usunięciem worker zatrzymuje bezczynne runtime'y,
sprawdza stan ponownie i odracza operację, jeśli pojawiły się nowe zdarzenia.

Usuwane są tylko katalog załączników danego UUID oraz pliki sesji znalezione po dokładnym
identyfikatorze w zarządzanym domu workera. Globalne domy CLI, projekty, worktrees i scratch
pozostają poza zakresem. Istniejący manifest kopii importu oraz bieżący root importu blokują
usunięcie odpowiadającej sesji; błąd odczytu manifestu także blokuje operację. Zmiana lub brak
konfiguracji nie jest domyślnym domem i nie daje zgody na kasowanie.

Przypisania Claude przechowują ścieżkę, ale nie dowód własności ani tożsamość katalogu.
Dlatego purge zachowuje natywne pliki Claude również wtedy, gdy ich dom ma nazwę typową
dla prywatnego magazynu: wcześniej mógł być źródłem współdzielonym. Zmiana trybu lub
`sourcePath` i restart nie znoszą tej ochrony. Bieżące źródła importu obejmują także
`userConfiguration.sourcePath`. Ochrona natywnej historii nie zatrzymuje usunięcia
załączników ani zakończenia grantu; trwały tombstone nadal blokuje wznowienie i fork
usuniętego wątku.

### Przegląd katalogów scratch

Status (2026-12-20, kod źródłowy). Worker [mierzy rozmiar scratch](diagnostics.md#331-bieżąca-zajętość-plików-canopy).
Właściciel może sprawdzić pozostałe katalogi lokalnie. Worker nie usuwa ich nawet
po otrzymaniu grantu dla pierwotnego wątku. Pliki mogą być jedyną kopią pracy.
[Dostępność w wydaniach](release.md).

Na komputerze workera uruchom `canopy-worker scratch --data-dir <data_dir>`
z bezwzględną ścieżką katalogu danych. Wersja ze źródeł używa
`bun apps/worker/src/main.ts scratch --data-dir <data_dir>`. Polecenie nie łączy się
z gatewayem. Zwraca lokalnie JSON z katalogami w kolejności od największego,
rozmiarem w bajtach, UUID właściciela i pierwotnego wątku oraz adresem `file:`.
Obowiązuje limit 100 000 wpisów lub 2 s. Przy `partial` liczby są dolną granicą.
`skippedProject` oznacza pominięcie katalogu ze znacznikiem `.git`.
Zachowaj ten wynik na komputerze właściciela.

Pole `originalThread` opisuje UUID z nazwy katalogu według lokalnego journala
otwartego tylko do odczytu. `open_work` oznacza otwartą turę lub zadanie w tle,
`purged` zapisany grant po trwałym usunięciu wątku, `recorded` ślad zdarzeń,
`unknown` brak dopasowania, a `unavailable` brak odczytu. Żaden wynik nie dowodzi,
że katalog jest wolny. Fork i wątek boczny mogą mieć inny UUID przy tym samym `cwd`.

Przed sprzątaniem porównaj pełną ścieżkę na tym workerze z katalogami wątków,
również z archiwum i kosza. Jeżeli masz dostęp administracyjny do spójnej kopii
SQLite gatewaya, sprawdź też dokładne powiązania w tej kopii. Podstaw identyfikatory
właściciela i workera oraz pełną ścieżkę jako parametry.

```sql
SELECT id, archived_at, deleted_at
FROM threads
WHERE owner_user_id = :owner AND worker_id = :worker AND cwd = :directory;
```

Brak wyniku w kopii nie wyklucza nowszych zmian, innych ścieżek do tych samych plików
ani pracy poza Canopy. W razie wątpliwości pozostaw katalog. Po potwierdzeniu,
że nikt go już nie używa, wykonaj i sprawdź kopię plików. Dopiero wtedy przenieś
wybrany katalog ręcznie do kosza systemowego.

## 1. Zasady

1. **Crash-only.** Poprawność nie zależy od graceful shutdown. SIGKILL, OOM albo zanik zasilania nie mogą zgubić stanu, który system już potwierdził. Graceful shutdown tylko skraca przerwę i pozwala uniknąć przerwanych tur.
2. **Najpierw zapis, potem efekt (write-ahead).** Komenda trafia do bazy gatewaya, zanim pójdzie do workera. Zdarzenie trafia do lokalnego dziennika workera, zanim pójdzie do gateway. ACK wychodzi dopiero po commicie.
3. **At-least-once i idempotencja na każdym styku.** Klucze: `command_id`, `(thread_id, event_id)`, `call_id`, `request_id`. Także identyfikator generowany przez UI dla każdej akcji użytkownika.
4. **Pamięć to tylko cache.** Każdy proces po starcie odtwarza stan z trwałego nośnika: gateway z własnego pliku SQLite, worker ze swojego dziennika SQLite i plików historii dostawcy.
5. **Wersje N i N+1 działają razem.** Proto zmieniamy tylko addytywnie. Nieznane pola i wartości enumów są tolerowane.
6. **Efektów ubocznych agenta nie powtarzamy automatycznie.** Komendy shell i zmiany plików mogły się wykonać częściowo. Granicą bezpiecznego wznowienia jest tura, nie pojedyncze narzędzie.

## 2. Inwentarz stanu

| Stan | Nośnik | Po restarcie |
|---|---|---|
| Użytkownicy, projekty, agenci, workery, wątki, tury, transkrypty | SQLite gatewaya | bez zmian |
| Komendy gateway → worker | SQLite gatewaya `worker_commands` (outbox) | ponowne dostarczenie, worker deduplikuje po `command_id` |
| Zdarzenia wątków jeszcze niepotwierdzone przez gateway (także między turami) | SQLite workera `journal` | dosłanie po `Welcome`, deduplikacja po `event_id` |
| Rejestr wątków na workerze (`thread_id` ↔ wątek dostawcy, `cwd`, profil, tura w toku, ostatnie `seq`) | SQLite workera `threads` (cache; źródłem prawdy jest `ThreadSpec` z gateway) | wznowienie albo oznaczenie tury jako przerwanej |
| Historia wątku agenta SDK | pliki dostawcy (`~/.claude/projects`, `~/.codex/sessions`) | Claude `resume`, Codex `thread/resume`; źródło prawdy o turze, której koniec worker przegapił ([3.5](#35-rekoncyliacja-z-transkryptu-harnessu)) |
| Tury w toku na workerze: gdzie harness je zapisuje, ich itemy otwarte i skończone, prośby o przerwanie | SQLite workera (`open_turns`, `turn_harness`, `turn_items`, `turn_interrupts`) | rekoncyliacja z transkryptu harnessu |
| Przetworzone `command_id` | SQLite workera `processed_commands` (TTL) | deduplikacja |
| Natywne interakcje (zgody, pytania, formularze) | SQLite gatewaya `interaction_requests` + pamięć procesu workera | utrata łącza nie wygasza; proces dostawcy zginął → `expired` |
| Zadania w tle i subagenci w toku | itemy w `thread_items`; otwarte zadania w dzienniku workera (`background_tasks`); procesy tylko na workerze | `interrupted`: `worker_shutdown` (łagodne zatrzymanie), `worker_update` (aktualizacja binarki lub Desktopu, zdarzenie po powrocie), `worker_lost` (awaria: zamknięte przy następnym starcie), `worker_restart` (restart runtime'u dostawcy); z czasem końca; output zostaje taki, jaki przyszedł deltami; agent dostaje notatkę o każdym końcu ([execution.md](execution.md#8-trwałość)) |
| Cele | SQLite gatewaya `goals` (odbicie celu harnessu: ostatni raport w `native_state`) | gateway nie ustawia celu ponownie; Codex trzyma go w stanie wątku, cel Claude ginie z procesem ([goals.md](goals.md#6-trwałość)) |
| Konfiguracja workera | SQLite gatewaya `worker_configs` (+ historia); w workerze tylko w pamięci (sekrety) | po starcie `Hello.config_version = 0`, gateway wysyła ją ponownie |
| Harmonogramy | SQLite gatewaya `schedules`, odpalane przez gateway z dzierżawą | po przestoju jedna tura nadrabiająca albo pominięcie (`missed_policy`) |
| Wywołania szyny agentów | SQLite gatewaya `agent_bus_calls` (wynik, powiadomienie jako outbox) + SQLite workera | ponowienie po `call_id` |
| Tury agentów czatowych | SQLite gatewaya `turns` (kolejka z dzierżawą) | po restarcie gateway może przejąć pracę po wygaśnięciu dzierżawy |
| Połączenia workerów, subskrypcje UI | pamięć | odtwarzane przez ponowne połączenie |
| Delty tekstu w locie | ulotne | pełna wiadomość jest trwała |

## 3. Worker

### 3.1 Dziennik lokalny

**Zaimplementowany:** `apps/worker/src/journal` (serwis Effect `Journal`) i `apps/worker/src/gateway-link/delivery.ts` (`journalHello`, `resendPending`, `applyAck`). Testy jednostkowe na pliku SQLite oraz test integracyjny przez gRPC: zdarzenia zapisane offline, częściowe potwierdzenie, ponowne połączenie z dosłaniem tylko niepotwierdzonych, deduplikacja po `event_id`, nowy dziennik po reinstalacji.

`bun:sqlite` w trybie WAL z `synchronous = FULL`, żeby przetrwać zanik zasilania, nie tylko awarię procesu. `journal_seq` rośnie per wątek i nigdy się nie cofa (tabela `thread_seq`), także po potwierdzeniu wszystkich zdarzeń i restarcie. Tabele: `threads`, `journal`, `processed_commands`, `pending_interactions`, `pending_bus_calls`. Jeden plik w katalogu danych workera z uprawnieniami 0600.

Granica zapisu gatewaya zastępuje NUL i niesparowane surogaty znakiem U+FFFD.
Reguła pochodzi z okresu, gdy PostgreSQL odrzucał takie znaki w `jsonb`. Gateway stosuje ją również przy zapisie do SQLite. Normalizacja odbywa się przed projekcjami,
także dla botów. Nie usuwa zdarzenia ani nie wymaga naprawiania SQLite użytkownika.

Inne błędy danych i ograniczeń SQLSTATE `22xxx` / `23xxx` mają trwały wynik zastępczy: oryginalne bajty
protobuf w `worker_event_quarantine` (migracja `0111_worker_event_quarantine`),
widoczne ostrzeżenie i kursor zapisane atomowo. Kwarantanna nie wykonuje efektów
odrzuconego zdarzenia; jego oryginał pozostaje dostępny administratorowi bazy.
Ostrzeżenie wątku ma pochodzenie `gateway` oraz oryginalny `event_id`, a bot dopisuje
je do tekstu tury. ACK oznacza wtedy trwałe przyjęcie do kwarantanny, a nie poprawne
zastosowanie wszystkich projekcji. Nie ma automatycznego ponawiania danych
z kwarantanny. Rekord nie jest wystawiany przez API ani logi; usuwa go kaskada przy
fizycznym usunięciu workera.

Ingest blokuje ten sam wiersz wątku co archiwizacja i usuwanie oraz sprawdza
przypisanie workera. Archiwum przyjmuje późne wyniki istniejących tur i zdarzenia
między turami; zdarzenie nieznanej tury trafia do kwarantanny z powodem
`archived_thread`, bez tworzenia tury. Usunięty wątek przyjmuje wyłącznie trwały
kursor: payload jest odrzucany, bez historii, kwarantanny ani przywracania wątku.
Usunięcie kończy działające tury jako przerwane przez system; archiwizacja
i usunięcie nadal zapisują komendy przerwania w trwałym outboxie.
Archiwizacja pozostawia zadania w tle, ale ich koniec zapisuje anulowaną notatkę
w tej samej transakcji co stan zadania. Przywrócenie między ingestem a dostarczeniem
notatki nie uruchomi pobudki. Snapshot i aktualizacje cyklu życia wątku blokują
także natywne kontynuacje Claude na nowym workerze; próby ze starszego journala
trafiają do kwarantanny bez utworzenia tury.

Błędy przejściowe mają oddzielną, uporządkowaną kolejkę każdego wątku. Gateway
ponawia zapis po 250 ms, 1 s i 4 s, następnie zachowuje oryginał w kwarantannie
z powodem `retry_exhausted` (migracja `0132_worker_ingest_outcomes`). Gdy także ten
zapis jest niedostępny, ponawia go co 30 s bez ACK; worker zachowuje journal.
Żaden taki błąd nie rozłącza workera ani nie zatrzymuje tur pozostałych wątków.
Nowy worker ze starym gatewayem po pierwszym drainie ingestu trwale wstrzymuje
niepotwierdzone journale, zamiast powtarzać pętlę. Aktualizacja gatewaya wznawia
je automatycznie. Szczegóły: [protocol.md](protocol.md#dostarczanie-transkryptu-at-least-once--idempotencja).

Worker zapisuje w `started_turns` potwierdzenie `(thread_id, turn_id)` razem z
`turn_started`. Dla polecenia Codexa robi to już po udanym `turn/start`, w jednej
transakcji z `open_turns` i dostępnymi danymi rolloutu w `turn_harness`. Zdarzenie
startu nadal pochodzi od dostawcy. Potwierdzenie pozostaje po końcu tury i ACK
transkryptu. Zamyka okno awarii
przed zapamiętaniem `CommandResult`: ponowione `StartTurn`, także z nowym
`command_id`, nie uruchamia drugi raz tej samej tury po restarcie workera.
Tura przerwana restartem nadal podlega rekoncyliacji i polityce sekcji 3.4.

### 3.2 Wątki dostawców

- **Claude:** nowy wątek startuje z `sessionId = thread_id` platformy (identyfikator znany przed pierwszym zdarzeniem); fork przez `forkSession` daje nowy identyfikator. `persistSession: true`. Wznowienie przez `resume: provider_thread_id`.
- **Codex:** `thread.id` trafia do dziennika i do gateway (`thread_ready`) zaraz po `thread/start` / `thread/fork`, przed pierwszą turą. Wznowienie przez `thread/resume`.
- Dziennik i rejestr wątków są aktualizowane, zanim zdarzenie wyjdzie do gateway.

Adapter określa dostawcę, klucz, typ wartości oraz zakres wpisu, na przykład
parę identyfikatorów wątku i sesji. Nowe klucze trafiają do tabeli
`provider_state`. Dla dotychczasowych kluczy Codexa, Claude’a i Groka magazyn
czyta i zapisuje wiersze w oryginalnych tabelach. Po aktualizacji i po
powrocie do wcześniejszej wersji worker widzi te same powiązania katalogów,
flagi historii, ścieżki rolloutów oraz checkpointy. Otwarte tury zachowują
rekordy `turn_harness` wraz z offsetem i identyfikatorem tury dostawcy.

Dla nowych kluczy adapter deklaruje kolejność wymiarów zakresu. Wymiar
`threadId` wiąże wpis z wątkiem. Zakończenie czyszczenia wątku usuwa jego
wpisy ze wszystkich profili w tej samej transakcji co potwierdzenie czyszczenia.
Potwierdzenie przeniesienia wątku usuwa wpisy z flagą `clearOnTransfer`,
np. checkpoint z poprzedniego pobytu na workerze. Samo przygotowanie transferu
zachowuje checkpoint. Wpisy globalne i przypisania innych wątków pozostają dostępne.
Starsze wiersze `provider_state` otrzymują powiązanie przy następnym zapisie
lub przypisaniu klucza z wymiarem `threadId`. Dla historycznych tabel obowiązują
dotychczasowe reguły czyszczenia, również po rollbacku binarki.

**Claude — dom historii (zaimplementowane):** lokalny journal zapisuje pierwsze
przypisanie `(thread_id, home)` w `claude_session_homes`. Wiersze nie znikają wraz
z turą ani ACK. Nowa konfiguracja instancji wybiera dom nowych wątków, ale resume,
fork i rewind istniejących korzystają z przypisania, także po restarcie workera.
Fork odczytuje dom źródła bez zapisu do jego przypisania, a nowy wątek otrzymuje
ten sam dom. `claude_session_history` zachowuje identyfikatory sesji, które mają
historię lub rozpoczętą turę: brak ich transkryptu nie uruchamia pustej sesji.
Osobny stan jawnie pustej sesji pozwala po restarcie rozpocząć historię po pustym
cofnięciu; receipty `started_turns` chronią wcześniejsze używane sesje bez tego wpisu.
Brak przypisanego katalogu wymaga przywrócenia plików, bez automatycznego
utworzenia innego domu. Otwarte tury starszego journala uzupełniają przypisania
z `turn_harness` przy otwarciu bazy. Import zapisuje osobno katalog docelowy
kopii `(profile_id, session_id)` przed jej publikacją, więc restart lub zmiana
konfiguracji między kopią a pierwszą turą zachowują miejsce historii i Undo.
Opis dotyczy implementacji; dostępność w nightly/beta/stable wynika z
[promocji wydań](release.md).

Pierwsze przypisanie nieużywanego wątku tworzy nowy katalog przed zapisem domu
w journalu. Późniejsze uruchomienie wymaga istniejącego katalogu przypisania;
nie odtwarza usuniętego domu jako pustego katalogu.

### 3.3 Zatrzymanie łagodne (drain): SIGTERM, aktualizacja

```mermaid
sequenceDiagram
    autonumber
    participant S as Supervisor (systemd / launchd / usługa Windows)
    participant W as Worker
    participant P as Wątki dostawców
    participant GW as Gateway

    S->>W: SIGTERM
    W->>GW: Heartbeat(state = DRAINING)
    Note over W: nowe tury (CreateThread, StartTurn)<br/>odrzucane z WORKER_DRAINING,<br/>gateway trzyma je w outboxie
    W->>P: czeka na koniec bieżących tur (do drain_timeout)
    alt tura nie skończyła się w czasie
        W->>P: interrupt (Claude interrupt(), Codex turn/interrupt)
        W->>GW: ThreadEvent(turn_finished: interrupted, powód: drain)
    end
    W->>GW: dosłanie dziennika, czekanie na EventAck
    W->>W: zamknięcie procesów dostawców, zamknięcie SQLite
    W-->>S: exit 0
```

- `drain_timeout` jest konfigurowalny. Aktualizacja workera domyślnie czeka na brak aktywnych tur („update when idle”) z maksymalnym terminem.
- Jeśli gateway jest niedostępny w trakcie drain, zdarzenia zostają w dzienniku i zostaną dosłane po starcie. Drain się nie blokuje.
- Przy aktualizacji binarnego workera lub Desktopu stare łącze jest zamykane przed zatrzymaniem
  zadań w tle. Dziennik zapamiętuje rozpoczęcie zamykania na potrzeby aktualizacji.
  Jeśli proces zginie przed zapisaniem końca któregoś zadania, po restarcie worker
  rozliczy je jako `worker_update`. Gateway przetwarza odtworzone zdarzenia jak
  każdy koniec zadania i zapisuje notatkę w tej samej transakcji.
- **Zaimplementowane dziś** (bez czekania na tury): `DRAINING`, oznaczenie dziennika `beginShutdown`, następnie zatrzymanie runtime'ów dostawców przy działającym łączu (`WorkerHost.shutdown`). Od oznaczenia dziennika każdy końcowy raport zadania w tle (także wysłany przez harness w trakcie zamykania) jest normalizowany **przed zapisem** do `interrupted`, `worker_shutdown` z czasem końca. Raporty nie mogą wygrać z późniejszym przeglądem otwartych zadań i nadać notatce ogólnego powodu `stopped`. Zdarzenia są wysyłane i potwierdzane (`flush`, do 3 s), dopiero potem łącze się zamyka. Komendy, które przyjdą w tym czasie, zostają bez odpowiedzi (gateway trzyma je w outboxie dla następnego procesu, np. turę notatki o zatrzymanych zadaniach; [execution.md](execution.md#pobudka-agent-dowiaduje-się-o-każdym-końcu-zadania)).

- Po rozpoczęciu zamykania worker nie stosuje nowej konfiguracji, także gdy wykrywanie CLI zaczęło się wcześniej. Spóźniony wynik nie uruchamia ponownie cyklicznych sprawdzeń CLI. Po ponownym połączeniu konfigurację stosuje nowy proces.

#### Wznowienie po aktualizacji workera

Gateway w jednej transakcji SQLite oznacza oczekujące polecenie jako potwierdzone,
przechodzi rekurencyjnie od aktywnych wątków workera do ich potomków właściciela
i zapisuje `interruptTurn` z id każdej aktywnej tury w outboksie. Tabela
`worker_update_interrupts` wiąże je z poleceniem aktualizacji. Ponowienie żądania
nie zmienia tego zbioru. Przerwanie subagenta nie budzi równocześnie przerwanego
rodzica dodatkowym powiadomieniem. Zwykłe Stop wycofuje zgodę na kontynuację.

Centrum aktualizacji rozlicza te wpisy również po restarcie gatewaya. Wymaga
potwierdzenia przerwania, zdarzenia końca tury i udanego powrotu workera
na wersji docelowej tego samego polecenia. Błąd, zmiana polecenia albo upływ
35 minut od wysłania przerwania wykluczają wznowienie. Wstawienie tury
`recovery` z `resume_reason=worker_update` i usunięcie wpisu są atomowe.
Indeks unikalny chroni przed drugim wznowieniem tej samej tury.
Tak jak przy OOM, przed dodaniem wiadomości i przy starcie gateway sprawdza sesję
dostawcy, uprawnienia, cel, nowszą pracę i stan wątku. Agent ma sprawdzić wyniki
wcześniejszych działań oraz stan subagentów przed kontynuacją zadania.

### 3.4 Start po awarii

1. Otwarcie dziennika. Tury w toku są rozliczane z transkryptu harnessu ([3.5](#35-rekoncyliacja-z-transkryptu-harnessu)): kończą się tak, jak zapisał je harness, a bez zapisanego końca jako `interrupted` przez system (`worker restarted mid-turn`). **Zaimplementowane:** dziennik śledzi otwarte tury w tej samej transakcji co ich zdarzenia (tabela `open_turns`, jak `background_tasks`), a `WorkerHost.recover` rozlicza je przy starcie, zanim worker się połączy.
   Na Linuksie przy starcie tury worker zapisuje w tej samej transakcji identyfikator uruchomienia usługi systemd (`INVOCATION_ID`). Podczas rekoncyliacji jeden odczyt `journalctl` sprawdza końcowy wynik menedżera dla dokładnie tego uruchomienia `canopy-worker.service` (usługa użytkownika lub systemowa). Wynik `oom-kill`, także po interwencji systemd-oomd, daje powód `the worker service stopped because of memory pressure`. Dotyczy całej usługi. Nie wskazuje, który proces zużył pamięć. Worker czyta tylko pole wyniku, z limitem 1,5 s i 1 KiB. Nie potrzebuje dostępu do logów jądra ani usługi oomd.
   Przy samym sygnale zakończenia (np. przy `OOMPolicy=continue`), braku dostępu do wpisu, starszym dzienniku SQLite, innej platformie lub wymianie procesu w ramach tego samego uruchomienia usługi tura zachowuje ogólny powód. Zakończenie zapisane przez harness ma nadal pierwszeństwo zgodnie z regułami w §3.5.
2. Prośby o zgodę i wywołania szyny przypięte do zabitych procesów dostają `expired`. **Zaimplementowane w gateway** dla zgód tur, które gateway kończy (punkt 5).
3. Połączenie, `Hello` z kursorami wątków i turami, które proces prowadzi (`running_turns`, capability `running_turns`), dosłanie dziennika.
4. Po potwierdzonym OOM zwykła tura użytkownika pozostaje w historii jako `interrupted`. Jeśli poprzednia sesja dostawcy nadal jest przypisana do wątku, zapisane uprawnienia tury odpowiadają bieżącym uprawnieniom wątku i nie ma nowszej pracy, gateway kolejkuje w tym samym wątku jedną nową turę `recovery`. Zapisuje `resumes_turn_id` i `resume_reason=worker_oom` w transakcji rozliczającej przerwanie. Agent dostaje polecenie sprawdzenia zapisanych wyników przed dalszą pracą. Nowa tura korzysta ze zwykłej kolejki, więc wznowienie działa również przy zamkniętej aplikacji. Ponowna dostawa zdarzenia lub kolejny OOM tej kontynuacji nie tworzą następnej próby. Stop, archiwizacja i wyłączenie modułu mają pierwszeństwo. Polecenia `!`, zlecenia subagentów i tury automatyzacji pozostają przy swoich zasadach rozliczania.
5. **Gateway** po `Hello` (najpierw odczyt outboxu, potem to): tury `running` wątków tego workera spoza `running_turns` kończą się `interrupted` przez system z powodem `worker restarted` (`ui.Turn.interrupt_source`, `interrupt_reason`). Zaraz potem przychodzi z dziennika wynik rekoncyliacji workera i zastępuje ten tymczasowy koniec prawdziwym (spóźniony `turn_finished`). To łapie także tury, których dziennik nie zna (stary proces bez śledzenia tur, nowy dziennik). Ich oczekujące interakcje wygasają, steery `pending`/`accepted` są `dropped` (pump kolejkuje je z powodem), kolejka wątku rusza. `InterruptTurn` dla tury, której worker nie prowadzi (`TURN_NOT_RUNNING`), kończy ją tak samo.
6. Wątek Codexa bez żadnej tury nie ma rolloutu, więc nowy proces nie może go wznowić (`thread/resume: no rollout found`): worker zaczyna nowy wątek Codexa z tym samym `thread_id` platformy i zgłasza go w `thread_ready.replaces_provider_thread_id` ([codex-adapter.md](codex-adapter.md#runtime-wątków)).

**Przeterminowany `StartTurn`.** Po `Hello` z pełną listą `running_turns` gateway sprawdza tury `queued`, których polecenie `pending` lub `delivered` wygasło przed rejestracją połączenia. Pomija wątki z aktywną turą. Przed rozliczeniem czeka na zapis zdarzeń do kursora danego wątku z `Hello`. W transakcji sprawdza ponownie epokę, przypisanie workera, polecenie, stan tury i kursor. Wynik z dziennika ma pierwszeństwo.

- Jeśli polecenie jest `pending` z `delivered_epoch = 0` i nie ma śladów wcześniejszego wykonania ani próby dostarczenia, gateway oznacza je jako `expired`. Ta sama tura zachowuje identyfikator, pozycję i załączniki. Zwykła obsługa kolejki ponownie sprawdza warunki startu, w tym limit dostawcy.
- W pozostałych przypadkach, także przy braku epoki dostarczenia, gateway wymaga pierwszego połączenia nowego procesu (`worker_cold_start_v1`). Jeśli nadal brakuje wyniku, zamyka polecenie i oznacza turę jako przerwaną przez system w jednej transakcji. Zachowuje wiadomość w historii i przechodzi do następnej bez ponawiania poprzedniej. Późny start nie otwiera ponownie zakończonej tury. Późny wynik może zastąpić przerwanie bez zatrzymania nowszej pracy.

**Starszy wątek Codexa w stanie „Starting”.** Po aktualizacji gatewaya i workera pierwsze połączenie nowego procesu workera pozwala rozliczyć także turę `queued`, jeśli gateway zapisał pomyślne potwierdzenie jej `StartTurn` przed tym połączeniem. Worker musi zgłosić `worker_cold_start_v1` i `running_turns`, a tury nie może być na liście aktywnych. Gateway czeka na zapis zaległych zdarzeń wątku do kursora z `Hello`. Jeśli nadal brakuje końca, oznacza tę turę jako przerwaną przez system i sprawdza kolejkę. Zachowuje historię i kolejność wiadomości, bez ponawiania przerwanego polecenia. Nadal obowiązują limity dostawcy. Zwykłe wznowienie łącza i przełączenie profilu nie dają tego potwierdzenia.

### 3.5 Rekoncyliacja z transkryptu harnessu

Gdy worker przeoczy koniec tury, rekoncyliacja wybiera czytnik według identyfikatora adaptera z dziennika. Rejestr zawiera czytniki Codexa, Claude’a i Groka. Kolejny adapter może zarejestrować własny czytnik. Jeśli go brakuje, worker zamyka otwarte itemy z dziennika i kończy turę z przyczyną zgłoszoną przez runtime. [Rekoncyliacja](../apps/worker/src/providers/reconcile.ts) · [Rejestr czytników](../apps/worker/src/providers/transcript-readers.ts)

**Kiedy.** Start workera po restarcie albo awarii (`recover`, przyczyna: przerwanie przez system, `worker restarted mid-turn`). Proces Codex app-server kończy się sam, a worker żyje (przyczyna: błąd harnessu, `harness process exited (code …)`, kod `process_exit`; runtime Codexa startuje od nowa przy następnej komendzie, wątki są wznawiane przez `thread/resume`). Proces Claude Code kończy się w trakcie tury bez `result` (ta sama przyczyna). Zatrzymanie workera (drain, shutdown) kończy turę Claude jako przerwaną przez system (`worker stopped mid-turn`); tura Codexa zostaje otwarta w dzienniku i rozlicza ją następny start.

**Co dziennik wie o turze w toku** (te same transakcje co jej zdarzenia, usuwane z jej końcem):

| Tabela | Treść |
|---|---|
| `open_turns` | identyfikatory wątku i tury oraz uruchomienia usługi systemd, jeśli jest dostępny |
| `turn_harness` | identyfikator adaptera, lokalizacja transkryptu wskazana przez adapter, identyfikator sesji, offset na początku tury i identyfikator tury dostawcy, jeśli jest znany |
| `turn_items` | ostatni stan każdego itemu tury (bez zadań w tle) i czy się skończył |
| `turn_interrupts` | platforma poprosiła o przerwanie (`InterruptTurn`) |

**Źródła prawdy:**

| Harness | Plik | Itemy | Koniec tury |
|---|---|---|---|
| Codex | rollout `sessions/YYYY/MM/DD/rollout-*-<thread id>.jsonl`, tura po `turn_id` (bez niego: pierwsza tura po offsecie) | `event_msg item_completed` (te same id co w app-server: wiadomości, rozumowanie, komendy, zmiany plików, narzędzia) przez ten sam mapper co powiadomienia na żywo; `response_item` (komórki code mode, komendy shell bez itemu) | `task_complete` → `completed`, a z polem `error` → `failed` przez harness (komunikat, kod z `codex_error_info`, np. `http_connection_failed:401`); `turn_aborted` → `interrupted` (powód z rolloutu); potwierdzone zużycie jest odtwarzane osobno |
| Claude Code | `<config>/projects/<katalog projektu>/<sesja>.jsonl`, wszystko po offsecie (jedna tura naraz w sesji), bez wpisów `isSidechain` | blok asystenta (jeden na wpis) pod id `<message.id>:<indeks bloku>` jak na żywo; `tool_use` otwiera item narzędzia, `tool_result` go kończy | wpis z `isApiErrorMessage` → `failed` przez harness (kod `apiError`/`error`, np. `usage_limit_reached`); „[Request interrupted by user…]” → `interrupted`; ostatni wpis asystenta zatrzymany (`end_turn`, `stop_sequence`, `max_tokens`, `refusal`) bez czekającego narzędzia → `completed` |

**Reguły:**

1. **Kolejność.** Itemy idą do dziennika w kolejności transkryptu, przed `turn_finished`; gateway dostaje je po zdarzeniach, które worker przekazał wcześniej, więc oś czasu zachowuje porządek.
2. **Idempotencja.** Item, który dziennik ma jako skończony, jest pomijany. Pozostałe wychodzą jako `item_completed` pod tym samym id: gateway ich nie dubluje (projekcja po `item_id`, `item_completed` zastępuje stan, a tekst i output zebrane z delt zostają). Ponowne rozliczenie tej samej tury daje te same zdarzenia.
3. **Otwarte itemy.** Item rozpoczęty, ale w transkrypcie niedokończony, oraz item otwarty w dzienniku, którego transkrypt nie zna, kończą się `interrupted`.
4. **Koniec.** Koniec zapisany przez harness wygrywa; bez niego decyduje przyczyna. Przerwanie z transkryptu jest użytkownika tylko wtedy, gdy platforma o nie prosiła (`turn_interrupts`): Codex zapisuje `turn_aborted` („interrupted”) także wtedy, gdy jego worker zginął i zamknęło się wejście (sprawdzone na żywo); wtedy to przerwanie przez system, `worker restarted mid-turn (the harness stopped the turn: interrupted)`.
5. **Brak zapisu** (brak pliku, nieczytelny, nic z tury): reguły 3 i 4 i tak wszystko zamykają.

Zdarzenia rekoncyliacji mają w `raw_json` znacznik `{"reconciled": "<harness> transcript", "found": …}`.

Pomiary zużycia są odtwarzane niezależnie od końca tury i emitowane przed jej
zamknięciem. Claude deduplikuje dostępne raporty wiadomości po ID i zachowuje
model wiadomości. Codex odtwarza tylko liczniki z potwierdzoną tożsamością modelu
obsługującego wywołanie. Bezmodelowy `token_count` oraz model żądany w
`turn_context` nie wystarczają po reroutingu: przypisanie ich do wybranego modelu
mogłoby ponownie naliczyć już zapisane zużycie rzeczywistego modelu.
Brak takiego dowodu pozostawia lukę w pokryciu, bez szacowania tokenów i kosztu.

### 3.6 Zmiana konfiguracji instancji

Każda zmiana efektywnej konfiguracji instancji obowiązuje od następnej tury.
Rozpoczęte tury, także dopiero przyjęte przez harness, i jego zadania w tle zachowują
migawkę, z którą wystartowały. Zapis ustawień nie przerywa ich i nie oznacza ich jako
`worker_restart`. Nowa praca czeka na drain wyłącznie zmienionej instancji; przerwanie,
steer i zatrzymanie zadania nadal trafiają do starego runtime'u.

Bezczynny runtime jest wymieniany od razu, zajęty po ostatniej turze i zadaniu.
Kolejne zapisy podczas drain składają się do najnowszej konfiguracji. Codex ma jeden
app-server per instancja i wznawia wątki przez `thread/resume`; Claude zamyka zachowane
procesy sesji, a Grok odtwarza proces ACP przed nową turą. Globalna wersja konfiguracji
nie restartuje niezmienionych instancji. `ConfigApplied` oznacza przyjęcie konfiguracji,
nie zakończenie drain każdej instancji.

Przełączenie Device login ↔ Proxy zachowuje id instancji i magazyn sesji
(`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, trwały katalog sesji Groka). Dotyczy także `native`
i instancji z wątkami. Jawna zmiana katalogu lub wyboru własnego logowania może wskazać
inny magazyn; worker nie przenosi automatycznie jego zawartości.

Regresje: `tests/integration/instance-changes.test.ts` używa rzeczywistego gatewaya,
workera, PostgreSQL i protokołów adapterów z deterministycznymi lokalnymi CLI.
Sprawdza starą/nową konfigurację, wznowienie, drain tła, liczbę restartów, izolację
instancji oraz brak sekretów w raportach, audycie i logach.

### 3.7 Opcja na później: host wątków niezależny od workera

Procesy dostawców w osobnym procesie, który przeżywa restart procesu workera. Worker po aktualizacji podłącza się do niego przez lokalny socket. Daje aktualizację workera bez przerywania długich tur, ale sporo kosztuje: osobny proces, IPC, własny cykl życia. Wracamy do tego, jeśli drain okaże się niewystarczający.

## 4. Gateway

### 4.1 Jeden gateway na lokalny plik

Proces gatewaya utrzymuje wyłączną blokadę `.lifecycle` obok pliku bazy. Po jego zakończeniu nowy proces otwiera tę samą bazę. Trwałe komendy, kursory i dzierżawy pozostają na dysku. Workery buforują niepotwierdzone zdarzenia we własnych dziennikach do ponownego połączenia. [Blokada procesu](../packages/db/src/sqlite-lifecycle.ts)

Klient SQLite włącza WAL, `synchronous=FULL` i klucze obce. Transakcja `BEGIN IMMEDIATE` rezerwuje zapis przed odczytem stanu potrzebnego do przyznania dzierżawy. Warunki dotyczące właściciela, rewizji, tokenu lub epoki pozostają częścią operacji. Po błędzie transakcji kolejne żądanie zapisu dostaje połączenie pisarza po wycofaniu zmian. [Klient](../packages/db/src/sqlite-client/index.ts) · [Testy współbieżności](../packages/db/test/sqlite-client.test.ts)

#### Połączenia SQLite gatewaya

Odczyty wykonywane w transakcji widzą
niezatwierdzone zmiany na połączeniu pisarza. Niezależny `SELECT` na pliku WAL
widzi dane zatwierdzone w chwili rozpoczęcia odczytu. Otwarty kursor utrzymuje
ten obraz do zakończenia strumienia. Nowy odczyt po `COMMIT` widzi wynik zapisu.

Adapter domyślnie otwiera cztery połączenia tylko do odczytu z `query_only=ON`.
`SqliteOptions.readConnections` określa ich liczbę. Wartość zero oraz baza
`:memory:` oznaczają jedno połączenie pisarza. Każde połączenie ma funkcje
schematu. Wyjątki nadawane przez `withSqliteContext` obowiązują w jego transakcji.
Zakończenie runtime zamyka najpierw czytniki, a następnie pisarza.

Do puli trafia pojedynczy, jednoznaczny odczyt poza transakcją, również z `WITH`.
Sterowanie transakcją, zapisy, niejednoznaczne instrukcje i odczyty stanu
połączenia, w tym `PRAGMA`, wykonuje pisarz. Po zmianie ustawień sesji, dołączeniu bazy lub utworzeniu
obiektu tymczasowego dalsze odczyty tej sesji pozostają na pisarzu.
Ponowne wejście przez świeży runtime z aktywnego kontekstu pisarza zachowuje
kolejkę i detekcję zakleszczenia. Jawne `detachSqliteLease` pozwala rozpocząć
niezależny odczyt zatwierdzonych danych.

Przy pliku WAL gateway może zlecić zapytanie osobnemu wątkowi Bun przez
`withSqliteReadOffload`. Wyszukiwanie wątków i tematów Slack ma budżet 2 s,
odczyt ścieżek do pomiaru miejsca na dysku 1 s, a strony historii 5 s na zapytanie.
Oczekiwanie na połączenie wchodzi do budżetu pierwszego zapytania. Po przekroczeniu budżetu
wywołujący dostaje `SqlError`. Funkcja postępu SQLite sprawdza flagę anulowania
co 1000 instrukcji maszyny wirtualnej. Wątek kończy poprzednie zapytanie przed
przyjęciem kolejnego. Przy zamykaniu gateway czeka na zamknięcie połączenia i wątku.

Migawki transkryptu, oczekujących interakcji i historii dostawcy mogą korzystać
z jednej transakcji odczytu w tym wątku. Jeżeli wywołujący ma już transakcję zapisu,
widzi własne zmiany i ustawienia wyzwalaczy na pisarzu. Projekcje publikujące
odwołania do dużych treści i czynności retencji zachowują transakcję zapisu.
[Test budżetu i izolacji migawki](../packages/db/test/sqlite-read-worker.test.ts)

### 4.2 Outbox komend

Rewind zapisuje zamiar (`thread_rewinds`) i komendę w tej samej transakcji,
pod blokadą przyjęć wątku. `rewind_pending_id` blokuje kolejkę i nowe wejścia,
także po restarcie gatewaya. Worker pamięta wynik jak inne komendy. ACK outboxa,
przełączenie sesji i oznaczenie zastąpionych tur stanowią jeden commit; utrata
połączenia odtwarza wynik bez drugiego rewindu. Powtórny fork po awarii workera
przed zapisem wyniku może pozostawić nieużywaną sesję natywną, ale nie zmienia
historii źródła. Spóźnione zdarzenia zastąpionych tur zostają w audycie bez
ponownego otwarcia pracy. Upserty tur i zdarzenie `thread_rewound` idą przez
dotychczasowy journal seq, bez resetu historii lub pełnego snapshotu.

```mermaid
sequenceDiagram
    autonumber
    participant UI
    participant G as Gateway
    participant DB as SQLite gatewaya
    participant W as Worker

    UI->>G: SendMessage(thread_id, client_request_id)
    G->>DB: Zapis tury i komendy StartTurn
    DB-->>G: COMMIT
    G-->>UI: Potwierdzenie przyjęcia
    G->>DB: Sprawdzenie stanu komendy i zapis próby dostarczenia
    G->>W: Command(command_id)
    W-->>G: CommandResult
    G->>DB: Zapis wyniku komendy
    G-->>UI: Aktualizacja subskrypcji
```

- Każda komenda ma `expires_at` zależne od typu. `InterruptTurn` i `UnloadThread` mają sens krótko. `CreateThread` i `StartTurn` mogą czekać na powrót workera. Po upływie terminu gateway stosuje [zasady odzyskiwania startu](#34-start-po-awarii) dla `StartTurn`.
- Po `Welcome` instancja dosyła komendy `pending` i `delivered`, które nadal można dostarczyć. Worker deduplikuje po `command_id` i odsyła zapamiętany wynik.
- Przy próbie dostarczenia `StartTurn` i `SteerTurn` gateway sprawdza wątek i profil sandboxa przed aktualizacją komendy. Na SQLite transakcja zapisu wyklucza równoczesną zmianę archiwizacji lub usunięcie wątku podczas tego sprawdzenia.
- Dostarczanie komend w tle obejmuje także zapis ACK i obsługę wyniku. Zamknięcie runtime'u gatewaya przerywa tę pracę bez nieobsłużonego odrzucenia Promise ani logu błędu przerwania. Jeśli zapis ACK nie został zatwierdzony, komenda pozostaje w outboxie i wraca po reconnect. Błędy bazy lub rozliczenia wyniku są logowane bez treści komendy.
- **Własność połączenia:** `worker_connections(worker_id, instance_id, epoch)`. Nowe połączenie podbija `epoch`, a gateway zamyka poprzednie łącze. Wynik komendy z nieaktualnego `epoch` jest ignorowany.

- **Jedna tura startuje raz.** Planista tur działa z wielu miejsc naraz (koniec tury, nowa wiadomość, ponowienie po połączeniu). Unikalny indeks `worker_commands_one_start` dopuszcza jeden żywy `StartTurn` na turę; przegrany przebieg uznaje, że turę wystartował ktoś inny (wcześniej dwa przebiegi mogły wystartować tę samą turę dwa razy).
- **Kolizja z turą harnessu nie jest błędem tury.** Worker kolejkuje starty per wątek za działającą turą. Jeśli start mimo to zostanie odrzucony jako „already running” (także przez starszy worker), gateway zapisuje wynik odrzuconej komendy i jej następcę w jednej transakcji pod blokadą wątku. Nowe `command_id` omija zapamiętaną odmowę; `turn_id`, notatki, kolejność i pierwotny termin pozostają te same. Następca czeka w outboxie przed ponowieniem po sekundzie i przeżywa restart w tym oknie. Powtórzony wynik nie tworzy kolejnego następcy. Zamknięty wątek ani zakończona tura nie dostają ponowienia. Licznik diagnostyczny `Turn starts requeued` (44) i log `turn_start_requeued` nie zawierają treści wejścia ani błędu harnessu.

### 4.3 Transkrypt i zdarzenia live

- Raporty zużycia z jawnym zakresem jednej tury aktualizują licznik deduplikacji
  i agregat godzinny w transakcji przyjęcia zdarzenia, przed ACK. Powtórzenie
  journalu ani końcowy raport nie naliczają drugi raz tych samych tokenów.
  Agregaty nie mają kaskady do wątku ani tury: archiwizacja, rewind, przeniesienie
  i trwałe usunięcie historii nie cofają naliczonego zużycia. Szczegóły pokrycia
  i synchronizacji połączonych komputerów: [usage.md](usage.md).
- `INSERT ... ON CONFLICT (thread_id, seq) DO NOTHING`, `EventAck` po commicie (już w protokole).
- **Błąd zdarzenia dotyczy jego wątku.** Zdarzenia są zapisywane w transakcji na wątek (`Ingest`). Gdy zapis wątku się nie uda, ten wątek nie dostaje `EventAck`, a jego kolejne zdarzenia na tym połączeniu są pomijane (żeby nie trafiły do bazy w złej kolejności). Pozostałe wątki są zapisywane i potwierdzane. Gateway prosi workera o ponowne połączenie (`Drain`, 10 s), a worker wysyła niepotwierdzone zdarzenia ponownie ze swojego dziennika.
- **Utracone `turn_finished`.** Dostawca prowadzi jedną turę naraz w wątku. Gdy zaczyna kolejną, a tura w bazie nadal jest `running` (np. po awarii dostawcy), gateway zamyka ją jako `interrupted` (`superseded`). Wcześniej ten stan łamał `turns_one_running` i zatrzymywał cały strumień workera (zdarzenie, które po każdym połączeniu psuło zapis od nowa).
- Gateway publikuje zatwierdzone zdarzenia do subskrybentów w swoim procesie. Po ponownym połączeniu UI może wznowić odczyt zapisanej historii od swojego `seq`.

### 4.3.1 Siatka bezpieczeństwa: settle i sweep

**Zaimplementowane:** `Ingest.settle`, `GatewayCore.sweep` (start gateway i co 5 minut). Cokolwiek zgłosił worker, gdy tura osiąga stan końcowy (`turn_finished`, koniec utraconej tury po `Hello`, `TURN_NOT_RUNNING`, tura, która nie mogła wystartować), gateway:

- zamyka jako `interrupted` każdy item tej tury nadal `in_progress` (także zagnieżdżone, rozumowanie, wywołania narzędzi) oraz itemy bez tury, gdy żadna tura wątku nie działa. Wyjątki: zadania w tle (`background_task`, żyją poza turą; kończy je worker razem z procesem) i komenda, którą takie zadanie kontynuuje (`source_item_id`). Zamknięcie to zdarzenie gateway (`thread_events.origin = 'gateway'`, powód w `raw`: `{"settled_by": "gateway", "reason": …}`), publikowane do UI jak każde inne;
- oznacza oczekujące interakcje zakończonych tur jako `expired`;
- odzyskuje steery `pending`/`accepted` bez itemu `user_message` w zakończonej turze, również bez `steer_dropped` od workera: wiadomość użytkownika trafia raz do kolejki, a notatka platformy wraca do własnej ścieżki dostarczenia. Sweep wyszukuje je także w już bezczynnych wątkach;
- przywraca `idle` wątkowi, który tylko wygląda na zajęty albo zepsuty: `running`/`waiting_input` bez działającej tury (sweep: dopiero po 60 s bez zmian i bez `StartTurn` w drodze), `interrupted`, `failed` z wątkiem dostawcy; kolejka wątku rusza.

Sweep szuka tych samych niespójności w całej bazie i naprawia je tak samo (powód `sweep: the item's turn is over`). Jest idempotentny. Spóźnione zdarzenia workera (np. wynik jego rekoncyliacji) nadal ustawiają prawdziwy stan: `item_completed` zastępuje zamknięcie, `turn_finished` zastępuje koniec.

Po trwałej odmowie `StartTurn` gateway podejmuje kolejkę jeszcze podczas obsługi
wyniku komendy. Jeśli porządkowanie stanu tury już pobudziło kolejkę, obsługa
wyniku korzysta z tego pobudzenia. Obowiązują zwykłe warunki gotowości wątku.

### 4.3.2 Skutki po zapisie zdarzeń

Przyjęcie paczki zdarzeń ma dwie fazy:

1. **Zapis trwały.** Gateway odczytuje przydziały tur botów dla całej paczki. `BotStore` weryfikuje przydział workera, tury i bota podczas zapisu. Zwykłe zdarzenia przechodzą wzbogacenie konektorów i `Ingest.ingest` w transakcji na wątek. Błąd przed zapisem pozostawia zdarzenia w dzienniku workera. Gateway loguje `worker events not stored … reason retry_pending`, zwiększa licznik 41 i ponawia zapis w kolejce danego wątku.
2. **Skutki po commicie.** Po commicie gateway wysyła `EventAck`, a następnie publikuje zdarzenia, interakcje, tury, steery, cel i nagłówek wątku. Wykonuje też settle po końcu tury i pobudza kolejkę (`pump`). Na koniec dostarcza raporty szyny agentów (`onTurnFinished`, przekazanie interakcji rodzicowi), notatki zadań w tle i notatki checków CI. Każdy krok działa niezależnie, więc błąd jednego nie zatrzymuje następnych. Dostawy notatek zadań w tle i checków CI zgłaszają w tej ścieżce swoje błędy, choć wywołane samodzielnie (timer, zwolnienie steera) tylko je logują.

Błąd w drugiej fazie nie cofa `EventAck` i nie jest raportowany jako niezapisane zdarzenia. Ponowienie paczki i tak by nie pomogło: deduplikacja `event_id` zwraca pustą listę zapisanych zdarzeń, więc skutki nie wykonałyby się drugi raz. Gateway loguje `post-ingest effects failed: … repair scheduled` i zwiększa licznik diagnostyczny 52. Następnie planuje celowaną naprawę wątku (`core/thread-repairs.ts`):

- jeden wpis na wątek; kolejne błędy dołączają swoje tury, steery i wejścia shell do zaplanowanego przebiegu;
- przebieg po 100 ms, a po kolejnych błędach po 0,5 s, 2 s, 5 s i 15 s; potem wpis znika z logiem i zostaje okresowy sweep. Praca zgłoszona w trakcie nieudanego przebiegu dostaje nowy komplet prób, także gdy był to przebieg ostatni;
- przebieg odczytuje stan z bazy i jest idempotentny: settle wątku (po końcu tury bez progu 60 s, w innym wypadku z progiem sweepu), ponowna publikacja i przekazanie oczekujących interakcji, uprawnienia tur ze zmianą trybu, tury i steery z paczki, cel, nagłówek wątku, `pump`, `onTurnFinished` zakończonych tur, notatki zadań w tle, po starcie tury notatki checków CI oraz zapis żądania wykrycia PR na GitHubie;
- raport albo przekazane pytanie mogły zostać zapisane u odbiorcy (`notify_status` `delivered`/`steering`, tura z `interaction_request_id`) mimo błędu jego pobudzenia. Ponowne `onTurnFinished` już ich nie wybiera, dlatego przebieg odczytuje tych odbiorców, ponownie wysyła ich steer i pobudza ich kolejkę;
- steer z notatkami (notatki zadań w tle, checków CI albo powiadomienie szyny) zapisany przed nieudaną wysyłką do workera zostaje w stanie `pending`, a jego notatki w stanie `steering`. Dostawa wybiera tylko notatki oczekujące, dlatego przebieg ponownie zapisuje w outboxie komendę `SteerTurn` każdego oczekującego steera z notatkami tego wątku, pod oryginalnym ID steera, i uruchamia jej dostawę. Komenda ma ID steera, więc ponowny zapis niczego nie dubluje. Przebieg nie czeka na potwierdzenie z łącza, bo worker może być offline i outbox dostarczy komendę po jego powrocie. Kończy się sukcesem dopiero wtedy, gdy komenda jest trwale zapisana w outboxie;
- zamknięcie gatewaya (`stopSweep`) zatrzymuje najpierw naprawy: kasuje zaplanowane timery, czeka na trwający przebieg, a później zaplanowane naprawy pomija. Potem zatrzymuje timery notatek zadań w tle i checków CI i nie przyjmuje nowych dostaw (także odroczonych po zwolnieniu steera albo z późnego zdarzenia workera). Czeka na trwający tick, również nieudany, i opróżnia dostawy w toku, także te uruchomione przez kończącą się dostawę. Błąd zatrzymania jednej z tych usług nie pomija opróżnienia drugiej. Dopiero wtedy zamyka runtime bazy. Pominięte dostawy nie giną: notatki są trwałe i dostarcza je następny start.

Nieudany zapis żądania wykrycia PR (opóźniony o 1 s) jest logowany i planuje naprawę wątku, która zapisuje je ponownie.

Zwolnienie steera z notatkami zadań w tle uruchamia ponowną dostawę notatek dopiero po commicie i na nią nie czeka. Dostawa tworzy turę i pobudza kolejkę, a `pump` zwalnia następny niedostarczony steer tego wątku. Gdyby zwolnienie czekało na dostawę, dwa takie steery czekałyby na siebie nawzajem.

Zdarzenia na żywo (`ThreadUpdate.event`) nie są publikowane ponownie: UI wznawia odczyt historii od swojego `seq`. Diagnostyczne linie `turn_started`/`turn_finished` pochodzą tylko z pierwszego przebiegu. Gdy łącze nie przyjmie `EventAck` po commicie (wyjątek albo zamknięty kanał), gateway loguje `worker events stored but not acknowledged`, wykonuje skutki i ponawia paczkę. Ponowienie deduplikuje zdarzenia i potwierdza je jeszcze raz. Diagnostyka opóźnienia ACK (22) liczy tylko potwierdzenia przyjęte przez łącze. Zdarzenia tur botów mają osobną ścieżkę, z tymi samymi zasadami: błąd wysłania ACK po zapisie przez `BotStore` nie jest raportowany jako niezapisane zdarzenie (41), a powtórzone zdarzenie jest potwierdzane ponownie i znów pobudza kanał przeglądu.

[Test naprawy](../tests/integration/post-ingest-repair.test.ts)

### 4.3.3 Diagnostyka granic tur

`turn_started` ze stanem `running` opisuje zdarzenie startu. Gateway może później zamknąć turę np. po starcie innej tury dostawcy lub na podstawie `Hello.running_turns` bez osobnego zdarzenia końca od workera.
`message_decision` z powodem `no_running_turn` oznacza, że w transakcji przyjęcia gateway nie znalazł celu dla steera i zlecił nową turę. Worker osobno sprawdza, czy poprzednia tura zwolniła wątek. Jeśli musi czekać, raz na dostawę zapisuje `turn_waiting_for_previous`. Po opublikowaniu końca poprzedniej tury może wykonać to samo polecenie. Ten mechanizm działa niezależnie od odzyskiwania wygasłych poleceń `StartTurn` po 24 godzinach.

Diagnostyka granic tur: gateway zapisuje pojedyncze linie JSON `message_decision`
(nowa tura / steer / kolejka i powód), `steer_delivery` (przyjęcie RPC, potwierdzone
wejście, fallback), `turn_started` i `turn_finished` (`source` = `trigger`, np.
`user`, `agent_bus`, `background_task`). Pola zawierają identyfikatory i stany,
bez treści wejść, odpowiedzi, ścieżek i błędów dostawcy. Adapter Codexa ostrzega
`codex_late_turn_event` raz na zakończoną turę, gdy przyjdzie późny output modelu
lub ponowne zdarzenie cyklu tury. Sam komunikat `process governor saturated`
nie wskazuje opóźnienia wejścia do istniejącego app-servera: te RPC nie tworzą
procesów. Nowy proces harnessu może dostać back-pressure, a krótkie operacje
przygotowania mogą czekać na własne sloty; liczba `active` nie jest liczbą subagentów.

### 4.4 Tury agentów czatowych

- Tury wątków `runtime = gateway` (`turns`) są kolejką z dzierżawą. Przejęcie rezerwuje pracę do `lease_until`, a heartbeat przedłuża termin.
- Każde wywołanie narzędzia przez agenta czatowego jest zapisywane z wynikiem, zanim tura pójdzie dalej. Powtórzona tura nie wykonuje drugi raz narzędzia, które ma zapisany wynik.
- Po awarii dzierżawa wygasa i ponownie uruchomiony gateway może podjąć turę od ostatniego zapisanego stanu. Delty z przerwanej próby są ulotne. UI dostaje zdarzenie „ponowienie tury”.

### 4.5 Szyna agentów

- `agent_bus_calls.id = call_id`. Worker po ponownym połączeniu ponawia `AgentToolCall`; gateway zwraca zapisany wynik zamiast wykonywać drugi raz (nie powstaje drugi wątek boczny).
- Powiadomienia zwrotne to outbox (`notify_status = pending` → `delivered` z turą w wątku wywołującym). Przeżywają restart gateway.
- `wait_threads` jest ograniczone w czasie i tylko czyta stan, więc przerwanie go niczego nie psuje.
- Gateway atomowo rezerwuje termin harmonogramu w bazie. Przed zapisem wyniku sprawdza właściciela dzierżawy i termin wystąpienia. Po przestoju harmonogram cykliczny odpala jedną turę nadrabiającą (albo pomija zaległe przy `missed_policy = skip`), a następny termin liczy się od teraz.
- Szczegóły: [agent-bus.md](agent-bus.md#8-trwałość).

### 4.6 Drain instancji gateway

```mermaid
sequenceDiagram
    autonumber
    participant O as Kontroler usługi
    participant G as Gateway (stara wersja)
    participant W as Workery
    participant UI
    participant G2 as Gateway (nowa wersja)

    O->>G: SIGTERM
    G->>G: Zakończenie przyjmowania nowej pracy
    G->>W: Drain
    G->>UI: Zakończenie strumieni
    G->>G: WorkerLink.shutdown(), server.close(grace)
    G-->>O: Koniec procesu, zwolnienie blokady
    O->>G2: Start na tym samym pliku
    W->>G2: Ponowne połączenie i dosłanie dziennika
    UI->>G2: Wznowienie subskrypcji
```

Agenci na workerach mogą pracować podczas restartu gatewaya. Zdarzenia czekają w dzienniku workera na potwierdzenie.

Gateway serwerowy i lokalny zatrzymują harmonogram sprzątania worktree i przerywają odczyt stanu
od workera oraz sprawdzanie merge przez GitHub lub konektor. Pozostałe worktree zostaną ocenione
przy kolejnym starcie lub po ponownym połączeniu workera. Jeśli gateway rozpoczął już rezerwację
usunięcia worktree lub gałęzi, czeka na wynik tej operacji. Po utracie łącza rezerwacja umożliwia
rozliczenie polecenia po jego identyfikatorze. Gdy zatrzymywanie zadania w tle trwa co najmniej
5 s, gateway zapisuje w logu nazwę zadania i czas zakończenia.

### 4.6.1 Przeniesienie całej instalacji gatewaya

Operacja przeniesienia zapisuje w bazie gatewaya identyfikator i stan `draining`.
Przed przyjęciem ruchu nowy proces gatewaya sprawdza stan operacji. Cykliczne sprawdzanie blokady
zaczyna się przed otwarciem pierwszego nasłuchu i działa również podczas startu
wbudowanego webu i aktualizatora. Wykryta blokada obowiązuje od razu. Zamykanie
czeka na zakończenie rozpoczętych czynności startowych, a kolejki w tle ruszają
dopiero po starcie i potwierdzeniu gotowości przez mechanizm blokady. Instancje po
odczytaniu blokady uznają sondę HTTP `/healthz` za niegotową, przestają przyjmować
nowe RPC użytkowników i pauzują harmonogram, odbiór zewnętrznych wiadomości,
uruchamianie tur z kolejki i pobieranie kolejnych tur botów. Działające łącza
workerów przyjmują zdarzenia i potwierdzenia. Odpowiedzi na zgody i polecenia
zatrzymania działają także podczas opróżniania.

Podczas przenoszenia bazy SQLite proces utrzymuje blokadę `.lifecycle`. Po odczycie `draining` sprawdza trwające tury, zadania w tle i wysłane komendy startu. Po zakończeniu pracy przejmuje blokadę zamknięcia. Operator może zatwierdzić przeniesienie dopiero po zwolnieniu blokady procesu i ponownym sprawdzeniu identyfikatora oraz stanu operacji. [Blokada przeniesienia](../apps/gateway/src/migration/sqlite-fence-operator.ts)

Gateway kończy pracę po zapisaniu wyników uruchomionych tur i zadań w tle,
obsłużeniu poleceń w drodze i zamknięciu usług. Zapis w kolejce oraz polecenia
niewysłane pozostają w bazie. Stan `drained` oznacza, że operator uzyskał wyłączny dostęp do zatrzymanego gatewaya i sprawdził brak aktywnej pracy. Próba dostarczenia
`StartTurn` bez rozstrzygnięcia może opóźnić ten stan. Po awarii z pozostawioną
aktywną pracą operator może cofnąć operację przed zatwierdzeniem źródła i
przywrócić usługę, żeby worker mógł wznowić dostarczanie zdarzeń.
Potwierdzenie cofnięcia blokady przekazuje informację, czy gateway rozpoczął
już zamykanie usług. Koordynator może użyć tej informacji, żeby zsynchronizować
ponowne uruchomienie źródła z końcem zamykania procesu.

Końcowe archiwum zawiera wiersz `drained`. Odtworzenie do celu zapisuje w tej
samej transakcji potwierdzenie odtworzenia o identycznym identyfikatorze
operacji. Po zatwierdzeniu przeprowadzki na źródle stan `committed` blokuje
jego start bezterminowo. Uwierzytelniona aktywacja może usunąć odziedziczoną
blokadę tylko z bazy zawierającej potwierdzenie odtworzenia tej operacji.
Przebieg wdrożenia opisano w [deploy.md](deploy.md).

### 4.7 Stany tury i wątku

Tura kończy się w jednym z trzech stanów (`turns.status`; `queued`/`running` przed końcem, `cancelled` dla tury z kolejki, która nie wystartowała):

| Stan | Znaczenie | Źródło (`ui.Turn`) | Treść |
|---|---|---|---|
| `completed` | harness skończył turę | — | wynik w itemach |
| `interrupted` | turę przerwano | `interrupt_source`: `user` (ktoś poprosił przez platformę: użytkownik, agent rodzica) albo `system` (zdarzenie systemowe: restart workera w trakcie tury, drain, gateway kończy turę, której worker nie prowadzi, `superseded`) | `interrupt_reason` |
| `failed` | prawdziwy błąd | `error_source`: `platform` (nasza strona: gateway, worker, adapter, dziennik, baza, utracone połączenie, tura, która nie mogła wystartować z naszego powodu) albo `harness` (Codex/Claude zgłosił błąd: 401, limit, błąd modelu, proces harnessu zakończył się błędem) | `error` (dokładny komunikat), `error_code` (np. `http_connection_failed:401`, `usage_limit_reached`, `error_max_turns`, `process_exit`, kod komendy workera) |

Worker podaje źródło w `TurnFinished.source` i `error_code`; starszy worker bez źródła: przerwanie = `user`, błąd = `harness`. Nieudany `StartTurn`: `HARNESS_ERROR` (Codex odpowiedział błędem) → `harness`, inne kody → `platform`. Późniejszy `turn_finished` z innym wynikiem przepisuje stan, źródło i treść.

**Macierz rekoncyliacji** (kto decyduje o stanie tury, której koniec worker przegapił):

| Co mówi transkrypt harnessu | Przyczyna po stronie workera | Wynik |
|---|---|---|
| harness skończył turę (`task_complete`, zatrzymany ostatni wpis asystenta) | dowolna | `completed`, z itemami, których worker nie przekazał |
| harness zapisał błąd (`task_complete.error`, `isApiErrorMessage`) | dowolna | `failed` / `harness`, komunikat i kod harnessu |
| harness zapisał przerwanie, platforma o nie prosiła | dowolna | `interrupted` / `user` |
| harness zapisał przerwanie, nikt o nie nie prosił | worker zginął | `interrupted` / `system`, `worker restarted mid-turn (the harness stopped the turn: …)` |
| brak końca | systemd zgłosił `oom-kill` dla uruchomienia, które prowadziło turę | `interrupted` / `system`, `the worker service stopped because of memory pressure` |
| brak końca | worker zginął bez potwierdzonej przyczyny (restart, kill, zanik zasilania) | `interrupted` / `system`, `worker restarted mid-turn` |
| brak końca | proces harnessu zakończył się sam, worker żyje | `failed` / `harness`, `harness process exited …`, `process_exit` |
| brak transkryptu | jak wyżej | jak wyżej; otwarte itemy `interrupted` |
| — | błąd po naszej stronie (komenda nie wykonana, wątek nie powstał) | `failed` / `platform` |

**Wątek zostaje używalny po każdym z trzech stanów.** Koniec tury przywraca wątkowi `idle` (chyba że działa już nowsza tura), a wynik zostaje na turze. `failed` jako status wątku znaczy wyłącznie, że wątek nie powstał (brak wątku dostawcy, `status_detail` mówi dlaczego); takiego wątku nie da się używać. `interrupted` nie jest już ustawiany wątkom (zostaje w schemacie dla starszych wierszy; migracja 0013 i sweep przywracają `idle`). Stan aktywności dostawcy (`activity`) zmienia wątek tylko na `idle`, `running`, `waiting_input`; błąd wątku po stronie dostawcy (Codex `systemError`) nie blokuje wątku, bo następna tura go wznawia.

**Kontynuacja.** Tura przerwana przez system ma w UI akcję „Continue”: krótka wiadomość, która wznawia sesję harnessu z pełnym kontekstem (Codex `thread/resume`, Claude `resume`) i prosi o sprawdzenie, co już zrobiono, zanim cokolwiek z efektami ubocznymi zostanie powtórzone (zasada 6). Każda nowa wiadomość robi to samo.

„Retry” nieudanej tury wysyła tylko „Continue”. Worker zachowuje ostatnią niepustą
prośbę w lokalnym `retry_requests`, niezależnie od ACK zdarzeń. Pomija przy tym
„Continue” oraz instrukcję automatycznego wznowienia po OOM.
Gdy Codex nie ma rolloutu lub Claude nie ma transkryptu i musi utworzyć nową sesję,
retry przekazuje tę prośbę prywatnie w instrukcjach developera/systemowych wraz
z zaleceniem sprawdzenia wykonanych skutków. Wznowiona sesja korzysta z własnej
historii; Grok wymaga skutecznego `loadSession` i nie tworzy zastępczej pustej sesji.
Odtworzenie obejmuje zachowaną prośbę, nie pełny transkrypt utraconej sesji.
Wpisy sprzed wprowadzenia tego zapisu nie mają prywatnej kopii prośby.

## 5. UI

Lustra połączonych komputerów mają własny trwały dziennik unieważnień domu i zapisany per partner
kursor `epoch:revision`. Offline czytamy ostatnią zatwierdzoną generację; restart odbiorcy nie
usuwa historii ani kursora. Pełny resync podmienia generację atomowo, a urwany pozostawia starą.
Nie ma kolejki zdalnych zapisów: outbox workera opisany wyżej dotyczy wyłącznie domu wątku.
Szczegóły i ograniczenia zawartości plików: [etap 3 połączonych komputerów](linked-computers.md#konkretny-protokół-etapu-3).

- Subskrypcje wznawiane od ostatniego `seq`.
- Każda akcja użytkownika ma `client_request_id`. Ponowienie po zerwaniu połączenia lub podwójne kliknięcie nie dubluje komendy.

## 6. Baza gatewaya i migracja instalacji

Świeża instalacja tworzy bazę SQLite. Przy aktualizacji z PostgreSQL importer sprawdza historię migracji i odczytuje spójny obraz źródła. Kopiuje dane do pliku roboczego i sprawdza rekordy, liczniki, klucze obce oraz integralność pliku. Po publikacji osobny plik `.authority` wiąże instalację z identyfikatorem bazy. Przy restarcie brak opublikowanego pliku lub podmiana jego tożsamości zatrzymuje start. Kopia źródłowa PostgreSQL i dotychczasowy klucz szyfrowania są potrzebne przy odtwarzaniu stanu sprzed przełączenia. [Bootstrap](../packages/db/src/sqlite-bootstrap/index.ts) · [Testy przerwanego importu](../packages/db/test/sqlite-import-publication.test.ts)

Eksport SQLite używa `VACUUM INTO`, aby uzyskać spójne archiwum. Kopię offline wdrożenia wykonuje się po zatrzymaniu gatewaya, zachowując katalog danych, stan instalacji i klucz szyfrowania. Procedura aktualizacji zależy od sposobu uruchomienia. Starsze manifesty Compose z montowaniem tylko do odczytu wymagają instalatora na hoście. [Archiwum SQLite](../apps/gateway/src/migration/sqlite-archive.ts) · [Wdrożenie i kopie](deploy.md#sqlite-w-compose-i-systemd)

## 7. Kompatybilność wersji

- Proto zmieniamy tylko addytywnie (już w [protocol.md](protocol.md#wersjonowanie)).
- `Hello.capabilities`: worker zgłasza obsługiwane funkcje. Gateway nie wysyła komend, których worker nie zna.
- Okno wsparcia: gateway N obsługuje workery N i N-1.
- `thread_events.payload` ma wersję formatu (`format`).

## 8. Health i supervisor

- Gateway: `/livez` (proces żyje), `/readyz` (baza dostępna, nie trwa drain).
- Worker działa pod supervisorem systemowym: systemd user unit (Linux, Omarchy), launchd (macOS), usługa Windows. Supervisor wysyła SIGTERM (Windows: odpowiednik), czeka `drain_timeout + margines`, dopiero potem zabija.

## 9. Macierz awarii

| Zdarzenie | Co się dzieje | Utrata |
|---|---|---|
| SIGTERM gateway | drain (4.6); workery i UI łączą się ponownie | brak |
| SIGKILL gateway | workery i UI łączą się ponownie; dzierżawy tur czatowych wygasają i tury są powtarzane | brak potwierdzonych danych; delty w locie |
| SIGTERM worker | drain (3.3); tury dokończone albo czysto przerwane, dziennik opróżniony | brak; przerwana tura jest oznaczona |
| SIGKILL lub zanik zasilania workera | tura rozliczona z transkryptu harnessu po starcie ([3.5](#35-rekoncyliacja-z-transkryptu-harnessu)): koniec zapisany przez harness albo `interrupted` przez system (`worker restarted mid-turn`); itemy, których worker nie przekazał, dopisane; nic nie zostaje otwarte; kolejka rusza dalej; zdarzenia z dziennika dosłane po starcie | **reszta tury w toku** (harness ginie z workerem albo przerywa turę, gdy zamknie mu się wejście), efekty uboczne mogły zajść częściowo; „Continue” wznawia sesję |
| Proces harnessu kończy się sam (Codex app-server, Claude Code), worker żyje | tura rozliczona z transkryptu: zapisany koniec albo `failed` przez harness (`process_exit`); następna komenda dostaje nowy proces harnessu, wątek wznawiany | reszta tury |
| Niedostępny plik SQLite po przełączeniu | start zatrzymuje się przy weryfikacji tożsamości bazy. Workery buforują zdarzenia do przywrócenia dostępu | odzyskanie zapisanych danych wymaga sprawnej bazy lub jej kopii |
| Zerwanie sieci worker ↔ gateway | ponowne połączenie, dosłanie dziennika | brak |
| Przejściowy błąd bazy po zapisie i `EventAck` (publikacja, settle, `pump`, raporty szyny) | celowana naprawa wątku z bazy po 100 ms, ponawiana z backoffem ([4.3.2](#432-skutki-po-zapisie-zdarzeń)); po wyczerpaniu prób okresowy sweep | brak; zdarzenia na żywo UI dociąga z historii |
| Zerwanie sieci przy oczekującej zgodzie/pytaniu | gdy ten sam proces workera nadal prowadzi turę, interakcja pozostaje `pending` bez własnego terminu; po `Welcome` worker ponawia prośbę z tym samym `request_id`, gateway zachowuje jeden item i odsyła zapisaną odpowiedź (także udzieloną offline lub utraconą w drodze), worker stosuje ją raz; sweep/settle nie wygasza interakcji działającej tury | brak przy zachowaniu procesu workera; restart procesu podlega regułom [3.4](#34-start-po-awarii) |
| Aktualizacja CLI dostawcy na urządzeniu | nowe tury na nowej wersji (wznowienie wątku); restart Codex app-server przechodzi przez drain wątków | brak |
| Restart lub zerwanie łącza w trakcie przeniesienia wątku/bota na inny komputer | przed decyzją ruch jest cofany, po decyzji kończony; trwałe rekordy po obu stronach ([etap 8](linked-computers.md#konkretny-protokół-etapu-8)) | brak; zawsze dokładnie jeden dom |

## 10. Wpływ na dotychczasowe decyzje

- Gateway przechowuje komendy do workera offline w outboxie z `expires_at` zależnym od rodzaju komendy.
- `Scope`, finalizery i przerwania fiberów Effect wspierają zamykanie usług. W Effect 4.1.1 moduły `effect/workflow` i `effect/cluster` miały status `@stability unstable`. Outbox, dzierżawy i epoki połączeń mają własny format w bazie gatewaya.

## 11. Decyzje do podjęcia

1. **Polityka przerwanej tury.** Propozycja: przerwanie czyste (drain) wznawiamy automatycznie z wiadomością systemową o restarcie; przerwanie twarde (crash) czeka na decyzję użytkownika („Kontynuuj”), bo efekty uboczne mogły zajść częściowo. Ewentualnie konfigurowalne per agent. **Wdrożone:** po potwierdzonym OOM usługi gateway może raz wznowić rozmowę użytkownika ([3.4](#34-start-po-awarii)). Przy pozostałych twardych restartach użytkownik może kontynuować sesję wiadomością ([4.7](#47-stany-tury-i-wątku)).
2. **Domyślny `drain_timeout` workera** i zachowanie „update when idle”.
3. **Cele odzyskiwania.** Dopuszczalny wiek kopii zapasowej oraz czas odtworzenia serwera po utracie dysku pozostają do ustalenia.
4. **Mechanizm aktualizacji workera:** samoaktualizacja sterowana z gateway czy menedżer pakietów systemu.
