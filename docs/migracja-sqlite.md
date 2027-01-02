# Migracja gatewaya z PostgreSQL do SQLite

Status (2027-01-02, kod źródłowy). Wersja 47 dodaje [wychodzące webhooki](webhooks.md).
[Historia schematu](#historia-schematu) · [Dostępność w wydaniach](release.md)

Status (2027-01-02, kod źródłowy). Wersja 46 dodaje obsługę kompresji treści
zdarzeń. Aktualizacja istniejącego pliku omija skan historii przy starcie.
[Historia schematu](#historia-schematu) · [Dostępność w wydaniach](release.md)

Status (2026-12-31, kod źródłowy). Migracja jest zakończona. SQLite to jedyny silnik
bazy gatewaya. Z kodu usunięto klienta PostgreSQL, importer, 246 migracji źródłowych
i uruchamianie dawnego klastra w Desktopie, Compose oraz binarce. Instalację z danymi
w PostgreSQL trzeba najpierw [przenieść wydaniem 0.14.0](#aktualizacja-instalacji-z-postgresql).
Pliki SQLite z wcześniejszych wydań gateway aktualizuje przy starcie.
[Dostępność w wydaniach](release.md)

Starsze statusy i wyniki poniżej opisują stan z podanego dnia. Wzmianki o imporcie
z PostgreSQL dotyczą wydań, które zawierały importer.

## Aktualizacja instalacji z PostgreSQL

Ostatnie wydanie stable z importerem to **0.14.0**. Nowsza wersja nie odczytuje
PostgreSQL. Jeśli znajdzie jego konfigurację lub dane bez gotowej bazy SQLite, odmawia
startu i pozostawia dane bez zmian.

Przed migracją wykonaj sprawdzoną kopię bazy i zachowaj `CANOPY_SECRETS_KEY`. W Desktopie
zamknij aplikację i skopiuj cały profil. Zapewnij miejsce na plik SQLite obok danych źródłowych.

1. Uruchom raz wydanie 0.14.0 na dotychczasowych danych.
   - **Compose.** Pobierz `docker-compose.yml` i `canopy-server` z tagu `v0.14.0`. Zachowaj
     `.env`, nazwę projektu, wolumeny i pliki override. Ustaw `CANOPY_TAG=v0.14.0`
     i uruchom `./canopy-server update`.
   - **Binarka.** Zainstaluj `canopy-gateway` z wydania `v0.14.0`, zachowując
     `CANOPY_DATABASE_URL`, klucz szyfrowania i katalog stanu. Uruchom usługę i poczekaj na
     zakończenie importu. Przy `CANOPY_MIGRATE=0` wykonaj wcześniej `canopy-gateway migrate`
     z połączeniem właściciela bazy.
   - **Desktop.** Zainstaluj wydanie `v0.14.0` i uruchom je w trybie Local.
2. Sprawdź wątki, boty i połączenia workerów. Gotowość serwera potwierdza
   `canopy-gateway migrate --sqlite-status` uruchomione z konfiguracją usługi.
3. Zainstaluj bieżące wydanie. W Compose pobierz aktualne pliki wdrożenia, wybierz
   docelowy `CANOPY_TAG` i ponownie uruchom `./canopy-server update`. Usuń
   `CANOPY_DATABASE_URL` i `POSTGRES_PASSWORD` z konfiguracji serwera.
4. Zachowaj dawny wolumen, bazę lub klaster do czasu sprawdzenia kopii zapasowej SQLite.
   Bieżące wydanie z nich nie korzysta i ich nie usuwa.

[Wdrożenie serwera](deploy.md#sqlite-w-compose-i-systemd) · [Profil Desktopu](desktop.md#cykl-życia-i-katalogi)

## Zgodność z przeniesionymi bazami

- Plik `.authority` zapisuje pochodzenie bazy (`fresh`, `postgres` albo `restore`).
  Gateway otwiera ukończony import tak samo jak bazę utworzoną od początku. Niedokończony
  import zatrzymuje start. Dokończ go w wydaniu 0.14.0.
- Tabela `canopy_postgres_import` i plik `gateway.sqlite.postgres-import` potwierdzają
  dawny import. Pozostaw je obok bazy.
- Funkcja `canopy_pg_jsonb_text` odtwarza kanoniczny zapis `jsonb`, z którego powstały skróty
  zapisanych konfiguracji i artefaktów. Zmiana jej wyniku unieważniłaby te skróty.
- Gateway nadal pokazuje właścicielowi [potwierdzenie migracji serwera](deploy.md#zabezpieczenie-bazy-po-migracji-serwera),
  jeśli nie zostało zaakceptowane przed aktualizacją.

[Test zgodności](../packages/db/test/sqlite-legacy-compat.test.ts) · [Bootstrap](../packages/db/src/sqlite-bootstrap/index.ts)

## Historia schematu

Status (2027-01-02, kod źródłowy). [Wersja 47](../packages/db/src/sqlite-schema/v47-webhooks.sql)
dodaje [wychodzące webhooki](webhooks.md), kolejkę i historię dostaw.
Filtr źródła korzysta z istniejącego pola `createdViaMcp` w ustawieniach wątku.
Subskrypcje i dostawy pozostają na źródłowym gatewayu przy konsolidacji.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2027-01-02, kod źródłowy). [Wersja 46](../packages/db/src/sqlite-schema/v46-storage.sql)
dodaje [dwie kolumny](../packages/db/src/sqlite-schema/v46-columns.sql) na końcu
`thread_events`. Przy aktualizacji pliku migrator porównuje definicje tabeli
z wersji 45 i 46 w pamięci. Dopuszcza wyłącznie dodanie tych pól z wartością
`NULL` w istniejących wierszach. Zmiana katalogu, utworzenie widoków, wpisy
w kolejce i kontrola schematu odbywają się w jednej transakcji. Budowa indeksu
`connector_executions_thread` wymaga odczytu tabeli wykonań konektorów.
[Kompresja](database-retention.md#kompresja-w-sqlite) przebiega po starcie
gatewaya i zachowuje postęp wcześniejszej kompresji replikacji.
[Test aktualizacji](../packages/db/test/sqlite-schema-upgrade.test.ts) ·
[Test odczytu po restarcie](../apps/gateway/test/sqlite-storage-compaction.test.ts)

Status (2026-12-31, kod źródłowy). [Wersja 44](../packages/db/src/sqlite-schema/v44-process-watchdogs.sql)
dodaje tabelę `process_watchdogs` i dopuszcza narzędzia obserwacji procesów
w wyzwalaczach tabeli `agent_bus_calls`. Po aktualizacji tabela jest pusta.

Status (2026-12-28, kod źródłowy). [Wersja 43](../packages/db/src/sqlite-schema/v43-show-timeline.sql)
dopuszcza `show_timeline` w wyzwalaczach `INSERT` i `UPDATE` tabeli `agent_bus_calls`.
Zachowuje dotychczasowe wywołania.
[Nowa baza](../tests/integration/agent-bus-model.test.ts) · [Aktualizacja](../packages/db/test/sqlite-schema-upgrade.test.ts) · [Dostępność w wydaniach](release.md)

Status (2026-12-26, kod źródłowy). [Wersja 39](../packages/db/src/sqlite-schema/v39-autoresearch.sql)
dodaje lokalną tabelę `autoresearch_runs`. [Wersja 40](../packages/db/src/sqlite-schema/v40-autoresearch-trials.sql)
przenosi próby do `autoresearch_trials` i unikalne adresy do `autoresearch_sources`.
Każda przeniesiona próba zachowuje numer i otrzymuje bieżącą rewizję przebiegu.
Migracja uzupełnia czas pomiarów albo liczbę źródeł i opróżnia listę prób w nagłówku.
Zachowuje stan wysłanego żądania oraz cache. Nie odtwarza brakujących kosztów ani
powiązań między hipotezami. [Wersja 41](../packages/db/src/sqlite-schema/v41-autoresearch-plans.sql)
dodaje puste tabele planów z rozmów (`autoresearch_plans`) i szablonów właściciela
(`autoresearch_templates`). Zachowuje dotychczasowe badania.

[Wersja 42](../packages/db/src/sqlite-schema/v42-autoresearch-lifecycle.sql)
odtwarza powiązania wątków z zapisanych planów oraz identyfikatorów w stanie
przebiegu. Sprawdza właściciela, projekt, workspace i workera. Kolejne wiadomości
tego samego planu mogą wskazywać jeden wątek. Migracja pomija sprzeczne przypisania,
usunięte wątki oraz wątki bez potwierdzonego pochodzenia. Tytuł wątku nie wpływa
na wynik. Tylko plany zapisywały pierwotne worktree. Dla wcześniejszych wątków
wykonawczych `worktree_id` pozostaje puste, bo w tym samym workspace można było
zmienić worktree. Wątki planowania oraz już zarchiwizowane wątki pomijają kolejkę
archiwizacji. Obie kolejki sprzątania i rejestr usuniętych badań pozostają puste.
[Zmiana kolejki powiadomień](../packages/db/src/sqlite-schema/v42-research-push.sql)
zachowuje dotychczasowe wpisy i dodaje rodzaj zdarzenia `autoresearch`.

Nowa instalacja zaczyna z pustymi tabelami badań. [Testy utworzenia i aktualizacji](../packages/db/test/sqlite-autoresearch-upgrade.test.ts)
· [Model danych](data-model.md) · [Dostępność w wydaniach](release.md)

Status (2026-12-16, kod źródłowy). Wersja 36 zmienia [wyzwalacz przypisania wątku](../packages/db/src/sqlite-schema/v36-project-switch.sql). Przy [zmianie projektu przez agenta](worktrees.md#zmiana-projektu-przez-agenta) sprawdza uprawnienie transakcji, aktywną turę właściciela i zapisany cel przełączenia. Tabele pozostają bez zmian. [Test aktualizacji z v35](../apps/gateway/src/store/thread-creation-sqlite.test.ts) i [test na nowej bazie](../tests/integration/switch-project.test.ts) obejmują obie ścieżki. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Wersja 35 dodaje lokalną tabelę [`messenger_display_names`](../packages/db/src/sqlite-schema/v35-messenger-names.sql). Po aktualizacji i imporcie z PostgreSQL tabela jest pusta. Gateway uzupełnia ją przy odbiorze wiadomości. Dostępność zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Wersja 34 dodaje lokalny [dziennik zmian pozycji przez konektor](../packages/db/src/sqlite-schema/v34-connector-batches.sql). Po aktualizacji lub imporcie z PostgreSQL tabela jest pusta. Klucze obce wiążą konto i bota z tym samym właścicielem. Dziennik przechowuje zakres decyzji, klucze idempotencji i wyniki poszczególnych pozycji [przy wznawianiu zlecenia](connectors.md#zmiany-wielu-pozycji-przez-bota). [Test nowej bazy i aktualizacji z v33](../packages/db/test/sqlite-connector-batches-upgrade.test.ts) · [Dostępność w wydaniach](release.md)

Status (2026-12-15, kod źródłowy). Wersja 33 dodaje [trzy tabele prywatnego sejfu](../packages/db/src/sqlite-schema/v33-personal-vault.sql). Przechowują zaszyfrowane wpisy właściciela, uprawnienia botów do wskazanych pól i prośby o dostęp bez wartości tych pól. Klucze obce wymagają, by bot i wpis należały do tego samego właściciela. Po aktualizacji lub imporcie z PostgreSQL tabele są puste. Dane sejfu nie podlegają replikacji ani konsolidacji. [Test nowej bazy i aktualizacji](../packages/db/test/sqlite-personal-vault-upgrade.test.ts) · [Dostępność w wydaniach](release.md)

Status (2026-12-14, kod źródłowy). Wersja 32 dodaje tabelę [`worker_pool_network`](../packages/db/src/sqlite-schema/v32-pool-network.sql). Dla każdego właściciela gateway może zapisać w niej jeden zestaw zaszyfrowanych poświadczeń OAuth Tailscale wspólny dla jego [pul workerów](worker-pools.md). Po aktualizacji lub imporcie z PostgreSQL tabela jest pusta. Dotychczasowe poświadczenia poszczególnych pul pozostają bez zmian. [Test nowej bazy i aktualizacji](../packages/db/test/sqlite-schema-upgrade.test.ts)

Status (2026-12-14, kod źródłowy). Wersja 31 dodaje [powiązanie konta Discorda](data-model.md). Po aktualizacji lub imporcie tabela jest pusta. Zapisane trasy pozostają bez zmian. Właściciel potwierdza swoje konto przed pierwszą rozmową głosową.

Status (2026-12-14, kod źródłowy). Wersje 28–30 dodają [przepływy, historię uruchomień, powiązania wątków i scenariusze testowe](data-model.md#automatyzacje). Po imporcie z PostgreSQL te tabele są puste.

Status (2026-12-14, kod źródłowy). Przy migracji pliku sprzed wersji 22 [walidator](../packages/db/src/sqlite-schema/index.ts) zachowuje separator LF lub CRLF przed pierwszym ograniczeniem tabeli we wbudowanym SQL. Dzięki temu rozpoznaje też definicje z paczek Windows. Nadal wymaga dokładnej zgodności całych definicji poza dodaniem pięciu kolumn. Nowe bazy i pliki od wersji 22 pomijają tę ścieżkę. [Test obu formatów](../packages/db/test/sqlite-schema-upgrade.test.ts)

Status (2026-12-14, kod źródłowy). Przy przejściu ze schematu sprzed wersji 22 aktualizacja pliku, odtworzenie i import dodają [pięć kolumn](../packages/db/src/sqlite-schema/v22-columns.sql) bez skanowania historii. SQLite podczas każdego `ALTER TABLE … ADD COLUMN` sprawdza wszystkie rekordy tabeli `STRICT`, co przy dużej bazie mogło przekroczyć [limit czasu startu](updates.md#wymiana-restart-i-rollback). Nowa baza nadal wykonuje te polecenia na pustych tabelach.

[Migrator](../packages/db/src/sqlite-schema/upgrade.ts) porównuje definicje trzech tabel ze wzorcami wersji 21 i 22, które SQLite tworzy w pamięci. Dopuszcza wyłącznie dopisanie na końcu kolumn dopuszczających `NULL` bez wartości domyślnej. Starsze wiersze odczytują je jako `NULL`. W transakcji `BEGIN IMMEDIATE` dołączone rozszerzenie SQLite zmienia wyłącznie te trzy definicje w katalogu, odświeża schemat i przywraca ustawienia ochrony połączenia. Migrator tworzy widoki i kolejkę kompresji oraz weryfikuje pełny schemat przed zatwierdzeniem. Błąd wycofuje całą migrację. [Test ponowienia](../packages/db/test/sqlite-schema-upgrade.test.ts) · [Test odczytu i kompresji](../apps/gateway/test/sqlite-storage-compaction.test.ts)

Status (2026-12-14, kod źródłowy). Wersje 23–27 dodają [pule workerów](worker-pools.md), konfigurację dostawców, klucze Git, zasady automatyzacji i wzorce Boat. Po imporcie z PostgreSQL tabele pul są puste. Przy [konsolidacji](linked-computers.md#konsolidacja-dodatkowego-komputera) te dane pozostają na źródłowym gatewayu.

Status (2026-12-13, kod źródłowy). Wersja 22 dodaje kolumny do bezstratnej kompresji zdarzeń i replikacji oraz lokalną kolejkę pracy. Aktualizacja i import z PostgreSQL zakładają kolejkę dla zachowanych wątków. Gateway przepisuje treść partiami podczas pracy. Numer migracji PostgreSQL pozostaje równy 0246. [Schemat](../packages/db/src/sqlite-schema/v22-storage.sql) · [Test wznowienia](../apps/gateway/test/sqlite-storage-compaction.test.ts) · [Kompresja](database-retention.md#kompresja-w-sqlite)

Status (2026-12-13, kod źródłowy). Wersja 21 dodaje kolumnę `threads.policy_paused_turn_id`. Gateway zapisuje w niej identyfikator nieudanej tury, po której wstrzymał automatyczne uruchamianie kolejnych tur do czasu otrzymania nowej wiadomości od właściciela. Nowe wątki oraz wątki po aktualizacji z wersji 20 lub imporcie z PostgreSQL mają w tej kolumnie `NULL`. [Schemat](../packages/db/src/sqlite-schema/v21-policy-pause.sql) · [Test aktualizacji](../packages/db/test/sqlite-schema-upgrade.test.ts)

Status (2026-12-12, kod źródłowy). Wersja 20 dodaje lokalny indeks `issue_thread_mentions`. Nowa baza, aktualizacja z wersji 19 i import z PostgreSQL odtwarzają go z zachowanych wzmianek w `turns.input` i `turn_steers.input`. Wyzwalacze aktualizują indeks w transakcji wiadomości, w tym po edycji kolejki, przewinięciu i przywróceniu rozmowy. Tabela nie ma osobnego źródła w PostgreSQL. [Historia pracy przy zgłoszeniu](threads.md#historia-pracy-przy-zgłoszeniu)

Status (2026-12-12, kod źródłowy). Wersja 19 pozwala zakolejkować jedną kontynuację z powodem `worker_update` dla każdej przerwanej tury. Tabela `worker_update_interrupts` przechowuje powiązania tur z poleceniami aktualizacji i przerwania na czas obsługi aktualizacji przez gateway. Po migracji i po imporcie z PostgreSQL tabela jest pusta. [Schemat](../packages/db/src/sqlite-schema/v19-worker-update.sql) · [Test aktualizacji](../packages/db/test/sqlite-schema-upgrade.test.ts)

Status (2026-12-12, kod źródłowy). Wersja 18 dodaje `show_model` do listy narzędzi dozwolonych przy zapisie i aktualizacji wywołań szyny agentów. [Schemat](../packages/db/src/sqlite-schema/v18-show-model.sql) · [Test aktualizacji](../packages/db/test/sqlite-schema-upgrade.test.ts)

Status (2026-12-06, kod źródłowy). Wersja 16 pomija zdarzenia tur uruchomionych przez bota przy zapisie do kolejki push. Gateway sprawdza pochodzenie tury również przed wysłaniem powiadomienia zakolejkowanego przed aktualizacją. [Schemat](../packages/db/src/sqlite-schema/v16-mobile-push.sql) · [Test aktualizacji](../apps/gateway/src/push/sqlite-outbox.test.ts)

Status (2026-12-06, kod źródłowy). Wersja 15 odłącza pokoje botów od projektów. Zachowuje właściciela, członków, epoki i historię pokoju po usunięciu dawnego projektu. Pokój przejmuje dotychczasowy skuteczny tryb kontroli zakończenia i czas ostatniej zmiany polityki. Rezerwacje budżetu z zachowanym zapisem kontroli pokoju przechodzą do budżetu tego pokoju. Migracja zatrzymuje dyskusje, w których bot wykonywał zlecenie lub czekał na kontrolę wyniku. [Schemat](../packages/db/src/sqlite-schema/v15-owner-rooms.sql) · [Test aktualizacji](../packages/db/test/sqlite-finish-check-upgrade.test.ts)

Status (2026-12-05, kod źródłowy). Wersja 13 dodaje pokoje projektu, członkostwa, kolejkę uczestników, migawki syntezy, publikacje materiałów i powiązania z wątkami. Wersja 14 dodaje polityki, budżety i wyniki kontroli zakończenia. [Pokoje](pokoje-botow.md) · [Kontrola zakończenia](finish-check.md)

Status (2026-12-05, kod źródłowy). Przy konsolidacji blokada wyłączonego gatewaya
obejmuje całą transakcję odczytu zatwierdzonych sekretów z SQLite, także gdy odczyt kończy się błędem.

Status na 2026-12-01. Gateway domyślnie używa SQLite od wydania `0.13.0-nightly.11`. Osobny dziennik SQLite pozostaje na każdym workerze. Dostępność w beta i stable podają [wydania](release.md).
Status (2026-12-03, kod źródłowy). Gateway wykonuje kosztowne odczyty WAL w osobnym wątku. Binarka serwerowa i Desktop zawierają kod wątku oraz rozszerzenie do przerywania zapytań. Na macOS wszystkie wątki Bun korzystają z biblioteki SQLite wybranej przy starcie procesu. Uruchomienie ze źródeł buduje rozszerzenie przy pierwszym użyciu za pomocą Clang (na Linuksie i Windows również LLD). Kolejne uruchomienia korzystają z biblioteki zapisanej w prywatnym katalogu pamięci podręcznej dla danej platformy i wersji kodu. Gdy wątek nie może wystartować lub kończy pracę po błędzie, gateway podaje przyczynę w logu, korzysta z dotychczasowych połączeń i ponawia próbę po pięciu sekundach. [Zasady odczytu](durability.md#połączenia-sqlite-gatewaya)

Aktualizacja (2026-12-01). Binarka i Desktop na macOS zawierają SQLite zgodne z zapytaniami gatewaya, w tym z sortowaniem wewnątrz agregacji. [Budowanie binarek](release.md#binaria-gateway-i-worker)
Od wydania `0.13.0-nightly.12` kwalifikacja do kompakcji i wybór kluczy okna historii korzystają z indeksów wątków. [Retencja](database-retention.md) · [Transkrypt](transcript.md)

Od wersji 3 schemat SQLite ogranicza publikację metadanych workera w dzienniku wątków. Raportowanie postępu pobierania wydania nie uruchamia synchronizacji każdego wątku na tym workerze. Indeks aktywnych tur przyspiesza odczyt kolejki pojedynczego bota. [Replikacja](../packages/db/test/sqlite-replication-behavior.test.ts)

Status gałęzi rozwojowej (2026-12-01). Schemat SQLite w wersji 5 pomija w dzienniku replikacji zmianę samego czasu sprawdzenia w raportach CLI i narzędzi automatyzacji. Gateway zapisuje w bazie także nowy czas sprawdzenia. [Konfiguracja workerów](worker-config.md) · [Test replikacji](../packages/db/test/sqlite-replication-behavior.test.ts)

Status (2026-12-02, kod źródłowy). Schemat w wersji 6 dopuszcza zapis potwierdzenia narzędzia `propose_plugin` z wątku. Paczka korzysta z istniejących tabel załączników i transkryptu. [Plugins](plugins.md#plugin-na-prośbę-użytkownika)

Status (2026-12-02, kod źródłowy). Schemat w wersji 7 zapisuje dzienne agregaty aktywności właściciela niezależnie od historii wątków. [Statystyki aktywności](usage.md#statystyki-aktywności)

Status (2026-12-02, kod źródłowy). Schemat w wersji 8 dopuszcza zapis limitów kont Antigravity w tabeli `provider_usage`. Aktualizacja zachowuje dotychczasowe wpisy i działanie triggera limitów botów. [Test aktualizacji schematu](../packages/db/test/sqlite-schema-upgrade.test.ts)

Status (2026-12-03, kod źródłowy). Schemat w wersji 10 utrwala oczekiwanie kolejki wątku na reset limitu. Wersja 9 wydzieliła zużycie advisora z wątków na podstawie zachowanych liczników. [Raport Usage](usage.md) · [Test aktualizacji](../packages/db/test/sqlite-advisor-usage-upgrade.test.ts)

Status (2026-12-03, kod źródłowy). Schemat w wersji 11 przechowuje konfigurację serwera MCP, rejestracje klientów, oczekujące zgody i granty OAuth w pliku gatewaya. Gateway przechowuje skróty kodów oraz tokenów. Ustawienia i poświadczenia pozostają w instalacji, która je obsługuje, również podczas konsolidacji. [Schemat MCP](../packages/db/src/sqlite-schema/v11-external-mcp.sql)

Status (2026-12-03, kod źródłowy). Schemat w wersji 12 zapisuje sposób udostępniania serwera MCP, ustawienia nasłuchu, zapamiętane adresy proxy i Tailscale oraz dokładny wpis utworzony przez Canopy w Tailscale Serve. Aktualizacja zachowuje dotychczasowy origin, port i zgody OAuth. Konfiguracja pozostaje w trybie proxy, z dotychczasowym portem ustawionym ręcznie i dotychczasowym originem zapamiętanym jako adres proxy. [Rozszerzenie schematu MCP](../packages/db/src/sqlite-schema/v12-external-mcp-exposure.sql)

Przy pierwszym starcie gateway aktualizuje istniejące pliki w wersjach 1–43 do wersji 44. Krok v4 dodaje współdzielenie definicji narzędzi poleceń bota oraz podsumowanie i czyszczenie rozmowy. Krok v5 zastępuje jeden trigger i buduje dwa indeksy częściowe. W tym celu jednokrotnie przegląda tabele `bot_channel_conversations` i `bot_channel_inputs`. Do indeksów trafiają tylko rozmowy z niepustym `first_received_at` i wpisy o statusie `attempted`. Krok v6 aktualizuje triggery sprawdzające nazwę narzędzia szyny agentów. Krok v7 uzupełnia statystyki z zachowanych lokalnych wątków, tur i wiadomości. Krok v8 przebudowuje tabelę `provider_usage`. Krok v9 przebudowuje tabelę `usage_buckets`, aktualizuje rewizje przeniesionych koszyków i resetuje kursory synchronizacji statystyk z partnerami, zachowując lokalne kopie ich agregatów. Krok v10 dodaje termin oczekiwania do kolejki tur oraz osobne rozpoznanie kontynuacji po limicie. Krok v11 tworzy puste tabele serwera MCP. Krok v12 rozszerza ustawienia serwera MCP. Gateway zatwierdza wszystkie potrzebne kroki i numer wersji w jednej transakcji. Przy odtwarzaniu podpisanej kopii sprawdza schemat zapisany w archiwum i aktualizuje prywatną kopię. [Aktualizacja](../packages/db/src/sqlite-schema/upgrade.ts) · [Test odtwarzania kopii](../apps/gateway/test/sqlite-schema-upgrade.test.ts)

## Postęp sprawdzony na gałęzi migracji

Lista zapisuje odbiór migracji w grudniu 2026. Testy importera, przełączenia i zgodności
z PostgreSQL usunięto razem z importerem. Odnośniki prowadzą do testów, które pozostały.

- [x] Porównano schemat PostgreSQL po migracji 0246 ze schematem SQLite w wersji 2. Zgadza się 226 tabel, 2127 kolumn i 433 klucze obce. Schemat ma odpowiedniki czterech indeksów GIN oraz czterech widoków. 615 kolumn UUID porównuje wartości bez rozróżniania wielkości liter, a klucze tekstowe zachowują oryginalną pisownię. [Testy schematu](../packages/db/test/sqlite-schema.test.ts)
- [x] Klient plikowy stosuje WAL, `synchronous=FULL`, klucze obce i `BEGIN IMMEDIATE`. Testy obejmują równoczesny dostęp, savepointy i odzyskiwanie po błędzie zatwierdzenia. [Testy klienta](../packages/db/test/sqlite-client.test.ts)
- [x] Triggery dziennika replikacji publikują przy końcowym zatwierdzeniu transakcji gatewaya. Sprawdzono numerację po restarcie i ponowienie po błędzie odroczonego klucza obcego. [Testy dziennika](../packages/db/test/sqlite-replication-behavior.test.ts)
- [x] Dwa połączenia SQLite przetworzyły ponownie ten sam dziennik workera. Kursor powyżej `2^53`, projekcja oraz jedna komenda oczekująca na ACK przetrwały restart. [Testy zapisu zdarzeń](../apps/gateway/test/ingest.test.ts)
- [x] Kolejka botów weryfikuje właściciela, workera i dzierżawę przy zapisie wyniku oraz odtwarza stan niepewnej wysyłki po restarcie. [Testy kolejki](../apps/gateway/src/bots/sqlite-queue.test.ts)
- [x] Na SQLite i PostgreSQL worker kontynuował przez gRPC tę samą sesję bota między Canopy i Slackiem. Po odłączeniu workera i cofnięciu dostępu autorowi wiadomości Telegrama ponowienie zostało odrzucone. [Test cofnięcia dostępu](../tests/integration/bot-harness-messenger-revocation.test.ts) · [Wspólna historia](../tests/integration/bot-chat-history-shared.test.ts)
- [x] Sprawdzono kursory luster, odrzucenie zapisu ze starej subskrypcji i jednokrotne zatwierdzenie transferu. [Testy replikacji](../apps/gateway/src/computers/replication-sqlite.test.ts)
- [x] Importer strumieniuje binarny `COPY` ze spójnego obrazu PostgreSQL. Porównuje rekordy, sprawdza sumy blobów i klucze obce, odtwarza stan sekwencji i sprawdza integralność docelowej bazy. Testy obejmują starszy schemat, przerwanie procesu, przepełnienie dysku oraz powtórzenie importu.
- [x] Import uruchomiony przez właściciela tabel na PostgreSQL 17 rozpoznaje automatyczny `VACUUM` i czeka na blokadę tabeli przed otwarciem migawki. Osobna sesja klienta wykonująca `VACUUM` powoduje odmowę przełączenia.
- [x] Pierwsze uruchomienie zapisuje tożsamość docelowej bazy. Dwa równoczesne starty wybierają tę samą bazę. Utrata lub podmiana autorytatywnego pliku zatrzymuje start, zanim aplikacja mogłaby odtworzyć nieaktualne dane. [Bootstrap](../packages/db/src/sqlite-bootstrap/index.ts) · [Test restartu](../packages/db/test/sqlite-bootstrap.test.ts)
- [x] Kolejka powiadomień mobilnych uzyskuje i wygasza dzierżawy; przetestowano dwóch konsumentów i dwóch właścicieli na SQLite. [Test](../apps/gateway/src/push/sqlite-outbox.test.ts)
- [x] Konfiguracja zapisuje konto komunikatora. Triggery Slacka przypisują kontekst i epokę oraz usuwają treść i zależne wyniki FTS po odebraniu dostępu. [Test prywatności](../apps/gateway/test/sqlite-messenger-privacy.test.ts)
- [x] Na startującym serwerze import przejął istniejące poświadczenia workera, ACK, historię, ustawienia i zaszyfrowany sekret z PostgreSQL 17. Po wyłączeniu źródła worker ponowił żądanie i wykonał kolejną turę. Bot zachował identyfikatory i kolejność wiadomości sprzed migracji. Ponowienie zwróciło pierwotną turę, a kolejna wiadomość otrzymała odpowiedź w tej samej sesji dostawcy.
- [x] Sprawdzono samoczynną aktualizację binarki przy imporcie dłuższym od terminu starego supervisora. Po awarii webu przy już zablokowanym źródle menedżer usługi mógł ponowić start nowej wersji. Osobna próba objęła migrator z poświadczeniami właściciela przy `CANOPY_MIGRATE=0`.
- [x] Worker po gRPC zarejestrował się, zastosował konfigurację i wykonał turę. Po restarcie gatewaya i workera odtworzył ACK i odpowiedź, odrzucił duplikat oraz wykonał następną turę. [Test WorkerLink](../tests/integration/sqlite-worker-restart.test.ts)
- [x] Dwa gatewaye po TLS odrzuciły wywołanie do bota obcego właściciela. Po restarcie poprawne żądanie zwróciło pierwotne potwierdzenie. [Test uprawnień](../tests/integration/linked-agents-sqlite.test.ts)
- [x] Odczyty historii obejmują forki, rewind, duże elementy i kursory powyżej `2^53`. Konfiguracja workera i globalne odwołania do sekretów przetrwały restart. [Historia](../apps/gateway/src/store/thread-snapshot-sqlite.test.ts) · [Konfiguracja](../apps/gateway/src/store/worker-config-sqlite.test.ts)
- [x] Sprawdzono retencję, rollback terminu kolejnej partii i granty diagnostyczne. [Test](../apps/gateway/test/sqlite-diagnostics-maintenance.test.ts)
- [x] Konsolidacja sprawdza właściciela, konflikty i zatwierdzone sekrety. Po późnej kolizji UUID wycofuje całą transakcję. [Test](../apps/gateway/test/consolidation-sqlite.test.ts)
- [x] Obraz Compose z włączonym SQLite przeszedł świeży start i import z lokalnego oraz zewnętrznego PostgreSQL. Ponowny start działał po usunięciu źródła. Zweryfikowano również binarkę standalone.
- [x] Lokalny runtime Desktop na Linux x64 przeszedł aktualizację z PostgreSQL 18, start nowego profilu bez serwera PostgreSQL oraz Move i Join przez SSH. [Aktualizacja](../apps/desktop/test/database-upgrade.integration.test.ts) · [Przenoszenie](../apps/desktop/test/migration-desktop.live.test.ts)
- [x] Po restarcie na tym samym pliku `Update all` wznowił przerwaną aktualizację. Gateway odtworzył ustawienia sieci, przyjął ponowne połączenie zdalnego Desktopu i telefonu oraz odmówił zmiany portu przez innego właściciela. [Aktualizacje](../tests/integration/update-center.test.ts) · [Sieć](../tests/integration/network-access.test.ts)

## Schemat i aktualizacja istniejącej instalacji

- [x] Dla początkowej wersji 1 (PostgreSQL 0243) porównano 427 ograniczeń `CHECK`, 224 klucze główne, 57 ograniczeń unikalności i 256 indeksów dodatkowych. Przypisano odpowiedniki wszystkim 166 powiązaniom triggerów źródłowych. Testy poszczególnych operacji opisano powyżej.
- [x] Aktualizacja istniejącego pliku SQLite z wersji 1 do 2 zachowuje identyfikatory wiadomości botów, ich kolejność i potwierdzenie migracji serwera. Na lokalnym wdrożeniu Compose sprawdzono też odtworzenie kontenera po aktualizacji z zachowaniem wolumenu i tożsamości instalacji. [Testy aktualizacji schematu](../packages/db/test/sqlite-schema-upgrade.test.ts)
- [x] Podłączono klienta, transakcje i savepointy. Testy importu i gatewaya sprawdzają 64-bitowe liczniki, daty, tablice, JSON, wartości logiczne, kwoty i dane binarne.
- [x] Przy starcie rozróżniono nową instalację, źródło PostgreSQL, niedokończony import i zweryfikowaną bazę SQLite. Dotyczy desktopu, binarki serwerowej i Compose.
- [x] Import zatrzymywał zapisy gatewaya do źródła na czas przełączenia, także z drugiej instancji. Odczytywał spójny obraz danych, kopiował go partiami do prywatnego pliku i zachowywał oryginalną bazę oraz klucz szyfrujący.
- [x] Przed publikacją sprawdzano komplet tabel, liczby i treść rekordów, klucze obce, integralność, kursory i stan kolejek. Testy objęły wyłączenie procesu w połowie kopiowania, brak miejsca, równoczesny start i restart po udanym przełączeniu.
- [x] Po zatwierdzeniu kolejne uruchomienia używały SQLite. Świeży desktop i serwer uruchamiały się bez pobrania PostgreSQL.

## Zakres zmian w zapytaniach

Ścieżki w tabeli są względne do `apps/gateway/src/`. Jednostką odbioru jest zachowanie w całym obszarze, łącznie z zapytaniami budowanymi we fragmentach i wywołaniami funkcji z migracji.

| Stan | Ścieżki | Zachowanie sprawdzone na SQLite |
| --- | --- | --- |
| [x] | `store/`, `core/`, `api/`, `worker-link/` | Przyjęcie zdarzenia i ACK po commicie, kolejność i deduplikacja, strony historii, outbox komend, idempotencja, dzierżawy, restart i zakres właściciela. |
| [x] | `bots/`, `messengers/`, `push/` | Jednokrotne przejęcie pracy przy konkurencji, wygaśnięcie dzierżawy, wznowienie tury, dostarczenie wiadomości i wyszukiwanie pełnotekstowe. |
| [x] | `computers/`, `config-sync/`, `thread-transfers/`, `workspace-copy/` | Zegar i zakresy replikacji, staging, generacje, ponowienie transferu, synchronizacja konfiguracji i blobów. |
| [x] | `connectors/`, `github/`, `proxies/`, `agent-environment/`, `project-agent-roles/` | Zapytania o granty i role, dostawcy, obsługa sekretów oraz kolejki i cache GitHub. |
| [x] | `memory/`, `drafts/`, `imports/`, `usage/`, `worktrees/` | Rewizje, konflikty zapisu, agregaty kosztów, import partiami, spójność z wątkiem. |
| [x] | `maintenance/`, `diagnostics/`, `storage-cli.ts` | Retencja podczas zapisów, kontrola rozmiaru, odzyskiwanie przestrzeni, diagnostyka zapytań i blokad. |
| [x] | `updates/`, `desktop-updates/`, `network/`, `remote-devices/`, `files/`, `attachments/`, `device-artifacts/` | Zapytania pomocnicze, powiązania plików, uprawnienia urządzeń oraz aktualizacje. |
| [x] | `gateway.ts`, `runtime.ts`, `migrate-cli.ts`, `migration/` | Pełny start, kontrola wyłącznego dostępu, eksport, odtwarzanie i konsolidacja instalacji SQLite. |

Przy kolejnych zmianach SQL punktami wejścia do przeglądu są:

| Rodzaj zapytania | Implementacja |
| --- | --- |
| Zapis zdarzenia workera, ACK i ponowne dostarczenie komendy | [Ingest](../apps/gateway/src/store/ingest.ts) · [Outbox](../apps/gateway/src/store/outbox.ts) |
| Dostęp właściciela, blokady i przejęcie pracy | [Moduły](../apps/gateway/src/store/module-access.ts) · [Harmonogram](../apps/gateway/src/store/bus-schedules.ts) · [Tury botów](../apps/gateway/src/bots/store-turns.ts) |
| Historia forka, selekcja po kluczu i wyszukiwanie pełnotekstowe | [Elementy snapshotu](../apps/gateway/src/store/thread-snapshot-items.ts) · [Okno klienta](../apps/gateway/src/store/client-window-keys.ts) · [Wyszukiwanie Slacka](../apps/gateway/src/messengers/channel-context-search.ts) |
| Synchronizacja i wyzwalacze wykonywane przy zatwierdzeniu | [Zegar zakresu](../apps/gateway/src/computers/range-clock.ts) · [Konfiguracja](../apps/gateway/src/config-sync/persistence.ts) · [Wyzwalacze replikacji](../packages/db/src/sqlite-schema/behavior/replication.ts) |
| Zadania okresowe, zużycie dysku i kopie | [Kompakcja](../apps/gateway/src/maintenance/transcript.ts) · [Operacje na pliku](../apps/gateway/src/maintenance/sqlite-storage.ts) · [Archiwa SQLite](../apps/gateway/src/migration/sqlite-archive.ts) |

Dla autoryzacji i harmonogramów testy na osobnych połączeniach sprawdzają wygaśnięcie dzierżawy, odrzucenie starej epoki i cofnięcie całej transakcji po błędzie. [Sekrety](../apps/gateway/src/store/sqlite-credential-leases.test.ts) · [Szyna agentów i harmonogramy](../apps/gateway/test/agent-bus-sqlite.test.ts)

## Zależności od zachowania silnika

- `RETURNING` na SQLite odczytuje wiersz przed modyfikacją przez trigger `AFTER`. Zapytania zwracające np. kolejność wątku, rewizję lub epokę muszą odczytać wynik końcowy w tej samej transakcji.
- Kursor wyznaczony ze znacznika czasu musi zachować sześć cyfr ułamkowych przejętych z PostgreSQL. Zegar SQLite generuje milisekundy. Przy odczycie liczników 64-bitowych trzeba zachować precyzję również powyżej `2^53`.
- FTS5 ma własną tokenizację i ranking BM25. Należy sprawdzić zakres widoczności i wyszukiwanie na danych właściciela.

## Próba obciążeniowa na danych syntetycznych

Pomiary z grudnia 2026 porównują oba silniki przed usunięciem PostgreSQL.

Import syntetycznej bazy PostgreSQL 17 o rozmiarze **9,543 GiB** do schematu SQLite w wersji 1 (PostgreSQL 0243) trwał **61,3 s**, łącznie z weryfikacją i publikacją pliku. Zawierała 2143 wątki, 7560 tur, dzienniki, historię i bloby. Szczytowe dodatkowe zajęcie dysku wyniosło **9,36 GiB**, łącznie **19,92 GiB** z zachowanym źródłem i jego WAL. Szczyt RSS procesu importera wyniósł **204 MiB**. Próby wykonano na współdzielonym hoście Linux z lokalnym NVMe i Btrfs, bez opróżniania pamięci podręcznej.

Pięć połączeń gRPC WorkerLink wysyłało `itemDelta` dla 12 tur, podczas gdy gateway obsługiwał synchronizację zakresów i retencję. Pierwsze próby wykazały koszt selekcji wątków do kompakcji i wyszukiwania elementów historii. Po przejściu na indeksowane odczyty ten sam ruch odtworzono po dwa razy na każdym silniku, z końcowym schematem UUID i trwałym zapisem każdego zdarzenia. SQLite używał `WAL + FULL`, PostgreSQL miał włączone `fsync` i `synchronous_commit`.

| Obciążenie | SQLite, p95 od wysłania do ACK | PostgreSQL, p95 od wysłania do ACK | Transakcje zapisujące/s, SQLite | Transakcje zapisujące/s, PostgreSQL |
| --- | ---: | ---: | ---: | ---: |
| 8 zdarzeń/s przez 20 s | 36–38 ms | 46–48 ms | 12,75 | 12,55 |
| 80 zdarzeń w 1 s | 30–37 ms | 25–61 ms | 84–85 | 83–85 |
| 80 zdarzeń/s przez 20 s | 40–41 ms | 34–35 ms | 84,75 | 84,65–84,90 |

W ostatniej próbie SQLite potwierdził 1600 zdarzeń w 20 s, a ostatni ACK PostgreSQL dotarł 2–8 ms po końcu okna. Liczniki transakcji w WAL obejmują także zapisy w tle. Mediana pamięci procesów (PSS) wyniosła **201–222 MiB** dla gatewaya z SQLite oraz **537–544 MiB** dla gatewaya z PostgreSQL z `shared_buffers=256MB`. Pomiar pomija systemową pamięć podręczną plików i proces klienta testowego. Po restarcie na obu silnikach sprawdzono 3704 potwierdzone zdarzenia, kursory i 24 projekcje historii. Najdłuższe okno nadawania trwało 20 s.

## Dostawa i odbiór

- [x] Desktop i binarka serwerowa używają SQLite od pierwszego startu. Instalator Compose przypisuje docelowy wolumen do identyfikatora instalacji i odmawia aktualizacji nieprzeniesionej bazy PostgreSQL. [Instalator](../deploy/canopy-server) · [Wdrożenie](deploy.md)
- [x] Po imporcie serwer wymaga od właściciela jawnego potwierdzenia zmiany bazy. Ekran dla Dockera podaje katalog wymagający trwałego montowania oraz ryzyko odtworzenia kontenera. [Zabezpieczenie bazy](deploy.md#zabezpieczenie-bazy-po-migracji-serwera)
- [x] Testy gatewaya i WorkerLink używają plikowych baz SQLite. Testy artefaktów CI uruchamiają bazę dostarczonym gatewayem. [Fixture SQLite](../tests/integration/support/gateway-sqlite.ts) · [Testy binarek](../.github/workflows/binary-smoke.yml)
- [x] Usunięto klienta PostgreSQL, importer, migracje źródłowe i pobieranie binariów w Desktopie. Pełną weryfikację rewizji wykonuje CI.
- [x] Zmierzono czas migracji, zajęcie dysku, pamięć i opóźnienie ACK na syntetycznej bazie o rozmiarze 9,543 GiB. Wyniki i warunki podano powyżej.
- [x] Zaktualizowano instrukcje dla [desktopu](desktop.md), [wdrożeń](deploy.md), [modelu danych](data-model.md), [trwałości](durability.md) i [architektury](architecture.md).
