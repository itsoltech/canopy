# Model danych gatewaya

Status (2027-01-02, kod źródłowy). [Schemat 46](../packages/db/src/sqlite-schema/v46-storage.sql)
przechowuje skompresowane treści zdarzeń w `thread_events.payload_storage`
i ich pierwotny rozmiar w `payload_bytes`. Widok `thread_event_payloads`
zwraca oryginalny JSON w polu `payload` dla obu formatów zapisu.
[Kompresja](database-retention.md#kompresja-w-sqlite) · [Dostępność w wydaniach](release.md)

Status (2027-01-01, kod źródłowy). [Schemat 45](../packages/db/src/sqlite-schema/v45-messenger-posts.sql)
zapisuje treść i wersję [edytowalnych postów w komunikatorach](#edycja-postów-w-komunikatorach).
Dostępność w nightly, beta i stable zależy od [wydania](release.md).

Status (2026-12-28, kod źródłowy). Od [schematu 43](../packages/db/src/sqlite-schema/v43-show-timeline.sql)
gateway zapisuje żądania [`show_timeline`](agent-bus.md#oś-czasu-show_timeline) w `agent_bus_calls`.
Manifest, nagranie i dane warstw [podglądu Creative](./creative.md) pozostają na workerze.
Dostępność zależy od [wydania](release.md).

Status (2026-12-26, kod źródłowy). [Schemat 39](../packages/db/src/sqlite-schema/v39-autoresearch.sql)
dodaje tabelę `autoresearch_runs` dla [Autoresearch](autoresearch.md).
[Schemat 40](../packages/db/src/sqlite-schema/v40-autoresearch-trials.sql) wydziela próby i źródła.
[Schemat 41](../packages/db/src/sqlite-schema/v41-autoresearch-plans.sql) dodaje plany badań
z rozmów i szablony właściciela. [Schemat 42](../packages/db/src/sqlite-schema/v42-autoresearch-lifecycle.sql)
wiąże wątki z badaniami i zapisuje zlecenia sprzątania po ich usunięciu.
[Powiadomienia na telefonie](../packages/db/src/sqlite-schema/v42-research-push.sql)
obejmują wynik całego przebiegu i prośby agentów o decyzję.
Baza przechowuje metadane wersji plików [rozproszonego eksperymentu](autoresearch.md#badanie-rozproszone).
Zawartość plików pozostaje na workerach.
Dostępność zależy od [wydania](release.md).

- `autoresearch_runs` przechowuje konfigurację, stan pętli, identyfikator bieżącego
  żądania, statystyki, raport, rewizję i opcjonalny cache do 256 KiB. Dla partii
  zapisuje identyfikatory żądań maszyn z puli, przydziały agentów i prób, fazę
  każdego pomiaru, liczniki przesyłu i tymczasowy cache do następnej partii.
  Klucz tworzą identyfikator właściciela i UUID przebiegu. Złożony klucz obcy wiąże przebieg z projektem
  tego właściciela. Usunięcie workera, workspace’u lub wątku zachowuje badania.
  Fizyczne usunięcie projektu z bazy usuwa je kaskadowo.
- `autoresearch_trials` ma klucz złożony z właściciela, przebiegu i numeru próby.
  Próba może zawierać nazwę i identyfikator workera, liczniki transferu oraz
  listę ścieżek, rozmiarów i skrótów SHA-256 zapisanych wyników.
  Pola wyliczane z treści próby opisują jej rodzica, decyzję i czas pomiaru.
  `modified` to rewizja ostatniej zmiany. Przypięcie `marked` przetrwa zapis wyniku
  oczekującej próby. Przypięcie i zapis wyniku podnoszą rewizję przebiegu w tej
  samej transakcji co zmiana próby. Nieudana kontrola rewizji wycofuje zapis.
- `autoresearch_sources` ma jeden wiersz na adres URL w badaniu właściciela.
  Gateway dodaje tylko nowe adresy i zwiększa licznik o liczbę wstawionych wierszy.
- `autoresearch_plans` przechowuje wiadomość, konfigurację, miejsce pracy i czas zapisu
  każdej tury planowania. Indeks ułatwia odczyt pierwszej tury wątku. Złożony klucz
  obcy wymaga, by wątek należał do właściciela planu. Ustawienie `threads.deleted_at`
  usuwa plany tego wątku i blokuje kolejne zapisy.
- `autoresearch_templates` przechowuje nazwę, konfigurację i czas ostatniej zmiany
  szablonu. Indeks porządkuje szablony właściciela od ostatnio zmienionych.
  Usunięcie wątku zachowuje szablony. Usunięcie konta usuwa je kaskadowo.
- `autoresearch_threads` przypisuje wątkowi właściciela jedną rolę. Dla wątku planowania
  `run_id` ma wartość `NULL`. Wątki badacza, implementera i recenzenta wskazują przebieg
  tego samego właściciela. Jedną rolę w badaniu może pełnić kolejno kilka wątków.
  `worktree_id` wskazuje pierwotne worktree, jeśli można je potwierdzić.
  Osobne indeksy częściowe ułatwiają wyszukanie wątków według pierwotnego worktree
  i odczyt kolejki archiwizacji (`archive_done=0`).
  Wątek planowania omija tę kolejkę. Fizyczne usunięcie wątku lub przebiegu
  usuwa ich powiązanie.
- `autoresearch_deleted` zachowuje identyfikator właściciela i UUID usuniętego przebiegu.
  Pozwala rozpoznać ponowienie żądania usunięcia. Wyzwalacz blokuje
  spóźnione żądanie startu z tym samym identyfikatorem u tego właściciela.
- `autoresearch_cleanup` przechowuje zlecenia usunięcia prywatnych plików workera.
  Klucz obejmuje właściciela, projekt, workera, rodzaj zasobu (`asset` lub `scenario`)
  i jego identyfikator. Zlecenie zachowuje rozmiar, katalog roboczy i czas zapisu.
  Przetrwa usunięcie przebiegu oraz rejestracji workera.
- `autoresearch_worktrees` zachowuje identyfikator wątku, gałąź, commit bazowy
  i ścieżkę worktree po usunięciu powiązania z badaniem. Złożony klucz obcy
  wymaga zgodności właściciela z wpisem w `worktrees`. Usunięcie tego wpisu
  usuwa zlecenie. Indeks według właściciela i czasu następnej próby
  (`next_attempt_at`, milisekundy od epoki Unix) służy do wznawiania sprzątania.
- Indeksy obsługują historię, aktywne przebiegi, synchronizację, pochodzenie prób,
  decyzje, najlepszy wynik i przypięcia. Indeks `usage_counters_thread_turn` pozwala
  odczytać wszystkie liczniki jednej tury, także konsultacji doradcy.

Status (2026-12-21, kod źródłowy). [Schemat 38](../packages/db/src/sqlite-schema/v38-owner-push.sql)
ogranicza [push na telefon](notifications.md#push-na-ios-i-androidzie) do tur z wiadomością
właściciela. Widok `mobile_push_owner_turns` sprawdza autora i pochodzenie pierwszej
wiadomości lub wiadomości dostarczonej do trwającej tury. Pole `ownerSubmitted`
oznacza wysłanie np. sugerowanej odpowiedzi bez przypisywania właścicielowi autorstwa
tekstu (`humanAuthored`). Widok `mobile_push_owner_bot_turns` wymaga prywatnej wiadomości
wejściowej do tego bota w tej samej turze. Oba widoki służą do zapisu w kolejce
i kontroli przed wysyłką. Dostępność zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). [Schemat 37](../packages/db/src/sqlite-schema/v37-memory-note-review.sql)
dodaje lokalne tabele [przeglądu notatek](agent-memory.md#przegląd-wszystkich-notatek).
`memory_note_reviews` przechowuje zgodę, harmonogram, kursor i postęp właściciela.
`memory_note_review_runs` rejestruje próby i dzierżawy bez treści poleceń.
`memory_note_suggestions` wiąże propozycję i jej źródło z tym samym właścicielem
i zakresem. Zmiana rewizji albo usunięcie wpisu usuwa powiązane propozycje.
Przy [cytowaniu wątku](agent-memory.md#historia-wątków-i-subagentów) przechowuje
identyfikator tury, skrót wiadomości i położenie cytatu. Cytat jest odczytywany
na bieżąco z historii. Po odrzuceniu gateway czyści uzasadnienie i nową treść.
Także po aktualizacji i imporcie nowe tabele są puste.
Dostępność zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Schemat 35 dodaje [nazwy nadawców i kanałów](../packages/db/src/sqlite-schema/v35-messenger-names.sql) do [kart komunikatorów](bots.md#wspólna-rozmowa-i-adres-odpowiedzi). Gateway wiąże nazwę z kontem właściciela, kanałem i identyfikatorem autora. Pusty identyfikator autora oznacza kanał lub rozmówcę w wiadomościach prywatnych. Usunięcie konta lub zmiana jego tożsamości usuwa nazwy. Dostępność zależy od [wydania](release.md).

Status (2026-12-14, kod źródłowy). Gateway tworzy bazę SQLite w wersji schematu 31. Tabela [`discord_account_owners`](../packages/db/src/sqlite-schema/v31-discord-owners.sql) wiąże konto bota Discorda i właściciela instalacji z potwierdzonym użytkownikiem Discorda. Usunięcie konta, zmiana właściciela, dostawcy lub tożsamości bota usuwa powiązanie. Polecenia parowania i zgody na rozmowę pozostają w pamięci gatewaya. [Konfiguracja](bots.md#kanał-głosowy-discorda)

Status (2026-12-14, kod źródłowy). Schemat 30 zapisuje [automatyzacje, scenariusze testowe, historię uruchomień i powiązane wątki](#automatyzacje). Schemat SQLite wywodzi się ze schematu PostgreSQL po `0246_shared_bot_chat`. Numery migracji w historii poniżej opisują pochodzenie tabel i reguł. [Schemat SQLite](../packages/db/src/sqlite-schema/index.ts) · [Stan migracji i dostępność w wydaniach](migracja-sqlite.md)

Status (2026-12-13). Pole `threads.policy_paused_turn_id` wskazuje turę, po której gateway [wstrzymał kolejkę](execution.md#pauza-po-odrzuceniu-prośby).

Gateway aktualizuje istniejącą bazę SQLite w wersji 1 po sprawdzeniu jej tożsamości i katalogu. Zatrzymuje się, jeśli poprzedni gateway nadal posiada blokadę pliku. Zmiany kont Atlassian, historii kanałów Telegram i wpisów rozmów botów zatwierdza w jednej transakcji razem z numerem schematu. Błąd pozostawia bazę w wersji 1 do ponowienia aktualizacji. `migrate --sqlite-status` pozwala sprawdzić tożsamość bez aktualizacji schematu. [Aktualizacja SQLite](../packages/db/src/sqlite-schema/upgrade.ts)

Klient SQLite zapisuje zmiany replikacji przy zatwierdzeniu transakcji. Wycofanie
punktu zapisu usuwa również jego oczekujące wpisy dziennika. Jeśli kod kończy
transakcję przed zakończeniem zagnieżdżonej operacji SQL w innym włóknie Effect,
klient wycofuje transakcję. Kod uruchomiony przez `afterCommit` może rozpocząć
nową transakcję. Uprawnienia do wyjątków sprawdzanych przez triggery wygasają
na końcu bloku, który je nadał. [Klient SQLite](../packages/db/src/sqlite-client/index.ts)

Status (2026-12-01). Gateway zapisuje wiadomości subskrybowanych grup i kanałów
Telegrama oraz źródła wypowiedzi we wspólnej rozmowie bota. [Rozmowy botów](#rozmowy-botów)

Status (2026-11-30). Definicje ról agentów należą do projektu. Gateway przechowuje
ich Markdown i sprawdza rewizję przy zapisie. [Role projektu](agent-bus.md#role-projektu)

Status (2026-11-29). Migracja `0239_thread_inactivity_archive` zapisuje początek
okresu ochronnego po zmianie automatycznej archiwizacji lub przywróceniu wątku.
[Okres bezczynności](threads.md#automatyczna-archiwizacja-po-okresie-bezczynności)

Status (2026-11-28). Migracja `0237_acp_agents` dodaje harness `acp` z nazwanymi instancjami właściciela. Wątek zapisuje jawny `provider_profile_id`. Indeks `threads_acp_session` obejmuje worker, profil i natywny identyfikator sesji, dzięki czemu dwa różne programy mogą niezależnie nadać swoim rozmowom ten sam identyfikator. [Profile agentów ACP](configured-acp.md)

Status (2026-11-28). Migracja `0236_thread_provider_switches` zapisuje wykonawcę przy starcie tury. Tabela
`thread_provider_switches` wiąże zmianę z turą, komendą workera i granicą
widocznej historii. `threads.provider_binding_id` identyfikuje generację po zmianie dostawcy, rewindzie i Undo. [Zmiana dostawcy](thread-provider-switching.md)

Status (2026-11-28). Migracja `0235_codex_secret_session_rotation` pozwala zmienić
`threads.provider_thread_id` między turami Codexa po wydaniu sekretu lub loginu projektu.
Gateway zapisuje `project_secret_leases.value_released` przy wydaniu wartości na łącze.
Dla przydziałów sprzed migracji możliwe wydanie rozpoznaje po zapisanej próbie dostawy.
Trigger wiąże przydział zakończonej tury z poprzednią sesją i sprawdza oba identyfikatory
w zdarzeniu `thread_ready` od przypisanego workera. [Protokół workera](protocol.md)

Status (2026-11-25): migracja `0217_show_video` dopuszcza zapis potwierdzeń
`show_video` w `agent_bus_calls`. Nagrania korzystają z istniejącego storage
załączników i rezerwacji tabeli `thread_image_publications`.

Status (2026-11-25): migracja `0216_automatic_pr_notifications` zapisuje automatyczną obserwację PR
w `pr_check_watches` bez identyfikatora wywołania i terminu wygaśnięcia. Stan konfliktu zapobiega
ponownemu dostarczeniu tej samej notatki po restarcie lub konsolidacji.

Status (2026-11-24): migracja `0214_bot_message_reactions` zapisuje reakcje na prywatne
wiadomości w `bot_messages.reactions`. Reaguje tylko druga strona rozmowy.
`bot_turns.reaction_input` oznacza wejście modelu utworzone przy zmianie reakcji właściciela.
Zmiana reakcji i utworzenie wejścia odbywają się w tej samej transakcji.

Status (2026-11-24): migracja `0213_thread_worktree_switch` wiąże zmianę cwd i worktree z aktywną turą
i zapisuje jej źródłowy katalog na czas ochrony checkoutu i kontroli checkpointów.
Przy wykonywaniu oczekującej migracji funkcja przywraca poprzednią wartość
znacznika po zmianie worktree. Rola migracyjna może utworzyć funkcję ze zwykłymi
uprawnieniami do schematu. Opis dotyczy dawnej migracji PostgreSQL.

Status (2026-11-24): migracja `0211_project_secrets` dodaje
`project_secrets` z szyfrogramem identyfikowanym przez projekt i nazwę.
`project_secret_leases` przechowuje przydziały czasowe wraz z wątkiem,
turą, workerem, terminem i stanem dostawy. Podmiana wartości lub usunięcie
sekretu cofa jego przydziały. [Cykl życia i przechowywanie](secrets.md)

Status (2026-11-24): migracja `0210_bot_approval_restricted_thread` wiąże jednorazową
zgodę na `send_message` z docelowym wątkiem o odrębnym zakresie. Starsze karty mają
`NULL` w `bot_approvals.restricted_thread_id`.

Status (2026-11-24): migracja `0209_memory_reflection_hourly` dopuszcza interwał
60 minut dla [sprawdzania nawyków](agent-memory.md#refleksja).

Status (2026-11-23): migracja `0208_project_color` dodaje opcjonalny kolor projektu.
`projects.color` przechowuje znormalizowane `#rrggbb`. `NULL` oznacza brak własnego
koloru, a pusty ciąg zapisuje jawny powrót do doboru automatycznego.

Status (2026-11-22): migracje `0193_agent_memory` i `0194_thread_memory_audience`
dodają [pamięć wątków i botów](agent-memory.md), rewizje zakresów oraz
pochodzenie delegowanych wątków potrzebne do autoryzacji dostępu. Migracja
`0197_connector_project_access` zastępuje granty workerów grantami projektów.
Migracja `0200_bot_steer_senders` ponownie publikuje metadane dostarczonych steerów
botów w dzienniku replikacji, także dla historii forków. Klienci wznawiający od
zapisanego kursora dostają dane nadawcy zwykłą aktualizacją sekwencyjną.

Status (2026-11-19): zaimplementowany model, w tym kolejność modułów i zatrzymywanie pracy właściciela po ich wyłączeniu oraz migracje `0153_thread_notice_replication`, `0160_agent_hop_policy`, `0162_service_tiers`, `0164_usage_accounting`, `0165_usage_estimated_cost`, `0169_bot_chat_steer`, `0171_thread_permission_selection`, `0172_usage_activity`, `0173_module_goal_resume`, `0174_schedule_worktree_preparations`, `0176_message_delegating_bot` (rejestracja wywołań narzędzia w `agent_bus_calls`) i `0179_removed_branch_cleanup`.

Migracja `0192_gateway_onboarding` oznacza nowo inicjalizowaną bazę w tabeli
`gateway_onboarding`. Gateway zapisuje tam wersję pierwszego startu. Aktualizacja
istniejącej bazy tworzy pustą tabelę. Stan należy do instalacji i pozostaje lokalny
przy konsolidacji. [Reguły powitania](onboarding.md#1-pierwszy-wątek)
Dostępność nightly/beta/stable według [release.md](release.md).

Status (2026-11-21): `0187_thread_snooze` zapisuje usypianie wątków.
`threads.snoozed` z pustym `snoozed_until` oznacza uśpienie bezterminowe. Wątek
z terminem zapisuje moment wybudzenia w UTC (w migracji PostgreSQL użyto `timestamptz`). Gateway odczytuje
upływające terminy przez częściowy indeks po właścicielu i czyści je po wybudzeniu.
Zmiana nie nadpisuje statusu tury, uprawnień ani stanu odczytu właściciela.

Status (2026-11-20): migracja `0180_thread_blob_provenance` rozdziela dostęp do podglądów
od ochrony bajtów starszej historii. Migracja `0184_legacy_preview_grants` zachowuje
każdemu właścicielowi dostęp do obrazów dostępnych w jego historii przed tą zmianą.
Compose i Desktop Local używają osobnego logowania SQL
dla działającego gatewaya po jednorazowej migracji. Dostępność zależy od [wydania](release.md).

`thread_blobs.verified` uprawnia do odczytu w obrębie żywego drzewa i właściciela.
Gateway weryfikuje SHA-256 bajtów workera, wiąże je z jego dziennikiem, a dla nowych
workerów także z wątkiem. Zapis itemu potwierdza referencję pod blokadą przypisanego
wątku. Kolejność uploadu i zdarzenia dla workera podającego wątek może być dowolna.
Powtórzone zdarzenie korzysta z utrwalonej projekcji. Zweryfikowany import może zapisać
uprawnienie bezpośrednio. Taką samą kontrolę wykonuje odczyt końcówki wyjścia zadania w tle.

Migracja zachowuje dostęp do historycznej referencji, gdy lokalny załącznik lub miniatura
tego samego właściciela i wątku potwierdza hash rzeczywistych bajtów. Pomija pliki
z tury zastępczej dawnego importu. Migracja `0183` dodatkowo porównuje pełny obraz
z wyniku narzędzia w historii wątku z bajtami w magazynie i sprawdza ich SHA-256.
Obejmuje starsze formaty Codexa, Claude’a i Groka oraz wyniki MCP zapisane w itemie.
Migracja `0184` uznaje także wcześniejsze przypisanie obrazu do wątku, gdy wynik
narzędzia zawiera tylko ścieżkę lub skrót. Wykorzystuje dwa oznaczenia nadane przez
`0180`: `thread_blobs.retained_history` dla odwołania w zachowanej historii
oraz `blobs.legacy_retention_until` dla istniejącego wówczas pliku. Liczy się
obecność tego drugiego oznaczenia także po upływie jego daty. Migracja sprawdza
rozmiar, sygnaturę formatu PNG/JPEG/GIF/WebP i SHA-256 zawartości. Potwierdza
wyłącznie istniejącą parę wątek–obraz. Działa także po odtworzeniu kopii bazy
oraz przy wyłączonym workerze. Nowe powiązania podlegają weryfikacji uploadu.

Znaczniki `retained_history` chronią bajty utrwalonych
itemów i wersji historycznych do normalnego usunięcia ostatniej referencji, również gdy
worker pozostaje offline ponad 30 dni. Dotyczy to także hashy obecnych w migawkach
przeniesionych wątków. Późniejszy prawidłowy upload przywraca dostęp do wcześniej
niepotwierdzonej referencji zdarzenia. Osobno wygasają uploady oczekujące na zdarzenie
i kwarantanna. [Retencja bazy](database-retention.md)


Migracja `0177_github_pr_projection` dodaje opcjonalny `projected_summary_hash`
do `thread_pull_requests` i inicjalizuje go dla istniejących aktywnych powiązań.
Gateway uzgadnia podsumowanie osobno dla każdego powiązania, z uwzględnieniem
wybranego konta GitHub i jego rewizji dostępu.
Szczegóły odświeżania list PR opisuje [github.md](github.md#3-klient-gatewaya-cache-i-koszt).

W `user_settings.settings.modules.enabled` gateway zapisuje uporządkowaną listę
modułów właściciela: jeden lub dwa różne identyfikatory spośród `threads` i `bots`.
Pierwszy określa widok startowy. Brak sekcji w starszym JSON-ie daje kolejność
`["threads", "bots"]` bez zapisu ani zmiany wersji. Zapis przez
`UpdateUserSettings` zastępuje listę atomowo i wymaga aktualnego `expected_version`.

Gateway sprawdza tę samą listę przy przyjmowaniu pracy i po restarcie. Transakcja
przyjmująca zadanie najpierw bierze współdzieloną blokadę doradczą modułów danego
właściciela, a dopiero potem odczytuje ustawienia i blokuje wiersze pracy. Lokalny zapis
modułów oraz materializacja ustawień z połączonego komputera zajmują ją w trybie wyłącznym,
przed blokadą zegara konfiguracji. Rzeczywiste wyłączenie zapisuje polecenia zatrzymania
w outboksie w tej samej transakcji co preferencję. Przy ponownym włączeniu gateway wyznacza
najbliższy przyszły termin zaległych harmonogramów cyklicznych. Jednorazowe zachowują
pierwotny termin. Domyślna polityka `run_once` wykonuje zaległe zadanie raz, a `skip`
pomija je po przekroczeniu tolerancji opóźnienia. Sama zmiana kolejności lub ponowny zapis tej samej listy zachowuje
stan pracy. Lokalne pole `user_settings.settings.suspendedModule` zapisuje moduł,
dla którego gateway wykonał zatrzymanie. Przy starcie gateway porównuje je z preferencją
przed otwarciem połączeń. Pozwala to zatrzymać istniejącą pracę po aktualizacji
z wersji obsługującej tylko widoczność bez powtarzania poleceń przy kolejnych restartach.

Migracja `0173_module_goal_resume` dodaje do `goals` znacznik
`resume_after_module_enable`. Gateway ustawia go dla aktywnych celów, które sam
wstrzymał przy wyłączeniu Threads. Przywrócenie modułu wznawia te cele po posprzątaniu
sesji workera. Cele wstrzymane przez użytkownika zachowują swój stan.

Migracja `0179_removed_branch_cleanup` dodaje `worktrees.branch_cleanup_source`.
Gateway zapisuje tu pierwotną komendę usunięcia, gdy worker potwierdził usunięcie
czystego, zarządzanego worktree i pozostawił gałąź do późniejszego sprawdzenia.
Komenda przechowuje nazwę gałęzi, oczekiwany HEAD i bazę. Indeks częściowy obejmuje
tylko wiersze z takim potwierdzeniem. Podczas próby usunięcia gałęzi
`removal_token` przechowuje identyfikator komendy workera. Po utracie odpowiedzi
gateway używa tego identyfikatora do uzgodnienia wyniku. Flaga
`branch_cleanup_authorized` zapisuje zgodę na usunięcie gałęzi wraz z worktree.
Indeks częściowy po `worker_id` pozwala triggerowi `require_available_thread_branch`
sprawdzić trwające rezerwacje przy tworzeniu i przywracaniu wątku oraz przypisywaniu
mu przygotowanego worktree. Ochrona obowiązuje również podczas rozłączenia workera. Potwierdzone usunięcie
gałęzi usuwa wpis z indeksu i zapisuje audyt w jednej transakcji.

Migracja `0174_schedule_worktree_preparations` zapisuje rezerwację worktree dla
konkretnej wersji i terminu harmonogramu. Po wznowieniu worker może dokończyć
przygotowanie tego samego katalogu, również po zmianie gatewaya obsługującego zadanie.

Migracja `0171_thread_permission_selection` dodaje `threads.permission_mode_selected`.
Pole jest początkowo fałszywe. Jawny zapis uprawnień przez `UpdateThread` ustawia je razem
z trybem wątku. Dzięki temu kompozytory mogą odróżnić wybór wątku od dawnych nadpisań
pojedynczych wiadomości. Szczegóły w [ui-api.md](ui-api.md#wybory-następnej-tury).

Migracja `0169_bot_chat_steer` dodaje `bot_turns.steer_target_id` dla wiadomości
z prywatnego czatu wysyłanych do aktywnej tury bota. Potwierdzenie przenosi
wiadomość do historii tury docelowej i kończy wpis z kolejki, który zachowuje
klucz idempotencji. Wpis bez potwierdzenia pozostaje dostępny dla kolejnej tury.

Migracja `0160_agent_hop_policy` rozszerza wszystkie 12 kolumn `hops` do
`integer` i usuwa sztywne górne granice 8/16. Zachowuje dolne granice,
nullowalność, wartości domyślne i reguły pochodzenia/autora tur. Wspólny limit
256 kroków egzekwuje runtime; baza może przechować również przekroczony licznik
notatki, która czeka na kolejną turę zamiast samodzielnie budzić wątek.

Migracja `0155_transcript_raw_payload_refs` dodaje `thread_events.raw_payload_refs`
oraz kursor `thread_transcript_compaction`. Maintenance może zastąpić wyłącznie
dokładne, długie duplikaty tekstów w znanym itemie ścieżkami do pierwotnego
`payload`. Widok `thread_event_sources` rekonstruuje pełne zdarzenie dostawcy
również po kompresji. Nie są usuwane wiersze, payloady, seq ani raw zdarzeń z obrazami,
notice i bez mapowania. Kursor jest usuwany kaskadowo z purge wątku.

Migracja `0153_thread_notice_replication` ogranicza odroczone triggery
`thread_events` do insertu notice, aktualizacji starego lub nowego notice oraz
usunięcia notice. Pozostałe zdarzenia transkryptu nie dopisują pozornych encji
`notice:<seq>` do dziennika replikacji. Zmiany itemów i tur nadal mają własne
triggery, a ingest aktualizuje nagłówek przez `threads.last_seq`. Zachowane są
unieważnienia overview, zależności forków i pomijanie usuwania treści już
oznaczonej przez `purged_at`. Migracja nie przepisuje opublikowanych rekordów,
epok ani kursorów; wcześniejsze wpisy pozostają poprawnym zakresem do replay.

Migracja `0151_turn_thread_permission_mode` zapisuje w `turns.thread_permission_mode`
domyślny tryb uprawnień wątku z chwili wysłania tury do workera. Oddziela go od
`turns.permission_mode`, który zawiera efektywny tryb tury, także jawne nadpisanie
z kompozytora. Dzięki temu subagent dziedziczy uprawnienia tury, a późniejsza
zmiana domyślnego trybu rodzica nadal ogranicza nowe dzieci. Pusta wartość
historycznych tur zachowuje dotychczasowy, bardziej restrykcyjny sufit do ich końca.

Migracja `0141_provider_usage` przechowuje ostatnie oczyszczone limity konta
per `(worker_id, provider, profile_id)`, z niejawnym `account_key` runtime/home,
wersją konfiguracji i `observed_at`. Snapshot JSON zawiera wyłącznie typowane
okna i jawne sygnały dodatkowego użycia. Odczyt/zapis ogranicza właściciel workera
oraz instancji; snapshot dla starej konfiguracji nie trafia do UI.

Migracja `0135_video_attachments` rozszerza `attachments.kind` o `video` i dodaje
opcjonalny `duration_ms` (dodatnie milisekundy, zakres uint32). Nie przepisuje
historycznych załączników ani blobów. Nowe filmy zachowują oryginał oraz neutralną
miniaturę WebP w istniejącej kolumnie `thumb_sha256`.

## Zużycie tokenów i kosztów

Migracja `0164_usage_accounting` oddziela trwałe sumy od historii rozmów.
`usage_buckets` agreguje zaobserwowane zużycie per właściciel, godzina UTC,
provider, model i żądaną szybkość wykonania; nie ma FK do wątków, tur ani botów.
`usage_state` utrzymuje
początek pokrycia, tożsamość źródła i rewizję przydzielaną pod blokadą właściciela,
więc eksport przyrostowy nie omija transakcji commitujących w innej kolejności.
`usage_counters` przechowuje jedynie watermark narastającej próbki tura/model
lub komendy generowania, z zamrożoną pierwszą znaną żądaną szybkością
(`requested_service_tier`). Nie jest to potwierdzony tier rozliczenia providera.
Korekta nieznanego trybu przenosi agregat atomowo bez zmiany tożsamości
watermarku; stary koszyk pozostaje jako wyzerowany snapshot z nową rewizją.
FK do tur i rozmów usuwa watermarki przy purge, zachowując niezależne sumy.

Księgowanie jest atomowe z transkryptem i ACK dziennika; dotyczy również
przerwanych/nieudanych tur i ukrytych harnessów botów. Liczy wyłącznie jawne
`Usage.scope=TURN`, a nie `ContextUsage`, limity konta ani historyczny import.
`reported_cost_usd` zachowuje koszt zgłoszony, a migracja
`0165_usage_estimated_cost` dodaje niezależny `estimated_cost_usd` jako ekwiwalent
API OpenAI. Każda wycena ma własny licznik niepełnego pokrycia. `effective_cost_usd`
wybiera per watermark kompletny raport, inaczej kompletny szacunek, inaczej
nieznany; liczniki źródeł wybranego kosztu razem z niewiadomymi dają `reports`.
Zmiana źródła może zmniejszać wybrany koszt, bez cofania tokenów i bez usuwania
niezależnych kwot. Kolumna `usage_counters.pricing_version` przechowuje zwarty
opis zamrożonych próbek cennika workera; nie powstają rekordy SQL per odpowiedź
ani historyczne przeliczenie według nowej ceny. Migracja zachowuje stare USD,
odtwarza tylko dowodliwe wybrane koszty i podnosi rewizje do synchronizacji.
`remote_usage_buckets` oraz `remote_usage_state` trzymają
zastępowalne sumy domu partnera i kursor synchronizacji (w tym `has_more`),
ze złożonym FK właściciel/komputer do relacji `computer_peers` i `ON DELETE CASCADE`.
Dane offline pozostają widoczne do usunięcia relacji. Kontrakt, przypisanie tury
do pierwszej zaobserwowanej godziny i ograniczenia: [usage.md](usage.md).

## Szkice kompozytora

Migracja `0142_composer_draft_moves` dodaje beztreściowe receipty przejęcia:
właściciel, ID szkicu, urządzenie źródła, przejęta rewizja i nazwa odbiorcy.
Klucz `(owner_user_id, draft_id, source_device_id)` pozwala źródłu rozpoznać
przeniesiony szkic również po wysłaniu lub usunięciu przez odbiorcę. Retencja
wynosi 30 dni; kolejne przejęcie usuwa wygasłe receipty właściciela.

Migracja `0140_composer_drafts` dodaje `composer_drafts` (właściciel, urządzenie,
cel, binarny `ComposerDraft`, rewizja, identyfikator mutacji, przejęcie i potwierdzenie
wysłania), `composer_draft_attachments` oraz licznik zmian `composer_draft_clock`.
Każde zapytanie jest ograniczone przez `owner_user_id`. Payload ma najwyżej 512 KiB,
właściciel najwyżej 100 niewysłanych szkiców, a retencja treści wynosi 30 dni od zapisu.
Pruning pomija rozpoczęte wysyłki; małe potwierdzenia idempotencji usuwa 30 dni po wysłaniu. Referencje FK chronią
załączniki do wygaśnięcia/usunięcia szkicu; samo wygaśnięcie nie usuwa załącznika
wykorzystanego już w wiadomości. Treść nie trafia do logów.

Zapis wymaga `expected_revision` i idempotentnego `mutation_id`; przejęcie blokuje
wiersz, zwiększa rewizję i odnawia klucz wysyłki. Wygra jedno urządzenie. To samo urządzenie może odzyskać
wynik przejęcia po utracie odpowiedzi. Stara rewizja źródła nie może już wysłać wiadomości.
Wysyłanie sprawdza rewizję i rezerwuje receipt w krótkiej transakcji, następnie
przekazuje wiadomość poza transakcją i zapisuje wynik w drugiej krótkiej transakcji.
Nie utrzymuje połączenia SQL ani blokady wątku podczas pump/steer lub zdalnego RPC.
Nie wymaga poprzedzającego zapisu szkicu ani blokady doradczej właściciela. Nie czeka
także na odpowiedź zapisu, który już trwa: gateway akceptuje rewizję starszą od
zapisu z tym samym kluczem wysyłki, ale nigdy od przejęcia przez inne urządzenie.
Blokada doradcza pojedynczego id szkicu porządkuje pierwszy zapis i wysłanie;
małe potwierdzenie powstaje także dla niewysłanego wcześniej do gatewaya szkicu,
więc spóźniony zapis po wysłaniu nie odtworzy treści. Po sukcesie
zachowuje przez 30 dni 32-bajtowy skrót SHA-256 requestu, usuwa treść i referencje
załączników. Jednoznaczna odmowa cofa blokadę. Błąd o nieznanym wyniku wymaga ponowienia
tego samego requestu; odpowiedź odtwarza istniejąca idempotencja wiadomości lub
tworzenia wątku, bez drugiej kopii treści tury w receipcie szkicu.
Utrata odpowiedzi z domu zdalnego zatwierdza lokalną blokadę przejęcia, zamiast
umożliwiać drugiemu urządzeniu rozpoczęcie kolejnej wysyłki. Jawne odzyskanie
kompozytora usuwa tę blokadę przez owner-scoped delete; edycja nadal zaczyna nową wiadomość.
`threads.creation_request_id` z unikalnym indeksem właściciela
chroni także tworzenie wątku przed powtórzeniem.

Indeks `composer_drafts(thread_id)` wspiera usuwanie szkiców wątku. Lista pomija
wysyłane i zablokowane wiersze. Zapis po commit budzi współdzielony hub subskrypcji;
watch sprawdza trwały licznik po wznowieniu i powiadomieniu, bez okresowego pollingu.
Ukryte receipty zwykłych wysyłek nie zmieniają licznika ani nie budzą subskrypcji.
Usunięcia przez mirror i maintenance powiadamiają hub po zatwierdzeniu zmian.
`delivery_request_id` pozwala po restarcie odczytać potwierdzenie, a identyfikator
próby chroni przed spóźnionym wynikiem poprzedniej próby. Aktywna próba ma lease
5 minut; równoległe identyczne żądanie czeka poza SQL, bez przejmowania dostawy.
Odczyt odzyskiwania sprawdza też natywną turę/steer, więc naprawia receipt po utracie
procesu między przyjęciem wiadomości a zapisem wyniku.

Usunięcie wątku usuwa jego szkice (również cel nowego wątku bocznego), przez FK
przy twardym usunięciu i trigger przy `deleted_at`. Archiwizacja zachowuje szkice.

Migracja `0133_thread_order` dodaje nullable `threads.sidebar_order_key` (base-62,
porównanie bajtowe `C`). Stare wątki bez klucza używają malejącego czasu utworzenia
i id; migracja nie przepisuje historii. Trigger przy tworzeniu przydziela klucz
przed pierwszym aktywnym wątkiem właściciela. `ReorderThread` zapisuje jeden wiersz,
sprawdza właściciela, aktywność, granice oraz opcjonalny zakres projektu.
Blokada advisory właściciela serializuje przydzielanie pozycji bez blokowania FK
do `users`. Po nieaktualnych granicach operacja wybiera wolny podprzedział;
odwrócone granice są odrzucane. Prefiks długości części całkowitej pozwala dokładać
na obu końcach bez liniowego wydłużania kluczy. Część ułamkowa może rosnąć przy
zagęszczaniu jednego przedziału, bez przepisywania całej listy po ruchu.
Indeks odpowiada zakresowi aktywnych wątków właściciela.
Osobny indeks ostatnich wiadomości agenta wspiera `Thread.last_reply_at`.

Migracja `0124_thread_range_lock_order` dodaje niezmienny wiersz
`thread_replication_sources` pomiędzy `threads` a aktualizowanym zegarem
`thread_replication_clock`. Zachowuje istniejące epoki, sekwencje, payloady
i kaskadowe usuwanie. Powtórna kontrola FK zegara pod blokadą dziennika nie
blokuje dzięki temu wiersza wykonawczego wątku; kolejność blokad opisuje
[linked-computers.md](linked-computers.md#synchronizacja-zakresami-sekwencji--kontrakt-migracji).

Migracja `0120_thread_ranges` dodaje trwały dziennik publicznych projekcji wątku
(`thread_replication_clock`, `thread_replication_journal`) oraz treść dużych rekordów
adresowaną SHA-256 (`thread_replication_content`). Numery dotyczą jednego wątku
i epoki; są niezależne od seq transkryptu. Niezapublikowane zmiany jednego klucza
mogą się scalać, opublikowany payload jest niezmienny. Bariera transakcyjna wątku
porządkuje zapis źródła, bootstrap i zamknięcie publicznej projekcji.

`thread_range_state` i `thread_range_entities` przechowują znormalizowane lustro
oraz kursor zatwierdzony atomowo z partią. ACK następuje dopiero po commit.
Migracja `0126_thread_sync_time` dodaje nullable `last_synced_at`: rzeczywisty czas
zapisu partii, bez wymyślania dat dla wcześniejszych kursorów. Duplikat go nie zmienia.
Nowa epoka zachowuje poprzednią widoczną kopię do zakończenia zakresu; nie miesza
wierszy obu epok. `thread_range_failures` zawiera wyłącznie klasyfikację błędu
i kod RPC. Wszystkie tabele odbiorcy mają kaskadę do relacji z partnerem.
Istniejąca przeniesiona historia jest odczytywana jednorazowo polami protobuf,
bez ładowania całego blobu do procesu. Szczegóły: [linked-computers.md](linked-computers.md#synchronizacja-zakresami-sekwencji--kontrakt-migracji).

Migracja `0134_thread_mirror_recent_ranges` dodaje ograniczony sufiks publicznych
rekordów mirrora wraz z usunięciami. Klucz to owner, partner, wątek, epoka i seq;
payload oraz checkpoint powstają w tej samej transakcji. Sufiks umożliwia dogrzewanie
cache klienta bez połączenia ze źródłem. Zapis zachowuje najwyżej 256 rekordów
i 256 KiB na epokę; podczas odbudowy dodatkowo poprzednią widoczną epokę.
Brakujące starsze rekordy oznaczają ograniczone okno z pagingiem. FK usuwa sufiks
razem ze stanem mirrora; migracja nie kopiuje istniejącej historii.

Migracja `0111_worker_event_quarantine` przechowuje oryginalne bajty protobuf
zdarzeń odrzuconych przez błąd danych SQLSTATE `22xxx`. Kluczem deduplikacji jest
`event_id`; rekord wskazuje worker, journal, wątek lub bot oraz `journal_seq`.
Nie ma publicznego API odczytu tej tabeli. Oryginał, ostrzeżenie i checkpoint
powstają atomowo; fizyczne usunięcie workera usuwa kwarantannę kaskadowo.
Nie zmienia to istniejących migracji ani protokołu workera.

Migracja `0100_history_read_indexes` indeksuje niewidziane tury, itemy stron
historii, ostatnie odpowiedzi oraz komunikaty. Nie zmienia danych
ani retencji. Indeksy powstają w transakcji migratora i wymagają uwzględnienia blokad
zapisu na dużej bazie; [pomiary i wdrożenie](database-performance.md).

Migracja `0096_consumed_bus_turns` rozszerza `turns.withdrawn` o `consumed`.
Zużycie niewysłanej wiadomości lub raportu anuluje wejście i wycofuje je z osi czasu;
nie oznacza anulowania pracy modelu. Migracja oznacza też wcześniejsze takie tury,
jeśli nie miały startu ani komendy `StartTurn`. Zwykłe anulowania pozostają widoczne.

Migracja `0095_bus_message_consumption` dodaje `agent_bus_calls.message_consumed`
(`consumed_by_wait`, `consumed_by_read`, `deduplicated`, domyślnie `NULL`) wyłącznie
dla `send_message` oraz indeks oczekujących wiadomości według adresata i nadawcy.
Odczyt treści i wycofanie nierozpoczętego wejścia są atomowe z zapisem wyniku narzędzia;
blokada wątku adresata porządkuje je z dostarczeniem, outboxem steera i fallbackiem.
`notify_status` pozostaje niezależnym stanem raportu zwrotnego.
Semantyka i granice obserwacji: [agent-bus.md](agent-bus.md#jawne-wiadomości-agentów).

Migracja `0084_bot_approval_expiry` dodaje `expired` do stanów `bot_approvals`
i naprawia oczekujące karty zakończonych tur. Zakończenie tury, anulowanie
wywołania i odpowiedź blokują te same wiersze bota i tury; spóźniona decyzja nie
zapisuje odpowiedzi ani zgody. `bot_tool_calls.status = interrupted` zachowuje
tombstone anulowanego wywołania, także gdy anulowanie dotarło przed jego wykonaniem.

## Visuals

`thread_visuals` (migracja 0139) przechowuje niezmienne wersje spec visuala:
klucz `(visual_id, version)`, wątek, właściciel, tura publikacji, `call_id`
(unikalny), item, tytuł, opis, wysokość, wersje schematu i kitu, spec do 128 KiB
i SHA-256. Item osi czasu (`thread_items.type = 'visual'`) zawiera tylko manifest
najnowszej wersji. Usunięcie wątku usuwa wersje kaskadowo. Limity tury (10 visuals,
1 MiB spec) liczone są z tej tabeli w transakcji publikacji.

## Połączenia proxy

Migracja `0061_proxies` dodaje owner-scoped `proxies` z FK do zaszyfrowanego sekretu,
rewizją i publicznymi opcjami transportu Codexa. Definicje instancji i nadpisania
workerów wskazują proxy przez FK `proxy_id`; usunięcie używanego połączenia jest
blokowane. Gateway transakcyjnie deduplikuje wcześniejsze endpointy po URL i kluczu
podczas synchronizacji; SQL nie odszyfrowuje danych. Szczegóły: [proxies.md](proxies.md).

## Połączone komputery

Migracja `0048_linked_computers` dodaje singleton `computer_identity` (id z SHA-256 klucza,
nazwa, publiczny certyfikat, prywatny klucz jako AES-256-GCM i ustawienie listenera),
owner-scoped `computer_peers` (pin, adresy, wersje, stan i czasy), `computer_pairings`
(hash jednorazowego kodu, expiry/revoke/use, liczba prób), trwały globalny budżet prób
oraz `computer_revocations` (tylko id odwołanych węzłów, bez aktywnego zaufania).
Parowanie atomowo zużywa kod i zapisuje peer. Unlink usuwa rekord peer; znacznik
odwołania pozwala usunąć relację po stronie partnera wracającego z offline.
Szczegóły i granice bezpieczeństwa: [linked-computers.md](linked-computers.md#konkretny-protokół-etapu-1).

Historyczny protokół `0050_shared_config` został zastąpiony wspólną konfiguracją w migracjach 0073–0077.

Migracja `0073_config_sync` przenosi ustawienia konta z protokołu 0050 do `config_items`
(HLC i poprzednik per liść, tombstone, lokalna rewizja). `config_clock` porządkuje commity
właściciela, `config_peer_cursors` zapisuje checkpoint razem z przyjętą partią i ma kaskadę
do partnera. `config_history` zachowuje przegrane wartości oraz lokalny stan Restore/Dismiss
przez 90 dni; `config_aliases` rezerwuje mapowanie tożsamości kolejnych rodzajów.
Migracja `0110_config_field_ancestry` dodaje `config_history.ancestry` z poprzednikiem i wersjami
autorów widzianymi przez alternatywę. Jawne rozstrzygnięcie konfliktu zachowuje te zależności także
po restarcie i przekazaniu przez kolejny komputer. Intencja edycji i obserwacje bieżących pól
pozostają w dokumencie JSON `config_items.fields`.
`computer_peers.share_config` i `peer_share_config` przechowują obie zgody, a ich rewizje
chronią przed opóźnionymi ramkami. Wyłączenie łącza zachowuje wspólne dane, historię i usunięcia.
[Protokół wspólnej konfiguracji](linked-computers.md#konkretny-protokół-wspólna-konfiguracja).

Migracja `0074_config_providers` dodaje `config_secrets`: wartość każdej wersji pola sekretu (klucz API,
zmienna sekretna, sekret proxy) zaszyfrowaną kluczem tego komputera, z opcjonalnym `secret_id` wiersza
`secrets`, który z niej powstał. `config_history.ciphertext` przechowuje przegraną wartość sekretu do Restore.
Pytania 0050 o instancje i modele stają się wpisami historii; ich wiersze `computer_shared_*` znikają.
Rekordy `instance` (`harness:slug`) i `proxy` (uuid) powstają przy starcie gatewaya z `updated_at` wierszy.

Migracja `0075_config_projects` przenosi pozostałe pytania 0050 o nazwy projektów do historii i usuwa
wszystkie trzy tabele `computer_shared_*`. Dodaje `projects.updated_at` do inicjalizacji wersji oraz
`config_deleted`: tombstone ukrywa projekt, zachowując lokalne workspace'y i klucze obce historii wątków.
Restore zapisuje odzyskane pola z nową wersją. Rekordy `project`, `project_settings` i `worktree_policy`
powstają przy starcie i zmieniają się transakcyjnie razem z tabelami domeny. Ustawienia projektu
pomijają `workspaceId`, polityka bez workera pomija `location`; zakres z workerem nie jest replikowany.
Scalenie origin przenosi globalny klucz rekordów i ich historii przez `config_aliases`, zachowując
`config_items.local_id` i lokalne klucze obce.

Migracja `0076_config_agent_environment` dodaje `updated_at` do dokumentów instrukcji, skilli, marketplace'ów
i pluginów (inicjalizacja wersji z najnowszej wersji albo `created_at`) oraz `content_hash` wersji skilli
i pluginów: SHA-256 tekstu JSON artefaktu (`config_content_hash`, liczony triggerem). Nowa
`agent_marketplace_catalogs` trzyma każdy zamrożony katalog marketplace'u po hashu, także po jego zmianie.
Rekordy `instruction`, `skill`, `marketplace` i `plugin` nazywają wersje tym hashem; nadpisania maszyn,
wyniki sprawdzeń upstream, raporty i decyzje driftu zostają lokalne.

Migracja `0077_config_connectors` dodaje `updated_at` do `connector_oauth_apps`. Gateway inicjalizuje
rekordy `connector` i `oauth_app` oraz ich zaszyfrowane pola `credentials` w `config_secrets`.
Nagłówki i tokeny nigdy nie są wartościami JSON w `config_items` ani w historii. Historia Restore
trzyma przegrane sekrety wyłącznie jako lokalny ciphertext. Stan, ostatnie użycie, namespace i indywidualne granty botów zostają w tabelach
domeny danego komputera. `connector_accounts.all_projects` i `connector_project_grants`
materializują współdzielone pole `projectAccess`. Grant wskazuje kanoniczny UUID
projektu i może zostać zapisany przed dotarciem rekordu projektu.

Migracja `0088_thread_mirror_delta` rozszerza commit-ordered dziennik `computer_thread_changes`
o rodzaj i klucz zmienionej projekcji. Itemy są wskazywane przez `item_id`, tury przez `id`,
komunikaty przez `seq`; pozostałe wpisy unieważniają metadane. `history_reset` oznacza zmianę
granicy odziedziczonej/przeniesionej historii. Kursor, retencja i owner scoping pozostają wspólne
z pełnym lustrem. `computer_mirror_threads.thread_metadata` przechowuje mały nagłówek protobuf,
żeby `GetThread` nie dekodował całej osi. Stare projekcje bez nagłówka korzystają ze snapshotu
do pierwszego odświeżenia. Protokół przyrostów opisuje [linked-computers.md](linked-computers.md).

Migracja `0051_linked_agents` dodaje atomowo zastępowane projekcje rozmów botów
(`computer_mirror_bots`, `computer_bot_mirror_state`) oraz owner-scoped referencje
`computer_agent_calls` i deduplikację pytań `computer_agent_events`. Referencje mają
kierunek, dom partnera, aktora, cel i pochodzenie rutyny; nie są kolejką wykonawczą.
`threads.remote_parent_ref/kind/detached` zachowuje rodzica poza lokalnym fragmentem
drzewa. `bot_tool_calls.linked_remote` oznacza rozpoczęty zapis do partnera, którego nie wolno
ponowić po restarcie z nieznanym wynikiem. `turns.trigger='linked_agent'` i `linked_call_id` oraz analogiczne pole steerów
zachowują pochodzenie i dodatnie hops bez fikcyjnych lokalnych FK. Unlink usuwa projekcje
przez FK cascade, a trigger odłącza referencje i porzuca raporty. Akceptacja wywołania,
dostarczenie raportu i zapis referencji blokują peer, aby nie ścigać się z unlink.
[Etap 5](linked-computers.md#konkretny-protokół-etapu-5).

## Instalacja workerów przez SSH

Migracja `0047_worker_ssh` dodaje `worker_ssh_keys` (jeden Ed25519 per właściciel,
publiczny klucz, prywatny envelope AES-256-GCM, `key_id`) oraz `worker_ssh_hosts`
(owner/host/port → fingerprint SHA-256). Wszystkie odczyty i zapisy filtrują właściciela;
FK wskazują `users.id` z cascade. Tworzenie/rotacja klucza blokuje wiersz użytkownika,
aby równoległe pierwsze żądania nie wygenerowały dwóch tożsamości. Pin nie jest nadpisywany
przy konflikcie; mismatch blokuje instalację. Audit przechowuje akcje, nigdy tokeny/klucze.

## Urządzenia mobilne

Migracja `0046_mobile_devices` dodaje `mobile_pairings` i `mobile_devices`, powiązane
z `users.id` przez `owner_user_id`. Parowanie przechowuje unikalny SHA-256 kodu,
`expires_at` (10 minut), `used_at`, `revoked_at` i `device_id`. Urządzenie przechowuje
unikalny SHA-256 tokenu, nazwę, platformę iOS/Android, `created_at`, `last_seen_at`
oraz `revoked_at`. Jawny kod/token zwracany jest raz; nie jest zapisywany w bazie.
Wymiana blokuje zaproszenie w transakcji, sprawdza rzeczywisty czas po uzyskaniu blokady
i atomowo tworzy urządzenie oraz oznacza zużyty kod. Revocation i wymiana nie mogą
użyć jednego kodu dwukrotnie. Zarządzanie i parowanie zapisują audit_log.
Autoryzacja sprawdza revocation przy każdym RPC, a zapis last seen ogranicza do raz/minutę.
Szczegóły granicy pojedynczego właściciela i wdrożenia: [mobile.md](mobile.md).

## Zdalne aktualizacje desktopu

Migracja `0063_desktop_updates` dodaje `desktop_updates`: jedno powiązanie workera
z urządzeniem desktopowym, `owner_user_id`, JSONB ostatniego stanu i komendy oraz
czas zapisu. Unikalność `device_id` zapobiega przypięciu jednej aplikacji do kilku
workerów. Oba poświadczenia muszą potwierdzić bieżącą sesję tego samego właściciela;
odczyty i zapisy wykluczają odwołane urządzenia/workery i zarchiwizowane workery.
Zmiana urządzenia wymaga wcześniejszego revoke starego i czyści komendę/stan.
Id żądania i rewizja chronią przed spóźnionymi raportami. Zapis komendy lub wyniku
i `audit_log` są atomowe. Sekrety pozostają w dotychczasowych magazynach.
Przepływ: [updates.md](updates.md#zdalna-aktualizacja-aplikacji-desktopowej).

## Tożsamość workspace'u według git origin

Migracja `0072_workspace_origin` dodaje `project_workspaces.git_origin` (tekst, domyślnie pusty).
To ostatnia znormalizowana tożsamość git origin odczytana przez workera, bez credentiali URL.
Gateway zapisuje ją tylko dla workspace'u właściciela o nadal tej samej ścieżce i workerze.
Zmiana ścieżki czyści wartość. Metadata pozostaje dostępna offline i po restarcie gatewaya;
nie zmienia id ani właściciela projektu. [Reguły pickerów](linked-computers.md#tożsamość-projektu-według-git-origin).

## Wątki bez projektu (scratch)

Migracja `0032_scratch_projects` dodaje `projects.kind`: `project` (domyślnie, także dla
istniejących danych) albo `scratch`. Numer wybrano jako ówczesną ostatnią migrację main (`0029`) + 3;
po scaleniu main poprzedzają go również `0030_bus_notify_delivery` i `0031_bots`.

Każdy użytkownik ma dokładnie jeden automatycznie provisionowany projekt systemowy „No project”.
Unikalny indeks po właścicielu zabezpiecza współbieżne pierwsze odczyty. Tożsamość, właściciel,
nazwa i aktywność projektu systemowego są niezmienne. `GetOverview` ujawnia jego `kind`,
ale UI ukrywa go w zarządzaniu projektami; korzystają z niego pickery, filtr i domyślne ustawienia wątków.

Gateway automatycznie zapewnia workspace na każdym aktywnym, nieunieważnionym workerze
użytkownika lub współdzielonym, który zgłosił `Hello.scratch_root`. Root workspace'u wynosi
`<data_dir>/scratch/<owner-user-id>` (separatory według OS workera).
Nowy główny wątek ma `cwd = <workspace-root>/<thread-id>`; tytuł nie uczestniczy w nazwie ścieżki.
Zmiana zgłoszonej bazy scratch aktualizuje workspace dla przyszłych rozmów, bez przenoszenia plików
ani zmiany cwd istniejących wątków. Wątki boczne, `spawn_thread` i forki dzielą cwd źródła.
Historyczne `allowedRoots` w JSON konfiguracji jest ignorowane. Nie potrzeba migracji SQL:
żadne ograniczenie bazy nie wymaga roots. Istniejące wątki zachowują również stare cwd scratch.

Wszystkie FK, reguły właściciela i drzewa, historia forków, szyna agentów oraz harmonogramy
korzystają z dotychczasowego modelu: `threads.project_id` i `workspace_id` pozostają wymagane.
Harmonogram `new_thread` wskazuje projekt systemowy i workspace; każde wykonanie dostaje
osobny katalog nowego wątku. Publiczne operacje tworzenia, zmiany i usuwania workspace'ów
oraz ustawień projektu nie modyfikują zasobów systemowych. Archiwizacja i usunięcie wątku
nie usuwają plików scratch. Nie ma automatycznego czyszczenia.

## Rozmowy botów

Migracja `0031_bots` dodaje osobne rozmowy Bots, ich tury/checkpointy, wiadomości,
wywołania narzędzi, zgody, rejestr zdalnych MCP i outboxy pobudek/wyników workerów.
`turns.trigger='bot'` i `bot_call_id` zachowują pochodzenie oraz hops przy delegowaniu.
Uzasadnienie osobnego modelu i niezmienniki: [bots.md](bots.md).

Migracja `0102_bot_composer` dodaje `bot_composer_drafts`: jeden prywatny szkic
na bota, właściciel, payload protobuf i rewizja do zapisu CAS. Blokada bota
serializuje zapis szkicu z wysłaniem wiadomości. Przyjęcie wiadomości czyści
tylko pasującą rewizję. `bot_messages.attachments` zachowuje metadane plików;
`attachments.bot_id` / `bot_turn_id` są ustawiane atomowo i wykluczają powiązanie
z wątkiem. Szkic odwołuje się do własnych, jeszcze niewysłanych plików.

Migracja `0245_telegram_channel_history` dodaje indeks wiadomości według
trasy, czatu i liczbowego identyfikatora wiadomości. Uzupełnia go z zachowanych
fragmentów wcześniejszych wiadomości dopuszczonych autorów. Pomija treść
usuniętą i przetworzone wpisy oznaczone jako edytowane, jeżeli zapis może
zawierać starszą wersję. Cofnięcie dostępu do czatu lub autora usuwa jego
wiadomości z tabeli. [Odczyt wiadomości z Telegrama](bots.md#odczyt-wiadomości-z-telegrama)

Migracja `0246_shared_bot_chat` dodaje etykietę komunikatora do
`bot_messages` i nazwę autora do `bot_channel_messages`. W widocznej historii
odtwarza treść z przyjętych partii oraz z potwierdzonych wysyłek i zachowuje
kolejność istniejących wpisów. Źródło tury w `bot_turns.conversation_id` służy
do sprawdzania dostępu i wyboru domyślnego adresu odpowiedzi.

Migracja `0026_sidebar_threads` dodaje do `threads`: `deleted_at`, `deletion_batch_id`,
`archived_by` (`user` / `agent`) i `archived_by_thread_id`. Usunięcie obejmuje rodzica i jego dzieci.
Na gałęzi rozwojowej (2026-12-01) zapis `deleted_at` jest nieodwracalny. Gateway
zachowuje identyfikator partii, a historię usuwa w tle. [Reguły retencji](database-retention.md)

Triggery blokują nową pracę oraz tworzenie dzieci i forków po usunięciu. `thread_reads.marked_unread` jest jawnym znacznikiem obok monotonicznego
`seen_seq`. Przypięcia i filtr projektów są sekcją `sidebar` w JSON tabeli `user_settings`.

Migracja `0028_archive_cascade` rozszerza `archived_by` o `cascade`: boczny zarchiwizowany razem
z głównym ma `archived_by_thread_id = parent_thread_id`. Przywrócenie głównego odtwarza tylko te dzieci,
bez wcześniejszych niezależnych archiwizacji. Operacja blokuje rodzica i objęte dzieci, zapisuje
przerwania w outboxie i anuluje ich pracę w tej samej transakcji. Indeks częściowy
`threads_archived_owner(owner_user_id, archived_at DESC, id DESC)` obsługuje kursorowe strony archiwum.
Ustawienie `sidebar.archived_expanded` przechowuje rozwinięcie sekcji; nie wymaga migracji danych JSON.

Migracja `0239_thread_inactivity_archive` rozszerza `threads.archived_by` o
`inactivity` oraz zapisuje ostatnie przywrócenie w `threads.inactivity_archive_reopened_at`.
Ustawienie konta `threadAutoArchive.inactiveThreadDays` pozostaje w JSON.
`user_settings.inactivity_archive_changed_at` wyznacza lokalny początek
okresu ochronnego po zmianie liczby dni. Ta data nie jest replikowana.
Konsolidacja zachowuje ją wraz z wybraną kopią ustawień konta i przenosi
daty przywrócenia importowanych wątków.

Migracja `0150_thread_retention` dodaje trwałe oznaczenie usunięcia historii
archiwalnego wątku. `user_settings.settings.threadRetention.archivedThreadDays`
jest opt-in: `0` lub brak = wyłączone. Po upływie ustawionej liczby dni od
`archived_at` gateway usuwa ciężkie dane historii partiami, zachowując niewielkie
rekordy relacji, deduplikacji i ACK. Przywracanie nie odtwarza wyczyszczonych danych.
Zależności historii forków i aktywne operacje odraczają kwalifikację;
szczegóły: [database-retention.md](database-retention.md).

### Edycja postów w komunikatorach

`messenger_posts` wiąże konto właściciela, kanał i identyfikator wiadomości
z potwierdzeniem w `bot_tool_calls` albo `connector_executions`. Zawiera tekst,
[pozycje i stany listy](bots.md#edycja-wiadomości-i-postęp-pracy) oraz numer wersji.
Rekord pozostaje w gatewayu, który wysłał wiadomość. Reset historii usuwa kopie
z objętych nim tur. Usunięcie konta lub zmiana jego tożsamości usuwa powiązania.

Aktualizacja starszej bazy odtwarza wersję 1 dla jednoznacznych potwierdzeń
tekstowych wysyłek przez Messages. Dla Telegrama i Discorda sprawdza identyfikator
czatu z potwierdzenia, a dla Slacka odtwarza znacznik czasu z linku do wpisu
w tym samym kanale. Pomija zduplikowane adresy, posty z plikami i wcześniejsze
wysyłki przez konektor, dla których brakuje pełnej treści.

Przed wywołaniem API gateway atomowo rezerwuje oczekiwaną wersję w `pending_edit`.
Tylko wywołanie z tą rezerwacją może zatwierdzić zmianę. Po potwierdzeniu
kanału i identyfikatora wiadomości gateway zapisuje nową treść, zwiększa wersję
i zwalnia rezerwację. W Messages aktualizuje też istniejący wpis w rozmowie bota.
Odmowa dostępu lub jednoznaczne odrzucenie edycji zwalnia rezerwację bez zmiany
wersji. Przy nieznanym wyniku, także po restarcie w trakcie zapisu, rezerwacja
pozostaje i chroni wpis przed nadpisaniem starszą treścią.

## Automatyzacje

[Schemat 28](../packages/db/src/sqlite-schema/v28-automations.sql) dodaje tabele `automation_flows` i `automation_runs`. Po aktualizacji starszej bazy obie tabele są puste.

[Schemat 29](../packages/db/src/sqlite-schema/v29-automation-threads.sql) dodaje `automation_threads`. Gateway zapisuje powiązanie podczas tworzenia wątku w tej samej transakcji. Skrót SHA-256 obejmuje rodzaj źródła, dostawcę i klucz zgłoszenia albo identyfikator repozytorium (w razie braku nazwę) z numerem PR-a. [Odczyt](../apps/gateway/src/store/flow-links.ts) wymaga zgodności właściciela i projektu oraz dokładnie jednego wątku. Uwzględnia wątki zarchiwizowane, pomija usunięte i przeniesione. Powiązanie działa niezależnie od historii uruchomień i usunięcia przepływu. Usunięcie rekordu wątku usuwa też powiązanie. Aktualizacja schematu nie odtwarza powiązań na podstawie treści wiadomości.

[Schemat 30](../packages/db/src/sqlite-schema/v30-automation-scenarios.sql) dodaje `automation_scenarios`. Jeden wiersz przechowuje listę scenariuszy testowych przepływu jako tekst JSON i osobną rewizję listy. Po aktualizacji tabela jest pusta. [Repozytorium](../apps/gateway/src/store/automation-scenarios.ts) sprawdza właściciela przepływu także wtedy, gdy lista jest pusta. Przed pierwszym zapisem zwraca `[]` z rewizją 0. Zapis w jednej transakcji sprawdza rewizję listy, zastępuje całą listę i zwiększa jej rewizję, również po usunięciu ostatniego scenariusza. Rewizja definicji, stan i harmonogram przepływu pozostają bez zmian. Usunięcie przepływu usuwa jego scenariusze.

Gateway zapisuje do 100 automatyzacji na właściciela. Zapis definicji zwiększa `revision`, a usunięcie wymaga zgodności rewizji i usuwa też historię. Zmiana samej nazwy zachowuje kursor, stan i termin następnego uruchomienia, nawet jeśli gateway zdążył je zmienić podczas edycji.

[Repozytorium](../apps/gateway/src/store/automations.ts) wybiera do 10 włączonych automatyzacji, których termin już nadszedł, zaczynając od najwcześniejszego. W jednej transakcji sprawdza rewizję definicji i licznik `state_version`, zwiększa licznik, zapisuje kursor, stan i kolejny termin oraz tworzy wpis dla każdego zdarzenia. Ponowna próba z tym samym stanem nie tworzy kolejnych wpisów.

Klucz obcy wiąże uruchomienie z automatyzacją tego samego właściciela. Gateway zachowuje aktywne uruchomienia i 25 ostatnich zakończonych w kolejności startu. Po restarcie oznacza pozostałe wpisy `Running` jako `Interrupted`. [Test aktualizacji i ponownego otwarcia pliku](../packages/db/test/sqlite-schema-upgrade.test.ts)

## Reprezentacja w SQLite

- Kolumny odpowiadające typowi `uuid` przyjmują kanoniczny zapis małymi literami z myślnikami. Kolacja `NOCASE` pozwala wyszukać ten sam wiersz po UUID z wielkimi literami i obejmuje również klucze obce oraz indeksy unikalne. Tekstowe klucze ponowień, tokeny i identyfikatory dostawców zachowują wielkość liter, także gdy przypominają UUID. Aplikacja może nadać nowemu rekordowi UUIDv7 przed zapisem i użyć go przy ponowieniu.
- Znaczniki czasu są tekstem UTC w formacie ISO 8601. Typowe kolumny czasu mają sześć cyfr po kropce. Dane przeniesione z PostgreSQL zachowują mikrosekundy, dzięki czemu porównania tekstowe zachowują kolejność również dla dwóch zdarzeń w tej samej milisekundzie.
- JSON i tablice są zapisane jako tekst JSON. Dane binarne, w tym szyfrogramy i bajty protobuf, mają typ `BLOB`. Wartości logiczne to `INTEGER` o wartości 0 lub 1.
- Sekwencje, rewizje i kursory mieszczą się w 64-bitowym `INTEGER`. Przy odczycie liczby spoza bezpiecznego zakresu JavaScript gateway korzysta z `bigint` lub odczytuje dokładny zapis dziesiętny i konwertuje go na `bigint`.
- Archiwizacja zapisuje `archived_at` i zachowuje historię. Klucze obce, ograniczenia i triggery pilnują relacji między rekordami. Przykładowo wydanie sekretu projektu i późniejsze potwierdzenie workera sprawdzają tę samą dzierżawę, rewizję i epokę połączenia. [Test dzierżaw](../apps/gateway/src/store/sqlite-credential-leases.test.ts)

Pierwsze dwie migracje PostgreSQL (`0001_init` i `0002_worker_config`) wprowadziły podstawę modelu. Nowe bazy powstają z definicji SQLite, a starsze pliki przechodzą kolejne kroki aktualizacji. Z kodu usunięto migracje PostgreSQL i importer. [Testy schematu](../packages/db/test/sqlite-schema.test.ts) · [Testy aktualizacji](../packages/db/test/sqlite-schema-upgrade.test.ts) · [Historia migracji](migracja-sqlite.md)

## Diagram ER

Diagram pokazuje typy logiczne i relacje. Oznaczenia `uuid`, `jsonb`, `bigint` i `timestamptz` pochodzą ze schematu PostgreSQL. Ich zapis w pliku opisuje sekcja o reprezentacji w SQLite.

```mermaid
erDiagram
    users ||--o{ projects : "jest właścicielem"
    users ||--o{ workers : "jest właścicielem (null = współdzielony)"
    users ||--o{ agents : "prywatni agenci"
    projects ||--o{ project_workspaces : "istnieje w"
    workers ||--o{ project_workspaces : "hostuje"
    projects ||--o{ threads : "zawiera"
    project_workspaces ||--o{ threads : "miejsce uruchomienia"
    agents ||--o{ threads : "szablon (snapshot)"
    threads ||--o{ threads : "parent (wątek boczny), fork_source"
    threads ||--o{ turns : "tury"
    turns ||--o{ thread_events : "zdarzenia"
    threads ||--o{ thread_events : "transkrypt (log)"
    threads ||--o{ thread_items : "itemy (projekcja)"
    turns ||--o{ interaction_requests : "zgody, pytania, formularze"
    turns ||--o{ agent_bus_calls : "wywołania szyny"
    agent_bus_calls ||--o| threads : "spawn_thread (spawned_by_call_id)"
    workers ||--o{ worker_commands : "outbox"
    workers ||--o| worker_connections : "połączenie"

    projects {
        uuid id PK
        uuid owner_user_id FK
        text name
        text slug "unikalny per właściciel"
    }

    project_workspaces {
        uuid id PK
        uuid project_id FK
        uuid worker_id FK
        text root_path "dowolny istniejący katalog absolutny na workerze"
    }

    agents {
        uuid id PK
        text scope "global | private"
        uuid owner_user_id FK "tylko private"
        text kind "sdk | chat"
        text provider "claude | codex | anthropic | openai"
        text model
        text instructions
        text permission_mode
        int revision
    }

    threads {
        uuid id PK
        uuid project_id FK
        uuid owner_user_id FK
        text kind "main | side"
        uuid parent_thread_id FK
        uuid root_thread_id FK
        smallint depth "0 główny, 1 boczny"
        text interaction_route "human | parent"
        text origin "user | agent"
        uuid spawned_by_call_id FK "origin = agent"
        uuid agent_id FK
        int agent_revision
        text runtime "worker | gateway"
        text provider
        text provider_profile_id "provider instance id (with provider), null = native"
        uuid worker_id FK
        uuid workspace_id FK
        text cwd
        text provider_thread_id "bieżąca sesja dostawcy"
        uuid fork_source_thread_id FK
        uuid fork_after_turn_id FK
        jsonb settings
        text status
        bigint last_seq
    }

    turns {
        uuid id PK "nadaje gateway"
        uuid thread_id FK
        int ordinal
        text status "queued | running | completed | interrupted | failed | cancelled"
        text trigger "user | agent_bus | schedule | interaction | goal | provider | recovery"
        uuid goal_id "cel, nad którym pracuje tura"
        integer hops "przeskoki agent-agent"
        uuid resumes_turn_id "recovery"
        text client_request_id
        jsonb input
        text provider_turn_ref "punkt forka u dostawcy"
        bigint first_seq
        bigint last_seq
        text lease_owner "runtime gateway"
        timestamptz lease_until
    }

    thread_events {
        uuid thread_id PK
        bigint seq PK "nadaje gateway"
        uuid event_id "unikalny w wątku"
        text origin "worker | gateway"
        uuid turn_id FK "null między turami"
        text kind
        text item_id
        jsonb payload
        jsonb raw "oryginał dostawcy"
    }

    thread_items {
        uuid thread_id PK
        text item_id PK
        uuid turn_id FK
        text parent_item_id
        text type
        text status
        jsonb content
        bigint first_seq
        bigint last_seq
    }
```

Pozostałe tabele:

| Tabela | Rola |
|---|---|
| `users`, `workers`, `enrollment_tokens` | tożsamości; status online wynika z `worker_connections`, unieważnienie z `revoked_at` |
| `worker_connections` | która instancja gateway trzyma strumień workera; `epoch` do fencingu ([durability.md](durability.md#42-outbox-komend)) |
| `worker_commands` | outbox komend (protobuf `Command` w `payload`), `status`, `expires_at`, `client_request_id` |
| `worker_update_interrupts` | lokalne powiązanie aktualizacji (`command_id`, `worker_id`) z turą w wątku właściciela i poleceniem przerwania (`interrupt_id`). Usunięcie tury lub wątku usuwa powiązanie. Czyszczenie outboxa go nie usuwa. |
| `interaction_requests` | zgody, pytania i formularze MCP; z tury, subagenta albo zadania w tle (`turn_id` może być pusty); `routed_to` i autor odpowiedzi: użytkownik albo agent rodzica |
| `goals` | cele harnessu ([goals.md](goals.md)): objective, status, budżet i zużycie według harnessu, iteracje, ostatni werdykt, autor (`user` z UI albo `provider`), ostatni raport (`native_status`, `native_state`), błąd ostatniej komendy celu (`error`, `error_at`); najwyżej jeden otwarty cel na wątek |
| `schedules` | harmonogram platformy (jednorazowy / cron): cel `thread` albo `new_thread`, projekt, konfiguracja nowego wątku (`new_thread`), współbieżność, trwały kursor round robin, następne uruchomienie, limity, autor, `hops`, dzierżawa (`0027_schedules_new_thread`) |
| `schedule_runs` | trwała historia wystąpień harmonogramu: klucz `(schedule_id, scheduled_for)`, numer wykonanego uruchomienia, wątek, tura, workspace, worker i wynik (`started`, `missed`, `running` — pominięcie przez współbieżność, `expired`) |
| `agent_bus_calls` | szyna agentów: każde wywołanie narzędzia (`spawn_thread`, `send_message`, `wait_threads`, ...), argumenty, wynik, uruchomiony wątek/tura, `hops`, powiadomienie zwrotne (outbox) |
| `blobs` | duże treści (output, diff, obraz), adresowane sha256, inline albo w magazynie obiektów |
| `attachments` | pliki użytkownika do wiadomości: właściciel, blob (sha256) i miniatura WebP obrazu, nazwa (bez katalogów i znaków sterujących), typ rozpoznany z treści, `kind` (`image` / `file`), rozmiar, wymiary; po wysłaniu wątek i tura albo bot i tura bota (raz, razem, wyłącznie jedna rozmowa) |
| `thread_image_publications` | rezerwacja budżetu `show_images` przed alokacją: call ID, wątek/tura/worker, hash argumentów, token i termin lease, liczba oraz bajty; zatwierdzony wpis zachowuje budżet tury po restarcie, atomowo z załącznikami, manifestem galerii, audytem i wynikiem wywołania |
| `bot_composer_drafts` | prywatny, trwały szkic bota: tekst, strukturalne wzmianki, cytaty i wgrane obrazy w protobuf, rewizja CAS i klucz idempotencji wiadomości |
| `thread_blobs`, `worker_preview_uploads` | uprawnienia do bajtów transkryptu w drzewie właściciela, referencje historyczne i ograniczony bufor zweryfikowanych uploadów workera oczekujących na zdarzenie |
| `worker_journal_cursors` | potwierdzone `journal_seq` per worker, dziennik i wątek (kursory `Welcome`) |
| `worker_configs`, `worker_config_history`, `secrets`, `worker_config_secrets` | zdalna konfiguracja workerów (migracja `0002`) — [worker-config.md](worker-config.md#7-schemat-0002_worker_config) |
| `provider_instances` | instancje dostawców (harness + id): połączenie, sekrety jako odwołania, środowisko uruchomienia, kolor, modele w pickerach (ulubione, ukryte, pokazane, własne), `all_workers` (migracja `0018`). Migracja `0065` zachowuje wymagane id `native` dla instancji wbudowanej, pozwalając zmieniać jej rodzaj połączenia — [worker-config.md](worker-config.md#9-globalne-instancje-dostawców) |
| `provider_instance_workers` | instancja na workerze: `enabled` (`NULL` = `all_workers`) i nadpisania (ścieżki, argumenty, zmienne, endpoint, klucz); efektywny wynik trafia do `worker_configs.config.profiles` (migracja `0018`; `provider_model_selections` z `0015` usunięta, dane przeniesione) |
| `audit_log` | komendy, decyzje, zmiany konfiguracji |
| `agent_environments`, `worker_environments`, `instruction_documents` | rewizja środowiska właściciela, tagi, capabilities i ostatni raport workera oraz dokumenty instrukcji (`0057`) |
| `worker_enrollments.tags` | ręczne tagi zaproszenia właściciela (`0064`), kopiowane atomowo do `worker_environments.manual_tags` przy rejestracji; token i komenda instalacji nie zawierają tagów |
| `agent_skills`, `agent_skill_versions`, `agent_skill_source_previews` | przypisania, niezmienne artefakty i provenance oraz zamrożone preview Git (`0058–0059`) |
| `agent_marketplaces`, `agent_marketplace_previews`, `agent_plugins`, `agent_plugin_versions` | przypięte katalogi marketplace, 30-minutowe preview, przypisania i niezmienne zatwierdzone wersje pluginów (`0060`); każdy odczyt/zapis filtruje ownera; audyt zgody zawiera checksum, commit i wersję |

## Niezmienniki

W SQL (CHECK, FK, indeksy częściowe):

- agent prywatny ma właściciela, globalny nie; `sdk` ⇒ `claude | codex`, `chat` ⇒ `anthropic | openai`,
- wątek `worker` ma worker, workspace i `cwd`; wątek `gateway` nie ma żadnego z nich ani profilu,
- workspace wątku należy do tego samego projektu i workera (złożony FK),
- projekt żyje na workerach, na których ma aktywny workspace (`archived_at IS NULL`); zmiana katalogu (`UpdateWorkspace`) nie przenosi istniejących wątków (ich `cwd` jest własny), a zarchiwizowany workspace (`RemoveWorkspace`) przyjmuje już tylko wątki boczne istniejących wątków,
- `main` ⇔ brak rodzica ⇔ `root_thread_id = id` ⇔ `depth = 0`; najwyżej jeden poziom wątków bocznych (`depth <= 1`); fork dla wątków bocznych i (od migracji 0020, „Fork from here”) głównych; `interaction_route = parent` tylko dla wątków bocznych,
- punkt forka to tura **wątku źródłowego** (złożony FK `(fork_after_turn_id, fork_source_thread_id)`),
- jedna tura `running` na wątek; `client_request_id` unikalny w wątku; kolejność kolejki to `ordinal` (zmiana kolejności permutuje ordinale tur kolejki, `0021`); tura wyjęta z kolejki ma `withdrawn` (`deleted` | `steered` od użytkownika, `consumed` po odczycie szyny) i jest `cancelled`; `revision` rośnie z każdą edycją wejścia tury w kolejce; steer z kolejki wskazuje swoją turę (`turn_steers.from_turn_id`); wyzwalacz ma swoje powiązanie (`agent_call_id`, `schedule_id`, `interaction_request_id`, `resumes_turn_id`); `hops` = 0 dla człowieka i dostawcy, > 0 dla szyny,
- cel ustawiony przez harness jest zapisywany tak, jak go zgłosił (bez akceptacji i budżetu, `0010`); autor to `user` (z `created_by_user_id`) albo `provider`; silnika celów platformy nie ma (`0011` usuwa jego kolumny i stan `proposed`); najwyżej jeden otwarty cel na wątek,
- harmonogram agenta zawsze ma koniec i `hops > 0`; dokładnie jeden autor (użytkownik albo wywołanie szyny); decyzja w interakcji ma dokładnie jednego autora,
- harmonogram `thread` ma `thread_id`, a `new_thread` ma konfigurację i autora użytkownika, bez `thread_id`; oba mają `project_id`. Nowy wątek ma `origin = schedule`, `schedule_id`, zapisany `schedule_name` i dodatni `schedule_run`; para harmonogram/numer jest unikalna. Historia i outbox powstają razem z wątkiem i jego pierwszą turą w jednej transakcji. Pochodzenie nie znika po anulowaniu harmonogramu,
- zdarzenie wskazuje turę tego samego wątku.

Reguły triggerów opisano pod ich historycznymi nazwami z PostgreSQL. W SQLite odpowiadają im [triggery schematu](../packages/db/src/sqlite-schema/behavior).

- `threads_before_insert`: wątek boczny dzieli projekt, właściciela, drzewo, worker i workspace z rodzicem, a `depth = rodzic + 1`; od `0068_worktree_automation` katalog/worktree jest domyślnie dziedziczony, ale jawnie może wskazać checkout albo inny worktree tego workspace'u. `threads_worktree_placement` wymaga zgodnego właściciela/projektu/workspace'u/workera i ścieżki rekordu worktree albo poprawnego checkoutu/dziedziczenia. Źródło forka wątku bocznego jest w tym samym drzewie, a forkowanego wątku głównego w tym samym projekcie, u tego samego właściciela i na tym samym workerze; dostawca forka wynika z wybranej tury źródłowej, a po zmianie wykonawcy sprawdzany jest też jej profil; punkt forka to zakończona tura (`completed`, `failed`, `interrupted`); brak punktu ⇒ przypięcie do ostatniej tury `completed`,
- `threads_before_update` chroni miejsce pracy, pochodzenie i bieżącą sesję.
  Zmiana dostawcy lub profilu wymaga dopasowanego wpisu operacji z potwierdzonym
  przygotowaniem sesji. Transfer workera i zmiana worktree mają własne warunki.
  Poza tymi operacjami `provider_thread_id`
  można podmienić przed pierwszą widoczną turą bieżącej sesji, po potwierdzonej
  rotacji sesji Codexa związanej z sekretem projektu albo przy zatwierdzaniu rewindu
  lub Undo. Rewind i Undo wymagają zgodnego właściciela oraz dokładnej pary sesji
  zapisanej w operacji.

- zdarzenie itemu ma `item_id`, inne nie; `event_id` unikalny w wątku (deduplikacja ponowień).

W PostgreSQL funkcje `thread_timeline(thread_id)` (pełny log z odziedziczonymi prefiksami forków, bez kopiowania) i `thread_items_view(thread_id)` (snapshot itemów dla frontendu, z flagą `changed_after_fork`) udostępniały historię i projekcję. Gateway na SQLite odczytuje odziedziczony zakres w zapytaniach o historię. [Model transkryptu](transcript.md) · [Cykl życia wątku](threads.md)

## Indeksy na start

`computer_mirror_threads.thread_metadata` zawiera protobuf `ui.Thread`, zapisywany
w tej samej transakcji co pełny `snapshot`. Listy i nagłówki czytają tylko metadane.
Migracja 0097 uzupełnia brakujące nagłówki bez przesyłania historii do gatewaya
i ustawia `NOT NULL`.

Migracja 0098 dodaje indeks `turns_last_activity`: pasek boczny pobiera ostatnią
aktywność przez `ORDER BY … DESC LIMIT 1`, zamiast agregować wszystkie tury.
`computer_moved_threads.history_hash` jest kolumną generowaną i przechowywaną:
wersja historii watcha odczytuje hash, bez ponownego hashowania binarki. Każda zmiana historii aktualizuje hash.

Okno historii wybiera tury w SQL według poziomu forka i numeru tury, z limitem 100
dla zwykłej strony. Przez granicę SQL przechodzą tylko id wybranego okna i kolejki;
`from_turn_id` i `target_item_id` świadomie rozszerzają okno. Dziennik mirrora
sprawdza ciągłość agregatem i pobiera wyłącznie odrębne klucze zmienionych encji
danego wątku. Nie przenosi zmian wszystkich wątków do JavaScript dla jednego watcha.

Overview czyta istniejące workspace'y scratch jednym zapytaniem, grupuje je po
workerze i zapisuje tylko brakujące lub zmienione katalogi. Grupowanie workspace'ów
projektów jest liniowe. Lista workerów odczytuje nazwy profili i używane pola
capabilities, bez pełnej konfiguracji. Centrum aktualizacji pomija komendę instalacji
w odczycie statusu; ścieżka wykonawcza nadal ją pobiera.
Listy, nagłówki i snapshoty UI wątków pomijają instrukcje, handoff i kontekst
generatora tytułu; pełny odczyt pojedynczego wątku nadal dostarcza je ścieżkom
wykonawczym. Broadcast tury i potwierdzenie enqueue pobierają tylko wskazaną turę,
bez odczytu wejść pozostałych tur.
Wybory kompozytora są odczytywane wyłącznie dla jednego wątku w snapshotach
i aktualizacjach watcha, poza wspólnym odczytem metadanych list. Indeks częściowy
`turns_composer_choices` (0101) na `(thread_id, author_user_id, ordinal DESC)`
obejmuje niewycofane tury użytkownika bez poleceń shell, więc pomija długie
końcówki tur dostawcy i agentów.
`threads.list_settings` i `worker_configs.profile_names` są generowanymi, zapisanymi
projekcjami. Przy odpytywaniu o listę gateway czyta tylko potrzebne pola.
Indeks częściowy `turns_mutable_sources` ogranicza sprawdzenie zależności watcha
do tur ze źródłami. Publisher mirrora grupuje powtarzane id w SQL, a retencję
dziennika zostawia triggerowi commitującemu, bez `DELETE` co 250 ms na partnera.

`thread_message_receipts` (0099) przechowuje odpowiedź przyjęcia `SendMessage`
pod kluczem `(thread_id, client_request_id)`, z FK usuwanym kaskadowo z wątkiem.
Blokada wiersza wątku właściciela serializuje przyjęcie; efekt i potwierdzenie
commitują razem. Dotyczy także komend bez tury (`/goal`). Powtórny odczyt zwraca
bieżący stan tury/steera, bez ponawiania efektu. Nie ma deduplikacji treści.
Odzyskiwanie szkicu sprawdza ten receipt także po utracie potwierdzenia wysyłki
w `composer_drafts`; obejmuje to `/goal` bez tury ani steera i nie ponawia komendy.

- `thread_events (thread_id, seq)` — klucz główny, odczyt osi czasu; `(thread_id, event_id)` unikalny — idempotencja.
- `thread_items (thread_id, first_seq)` — snapshot dla frontendu; `(thread_id) WHERE status = 'in_progress'` — elementy w toku.
- `threads (project_id, created_at DESC) WHERE kind = 'main'` — lista wątków projektu.
- `threads (root_thread_id)` — drzewo wątków bocznych.
- `threads (worker_id, provider, provider_thread_id)` unikalny — mapowanie z identyfikatora dostawcy.
- `turns.error_source` (`platform` | `harness`, tylko przy `failed`), `turns.error_code`, `turns.interrupt_source` (`user` | `system`, tylko przy `interrupted`); migracja 0013, stany: [durability.md](durability.md#47-stany-tury-i-wątku). Zdarzenie z `thread_events.origin = 'gateway'` to zamknięcie itemu przez siatkę bezpieczeństwa gateway (powód w `raw`).
- `turns (thread_id) WHERE status = 'running'` unikalny, `turns (thread_id, ordinal) WHERE status = 'queued'` — kolejka tur.
- `worker_commands (worker_id, created_at) WHERE status IN ('pending', 'delivered')` — outbox.
- `turns (resumes_turn_id) WHERE trigger = 'recovery' AND resume_reason = 'worker_update'` — najwyżej jedna kontynuacja po aktualizacji workera dla danej tury, niezależnie od kontynuacji po przekroczeniu limitu lub braku pamięci.
- `agent_bus_calls (target_turn_id) WHERE notify_status = 'pending'` — powiadomienia czekające na koniec tury.
- `schedules (next_run_at) WHERE status = 'active'` — zaległe harmonogramy.

`thread_events` będzie największą tabelą. Przy dużym ruchu: partycjonowanie i kompaktowanie delt tekstu po zapisaniu pełnej wiadomości.

## Reguły dostępu

| Zasób | Odczyt | Użycie / zapis |
|---|---|---|
| Agent globalny | każdy zalogowany | użycie: każdy; edycja: admin |
| Agent prywatny | właściciel | właściciel |
| Worker współdzielony | każdy (nazwa, status) | workspace'y: każdy; administracja: admin |
| Worker prywatny | właściciel | właściciel |
| Projekt, workspace'y, wątki, tury, transkrypty | właściciel projektu | właściciel projektu |
| Wątki utworzone przez szynę agentów | właściciel projektu | tylko gateway (szyna) |

- Użycie agenta globalnego nie udostępnia wątku innym użytkownikom.
- Jawny podgląd lub pobranie pliku w UI korzysta z dostępu właściciela do wątku
  i uprawnień systemowych przypisanego workera. Dotyczy również odczytu porcjami.
  Sparowanie urządzenia klienta daje dostęp do UI właściciela, a połączony komputer
  może czytać przez udostępnioną trasę do domu wątku. Zakres ścieżek plików
  opisuje [workspace.md](workspace.md).
- Szyna agentów działa w imieniu właściciela projektu wątku źródłowego. Agent może wywołać tylko agentów, do których ten użytkownik ma dostęp.
- Dostęp admina do prywatnych zasobów innych użytkowników: **decyzja otwarta** ([architecture.md](architecture.md#otwarte)).

Sprawdzanie dostępu: jeden moduł polityk w gateway (`packages/domain`). Każde zapytanie listujące filtruje po użytkowniku. Zakres właściciela obowiązuje także podczas zapisu i przy wydawaniu poświadczeń.
