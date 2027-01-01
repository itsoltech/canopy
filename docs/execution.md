# Wykonanie wątku: tury, praca w tle, subagenci, interakcje

Status (2026-12-29, kod źródłowy). Agenci mogą zakładać [watchdogi procesów](#watchdogi-procesów)
(`create_watchdog`, `list_watchdogs`, `cancel_watchdog`) dla istniejących zadań w tle (`task_id`),
uruchamianych komend (`command`) oraz procesów OS (`pid`) z wybudzaniem po zakończeniu procesu,
dopasowaniu tekstu/regexa lub zmianie stdout. Aktywne watchdogi są widoczne w chipie nad kompozytorem
oraz w szczegółach wątku na web/Desktop i mobile. Dostępność zależy od [wydania](release.md).

Status (2026-12-29, kod źródłowy). Nowa tura po [odpowiedzi na pytanie](#6-interakcje-z-użytkownikiem)
używa modelu z kompozytora lub ostatniej rozpoczętej tury.
Dostępność zależy od [wydania](release.md).

Status (2026-12-28, kod źródłowy). [`thread_shell`](#stała-powłoka-wątku)
i [`ssh_shell`](#stała-sesja-ssh) zachowują osobne katalogi i zmienne między
poleceniami i turami wątku. W Codexie hooki ochrony sekretów Canopy
nie blokują tych narzędzi po kompakcji kontekstu. Na Windows lokalna sesja PowerShell działa także
z osobnym procesem konsoli systemowej i obsługuje krótkie nazwy katalogów (8.3).
Przed każdym poleceniem SSH worker sprawdza cel,
identyfikator sesji i oczekiwany katalog na serwerze.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Przy aktualizacji Desktopu zadania w tle kończą się z powodem `worker_update`. Dostępność zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Odpowiedzi na pytania wątków mogą zawierać [cytaty i pliki](ui-api.md#pytania-nad-kompozytorem).
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-13, kod źródłowy). Gateway zapisuje [pauzę po odrzuceniu prośby](#pauza-po-odrzuceniu-prośby)
i czeka na nową wiadomość właściciela. Raporty wątków bocznych pozostają dostępne.

Status (2026-12-13, kod źródłowy). W webie i Desktopie oraz na iOS i Androidzie **Decisions** zbiera
otwarte pytania i zgody skierowane do właściciela, również z wątków bocznych
i prywatnych rozmów z botami. W webie i Desktopie widoczność kolejki zależy od ustawień urządzenia.

Status (2026-12-04, kod źródłowy). Po aktualizacji binarnego workera wątek otrzymuje wpis systemowy z powodem zatrzymania jego zadań w tle.

Status: **częściowo zaimplementowane** (2026-11-20). Gateway może raz wznowić rozmowę po potwierdzonym OOM usługi workera. Wyłączenie modułu Threads zatrzymuje wykonanie wątków właściciela. Na `dev` notatki zadań w tle
pokazują status i jednoliniową, ucinaną nazwę otwierającą pełny output. Automatyczne
łańcuchy mają wspólny limit 256 kroków; notatki zadań w tle zachowują pełny
licznik przy kontynuacji. Dostępność kanałów według [release.md](release.md). Tury, interakcje, steer, widoczna granica `context_compaction` i **praca w tle** (sekcja 4: procesy Codexa, background Bash Claude, zatrzymanie z UI, notatki dla agenta o każdym końcu zadania, narzędzia agenta) działają. Archiwizacja zamyka zasoby wątku, a przywrócenie nie wznawia zatrzymanej pracy. Subagenci pierwszoplanowi, `BackgroundItem` (Ctrl+B) i limity zasobów (sekcja 7) jeszcze nie.

Aktualizacja (2026-12-01). Istotne ustalenie automatycznego przeglądu zmian lub odpowiedzi może uruchomić turę,
w której agent weryfikuje ustalenia doradcy. Wynik czeka trwale w kolejce również
podczas pracy nowszej tury.

Aktualizacja (2026-11-28). Web, desktop i mobile obsługują w formularzu również
natywne pytania asynchroniczne Codexa. Agent może pracować do chwili nadejścia odpowiedzi.

Powiązane: [threads.md](threads.md), [transcript.md](transcript.md), [durability.md](durability.md).

Grok korzysta ze wspólnego cyklu tur i interakcji przez [SDK ACP](grok-adapter.md). `session/cancel` przerywa turę; steer bez mid-turn input wraca do kolejki gatewaya. `session/load` wznawia trwałą sesję po restarcie workera. Natywne cele, forki i lifecycle zadań w tle nie mają jeszcze mapowania ACP; delegowanie oraz harmonogramy platformy są dostępne przez MCP.

Worker nie ma listy dozwolonych katalogów. Wątek może działać w dowolnym istniejącym katalogu
dostępnym dla użytkownika OS workera; tryb uprawnień i sandbox pozostają właściwościami konkretnego
wątku. Dodanie lub zmiana workspace'u wymaga sprawdzenia katalogu przez połączonego workera,
a start wątku sprawdza go ponownie. Brak katalogu daje `CWD_NOT_FOUND`, ścieżka pliku zamiast
katalogu — `CWD_NOT_DIRECTORY`. Nowe rozmowy No project tworzą prywatne katalogi w
`<data_dir>/scratch/<user>/<thread>`. Istniejące rozmowy zachowują zapisane cwd.

## 1. Rodzaje pracy w wątku

| Rodzaj | Kto startuje | Czas życia | Na osi czasu |
|---|---|---|---|
| **Tura** | użytkownik, szyna agentów, **dostawca** (pobudka po zadaniu w tle), **odzysk** po restarcie | do `turn_finished` | `turns` + itemy z `turn_id` |
| **Subagent pierwszoplanowy** (tylko gdy agent ma `native_subagents`; domyślnie wyłączone, patrz [agent-bus.md](agent-bus.md)) | model w turze (Claude Agent, Codex `spawnAgent`) | w obrębie tury | item `subagent`, jego itemy z `parent_item_id` |
| **Zadanie w tle** | model (Claude background Bash, subagent w tle, workflow; Codex proces unified exec) albo użytkownik (`BackgroundItem`, odpowiednik Ctrl+B) | **niezależnie od tury**, może trwać po jej końcu | item `background_task` (+ `subagent` dla agenta w tle) |
| **Interakcja** | dostawca czeka na człowieka: zgoda, pytanie, formularz MCP | do odpowiedzi, wygaśnięcia albo zatrzymania wątku | item `interaction_prompt` + `interaction_requests` |
| **Wątek boczny** | użytkownik albo agent przez szynę (`spawn_thread`) — **domyślny sposób delegowania** | trwały | osobny wątek w drzewie ([threads.md](threads.md), [agent-bus.md](agent-bus.md)) |

### Wyłączenie modułu Threads

Gateway wstrzymuje pobieranie harmonogramów właściciela i dopuszczanie tur z kolejki. Dla rozpoczętej pracy zapisuje polecenia przerwania i zwolnienia zasobów, które odłączony worker odbierze po powrocie. Niewysłane wiadomości z kolejki zachowują kolejność. Potwierdzenie z dziennika workera może dotrzeć już po wyłączeniu. Jeśli wysłany steer mógł dotrzeć do harnessu, gateway czeka na wynik dostawy i nie dodaje kopii do kolejki. Rozpoczęta tura pozostaje w historii jako przerwana. Wyłączenie wygasza sekrety wątków przechowywane przez workera.

Po ponownym włączeniu zaległa pobudka jednorazowa wykonuje się raz zgodnie z domyślną polityką `run_once`. Przy polityce `skip` scheduler pomija pobudkę spóźnioną o ponad dwie minuty. Aktywny harmonogram cykliczny przechodzi do najbliższego przyszłego terminu w swojej strefie czasowej. Pauza ustawiona ręcznie pozostaje w mocy. Gateway podejmuje kolejkę po potwierdzeniu zwolnienia zasobów. Wznawia też te cele, które były aktywne w momencie wyłączenia i wciąż czekają na wznowienie.

### Subagenci dostawcy to nie wątki boczne

- **Subagent dostawcy** to wewnętrzna praca Claude/Codex w tym samym wątku. Platforma go pokazuje (zagnieżdżone itemy), może go zatrzymać, ale nie wznawia, nie forkuje i nie adresuje.
- **Wątek boczny** to obiekt platformy: trwały, z własnym placementem, forkowalny, widoczny w drzewie projektu.
- **Codex:** subagent ma własny wątek u dostawcy (`receiverThreadIds`, `agentThreadId`). Worker subskrybuje jego zdarzenia i mapuje je do wątku rodzica jako dzieci itemu `subagent` (`Subagent.provider_thread_id`). Nie powstaje dla niego wiersz w `threads`.
- **Claude:** wiadomości subagenta mają `parent_tool_use_id`; worker ustawia z niego `parent_item_id`.

## 2. Aktywność wątku

Jeden status nie wystarczy, bo wątek może nie mieć tury, a mieć zadania w tle. Worker wysyła `ThreadActivity` przy każdej zmianie:

- `status`: `idle | running | waiting_input | interrupted | failed`,
- `running_turn_id`,
- `background_task_ids`,
- `pending_interaction_ids`.

**Wątek jest zajęty**, gdy trwa tura, działa zadanie w tle albo czeka interakcja. Konsekwencje:

- zajętego wątku worker nie zwalnia z pamięci (`UnloadThread` jest odrzucane albo odkładane),
- UI pokazuje panel pracy w tle i skrzynkę interakcji per wątek i per projekt,
- `Heartbeat` niesie sumy (`running_turns`, `background_tasks`, `pending_interactions`) dla decyzji o drain.

## 3. Tury

### Wyzwalacze

| `trigger` | `turn_id` nadaje | Uwagi |
|---|---|---|
| `user` | gateway (przed wysłaniem) | kolejkowane w `turns` (`queued`); zeruje licznik przeskoków |
| `agent_bus` | gateway | `send_message`, `spawn_thread` albo powiadomienie zwrotne (`agent_call_id`, `hops > 0`) |
| `schedule` | gateway | harmonogram platformy (`schedule_id`) — [agent-bus.md](agent-bus.md#5-harmonogram) |
| `interaction` | gateway | wątek boczny pyta rodzica-agenta (`interaction_request_id`) — [agent-bus.md](agent-bus.md#4-interakcje-w-wątkach-bocznych) |
| `goal` | gateway | Claude: komenda `/goal …` jako tura celu (`goal_id`); kontynuacje Codexa są turami `provider` z `goal_id` — [goals.md](goals.md) |
| `provider` | worker | dostawca sam zaczyna turę: Claude po `task_notification` zadania w tle, Codex przy aktywnym celu; nigdy nie jest `queued` |
| `background_task` | gateway | notatka platformy o zakończonych zadaniach w tle wątku (sekcja 4, „Pobudka”); `hops` tury startowej zadania + 1 |
| `pr_checks` | gateway | notatka platformy o checkach CI podlinkowanego PR (`watch_pr_checks`) — [agent-bus.md](agent-bus.md#checki-ci); `hops` watcha + liczba śledzonych commitów |
| `advisor_review` | gateway | ocena istotnych uwag z przeglądu zmian lub końcowej odpowiedzi; `hops` tury źródłowej + 1, bez kolejnego automatycznego przeglądu |
| `recovery` | worker lub gateway | natywne wznowienie przez harness albo jedna kontynuacja rozmowy z kolejki po OOM usługi workera (`resumes_turn_id`, `resume_reason`) |

Worker zna tylko pochodzenie tury (`TurnStarted.origin`: `COMMAND`, `PROVIDER`, `RECOVERY`). Wyzwalacz platformy zapisuje gateway. Dla tur spontanicznych dostawcy gateway tworzy wiersz `turns` przy `turn_started` od workera. Kontynuacja z powodem `worker_oom` przechodzi przez zwykłe `StartTurn`, a gateway zapisuje jej związek z przerwaną turą przed wysłaniem komendy.

### Serializacja

- W wątku trwa najwyżej jedna tura (`turns_one_running`). Tury `provider` mogą zacząć się w dowolnym momencie, więc **kolejność ustala worker**: serializuje przyjęte `StartTurn` per wątek i czeka na koniec jego bieżącej tury, również natywnej pobudki. Trwałym nośnikiem oczekującego wejścia jest outbox gatewaya; worker potwierdza komendę dopiero po starcie. Restart lub reconnect odtwarza niepotwierdzone wejście z tym samym `command_id` i `turn_id`.
- Gateway ponownie sprawdza brak działającej tury pod blokadą przy przyjęciu czoła kolejki. Jeżeli harness mimo to odmówi startu z powodu już działającej tury, gateway atomowo zastępuje odrzuconą komendę nową i ponawia ją co sekundę. Zachowuje tę samą turę, pozycję, wejście, źródło i pierwotny termin komendy; nie tworzy błędu tury. Dotyczy wszystkich `StartTurn`, w tym celów, harmonogramów, szyny agentów i kontynuacji zadań w tle.
- Oczekujący start korzysta ze stanu `ThreadLifecycle`: worker sprawdza zamknięcie wątku po oczekiwaniu i ponownie przed wejściem do harnessu. Przerwanie wysłanego już startu zostawia trwałą blokadę tej tury, także po ponownym otwarciu wątku i restarcie workera.
- Wejście użytkownika w trakcie tury domyślnie czeka jako następna tura. **Wstrzyknięcie do tury w toku** to świadoma akcja (`SteerTurn`): Claude dokleja wiadomość do strumienia wejścia, Codex `turn/steer`.

### Stała powłoka wątku

Agent może przekazać krótkie polecenie bezpośrednio w polu `command` narzędzia
`thread_shell`. Worker uruchamia powłokę przy pierwszym wywołaniu, w katalogu
roboczym wątku. Na Unixie wybiera zgodną powłokę użytkownika (np. Bash lub zsh,
awaryjnie `/bin/sh`), a na Windows PowerShell. Sesja jest nieinteraktywna.
Worker pomija profile użytkownika. Przekazuje wybrane zmienne systemowe,
ustawienia języka i ścieżki narzędzi. Odrzuca względne katalogi w `PATH`
i wpisy prowadzące do workspace’u.
Po `cd src` i `export MODE=test` kolejne polecenia w tej sesji widzą nowy katalog
i zmienną. Inny wątek, także wątek boczny w tym samym katalogu, ma osobny proces.
Natywne narzędzia agenta i polecenia właściciela z kompozytora zachowują własne środowiska.
Po `cd` ich katalog może być inny niż w stałej sesji. Aby sprawdzić bieżący katalog
lokalnego terminala, agent powinien wywołać `pwd` (na Windows `Get-Location`) w `thread_shell`.

Worker wiąże dostęp z aktywną turą przyjętą przez `StartTurn`. O uprawnieniach
decyduje tryb tej tury wraz z potwierdzonymi zmianami w trakcie pracy.

| Tryb | Codex | Claude, Grok, Antigravity i konfigurowalny ACP w obsługiwanych trybach |
|---|---|---|
| Full access | Bez sandboxa i pytań o zgodę | Bez sandboxa i pytań o zgodę |
| Full auto | Zapis w sandboxie projektu bez pytań | Zapis w sandboxie projektu bez pytań |
| Accept edits | Zapis w sandboxie projektu bez pytań | Osobna zgoda na każde polecenie w sandboxie projektu |
| Ask | Sandbox tylko do odczytu | Osobna zgoda na każde polecenie w sandboxie projektu |
| Read only | Sandbox tylko do odczytu | Brak narzędzia, zgodnie z ograniczeniem powłoki przez agenta |

W trybach z sandboxem worker wymaga na Linuksie lub macOS skonfigurowanego
i włączonego Codex CLI z obsługą `codex sandbox` i nazwanych profili.
To lokalny mechanizm izolacji również dla pozostałych agentów. Worker tworzy
prywatny `CODEX_HOME` i profil dziedziczący po `:read-only` lub `:workspace`
z wyłączoną siecią. Profil odmawia dostępu do pliku konfiguracji workera,
jego magazynu sekretów i dziennika SQLite, domyślnych katalogów sesji
agentów Canopy oraz `~/.ssh`. Sandbox pozwala czytać również pliki spoza
projektu. Inne położenia kluczy i konfiguracji mogą być dostępne.
Przy prawie zapisu sesja ma własny zapisywalny `TMPDIR` zamiast prawa zapisu
w całym `/tmp`. Zmiana katalogu przez `cd` nie przesuwa granicy zapisu.
Awaria sandboxa kończy próbę. Worker nigdy nie powtarza jej poza sandboxem.
Na natywnym Windows stała powłoka jest dostępna w Full access.
W Full access polecenia mają prawa konta systemowego workera, w tym dostęp
do jego plików i sieci. Używaj tego trybu tylko na zaufanym workerze
i z zaufanym kodem.

Przy wymaganej zgodzie gateway dostaje `PERMISSION` dla jednego wywołania.
Karta pokazuje polecenie i znany katalog. Wcześniejsze polecenia mogą np. zdefiniować
funkcję o nazwie programu. Worker traktuje katalog zgłoszony przez powłokę wyłącznie
jako informację pomocniczą. Zgoda wygasa najpóźniej po dwóch minutach.
Po odpowiedzi worker sprawdza ponownie turę, sesję i uprawnienia.
Przed poleceniem na Unixie powłoka porównuje katalog fizyczny z ostatnim
wynikiem, a na Windows PowerShell sprawdza bieżącą ścieżkę i jej istnienie.
Na Windows worker rozwija krótkie nazwy (8.3) w ścieżce katalogu roboczego
i przy sprawdzaniu, czy wpisy w `PATH` prowadzą do workspace’u.
Na Windows podmiana katalogu pod tą samą ścieżką może pozostać niewykryta.
Agent ACP może dodatkowo poprosić o własną zgodę na wywołanie MCP.
Operacje wymagające szerszych uprawnień, wejścia interaktywnego, sekretów
lub pracy w tle pozostają przy narzędziach natywnych. Odmowa użytkownika
obowiązuje także przy wyborze innego narzędzia.

Wątki z własnym profilem Sandbox, ograniczeniem narzędzi roli lub trybem
tylko przeglądarki oraz tury ograniczone do podsumowania recenzji nie dostają
stałej powłoki. Worker zamyka sesje przed zapisem prywatnego pliku
sekretu dla wątku i blokuje kolejne wywołania do czasu usunięcia pliku.
Adapter może odmówić wykonania także z powodu reguł dostawcy. Codex wymaga
jednoznacznego przypisania do aktywnej tury, lokalnego środowiska oraz
potwierdzenia konfiguracji uprawnień i hooków. Własne hooki Canopy są dozwolone
tylko przy [potwierdzonej ochronie bieżącej tury](codex-adapter.md#sekrety-projektu).
Claude sprawdza pochodzenie
wywołania i [ustawienia sesji](claude-adapter.md#uprawnienia).
Adapter ACP blokuje wywołania w zgłoszonym trybie Plan.

W jednej sesji może trwać jedno polecenie. Drugie równoczesne wywołanie
dostaje informację o zajętości. Limit `timeout_ms` wynosi domyślnie 30 s,
maksymalnie 120 s, licząc od rozpoczęcia wykonania. Wynik w historii zawiera
polecenie, kod zakończenia, jeśli jest znany, i połączone wyjście do 64 KiB
z zachowaniem początku i końca. Na Unixie powłoka czeka na własne zadania
uruchomione przez `&`. Do zatrzymania procesów worker używa grupy procesów
i dostępnego mechanizmu śledzenia potomków lub Windows Job Object.
Na Windows worker przekazuje polecenia PowerShell i dane do uruchomienia
klienta SSH dopiero po przypisaniu procesu do Job Object.
Przed pierwszym poleceniem lokalnym worker czeka na gotowość PowerShella
i zapamiętuje uchwyty powłoki oraz jej konsoli, jeśli Windows uruchomił
systemowy `conhost.exe` w tej samej grupie. Po każdym poleceniu worker sprawdza,
czy w grupie działają tylko te same procesy. Jeśli polecenie zostawiło proces
w tle lub worker nie może potwierdzić składu grupy, zamyka całą sesję.
Na Unixie bez wydzielonej cgroup proces, który odłączył się od grupy
i rodzica przed wykryciem, może przeżyć zamknięcie powłoki.

Opcja `reset: true` rozpoczyna nową sesję przed wykonaniem polecenia.
Proces wygasa po 15 minutach bezczynności. Sesję kończy też przekroczenie
limitu, przerwanie lub błąd tury, zmiana uprawnień, dostawcy albo workspace’u,
cofnięcie historii, zwolnienie wątku, utrata połączenia z gatewayem lub
wyłączenie workera. Po `exit`, `exec` lub awarii wynik może pozostać nieznany.
Worker nie odtwarza procesu ani nie ponawia polecenia.
Dopóki wątek jest załadowany, po utracie procesu trzeba jawnie użyć
`reset: true`, najlepiej z poleceniem sprawdzającym katalog. Po zwolnieniu
wątku lub restarcie workera pierwsze polecenie znów startuje w katalogu wątku.
W ramach tej samej tury worker odrzuca powtórzone identyfikatory wywołań.

### Stała sesja SSH

Agent może otworzyć jedno połączenie SSH na wątek. Osobna, nieinteraktywna
powłoka na serwerze zachowuje m.in. `cd` i `export`. Lokalna powłoka wątku
i sesja SSH wykonują polecenia pojedynczo. Historia oznacza polecenia zdalne
przez `SSH` i pokazuje ich cel i katalog.

| Akcja `ssh_shell` | Parametry i wynik |
|---|---|
| `open` | `target` ma postać `user@host`, `user@host:2222` lub `user@[IPv6]:2222`. Domyślny port to 22. Worker sprawdza konto i zwraca cel, losowy `session_id`, nazwę użytkownika, nazwę maszyny oraz fizyczną ścieżkę `expected_cwd`. |
| `status` | Bez parametrów. Zwraca ostatnie potwierdzone dane sesji bez wysyłania polecenia na serwer. |
| `run` | Agent podaje `command` oraz dokładne `target`, `session_id` i `expected_cwd` z ostatniego wyniku. Odpowiedź zawiera kod zakończenia, zaktualizowane dane sesji i wyjście polecenia. Opcjonalny `timeout_ms` ma te same limity co w `thread_shell`. |
| `close` | Wymaga `session_id`. Przed zmianą serwera lub rozpoczęciem pracy w czystej powłoce agent zamyka poprzednią sesję i ponownie wywołuje `open`. |

Worker wymaga systemowego OpenSSH i znanego klucza hosta w `known_hosts`.
Uwierzytelnia się domyślnym kluczem konta systemowego workera lub za pomocą
lokalnego `ssh-agent`. Nie przyjmuje haseł, ścieżek do kluczy ani opcji SSH od
modelu. Pomija pliki konfiguracyjne SSH, w tym aliasy, polecenia lokalne
i reguły proxy. Wyłącza przekazywanie portów, agenta SSH i X11.
Serwer musi obsługiwać `/bin/sh -s`, `id -un`, `uname -n`, `/bin/pwd -P` i `test -ef`.

W **Ask** i **Accept edits** otwarcie połączenia i każde polecenie wymagają
oddzielnej zgody właściciela na pracę poza lokalnym sandboxem. Decyzję można
podjąć w aplikacji połączonej bezpośrednio z gatewayem, który prowadzi wątek.
Wątek nadrzędny, bot ani inny gateway nie mogą jej podjąć. Starszy gateway
bez `Welcome.ssh_owner_approval_v1` wyklucza SSH w obu tych trybach.
Konfigurowalny klient ACP
może dodatkowo poprosić o własną zgodę. W **Full access** Canopy nie pyta.
**Read only** i **Full auto** nie pozwalają na taką eskalację, więc agent
nie dostaje `ssh_shell`. Dostępność SSH jest niezależna od lokalnego Codex CLI.
Obowiązują wyłączenia dla profili Sandbox, ograniczonych ról, sesji
przeglądarki, podsumowań recenzji i prywatnych plików sekretów.

Gdy agent poda błędny cel, identyfikator lub katalog, worker nie wysyła
polecenia. Po uzyskaniu zgody zdalna powłoka sprawdza fizyczną ścieżkę
i porównuje bieżący katalog z obiektem pod oczekiwaną ścieżką. Jeśli np.
ktoś zmienił nazwę katalogu, pomija polecenie i zwraca aktualną ścieżkę.
Gdy ścieżka fizyczna się zgadza, powłoka uzgadnia z nią również `$PWD`.
Agent powinien wykonać `cd` osobno i potwierdzić nowy katalog przed zmianami.
Worker odrzuca proste ciągi poleceń z dalszą pracą po `cd` oraz typowe
próby masowego usuwania, np. `rm -rf .`, `rm -rf *` i `rm -rf "$PWD"/*`.
Te kontrole chronią przed pomyłkami. Nie analizują dowolnego skryptu ani
zmian katalogu wewnątrz polecenia. Stan powłoki, w tym funkcje zdefiniowane
wcześniej, może zmienić działanie polecenia. Korzystaj z zaufanego serwera
i konta o możliwie wąskich uprawnieniach. Zdalny serwer ma kontrolę nad
zwracaną nazwą maszyny, katalogiem i wynikami poleceń.

Sesja wygasa po 15 minutach bezczynności. Zamykają ją też zdarzenia kończące
lokalną powłokę wątku oraz utrata połączenia SSH. Po przerwaniu lub przekroczeniu
limitu zdalny proces może nadal działać. Worker nigdy nie łączy się ponownie
ani nie powtarza polecenia samodzielnie. Przed kolejną próbą trzeba sprawdzić
skutki poprzedniego wywołania.

### Pauza po odrzuceniu prośby

Jeśli harness odrzuci start tury lub zakończy ją błędem z powodu zasad dostawcy
(`policy_rejection`), gateway SQLite zapisuje w tej samej transakcji identyfikator
odrzuconej tury w `threads.policy_paused_turn_id`. Tura pozostaje w historii jako
`failed`. Samo `other`, `Invalid prompt`, HTTP 400 lub 403 nie wystarcza do pauzy.
Zwykła odpowiedź modelu i ostrzeżenia w trakcie tury nie zmieniają stanu kolejki.

Pauza dotyczy kolejki tego wątku. Przeżywa restart gatewaya. Wątki boczne mogą
dokończyć pracę. Raporty, pobudki platformy i wcześniejsze wiadomości pozostają
w kolejce. Gateway nie ponawia odrzuconej prośby ani nie wybiera innego modelu.
Po cofnięciu historii obejmującym odrzuconą turę gateway usuwa jej pauzę.

Nowa wiadomość tekstowa właściciela dostaje pod blokadą wątku identyfikator
bieżącej pauzy w `input.policyResumeOf` i pierwszeństwo przed oczekującą pracą.
Jeśli przed odmową użytkownik zakolejkował zmianę dostawcy, najpierw musi usunąć
ją z kolejki, żeby nowa wiadomość nie trafiła do innego dostawcy niż wybrany.
Powtórne dostarczenie starej wiadomości, komenda powłoki i wiadomość od agenta
nie wznawiają kolejki. Gateway sprawdza uprawnienie do wznowienia przy wyborze
tury i ponownie przed jej uruchomieniem. Zdejmuje pauzę przy trwałym zapisie
`StartTurn`. W tej samej transakcji dołącza oczekujące raporty jako notatki
platformy przed tekstem właściciela i wycofuje ich osobne tury jako `consumed`.
Dołącza całe raporty w kolejności kolejki do 32 000 znaków treści. Nadmiarowe
raporty i pozostałe wejścia czekają na zwykłe dostarczenie po wznowieniu.
[Widok użytkownika](ui-api.md#wstrzymanie-pracy-po-odmowie-dostawcy)

### Przerwanie

- `InterruptTurn` przerywa **tylko turę**. Subagenci pierwszoplanowi kończą się z nią (`interrupted`).
- Zadania w tle działają dalej. Claude: worker deklaruje `perTaskStopAffordance: true`; bez tego przerwanie zabija zadania w tle.
- Zatrzymanie zadania w tle to osobna komenda `StopTask` (Claude `stopTask`, Codex zakończenie procesu / `closeAgent`).
- „Zatrzymaj wszystko” w UI = `InterruptTurn` + `StopTask` dla każdego zadania.
- Claude: zaimplementowane (`perTaskStopAffordance: true`, sprawdzone na żywo: zatrzymanie jednego zadania). Codex: przerwanie tury nie zatrzymuje procesów unified exec, które trwają po turze.

## 4. Zadania w tle

Zaimplementowane (2026-11-01). Decyzja użytkownika: długo żyjące procesy i zadania w tle harnessów są widoczne i da się je zatrzymać.

Status (2026-12-04, kod źródłowy). Codex kończy zadanie w tle statusem `completed`,
gdy proces zwróci dodatni kod wyjścia, i zapisuje ten kod przy wyniku.

Cykl życia itemu `background_task` (`item_id = bg:<id>`): `in_progress` → `completed | failed | interrupted`. Pola: `task_id` (uchwyt do zatrzymania), `kind`, `command`, `description`, `output`, `started_in_turn_id`, `source_item_id` (item, który je uruchomił), `progress` (Claude: podsumowanie, zużycie), `started_at` / `ended_at` (worker stempluje je przy zdarzeniach zadania, gateway uzupełnia brakujące czasem zdarzenia; UI nie pokazuje już „Time unavailable” po przeładowaniu), `exit_code` (Codex).

Lista w szczegółach wątku pokazuje ikonę stanu, skróconą nazwę i metadane przy prawej
krawędzi wiersza. Działające zadania mają czas trwania; zakończone także wiek zakończenia
(np. `7m 43s · 7m ago`), bo odpowiadają na różne pytania. Pełna nazwa, przyczyna zatrzymania
i kod wyjścia pozostają w podpowiedzi i etykiecie dostępności. Na web Stop zastępuje czas
działającego zadania po najechaniu lub fokusie, bez przesuwania nazwy; tło obejmuje cały
wiersz. Przy dotyku i w aplikacji mobilnej Stop pozostaje widoczny obok czasu. Zakończone
wiersze nie rezerwują pustego miejsca na przycisk. Dotknięcie nazwy otwiera pełny wynik.

`stop_reason` (słowa dla modelu i UI: `packages/domain/src/background-tasks`):

| `stop_reason` | Kiedy | Model czyta | UI |
|---|---|---|---|
| `stopped_by_user` | Stop w UI albo `stop_background_task` agenta | stopped by the user | Stopped by you |
| `stopped` | harness sam zatrzymał zadanie | stopped by the harness | Stopped by the harness |
| `error` | błąd wykonania zadania (`failed`) | failed / failed with exit code N | Failed / Failed · exit N |
| `worker_shutdown` | łagodne zatrzymanie workera (SIGTERM: restart, wdrożenie) | stopped because the worker was shut down for a restart or deploy | Stopped: worker restarted for a deploy |
| `worker_update` | zatrzymanie przy aktualizacji binarnego workera | stopped for a worker update | Stopped for a worker update |
| `worker_lost` | worker zginął bez zapisu zatrzymania (awaria, `kill -9`); zamknięte przy następnym starcie | lost: the worker process ended unexpectedly | Lost: the worker crashed |
| `worker_restart` | runtime dostawcy uruchomiony od nowa (zmiana ustawień, proces app-servera się zakończył) | stopped because the provider runtime was restarted | Stopped: provider runtime restarted |
| `drain`, `limit` | zarezerwowane (sekcje 7, 8) | | |

| | Codex (unified exec) | Claude (background Bash) |
|---|---|---|
| Start | komenda (`commandExecution` z `processId`) jeszcze trwa, gdy kończy się jej tura: tuż przed `turn_finished` powstaje item tła (`kind = PROCESS`, `task_id = processId`) z dotychczasowym outputem | `task_started` z `is_backgrounded` (albo później `task_updated.is_backgrounded`): `Bash` z `run_in_background`; `kind = SHELL` (`AGENT`, `WORKFLOW` dla innych typów) |
| Output | `item/commandExecution/outputDelta` z ID tury startowej trafiają już do itemu tła | worker czyta przyrostowo plik wyjścia (ścieżka z `tool_result`: „Output is being written to: …”, albo z `task_notification.output_file`), co sekundę |
| Koniec | `item/completed` komendy (kod wyjścia i status wykonania) | `task_notification` (`completed`, `failed`, `stopped`); przed nim worker doczytuje plik |
| Zatrzymanie | `thread/backgroundTerminals/terminate { processId }` → `item/completed` ze statusem `failed` → item tła `interrupted`, `stopped_by_user` | `stopTask(task_id)` → `task_notification stopped` → `interrupted`, `stopped_by_user` |
| Pobudka harnessu | nigdy | po zakończeniu zadania Claude sam zaczyna turę (`system init` po `result`): tura `PROVIDER`; po zatrzymaniu nie |

Zasady:

- **Poza turą.** Zdarzenia zadania po zakończeniu jego tury nie mają `turn_id`. Item zachowuje `turn_id` tury startowej (z `item_started`). Ingest nie tworzy tury z niczego poza `turn_started` (`resolveTurn`), więc późny output nie robi „widmowych” tur. Codex: ID tury wiąże się z oczekującym `StartTurn` tylko przy `turn/started`, więc output starego procesu nie przejmie nowej tury.
- **Item komendy Codexa** zostaje `in_progress` do wyjścia procesu i pokazuje output z czasu tury; pełny output ma item tła.
- **Proces Claude Code żyje dłużej niż tura.** Adapter używa otwartego wejścia (streaming input) i `perTaskStopAffordance: true`: po `result` proces zostaje, dopóki działają zadania w tle; przerwanie tury ich nie zabija. Gdy nic już nie działa, proces czeka 3 s na turę, którą Claude może zacząć sam, i się kończy. `StartTurn` w tym czasie idzie do tego samego procesu.
- **UI:** `ui.Thread.background_tasks` (liczba w toku), itemy `background_task` w snapshotcie i na żywo, `StopBackgroundTask(thread_id, item_id)` → komenda `StopTask(thread_id, task_id)`. Zadanie, którego żaden proces już nie ma, a dziennik workera ma otwarte, jest zamykane jako przerwane.
- **Zgody z tła:** zadanie w tle może poprosić o zgodę po zakończeniu tury (`InteractionRequest` bez `turn_id`, z `item_id` zadania).
- **Agent sprawdza swoje zadania** narzędziami szyny `list_background_tasks`, `get_background_task`, `stop_background_task` ([agent-bus.md](agent-bus.md#zadania-w-tle)).

### Pobudka: agent dowiaduje się o każdym końcu zadania

Claude może po wznowieniu wysłać udany, pusty `result` z pochodzeniem
`task-notification`, zerowym zużyciem i `num_turns = 0`. To potwierdzenie pozostaje
surowym zdarzeniem, bez zakończenia tury oczekującej na rzeczywistą odpowiedź.
`init` nadal rezerwuje turę natywnej pobudki przed pierwszym outputem modelu.

Zaimplementowane (2026-11-02). Codex nigdy nie budzi się sam, a Claude tylko po zakończeniu (nie po zatrzymaniu i nie, gdy jego proces zginął), więc platforma mówi agentowi o każdym końcu zadania w tle.

- **Notatka** (`background_task_notes`, migracja `0024`): Ingest zapisuje ją w tej samej transakcji co koniec itemu, raz na zadanie (klucz `thread_id, item_id`; pierwszy koniec zadania jest jego końcem, późniejsze zamknięcie tego samego zadania przez inny proces niczego nie zmienia). Przeżywa restart gateway. Dostarcza ją `BackgroundTasks` (`apps/gateway/src/core/background-tasks.ts`): po zapisaniu zdarzeń (koniec zadania, start tury), gdy steer notatki nie wszedł do tury, i co 2 s (`tick`).
- **Treść** (`backgroundTaskNote`): które zadanie (`task_id` = `item_id`), polecenie, jak i dlaczego się skończyło, kiedy (start, koniec, czas trwania), kod wyjścia, ogon outputu (40 linii; przy kilku zadaniach 15), „uruchom ponownie, jeśli nadal potrzebne” przy restartach workera, i jak przeczytać więcej (`get_background_task`, `list_background_tasks`). Kilka zadań naraz (np. restart zabił trzy) = jedna notatka.
- **Dostarczenie:** gdy w wątku trwa tura, notatka wchodzi do niej jako steer platformy (`turn_steers.background_note`, bez autora). Gdy jej `StartTurn` jest już w outboxie, kolejne notatki czekają trwale na `turn_started`; nie tworzą drugiej kontynuacji ani odrzucanych steerów w tym oknie. Notatki jednego przebiegu są scalane w kolejności `(ended_at, item_id)` pod blokadą wątku. Bez tury w toku lub wysłanego startu: nowa tura `trigger = background_task` z `hops` tury, która zadanie uruchomiła, + 1, więc zadanie, które w kółko uruchamia samo siebie, zatrzyma się na limicie przeskoków (256). Powyżej limitu notatka nie budzi wątku, tylko dołącza do następnej tury.
- **Steer, który nie wszedł** (tura skończyła się wcześniej, dostawca odmówił): notatka wraca do oczekujących i jest dostarczana od nowa (własna tura albo następna tura). Nigdy nie staje się turą użytkownika.
- **Restart przed wysłaniem:** `tick` odzyskuje również zapisane tury notatek bez `StartTurn` oraz oczekujące steery notatek. Używa istniejącego `turn_id` lub `steer_id`; idempotencja outboxa i journalu chroni przed ponownym wejściem notatki do harnessu. Nie trzeba czekać na kolejną wiadomość użytkownika.
- **Zatrzymanie przez użytkownika:** bez tury pobudki (użytkownik wie, co zrobił). Notatka trafia do tury w toku, a bez niej do następnej tury, która się zacznie (steer zaraz po jej starcie). Zatrzymanie przez agenta (`stop_background_task`) nie daje notatki wcale: agent wie.
- **Claude bez podwójnych tur:** zadanie Claude, które skończyło się samo (`completed`, `failed` z błędem), czeka `graceMs` (15 s) od końca. Jeśli w tym czasie trwała albo zaczęła się tura wątku (Claude opisuje zadanie w turze, która trwała, albo zaczyna własną turę `provider`), notatka ma status `harness` i nic nie jest wysyłane. Inaczej (np. proces Claude Code się skończył) platforma dostarcza notatkę sama.
- **Wątek zarchiwizowany:** działająca tura i zadania w tle są zatrzymywane;
  worker zamyka proces/sesję wątku oraz jego bridge MCP, podglądy i sesje
  automatyzacji. Wspólne runtime'y innych wątków pozostają dostępne. Koniec zapisuje stan
  zadania i notatkę `cancelled` w jednej transakcji; nie tworzy tury ani steera.
  Worker po informacji o archiwizacji blokuje także natywną pobudkę Claude,
  zapisując nieturową informację `continuation_suppressed`, jeśli taka pobudka
  zdążyła dotrzeć. Przywrócenie wątku pokazuje wynik zadania i pozwala wysłać nową
  wiadomość, ale nie uruchamia zaległej kontynuacji ani zatrzymanej pracy. Starszy worker
  może dosłać próbę takiej tury: gateway izoluje ją bez rozłączania połączenia.
  Dla usuniętego wątku gateway zapisuje tylko kursor i potwierdza odrzucenie
  zdarzeń, bez zachowania treści ani przywracania wątku.
- **UI:** tura `background_task` i steer notatki to zwarty wpis systemowy na osi czasu (`BackgroundNoteRow`), nie wiadomość; `ui.Turn.background_item_ids`, `ui.Steer.background_item_ids`. Pierwsza linia podaje status (np. „Background task stopped: worker restarted for a deploy”), druga nazwę zadania. Długa nazwa lub komenda jest ucinana wielokropkiem w jednej linii; komenda bez opisu ma font monospace. Cały wpis otwiera pełny output i komendę w karcie zadania, bez wieloliniowego, podkreślonego linku w historii. Bez dostępnej akcji otwarcia pozostaje zwykłym tekstem. Panel zadań pokazuje powód słowami i czas końca.
- Testy: `tests/integration/background-task-notes.test.ts` (skryptowany worker), `background-task-notes.live.test.ts` (Codex i Claude przez CLIProxyAPI: restart workera w trakcie zadania, notatka po restarcie, agent odpowiada, co się stało).

### Watchdogi procesów

Agent może zamiast szacować czas działania przez `schedule_wakeup` utworzyć watchdog (`create_watchdog`, [agent-bus.md](agent-bus.md#watchdogi-procesów)):

- **`task_id`** — obserwuje działające zadanie w tle wątku po stronie gatewaya na strumieniu `itemDelta(OUTPUT)` i `itemCompleted`. Aktywny watchdog z warunkiem `exit` przejmuje pobudkę w tej samej transakcji i wycisza duplikat `background_task_notes`.
- **`command`** — uruchamia polecenie w tle na workerze (`StartWatchdog`, capability `process_watchdogs_v1`) z polityką uprawnień, sandboxem `codex sandbox`, aprobatą właściciela w trybach wymagających zgody, redakcją sekretów i czyszczeniem drzewa procesów przy anulowaniu, archiwizacji lub zamknięciu workera.
- **`pid`** — obserwuje zakończenie istniejącego procesu OS na workerze (wyłącznie warunek `exit`, z weryfikacją tożsamości startu procesu i rozróżnieniem `EPERM` od `ESRCH`; anulowanie nigdy nie zabija zewnętrznego procesu). Dostępne w Full access albo po jawnej zgodzie właściciela w Ask / Accept edits.
- **Wyzwalacze:** `exit`, `stdout_match` (podciąg lub bezpieczny regex z obsługą granic chunków), `stdout_change` (z `debounce_ms` i sufitem przy ciągłym wyjściu). Domyślnie jednorazowy (`max_triggers = 1`), z opcjonalnym powtarzaniem dla stdout (`max_triggers` ≤ 50, `cooldown_seconds`).
- **Dostarczanie i UI:** notatki trafiają jako steer do bieżącej tury albo nowa tura (`source_kind = watchdog`, `ui.Turn.watchdogs`, `ui.Steer.watchdogs`). Aktywne watchdogi pokazują chip „N watching” nad kompozytorem i sekcję „Watchdogs” w szczegółach wątku (Web/Desktop i Mobile) z podglądem ogona wyjścia i akcją `CancelWatchdog`. Po restarcie workera `Hello.active_watchdog_ids` uzgadnia utracone watchdogi jako `worker_restart`.

## 5. Subagenci

Domyślnie wyłączeni w obu harnessach; delegowanie idzie przez szynę agentów ([agent-bus.md](agent-bus.md)). Poniższe dotyczy agentów z włączonym `native_subagents`.


- Pierwszoplanowy: item `subagent` (`in_progress` → `completed | failed | interrupted`), postęp w `progress`, wynik w `result`. Wszystkie jego narzędzia, wiadomości i zgody są dziećmi tego itemu.
- W tle: dodatkowo `background = true` i `task_id`. Steruje nim się jak zadaniem w tle (`StopTask`).
- Zagnieżdżenie: subagent może uruchamiać subagentów (`spawn_depth`, `parent_task_id`). Głębokość ogranicza limit z sekcji 7.
- Szyna agentów z wnętrza subagenta: `AgentToolCall.item_id` wskazuje zagnieżdżony item narzędzia, więc wywołany wątek boczny jest podpięty pod właściwe miejsce na osi czasu.
- Zużycie tokenów subagentów wlicza się do tury i do budżetu wątku (`task_notification.usage`, `TaskProgress`).

## 6. Interakcje z użytkownikiem

| `kind` | Claude | Codex | Odpowiedź |
|---|---|---|---|
| `permission` | `canUseTool` | `item/commandExecution|fileChange|permissions/requestApproval` | `allow` / odmowa z powodem / `allow_for_session` / zmienione wejście |
| `question` | narzędzie `AskUserQuestion` (dialog) | `item/tool/requestUserInput` | `answer_json` albo `cancelled` |
| `question` platformy | `mcp__canopy__ask_user` | dynamiczne `ask_user` | wspólne `{answers: [...]}`; `wait` wybiera sync/async |
| `elicitation` | MCP elicitation | `mcpServer/elicitation/request` | `answer_json` albo `cancelled` |

- Adresat zależy od `threads.interaction_route`: użytkownik albo, dla wątków bocznych tworzonych przez agenta, agent wątku głównego ([agent-bus.md](agent-bus.md#4-interakcje-w-wątkach-bocznych)). Użytkownik może odpowiedzieć zawsze.
- Gateway zapisuje `interaction_requests`, dodaje item `interaction_prompt` na oś czasu i powiadamia UI. Odpowiedź (kto, kiedy, co) trafia do tabeli i na oś czasu.
- Natywne interakcje bez terminu odpowiedzi czekają do odpowiedzi, zakończenia tury lub zatrzymania wątku. Jeśli źródło przekazuje termin, gateway sprawdza go przy zapisie odpowiedzi. Limity wykonania harnessu są odrębne (np. Grok ACP ma domyślnie 30 minut na cały `session/prompt`).
- Zerwanie sieci nie kończy oczekującej interakcji, gdy tura nadal działa w tym samym procesie workera, także podczas długiej przerwy i po sweep/settle gateway. Worker przechowuje prośbę w pamięci i ponawia ją po `Welcome` z tym samym `request_id`. Gateway deduplikuje prośbę i item osi czasu; zapisaną odpowiedź odsyła ponownie, a worker stosuje ją raz. Dotyczy to także odpowiedzi udzielonej podczas rozłączenia i utraconej przed doręczeniem.
- Po restarcie workera oczekujące **natywne** interakcje zabitego procesu dostają `expired`. Jeśli dostawca wznowi turę (`recovery`), zapyta ponownie. Pytania platformy pozostają `pending`; odpowiedź trafia do wznowionego wywołania albo nowej tury `agent_bus`, także po długim wyłączeniu workera.
- `ask_user` przyjmuje 1–4 pytania z chipem tematu, tekstem, rodzajem (jedna/wiele opcji lub tekst), opisami opcji i opcjonalną rekomendacją. Odpowiedź na każde pytanie to wybrane etykiety, własny tekst albo jawne pominięcie. Odrzucenie całego zestawu synchronicznego daje `dismissed`.
- **Sync (`wait: true`)** czeka na odpowiedź. Nieodpowiedziany zestaw wygasa po 120 s, anulowaniu wywołania lub zakończeniu pytającej tury. Natywne `AskUserQuestion` i Codex `request_user_input` również są dostępne. [Limity oczekiwania](agent-bus.md#pytania-platformy-ask_user-i-get_answers).
- **Async (`wait: false`):** model dostaje od razu id zestawu i pracuje dalej. Odpowiedź jest steerem do trwającej tury lub nową turą, gdy poprzednia się skończyła; `hops` tury pytającej + 1. Trwały outbox i fallback steera chronią odpowiedź przed restartem. `get_answers` pozwala sprawdzić stan we własnym wątku.
- Ten sam formularz obsługuje `request_user_input_async` Codexa. Użytkownik może wybrać sugerowaną odpowiedź, wpisać własną lub pominąć pytanie. W aplikacji mobilnej otwiera formularz przez **Answer questions** nad polem wiadomości. Gateway wiąże go z identyfikatorem wiadomości i tury, a odpowiedź dostarcza tak samo jak dla `ask_user(wait: false)`.
- Gdy odpowiedź właściciela rozpoczyna nową turę, [gateway wybiera model](agent-bus.md#pytania-platformy-ask_user-i-get_answers) z kompozytora pytającego wątku. Bez tego wyboru, np. w **Open decisions**, korzysta z ostatniej rozpoczętej tury tego wątku. Odpowiedź nie przełącza konta ani uprawnień.
- Własną odpowiedź można złożyć z tekstu, cytatów i plików. Pliki trafiają do pytającego wątku wraz z odpowiedzią. Pominięte kroki nie wysyłają swoich szkiców. [Dostarczanie plików](protocol.md#pliki-w-odpowiedziach-na-pytania)
- UI ma wspólny panel pytań nad kompozytorem (także dla pytań natywnych). Sync włącza „Needs input”, async wyświetla informację o dalszej pracy i przełącznik między odpowiedzią a zwykłą wiadomością. Oś czasu zachowuje pytania, odpowiedzi i ich autora.

### Kolejka decyzji właściciela

W webie i Desktopie **Open decisions** na dole paska nawigacji lub w palecie
poleceń (Mod+K) otwiera listę bieżących spraw. Na iOS i Androidzie tę samą
listę otwiera **Tools → Open decisions** na pasku bocznym.

**Blocking work** zbiera zgody, formularze i pytania, na które czeka wykonawca.
**Starts a new run** zawiera [zaparkowane karty botów](bots.md#parkowane-pytania-i-zgody).
**Optional questions** to pytania wątków z `wait: false`. W obrębie grupy pierwszeństwo
ma najbliższy termin, a potem najdłuższe oczekiwanie. Przy braku terminu UI pokazuje
tylko czas oczekiwania.

W webie i Desktopie kolejka jest domyślnie ukryta. Włącz **Decisions** w
**Settings → Appearance → Navigation → Optional tools**, aby otwierać ją na tym urządzeniu. Niezależnie od tego ustawienia można odpowiadać
bezpośrednio w wątkach i rozmowach z botami.

Okno sprawdza adresata każdej prośby. Interakcje skierowane do rodzica pozostają
w jego panelu. Obowiązują bieżące uprawnienia i stan modułów. Wyniki pracy,
powiadomienia i stan przeczytania są niezależne od tej listy. Osobne formularze
przekazywania sekretów pozostają w wątku.

**Review next** przechodzi do następnej sprawy bez wysyłania odpowiedzi.
**Open thread** i **Open chat** prowadzą do źródła. Po wysłaniu, wygaśnięciu,
odwołaniu lub odpowiedzi na innym urządzeniu formularz znika i użytkownik sam
wybiera kolejną sprawę. Każda decyzja dotyczy jednej prośby. Reguły bota
i zgody obejmujące całą turę, sesję lub wątek pozostają dostępne w źródle.

Arkusz mobilny korzysta ze wspólnego przeglądu wątków i listy botów. Pobiera
pierwszy stan `WatchThread(requests_only)` oraz karty `GetBot(include_pending_approvals)`
z najwyżej czterech źródeł naraz. Formularze wątków wysyłają `AnswerInteraction`,
a karty botów `AnswerBotApproval` z `bot_approvals_only`. Na karcie zgody bota
**Edit → Send edits** odrzuca proponowaną akcję i zwraca botowi poprawki.
Zmiana sprawy w otwartym arkuszu zachowuje szkic. Po utracie dostępu do źródła
arkusz ukrywa jego formularze.
W tle i po zamknięciu arkusza telefon przestaje odświeżać kolejkę.

## 7. Limity i zasoby

Konfigurowane per worker (właściciel urządzenia), z możliwością zaostrzenia per agent:

- maksymalna liczba tur w toku na workerze,
- maksymalna liczba zadań w tle na wątek i na worker,
- maksymalny czas życia zadania w tle (po nim `StopTask`, `stop_reason = limit`),
- maksymalna głębokość subagentów,
- budżet tokenów/kosztu per tura i per wątek (z subagentami i zadaniami w tle).

Długo żyjące procesy (np. serwer deweloperski) są dozwolone, ale zawsze widoczne w panelu tła i zatrzymywane przy limitach, drain i `UnloadThread`.

## 8. Trwałość

Uzupełnienie [durability.md](durability.md#33-zatrzymanie-łagodne-drain-sigterm-aktualizacja):

- **Drain workera:** czeka na koniec tur do `drain_timeout`. Zadania w tle, które skończą się w tym czasie, kończą się normalnie. Pozostałe są zatrzymywane (`stop_reason = drain`), a ich output jest zapisywany jako blob przed wyjściem. (Do zrobienia; dziś patrz niżej.)
- **Łagodne zatrzymanie (SIGTERM: restart, wdrożenie)** — zaimplementowane: worker wysyła `DRAINING`, przed zatrzymaniem któregokolwiek runtime'u oznacza dziennik jako zamykany (`Journal.beginShutdown`), a następnie zatrzymuje runtime'y przy działającym łączu (`WorkerHost.shutdown`). Każdy końcowy raport zadania w tej fazie zapisuje się od razu jako `interrupted`, `stop_reason = worker_shutdown`, z `ended_at`: także Claude `task_notification stopped` i wyjście procesu Codexa. Dopiero po normalizacji zdarzenie trafia do gateway, więc reguła „pierwszy koniec wygrywa” nie utrwala już ogólnego `stopped`/`error`. Zadania bez raportu kończy przegląd otwartych zadań po zatrzymaniu runtime'ów. Worker wysyła zdarzenia i czeka do 3 s na potwierdzenie gateway (`flush`); dopiero potem zamyka łącze. Czego gateway nie potwierdził, idzie po następnym starcie z dziennika (trwałe). Agent dostaje notatkę (sekcja 4, „Pobudka”), a jego tura notatki czeka w outboxie, aż worker wróci; Codex wznawia wątek jak zwykle (`thread/resume`).
- **Aktualizacja binarnego workera** chroni działające tury, w tym tury oczekujące
  na interakcję. Po weryfikacji binarki worker daje zadaniom w tle do 30 s
  na zatrzymanie. Zdarzenia z powodem `worker_update` są odtwarzane po ponownym
  połączeniu i tworzą zwykłe trwałe notatki wątków. [Przebieg aktualizacji](updates.md#wymiana-restart-i-rollback)
- **[Aktualizacja Desktopu](updates.md#zdalna-aktualizacja-aplikacji-desktopowej)** korzysta
  z tego samego mechanizmu zatrzymania zadań i odtwarzania zdarzeń. Czas na łagodne
  zakończenie zadań w tle wynosi 3 s.
- **Restart po awarii:** zadania w tle i subagenci zabitego procesu dostają `interrupted` (`worker_lost`: proces nie zapisał zatrzymania; czas końca = chwila, w której nowy proces to stwierdził). Zaimplementowane dla zadań w tle: dziennik workera śledzi otwarte zadania w tej samej transakcji co ich zdarzenia (tabela `background_tasks`); przy starcie (`WorkerHost.recover`) i po zatrzymaniu runtime'u dostawcy (zmiana konfiguracji) worker zamyka te, których już nikt nie prowadzi. Tury są rozliczane z transkryptu harnessu (tabela `open_turns` i `turn_harness`; bez zapisanego końca `turn_finished` z powodem `worker restarted mid-turn`, przerwanie przez system; [durability.md](durability.md#35-rekoncyliacja-z-transkryptu-harnessu)), a gateway kończy też tury, których worker w `Hello.running_turns` nie zgłasza ([durability.md](durability.md#34-start-po-awarii)). Claude ma natywne automatyczne wznowienie przerwanej tury (`CLAUDE_CODE_RESUME_INTERRUPTED_TURN`, `resume_reason`); jeśli działa z lokalnym SDK, worker raportuje ją jako turę `recovery`. Obsługa wznowienia zależy od wersji SDK.
- Procesów w tle nie da się przenieść przez restart. Wznowiona tura dostaje informację, które zadania zostały przerwane.

## 9. Decyzje do podjęcia

1. **Domyślne limity:** zadania w tle na wątek, czas życia zadania, głębokość subagentów.
2. **Wejście w trakcie tury:** domyślnie kolejka (propozycja) czy wstrzyknięcie (`SteerTurn`)?
3. **Automatyczne wznowienie po restarcie** natywnym mechanizmem Claude (`recovery`) czy tylko na żądanie użytkownika ([durability.md](durability.md#11-decyzje-do-podjęcia), decyzja 1).
4. **Termin zgody:** jak długo czekać na decyzję, zanim zostanie potraktowana jako odmowa?
