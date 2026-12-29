# Szyna agentów: delegowanie, interakcje, harmonogram

Status (2026-12-29, kod źródłowy). Dodano narzędzia [watchdogów procesów](#watchdogi-procesów)
(`create_watchdog`, `list_watchdogs`, `cancel_watchdog`) do natychmiastowego wybudzania wątku po zmianie
stdout lub zakończeniu zadania w tle, komendy workera albo procesu PID. Dostępność zależy od [wydania](release.md).

Status (2026-12-29, kod źródłowy). [Odłączenie wątku](threads.md#odłączanie-wątku)
wyłącza wspólną archiwizację i zachowuje uprawnienia zleceniodawcy.
Dostępność zależy od [wydania](release.md).

Status (2026-12-29, kod źródłowy). Gdy odpowiedź właściciela na
[pytanie asynchroniczne](#pytania-platformy-ask_user-i-get_answers) rozpoczyna nową turę,
gateway uwzględnia model wybrany w kompozytorze. Dostępność zależy od [wydania](release.md).

Status (2026-12-28, kod źródłowy). Agent może wskazać wersję, klatkę lub zakres klatek
w [podglądzie Creative](./creative.md) przez [`show_timeline`](#oś-czasu-show_timeline).
Żądanie można otworzyć w webie, Desktopie i [na telefonie](mobile.md#oś-czasu-creative).
Dostępność zależy od [wydania](release.md).

Status (2026-12-26, kod źródłowy). Prośby o zgodę na [operację SSH](execution.md#stała-sesja-ssh)
trafiają wyłącznie do właściciela, także w wątku bocznym.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-23, kod źródłowy). W webie i Desktopie podpis odpowiedzi subagenta
pokazuje nazwę modelu z listy wyboru i poziom rozumowania zapisany dla danej tury.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-21, kod źródłowy). Agent może przez `wait_threads` poczekać na
[samodzielny wątek](#uruchamianie-samodzielnych-wątków), który sam uruchomił na
tym samym gatewayu, także na innym workerze. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Automatyczne [powiadomienia o konfliktach i wynikach CI](#checki-ci)
trafiają do głównego agenta bez uruchamiania jego subagentów.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Archiwizacja wątku źródłowego przez właściciela
obejmuje także [samodzielne wątki](#uruchamianie-samodzielnych-wątków) na innych
workerach tego samego gatewaya. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-17, kod źródłowy). Gateway przekazuje [źródło odpowiedzi](ui-api.md#pytania-nad-kompozytorem)
również przy dostarczeniu jej do trwającej tury. Dostępność zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). `switch_worktree` działa w wątkach Codexa, Claude, Groka, Antigravity i konfigurowalnych agentów ACP. Gdy zadanie właściciela jednoznacznie dotyczy innego projektu, agent może [zmienić projekt własnego wątku](worktrees.md#zmiana-projektu-przez-agenta). W prywatnym wątku `list_agents` podaje też `current_worker_id` i `current_workspace_id`. Agent wybiera `workspace_id` na tym samym workerze i przekazuje go do `switch_worktree` razem z `continuation` oraz `branch` albo `path`. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Właściciel może dołączać pliki do odpowiedzi na `ask_user` i cytować fragmenty rozmowy.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Instrukcja dla wątku uruchomionego przez bota zaleca trwałe pytania z `wait=false`. Właściciel może [zatrzymać zadanie zlecone przez bota](#zatrzymanie-zadania-zleconego-przez-bota) w prywatnej rozmowie, również podczas przekazania przeglądarki. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-15, kod źródłowy). Wątki na workerach jednego gatewaya mogą
[przekazywać pliki](#pliki-między-wątkami) przez `send_message` z limitami
załączników ustawionymi przez właściciela. Agent może też
pobrać cały tekst długiej wiadomości stronami w `read_thread`.
Dostępność w nightly, beta i stable zależy od [wydania](release.md).

Status (2026-12-15, kod źródłowy). `ask_user` obsługuje [przekazanie przeglądarki właścicielowi](#przekazanie-przeglądarki-właścicielowi) i wznowienie pracy po jawnym oddaniu kontroli. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-14, kod źródłowy). Worker czeka na publikację początku tury Codexa przed przekazaniem wywołań szyny przez narzędzia dynamiczne i lokalny MCP. [Adapter Codexa](codex-adapter.md) potrafi odtworzyć brakujący początek po potwierdzeniu wejścia. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-13, kod źródłowy). `start_thread.pool_id` pozwala zlecić [etap planu na tymczasowym workerze](#etap-planu-na-tymczasowym-workerze). Właściciel określa dostęp agentów, źródło projektu, gałęzie SSH i limity kosztów w polityce puli. Dostępność w nightly, beta i stable zależy od [wydania](release.md).

Status (2026-12-14, kod źródłowy). Gdy pytanie wątku bocznego zostanie rozstrzygnięte
lub wygaśnie przed wysłaniem powiadomienia do workera rodzica, gateway wycofuje
powiadomienie z kolejki (`cancelled`, `withdrawn = consumed`). Oś czasu rodzica
pomija ten wpis. Bieżąca tura rodzica trwa dalej, a wynik pozostaje w historii wątku bocznego.

Status (2026-12-13, kod źródłowy). Podczas [pauzy po odrzuceniu prośby](execution.md#pauza-po-odrzuceniu-prośby)
raporty subagentów czekają na nową wiadomość właściciela i nie budzą rodzica.

Status gałęzi rozwojowej (2026-12-12). [`show_model`](#podgląd-modelu-3d-show_model) zapisuje w wątku ustawienia widoku 3D, animacji i plan pomiarów. Web i Desktop mogą śledzić te zmiany podczas pracy agenta. Dostępność w kanałach wynika z [promocji wydań](release.md).

Status (2026-12-12, kod źródłowy). Worker udostępnia narzędzia do [odczytu nagrań](#odczyt-nagrań) i opcję oryginalnego rozmiaru w `view_image`. W Codexie narzędzia nagrań są dostępne również po wznowieniu starszej sesji.

Status (2026-12-03, kod źródłowy). Worker przekazuje `spawn_thread` z Codexa po zapisaniu zdarzenia rozpoczęcia tej samej tury i przekazaniu go do publikacji. Dotyczy to także tur rozpoczętych przez Codexa.

Status (2026-12-03, kod źródłowy). Gateway przygotowuje worktree dla lokalnego i połączonego `start_thread` oraz połączonego `spawn_thread` poza transakcją bazy. Przed zapisem ponownie sprawdza uprawnienia wywołującego lub powiązanie komputerów. Wątek, pierwsza tura, wynik wywołania i polecenie uruchomienia zapisują się razem. Gdy zapis się nie powiedzie, gateway zleca usunięcie nieużywanego checkoutu, o ile nie ma w nim zmian.

Status (2026-12-03, kod źródłowy). Odrzucona notatka CI czeka na inną turę.
Gateway pamięta, do której tury próbował ją dołączyć, także po restarcie.
Ponowne dostarczenie notatek po zakończeniu tury nie wstrzymuje przetwarzania zdarzeń workera.
[Checki CI](#checki-ci)

Status (2026-12-02, kod źródłowy). `propose_plugin` publikuje ZIP do przeglądu przez właściciela w prywatnym wątku. Gateway SQLite przyjmuje wywołanie tylko w aktywnej turze po bezpośrednim wejściu właściciela. Potwierdzenie i wpis transkryptu zapisują się atomowo z paczką. [Plugins](plugins.md#plugin-na-prośbę-użytkownika)

Status (2026-12-01). Dla lokalnej delegacji tego samego bota gateway rozpoznaje
wspólną rozmowę w Canopy, na Slacku, Telegramie i Discordzie. Bot może odnaleźć
wcześniej założony wątek z innego kanału, przekazać mu dalsze informacje
i otrzymać wynik obserwowanej tury jeden raz. [Połączenie bota z wątkami](bots.md#połączenie-z-wątkami)

Status (2026-11-30). Gateway przechowuje wspólne role projektu dla wszystkich jego workerów. Przy imporcie dotychczasowych ról pomija usunięte worktree. Po włączeniu ról główny agent może użyć `spawn_thread.role`. [Role projektu](#role-projektu)

Status (2026-11-28). Przy wywołaniu `spawn_thread` lub `start_thread` na połączonym
komputerze wątek ACP musi wskazać agenta docelowego. `list_agents` z parametrem
`worker` podaje dostępne identyfikatory w postaci `acp/<id>`. Sam identyfikator
instancji działa, gdy wskazuje dokładnie jednego dostawcę na danym workerze.
Na starszym połączonym komputerze ze wspólną konfiguracją nazwany profil wymaga
pełnego identyfikatora `dostawca/instancja` używanego na tym komputerze.

Status (2026-11-28). Natywne pytania asynchroniczne Codexa korzystają z formularza
i trwałej dostawy odpowiedzi `ask_user(wait: false)`. [Adapter Codexa](codex-adapter.md)

Status (2026-11-28). Po zatwierdzeniu zmiany dostawcy model może doczytać historię własnego wątku przez `read_provider_history`. [Przenoszenie historii](thread-provider-switching.md)

Status (2026-11-28): pierwsza wiadomość wątku od bota lub innego agenta ma ten sam zwarty podgląd z osobnym odnośnikiem do nadawcy co wiadomość dołączona przez steer. [Skala web/desktop](ui-scale.md) · [Mobile](mobile.md).

Status (2026-11-26): `update_tasks` zapisuje listę zadań wątku dla każdego harnessu.
Web/desktop i mobile przypinają najnowszą listę nad kompozytorem, razem z natywnymi
checklistami harnessów, a sidebar pokazuje postęp niedokończonej listy. [Lista zadań](#lista-zadań-update_tasks). Dostępność według [promocji wydań](release.md).

Status (2026-11-26): `start_thread` uruchamia samodzielne wątki w wybranym projekcie
i na wybranym workerze. `list_agents` znajduje miejsca uruchomienia oraz modele
według nazw projektu i workera. Dostępność według [promocji wydań](release.md).

Status (2026-11-25): `show_video({path, caption?})` publikuje nagranie z workera
jako odtwarzalny załącznik odpowiedzi w wątku. [Publikacja nagrań](agent-visuals.md#10-nagrania-show_video)

Status (2026-11-24): `switch_worktree` zmienia katalog własnego wątku w obrębie repozytorium
workspace’u. `branch` tworzy nową gałąź od bieżącego commita, a `path` wskazuje istniejący checkout.
Opcjonalne `continuation` kolejkuje następną turę po przełączeniu [wątku do worktree](worktrees.md#zmiana-worktree-przez-agenta).

Status (2026-11-24): wątek może poznać nazwy sekretów projektu i poprosić
o czasowy plik na swoim workerze. Uprawnienie i termin są związane z wywołującą
turą. [Sekrety projektów i wątków](secrets.md)

Status (2026-11-24): ustawienia uprawnień subagentów w web/desktop są w zakładce **Sandbox and subagents**.

Status (2026-11-22): gateway zachowuje źródło delegacji zewnętrznej przez wznowienia, forki
i lokalne wątki boczne. Agent takiej delegacji odczytuje historię i kieruje wiadomości wyłącznie
do wątków tej samej grupy odbiorców na swoim komputerze. Narzędzie `list_threads` stosuje tę samą granicę.
Przy aktualizacji gateway wyłącza pamięć w starszych sesjach o niejednoznacznym pochodzeniu,
również w ich kontynuacjach i sesjach uruchamianych przez powiązane harmonogramy.
Zwykłe wątki projektu mają odświeżany katalog narzędzi pamięci opisany w [agent-memory.md](agent-memory.md).
Dostępność w kanałach wynika z [promocji wydań](release.md).

Status (2026-11-21): wątki mogą sprawdzić nazwę sekcji ustawień dla klienta
i wersji przez `find_canopy_settings`. Przy braku potwierdzenia agent ma
powiedzieć, czego nie udało się zweryfikować. Zakres narzędzia i wersje:
[settings-map.md](settings-map.md#odpowiedzi-czatu-o-ustawieniach).

Status (2026-11-19): gateway wiąże nowe wywołania z zapisanym kontekstem tury,
a odtwarzanie decyzji dostawcy z parą wątek–worker. Raport z błędnej tury zawiera
stan, zapisany powód i dostępną częściową odpowiedź, gdy odbiorca ma dostęp do całej
tury. Przy mieszanych źródłach obowiązują ograniczenia opisane w
[bots.md](bots.md) i [linked-computers.md](linked-computers.md).
Dostępność w kanałach według [release.md](release.md).

Status gałęzi rozwojowej (2026-12-01). Co pięć sekund scheduler sprawdza w indeksie SQLite, czy właściciel ma harmonogram do uruchomienia. Pusty przebieg wymaga jednego odczytu. Przejęcie dzierżawy ponownie sprawdza termin, moduł Threads i właściciela projektu.

Status harmonogramów (2026-11-20): właściciel może ustawić Full access dla nowych
wątków na webie, desktopie i telefonie. Scheduler wybiera worker z obsługą tego trybu.
Dostępność w kanałach według [release.md](release.md).

Status powiadomień PR (2026-11-25): nowe powiązania PR automatycznie dostarczają agentowi potwierdzone konflikty i końcowe wyniki CI. Właściciel może je wyciszyć globalnie lub w projekcie. Dostępność według [promocji wydań](release.md).

Status odczytu HEIC (2026-11-19): zaimplementowany na workerze dla `view_image`
i podglądów transkryptu. Dostępność w kanałach według [release.md](release.md).

Status połączenia z botami (2026-11-22): wątek założony przez bota może wysłać mu
wiadomość przez `message_delegating_bot` także w turach bez obserwacji. Wyłączenie
Threads albo Bots przez właściciela blokuje komunikację wątek ↔ bot, także przez
łącze komputerów. Przy włączonym Threads i wyłączonym Bots szyna nadal
obsługuje komunikację między wątkami. Wyłączenie Threads zatrzymuje przyjmowanie
wywołań narzędzi wątków i dostarczanie pytań, odpowiedzi, raportów i powiadomień
o zadaniach w tle. Lokalny gateway zachowuje oczekujące dostarczenia i wznawia
ich obsługę po włączeniu Threads. Dostępność w kanałach według [release.md](release.md).
[Zachowanie botów, oczekujące zgody i wyniki delegowania](bots.md#połączenie-z-wątkami).

Aktualizacja (2026-11-28): `message_delegating_bot` w tej samej instancji
gatewaya przyjmuje opcjonalne `attachment_paths` z workspace’u wątku i zapisuje
je przy wiadomości dla bota. Udostępnienie wymaga jawnego wyboru plików.
Dostępność w kanałach według [release.md](release.md).

Status błędów tworzenia worktree (2026-11-21): zaimplementowane w kodzie;
dostępność nightly/beta/stable wynika z promocji wydań.
`spawn_thread` zwraca komunikaty dla rozpoznanych błędów Git i łącza workera.
Przy zmierzonym przekroczeniu limitu checkoutu komunikat zawiera limit i czas
do wyzwolenia przerwania. Starsze odpowiedzi zachowują komunikaty bez pomiaru.

Status limitu tworzenia worktree (2026-11-21): `spawn_thread` z nowym worktree
korzysta z wydłużonego budżetu [tworzenia worktree](worktrees.md) do 315 s na odpowiedź workera.

Status trybów prędkości (2026-11-17): zaimplementowane w kodzie; dostępność
nightly/beta/stable wynika z promocji wydań. `list_agents` zwraca
`service_tiers` modelu z katalogu konkretnej instancji i konta.
`spawn_thread.service_tier` wybiera jedną z tych wartości; `default` oznacza
standardową prędkość. Bez nadpisania dziecko dziedziczy prędkość rodzica dla tego
samego modelu i instancji. Inny model dziedziczy przyspieszony tryb tylko wtedy,
gdy jego katalog go obsługuje; zmiana instancji przywraca jej domyślną prędkość.
Brak katalogu nie uprawnia do wyboru niepotwierdzonego trybu przyspieszonego.

Status (2026-11-19): Claude daje `show_images` 15 min, zachowując 330 s dla pozostałych wywołań do gatewaya.
Po utracie połączenia worker od razu kończy oczekujące `show_images` błędem.
Na `dev` wspólny limit automatycznego łańcucha wynosi 256
kroków, z jawnym komunikatem o możliwości kontynuacji po wiadomości użytkownika;
`close_thread` korzysta ze wspólnego sprzątania zasobów
archiwizowanego wątku; doprecyzowania między rodzicem i pracującym subagentem domyślnie
dołączają do bieżącej tury, z jednym raportem jej wyniku na odbiorcę. Wspólna reguła
komunikacji wymaga konkretnego działania odbiorcy przed końcem zadania i wyklucza
rutynowe raporty postępu. Zaimplementowane
dziedziczenie efektywnego trybu tury rodzica, także zmiany podczas tury Claude i szerszego
nadpisania z kompozytora, oraz jawne linkowanie PR narzędziem `link_pull_request`;
dostępność nightly/beta/stable według
[release.md](release.md).

Grok CLI ma ten sam zestaw narzędzi przez lokalny HTTP MCP przekazany w ACP `session/new` / `session/load`. Gateway nadal wykonuje i autoryzuje wywołania; instancję wybiera się jako `grok/<id>`, także w `spawn_thread` z Claude/Codex i w przeciwnym kierunku. [Adapter i ograniczenia](grok-adapter.md).

Agenci ACP korzystają z lokalnego mostu MCP workera. Claude korzysta z serwera MCP w procesie workera
([claude-adapter.md](claude-adapter.md#szyna-agentów)):

[Connectors](connectors.md) współdzielą transport `AgentToolCall/AgentToolResult`.
Pole `connector_account_id` (520) wybiera oddzielny dispatcher gateway z kontrolą
właściciela, workera, aktywnej tury, grantu i zgody. Katalog jest namespacowany
per konto; lokalne serwery MCP Codexa i Claude otrzymują wyłącznie schematy
i etykiety. Poświadczenia dostawcy nigdy nie trafiają do workera.
- wyłączanie natywnych narzędzi dostawców: `apps/worker/src/providers/native-tools.ts`, z testem na prawdziwym Codexie,
- definicje narzędzi, zestawy per poziom i reguły dostępu: `packages/domain/src/agent-bus`,
- schemat: `agent_bus_calls`, `schedules`, `threads.spawned_by_call_id`, `threads.interaction_route`, `interaction_requests.routed_to`, `turns.hops` i wyzwalacze tur (migracja `0004` dopuszcza odrzucone `spawn_thread`/`send_message` bez `hops`),
- worker: narzędzia jako `dynamicTools` Codexa przy `thread/start` (`codexAgentBusTools`), wywołania jako `AgentToolCall` z deterministycznym `call_id` (`toolCallId`), ponawiane po ponownym połączeniu z wyjątkiem publikacji [obrazów](agent-visuals.md#import-przechowywanie-i-awarie) i [nagrań](agent-visuals.md#10-nagrania-show_video),
- gateway: `AgentBus` (`apps/gateway/src/core/agent-bus.ts`) i `AgentBusStore` (`apps/gateway/src/store/agent-bus.ts`): dekodowanie, fakty z bazy, `authorizeBusCall`, wykonanie, powiadomienia, pytania do rodzica,
- testy: `tests/integration/agent-bus.test.ts` (gateway + skryptowany worker), `codex dynamic tools (live)` w `app-server.live.test.ts`.

Zestaw narzędzi szyny wątku Codexa jest ustalany przy `thread/start`. Wątki utworzone przed zmianą tego zestawu (np. przed włączeniem harmonogramu) mają stary zestaw. Konektory korzystają z osobnego MCP i aktualizują się na granicy tur ([connectors.md](connectors.md#ograniczenia-sesji-harnessów)).

| Narzędzie | Stan |
|---|---|
| `spawn_thread` (z `fork`, `notify`, `interactions`), `send_message`, `wait_threads`, `get_thread`, `read_thread`, `list_threads`, `interrupt_thread`, `close_thread`, `list_interactions`, `answer_interaction` | działa |
| `list_agents`, `spawn_thread.provider` | działa: subagent na dowolnej instancji dostawcy workera (Claude ↔ Codex), z modelem i wysiłkiem z jej katalogu ([Subagenci dowolnego dostawcy](#subagenci-dowolnego-dostawcy)). Pole `role` wskazuje [rolę projektu](#role-projektu) |
| `send_message` / `get_thread` / `read_thread` do dowolnego wątku właściciela | działa: także poza drzewem (inny projekt, inny worker); `list_threads` `scope: all` szuka po tytule. Domyślnie wiadomość do pracującego rodzica/przodka lub potomka jest steerem; pozostałe trafiają do kolejki ([Wiadomości między dowolnymi wątkami](#wiadomości-między-dowolnymi-wątkami)) |
| `send_message.delivery = steer` | działa: gdy cel ma turę w toku, wiadomość (z notatką o nadawcy) trafia do niej (`turn_steers`, `SteerTurn`; Codex `turn/steer`, Claude strumień wejścia). Wynik narzędzia: `delivery: "steer"` i `turn_id` tury w toku. Powiadomienie przychodzi, gdy skończy się tura, do której wiadomość weszła (wywołanie wskazuje ją dopiero po wejściu). Nie weszła (tura skończyła się wcześniej, odmowa dostawcy): następna tura `agent_bus` z tym samym wywołaniem i `hops`, powiadomienie po niej. Bez tury w toku: kolejka (`delivery: "queue"`) |
| `list_background_tasks`, `get_background_task`, `stop_background_task` | działa (2026-11-02): zadania w tle wątku, sekcja „Zadania w tle” niżej |
| `link_pull_request`, `watch_pr_checks`, `list_pr_watches`, `cancel_pr_watch` | działa (2026-11-15): ręczne linkowanie PR oraz checki CI podlinkowanych PR, sekcja „Checki CI” niżej |
| `schedule_wakeup`, `schedule_recurring`, `list_schedules`, `cancel_schedule` | działa (użytkownik ma to samo w UI API: `ListSchedules`, `CreateSchedule`, `SetScheduleStatus`): `Scheduler` w gateway (`apps/gateway/src/core/scheduler.ts`, co 5 s), cron Buna ze strefą czasową (`store/cron.ts`); minimalny odstęp sprawdzany na rzeczywistych terminach |

Powiązane: [threads.md](threads.md), [execution.md](execution.md), [transcript.md](transcript.md).

## 1. Natywna orkiestracja dostawców wyłączona

Subagenci i harmonogramy dostawców działają poza kontrolą platformy: są ulotni, żyją tylko w procesie dostawcy, nie da się ich wznowić ani zaadresować. Dlatego **domyślnie są wyłączeni w obu harnessach**. Zastępują je narzędzia platformy, z których korzystają tak samo Claude i Codex.

| Kategoria | Claude Agent SDK (`disallowedTools`) | Codex app-server (`-c features.*=false`) | Zastępstwo |
|---|---|---|---|
| Subagenci i komunikacja agentów | `Agent`, `Task`, `Workflow`, `ListAgents`, `SendMessage`, `SubagentHandback` | `multi_agent`, `multi_agent_v2` i `agents.enabled=false` | wątki boczne: `spawn_thread`, `send_message`, ... |
| Harmonogram | `ScheduleWakeup`, `CronCreate`, `CronDelete`, `CronList`, `RemoteTrigger` | `in_app_local_automation`, `sleep_tool` | `schedule_wakeup`, `schedule_recurring`, ... |
| Konektory konta właściciela urządzenia | (do sprawdzenia w adapterze Claude) | `apps` (wbudowany MCP `codex_apps`) | — (dostęp do kont przez konfigurację platformy) |

- `disallowedTools` usuwa narzędzia z kontekstu modelu i blokuje także wywołania wewnętrzne. Test sprawdza każdą nazwę z listą `BUILTIN_TOOL_NAMES` przypiętego SDK.
- Codex: `--print-startup-config` nie waliduje kluczy `features.*`, więc test na prawdziwym CLI sprawdza stan efektywny przez `codex features list` z tymi samymi nadpisaniami.
- **Codex: same `features` nie wystarczą.** Model, którego wpis w katalogu ma `multi_agent_version: "v2"` (np. `gpt-6.1-sol`), dostawał narzędzia kolaboracji (`spawn_agent`, `send_message`, `wait_agent`, `followup_task`, `interrupt_agent`, `list_agents`) mimo `features.multi_agent*=false`. Codex 0.164 wybiera wersję tak: `features.multi_agent_v2` włączone → v2; `agents.enabled = false` → wyłączone; dalej katalog modelu; na końcu `features.multi_agent` (`core/src/config/mod.rs`, `multi_agent_version_override`). Tylko `agents.enabled=false` (obsługiwany klucz `[agents]`) wygrywa z katalogiem, także w wątkach, które zapisały już v2. Dowód: `codex collaboration tools (live)` w `app-server.live.test.ts` — przebieg kontrolny bez nadpisania ma te narzędzia w `additional_tools` rolloutu, z nadpisaniem ich nie ma, a prośba o subagenta kończy się wywołaniem `spawn_thread`.
- Agent może włączyć każdą kategorię z powrotem (`ThreadSpec.native_subagents`, `native_scheduling`). Dla Codexa przełącznik działa per proces app-server, bez gwarancji niezależnego przełączania per wątek.
- **Cele zostają włączone celowo:** to cele harnessów (Codex `goals`, Claude `/goal`), które platforma śledzi i którymi użytkownik steruje z UI — [goals.md](goals.md).
- Bez zmian zostają zadania w tle, które nie są agentami (background Bash, procesy Codexa) — [execution.md](execution.md#4-zadania-w-tle).
- **Natywne pytania** Claude `AskUserQuestion` oraz Codexa `request_user_input` i `request_user_input_async` korzystają z tego samego panelu co platformowe `ask_user`. Odpowiedź na natywną prośbę blokującą wraca do wywołania dostawcy. W przypadku pytania asynchronicznego gateway dostarcza ją do trwającej lub nowej tury. [Interakcje z użytkownikiem](execution.md#6-interakcje-z-użytkownikiem)

## 2. Model: dwa poziomy

```mermaid
flowchart TB
    U(["Użytkownik"])
    M["Wątek główny, poziom 0<br/>(orkiestrator)"]
    R["Wątek boczny, poziom 1<br/>reviewer (Codex)"]
    T["Wątek boczny, poziom 1<br/>testy (Claude, fork)"]
    T2["Wątek boczny, poziom 1<br/>fork wątku testów"]
    U -- "pisze w dowolnym wątku" --> M
    U -.-> R
    M -- "spawn_thread / send_message" --> R
    M -- "spawn_thread fork" --> T
    M -- "spawn_thread fork z T" --> T2
    R -. "send_message (rodzeństwo)" .-> T
    T -. "powiadomienie, pytanie o zgodę" .-> M
```

- **Poziom 0** (wątek główny) orkiestruje: tworzy wątki boczne, steruje nimi, odpowiada na ich pytania.
- **Poziom 1** (wątek boczny) wykonuje pracę. Nie tworzy kolejnych wątków bocznych i nie dostaje narzędzi do sterowania innymi. Pilnuje tego baza (`threads_max_depth`) i zestaw narzędzi (`agentBusToolsFor`).
- Fork forka to wątek na tym samym poziomie (rodzeństwo z historią innego wątku bocznego).
- **Użytkownik** może pisać w każdym wątku, także w bocznym sterowanym przez agenta. Jego wiadomość jest zwykłą turą (`trigger = user`) i zeruje licznik przeskoków.

## 3. Narzędzia

`show_images({images:[{path,alt,caption?,pair?,side?}],caption?})` publikuje
trwałe obrazy w **swoim** wątku, również na poziomie 1. `view_image` służy
do oglądania obrazu przez model; `show_images` do pokazania go użytkownikowi.
Każda para wymaga dokładnie dwóch stron `before` / `after`. Sukces zawiera
`delivered`, `item_id` oraz `attachment_ids`; agent nie powinien twierdzić,
że pokazał obrazy po błędzie narzędzia. Zapis wymaga aktywnej tury i capability
workera `thread_image_replies_v1`. Limity, transfer i trwałość:
[protokół](protocol.md#trwałe-odpowiedzi-obrazami).

Lokalne `![opis](path)` w zakończonej odpowiedzi są drugim sposobem
publikacji: wewnętrzny importer kopiuje je jako załączniki i dopisuje manifest
do oryginalnej wiadomości. Narzędzie `import_image_reply` nie jest dostępne
modelowi. Kod, HTML, zdalne obrazy oraz gołe ścieżki nie uruchamiają pobierania.
Goła ścieżka pozostaje klikalnym plikiem. Przy dużym raporcie agent powinien
wybrać reprezentatywne obrazy i użyć `show_images`, zamiast wklejać wszystkie.

Eksporter workera sprawdza bieżący katalog i turę niezależnie od gatewaya.
Przed uruchomieniem harnessu przypina tożsamości cwd/worktree i katalogu załączników
oraz ich przodków; ponowna tura ani reconnect nie ustanawiają nowej granicy zaufania.
Unix otwiera każdy komponent przez `openat(O_NOFOLLOW)` względem zweryfikowanego
uchwytu rodzica. Windows sprawdza identyfikatory plików i reparse points na uchwytach,
utrzymując przodków bez `FILE_SHARE_DELETE` do otwarcia pliku. Podmiana katalogu,
symlinku lub junction po przypisaniu scope kończy się odmową, również przed wydaniem
snapshotu. Wspólny katalog załączników jest przypięty przy tworzeniu workera.
Odrzuca traversal, dowiązania, junctions, hardlinki i pliki specjalne; przed
odczytem sprawdza fizyczną ścieżkę otwartego deskryptora (Linux `/proc`, macOS
`F_GETPATH`, Windows `GetFinalPathNameByHandleW`). Brak tej kontroli oznacza odmowę.
Na Windows plik pozostaje uchwytem `HANDLE` (metadane, `ReadFile`, `CloseHandle` przez
Win32): funkcje `fs` w Bun mają własną tablicę deskryptorów i nie przyjmują deskryptora CRT.
Probe otwiera plik i zwraca metadane bez alokacji bajtów. Pierwszy read tworzy
ograniczony snapshot, kontroluje rozmiar i czasy modyfikacji, liczy SHA-256;
dalsze odczyty używają wyłącznie tego snapshotu. Worker utrzymuje najwyżej dwa
eksporty, jeden na wątek; usuwa je po 10 s bezczynności, 60 s całości,
zakończeniu tury lub rozłączeniu. Bajty nigdy nie trafiają do journalu ani modelu.

Jedna definicja w Effect Schema (`AGENT_BUS_TOOLS`). Z niej powstaje JSON Schema dla dostawców, a gateway dekoduje wywołania ściśle: nieznane narzędzie, nadmiarowe pole albo wartość spoza zakresu wracają do modelu jako błąd narzędzia.

| Narzędzie | Poziom 0 | Poziom 1 | Co robi |
|---|:-:|:-:|---|
| `list_agents` | ✓ | ✓ | dostępne projekty, workspace’y i workery oraz instancje dostawców z modelami i wysiłkami; opcjonalne filtry `project` i `worker` |
| `spawn_thread` | ✓ | | subagent = nowy wątek boczny: `title`, `prompt`, `role?`, `instructions?`, `provider?`, `model?`, `effort?`, `fork?`, `notify?`, `interactions?` (`parent` domyślnie, `human`), `workspace_mode?` i `base_ref?`; zwraca od razu `thread_id`, `turn_id` i ustawienia dziecka (`provider`, `model`, `effort`, `permission_mode`) |
| `start_thread` | ✓ | | samodzielny wątek z pierwszą turą w wybranym projekcie i na wybranym workerze. [Argumenty i raport](#uruchamianie-samodzielnych-wątków) |
| `send_message` | ✓ | ✓ | wiadomość do wątku z drzewa albo dowolnego wątku właściciela: `delivery` `queue`/`steer`, `notify?`, [`files?`](#pliki-między-wątkami) |
| `message_delegating_bot` | tylko w wątku bota | tylko w wątku bota | Wiadomość do bota, który uruchomił wątek, z opcjonalnymi `attachment_paths` w tej samej instancji gatewaya. Automatyczny wynik obserwowanej tury przesyła tekst. |
| `wait_threads` | ✓ | ✓ | czekanie na wątki (`any`/`all`, ≤ 300 s, ponawialne); zwraca status i wynik ostatniej tury każdego, wcześniej także pytania lub skierowane do wywołującego wiadomości (`messages`) |
| `read_provider_history` | ✓ | ✓ | Własny wątek do punktu przełączenia. Filtry `query`, `turn_id`, `item_id`, limit tekstu `max_text_bytes` i stronicowanie przez `next_cursor`. Wyszukiwanie przegląda ograniczoną liczbę wpisów na stronę. Pusta strona z kursorem oznacza, że wyszukiwanie można kontynuować. Każdy odczyt ponownie sprawdza widoczność po cofnięciu. Oczekujące raporty i wiadomości pozostają w kolejce. |
| `get_thread` / `read_thread` / `list_threads` | ✓ | ✓ | status (z dostawcą, modelem, wysiłkiem, uprawnieniami, `last_turn`, projektem i workerem), transkrypt, lista (`children`, `tree`, `all` z `query` i `limit`) |
| `interrupt_thread` / `close_thread` | ✓ | | sterowanie potomkami |
| `list_interactions` / `answer_interaction` | ✓ | | pytania i prośby o zgodę od wątków bocznych |
| `ask_user` / `get_answers` | ✓ | ✓ | trwały zestaw 1–4 pytań do człowieka albo rodzica; `wait: true` czeka, `false` pozwala pracować dalej; odczyt odpowiedzi tylko we własnym wątku |
| `list_project_secrets` | ✓ | ✓ | nazwy zapisanych sekretów dostępnych w projekcie bieżącego wątku |
| `update_tasks` | ✓ | ✓ | lista zadań wątku: `tasks` (≤ 50, `title`, `status` `pending`/`in_progress`/`completed`) zastępuje poprzednią; pusta lista ją czyści ([lista zadań](#lista-zadań-update_tasks)) |
| `show_model` | ✓ | ✓ | [Podgląd modelu 3D](#podgląd-modelu-3d-show_model) z tego wątku. Agent może zmieniać ustawienie kamery, sterować animacją i wskazywać wymiary do sprawdzenia. |
| `show_timeline` | ✓ | ✓ | [Oś czasu](#oś-czasu-show_timeline) podglądu Creative we własnym wątku. |
| `request_secret` | ✓ | ✓ | `project_secret` wskazuje nazwę zapisaną w projekcie. Ręczna prośba do człowieka przyjmuje `label`, `description` oraz opcjonalne `placeholder`, `name`. Oczekiwanie można odnowić przez `request_id`. Po potwierdzeniu wynik zawiera ścieżkę pliku i termin ważności ([sekrety](secrets.md)) |
| `schedule_wakeup` | ✓ | ✓ | jednorazowo później (`delay_seconds` albo `at`, do 7 dni) |
| `schedule_recurring` | ✓ | ✓ | cron (min. 5 min), wymagane `until` (do 30 dni) albo `max_runs` |
| `list_schedules` / `cancel_schedule` | ✓ | ✓ | własne harmonogramy i harmonogramy potomków |
| `list_background_tasks` / `get_background_task` | ✓ | ✓ | zadania w tle wątku: status, powód słowami, kod wyjścia, czasy, ogon outputu |
| `stop_background_task` | ✓ | ✓ | zatrzymanie zadania w tle (jak Stop użytkownika) |
| `create_watchdog` / `list_watchdogs` / `cancel_watchdog` | ✓ | ✓ | watchdog procesu (`task_id`, `command` albo `pid`) wybudzający wątek po `exit`, `stdout_match` lub `stdout_change` |
| `link_pull_request` | ✓ | ✓ | jawne podlinkowanie PR z repozytorium workspace’u lub zapisanego kontekstu Git wątku, jako awaryjny krok po `gh pr create`; nie zmienia GitHub |
| `watch_pr_checks` / `list_pr_watches` / `cancel_pr_watch` | ✓ | ✓ | obserwacja checków CI PR podlinkowanego do wątku, z notatką przy porażce lub końcu |
| `render_visual` | ✓ | ✓ | interaktywny visual w **swoim** wątku: drzewo komponentów kitu Canopy, walidowane i zapisywane wersjami przez gateway; kontrolki działają lokalnie i nie kontaktują agenta ([agent-visuals.md](agent-visuals.md#8-implementacja-visuals)) |
| `render_html` | ✓ | ✓ | własny HTML, inline CSS i JS w **swoim** wątku, ten sam trwały zapis i wersje; opaque sandbox, hash CSP i lockdown, zaakceptowane ryzyko sieci poza desktopem ([agent-visuals.md §9](agent-visuals.md#9-własny-html-render_html)) |

### Zadania w tle

Narzędzia do sprawdzania własnej pracy w tle ([execution.md](execution.md#4-zadania-w-tle)): procesy Codexa i background Bash Claude, które trwają po turze. Definicje osobno (`packages/domain/src/agent-bus/background-tasks.ts`, dołączone do `AGENT_BUS_TOOLS`), wykonanie w `apps/gateway/src/core/background-tasks.ts`. Gateway odpowiada z osi czasu, więc widać też zadania poprzednich procesów workera (zatrzymane restartem, utracone w awarii).

| Narzędzie | Argumenty | Wynik |
|---|---|---|
| `list_background_tasks` | `status?` (`all`, `running`, `finished`), `limit?` (≤ 100, domyślnie 20), `thread_id?` | `tasks`: `task_id` (= `item_id`), `provider_task_id`, `title`, `command`, `kind`, `status` (`running`, `completed`, `failed`, `interrupted`), `reason` (słowami: „stopped because the worker was shut down for a restart or deploy…”, „completed with exit code 0”), `stop_reason`, `exit_code`, `started_at`, `ended_at`, `duration`, `started_in_turn_id`, `started_in_turn` |
| `get_background_task` | `task_id` (`item_id`, id procesu Codexa albo zadania Claude), `output_lines?` (≤ 500, domyślnie 80), `thread_id?` | to samo + `output` (ostatnie linie), `output_truncated` |
| `stop_background_task` | `task_id`, `thread_id?` | `stopping: true`; `StopTask` do workera; koniec bez notatki dla agenta (sam zatrzymał) |

- Dostęp: własny wątek zawsze (także wątek boczny). Inny wątek: odczyt jak `get_thread` (każdy wątek tego samego właściciela), zatrzymanie jak `interrupt_thread` (tylko potomkowie).
- Wywołania nie zaczynają tur, więc nie wydłużają łańcucha przeskoków. Notatki o końcach zadań (tury `background_task`) — [execution.md](execution.md#pobudka-agent-dowiaduje-się-o-każdym-końcu-zadania).
- `stop_reason = stopped_by_user` oznacza Stop użytkownika albo agenta.
- Codex: wątki utworzone przed tą zmianą nie mają tych narzędzi (zestaw jest ustalany przy `thread/start`); notatki dostają mimo to.

### Watchdogi procesów

Narzędzia `create_watchdog`, `list_watchdogs` i `cancel_watchdog` (definicje: `packages/domain/src/agent-bus/watchdogs.ts`, stan: `process_watchdogs` i `process_watchdog_notes` w SQLite v44, wykonanie: `apps/gateway/src/core/process-watchdogs.ts` oraz `apps/worker/src/runtime/process-watchdogs.ts`) pozwalają agentowi reagować od razu na zdarzenia procesu bez zgadywania czasu w `schedule_wakeup`. Szczegóły wykonania, uprawnień i UI: [execution.md](execution.md#watchdogi-procesów).

### Lista zadań (update_tasks)

Agent zapisuje kroki uzgodnionej pracy i odznacza je w trakcie. Definicja: `packages/domain/src/agent-bus/tasks.ts`
(dołączona do `AGENT_BUS_TOOLS`), więc Claude, Codex, Grok i Antigravity dostają to samo narzędzie.
Opis narzędzia prosi o listę przed rozpoczęciem pracy, jedno zadanie `in_progress` naraz i odznaczanie
każdego zadania od razu po wykonaniu.

- **Zapis:** każde wywołanie wysyła całą listę. Gateway nie trzyma osobnego stanu: odpowiada
  `{updated, total, completed}`, a trwałym zapisem jest item `agent_bus_call` w transkrypcie.
  Lista przechodzi więc przez historię, forki, połączone komputery i mobile jak każdy item.
  Odmowa (archiwalny wątek) i błąd wywołania nie zmieniają bieżącej listy.
- **Jedna lista z natywnymi:** `@canopy/domain/task-list` czyta jako listę także checklisty harnessów:
  Codex `turn/plan/updated` (item `plan` z krokami), ACP `plan` (Grok, Antigravity), Claude `TodoWrite`
  (item `todo_list`) i wywołania `update_plan` / `todo_write`. Bieżąca jest ostatnia z nich wśród
  własnych itemów najwyższego poziomu; plan bez kroków (propozycja w trybie planu) jej nie zmienia.
  Statusy dostawców (`inProgress`, `done`, …) są normalizowane do `pending`/`in_progress`/`completed`.
- **Kiedy panel jest widoczny** (`shownTaskList`): lista z najnowszej tury, a niedokończona także
  podczas kolejnych tur w toku. Znika, gdy zacznie się nowa tura po skończonej liście albo gdy
  późniejsza tura zakończy się bez aktualizacji niedokończonej listy. Tury w kolejce i anulowane się nie liczą.
  Tura, która właśnie wstrzymuje kolejkę po odmowie dostawcy, zachowuje niedokończoną listę.
- **Web/desktop** (`features/threads/tasks`): panel w stosie nad kompozytorem, między celem a subagentami.
  Zwinięty pokazuje pierścień postępu, bieżące zadanie (albo „All tasks done”) i „3 of 7 done”;
  rozwinięty całą listę, przewiniętą do bieżącego zadania. Znacznik zadania (`t-task-mark` w `motion.css`)
  przechodzi z łuku w zielony dysk z rysowanym checkiem, tylko przy zmianie na żywo, a łuk kręci się
  wyłącznie w czasie pracy wątku. Reduced motion bez przejść. Wywołanie w transkrypcie to checklista „Tasks”.
- **Sidebar i karta hover** (`Thread.tasks`: `completed`, `total`, `current`): gateway liczy skrót w zapytaniu
  wątku (`apps/gateway/src/store/thread-tasks.ts`) z ostatniego itemu checklisty i statusów późniejszych tur,
  według tej samej reguły co panel. Częściowy indeks `thread_items_task_lists` (`0219_thread_task_lists`)
  obejmuje tylko itemy checklist, więc wątki bez listy nic nie kosztują. Item checklisty i każda tura
  odświeżają wątek w strumieniu overview. Pomija tury cofnięte przez rewind. Web/desktop i mobile pokazują
  pierścień postępu i „2/5” tylko przy niedokończonej liście ([wiersz wątku](threads.md)).
- **Mobile** (`features/threads/tray/TasksPanel.tsx`): nagłówek w zasobniku z bieżącym zadaniem i postępem;
  dotknięcie otwiera arkusz z całą listą.
- Codex: wątki utworzone przed tą zmianą nie mają `update_tasks` (zestaw narzędzi jest ustalany przy `thread/start`),
  ale ich natywne `update_plan` trafia do tego samego panelu.

### Podgląd modelu 3D (show_model)

Agent może wywoływać `show_model` wielokrotnie w jednej turze i w kolejnych turach.
Wymagana jest tylko dokładna ścieżka `path` do pliku STL, OBJ, 3MF, GLB, glTF lub FBX w katalogu
roboczym własnego wątku. Musi zaczynać się od `./`, np. `./części/tuleja A.stl`.
Spacje zapisuje się dosłownie. Gateway sprawdza składnię ścieżki, format i parametry
według [wspólnej definicji](../packages/domain/src/agent-bus/model.ts).
Odrzuca też nieznane pola, w tym identyfikator innego wątku.

Wynik `{"updated":true}` potwierdza zapis żądania. Szyna nie otwiera pliku ani
nie sprawdza, czy plik istnieje i czy ktoś ogląda model. Nie zwraca też pomiarów.
Worker przekazuje argumenty i wynik w zwykłym elemencie transkryptu `agentBusCall`.
Gdy użytkownik włączy **Follow agent** w bocznym panelu 3D, klient odczytuje
[plik wątku](workspace.md#modele-3d) osobno. Zmiana kamery dla tego samego pliku
korzysta z wczytanej geometrii. Po zapisaniu nowej wersji agent może zlecić
ponowny odczyt przez `refresh: true`.

- `mode` wybiera bryłę (`solid`), siatkę (`wire`) lub dla STL, OBJ i 3MF rzut prostokątny (`cad`).
  Dla CAD służą rzuty `top` (domyślny), `bottom`, `front`, `back`, `left` i `right`.
  Dla bryły i siatki `view` przyjmuje też `iso` (kamera od strony `(3.6, -5, 3.2)`).
  Oś +Z wskazuje górę. Kąt `azimuth` (od −360° do 360°) liczymy od −Y ku +X,
  a `elevation` wynosi od −90° do 90°. `zoom` ma zakres 0,25–10,
  `lighting` przełącza oświetlenie, a `caption` mieści do 160 znaków.
- `mode: "material"` pokazuje materiały OBJ i 3MF oraz jest domyślnym widokiem
  scen GLB, glTF i FBX. W scenach `rig` włącza szkielet, a `mode: "weights"`
  pokazuje wagi wpływu kości. `studio` steruje odbiciami, `shadows` cieniami,
  a `intensity` mocą światła od 0,1 do 3.
- `select` wskazuje pierwszy węzeł lub kość o dokładnie tej nazwie. Pusty ciąg
  usuwa zaznaczenie. `focus: true` kadruje wybór, a `isolate` przełącza izolację.
  `hidden` zastępuje listę ukrytych nazw (do 64). Pusta lista przywraca ukryte części.
- `animation` zmienia wyłącznie podane ustawienia. `clip` wybiera klip po nazwie,
  `time` to czas w sekundach, `playing` uruchamia albo zatrzymuje ruch, `speed`
  to mnożnik prędkości (0,1–4), a `loop` przełącza powtarzanie. Nowy klip
  zaczyna się od zera, o ile agent nie poda czasu. Przykładowe kolejne wywołania
  uruchamiają gest, obracają kamerę bez przewijania i zatrzymują gest, żeby pokazać wpływ wybranej kości.

  ```jsonl
  {"path":"./robot.glb","animation":{"clip":"Wave","playing":true,"speed":0.5}}
  {"path":"./robot.glb","azimuth":25,"elevation":10,"shadows":true}
  {"path":"./robot.glb","rig":true,"mode":"weights","select":"Elbow_L","animation":{"playing":false,"time":1.1}}
  ```

- `unit` określa jednostkę STL lub OBJ (`mm` domyślnie, `cm` albo `in`).
  Dla 3MF obowiązuje jednostka z modelu. `expected` podaje oczekiwane wymiary
  całego modelu wzdłuż wybranych osi `x`, `y`, `z`. Bezwzględna tolerancja
  `tolerance` jest nieujemna i domyślnie wynosi 0,1 jednostki modelu.
- `checks` zawiera do 6 pomiarów. Każdy podaje nazwę `label` (do 48 znaków),
  oś `axis` (`x`, `y` lub `z`), współrzędne punktu `x`, `y`, `z` w układzie modelu
  i oczekiwaną długość `expected`. Podgląd mierzy odległość między najbliższymi
  przecięciami siatki po obu stronach punktu wzdłuż wybranej osi. Punkt w środku
  otworu pozwala sprawdzić jego szerokość, a punkt wewnątrz ścianki jej grubość.
  Pierwszy pomiar widoczny w danym rzucie trafia na rysunek.
- Przy tej samej ścieżce panel zachowuje pominięte pola `expected`, `checks`,
  `tolerance` i `unit`. Nowe `expected` zastępuje cały zestaw osi, a nowe `checks`
  całą listę pomiarów. Puste `{}` i `[]` odpowiednio je czyszczą.

`modelViewOf` z `@canopy/domain/model-view` ponownie sprawdza argumenty i odczytuje
tylko zakończone powodzeniem wywołania `show_model` na głównym poziomie transkryptu
z wynikiem `updated: true`. Boty nie dostają narzędzia. W Codexie obowiązuje
[katalog ustalony przy starcie wątku](#9-udostępnienie-narzędzi-dostawcom).
[Schemat SQLite v18](../packages/db/src/sqlite-schema/v18-show-model.sql)
dopuszcza nazwę narzędzia w `agent_bus_calls` dla nowych i aktualizowanych baz.

### Oś czasu (show_timeline)

Agent najpierw przygotowuje [podgląd Creative](./creative.md) poleceniem `creative-preview`
w powłoce workera. W `show_timeline` podaje dokładną ścieżkę `path` do manifestu
w katalogu roboczym własnego wątku, np. `./out/main.creative.json`. Pozostałe pola są opcjonalne.

- `frame` wskazuje klatkę liczoną od zera w całej kompozycji, również przy podglądzie fragmentu.
- `end` wymaga `frame` i musi być od niego większe. Zakres `frame: 120, end: 150` obejmuje klatki 120–149.
- `revision` wskazuje wersję przez 32 znaki z zakresu `0–9` i `a–f`. Bez tego pola klient otwiera bieżącą wersję manifestu.

Gateway [sprawdza argumenty](../packages/domain/src/agent-bus/timeline.ts) i odrzuca nieznane
pola, w tym `thread_id`. Po archiwizacji wątku odrzuca każde wywołanie `show_timeline`.
Wynik `{"updated":true}` potwierdza tylko zapis żądania. Szyna nie uruchamia kodu ani nie
otwiera plików. Boty nie dostają narzędzia. W Codexie obowiązuje
[katalog z chwili utworzenia wątku](#9-udostępnienie-narzędzi-dostawcom).

### Checki CI

Po dodaniu powiązania z PR gateway automatycznie wysyła notatki o konflikcie z bazą i zbiorczym
wyniku checków do agenta. Wątek główny i jego subagenci z `spawn_thread` współdzielą
jedną automatyczną obserwację PR-a. Tylko główny agent dostaje notatkę i może przekazać
zadanie subagentowi przez `send_message`. Wyniki jawnego `watch_pr_checks` wracają do
wywołującego. Właściciel ustawia **Notify agent about pull requests** globalnie i per projekt
([github.md §10](github.md#10-powiązania-z-istniejącymi-funkcjami)). Agent może użyć `watch_pr_checks`, gdy
potrzebuje własnego filtra lub bieżącego odczytu. Definicje: `packages/domain/src/agent-bus/pr-checks.ts`, ocena checków
i treść notatki: `packages/domain/src/pr-check-watch.ts`, wykonanie: `apps/gateway/src/github/pr-check-{watches,tools}.ts`,
tabele `pr_check_watches` i `pr_check_notes` (migracje `0148` i `0216`).

- **Automatyczne notatki.** Obserwacja zapisana razem z nowym linkiem śledzi otwarty PR i kolejne commity.
  Potwierdzony konflikt dostarcza jedną notatkę aż do potwierdzenia, że PR można scalić. Końcowy wynik
  jest potwierdzany po co najmniej 30 s, żeby checki zdążyły się zarejestrować. Jeśli PR zdążył się scalić,
  pełny końcowy odczyt checków wystarcza. Notatka zawiera liczniki i do pięciu nieudanych checków wraz
  z identyfikatorami przebiegów. Zapisany wynik zapobiega ponownym powiadomieniom po restarcie. Jawny
  watch tego samego PR ma pierwszeństwo. Obserwacja kończy się po scaleniu, zamknięciu, odlinkowaniu,
  archiwizacji wątku albo gdy jedynym dowodem powiązania pozostaje niejednoznaczne wykrycie z gałęzi
  poza dedykowanym worktree. Ręczne podlinkowanie lub `link_pull_request` potwierdza takie powiązanie
  i wznawia obserwację.

| Narzędzie | Argumenty | Wynik |
|---|---|---|
| `link_pull_request` | `pull_request` (URL GitHub albo `owner/repo#n`) | `pull_request`, `url`, `linked`, `state`, `head_ref?`, `head_sha?`; ponowienie aktywnego linku zwraca `already_linked: true` |
| `watch_pr_checks` | `pull_request` (URL, `owner/repo#n` albo `#n` wśród PR podlinkowanych do wątku), `notify_on?` (podzbiór `failure`, `complete`, `each`; domyślnie `[failure, complete]`), `timeout_minutes?` (5–1440, domyślnie 60) | od razu: `watch_id`, `pull_request`, `url`, `head_sha`, `notify_on`, `until`, liczniki `checks`, już nieudane checki `failed`, `watching`; przy potwierdzonym konflikcie wynik zawiera `watching: false`, `end_reason: conflict` i wskazówkę dla agenta. Gdy wszystkie checki commita już przeszły, a GitHub zakończył obliczanie stanu scalenia, narzędzie również zwraca `watching: false` |
| `list_pr_watches` | — | watche wątku: aktywne i zakończone w ostatniej dobie, ze statusem i `end_reason` |
| `cancel_pr_watch` | `watch_id` | `cancelled: true`; czekające notatki watcha przepadają |

- **Linkowanie.** `link_pull_request` przyjmuje URL albo `owner/repo#n` i tworzy lokalne powiązanie; nie zapisuje nic w GitHub. Repozytorium bazowe lub źródłowe PR musi pasować do `git_origin` workspace’u albo remotes `origin`, `upstream`, push lub upstream z ostatniego zapisanego kontekstu Git wątku. Obsługuje więc również PR z forka do upstreamu, bez wymagania zgodnego head ref/SHA. Brak wykrytego repo, obcy PR i zarchiwizowany wątek kończą się odmową. Narzędzie nie odwraca tombstone’u po wcześniejszym unlinku wykonanym przez użytkownika — wtedy użytkownik używa panelu Pull requests. Nowa tura może się zacząć przy dostarczeniu notatki, gdy wątek jest bezczynny.
- **Zakres watcha.** `watch_pr_checks` działa tylko na PR podlinkowanych do wątku (ręcznie, przez `link_pull_request` albo automatycznie z wyniku `gh pr create`; świeży PR narzędzie czeka do 10 s). Odczyt kontem GitHub przypisanym do repozytorium w domu wątku ([github.md §10](github.md#10-powiązania-z-istniejącymi-funkcjami)); brak konta lub dostępu to błąd narzędzia z podpowiedzią dla użytkownika. Linkowanie i watch działają również na PR poza pierwszą stroną listy wątku. Najwyżej 10 aktywnych watchy na wątek; nowy watch tego samego PR zastępuje poprzedni (`replaced`).
- **Kiedy notatka.** `failure`: każdy nowo nieudany check (`failure`, `timed_out`, `cancelled`, `action_required`, `startup_failure`, `error`). `complete`: raz, gdy wszystkie checki bieżącego commita się zakończą (ponownie po re-runie). `each`: każdy check, który doszedł do stanu końcowego. Kilka zdarzeń jednego odczytu to jedna notatka; `complete` wymienia nieudane checki. Checki już zakończone przy wywołaniu są w wyniku narzędzia, nie w notatce.
- **Konflikt z bazą.** Potwierdzony konflikt kończy aktywną obserwację notatką `conflict` przy każdym wyborze `notify_on`, również gdy żaden check jeszcze nie wystartował. Agent dostaje wskazówkę, aby rozwiązać konflikt, wypchnąć zmiany i ponownie wywołać `watch_pr_checks`. Jeśli wszystkie checki przeszły, a GitHub nadal oblicza stan scalenia (`UNKNOWN`), obserwacja czeka na wynik w ramach swojego limitu czasu.
- **Nowe commity.** Watch idzie za head SHA PR: nowy commit zeruje oceniony stan i oznacza notatkę „new commit”. Każdy śledzony commit dodaje przeskok (`hops` watcha = tura wywołująca + 1, plus liczba commitów), więc pętla „napraw, wypchnij, znów fail” bez człowieka przestaje budzić wątek na limicie 256; powyżej limitu notatka czeka na następną turę.
- **Koniec.** Z notatką: wszystkie checki przeszły (`passed`; przy samym `failure` bez notatki), PR scalony lub zamknięty, `timeout`, brak checków commita przez 10 min (`no_checks`), utrata dostępu (`access`), odłączenie PR od wątku (`unlinked`). Bez notatki: `cancel_pr_watch`, zastąpienie, archiwum lub usunięcie wątku. Porażka nie kończy watcha: czeka na poprawkę do końca czasu.
- **Treść.** Repozytorium, numer, krótki SHA, liczniki, wymienione checki (nazwa, stan, dostawca, `run_id`, URL; do 20), czy watch trwa i jak go zatrzymać, a przy porażce `gh run view <run_id> --log-failed`. Nazwy checków są oznaczone jako dane z GitHub, nie polecenia. Bez logów i outputu checków.
- **Dostarczenie.** Gateway próbuje dołączyć notatkę do bieżącej tury przez steer platformy (`turn_steers.background_note`). Po odrzuceniu notatka czeka na inną turę. Gdy wątek jest wolny, notatka z prawem pobudki uruchamia turę `trigger = pr_checks`. Gateway po restarcie wczytuje z bazy oczekujące notatki, identyfikatory tur, które je odrzuciły, i niewysłane tury. Wejście tury i steera zawiera notatki (`sourceKind: pr_checks`, `prChecks`), których używa oś czasu (`Turn.pr_checks`, `Steer.pr_checks`).
- **Znacznik.** Lista PR wątku (`PullRequestLink.watched_until`) oznacza PR z aktywnym watchem ikoną oka i podpowiedzią „Agent watches checks until …” (web i mobile). Start i koniec watcha podbijają `threads.pull_request_revision` i rozgłaszają wątek, więc lista odświeża się sama. Zatrzymać watch może agent (`cancel_pr_watch`); UI nie ma przycisku Stop.
- **Polling.** `PrCheckWatches.tick` co 5 s trzyma PR aktywnych watchy we wspólnym producencie widocznego PR (`github/watch.ts`, `pollAgentWatches`: te same terminy 15/60 s, ETagi, `x-poll-interval`, budżety i single-flight) i czyta strony checków (`github/checks.ts`, ten sam cache) tylko po zmianie sygnału producenta. Przy checkach w toku lub oczekiwaniu na wynik obliczania stanu scalenia ponawia odczyt co 2 min także bez zmiany sygnału. Przed zakończeniem aktywnej obserwacji po zielonym CI gateway weryfikuje metadane PR, ponieważ szybki odczyt checków może wyprzedzić wykrycie zmiany bazy.

Regresje: `tests/integration/pr-check-watches.test.ts` (fixture GitHub, skryptowany worker: porażka, śledzony commit z kolejnym przeskokiem, koniec po przejściu, anulowanie, zastąpienie, scalenie).

### Subagenci platformy zamiast natywnych

Każdy subagent to prawdziwy wątek platformy: widoczny w drzewie i na osi czasu rodzica, sterowalny przez użytkownika, z pełnym transkryptem. Opisy narzędzi mówią modelowi, że `spawn_thread` jest narzędziem do delegowania (nie ma `spawn_agent` ani `Task`).

Końcowa odpowiedź subagenta jest wynikiem przekazywanym rodzicowi automatycznie
(domyślne `notify`). Subagent domyślnie pracuje bez wiadomości do rodzica aż do tej
odpowiedzi. `send_message`, instrukcje workera, specyfikacja dziecka i notatka zadania
korzystają z jednej reguły `SUBAGENT_REPORTING_RULES`
(`packages/domain/src/agent-bus/communication.ts`):

- Wiadomość w trakcie zadania jest dopuszczalna, gdy oczekiwanie do końca zadania
  zablokowałoby innego agenta lub spowodowało jego błędne działanie: blokada poza
  zakresem subagenta, zmiana interfejsu potrzebna przy trwającej integracji albo
  korekta informacji wpływająca na bieżącą pracę.
- Nadawca musi wskazać konkretne działanie odbiorcy potrzebne **przed zakończeniem
  zadania**. Bez takiego działania informacja czeka na odpowiedź końcową.
  Wiadomość zaczyna się od działania, potem podaje nowe ustalenie i powód pilności;
  powiązane ustalenia trafiają razem.
- Raporty postępu, pozytywne wyniki testów/lintu/typechecku, „gotowe”, „jeszcze
  sprawdzam”, powtórzenie znanego błędu i ponowne potwierdzenie uzgodnionego API
  nie uzasadniają wiadomości. Błąd trafia wcześniej tylko z diagnozą i działaniem
  potrzebnym od odbiorcy; np. nowa usterka poza zakresem subagenta wymagająca
  poprawki przez rodzica. Zmiana API z `void` na `Promise<void>` wymaga wiadomości,
  gdy rodzic już integruje wywołania i musi dodać `await`.
- Subagent używa `notify: false` do rodzica; pytania i decyzje wymagające odpowiedzi
  kieruje przez `ask_user`. Nie wysyła osobno końcowego przekazania wyników.
  Jawne żądanie aktualizacji przez użytkownika lub rodzica jest wyjątkiem.

Rodzic przekazuje kompletne zadanie ze znanymi interfejsami i zakresem własności
na początku, bez żądania rutynowych raportów postępu i ponawiania sprawdzeń w trakcie.
Brak raportu zwrotnego po wiadomości roboczej zapobiega uruchamianiu dziecka samą
odpowiedzią rodzica. Reguła dotyczy treści i decyzji modelu, nie jest limitem liczby
wiadomości ani filtrem po stronie gatewaya. Testy adapterów sprawdzają dostarczenie
jej do rzeczywistych żądań harnessów po utworzeniu, zimnym wznowieniu i forku;
inferencja jest skryptowana i nie mierzy przestrzegania reguły przez model.

Instrukcje workera, również dla wznowionych sesji ze starym katalogiem narzędzi,
kierują doprecyzowania do `delivery: "steer"`, a `queue` rezerwują dla osobnego zadania.
Agent nie wysyła potwierdzeń ani prośby o ponowne zakończenie już zaraportowanej pracy.
Raport bez nowych ustaleń lub działań kończy obsługiwać bez następnej wiadomości do
użytkownika. To wskazówki dla modelu; platforma nadal dostarcza wyniki odrębnych tur.

`spawn_thread` domyślnie dziedziczy katalog i worktree rodzica, również gdy zakres projektu × workera
domyślnie tworzy nowe worktree. `workspace_mode` pozwala wybrać `inherit_parent`, `checkout`,
`new_worktree` albo `default` (efektywne ustawienie zakresu); `base_ref` jest bazą nowej gałęzi.
Dziecko pozostaje w tym samym projekcie i workspace na tym samym workerze. Sprzątanie obejmuje
wszystkie wątki współdzielące rekord worktree, także te tworzone przez agentów. Przez połączone
komputery wybór worktree lub dziedziczenia jest jawnie odrzucany do etapu 5; checkout działa jak dotąd.

Przy tworzeniu worktree gateway mapuje kody błędów workera na stałe komunikaty,
m.in. dla przekroczenia limitu czasu lub rozmiaru wyjścia Git, zajętości i niedostępności Git.
Starszy worker może zgłosić wspólny błąd obu limitów; gateway zachowuje tę informację.
Agent dostaje też stałą informację o niedokończonym sprzątaniu, jeśli worker to zgłosił.
Brak potwierdzenia przed upływem limitu gatewaya lub utrata łącza skłania do
sprawdzenia worktree i gałęzi przed ponowieniem. Nieznany kod dostaje ogólny
komunikat, a surowe wyjście Git nie trafia do agenta.

| Natywnie | Szyna |
|---|---|
| Codex `spawn_agent` (`task_name`, `message`) / Claude `Task` (`description`, `prompt`) | `spawn_thread` (`title`, `prompt`) |
| Codex `agent_type`, Claude `subagent_type` (role z katalogu) | `role` (identyfikator definicji projektu) lub `instructions` (instrukcje podane przy delegowaniu) |
| Codex `model`, `reasoning_effort` | `provider`, `model`, `effort` — dowolna instancja dostawcy workera (także inny harness), sprawdzane przez gateway jak wątek użytkownika |
| Codex `fork_turns` | `fork` (cała historia do ostatniej zakończonej tury) |
| — | uprawnienia rozstrzygane przez gateway z ustawień właściciela, `interactions` |
| Codex `send_message` / `followup_task`, `send_input` | `send_message` (`steer` / `queue`) |
| Codex `wait_agent` (z limitem czasu) | `wait_threads` (`any` / `all`, `timeout_seconds`) |
| Claude `Task` zwraca wynik rodzicowi | powiadomienie z ostatnią wiadomością dziecka (domyślnie) albo `wait_threads` / `get_thread` (`last_message`, `last_turn`) |
| Codex `interrupt_agent`, `close_agent` | `interrupt_thread`, `close_thread` |
| Codex `list_agents` (drzewo) | `list_threads` (`children` / `tree`) |

Reguły (`authorizeBusCall` i gateway):
- głębokość: dwa poziomy (subagent nie tworzy kolejnych), limity jak w sekcji 6,
- uprawnienia: `read_only` < `ask` < `accept_edits` < `full_auto` < `full_access`. Model nie wybiera trybu. W grupie **Subagents** w ustawieniach Threads wybiera się **Same as parent** (domyślnie) albo stały tryb, zapisany w `user_settings.settings.threadDefaults.subagentPermissionMode`. Gateway w transakcji blokuje i ponownie odczytuje rodzica, rozstrzyga uprawnienia i zapisuje je w ustawieniach dziecka. Obowiązuje tryb tury wywołującej (potem tury w toku, potem wątku), także szersze nadpisanie z kompozytora: tura Full auto w wątku z domyślnym Ask first tworzy dziecko Full auto. Gateway zapisuje domyślny tryb z chwili wysłania tury w `turns.thread_permission_mode`; jeżeli bieżący domyślny tryb rodzica różni się od tego snapshotu, ogranicza nowe dzieci do węższego z niego i trybu tury. Stały wybór nie przekracza tego sufitu. Podniesienie domyślnego trybu nie podnosi uprawnień już działającej tury ani istniejących dzieci. Tury rozpoczęte przed dodaniem snapshotu zachowują dotychczasowy, bardziej restrykcyjny sufit do ich końca. Full access dziedziczy się na workerze z capability `full_access`; bez niej gateway ogranicza go do Full auto. Powód ograniczenia jest w `Thread.permission_mode_note`, widocznym w szczegółach web/mobile. Dawne `permission_mode` pozostaje tylko w dekoderze zgodności: może zawęzić wybór właściciela, próba eskalacji ponad rodzica jest odrzucana. Rodzic musi należeć do tego samego właściciela, także przy odtwarzaniu wywołania,
- dostawca, model i wysiłek: patrz [Subagenci dowolnego dostawcy](#subagenci-dowolnego-dostawcy); fork zachowuje dostawcę i instancję,
- rola (`instructions`) dopisuje się do instrukcji wywołującego.

`spawn_thread` czeka na zakończenie zmiany uprawnień bieżącej tury rodzica,
zanim rozstrzygnie i zapisze tryb dziecka. Gateway szereguje te operacje przed
uzyskaniem blokad bazy; dotyczy to także tworzenia wątku przez połączony komputer.
Zmiana trybu rodzica nie modyfikuje istniejących dzieci.
Szczegóły: [protocol.md](protocol.md#modele-effort-i-steer).

UI: wywołanie `spawn_thread` na osi czasu rodzica ma kartę subagenta (`SubagentCard`) z żywym statusem, dostawcą (znak Claude/Codex) i modelem, wysiłkiem, uprawnieniami i początkiem ostatniej wiadomości dziecka (`Thread.last_message`); wątek dziecka pokazuje, kto go uruchomił (`SubagentOrigin`).

**Panel subagentów** (`features/threads/subagents`): nad kompozytorem wątku, nad panelem kolejki, pokazuje wyłącznie aktywnych agentów: pracujących lub czekających na odpowiedź/zgodę. Podsumowanie liczy tylko ich, np. „2 subagents working · 1 needs you”. Ta sama reguła obowiązuje w kompakcie. Bez aktywnych agentów panel nie jest renderowany.

Zakończeni, nieudani, przerwani i zamknięci pozostają dostępni w szczegółach rodzica pod rozwijanym „N finished”, także bez aktywnych subagentów. Rozwinięcie zapamiętuje urządzenie (domyślnie zwinięte). „Keep finished subagents in the list” (Settings → Threads, urządzenie, domyślnie Off) pozostawia ostatnie 10 minut według ostatniej aktywności w głównej liście, a starszych pod „Previous subagents” z liczbą nieudanych. Karty wywołań na osi czasu, wyszukiwanie i bezpośrednie linki nadal otwierają ich wątki. Właściciel może kontynuować zakończony wątek na jego workerze i sesji dostawcy; archiwizacja wymaga najpierw „Unarchive”.

Sekcja subagentów jest domyślnie zwinięta i zapamiętuje rozwinięcie na urządzeniu. Sidebar nie pokazuje subagentów; pytania i zgody skierowane do człowieka wyróżniają rodzica i pozostają w panelu nad kompozytorem. Wątki boczne użytkownika są odróżniane przez istniejące `spawned_by_agent = false`. Wejście panelu kompozytora korzysta z `t-rise` / `--duration-fast`, wyjście panelu i wierszy z accordionu / `--duration-quick`; reduced motion jest natychmiastowe. Nakładka kompozytora chroni pozycję czytanego wiersza podczas tych zmian. Rozwinięty panel ma wiersz na aktywnego subagenta: stan (working / waiting for an answer), tytuł, dostawca + model, początek ostatniej wiadomości. Wiersz prowadzi do wątku bocznego. Dane pochodzą z żywego indeksu wątków (overview), bez osobnych zapytań.

Mobile ma ten sam panel w zasobniku nad kompozytorem (te same reguły `subagentsOf` /
`subagentSummary`), widoczny także podczas pisania; czytanej historii nie przesuwa.
`subagentsExpanded` i `finishedSubagentsExpanded` są preferencjami urządzenia, domyślnie Off.
Grupowanie aktywnych, ostatnich 10 minut i starszych zakończonych jest wspólne z webem
(`@canopy/domain/subagents`); szczegóły układu i ruchu: [mobile.md](mobile.md).

### Role projektu

Domyślne ustawienie właściciela wyłącza role. Dla każdego projektu można je odziedziczyć,
włączyć role albo je wyłączyć. Gdy role są wyłączone, `spawn_thread` nadal przyjmuje
zwykłe zadania i doraźne instrukcje. Ustawienie dotyczy nowych odwołań do ról.
Wątki uruchomione wcześniej korzystają z zapisanego zestawu instrukcji.

Gateway przechowuje definicje w bazie projektu. Wszystkie jego workery i worktree
korzystają z tych samych ról. Role można tworzyć w ustawieniach projektu lub importować z Markdown.
Przy pierwszym dostępie po aktualizacji gateway pobiera dotychczasowe pliki
`.agents/agents/<slug>.md` i `.agents/agents/<slug>/agent.md` z zarejestrowanych
workspace’ów i worktree. Gdy worker potwierdzi brak katalogu worktree, gateway kończy jego sprawdzanie bez ostrzeżenia. Katalog niedostępnego workera może przejąć przy kolejnym dostępie
po jego ponownym połączeniu lub aktualizacji. Oryginalne pliki pozostają na dysku.
Gdy różne definicje mają ten sam identyfikator, gateway zachowuje wcześniej zapisaną
wersję i wskazuje plik, który można zaimportować pod innym identyfikatorem.

Nagłówek YAML opisuje jej zastosowanie i ustawienia uruchomienia, a treść
Markdown zawiera instrukcje dla wykonawcy. Tak wygląda definicja reviewera.

```markdown
---
name: code-reviewer
description: Review changes for regressions and missing tests.
mainAgent: true
subagent: true
---

Read the diff and follow the changed code to its callers. For each finding,
give the file, line and user-visible impact.
```

`mainAgent` udostępnia rolę przy zakładaniu wątku. `subagent` pozwala
głównemu agentowi zlecić jej zadanie. Na przykład
`spawn_thread({role: "code-reviewer", prompt: "Review the retry change"})`
przekazuje instrukcje reviewera do wątku bocznego. Oznaczenie roli przez `@`
w treści wiadomości wskazuje głównemu agentowi wykonawcę do delegacji. Użytkownik
może w jednym zadaniu wskazać kilka ról. Każdy uruchomiony subagent pojawia się
w drzewie, a wynik wraca zwykłą drogą powiadomień szyny.

Pola `model` i `effort` określają wartości domyślne. Poniższe ustawienia
przypisują rolę do modelu Sonnet w natywnej instancji Claude.

```yaml
canopy:
  provider: CLAUDE:native
model: sonnet
effort: medium
```

`list_agents` zwraca w `project_roles` identyfikator, nazwę, opis zastosowania
i domyślne ustawienia subagenta. Pełne instrukcje dostaje nowy wątek.
Przy modelu bez przypisanego providera gateway najpierw szuka go w bieżącym
profilu. Jeżeli go tam nie ma, może wybrać jedyny zgodny profil workera.
Przy kilku dopasowaniach trzeba wskazać instancję.

Import zachowuje nagłówek pluginu. W Claude pola `tools` i `disallowedTools`
ograniczają narzędzia dostępne w sesji, a `skills` wskazuje skille,
których treść worker dołącza do instrukcji. Wymagany skill musi być dostępny
dla wybranej instancji. Brak skilla lub wybór harnessu bez obsługi tych wymagań
kończy uruchomienie błędem. Pola polityki nie przyznają uprawnień poza ustawieniami
wątku i grantami właściciela. Jawna lista dozwolonych narzędzi Claude obejmuje
narzędzia wbudowane. Rola z taką listą nie może wywołać narzędzia MCP
`ask_advisor`. Automatyczne przeglądy nadal wynikają z ustawień doradcy
wybranych przez właściciela. [Doradca wątku](threads.md#doradca-wątku)

Przy utworzeniu wątku gateway pobiera rolę z projektu, sprawdza możliwości wybranego
workera i utrwala identyfikator, instrukcje oraz ograniczenia roli.
Edycja roli w projekcie dotyczy kolejnych uruchomień. Wznowienie
i kontynuacja po usunięciu worktree korzystają z zapisanej definicji.

Użytkownik może rozpocząć wątek z rolą na połączonym komputerze, którego
gateway obsługuje role. Jeśli oba gatewaye udostępniają konfigurację, definicje ról wspólnego projektu
synchronizują się między nimi. Użytkownik może również forkować własny wątek z zachowaniem
utrwalonej roli. Delegacja przez `spawn_thread.role` uruchamia nową sesję
na komputerze rodzica. Gateway odrzuca połączenie nazwanej roli z natywnym
forkiem oraz transfer istniejącego wątku z rolą do innego gatewaya.

### Subagenci dowolnego dostawcy

Subagent może działać na **dowolnej instancji dostawcy + modelu + wysiłku**, które użytkownik mógłby wybrać dla nowego wątku w tym workspace: Claude → Codex, Codex → Claude, Claude → Claude, Codex → Codex (także inna instancja tego samego harnessu, np. `codex/cliproxyapi` z `codex/native`).

- `spawn_thread.provider`: `"<harness>/<instancja>"` jak w `list_agents` (`claude/native`, `codex:cliproxyapi` też), sam harness (`"claude"`: instancja wywołującego, gdy to ten sam harness, inaczej `native`, inaczej pierwsza dostępna) albo samo id instancji (gdy jednoznaczne; przy obu harnessach wygrywa własny).
- Bez `provider` (albo z własną instancją): jak dotąd, kopia wywołującego — jego model i wysiłek, chyba że wywołanie podaje inne.
- Inna instancja: musi być włączona na workerze wątku i zgłoszona jako dostępna (harness zainstalowany, instancja zastosowana i dostępna — te same warunki co przy `CreateThread`); model domyślnie domyślny instancji, wysiłek domyślnie domyślny modelu.
- Model musi być w katalogu instancji (z modelami ukrytymi i własnymi z pickerów; alias też), wysiłek wśród wysiłków modelu; model bez wysiłków dostaje pusty. Bez katalogu, z niepełnym albo pustym gateway nie ocenia (worker ma ostatnie słowo). Przed pierwszym raportem workera tylko własna instancja.
- Czysta funkcja `resolveSpawnTarget` (`packages/domain/src/agent-bus/agents.ts`) dla `spawn_thread` i `agentCatalog` dla `list_agents`; gateway podaje instancje workera z katalogami pickerów (`#spawnInstances`). Wynik trafia do `threads.provider` / `provider_profile_id` / `settings` nowego wątku.
- Kolejność: najpierw reguły szyny (`authorizeBusCall`: poziom, limity, uprawnienia, fork), potem problem z dostawcą/modelem — wątek boczny słyszy, że nie może tworzyć wątków, a nie że model jest zły.
- **Fork** zachowuje dostawcę i instancję (historia żyje w katalogu domowym instancji).
- **Uprawnienia** bez zmian: subagent nigdy szerzej niż tryb tury wywołującego; poziomy, limity i przeskoki też.
- Sterowanie (`send_message` `steer`/`queue`) działa niezależnie od dostawcy dziecka: steer z wątku Codexa trafia do tury Claude (strumień wejścia) i odwrotnie (`turn/steer`) — sprawdzone w `agent-bus-cross.test.ts`.

### Uruchamianie samodzielnych wątków

`start_thread({ title, prompt, project?, worker?, workspace?, … })` tworzy wątek
główny w katalogu skonfigurowanym przez właściciela. Projekt i worker można podać
po nazwie lub po ID, a workspace po etykiecie, ścieżce lub ID. Na przykład
`project: "itsol-github"` wystarczy, gdy projekt wskazuje jedno miejsce uruchomienia.
Przy kilku pasujących miejscach pierwszeństwo ma bieżący workspace, a bez wskazania
workera gateway może wybrać jedyny pasujący workspace online. Pozostałe niejednoznaczne
wybory zwracają listę pasujących miejsc wraz z ID. Sam worker wybiera **No project**.
Bez selektorów gateway wybiera bieżący workspace, o ile wciąż można go użyć.

`list_agents({ project?, worker? })` zwraca projekty, workery i workspace’y właściciela,
w tym dostępne cele na połączonych komputerach. Podanie workera zawęża katalog
dostawców i modeli do niego. Agent może ustawić dostawcę, model, wysiłek i prędkość
tak jak dla wątku bocznego. Na innym workerze bez jawnego wyboru gateway preferuje
dostępną instancję wywołującego, a model bierze z domyślnych ustawień instancji docelowej.

Narzędzie jest dostępne w wątkach głównych. Wywołania z sandbox profile lub
ograniczonej grupy odbiorców są odrzucane. Uprawnienia nowej tury mają ten sam sufit
co przy delegacji do wątku bocznego. Użytkownik odpowiada na pytania nowego wątku.
`workspace_mode` korzysta z ustawień miejsca docelowego albo jawnie wybiera jego
checkout lub nowy worktree. Worktree tworzony przez agenta korzysta z lokalnego
commita bazowego i checkoutu bez hooków oraz filtrów. `read_only` pozwala użyć checkoutu.

Pierwsza tura zachowuje pochodzenie, licznik `hops` i powiązanie z wywołaniem.
Narzędzie zwraca ID wątku, tury i miejsca uruchomienia. Domyślnie początkowa tura
wysyła raport zwrotny. Agent może kontynuować pracę przez `send_message`.
Ponowne dostarczenie tego samego wywołania odczytuje
zapisany wynik. `spawn_thread` obsługuje delegację w drzewie i fork historii.

Gdy agent ma inne zadania, wykonuje je do czasu otrzymania raportu. Gdy potrzebuje
wyniku, może poczekać przez `wait_threads` (domyślnie 120 s, maksymalnie 300 s)
i ponowić oczekiwanie po upływie limitu. Działa to także przy `notify: false`
i w kolejnych turach samodzielnego wątku. Instrukcje workera zalecają używać
`get_thread`, `read_thread` i `list_threads` do konkretnych odczytów i diagnozy.

Powiązanie pierwszej tury z zakończonym wywołaniem `start_thread` służy do grupowania
według źródła, [wspólnej archiwizacji](threads.md#archiwizacja-i-przywracanie-powiązanych-wątków)
i sprawdzenia, czy wywołujący może czekać na wynik. Gateway sprawdza właściciela,
grupę odbiorców, ID wątku i ID tury docelowej. Czekać może bezpośredni zleceniodawca,
również po [odłączeniu wątku](threads.md#odłączanie-wątku) przez właściciela.
Samo wysłanie wiadomości do innego drzewa nie daje tej możliwości. Na osobnym
połączonym komputerze powiązanie służy wyłącznie do pokazania źródła.

#### Etap planu na tymczasowym workerze

`list_agents({})` zwraca w `worker_pools` pule dostępne dla bieżącej tury i projektu.
Właściciel włącza [pulę](worker-pools.md) i automatyzację (`allowAutomation`),
dopuszcza projekt oraz zezwala na zlecenia agentów (`automation.allowAgents`).
Pule bez sekcji `automation` zachowują dotychczasowe zasady dla agentów i kopiują
wyłącznie zatwierdzone pliki. Ustawienie zgód botów nie wpływa na agentów.
Gateway nie pyta o osobną zgodę na każde zlecenie agenta.

Wpis zawiera ID, nazwę, dostawcę, instancję, źródło (`source`), listę gałęzi
(`branches`), tryb zgód botów (`bot_approval`), stawkę godzinową i czas życia.
`max_task_usd` obejmuje szacowany koszt dzierżawy wraz ze wznowieniami.
`monthly_usd` to wspólny budżet puli. Zero oznacza brak danego limitu.
Dla płatnej puli z jawną zgodą na zlecenia agentów limit zadania musi pokryć
pełny czas pracy. Każde wznowienie wymaga zapasu na kolejny pełny okres.
Agent nie dostaje identyfikatora zgody, adresu repozytorium ani listy dzierżaw.

Przykład dla puli o ID `build`. Użytkownik zleca sprawdzenie ostatniego commita.
Agent zapisuje etap planu przez `update_tasks`, wywołuje
`start_thread({ pool_id: "build", title: "Check the build", prompt: "Run the build and report any failures." })`
i odbiera raport pierwszej tury. Sam wpis na liście zadań niczego nie uruchamia.
Na samodzielny wątek w puli zleceniodawca może też poczekać przez `wait_threads`.
Lokalny `spawn_thread` zachowuje wspólnego workera i workspace z rodzicem.

Gateway przyjmuje wywołanie z prywatnego wątku głównego w zwykłym katalogu
projektu na stałym workerze. Wymaga uprawnień do zapisu, aktywnej tury
z bezpośrednią wiadomością właściciela albo pobudki tego samego wątku z
`schedule_wakeup` lub `schedule_recurring` ustawionej podczas takiej tury.
Edycja harmonogramu odbiera to uprawnienie. Harmonogramy z UI i od botów
mają wspólne oznaczenie autora, więc nie dają tego uprawnienia. Gateway wyklucza
też wątki zlecone przez boty, zdalnych rodziców, osobne worktree, profile
sandboxa i tury z dołączonymi wiadomościami innych agentów. Zlecenia nie przechodzą
przez połączone komputery. Wątek na tymczasowym workerze nie może zamówić kolejnego.

Przy `pool_id` pomiń pozostałe parametry miejsca, modelu i uprawnień, w tym
`base_ref` i `permission_mode`. Profil pochodzi z puli. Gateway stosuje
ograniczenia uprawnień wątku źródłowego i workera docelowego.

- `source: "copy"` kopiuje pliki z `HEAD` bieżącego checkoutu.
- `source: "ssh"` korzysta z [zapisanej konfiguracji SSH projektu](worker-pool-transfer.md#klonowanie-gałęzi-przez-ssh).
  Tylko w tym trybie można dodać np. `git_branch: "release/next"`.
  Nazwa musi dokładnie odpowiadać jednej z dozwolonych gałęzi. Po pominięciu
  parametru gateway sprawdza, czy na liście jest gałąź zapisana w projekcie.

W obu trybach lokalne zmiany i pliki nieśledzone zostają u źródła. Gateway
sprawdza uprawnienia przed przygotowaniem źródła i ponownie przy zapisie
zlecenia z ID wywołania. Na workera czeka poza transakcją. Przy tworzeniu
wątku ponownie sprawdza pochodzenie tury, zgodę i dzierżawę. Odmowa lub upływ
czasu nie przenosi zadania na innego workera. W planie uwzględnij sposób
odebrania zmian, np. poprawkę w raporcie. Raport nie scala zmian z katalogiem źródłowym.

### Wiadomości między dowolnymi wątkami

Agent może napisać do **dowolnego wątku tego samego właściciela**, jak człowiek: w innym drzewie, projekcie, na innym workerze.

- `send_message`, `get_thread`, `read_thread`: cel = dowolny wątek właściciela (nie tylko drzewo). Wątki innych właścicieli są nieodróżnialne od nieistniejących (`thread <id> not found`).
- Znalezienie celu: `list_threads` z `scope: "all"` (wszystkie niezarchiwizowane wątki właściciela, najnowsza aktywność najpierw; `query` dopasowuje tytuł rozmyto jak `SearchThreads`, `limit` do 50; każdy z `project`, `worker`, `provider`), albo wątek wspomniany przez użytkownika (`#`).
- Poza drzewem `wait_threads` obejmuje tylko wątki, które wywołujący sam uruchomił za pomocą `start_thread` na tym samym gatewayu. **Sterowanie** (`interrupt_thread`, `close_thread`, `answer_interaction`, harmonogramy innych) pozostaje ograniczone do potomków.
- **Przeskoki** działają między drzewami: tura celu ma `hops` wywołującego + 1, odpowiedź (`notify`, domyślnie włączone) + 1 dalej; limit zatrzymuje dwa agenty piszące do siebie w kółko.
- Wiadomość zawiera czas wysłania UTC, np. `[canopy] Message from the thread "<tytuł>" (thread_id: …), sent at 2026-11-07T10:15:00.000Z:`. Jeśli czekała podczas pracy odbiorcy, notatka dodaje `queued while your previous turn was running`; dotyczy to też fallbacku steera. Czas bezwzględny pozostaje prawdziwy niezależnie od długości kolejki i restartu. Poza drzewem pozostaje dopisek `an agent outside your thread tree; your final message of this turn is reported back to it` (część o odpowiedzi tylko z `notify`).
- Worker mówi tylko za swoje wątki: wywołanie szyny z `thread_id` wątku innego workera jest odrzucane (`thread … not found`), bo wiadomość może teraz dotrzeć na inny worker.

**Oznaczenie nadawcy** (UI): tura od agenta (`source_kind` `task` / `message` / `report`) i steer agenta mają `sender` (`AgentSender`: wątek nadawcy, tytuł, dostawca, instancja, model i poziom rozumowania tury nadawcy, projekt, worker; widok `turn_sources` z migracji `0023` i zapytanie steerów). Pierwsze zadanie lub wiadomość otwierająca wątek od agenta albo bota oraz steer mają osobny link do nadawcy i rozwijany podgląd pierwszej linii, także dla krótkiej treści. Po rozwinięciu widać pełną wiadomość w Markdown, załączniki i dostępne metadane nadawcy. Dla raportu ustawienia pochodzą z tury, której wynik otrzymał rodzic. Web i Desktop odczytują nazwę modelu z katalogu workera i profilu nadawcy tak jak w selektorze modelu. Jeśli tura nie podaje poziomu rozumowania, podpis go pomija. W kolejnych turach od agenta linia nadawcy stoi nad dymkiem, który zwija się, gdy tekst zajmuje więcej niż jedną linię. W web/desktop Enter lub Spacja przełącza rozwinięcie, stan zapamiętuje wiersz wirtualnej listy, a wyszukiwanie w przeglądarce może odsłonić dopasowanie przez `beforematch`.

**Karta wysłanej wiadomości** (oś czasu nadawcy, `MessageDeliveryCard`): wątek docelowy (tytuł, projekt i worker, gdy inne), dostarczenie (`Queued as its next turn` / `Steered into its running turn`) i żywy status tury docelowej. Dane: `ThreadSnapshot.bus_deliveries` i `ThreadUpdate.bus_delivery` (`BusDelivery`: `call_id`, wątek i tura docelowa, `delivery`, `status`; `steering`, dopóki steer nie wszedł). Gateway publikuje je wątkowi nadawcy przy każdej zmianie tury z `agent_call_id` i każdego steera agenta.

Na żywo: `tests/integration/platform-subagents.live.test.ts` — Codex (`gpt-6.1-sol`) i Claude na prośbę „użyj subagenta” wołają `spawn_thread`, dziecko jest wątkiem bocznym widocznym w UI API, jego wynik wraca do rodzica; brak natywnych narzędzi subagentów.

#### Pliki między wątkami

Agent zapisuje wynik w swoim katalogu roboczym i podaje ścieżki w kolejności
odbioru. Tak wygląda wywołanie `send_message` z patchem i raportem.

```json
{
  "thread_id": "018ef040-c102-7429-9602-836ffaeecc47",
  "prompt": "Apply the patch and verify the results against the report.",
  "files": ["changes.patch", "results.json"]
}
```

Pliki mogą trafić na innego workera tego samego gatewaya. Gateway sprawdza
właściciela i zakres rozmowy przed eksportem oraz przy zapisie. Wysyłka do bota
lub do wątku na innym gatewayu kończy się odmową całej wiadomości.
Bot zlecający ma własną ścieżkę `message_delegating_bot.attachment_paths`.

Worker eksportuje tylko wskazane zwykłe pliki z katalogu roboczego wątku.
Przy każdym wysłaniu gateway odczytuje [limity załączników właściciela](ui-api.md#załączniki).
Domyślnie można wysłać 10 plików po maksymalnie 40 MiB, łącznie do 100 MiB
na wiadomość. Suma obejmuje rozmiary po normalizacji. Pliki nie zużywają
budżetu publikacji obrazów i filmów w turze. Starszy worker nadawcy
[obsługuje eksport do 20 MiB na plik](protocol.md#trwałe-odpowiedzi-obrazami).

Gateway sprawdza SHA-256 i stosuje zasady zwykłych załączników, w tym odrzucanie programów
i normalizację zdjęć. W jednej transakcji zapisuje komplet załączników,
powiązanie z turą lub steerem i wynik z `attachment_count`. Ponowienie tego
samego wywołania zwraca zapisany wynik. Worker odbiorcy pobiera pliki przed
przekazaniem wiadomości dostawcy. W tekście agent dostaje ścieżki na swojej
maszynie. Treść patcha nie zajmuje miejsca w wiadomości.

Tylko worker może dostarczyć wiadomość z plikami. Odczyt tekstu przez
`get_thread`, `read_thread` lub `wait_threads` oraz raport o identycznej treści
nie wycofują takiej wiadomości. Gdy steer nie wejdzie do tury, załączniki
przechodzą z wiadomością do kolejki.

### Asynchroniczność

Podczas [pauzy po odmowie dostawcy](execution.md#pauza-po-odrzuceniu-prośby)
gateway zapisuje raport w kolejce `agent_bus`. Właściciel może go przeczytać
przed wznowieniem. Raport dołączony do nowej wiadomości właściciela nie uruchamia
dodatkowej tury.

- `send_message` bez `delivery`: do rodzica/przodka lub potomka z trwającą turą — steer; do bezczynnego celu, rodzeństwa lub innego drzewa — kolejka. Jawne `delivery: "queue"` zachowuje kolejkę; jawne `"steer"` próbuje wejść do aktywnej tury niezależnie od relacji. Odmowa albo koniec tury zachowuje istniejący fallback kolejki. Doprecyzowanie nie jest tracone, jeśli nie zdąży wejść do tury.
- Gdy lokalny odbiorca jest w `wait_threads` na nadawcę, wiadomość bez plików wraca przez wynik oczekiwania, bez dodatkowego steera. Do czasu odbioru jest trwałą turą oczekującą za trwającą turą rodzica. Przerwane lub wygasłe oczekiwanie pozostawia ją w kolejce do zwykłego dostarczenia. Oczekiwanie na dziecko połączonego komputera odpytuje jego podsumowanie i nie odbiera wiadomości tą ścieżką ([połączone komputery](linked-computers.md)).
- Raport zakończenia także pozostaje `pending`, gdy rodzic ma aktywne oczekiwanie na ten wątek. Oczekiwanie odbiera go przez podsumowanie; po wygaśnięciu lub przerwaniu oczekiwania zwykłe dostarczenie wznawia `sweep`.
- `spawn_thread` i `send_message` nie blokują. Wynik przychodzi jako **powiadomienie** (`notify`, domyślnie włączone): po zakończeniu wskazanej tury docelowej gateway wstrzykuje raport do trwającej tury wywołującego jako steer platformy z oznaczeniem nadawcy (wątku docelowego). Korzysta ze ścieżki `SteerTurn` i fallbacku notatek platformy opisanej w [execution.md](execution.md#pobudka-agent-dowiaduje-się-o-każdym-końcu-zadania). Bez trwającej tury albo gdy steer nie wejdzie (odmowa dostawcy, tura skończyła się wcześniej), powstaje tura `trigger = agent_bus`. Raport zawiera status i ostatnią wiadomość **tej tury docelowej**, a nie późniejszej tury tego wątku. Przeskoki pozostają takie same: `hops` wywołania + 1 (zarówno steer, jak i jego fallback).
- `wait_threads` pozwala czekać na wynik przez ograniczony czas i ponowić oczekiwanie. Może zwrócić wynik wcześniej, gdy wątek czeka na odpowiedź rodzica albo wysłał do wywołującego wiadomość tekstową bez plików. `messages` zawiera `call_id`, `thread_id` nadawcy, jego `turn_id`, `text` i `sent_at`. Pole `done` nadal mówi o zakończeniu pracy według `any`/`all`, więc sam komunikat może dać `done: false`. Reguła wiadomości działa przy lokalnym oczekiwaniu zarówno w drzewie, jak i dla samodzielnych wątków uruchomionych przez wywołującego.

#### Kiedy wynik został już odebrany

Zapis pomyślnego wywołania odczytu zużywa niedostarczone powiadomienia **tego samego wywołującego i dokładnie odczytanej tury docelowej**. Samo sprawdzenie aktywnego wątku nie wystarcza. Stany końcowe to `completed`, `interrupted`, `failed`, `cancelled`.

1. `get_thread`: zwrócone `last_turn.turn_id` wskazuje zakończoną turę, a `last_message` zawiera jej wynik (skrót do 4000 znaków; pusty tekst, gdy tura nie miała wiadomości). Przy skróceniu wyniku agent przekazuje `last_message_cursor` do `read_thread` jako `message_cursor` z tym samym `thread_id`. Nowa tura w toku nie zmienia przypisania wyniku do `last_turn`. Status powiadomienia: `consumed_by_read`.
2. `wait_threads`: ta sama reguła dla każdego faktycznie zwróconego podsumowania, także przy `any`, timeout lub `done: false`. Nie zużywa raportu aktywnej tury tylko dlatego, że wątek czeka na rodzica. Status: `consumed_by_wait`.
3. `read_thread`, oba widoki (`messages`, `items`): zwrócona strona musi zawierać ostatni item `agent_message` zakończonej tury docelowej, czyli jej wynik lub jego skrót. Strona ze starszą wiadomością, samymi narzędziami, z zakresem `after_seq` za wynikiem lub pustym zakresem nie wystarcza. Tury bez wiadomości można odebrać przez podsumowanie. Status: `consumed_by_read`.
4. `interrupt_thread` i `close_thread`: zanim gateway przerwie cel, wygasza oczekujące raporty wywołującego o tym celu jako `superseded`, także gdy cel jeszcze działa. `list_threads` ani odczyt przez UI nie zużywa raportów.

Zużycie obejmuje `pending`, steer jeszcze bez potwierdzonego wejścia do transkryptu (`steering`) oraz raport już zapisany jako tura oczekująca, jeśli nie wysłano jeszcze jej `StartTurn`. Taka tura jest anulowana. Raz dostarczonego wejścia nie da się wycofać: raport, który już wszedł do tury, pozostaje w jej historii. Komenda steera wysłana przed odczytem może jeszcze dotrzeć, lecz jej spóźniona odmowa lub upuszczenie nie tworzy dodatkowej tury.

Panel kolejki nad kompozytorem pokazuje wyłącznie wiadomości użytkownika (`trigger = user`, bez źródła platformowego). Oczekujące raporty, ich fallbacki i inne wejścia platformy nie są w nim wiadomościami do edycji lub wysłania. Dostarczony raport ma nadawcę w historii wątku.

#### Jawne wiadomości agentów

Migracja `0095_bus_message_consumption` dodaje niezależne `agent_bus_calls.message_consumed`. `notify_status` nadal opisuje raport zwrotny z tury odbiorcy; po wycofaniu wejścia oczekujący raport zwrotny zostaje anulowany.

1. `wait_threads` zwraca i zużywa oczekujące wiadomości adresowane do wywołującego od faktycznie oczekiwanych wątków: `consumed_by_wait`.
2. `get_thread` zwraca takie wiadomości od wskazanego wątku w `messages` obok podsumowania, także gdy nadawca jeszcze pracuje: `consumed_by_read`. Sam status bez zwróconej treści niczego nie zużywa.
3. `read_thread` zwraca w `messages` tylko wiadomości pokryte stroną: itemem wywołania `send_message` (`items`) albo wiadomością agenta tej samej tury o dokładnie tej treści (`messages`/`items`). Pusta lub wcześniejsza strona niczego nie zużywa. Pełna treść w `messages` usuwa niejednoznaczność skróconego itemu.
4. Poza drzewem tylko `wait_threads` odbiera w ten sposób wiadomości od samodzielnego wątku uruchomionego przez adresata. `get_thread` i `read_thread` zachowują tam kolejkę wiadomości. `list_threads` i odczyty UI niczego nie zużywają. Tylko adresat może odebrać wiadomość wysłaną do niego.

Snapshot odczytu, anulowanie nierozpoczętej tury lub steera i zapis wyniku narzędzia są jedną transakcją pod blokadą wiersza odbiorcy. Dostarczenie, tworzenie outboxa steera i fallback używają tej samej blokady. Tura z `StartTurn` już w outboxie oraz steer z potwierdzonym itemem `user_message` pozostają w historii. Spóźnione potwierdzenie lub odmowa wycofanego steera nie odtwarza kolejki. Zapisany wynik narzędzia przeżywa restart i jest zwracany przy ponowieniu `call_id`.

**Deduplikacja z raportem:** dokładnie ten sam tekst jawnej wiadomości do rodzica i końcowej wiadomości tej samej tury dziecka jest dostarczany raz. Gdy jawna wiadomość została już odebrana lub weszła do tury, raport jest `superseded`. Jeśli nadal czeka, jest wycofywana jako `deduplicated`, a odbiorca dostaje raport zakończenia. Przy niepowodzeniu gateway porównuje jawną wiadomość z pełną treścią raportu błędu. Wcześniejsza wiadomość powtarzająca wyłącznie częściową odpowiedź nie wygasza raportu o błędzie. Inny tekst albo inna tura pozostają osobnymi informacjami.

### Pytania platformy: ask_user i get_answers

Osobna definicja `packages/domain/src/agent-bus/questions.ts` jest źródłem schematów i opisów obu harnessów (Claude `mcp__canopy__ask_user`, Codex dynamiczne `ask_user`). `questions` zawiera 1–4 pytania: unikalne `id`, krótki `header` (do 32 znaków), `question`, `kind` (`single_choice`, `multiple_choice`, `text`), opcjonalne `options` (1–9, `label` i opcjonalne `description`) oraz `recommended` (etykieta jednej opcji). Rekomendacja nie zaznacza opcji za użytkownika. Własny tekst jest dozwolony przy każdym rodzaju pytania.

Gdy pracę zleca bot, opis narzędzia zaleca `wait=false` także dla pytań
koniecznych do dalszej pracy. Wątek może wtedy zakończyć turę i pozostawić
pytanie otwarte na czas odpowiedzi właściciela oraz osobnego zatwierdzenia
jej przekazania. Przed ponowieniem pytania wątek ma sprawdzić `get_answers`.
Nie należy tworzyć drugiej prośby, gdy pierwsza nadal czeka na odpowiedź.

`ask_user({questions, wait: false})` od razu zwraca `question_set_id` i `status: pending`. `get_answers({question_set_id, wait?})` odczytuje stan. Odpowiedź zawiera `status: answered | dismissed` i uporządkowaną listę `answers`; każdy element ma `id` i jedną z postaci:

```json
{"id":"auth","kind":"choice","labels":["OAuth"]}
{"id":"notes","kind":"text","text":"Wymagane SSO"}
{"id":"extras","kind":"skipped"}
```

To trzy osobne przykłady elementów tablicy. `dismissed` oznacza odrzucenie całego zestawu (`answers: []`); „Skip all” daje jawne `skipped` dla każdego pytania. Gateway waliduje kompletność, etykiety, jedno/wiele zaznaczeń i brak duplikatów. Rodzic używa `answer_interaction` z `answer_json: "{\"answers\":[...]}"`; użytkownik może odpowiedzieć zamiast niego. Odpowiadający, treść i pominięcia zostają w `interaction_prompt`.

Odpowiedź ma źródło `answer` w `Turn.source_kind` (widok `turn_sources`) lub `Steer.source_kind`
(powiązanie przez `interaction_requests.question_call_id`). Oś czasu podpisuje ją
„Your answer”, „Answer from ‹wątek›” (rodzic) lub „Answer from ‹bot›”.
Gdy bot odpowiedział w imieniu użytkownika, gateway przekazuje jego identyfikator
z `interaction_requests.answered_by_bot_id` w `Turn.bot_id` lub `Steer.sender.bot_id`.

W odpowiedzi typu `text` klient rozwija cytaty i numeruje pliki w kolejności wysyłanych kroków.
`ask_user` i `get_answers` zwracają z odpowiedziami zawierającymi pliki także `attachment_note`
ze ścieżkami dostępnymi na workerze. Asynchroniczny steer i wejście kolejnej tury zachowują
te same pliki. Szczegóły opisuje [protokół](protocol.md#pliki-w-odpowiedziach-na-pytania).

**Synchronicznie:** `wait: true` trzyma wywołanie najwyżej 120 s (wartość bez zmian).
Nieodpowiedziany zestaw wygasa po tym limicie, anulowaniu wywołania lub końcu
pytającej tury, także po restarcie workera. Wynik ma `status: expired`, bez odpowiedzi;
spóźniona decyzja człowieka lub rodzica zwraca `FailedPrecondition`.
Odpowiedź zapisana przed końcem tury nadal korzysta z trwałego outboxa opisanego niżej.
Pytania opcjonalne (`wait: false`) pozostają aktywne po zakończeniu tury.

**Limity transportu:** przypięty Claude Agent SDK **0.3.316** definiuje `createSdkMcpServer.timeout` jako twardy limit wall-clock, którego progress nie przedłuża. Serwer szyny ma 900000 ms (15 min), aby objąć publikację `show_images`. Worker przekazuje i egzekwuje ten sam termin dla `show_images`; pozostałe wywołania do gatewaya zachowują 330000 ms, więcej niż pojedyncze oczekiwanie `get_answers` lub `wait_threads`. W Codex **0.164.0** [`request_dynamic_tool`](https://github.com/openai/codex/blob/rust-v0.164.0/codex-rs/core/src/tools/handlers/dynamic.rs) czeka na `rx_response.or_cancel(...)` bez lokalnego timera. Nie zakładamy bezterminowości pozostałych warstw transportu.

**Asynchronicznie:** zapis odpowiedzi tworzy trwały outbox. Gdy trwa tura, gateway zapisuje `turn_steers` i komendę workera w jednej transakcji. Odmowa lub upuszczenie steera uruchamia istniejący fallback kolejki. Gdy tury już nie ma, odpowiedź zaczyna nową turę `agent_bus`. W obu przypadkach `hops` = `hops` tury pytającej + 1; odpowiedź człowieka nie zeruje tego łańcucha.

Przy zapisie odpowiedzi właściciela na `ask_user(wait: false)` lub
`request_user_input_async` gateway zapamiętuje wybór z kompozytora oraz ustawienia
ostatniej rozpoczętej tury modelu w tym wątku. Pomija wycofane tury, import i polecenia
powłoki. Wiadomość czekająca w kolejce nie liczy się jako uruchomiona tura.
Przy starcie nowej tury gateway sprawdza kolejno oba wybory dla aktywnego dostawcy
i profilu. Jeśli żaden nie pasuje, stosuje ustawienia wątku. Ta sama reguła obowiązuje
po odmowie lub upuszczeniu steera. Steer przyjęty przez działającą turę zachowuje jej model.

Migracja **0025** rozszerza `interaction_requests` o powiązanie z wywołaniem szyny, tryb oczekiwania i stan dostarczenia (`pending`, `consumed`, `delivered`, `cancelled`). Ponowione `call_id` dołącza do tego samego zestawu. Zapis odpowiedzi i rekordu osi czasu jest atomowy. Po przerwaniu/awarii tury synchronicznej również odpowiedź oznaczona jako `consumed` zostaje dostarczona w nowej turze: transport wyniku nie ma osobnego potwierdzenia, więc w tym wąskim wyścigu dopuszczamy powtórne dostarczenie zamiast utraty. Po poprawnym zakończeniu tury nie ma powtórzenia.

Weryfikacja: `questions.test.ts` domeny i UI, `tests/integration/ask-user.test.ts` (sync/async, skip, dismiss, replay, restart, fallback i rodzic), `ask-user.live.test.ts` (sync i async ze steerem w tej samej turze dla Codexa i Claude). Sekrety live pochodzą wyłącznie ze środowiska testów.

#### Przekazanie przeglądarki właścicielowi

Gdy właściciel musi osobiście wykonać krok na otwartej stronie, agent używa `ask_user` z jednym pytaniem. Pole `question` opisuje cel w jednym wierszu do 240 znaków, bez danych prywatnych.

```json
{
  "browser_handoff": true,
  "wait": false,
  "questions": [{
    "id": "browser",
    "header": "Browser",
    "kind": "single_choice",
    "question": "Sign in to the booking site and close the sign-in form.",
    "options": [{"label": "Return control"}]
  }]
}
```

W wątku może czekać jedna taka prośba. Ponowienie tego samego wywołania zachowuje kartę i jej identyfikator. Zawsze trafia ona do człowieka, również w wątku bocznym z trasą `parent`. Bot, rodzic i reguły automatyczne nie mogą jej rozstrzygnąć. Właściciel może ją anulować przez `AnswerInteraction`. Wpisanie odpowiedzi, wybranie opcji ani pominięcie pytania nie oddaje kontroli.

Agent zostawia przeglądarkę właścicielowi i może dokończyć niezależne kroki. Przejęcie wymaga potwierdzenia workera z identyfikatorem tej interakcji. Blokada dotyczy narzędzi Canopy Browser. Powłoka pozostaje dostępna, dlatego właściciel powinien korzystać wyłącznie z zaufanego workera. Po oddaniu kontroli agent znów widzi stronę. Najpierw należy zakończyć lub wyczyścić prywatne formularze.

Po przejęciu zamknięcie podglądu, rozłączenie i anulowanie pytania pozostawiają blokadę. Można wrócić przez aktywną kartę lub przejąć przeglądarkę ręcznie w podglądzie wątku. Ręczne oddanie kontroli (`manual`) nie rozstrzyga pytania. Tylko potwierdzony przez workera zwrot z karty (`state=closed`, `browserReturned=true` i zgodny `browserHandoffId`) pozwala gatewayowi zapisać odpowiedź i dostarczyć ją przez trwałą kolejkę odpowiedzi asynchronicznych.

Wznowienie zawiera identyfikatory pytania i tury, pierwotny cel oraz informację, czy właściciel oddał kontrolę. Po anulowaniu agent nie zakłada, że ma dostęp do przeglądarki. Po powrocie sprawdza aktualne polecenia i stan usługi. Sam zwrot nie potwierdza płatności ani nie upoważnia do ponowienia operacji. Po wykonaniu delegowanego zadania wątek przekazuje wynik zlecającemu botowi przez `message_delegating_bot`, jeśli narzędzie jest dostępne.

### Zatrzymanie zadania zleconego przez bota

Właściciel może wycofać zlecenie w prywatnej rozmowie z botem. Po poleceniu „Anuluj subskrypcję” wiadomość „Jednak nie anuluj” oznacza zatrzymanie tego zadania. To samo zdanie przy innym zleceniu nie wystarcza do przerwania pracy. Samo nadejście nowej wiadomości niczego nie zatrzymuje.

Bot wywołuje `cancel_delegation(thread_id, turn_id)` z parą identyfikatorów z wyniku `start_thread` lub z kolejnego `send_message` z dostarczeniem `queue` w wątku utworzonym przez tego bota. W prywatnym odczycie `read_bot_operation` turę wątku wskazuje `target_turn_id`, a `turn_id` oznacza turę bota. Gateway sprawdza dowód zlecenia, właściciela, bota, dostęp do projektu i pochodzenie wejść. Po oddaniu przeglądarki może zatrzymać turę odpowiedzi powiązaną z konkretną kartą. Kolejna niezależna tura w tym wątku pozostaje poza zleceniem.

Jednoznaczne, bezpośrednie polecenie zatrzymania nie wymaga ponownego potwierdzenia w trybach `safe`, `full_auto` i `full_access`. Przy kilku zadaniach bot powinien ustalić, które przerwać. Tryb `always` zachowuje kartę decyzji. Gateway ponownie sprawdza bieżące uprawnienia przy wykonaniu.

Gateway zamyka oczekujące prośby tej tury bez wysyłania odpowiedzi wznawiającej pracę. Wycofuje niedostarczone odpowiedzi, wyłącza kartę przekazania w rozmowie i odrzuca dalsze wywołania narzędzi tej tury. Wynik `cancelled` oznacza zamknięcie oczekującego zadania bez potrzeby przerywania pracy na workerze. Wynik `interrupt_requested` potwierdza zapis polecenia `interruptTurn` dla konkretnej tury. Dopiero zdarzenie workera potwierdza zakończenie pracy. Zatrzymanie nie cofa wykonanych operacji i nie zwalnia przejętej przeglądarki. Właściciel może oddać kontrolę ręcznie w podglądzie wątku.

## 4. Interakcje w wątkach bocznych

**Połączone komputery (etap 5).** `list_agents` pokazuje bezpośrednich partnerów z nazwami,
workspace'ami, workerami, botami i modelami. `spawn_thread` z kwalifikowanym `workspace_id`
tworzy dziecko w domu tego workera; opcjonalny `project_id` musi wskazywać ten sam dom albo
wspólny projekt. Rodzic zostaje u siebie jako jawne odwołanie. Brak zdalnego forka i wnuków;
sufit permissions, limity i `hops` są sprawdzane przed wysłaniem. `send_message` adresuje
kwalifikowany wątek lub bota (`target_kind: "bot"`). `get_thread`/`read_thread`, oczekiwanie,
odpowiedź na interakcję i sterowanie własnym dzieckiem korzystają z tego samego łącza.
Pytania `ask_user` i dostawcy wracają do rodzica z kwalifikowanymi id; raport zakończenia
wraca do źródła. Gateway domu stosuje własność i walidacje, bot źródłowy także własną politykę
zgód. Offline narzędzie od razu zwraca powód; brak capability — „needs an update”. Nie ma
kolejki dla partnera. Unlink odłącza relacje, zachowując dane wykonania. Pełny kontrakt,
idempotencja i zasady porzucania powiadomień:
[etap 5](linked-computers.md#konkretny-protokół-etapu-5).

Gdy dostawca w wątku bocznym prosi o zgodę albo zadaje pytanie ([execution.md](execution.md#6-interakcje-z-użytkownikiem)), o adresacie decyduje `threads.interaction_route`, ustawiane przy tworzeniu wątku:

| `interaction_route` | Domyślnie dla | Kto odpowiada |
|---|---|---|
| `parent` | wątków tworzonych przez agenta (`spawn_thread`) | agent wątku głównego przez `answer_interaction`; użytkownik może odpowiedzieć zamiast niego |
| `human` | wątków tworzonych przez użytkownika | użytkownik w UI |

- Dla `PERMISSION` o nazwie `ssh_shell` gateway zawsze ustawia `human`.
  Właściciel odpowiada w wątku lub w kolejce **Decisions** w aplikacji
  połączonej z domowym gatewayem wątku. Decyzja dotyczy jednej operacji.
  Zmiana trybu uprawnień tury nie zatwierdza otwartej prośby.
  Po ponownym połączeniu workera gateway nie odtwarza zgody na SSH.
- Przy `parent` gateway powiadamia rodzica: kończy jego `wait_threads` albo zaczyna w nim turę `trigger = interaction` (z `hops` tury, która zapytała, + 1).
- Odtworzenie odpowiedzi dostawcy wymaga zgodnego identyfikatora wątku i przypisania
  uwierzytelnionego workera, także po kolizji przy równoległym zapisie.
- Kto faktycznie odpowiedział, jest zapisane: `answered_by` (użytkownik) albo `answered_by_thread_id` (agent). Dokładnie jedno z nich (`interaction_requests_answered_by`).
- Zgoda bez odpowiedzi w terminie wygasa jako odmowa. Pytanie czeka.
- Automatyczna zgoda na konkretne narzędzia to nadal `permission_mode` agenta. Routing dotyczy tylko tego, co dostawca i tak zgłasza.

## 5. Harmonogram

Harmonogram jest funkcją platformy, nie dostawcy: trwały (`schedules`), widoczny w UI, przeżywa restart i wyłączenie workera.

- Gateway atomowo przejmuje dzierżawę i uruchamia zaległe harmonogramy jako tury `trigger = schedule`. Jeśli worker jest offline, tura czeka w kolejce jak każda inna.
- Scheduler przejmuje po jednym wystąpieniu bezpośrednio przed wykonaniem, do 50 na tick. Lease wynosi 180 sekund; oczekujące zadania nie tracą dzierżaw podczas przygotowania wcześniejszego workspace'u.
- Błąd przygotowania workspace'u skraca własną, nadal aktualną dzierżawę do 4 sekund od ticka; zachowuje wystąpienie do ponowienia i nie zmienia dzierżawy nowszego wykonawcy.
- Po przestoju `missed_policy` decyduje: jedna tura nadrabiająca (`run_once`, domyślnie) albo pominięcie (`skip`).
- Agent może ustawić harmonogram dla siebie albo dla swoich potomków. Harmonogram agenta zawsze ma koniec (jednorazowy, `until` albo `max_runs`) i wydłuża łańcuch przeskoków. Agent, który w kółko planuje sam siebie, zatrzyma się na limicie. Użytkownik może tworzyć harmonogramy bez końca.

### Nowy wątek przy każdym uruchomieniu

Użytkownik może wybrać `target = new_thread` zamiast domyślnego `thread`. Harmonogram zapisuje projekt,
politykę wyboru workspace, instancję dostawcy, model, opcjonalny effort, uprawnienia, opcjonalny tytuł i wiadomość.
Każde wykonane uruchomienie tworzy osobny wątek główny (`origin = schedule`) oraz pierwszą turę
`trigger = schedule`, `hops = 0`. Pusty tytuł uruchamia istniejące generowanie z pierwszej wiadomości
([thread-titles.md](thread-titles.md)); jawny tytuł pozostaje tytułem użytkownika.
Narzędzia harmonogramu agent-bus **pozostają wyłącznie dla istniejących wątków**. Nowe wątki można
planować przez UI API albo narzędzia bota `create_schedule` / `update_schedule`.

Właściciel może jawnie wybrać Full access dla każdego uruchomienia harmonogramu.
Web, desktop i mobile proszą o potwierdzenie wyboru. Edycja zachowuje zapisany tryb,
a duplikat zaczyna od Full auto i wymaga ponownego wyboru Full access. Narzędzia bota
ograniczają Full access do Full auto przy tworzeniu i aktualizacji harmonogramu.

`NewThreadSchedule.workspace_mode`: `UNSPECIFIED` rozstrzyga ustawienia worktree przy każdym
wykonaniu; `CHECKOUT` i `NEW_WORKTREE` wybierają miejsce jawnie (`base_ref` opcjonalny).
`INHERIT_PARENT` wymaga `parent_thread_id` tego samego właściciela, projektu i workspace'u oraz
placement `specific`; kopiuje miejsce istniejącego wątku, bez historii. Tworzenie nowego worktree
wymaga połączonego workera: harmonogram offline zachowuje wystąpienie i ponawia, a checkout lub
dziedziczenie istniejącego worktree zachowuje dotychczasowy outbox. Nowe rekordy podlegają tym samym
politykom deleted/archived i ochronie zmian. Szczegóły: [worktrees.md](worktrees.md).

| Polityka | Wybór workspace |
|---|---|
| `specific` | Jeden wskazany aktywny workspace projektu. Gdy worker jest offline, używany jest jego ostatni raport dostępności i aktualne włączenie instancji; wątek i tura powstają od razu, komenda utworzenia czeka w outboxie na powrót workera. |
| `any` (domyślna) | Pierwszy kwalifikujący się workspace w stabilnej kolejności UUID. |
| `least_busy` | Najmniej tur `queued` lub `running` na całym workerze; remisy rozstrzyga UUID workspace. |
| `round_robin` | Kolejny kwalifikujący się workspace po zapisanym `placement_cursor`, z zawinięciem. Kursor jest zapisany w tej samej transakcji co uruchomienie i przeżywa restart. |

Worker puli musi być online, mieć aktywny workspace projektu oraz włączoną i dostępną instancję wybranego
dostawcy i dostępny harness. Wybór odbywa się przy uruchomieniu, nie przy zapisaniu harmonogramu.
Full access wymaga również capability `full_access` z ostatniego uwierzytelnionego raportu
workera. Brak takiego workera uruchamia zwykłą politykę oczekiwania lub pomijania.
Gdy nikogo nie ma, scheduler zachowuje pierwotny termin i ponawia wybór przy kolejnych tickach (co 5 s).
Okno terminowego wykonania wynosi 2 minuty. Po jego przekroczeniu `skip` zapisuje pominięcie,
a `run_once` nadal czeka na jednego kwalifikującego się workera i nadrabia dokładnie raz; kolejne terminy
cronu liczy od chwili wykonania. `until` kończy oczekiwanie. Wyłączona lub niedostępna instancja
również wymaga oczekiwania, także przy `specific`. Jak dotąd, `skip` stosuje się też po przestoju gateway dłuższym niż 2 minuty.

Wyłączenie modułu Threads wstrzymuje harmonogramy wszystkich projektów właściciela.
Po włączeniu najbliższy termin cykliczny przypada w przyszłości, także przy `run_once`.
Pobudki jednorazowe zachowują swój pierwotny termin i politykę spóźnienia.
Harmonogramy wstrzymane ręcznie pozostają wstrzymane.

W harmonogramach nowych wątków `concurrency = skip_if_running` jest domyślne: poprzednia tura
w kolejce lub w toku albo zadanie w tle w toku powoduje pominięcie następnego terminu. `allow` pozwala
tworzyć kolejne wątki równolegle. Pominięcia nie zwiększają `runs` ani nie zużywają `max_runs`.
Nie są nadrabiane po zakończeniu poprzedniej pracy.

`schedule_runs` zapisuje każde obsłużone wystąpienie z kluczem `(schedule_id, scheduled_for)`, numerem
wykonania, wynikiem, workerem, workspace oraz odnośnikami do wątku i tury. Dzierżawa jest ponownie
sprawdzana pod blokadą wiersza; stary właściciel nie może zatwierdzić przejętego wystąpienia.
Utworzenie wątku, tury, komendy w outboxie, wpisu historii i przesunięcie harmonogramu to jedna
transakcja. Restart przed zatwierdzeniem pozwala ponowić termin, a po zatwierdzeniu odtwarza komendę
z outboxa bez tworzenia drugiego wątku. Komenda utworzenia nowego wątku ma ważność 365 dni.
Przygotowanie workspace'u, w tym RPC tworzący worktree, odbywa się przed tą transakcją,
bez blokady harmonogramu i bez zajętego połączenia SQL. Zatwierdzenie sprawdza ponownie
wersję, właściciela i termin lease, wystąpienie, współbieżność oraz dostępność wybranego
workspace'u. Pauza lub edycja podczas przygotowania uniemożliwia zapis starego wystąpienia.
Niewykorzystany worktree pozostaje w trwałym rejestrze i podlega zwykłemu cleanupowi;
utworzenie katalogu na workerze nie jest częścią transakcji PostgreSQL.
Historia UI pokazuje pięć ostatnich wystąpień, w tym pominięcia; pełna historia pozostaje w bazie.

### Edycja harmonogramu przez użytkownika

`UpdateSchedule` zastępuje konfigurację aktywnego albo wstrzymanego harmonogramu i wymaga jego
`expected_version`. Używa tej samej walidacji co tworzenie. Zmienia wiadomość, jawną nazwę, rodzaj celu,
konfigurację nowego wątku, współbieżność, termin jednorazowy lub cron ze strefą, granice i politykę
zaległości. Najbliższy termin jest liczony od nowa. Wstrzymany harmonogram pozostaje wstrzymany
(`next_run_at = NULL`); wznowienie wylicza termin z zapisanej konfiguracji.

Można przełączyć `thread` ↔ `new_thread`, także po wcześniejszych wykonaniach. Bezpośrednie
przeniesienie `thread` na **inny istniejący wątek** jest zabronione: należy utworzyć osobny harmonogram.
Historia i odnośnik do ostatniej tury pozostają, również po zmianie projektu nowego wątku. Licznik
`runs` nie zeruje się; dodatni `max_runs` oznacza łączny limit i musi przekraczać liczbę już wykonanych tur.
Zakończonego ani anulowanego zadania nie można edytować. Konflikt wersji wymaga ponownego otwarcia edytora.

Użytkownik może też edytować harmonogram agenta, w tym usunąć jego granicę końcową. Pierwotny autor
i wywołanie szyny pozostają; `last_edited_by_user_id` i `last_edited_at` zapisują ostatniego edytującego.
Tury istniejącego wątku zachowują licznik przeskoków agenta; nowy wątek zawsze zaczyna od 0.

Pierwsze przejęcie zapisuje osobno `occurrence_at`: klucz historii `(schedule_id, occurrence_at)`.
Edycja zachowuje ten klucz, zmienia termin wykonania i unieważnia lease. Stary snapshot nie może
zatwierdzić tury (sprawdzane są wersja, właściciel, termin lease i termin wykonania). Kolejny tick
przejmuje tę samą tożsamość wystąpienia z nową konfiguracją, dopiero gdy nadejdzie nowy termin.
Dotyczy to też edycji, która nie zmienia godziny. Pauza zachowuje tożsamość do wznowienia;
anulowanie świadomie zatrzymuje oczekujące wykonanie. Jeśli wykonanie zatwierdzi transakcję przed
edycją, zwiększa wersję i edytor dostaje konflikt zamiast nadpisać jego wynik.
Zapis historii, tury i wyczyszczenie `occurrence_at` są atomowe. Zakończone tury i komendy w outboxie
nie są zmieniane przez edycję. Przy przesunięciu przejętego wystąpienia `scheduled_for` historii
pozostaje jego pierwotnym kluczem, a nie nowym czasem wykonania.

## 6. Reguły dostępu i limity

Czysta funkcja `authorizeBusCall` (`packages/domain`), wywoływana przez gateway w tej samej transakcji co zapis.

- **Czekać** (`wait_threads`) można na każdy inny wątek drzewa (dzieci, rodzica, rodzeństwo) oraz na [samodzielne wątki uruchomione bezpośrednio przez wywołującego](#uruchamianie-samodzielnych-wątków) na tym samym gatewayu.
- **Pisać i czytać** (`send_message`, `get_thread`, `read_thread`) można do każdego wątku tego samego właściciela, także spoza drzewa ([Wiadomości między dowolnymi wątkami](#wiadomości-między-dowolnymi-wątkami)). Wątki innych właścicieli są nieodróżnialne od nieistniejących.
- **Sterowanie** (przerwanie, zamknięcie, odpowiadanie na interakcje, harmonogramy innych) tylko nad potomkami.
- **Limity** (domyślne, konfigurowalne): 8 wątków bocznych na wątek główny, 16 aktywnych wątków w drzewie, 10 harmonogramów na wątek, 256 przeskoków.
- **Kontekst wywołania.** Gateway korzysta z ostatniej rozpoczętej, widocznej tury
  własnego wątku workera. Starsze wywołanie z bieżącego kontekstu może pominąć ID.
  Podany identyfikator z innej tury jest odrzucany przy nowym wywołaniu. Odnowienie
  zapisanego pytania lub sekretu zachowuje kontekst pierwotnego żądania. Po
  zakończeniu tury jej tryb może już tylko zawężać domyślny tryb rodzica.
- **Licznik przeskoków (`hops`):** tura z wejścia człowieka ma 0.
  Natywna kontynuacja dziedziczy kontekst ostatniej tury uruchomionej przez platformę
  oraz oczekujących lub obsłużonych pobudek zadań w tle od tej tury. Tura
  uruchomiona przez szynę, powiadomienie, pytanie do rodzica albo harmonogram
  agenta ma `hops` przyczyny + 1. Limit 256 kroków zatrzymuje długie pętle agentów bez udziału człowieka;
  nie ogranicza liczby wiadomości użytkownika. Wiadomość z powiadomieniem
  rezerwuje krok na odpowiedź, więc pełna wymiana zwykle zużywa dwa kroki.
  Metadane zachowują pełny licznik bez dawnego przycinania do 16;
  ograniczenia schematu zastępuje migracja `0160_agent_hop_policy`.
- **Fork** wymaga tego samego dostawcy i instancji. Dziedziczy historię do ostatniej zakończonej tury.
- Zawsze w imieniu właściciela projektu.

**Wspomniane wątki.** Wzmianka `#` ([ui-api.md](ui-api.md#wzmianki)) wskazuje agentowi wątek (notatka z `thread_id`); dostęp wynika z reguły właściciela powyżej (dawny wyjątek „wspomniany = czytelny” nie jest już potrzebny, `ThreadNode.mentioned` zniknęło).

## 7. Przepływ: spawn z powiadomieniem

```mermaid
sequenceDiagram
    autonumber
    participant A as Wątek główny (model)
    participant WA as Worker
    participant GW as Gateway
    participant DB as PostgreSQL
    participant B as Wątek boczny B

    A->>WA: tool spawn_thread(title, prompt, agent)
    WA->>GW: AgentToolCall(call_id, thread, turn, item, args)
    GW->>GW: decode (Schema) + authorizeBusCall
    GW->>DB: agent_bus_calls + threads B (origin = agent, interaction_route = parent) + turns B (hops n+1) + outbox
    GW-->>WA: AgentToolResult(thread_id, turn_id)
    WA-->>A: wynik narzędzia (A pracuje dalej)
    GW->>B: CreateThread + StartTurn
    B-->>GW: prośba o zgodę (Bash)
    GW->>DB: interaction_requests (routed_to = parent)
    GW->>WA: tura w A (trigger = interaction): "B prosi o zgodę na ..."
    A->>WA: tool answer_interaction(allow)
    WA->>GW: AgentToolCall
    GW->>B: InteractionResponse
    B-->>GW: turn_finished
    GW->>WA: tura w A (trigger = agent_bus): "B zakończył: <wynik>"
```

## 8. Trwałość

- Wynik jednej tury docelowej dostaje jeden raport na wątek odbiorcy, również
  gdy `spawn_thread` i kilka przyjętych steerów wskazują tę samą turę.
  Blokada odbiorcy serializuje wybór raportu z odczytami i fallbackiem;
  pozostałe wywołania dostają `superseded`. Różne tury lub odbiorcy zachowują
  niezależne raporty. Tekst wiadomości nie jest kluczem deduplikacji.
- Jeżeli tura zakończyła się bez wiadomości, treść raportu opisuje ukończenie,
  przerwanie, anulowanie albo błąd. Przy błędzie gateway pobiera powód z tej
  tury (dla zdalnego bota ze zdarzenia odpowiedzi), usuwa dane uwierzytelniające
  i adresy URL oraz skraca opis do 1000 znaków. Obsługuje także błędy dostawcy
  zapisane w kopercie JSON. Pierwsza linia raportu podaje błąd również wtedy,
  gdy przed awarią agent wysłał komentarz lub część odpowiedzi. Tekst tury trafia
  poniżej w granicach budżetu raportu (20 000 znaków dla wątku lub przez łącze,
  80 000 dla bota obserwującego lokalny wątek). Krótkie zdarzenie w rozmowie
  bota także pokazuje przyczynę. Przy braku szczegółów raport mówi o tym wprost.
- Odczyt zużywający niewysłane wejście oznacza jego turę jako
  `cancelled`, `withdrawn = consumed`. Web i mobile chowają ją tak jak inne
  wycofane wejścia; zwykłe anulowanie pozostaje widoczne. Po zatwierdzeniu
  transakcji gateway ogłasza zmienione tury i steery wszystkim aktywnym
  klientom. Migracja `0096` naprawia wcześniejsze zużyte wejścia bez
  ukrywania tur, które weszły do workera.

- **Idempotencja:** `agent_bus_calls.id = call_id`. Ponowione `AgentToolCall` zwraca zapisany wynik, nie tworzy drugiego wątku ani harmonogramu.
- **Powiadomienia** to outbox (`notify_status`, migracja `0030`). Wybór dostarczenia blokuje wiersz wątku wywołującego i wywołania: `pending` → `steering` → `delivered` albo `pending` → `delivered` z `notified_turn_id`. Steer ma osobne, unikalne `notification_call_id` i powiązanie zwrotne `agent_bus_calls.notified_steer_id` (nie zmienia `target_turn_id` pierwotnego wywołania). Baza wymaga wskazania steera dla `steering` i steera lub tury dla `delivered`. Steer i komenda workera zapisują się w jednej transakcji. Fallback zapisuje turę, `notified_turn_id` i stan steera w jednej transakcji; powtórzony callback niczego nie tworzy. Ponowne wysłanie komendy zachowuje jej ID dla trwałej deduplikacji w dzienniku workera.
- **Restart gateway:** początkowy i okresowy `sweep` wznawia zaległe raporty zakończonych tur i fallbacki, także po awarii pomiędzy zapisem odmowy komendy a utworzeniem tury raportu. Outbox wznawia niewysłane komendy po połączeniu workera. Zużycie raportu i zapis wyniku odczytu są jedną transakcją; zużyty raport nie wraca po restarcie. Harmonogramy także żyją w bazie.
- **Restart w trakcie `wait_threads`:** niezakończone czekanie nie zużywa raportu. Po wznowieniu agent ponawia odczyt albo dostaje powiadomienie, jeśli nie odebrał wcześniej wyniku.
- **Wiadomości w oczekiwaniu:** rozpoczęte `wait_threads` ma trwały rekord `requested` z argumentami i czasem początku; `send_message` sprawdza także trwającą turę i termin oczekiwania. Dopiero zapis wyniku kończy oczekiwanie i zużywa zwrócone wiadomości. Restart nie traci wiadomości ani nie wskrzesza już odebranych wejść.

Regresje: `tests/integration/agent-bus-notify.test.ts` (skryptowany worker, dwa domyślne doprecyzowania do tej samej tury dziecka i jeden raport do pracującego albo bezczynnego rodzica, wynik podczas `ask_user`, odczyty, fallback i nowa instancja gateway na tej samej bazie), `apps/gateway/src/store/notification-observation.test.ts` (reguły odczytów), `apps/web/src/lib/features/threads/queue/queue.test.ts` (kolejka bez powiadomień) oraz opt-in `agent-bus-notify.live.test.ts` (Codex przez CLIProxyAPI: `spawn_thread` z `notify` → `wait_threads` → `close_thread`, jedna tura rodzica).

## 9. Udostępnienie narzędzi dostawcom

Regresje wiadomości: `tests/integration/agent-bus-messages.test.ts` — przerwanie i anulowanie oczekiwania, domyślny steer, kolejka i czas wysłania, fallback, odczyt pokrywający treść, deduplikacja wyniku, rodzeństwo oraz odczyt po restarcie. Opt-in `agent-bus-notify.live.test.ts` obejmuje też komunikat dziecka w trakcie pracy i ponawianie oczekiwania do końcowego wyniku.

- **Claude:** serwer MCP w procesie workera (`createSdkMcpServer`, nazwy `mcp__canopy__*`) z `timeout` większym niż maksymalne `wait_threads`.
- **Codex:** `thread/start { dynamicTools }` ze specyfikacji `agentBusToolSpecs(agentBusToolsFor(depth))`. Pole jest eksperymentalne; plan B to lokalny serwer MCP.
  - `thread/resume` i `thread/fork` nie przyjmują `dynamicTools`. Codex trzyma narzędzia z wątkiem: działają po wznowieniu w nowym procesie i w forkach (sprawdzone na żywo).
  - Skutek: wątek boczny utworzony forkiem wątku głównego widzi też narzędzia orkiestratora (`spawn_thread` itd.). Gateway i tak odrzuca je według poziomu wywołującego (`authorizeBusCall`).
  - Wywołania szyny, w tym `list_threads`, `spawn_thread` i `start_thread`, czekają na zapis i publikację `turn_started` swojej tury. Jeśli worker nie potwierdzi początku tury w ciągu 10 sekund, zwraca błąd narzędzia. Gateway nadal sprawdza, czy wywołanie dotyczy bieżącej tury.
  - Prywatny MCP `canopy_connectors` udostępnia konektory kont oraz `message_delegating_bot` we wątkach uruchomionych przez bota. Zmiana katalogu wchodzi na granicy tur przez unsubscribe/resume z historią. Szczegóły w [connectors.md](connectors.md#ograniczenia-sesji-harnessów).
- **Grok ACP:** prywatny, uwierzytelniony serwer MCP workera udostępnia ten sam schemat `show_images` co pozostałe harnessy.
- `ThreadSpec.instructions` odróżnia oglądanie przez model od publikowania dla użytkownika i zaleca reprezentatywne obrazy przed usunięciem źródeł. Stary wątek Codexa z utrwalonym katalogiem bez `show_images` wymaga nowego wątku; agent ma jawnie powiedzieć o braku narzędzia. Fork i samo resume nie odświeżają katalogu.
- Zestaw zależy od poziomu wątku (`ThreadSpec.depth`). Model wątku bocznego nie widzi `spawn_thread` ani narzędzi sterowania.
- Worker tylko przekazuje wywołania (`AgentToolCall`) do gateway i niczego nie wykonuje lokalnie.

### Treść wiadomości

`prompt` zachowuje spacje Unicode, tabulatory i zakończenia linii w argumentach narzędzia,
zapisie gateway i wejściu odbiorcy. Notatka platformy jest osobnym polem; nie zmienia
tekstu wiadomości. Codex przekazuje kompletny obiekt argumentów w `item/tool/call`,
a Claude przez serwer MCP SDK. Częściowe `input_json_delta` Claude nie są składane
przez Canopy; item korzysta z pełnego `tool_use.input` dostarczonego przez SDK.

Web i mobile pokazują pełną treść jako Markdown z zachowaniem pojedynczych nowych
linii i odstępów. Tylko zwinięty podgląd upraszcza białe znaki do jednej linii.
`Copy message` kopiuje źródłowy Markdown bez notatki platformy i bez normalizacji
białych znaków; `Quote message` otwiera komentarz do cytatu. Na mobile te akcje
są dostępne po przytrzymaniu wiadomości, także gdy jest zwinięta.

Regresja `tests/integration/agent-bus-whitespace.test.ts` obejmuje oba adaptery,
wiadomość dziecka do rodzica (kolejka i steer), zapis PostgreSQL, dostarczenie przez
gRPC oraz odtworzenie tekstu z delt przez klienta z koalescencją i serializacją JSON.

### Odczyt nagrań

Narzędzia korzystają z lokalnego FFmpeg i ffprobe na workerze. Ścieżka `path`
podlega tym samym ograniczeniom co w `view_image`. Worker sprawdza zwykły plik
do 128 MiB i na czas odczytu zapisuje jego kopię w prywatnym katalogu tymczasowym.
Dekoder akceptuje lokalne kontenery z dozwolonej listy, bez list odtwarzania i adresów sieciowych.
Worker wykonuje najwyżej dwa odczyty równocześnie, z limitem 20 s na każdy proces.
[Uprawnienia botów](bots-harness.md#obsługa-nagrań) ograniczają źródła do załączników bieżącej wiadomości.

- `media_info` odczytuje czas trwania, wymiary, średni klatkaż oraz kodeki pierwszej ścieżki obrazu i dźwięku, jeśli są dostępne.
- `listen_audio` zwraca fragment audio lub dźwięku z filmu w WAV mono 16 kHz. Domyślnie czyta do 60 s od początku.
- `view_video` zwraca klatki JPEG ze znacznikami czasu i, gdy model przyjmuje audio,
  również dźwięk. `audio: false` pomija ścieżkę dźwiękową. Domyślnie analizuje do 15 s przy 2 klatkach na sekundę.
  Parametr `fps` dopuszcza 0,1–30 klatek na sekundę, `maxEdge` 128–2000 px (domyślnie 768).
  Na odczyt przypada do 32 klatek i 4 MiB danych obrazu. Przy przekroczeniu budżetu można skrócić odcinek lub zmniejszyć rozdzielczość.

W obu narzędziach `start` i `end` podaje się w sekundach od początku nagrania.
Jeden odcinek może trwać do 60 s. Kolejne wywołania pozwalają obejrzeć inny fragment lub sprawdzić ruch z większą dokładnością.
[Adapter Codexa](codex-adapter.md#załączniki-i-obrazy) udostępnia te trzy narzędzia przez prywatny MCP wątku, również przy wznowieniu i forku. Dostęp do nagrań działa niezależnie od włączenia szyny agentów.

### view_image

Narzędzie platformy, które worker wykonuje sam (nie jest wywołaniem szyny, nie trafia do gateway ani do `agent_bus_calls`). Dostaje je każdy wątek workera, także bez szyny:

- **Claude:** `mcp__canopy__view_image` w tym samym serwerze MCP co szyna, w `allowedTools` (każdy tryb uprawnień).
- **Codex:** narzędzie dynamiczne w przestrzeni nazw `canopy` (`view_image`), bo Codex ma wbudowane narzędzie o tej nazwie. Jak szyna: tylko w `thread/start`, więc wątki utworzone przed tą zmianą go nie mają (mają natywne `view_image` Codexa). Na żywo model wywołał je przez tryb kodu (`tools.view_image(...)`).
- Argument `path`: ścieżka absolutna albo względna do `cwd` wątku. Ścieżka jest rozwiązywana (`realpath`, także dowiązania) i musi leżeć w `cwd` wątku albo w jego katalogu załączników; plik najwyżej 50 MB.
- Wynik: obraz (Claude: treść MCP `image`; Codex: `inputImage` z adresem `data:`) i linijka z wymiarami. Obraz jest obrócony według EXIF, bez metadanych, domyślnie zmniejszony do 2000 px dłuższego boku i do ~3,75 MB (PNG dla przezroczystości, inaczej JPEG; mniejsze rozmiary, aż się zmieści), więc działa dla każdego modelu niezależnie od jego limitów. Czyta PNG, JPEG, GIF (pierwsza klatka), WebP, AVIF, TIFF i HEIC. Gdy libvips odczyta nagłówek HEIC, ale brakuje mu dekodera HEVC, worker dekoduje zdjęcie do pikseli dołączonym modułem WebAssembly. Działa to także dla starszych załączników zapisanych jako plik.
- Przy `original: true` worker próbuje zachować oryginalne wymiary. Gdy obraz przekracza limit bajtów, zmniejsza go i podaje wynikowe wymiary.
- Błąd (poza katalogami, brak pliku, nie obraz) wraca do modelu jako błąd narzędzia z powodem.
- Na osi czasu: item `image` (`source = view_image`, `path`, `width`/`height` tego, co zobaczył model, `original_width`/`original_height`, przy błędzie `detail`) z podglądem (`Image.blob`) — dokładnie bajty, które dostał model.

Natywne odczyty obrazów też mają podgląd: Codex `imageView` (`source = native`) i wygenerowane obrazy (`source = generated`) — worker czyta plik i robi podgląd WebP tylko dla ukończonego elementu i tylko w zakresie wątku (`cwd` i załączniki wątku albo katalog `generated_images` konta Codex), przez sprawdzony uchwyt jak `view_image`. Odmowa, błąd lub plik spoza zakresu nie powodują odczytu: element zostaje bez podglądu. Obrazy w wynikach narzędzi (Claude `Read` na pliku obrazu, obrazy z MCP, `view_image`) są pokazywane z bajtów zwróconych przez narzędzie jako `ToolCall.images`, nigdy przez ponowne czytanie ścieżki z dysku.

## 10. Ustalenia i otwarte punkty

Ustalone (2026-11-01):

1. Odpowiadanie na interakcje jest konfigurowalne per wątek. Wątki agentów domyślnie trafiają do rodzica-agenta, a użytkownik zawsze może odpowiedzieć i pisać w każdym wątku.
2. Harmonogram dostawców jest wyłączony; zastępuje go harmonogram platformy dla obu dostawców.
3. Wiadomości do rodzeństwa są dozwolone.
4. Dwa poziomy: wątki boczne nie tworzą kolejnych.

5. Szyna nie ma narzędzi celów: cele należą do harnessu (model używa jego narzędzi), platforma je śledzi ([goals.md](goals.md)).
6. (2026-11-02) Subagent może działać na dowolnej instancji dostawcy workera; fork zachowuje instancję. `send_message` i odczyty sięgają każdego wątku właściciela; sterowanie i `wait_threads` zostają w drzewie, przeskoki liczą się między drzewami.

Otwarte:

1. Domyślne wartości limitów (patrz sekcja 6).

## 11. Pełny tekst długich wiadomości w `read_thread`

Status (2026-12-15, kod źródłowy). Agent może ponownie odczytać wiadomości użytkownika
i własne odpowiedzi przez `read_thread({})` lub z identyfikatorem swojego wątku.
We własnym wątku działa tylko widok `messages`. Widok `items` i pozostałe ograniczenia
adresowania własnego wątku pozostają bez zmian. Do odczytu innego wątku właściciela
potrzebny jest jego `thread_id`, razem z sufiksem komputera, jeśli występuje.

1. Zwykła strona zawiera podglądy do 8000 jednostek UTF-16 na pole tekstowe.
   Łączny budżet wpisów w `entries` to 64 KiB. Kolejną stronę pobiera się przez
   `after_seq` równe zwróconemu `nextSeq`, aż do pustej strony. Numery przekraczające
   zakres bezpiecznych liczb całkowitych JavaScript są tekstem dziesiętnym.
   Należy je przekazać bez konwersji na liczbę. Jeśli metadane
   pojedynczego wpisu nie mieszczą się na stronie, gateway oznacza go
   `metadata_omitted` i zachowuje podgląd tekstu wiadomości.
2. Jeśli `userMessage.text` lub `agentMessage.text` jest skrócony, wpis zawiera
   `truncated: true`, `message_cursor` i instrukcję `read_more`. Kursor wskazuje
   **początek** pełnego tekstu. Z podsumowania wątku można też użyć
   `last_message_cursor`, gdy `last_message` przekracza limit podglądu 4000 jednostek.
3. Wywołaj `read_thread({thread_id, message_cursor})`. Dla własnego wątku możesz
   pominąć `thread_id`. Pomiń `view`, `limit` i `after_seq`. Każdy wynik zawiera
   `text` (do 8192 bajtów UTF-8, bez rozcinania punktów kodowych) oraz `next_cursor`.
   Przekazuj `next_cursor` jako `message_cursor` aż do wartości `null`. Połącz pola
   `text` bez podglądu, separatorów i usuwania białych znaków.

Kursor wskazuje konkretną wersję wpisu również po restarcie gatewaya. Gateway ponownie
sprawdza uprawnienia i widoczność tury przy każdym odczycie strony tekstu, także przy
ponowieniu tego samego `call_id`. Po zmianie wpisu w trakcie generowania pobierz
świeży podgląd i zacznij od nowego kursora. Cofnięcie tury ukrywa jej wiadomości.
Dla połączonego komputera odczyt wykonuje gateway wątku, który musi obsługiwać kursory.
Odczyt własnego wątku i pobieranie stron tekstu nie zużywają wiadomości ani raportów.
Zwykły odczyt innego wątku uwzględnia tylko wpisy zwrócone na danej stronie.
Na pełne wiadomości oczekujące w `messages` gateway przeznacza osobno 640 KiB.
Jeśli część się nie zmieściła, `messages_pending` podaje ich liczbę. Pozostają
w kolejce i można je odebrać przez ponowny odczyt tego samego zakresu.
