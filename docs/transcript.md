# Transkrypt: zapis wszystkiego, co dzieje się w wątku

Status (2027-01-02, kod źródłowy). Gateway utrwala [źródło wiadomości z MCP](external-mcp.md#wiadomości-z-mcp)
niezależnie od źródła wątku.
Dostępność zależy od [wydania](release.md).

Status (2027-01-02, kod źródłowy). Od schematu 46 gateway kompresuje też duże
treści rozpoczęcia, zmiany i zakończenia itemu. Widok `thread_event_payloads`
zwraca oryginalny JSON, także przy odtwarzaniu historii forka.
[Kompresja i odtwarzanie](database-retention.md#kompresja-w-sqlite) · [Dostępność w wydaniach](release.md)

Status (2026-12-28, kod źródłowy). W webie, Desktopie i aplikacji mobilnej **Open timeline** otwiera
[podgląd Creative](./creative.md) z wpisu w transkrypcie. Dostępność zależy od [wydania](release.md).

Status (2026-12-27, kod źródłowy). [Zapis po stronie gateway](#5-zapis-po-stronie-gateway)
zachowuje pozycje wyróżnionych skrótów, ich instrukcje i oryginalny tekst użytkownika także wtedy, gdy dostawca odsyła
[wskazówkę Playful mode](ui-api.md#wskazówki-dla-agenta). Dostępność zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Oś czasu pokazuje [stan kompaktowania kontekstu](#bieżące-okno-kontekstu)
i podaje liczbę tokenów dopiero po zakończeniu operacji. Dostępność zależy od [wydania](release.md).

Status (2026-12-14, kod źródłowy). Gdy po wysłaniu polecenia brakuje zdarzenia
startu, gateway [rozpoznaje pracę agenta](#5-zapis-po-stronie-gateway) i zmienia
stan tury z „Starting” na „Working”.

Status (2026-12-13, kod źródłowy). SQLite od wersji schematu 22 współdzieli identyczne obrazy w obrębie wątku i kompresuje surowy JSON dostawcy. Pełny JSON zwraca widok `thread_event_sources`. [Kompresja i odtwarzanie](database-retention.md#kompresja-w-sqlite)

Status (2026-12-12, kod źródłowy). [Wyszukiwanie w projekcie](threads.md#wyszukiwanie-wiadomości-w-projekcie)
korzysta z treści rozmów zapisanych przed wdrożeniem i po nim.

Status gałęzi rozwojowej (2026-12-12). W webie i Desktopie **Preview 3D**
otwiera model STL, OBJ, 3MF, GLB, glTF lub FBX bezpośrednio pod wiadomością w wątku.
Panel 3D może śledzić kamerę, animację i plan wymiarów agenta między turami.
[Obsługa modeli 3D](workspace.md#modele-3d)

Status (2026-12-04, kod źródłowy). Adaptery Codexa, Claude i ACP rozpoznają kod
wyjścia polecenia jako wynik uruchomionego procesu. Szczegóły widoku opisuje
[oś rozmowy](timeline-folding.md).

Status (2026-12-03, kod źródłowy). W web i desktopie przewijanie kółkiem nad
natywnym paskiem osi rozmowy wstrzymuje śledzenie końca również wtedy, gdy klient
odczyta zmianę pozycji przed zdarzeniem kółka.

Status (2026-12-02, kod źródłowy). Gateway zapisuje propozycję pluginu jako właścicielski wpis `plugin_proposal` z referencją do ZIP-a. Wpis jest wynikiem tury widocznym poza zwiniętą pracą. [Plugins](plugins.md#plugin-na-prośbę-użytkownika)

Status (2026-12-02, gałąź rozwojowa). W web i desktopie gradient kompozytora
sięga lewej krawędzi rozmowy i biegnie pod znacznikami tur.

Status (2026-12-02, gałąź rozwojowa). Web i desktop odsłaniają historię
po pomiarze wierszy w otwieranym widoku i odtworzeniu pozycji przewijania.

Status (2026-12-01, gałąź rozwojowa). W SQLite odczyt okna historii i dogrzewanie
transkryptu używają kluczy wątków z łańcucha forka do indeksowanych odczytów tur,
elementów i powiązanych wiadomości sterujących.

Status (2026-11-29). Web i desktop udostępniają szeroki podgląd wiadomości
w wątku, gdy tabela lub kod skorzystają z dodatkowej szerokości.

Status (2026-11-28). Historia wątku pokazuje zgłoszone liczby tokenów przed i po
kompaktowaniu oraz zmiany dostawcy, profilu, modelu i poziomu rozumowania między turami.

Aktualizacja (2026-11-24). Grok i Antigravity używają wspólnego mapowania
zdarzeń ACP. Fragmenty odpowiedzi i rozumowania, wywołania narzędzi oraz
aktualizacje planu trafiają do transkryptu wątku. Antigravity dołącza do końca
tury liczniki zużycia otrzymane z `session/prompt`. [Adapter Antigravity](antigravity-adapter.md)

Status (2026-11-20): log zdarzeń, projekcja itemów i bloby obrazów są zaimplementowane,
w tym zachowanie dostępu do starszych podglądów wszystkich użytkowników podczas aktualizacji,
bezstratne wyniesienie obrazów wyników trybu kodu Codexa z `raw_json`
oraz trwały, oddzielny od rozliczeń pomiar bieżącego kontekstu głównej sesji.
Cache podglądów workera jest sprzątany okresowo, z ochroną plików potrzebnych do odtworzenia zdarzeń.
Po wznowieniu procesu Claude zachowuje ostatni pełny pomiar do następnego raportu z limitem.
Jawne raporty zużycia jednej tury zasilają też niezależne od retencji agregaty
tokenów i zgłoszonych kosztów ([usage.md](usage.md)).
Wznowienie zakresu zachowuje wiele rewizji tego samego dużego itemu, a wskaźnik
bieżącej treści wybiera najnowszą z nich. Kompakcja rozpoznaje też dokładne
duplikaty strukturalnego JSON-a dostawcy i współdzieli pełną treść między
oknem historii i replayem dużego itemu. Web/desktop zachowuje kotwicę przewijania
podczas oczekiwania na pierwszy snapshot.
Aktualizacja (2026-11-22): w web/desktop gradient kompozytora mieści się w odstępie
pod ostatnim wierszem i przechodzi pod paskiem przewijania.
Plany retencji oznaczono osobno poniżej; dostępność wydań opisuje [release.md](release.md).

Wymaganie: frontend pokazuje **wszystko**: wiadomości, rozumowanie, każde narzędzie z wejściem i pełnym wynikiem, zmiany plików, plany, subagentów, zadania w tle, zgody, wywołania innych agentów i zdarzenia systemowe. Także to, co dzieje się **między turami**.

## 1. Zasady

1. **Trwałe przyjęcie przed ACK.** Zdarzenia dostawcy trafiają do `thread_events`, także bez mapowania. `raw` zachowuje JSON po zastąpieniu NUL i niesparowanych surogatów znakiem U+FFFD; dokładne bajty obrazów wyników trybu kodu Codexa mogą zostać zastąpione referencją do blobu dopiero po ich zapisaniu i wzbogaceniu itemu (poniżej). Inny błąd danych SQLSTATE `22xxx` zapisuje na 7 dni oryginalny protobuf do 256 KiB (powyżej limitu metadane) w `worker_event_quarantine` oraz ostrzeżenie w historii, atomowo z kursorem journalu; odrzucone zdarzenie nie wykonuje projekcji. [Reguły trwałości](durability.md#31-dziennik-lokalny).
2. **Treść dostawcy nie jest przycinana.** Treść większa niż limit wiadomości trafia do `blobs` (adresowane sha256) i jest wskazywana przez `BlobRef`. Wyjątek dla jawnych komend powłoki właściciela: worker przechwytuje ograniczony początek i koniec outputu, z oznaczeniem pominiętego środka (poniżej).
3. **Jedna oś czasu na wątek.** `seq` nadaje gateway przy zapisie. Zdarzenia workera i platformy (wejście użytkownika, decyzje o zgodach, szyna agentów, komunikaty) mają jedną, wspólną kolejność.
4. **Zdarzenia poza turą są pełnoprawne.** `turn_id` jest pusty, gdy zdarzenie nie należy do tury.
5. **Log + projekcja.** `thread_events` to log tylko do dopisywania (źródło prawdy). `thread_items` to bieżący stan każdego elementu, aktualizowany w tej samej transakcji tym samym reducerem, którego używa frontend.

## 2. Źródła zdarzeń

| Źródło | Przykłady | `origin` |
|---|---|---|
| Dostawca w turze | wiadomości, rozumowanie, komendy, zmiany plików, MCP, plan, subagenci | `worker` |
| Dostawca między turami | zadania w tle (Claude `SDKTask*`), kompaktowanie kontekstu, zmiana statusu wątku, zużycie tokenów, hooki | `worker` |
| Worker | `thread_ready`, przerwanie tury przez drain lub restart, błąd procesu dostawcy | `worker` |
| Gateway | wejście użytkownika (od razu, także gdy worker jest offline), prośba o zgodę i decyzja (kto, kiedy), wywołania szyny agentów, komunikaty platformy | `gateway` |

Worker nie wyłącza słuchania dostawcy po zakończeniu tury. Wątek z pracą w tle zostaje załadowany do jej końca i dopiero potem może być zwolniony.

## 3. Model zdarzeń

`ThreadEvent` (proto) ma kopertę i jedno ciało:

- koperta: `thread_id`, `event_id` (UUIDv7, klucz idempotencji), `journal_seq` (tylko do potwierdzeń workera), `turn_id` (pusty poza turą), `occurred_at`, `raw_json`,
- ciało: `thread_ready`, `turn_started`, `turn_finished` (wynik, `provider_turn_ref`, usage, powód), `item_started`, `item_delta`, `item_completed`, `status_changed`, `usage_updated`, `notice`.

**Item** to element osi czasu ze stabilnym `item_id` (Codex `item.id`, Claude `tool_use_id`, uuid wiadomości albo `task_id`), opcjonalnym `parent_item_id` (zagnieżdżenie subagentów) i statusem. Treść jest ściśle typowana:

| Typ itemu | Zawartość |
|---|---|
| `user_message` | tekst, załączniki (bloby), autor: użytkownik albo agent |
| `agent_message` | tekst, faza (`commentary` w trakcie pracy, `final_answer`) |
| `reasoning` | tekst, podsumowanie |
| `command_execution` | komenda, `cwd`, kod wyjścia, pełny output (inline albo blob), czas |
| `file_change` | lista zmian: ścieżka, rodzaj, diff (inline albo blob) |
| `tool_call` | serwer MCP / wbudowane, nazwa, wejście JSON, pełny wynik, błąd |
| `web_search` | zapytanie, wyniki |
| `plan`, `todo_list` | kroki / pozycje ze statusem |
| `subagent` | typ, opis, prompt, wynik, postęp, w tle czy nie, wątek subagenta u dostawcy (Codex); jego itemy mają `parent_item_id` |
| `background_task` | praca w tle (shell, agent, workflow, proces): tura startowa, postęp, pełny output, powód zatrzymania; może kończyć się po turze |
| `agent_bus_call` | wywołanie narzędzia szyny (`spawn_thread`, `send_message`, `wait_threads`, ...): argumenty, wynik, link do uruchomionego wątku i tury |
| `image` | blob, ścieżka, prompt |
| `context_compaction` | podsumowanie i opcjonalne liczby tokenów przed i po kompaktowaniu |
| `model_change` | poprzedni i nowy dostawca, profil, model i poziom rozumowania oraz sposób wznowienia sesji |
| `interaction_prompt` | zgoda, pytanie albo formularz MCP: żądanie, odpowiedź, adresat (`human` / `parent`), kto odpowiedział (użytkownik albo agent rodzica) i kiedy |
| `provider_item` | typ dostawcy bez dedykowanego mapowania, pełny JSON |

Strumieniowanie: `item_started` → `item_delta` (`text`, `summary`, `output`) → `item_completed` z pełnym, końcowym stanem.

Gateway porównuje profil, model i poziom rozumowania ustalone przy wysyłaniu `StartTurn`
z wyborem poprzedniej wysłanej tury. Przy zmianie zapisuje jeden ukończony item
`model_change` razem z komendą dla workera. Zmiana konta jest widoczna również
wtedy, gdy oba profile udostępniają model o identycznej nazwie.
Pierwsza tura nowej rozmowy ustala punkt odniesienia. Zmiany szkicu i edycje
kolejki trafiają do tego porównania dopiero przy wysyłaniu. Klienci wyświetlają
wpis nad wiadomością użytkownika, także po ponownym otwarciu wątku.

Przekazany kontekst pochodzi z widocznych wpisów wątku, z uwzględnieniem
granic forka i cofniętych tur. Kolejne przełączenie korzysta z tych samych
źródeł. Model może sięgnąć po pominięty fragment przez `read_provider_history`.
[Zakres i stronicowanie historii](thread-provider-switching.md)

## 4. Mapowanie dostawców

| Item | Claude Agent SDK | Codex app-server |
|---|---|---|
| `agent_message` | `assistant` (blok `text`), delty z `stream_event` | `agentMessage`, `item/agentMessage/delta` |
| `reasoning` | blok `thinking` | `reasoning`, `item/reasoning/textDelta`, `summaryTextDelta` |
| `command_execution` | `tool_use` Bash + `tool_result`, `tool_progress` | `commandExecution`, `item/commandExecution/outputDelta` |
| `file_change` | `tool_use` Edit/Write/MultiEdit + wynik | `fileChange`, `item/fileChange/patchUpdated` |
| `tool_call` | pozostałe `tool_use` + `tool_result` (Read, Grep, MCP, ...) | `mcpToolCall`, `dynamicToolCall` |
| `web_search` | `tool_use` WebSearch/WebFetch | `webSearch` |
| `plan` / `todo_list` | `tool_use` TodoWrite, tryb planu | `plan`, `turn/plan/updated` |
| `subagent` | `tool_use` Task; wiadomości z `parent_tool_use_id` jako dzieci | `collabAgentToolCall`, `subAgentActivity` |
| `background_task` | `task_started` (w tle) / `task_updated` (przeniesione do tła) / `task_notification`; output z pliku zadania | `commandExecution` z `processId`, który trwa po `turn/completed`; dalsze `outputDelta`, `item/completed` ([execution.md](execution.md#4-zadania-w-tle)) |
| `context_compaction` | `SDKCompactBoundaryMessage` | `contextCompaction`, `thread/compacted` |
| `image` | blok `image` | `imageView`, `imageGeneration` |
| `provider_item` | każdy inny typ wiadomości z treścią | `hookPrompt`, `enteredReviewMode`, `sleep`, ... |
| `notice` | `api_retry`, `rate_limit`, hooki, `permission_denied`, `notification` | `error`, `turn/moderationMetadata`, `thread/status/changed` |
| `usage_updated` | `assistant.message.usage`, usage ze `stream_event`, limit z `result.modelUsage` | `thread/tokenUsage/updated`: rozliczenia z `total`, kontekst z `last` |

Mapowanie sprawdzamy na przypiętych wersjach adapterów. Nowy typ dostawcy bez mapowania nie jest błędem: trafia do `thread_events` z `raw`, a jeśli ma treść, także jako `provider_item`.

Dodatni kod wyjścia zapisujemy przy zakończonym poleceniu razem z jego wynikiem.
Codex przekazuje pole `exitCode` albo nagłówek wyniku w rolloucie. Claude dodaje
nagłówek `Exit code N` do wyniku polecenia, a ACP może podać `rawOutput.exit_code`.
Jawne odrzucenia i przerwania zachowują swój status. Gdy dostawca zgłasza błąd
bez wiarygodnego kodu wyjścia procesu, wiersz wywołania zachowuje status błędu.
Klienci stosują tę samą regułę wobec dodatnich kodów w zapisanej historii.
Odczyt transkryptu Claude przy odzyskiwaniu tury i imporcie rozpoznaje ten sam nagłówek.

### Bieżące okno kontekstu

Gdy dostawca zgłasza początek kompaktowania, wpis `context_compaction` ze statusem
`IN_PROGRESS` pokazuje „Compacting context…” bez liczb. O zakończeniu decyduje
stan wpisu, nawet jeśli pomiar po operacji nie dotarł. Błąd lub przerwanie
ma osobną etykietę. Jeśli tura kończy się z nadal otwartym wpisem, klienci
pokazują przerwanie i zatrzymują wskaźnik.

Zakończony wpis „Context compacted” zachowuje własne pomiary `pre_tokens` i `post_tokens`.
Pokazuje zajętość kontekstu w chwili kompaktowania. Każde pole jest opcjonalne:
przy jednym pomiarze etykieta wskazuje, czy pochodzi sprzed, czy po kompaktowaniu.
Starsze wpisy bez pomiarów zachowują dotychczasową etykietę. Późniejsze raporty
zużycia wątku nie zmieniają zapisanych liczb.

Claude przekazuje liczniki w metadanych `compact_boundary`. Codex podaje
ostatni zaobserwowany rozmiar kontekstu przed rozpoczęciem operacji, a przy
jej zakończeniu adapter rozpoznaje oszacowanie zachowanej historii raportowane
przez harness. Rozliczenie wywołania modelu w trakcie kompaktowania nie jest
pomiarem zachowanej historii.

`UsageUpdated.context_usage` oraz `ui.Thread.context_usage` mają wspólny typ
`ContextUsage`: opcjonalne `used_tokens` i `limit_tokens`. To najnowszy pomiar
głównej sesji zgłoszony przez harness, niezależny od rozliczeń `Usage` i historii
tur. Brak pola oznacza niewiadomą, a `used_tokens = 0` jest poprawnym pomiarem.
UI może pokazać procent dopiero przy znanym zużyciu i dodatnim limicie. Nie
sumuje tur, nie dodaje cache drugi raz, nie wyprowadza limitu z nazwy modelu
ani katalogu modeli.

Źródła i znaczenie pól:

- **Codex 0.164.0:** `thread/tokenUsage/updated.tokenUsage.last.totalTokens`
  opisuje ostatnie wywołanie modelu (input wraz z output); `total` jest
  skumulowanym rozliczeniem sesji. Adapter wyprowadza rozliczenie bieżącej tury
  z raportów odpowiedzi lub przyrostów licznika, z pominięciem odziedziczonej historii.
  `modelContextWindow` to limit zgłoszony przez harness, bez lokalnego fallbacku.
  `cachedInputTokens` jest częścią input i nie powiększa `last.totalTokens`.
  Źródła: [przypięty kontrakt ThreadTokenUsage](../packages/codex-protocol/src/gen/v2/ThreadTokenUsage.ts),
  [TokenUsageBreakdown](../packages/codex-protocol/src/gen/v2/TokenUsageBreakdown.ts)
  i [nagranie kilku wywołań w jednej turze](../apps/worker/src/providers/codex/fixtures/tools-turn.jsonl).
- **Claude Agent SDK 0.3.316:** wyłącznie główne wiadomości (`parent_tool_use_id`
  pusty), bez syntetycznych odpowiedzi i komunikatów błędów. Zużycie jednej
  odpowiedzi API to `input_tokens + cache_creation_input_tokens +
  cache_read_input_tokens + output_tokens`; początek strumienia i `assistant`
  dają usage odpowiedzi, a `message_delta.usage` zastępuje końcowy licznik output,
  także gdy blok `assistant` przyszedł wcześniej. Nie dodajemy kolejnych bloków
  tej samej wiadomości. Limit pochodzi z `result.modelUsage[model].contextWindow`
  dla dokładnego modelu ostatniej głównej odpowiedzi; inny model/subagent nie
  dostarcza zastępczego limitu. Gdy proces nie zna jeszcze limitu bieżącego modelu,
  adapter wstrzymuje częściowe pomiary. Wznowienie procesu pozostawia ostatni
  kompletny pomiar wątku do kolejnego raportu lub jawnego unieważnienia.
  `result.usage` sumuje wywołania głównej pętli w turze, a tokeny w `modelUsage`
  obejmują wiele wywołań i subagentów; żaden z tych agregatów nie mierzy kontekstu.
  Źródła: [typy i komentarze przypiętego SDK](https://unpkg.com/@anthropic-ai/claude-agent-sdk@0.3.316/sdk.d.ts)
  (`SDKAssistantMessage`, `SDKPartialAssistantMessage`, `SDKResultMessage`, `ModelUsage`)
  oraz [nagranie kolejnych odpowiedzi](../apps/worker/src/providers/claude/fixtures/tools-turn.jsonl).
- **Grok ACP:** `session/update` z `usage_update` dostarcza bieżące `used`
  i pojemność `size`, niezależnie od kosztu `cost`. Oba pola trafiają do
  `ContextUsage`; zerowy albo niepoprawny limit pozostaje nieznany.
  Źródła: [schemat ACP](https://agentclientprotocol.com/protocol/schema),
  [typ SessionUpdate](../packages/acp/src/types.ts)
  i [mapowanie ACP](../apps/worker/src/providers/acp/mapping.ts).

Każdy raport zastępuje poprzedni w całości; mniejszy pomiar po kompaktowaniu
jest poprawny. Puste `context_usage` unieważnia poprzedni pomiar po granicy
kompaktowania Claude lub zdarzeniu kompaktowania Codexa, aż dostawca zgłosi
następny. Claude `conversation_reset` (m.in. `/clear`) również unieważnia pomiar.
Udany rewind/restore unieważnia pomiar poprzedniej sesji. Fork nie
kopiuje zużycia źródła. To ostatnia obserwacja dostawcy, bez lokalnego szacowania
nowo wpisanego promptu, wyników narzędzi ani liczby tokenów między raportami.

Gateway zapisuje `threads.context_usage` w transakcji przyjęcia zdarzenia,
a następnie publikuje nowy `Thread` do obserwatorów, overview i checkpointów.
Reconnect i nowy proces gatewaya czytają ten sam pomiar; paginacja historii
nie ma wpływu. Starsze zdarzenie `usage_updated` bez nowego pola nie zmienia
pomiaru. Migracja nie zgaduje wartości na podstawie dawnych agregatów.
Pola proto są addytywne, bez zmiany `WORKER_LINK_PROTOCOL`.

## 5. Zapis po stronie gateway

W jednej transakcji per paczka zdarzeń wątku:

1. `SELECT ... FROM threads WHERE id = $1 FOR UPDATE` (serializacja zapisu w wątku),
2. odrzucenie zdarzeń, których `event_id` już jest,
3. nadanie kolejnych `seq` i `INSERT INTO thread_events`,
4. dla zdarzeń itemów: `reduceItem` (z `@canopy/domain`) i upsert `thread_items` (`first_seq`, `last_seq`),
5. aktualizacja `threads.last_seq`, `turns` (status, `first_seq` / `last_seq`, `provider_turn_ref`),
6. po commicie: `EventAck(journal_seq)` do workera i `NOTIFY` dla subskrybentów UI.

Przy utworzeniu wątku przez MCP gateway zapisuje `settings.createdViaMcp`.
Wiadomość z MCP ma `input.viaMcp` w turze lub dopisku do trwającej tury.
Edycja kolejki zachowuje pochodzenie, a skróty wyznacza ponownie. Starsze
wpisy bez tych pól pozostają bez etykiety.

Wskazówkę dla agenta gateway zapisuje osobno w `input.playfulHint` tury
lub wiadomości dopisanej w jej trakcie. W tym samym obiekcie JSON pole
`input.playfulShortcuts` przechowuje rodzaj skrótu, przypisaną mu instrukcję oraz początek
i koniec wyróżnienia w jednostkach UTF-16 oryginalnej wiadomości, bez notatek platformy.
Pole `hint` uwzględnia pozostałe skróty w wiadomości, więc podgląd w historii
zachowuje treść instrukcji także po zmianie reguł.
Gateway zapisuje pierwsze trzy trafienia i pierwsze wystąpienie każdego
pozostałego skrótu. Przy edycji w kolejce wylicza je ponownie.

Przed zapisem zdarzenia z kopią
wiadomości użytkownika gateway sprawdza identyfikator tury lub wiadomości
i usuwa z wyświetlanej treści tylko pasujący dopisek. Surowe dane dostawcy
zachowują treść, którą dostawca rzeczywiście otrzymał.

Jeżeli tura nadal ma stan `queued`, a worker zgłosił już pracę agenta, gateway
może odtworzyć brakujący `turn_started`. Sprawdza, czy dostarczył temu workerowi
`StartTurn` dla tej samej tury w tym wątku, czy wolno przyjąć start oraz czy
w wątku nie działa inna tura. Wystarczy `item_started` lub `item_completed`
wiadomości agenta, rozumowania, polecenia, zmiany pliku, wyszukiwania,
wywołania narzędzia lub agenta. Samo potwierdzenie komendy, echo wiadomości
użytkownika, błąd harnessu i kompakcja kontekstu nie wystarczą.

Gateway zapisuje odtworzony start tuż przed wpisem pracy w tej samej transakcji.
Zdarzenie ma `origin = gateway`, własny `seq` i odwołanie do zdarzenia workera
w `raw.recovered_from`. Zachowuje kursor dziennika workera. Spóźniony
`turn_started` może uzupełnić identyfikator tury dostawcy, zachowując czas
początku i pierwszą sekwencję tury.

Sąsiadujące `item_delta` tego samego itemu, pola i tury pozostają osobnymi wierszami
dziennika, ale w jednej transakcji reduktor ładuje projekcję raz i zapisuje ją raz.
Granica przed innym itemem, zdarzeniem kończącym lub zmianą tury opróżnia partię.
Snapshot widzi tylko stan przed albo po transakcji, więc reconnect i restart mogą
odtworzyć każdy delta z `payload`; `first_seq` pozostaje sekwencją pierwszego zapisu
itemu, a `last_seq` ostatnią deltą, która faktycznie zmieniła projekcję.

Worker wysyła `BlobChunk` przed zdarzeniem odwołującym się do podglądu. Gateway sprawdza SHA-256 bajtów i przechowuje je tymczasowo w zakresie workera i dziennika. Zapis referencji itemu łączy ją z prawidłowym uploadem. Zdarzenie może otrzymać ACK także bez podglądu. Brakujący podgląd jest niedostępny do czasu potwierdzenia bajtów.

### Obrazy

Każdy obraz, który widział model, ma podgląd na osi czasu: `Image.blob` (`view_image`, natywne odczyty, wygenerowane) albo `ToolCall.images` (obrazy w wynikach narzędzi). Worker robi podgląd przed zapisem zdarzenia i wysyła go jako `BlobChunk` przed zdarzeniem ([protocol.md](protocol.md#załączniki)); gateway wiąże blob z wątkiem (`thread_blobs`), a UI czyta go przez `GetThreadBlob` (właściciel, wątek z tego samego drzewa).

**Wyniki trybu kodu Codexa.** `rawResponseItem/completed` z
`custom_tool_call_output` albo wynikiem `wait` (`function_call_output`) wskazuje
item przez `call_id`, niezależnie od własnego `id` wyniku. Obrazy z
`output[].input_image.image_url` są zapisywane jako dokładne bajty PNG/JPEG/WebP/GIF
do 8 MiB (limit istniejącego transportu blobów), bez ponownego kodowania.
Worker najpierw zapisuje i synchronizuje plik, dodaje `ToolCall.images`, a dopiero
potem czysta transformacja skraca `raw_json`, przed dopisaniem zdarzenia do journalu.
`image_url` przyjmuje obiekt
`{canopyBlob: {sha256, sizeBytes, mimeType}, dataUrlPrefix}`; `sizeBytes` jest
dziesiętnym stringiem jak w JSON `BlobRef`. Prefiks URI i bajty blobu pozwalają
odtworzyć pierwotne URI base64. Typ bloku, jego pozycja, `detail`, identyfikatory,
metadane dostawcy i wszystkie pozostałe pola pozostają w JSON. Treść tekstowa,
audio, szyfrowane i nierozpoznane bloki nie są usuwane ani skracane.

Jeśli starszy worker zapisał znacznik `canopyBlob` w wyniku i pełny obraz w osobnym
zdarzeniu Codexa, migracja `0183` odnajduje oba zapisy w tym samym wątku.
Sprawdza identyfikatory sesji, tury i wywołania narzędzia oraz zgodność treści obrazu
z magazynem. Migracja `0184` zachowuje również wcześniej dostępne podglądy,
które worker przesłał osobno, a w historii zostawił tylko ścieżkę lub skrót.
Użytkownik widzi je w dotychczasowych wątkach od razu po aktualizacji.

Transformacja wymaga zgodności hasha, rozmiaru i typu z referencją itemu; nie
powiększa `raw_json`. Niepoprawne, niekanoniczne base64, zewnętrzne URL-e,
nieobsługiwane typy, obrazy ponad limit oraz błąd dekodowania lub zapisu pozostawiają
obraz inline. Kilka wyników tej samej komórki zachowuje pełny dotychczasowy tekst
i zebrane referencje obrazów. Oryginalny rollout harnessu pozostaje bez zmian;
transformacja workera obejmuje nowe zdarzenia. Gateway SQLite osobno przetwarza także zachowaną historię.

Worker sprząta pliki cache starsze niż siedem dni po odtworzeniu stanu przy starcie
i potem co godzinę, również bez połączenia z gatewayem. Nowe i ponownie używane
pliki są chronione w trakcie wzbogacania zdarzenia i aż do zakończenia zapisu
w journalu. Przed usunięciem worker sprawdza wszystkie niepotwierdzone zdarzenia,
także ze wstrzymaną dostawą. Ta ochrona działa bez limitu wieku i po restarcie.
Potwierdzenie zdarzenia lub zapisany kursor z `Welcome` zwalnia jego referencje;
plik współdzielony pozostaje na dysku, dopóki potrzebuje go inne zdarzenie.

### Wynik komendy właściciela

`shell_input_prepared` zapisuje stan `running`, potem jeden końcowy `completed`, `failed`
albo `interrupted`. Gateway w tej samej transakcji aktualizuje JSONB wejścia tury i steera
po `shell_input_id`, również tury powstałej po odrzuceniu steera. Końcowy wynik jest niezmienny;
powtórzone zdarzenia nie nadpisują go. Nie potrzeba zmiany schematu.

Wejście zachowuje komendę, cwd, kod wyjścia, ograniczony wynik i dokładny tekst dostarczony
harnessowi. Inne urządzenia, przeładowanie strony i replay po reconnect pokazują te same dane.
UI renderuje je jako komendę z akcentem rose, plakietką kodu i zwiniętym outputem, zamiast
zwykłej wiadomości `!…`. Pełny tekst wejścia można rozwinąć. Nieudany albo przerwany wynik
nie jest dostarczany agentowi. Limity i restart opisuje [protocol.md](protocol.md#komendy-powłoki-właściciela).

### Wyszukiwanie wypowiedzi

Gateway czyta tekst wejścia tury właściciela, w tym zaimportowane rozmowy,
dostarczone wiadomości właściciela dołączone do tury, jawne wiadomości od innych
wątków oraz tekst odpowiedzi agenta z głównej osi. Dla wejścia z rozszerzonym
promptem używa pola wiadomości. Pomija echo tego samego wejścia, kolejkę, wycofane
tury, prywatne logi dostawcy, rozumowanie, wywołania i wyniki narzędzi, polecenia
powłoki oraz załączniki. Wątki przeniesione na ten gateway mają starszą część
rozmowy w `computer_moved_threads.history`. Czytnik protobuf wybiera z niej
wypowiedzi po położeniu pól i dekoduje po jednym elemencie.

Dla forka granica każdej części historii pochodzi z numeracji zdarzeń jej źródła.
Rewind ukrywa wycofane wiadomości w źródle. Starszy fork nadal może wyświetlać
tę samą wiadomość, jeśli należała do jego historii w chwili rozgałęzienia.
Przy przejściu z wyników klient czeka na aktualny stan wątku i nie rozwija
wycofanej części rozmowy.

## 6. Frontend

1. **Snapshot:** `thread_items_view(thread_id)` zwraca itemy w kolejności `first_seq`, z odziedziczonymi z forków (`inherited`). Zakończona wiadomość agenta dostaje `completed_at`: `occurred_at` zdarzenia o jej `last_seq` (granica segmentów tury, docs/timeline-folding.md). Treść dużych pól pobiera się leniwie po `sha256`.
2. **Na żywo:** subskrypcja zdarzeń z `seq > max(last_seq)` i ten sam `reduceItem` po stronie przeglądarki.
3. **Wznowienie** po zerwaniu: od ostatniego `seq`.
4. **Pełna historia surowa** (debug, audyt): `thread_timeline(thread_id)`.

**Open wide preview** otwiera pojedynczą wiadomość nad transkryptem, zachowując
układ i pozycję przewijania rozmowy. Akcja działa tak samo jak w
[rozmowach z botami](bots.md#7-ui-czatu). Pojawia się po zakończeniu
strumieniowania, jeśli tabela lub kod zyskają co najmniej 2 rem szerokości.
Dostępność przycisku zmienia się wraz z dostępnym miejscem w oknie.

**Open timeline** pojawia się przy udanym wywołaniu [`show_timeline`](agent-bus.md#oś-czasu-show_timeline).
`timelineViewOf` ponownie sprawdza argumenty i przyjmuje tylko zakończone bez błędu
wpisy `agentBusCall` na głównym poziomie transkryptu z wynikiem `updated: true`.
Samo przewijanie historii nie pobiera plików ani nie włącza odtwarzania.
Po włączeniu **Follow agent** panel stosuje ostatnie żądanie i śledzi kolejne.
Pomija wpisy odziedziczone i wycofane tury.

**Preview 3D** pojawia się pod gotową wiadomością agenta lub użytkownika.
Widok korzysta z lokalnych odnośników rozpoznanych przez Markdown, również
ze ścieżek w kodzie w tekście. Powtórzenie tej samej ścieżki w wiadomości
daje jeden podgląd. Adresy internetowe i bloki kodu nie dodają podglądów.
Wiadomości użytkownika obsługują też wzmianki `@` o plikach i załączone modele.
Przewijanie historii nie uruchamia pobierania modeli. Rozwinięcie kolejnego
podglądu zamyka poprzedni. Przejście do karty pliku, zwinięcie podglądu
lub usunięcie wiersza z widoku kończy odczyt i zwalnia zasoby graficzne.
Ręczne otwarcie podglądu, wybór kości i sterowanie animacją nie tworzą
wpisów w transkrypcie. Załączony model korzysta tylko z osadzonych zasobów.

Udane wywołanie [`show_model`](agent-bus.md#podgląd-modelu-3d-show_model)
pojawi się wśród czynności agenta z możliwością obejrzenia modelu w rozmowie
lub w panelu bocznym. Podgląd korzysta z ustawień dostępnych w chwili tego
wywołania i z aktualnego pliku. Zakończone wywołania własnego wątku poza
cofniętymi turami wyznaczają ostatni widok w nagłówku. Otwarty panel z włączonym
**Follow agent** przyjmuje nowe polecenia według kolejności wpisów. Ponowne
odebranie wpisu lub doczytanie starszej historii nie uruchamia odczytu pliku.
Panel odtwarza stan z historii przy otwarciu widoku. W działającej scenie
stosuje tylko nowe polecenia, więc np. obrót kamery nie cofa klipu.

W web/desktop podczas oczekiwania na pierwszy snapshot widać szkielet rozmowy
lub ekran przygotowania wątku. Dwusekundowy limit odtwarzania pozycji zaczyna
bieg po udostępnieniu danych i zakończeniu przygotowania. Obejmuje pomiar
wierszy zamontowanych w bieżącym widoku. Zapamiętane wysokości pomagają wybrać
początkowe okno, a do odsłonięcia historii klient używa aktualnych pomiarów.
Po ustawieniu pozycji klient może już pokazać historię i doczytać
brakującą pracę w pobliżu widoku. Watch porównuje
status z overview z turami widoku dopiero po otrzymaniu snapshotu.
Doczytanie zwykłej strony niepełnego okna trafia do miernika `Timeline recoveries`.
Awaryjne odtworzenie wierszy, przekroczenie limitu pozycjonowania i naprawa
zatrzymanego watcha generują ostrzeżenia konsoli.

Checkpoint innego czytelnika może pozostawić w zakresie kilka jeszcze
nieopublikowanych rewizji tego samego itemu. Replay zachowuje wszystkie seq,
natomiast zapis wskaźników bieżącej dużej treści scala je po kluczu itemu,
wybierając najwyższy seq. Nowsza treść inline albo usunięcie usuwa wskaźnik;
starsza rewizja nie nadpisuje nowszego wskaźnika. Dzierżawy wcześniej wydanych
hashy pozostają niezależne od tego wskaźnika.

Dla itemów odziedziczonych z forka, które zmieniały się w źródle po punkcie forka (`changed_after_fork`, np. zadanie w tle), stan w punkcie forka odtwarza się z `thread_timeline`.

Delty tekstu są dopisywane bez przycinania, także gdy zawierają wyłącznie spację,
tabulator albo nową linię. Koalescencja łączy je w kolejności przez pusty separator;
nie normalizuje białych znaków. Sanitizacja przed zapisem zastępuje wyłącznie NUL
i niesparowane surogaty przez U+FFFD. Nie usuwa spacji Unicode ani zakończeń linii.

## 7. Retencja

- `thread_events` nie są usuwane ani zmieniane sekwencyjnie: zachowują payloady,
  granice forków, notice, kwarantannę i kursory ACK.
- Po godzinie od zapisu, gdy wątek nie ma aktywnej tury ani otwartego itemu,
  maintenance skanuje najwyżej 256 zdarzeń z blokadą doradczą chroniącą przed
  purge. Ingest i maintenance mogą zastąpić dokładne kopie długich ciągów
  (w tym diffów) wartością `null` i ścieżką w `raw_payload_refs`. Od migracji
  `0185` ścieżka może też wskazywać ciąg, który koduje obiekt lub tablicę JSON
  w zmapowanym wyniku lub wejściu narzędzia albo w ogólnym itemie dostawcy.
  Przed zapisem referencji gateway sprawdza dokładną reprezentację JSON,
  w tym precyzję i skalę liczb. Po odtworzeniu obu pól z `thread_event_storage`
  funkcja `thread_event_raw(raw,payload,raw_payload_refs)` rekonstruuje pełny
  JSON dostawcy z zachowaniem metadanych i nieznanych pól.
- Ten etap pomija zdarzenia z obrazami, notice i bez mapowania. W SQLite widok
  `thread_event_sources` odtwarza również JSON po kompresji i deduplikacji obrazów. Wiersze po
  purge nie są kompaktowane; kursor `thread_transcript_compaction` omija już
  sprawdzone stare wiersze i nie pozwala, by nieredukowalny obraz blokował późniejszy
  tekst.
- Gdy ograniczony podgląd itemu przekracza budżet rekordu replikacji, publikacja
  skraca podgląd i używa istniejącego hasha pełnej treści w tym samym wątku.
  Okno i utrwalony rekord wskazują te same bajty, które klient pobiera
  przez `GetThreadSyncContent`. Historyczne rekordy i ich hashe podlegają
  dotychczasowej retencji replikacji.
- Bloby można przenosić do magazynu obiektów (`storage_url`) bez zmiany odwołań.
