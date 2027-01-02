# API dla UI i architektura frontendu

Status (2027-01-02, kod źródłowy). Web i Desktop udostępniają [Webhooks](webhooks.md)
pod `/connectors/webhooks`. BFF przyjmuje `POST /api/webhooks?gateway=…`
dla bieżącego gatewaya i zwraca odpowiedzi z `Cache-Control: private, no-store`.
`ManageWebhooks` w `ConnectorService` i `GatewayService` wymaga lokalnej usługi
właściciela lub sparowanego Desktopu. Nie podlega trasowaniu do innego komputera.
Akcje `list`, `create`, `update`, `delete`, `rotate`, `test` i `logs` obsługują
także subskrypcje ze zgodą MCP. Odczyty pomijają prywatną część URL i sekret.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2027-01-02, kod źródłowy). Web i Desktop oznaczają [wątki i wiadomości z MCP](external-mcp.md#wiadomości-z-mcp)
i pokazują w nich zapisane skróty.
Dostępność zależy od [wydania](release.md).

Status (2027-01-01, kod źródłowy). [Autoresearch](#autoresearch) pokazuje w historii
lokalne szkice i odtwarza stan planowania po powrocie z innego widoku.
Formularz pozwala ustawić cel zbioru, zmienić limity przed planowaniem
i sprawdzić konfigurację w osobnym oknie przed startem. W szkicu można
rozwinąć długie pytanie i wcześniejsze wiadomości niezależnie od siebie.
Dostępność zależy od [wydania](release.md).

Status (2027-01-01, kod źródłowy). Canopy Desktop udostępnia
[osobne okno rozmowy](desktop.md#okna-i-sesja) z bieżącym wątkiem lub czatem
bota. Dostępność w kanałach zależy od [wydania](release.md).

Status (2027-01-01, kod źródłowy). [Proponowane odpowiedzi](#proponowane-odpowiedzi)
wyróżniają skróty Playful mode przed wysłaniem. Po wyborze propozycji gateway
przekazuje agentowi te same wskazówki co przy ręcznym wpisaniu wiadomości.
Dostępność zależy od [wydania](release.md).

Status (2026-12-29, kod źródłowy). `UpdateThread` zapisuje [odłączenie wątku](threads.md#odłączanie-wątku)
w gatewayu. Lista i szczegóły wątku zwracają tę samą decyzję właściciela.
Dostępność zależy od [wydania](release.md).

Status (2026-12-29, kod źródłowy). [Fork od tury](threads.md#fork-od-tury-fork-from-here)
przyjmuje [wybór z kompozytora](#wybory-następnej-tury) w polu `CreateThreadRequest.fork_selection`.
Odpowiedź na pytanie asynchroniczne przekazuje go w `AnswerInteractionRequest.answer_selection`.
Dostępność zależy od [wydania](release.md).

Status (2026-12-29, kod źródłowy). [Creative](creative.md) używa strumieni
plików wątku i przypina rewizję wideo we wszystkich żądaniach odtwarzacza.
Web i Desktop używają `CreativeEdit` do edycji warstw i uruchamiania renderu.
Dostępność zależy od [wydania](release.md).

Status (2026-12-28, kod źródłowy). Gateway przekazuje w `Turn.first_item_seq`
pozycję pierwszego wpisu tury. Web i Desktop używają jej przy
[doczytywaniu pracy](timeline-folding.md#niepełne-okno-pracy).
Dostępność zależy od [wydania](release.md).

Status (2026-12-28, kod źródłowy). Web i Desktop przeszukują duże listy wątków
w palecie poleceń w tle. Długie podmenu montuje tylko część opcji, a zwinięta
karta Thread details wczytuje zawartość przy pierwszym otwarciu w danej rozmowie.
Po przełączeniu wątku synchronizacja rusza przed montażem osi rozmowy.
Przy powrocie do końca historii `VirtualFeed` może pokazać wiadomości już
po potwierdzeniu zapamiętanych wysokości. Przy śledzeniu końca rozmowy klient
dobiera wielkość partii dodatkowych wierszy do wolnego czasu przeglądarki.
Zwinięty pasek boczny odkłada uzupełnianie listy wątków i pobieranie archiwum
na zapas do ponownego otwarcia. Szczegóły w [opisie pomiarów wydajności](client-performance.md).
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-30, kod źródłowy). Web, Desktop i aplikacje na iOS i Androida mają osobny widok
[Autoresearch](#autoresearch) z planowaniem w rozmowie, szablonami, walidacją,
wyborem [uprawnień agentów](autoresearch.md#uprawnienia-agentów),
scenariuszami v2, mapą grupującą gałęzie, listą hipotez, porównaniami,
synchronizacją przyrostową i eksportem raportu partiami. Wspierają dobór agentów, podgląd ich pracy na żywo,
[równoległe próby](autoresearch.md#badanie-rozproszone), widok infrastruktury
i ponowne użycie wersji plików. Wątki badania mają osobny filtr.
Po odrzuceniu propozycji planu gateway podpowiada, o jaką poprawkę poprosić agenta.
Właściciel może [usunąć zakończony przebieg](autoresearch.md#usuwanie-badania).
Dostępność zależy od [wydania](release.md).

Status (2026-12-27, kod źródłowy). Web, Desktop i aplikacja mobilna domyślnie
włączają [Playful mode](#playful-mode). Pięć skrótów z kompozytora dodaje do
wiadomości dla agenta wskazówki o delegowaniu, analizie lub weryfikacji pracy.
Najechanie na frazę lub dotknięcie jej pokazuje treść wskazówki przed wysłaniem.
W historii kliknięcie lub dotknięcie wyróżnionej frazy otwiera podgląd
instrukcji zapisanej przez gateway przy wysyłce.
Dostępność zależy od [wydania](release.md).

Status (2026-12-26, kod źródłowy). Web i Desktop udostępniają [Explore Canopy](onboarding.md) z wyszukiwaniem po polsku i angielsku, przewodnikami i [ustawieniem wskazówek](onboarding.md#wskazówki-i-przykłady),
[Today](threads.md#przegląd-dnia), [nazwy w szynie i opcjonalny przycisk ich przełączania](#widoczność-narzędzi-i-widoków), [Review access](threads.md#sprawdzenie-dostępu-i-powrót-po-błędzie), [Use again](threads.md#ponowne-użycie-polecenia), [podpowiedzi po odpowiedzi](threads.md#kolejny-krok-po-odpowiedzi)
i uproszczoną [edycję harmonogramów zadań i przepływów](#automations). Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-26, kod źródłowy). W webie i Desktopie zgoda na polecenie
w [stałej powłoce wątku](execution.md#stała-powłoka-wątku) lub przez SSH dotyczy tylko tego wywołania.
Dostępność zależy od [wydania](release.md).

Status (2026-12-26, kod źródłowy). Web, Desktop i mobile wysyłają
[proponowane odpowiedzi](#proponowane-odpowiedzi) z ustawieniami następnej tury widocznymi w kompozytorze.
Dostępność zależy od [wydania](release.md).

Status (2026-12-23, kod źródłowy). Po zwrocie sterowania agent może
[automatycznie wznowić pracę w przeglądarce](automation-tools.md#przejęcie-przeglądarki-przez-właściciela).
W razie blokady właściciel może [zresetować przeglądarkę](#przejęcie-sterowania-przeglądarką) bez archiwizacji wątku. Dostępność zależy od [wydania](release.md).

Status (2026-12-23, kod źródłowy). Web i Desktop pokazują „Queued” do potwierdzenia startu tury przez workera.
W [odpowiedziach subagentów](agent-bus.md#wiadomości-między-dowolnymi-wątkami) pokazują nazwę modelu z listy wyboru i poziom rozumowania tury nadawcy.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-22, kod źródłowy). W webie i Desktopie wątki i czaty z botami
mają wspólny wygląd tabel Markdown i domyślnie pokazują [ikony witryn przy linkach](#ikony-witryn-w-wiadomościach).
Pobieranie ikon można wyłączyć w Appearance na danym urządzeniu.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-21, kod źródłowy). [Agent Desktop na innym komputerze](automation-tools.md#agent-desktop-na-innym-komputerze)
używa `InteractionKind.PERMISSION` z nazwą `Remote desktop access` i trasą `human`.
Pole `input.scope` ma wartość `once` lub `turn`. Karta w wątku pozwala zaakceptować
ten zakres lub odmówić. Gateway odrzuca zgodę na całą sesję.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-21, kod źródłowy). Po [przejęciu przeglądarki](#przejęcie-sterowania-przeglądarką)
web i Desktop odróżniają utratę filtrów po restarcie od blokady przez pola prywatne.
Dostępność zależy od [wydania](release.md).

Status (2026-12-21, kod źródłowy). W webie i Canopy Desktop właściciel może
[zezwolić botowi na korzystanie z Agent Browser, Agent Device lub Agent Desktop](#zgoda-na-dostęp-bota-do-przeglądarki-urządzenia-lub-pulpitu),
[śledzić jego pracę i zatrzymać odpowiedź](#aktywność-w-rozmowie) bez otwierania wątku.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). W webie i Desktopie [pasek celu](goals.md#pasek-celu-nad-kompozytorem)
zastępuje skrót pełną treścią po rozwinięciu i rozmieszcza dane o zużyciu zależnie od szerokości.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Pełny [Preview](automation-tools.md#interaktywny-preview-wątku)
w webie i Canopy Desktop korzysta z osobnego połączenia BFF z gatewayem.
Web, Desktop i mobile potwierdzają klatki przez `AckAgentPreview`.
Przy powrocie do wątku lub czatu bota proszą o aktualne źródło Mini.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). `WatchBotConversation` wskazuje w [prywatnym czacie](#aktywność-w-rozmowie)
bieżące tury zlecone przez bota, które można obserwować na potrzeby mini Preview.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). W webie i Desktopie [panel pytania](#pytania-nad-kompozytorem)
zwija się i rozwija razem z polem odpowiedzi. Dostępność zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). [Habits](#refleksja) udostępnia
przegląd zapisanych notatek z opcjonalnymi cytatami z wątków i zatwierdzanie propozycji zmian w webie,
Desktopie i aplikacji mobilnej. Dostępność zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). `Thread.started_by_bot_id` wskazuje bota, który utworzył
wątek. `SetThreadArchived` obejmuje też [samodzielne wątki uruchomione przez wątek główny](threads.md#archiwizacja-i-przywracanie-powiązanych-wątków).
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Web, Desktop i mobile pokazują działające zadania
w tle także wtedy, gdy ich początek jest poza wczytaną historią wątku. Wymaga to
obsługi po stronie klienta i gatewaya. Dostępność zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). W webie i Desktopie [załączniki w rozmowie](#szkice-i-załączniki-botów)
mają osobne akcje podglądu i pobierania, jeśli format obsługuje podgląd.
W prywatnym czacie mobilnym karta pliku udostępnia podgląd i osobną akcję
zapisu lub udostępnienia. Na wszystkich trzech klientach wiadomość do bota
pojawia się na liście już podczas zapisu szkicu.
Klienci uzgadniają rewizje pustego szkicu po wysyłce z innego urządzenia.
Gateway wskazuje [pytanie powiązane z odpowiedzią](bots.md#7-ui-czatu)
przy wznowieniu prywatnej rozmowy. W [historii wysyłek](#aktywność-w-rozmowie)
`BotMessage.messenger_post` pozwala grupować publikacje i pokazać regułę przy
wiadomości, której dotyczy.
Dostępność zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). W czacie bota w webie i Desktopie właściciel
może zezwolić na [dostęp do pulpitu](#zgoda-na-dostęp-bota-do-przeglądarki-urządzenia-lub-pulpitu) jednorazowo
albo zapisać zgodę dla tego bota i komputera. Dostępność zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). `RevealDesktopThreadFile` pozwala sparowanemu
Desktopowi [wskazać plik wątku](#pliki-wątku) na własnym workerze. Dostępność
w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Karty uprawnień wątków w czacie bota obsługują jednorazową decyzję właściciela. Web i Desktop wyjaśniają rolę projektu i sposób prowadzenia [rozmowy na żywo](#tryb-głosowy). W wątku można przygotować [szkic skilla](#skill-z-wątku). Dostępność zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). `WatchThread` w tle uwzględnia mniejsze `page_size`
przy pobieraniu ogona wątku z gatewaya lub lokalnego lustra.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-17, kod źródłowy). Web, Desktop i aplikacja mobilna pokazują autora
[odpowiedzi na pytanie](#pytania-nad-kompozytorem) także wtedy, gdy trafia ona
do trwającej tury. Dostępność zależy od [wydania](release.md).

Status (2026-12-17, kod źródłowy). [Współdzielone odczyty](#współdzielone-odczyty)
obsługują duże migawki połączonych komputerów również przed pierwszą migawką
lokalną. BFF wstrzymuje odtwarzanie danych po zapełnieniu bufora SSE.
Dostępność zależy od [wydania](release.md).

Status (2026-12-17, kod źródłowy). Web, Desktop i aplikacja mobilna pobierają na żądanie [historię przebiegów rutyny](#historia-przebiegów-rutyny) przez `ListBotRoutineRuns` i [listę wątków zleconych przez bota](#wątki-zlecone-przez-bota) przez `ListBotDelegatedThreads`. Dostępność zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). W [rozmowie z botem](bots.md#wspólna-rozmowa-i-adres-odpowiedzi) gateway uzupełnia `BotMessage.messenger_label` o dostępne nazwy nadawcy i kanału. Dostępność zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Web i Desktop pozwalają zamykać karty w Browser Preview
i po [przejęciu sterowania](#przejęcie-sterowania-przeglądarką).
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Gateway przekazuje identyfikator wątku, który uruchomił
[samodzielny wątek](threads.md#wątki-uruchomione-przez-inne-wątki).
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Gateway przekazuje pochodzenie wątku w metadanych
listy. Web, Desktop, iOS i Android używają go do grupowania w sekcji [Not started by you](threads.md#not-started-by-you).
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). W webie i Desktopie można [odpowiedzieć na pytanie w kompozytorze](#pytania-nad-kompozytorem), dodać pliki i zacytować zaznaczenie.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Gdy po decyzji właściciela bot nie może
wznowić sesji, web i Desktop potwierdzają zapis decyzji i proszą o nową
wiadomość, aby bot mógł skorzystać z historii czatu. Dotyczy to także
[łączenia konta przez OAuth](#łączenie-konta-z-rozmowy-z-botem).
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Web i Desktop pokazują [Allow physical input](automation-tools.md#grant-workera-i-uprawnienia-tury)
przy każdym workerze w **Worker access → Agent Desktop**.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-15, kod źródłowy). Web i Desktop używają `GET /api/diagnostics?resources=workers` do odczytu [zasobów workerów](diagnostics.md#zasoby-komputera-workera). `GetDiagnostics` z `worker_resources_only=true` zwraca w `DiagnosticsLink.host_resources` tylko bieżące odczyty, bez obliczania okien historii. Pierwszy komputer to lokalny gateway, kolejne to dostępne połączone komputery z pomiarami. Klient łączy lokalny identyfikator workera z identyfikatorem jego komputera. Starszy gateway może zwrócić zwykły przegląd bez nowych pól.

Status (2026-12-15, kod źródłowy). [Pliki między wątkami](agent-bus.md#pliki-między-wątkami)
podlegają tym samym limitom załączników co wiadomości właściciela.

Status (2026-12-15, kod źródłowy). W webie i Desktopie właściciel może
[przejąć sterowanie przeglądarką](#przejęcie-sterowania-przeglądarką)
z pytania w wątku, z prywatnej rozmowy z botem lub z Browser Preview
na macierzystym gatewayu. Gdy prywatne pola blokują zwrot sterowania, podgląd
pozostaje aktywny i właściciel może ponowić próbę. Po zwrocie narzędzia
Browser pozwalają agentowi czytać przefiltrowany tekst i korzystać ze
zwykłych elementów interfejsu w tej samej witrynie.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). W webie i Desktopie właściciel otwiera
**Bot actions → Manage personal vault** w prywatnej rozmowie z lokalnym botem.
Może dodawać i usuwać wpisy oraz cofać dostęp botom. Karta w rozmowie pozwala
odrzucić prośbę lub przyznać dostęp do wskazanych pól do odwołania.
Na zaufanym workerze właściciel może zezwolić botowi na
[logowanie](#logowanie-z-sejfu-osobistego) lub [wypełnianie pól](#wypełnianie-pól-z-sejfu)
z danymi do faktury lub wysyłki. Sam sprawdza i wysyła formularz.
**View history** otwiera [historię użycia sejfu](#historia-użycia-sejfu).
Dla Plausible bot może odczytać liczbę odwiedzających i odsłon jednej witryny.
Każdą płatność właściciel wykonuje u sprzedawcy i sam zgłasza jej dokonanie.
Canopy nie weryfikuje płatności w banku. Lokalny `/api/bots/[botId]/vault`
zwraca metadane (GET) i przyjmuje zmiany (POST) poza historią rozmowy.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-15, kod źródłowy). W webie i Desktopie właściciel może dokończyć
[łączenie konta z rozmowy z botem](#łączenie-konta-z-rozmowy-z-botem).
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-15, kod źródłowy). [Discord voice](#tryb-głosowy) w webie i Desktopie obsługuje połączenia utrzymywane przez gateway. Po zamknięciu ustawień można wrócić do trwającej rozmowy. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-29, kod źródłowy). W webie i Desktopie kompozytor Claude i panel
oczekującej zgody pokazują uprawnienia bez osobnego wiersza z trybem domyślnym wątku.
[Wybory następnej tury](#wybory-następnej-tury) opisują też widok podczas tworzenia wątku.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-15, kod źródłowy). W webie, Desktopie, na iOS i Androidzie
można rozpocząć rozmowę w trakcie pracy agenta Codex. [Oś wątku](timeline-folding.md)
zachowuje kolejność wypowiedzi głosowych i odpowiedzi tekstowych agenta.
Na iOS i Androidzie oś wątku pokazuje wypowiedzi
obu stron [rozmowy głosowej](#tryb-głosowy) poza sekcją pracy agenta, także po
ponownym otwarciu wątku. W wyszukiwarce wątku można przejść do własnej wypowiedzi.

Status (2026-12-15, kod źródłowy). W [Automations](#automations) historia pokazuje
stan kroków i prowadzi do odpowiedzi z konkretnej tury. Web i Desktop udostępniają
Automations w szynie nawigacji. [iOS i Android](mobile.md#automations) korzystają z tych samych przepływów. Edytor pozwala dodawać kroki bezpośrednio na grafie i [testować szkic](#testowanie-przepływu) na danych z JSON, integracji lub zapisanych scenariuszy.
Przepływy reagują na zdarzenia zgłoszeń, pull requestów i tur
w wątkach. Uruchomienia obsługuje gateway z SQLite. Dostępność w nightly,
beta i stable zależy od [wydania](release.md).

Status (2026-12-14, kod źródłowy). `WorkerAgentTool.latest` (10) przekazuje wynik sprawdzenia
wydania npm jako `CliLatest` z nazwą pakietu w `tool_id`.
Widok [aktualizacji CLI](provider-cli.md) łączy raporty dostawców z zarządzanymi
narzędziami automatyzacji. Dla tych narzędzi wysyła `InstallAgentTool` z dokładną
wersją, także w akcji zbiorczej.

Status (2026-12-14, kod źródłowy). Web i Desktop pokazują prośby o dostęp do aplikacji
w tle na macOS i okien administratora na Windows zgodnie z uprawnieniami tury.
Właściciel może włączyć [pracę przy blokadzie](automation-tools.md#locked-use-na-macos)
dla wybranego Maca i zobaczyć jej status w wątku.

Status (2026-12-14, kod źródłowy). Web i Desktop wykrywają kanał [Discord voice](bots.md#kanał-głosowy-discorda) przez `ManageDiscordAccess` bez trasy tekstowej i pozwalają wybierać autorów oraz kanały czatu po nazwie.

Status (2026-12-27, kod źródłowy). [Pule workerów](worker-pools.md) udostępniają właścicielowi `ListWorkerPools`, `SaveWorkerPoolPolicy`, `PreviewPoolWorkspace`, `RequestPoolWorker` i `ManagePoolWorker`. Kreator obsługuje tunel SSH dla automatycznych VM i wspólny Tailscale dla pozostałych trybów, podpowiedzi połączenia i zapis wyłączonej puli bez profilu lub adresu. Gateway odrzuca te operacje z połączonych komputerów. Klienci odczytują stan z bieżącej listy przydziałów. Żądanie przydziału zawiera UUID klienta, skrót z podglądu oraz dla puli z kreatora `pool_revision` z listy pul.

Obecność `WorkerPoolsSnapshot.connection_defaults` oznacza obsługę zapisu niepełnego [połączenia workera](worker-pools.md#połączenie-workera). Gateway wybiera adres HTTPS z ustawień workerów lub Network access, pomijając adresy lokalnej pętli zwrotnej. Odcisk dołącza tylko dla adresu ogłaszanego przez aktywny nasłuch. Klient zapisuje wybrane wartości w `PoolConfiguration`. Przy wyłączonej puli można pominąć parę `provider` i `profile_id` albo adres wraz z odciskiem. Gateway sprawdza każdy wskazany profil i wylicza `WorkerPool.connection_incomplete` na podstawie brakujących pól. Sprawdzenie połączenia, test workera, włączenie puli i przydział wymagają kompletnej konfiguracji. Starszy gateway wymaga obu części także przy zapisie.

Wbudowane sterowniki gatewaya zgłaszają `ec2`, `hetzner`, `daytona`, `e2b`, `kubernetes` i `proxmox` w `WorkerPoolsSnapshot.adapters`. Pole `driver` zachowuje wartość `external`. O wyborze sterownika decyduje gateway. Dla istniejącej puli sprawdza skrót szablonu z chwili zapisu, aby zachować pierwotny program i sposób usuwania zasobów.

Flaga `cloud-auto` pozwala wybrać `image=canopy:auto` dla `infrastructure=ec2` albo `hetzner`. W tym trybie wymagane są `connection_mode=tunnel`, `gateway_url=https://127.0.0.1:9443` i pusty `fingerprint`. Gateway generuje przypięcie TLS osobno dla każdej maszyny. Klient przekazuje w `settings` tylko `region` lub `location` oraz odpowiednie [poświadczenia](worker-pool-cloud.md) w `credentials`. Flagi `ec2-manual` i `hetzner-manual` umożliwiają dodatkowo wybór sieci prywatnej z programem operatora przy tworzeniu nowej puli. Edycja zachowuje tryb.

Gdy `WorkerPoolsSnapshot.adapters` zawiera `boat-fork`, kreator udostępnia [automatyczne przygotowanie Boat](worker-pool-drivers.md#boat). Tylko w puli zarządzanej przez Canopy z `driver=boat` wartość `WorkerPool.image` równa `canopy:auto` wybiera ten tryb. Dwukropek wyklucza kolizję z nazwą migawki. Pole `run_setup` musi pozostać wyłączone. Starszy gateway odrzuci taką wartość obrazu.

Wartość `pool-tailscale` w `adapters` oznacza obsługę [wspólnej konfiguracji Tailscale](worker-pools.md#tailscale-dla-pul). Właściciel zapisuje lub usuwa sekret przez `SavePoolTailscale` (BFF `PUT /api/workers/pools/tailscale`). Żądanie zawiera bieżącą `revision` oraz `client_secret` albo `remove=true`. Klient otrzymuje jedynie rewizję w `connection_defaults.tailscale_revision`. Pusta rewizja oznacza brak konfiguracji.

Poza tunelem pole `PoolConfiguration.connection_mode` przyjmuje `auto`, `tailscale` lub `direct`. Brak pola w starszej konfiguracji oznacza bezpośrednie połączenie. Gateway wylicza trasę dla `auto` oraz `tailscale` i zapisuje wynikowy tryb. Pola `tailscale_url`, `tailscale_fingerprint`, `docker_url` i `docker_fingerprint` służą do podglądu. Przy edycji puli z Tailscale pominięcie trybu blokuje zapis.

Web, Desktop i mobile udostępniają wybór [hosta Dockera](worker-pool-drivers.md#docker) przy `WorkerPoolsSnapshot.docker_hosts_supported`. Pole `docker_workers` zawiera identyfikatory, nazwy i stan połączenia własnych stałych workerów z obsługą Dockera. Przy `docker_remote_unavailable` klient ukrywa SSH i TLS. Pola `WorkerPool.docker_host` i `docker_target` służą do wyświetlania. Właściwy wybór trafia do `PoolConfiguration.settings` jako `dockerHost` z wartością `gateway`, `worker` (z `workerId`), `ssh` lub `tls`. Brak wyboru w starej puli oznacza gateway. Pominięcie trybu przy edycji innego hosta powoduje odmowę zapisu.

Dla SSH i TLS klient podaje `host` i `port`, dla SSH również `user` i `hostFingerprint`. Mapa `credentials` przyjmuje `identity` dla SSH lub `caCertificate`, `clientCertificate` i `clientKey` dla TLS. Zmiana adresu lub parametrów zaufania wymaga nowych poświadczeń.

Gdy `WorkerPoolsSnapshot.automation_supported` jest włączone, właściciel widzi listę swoich aktywnych botów w `automation_bots`. Pole `WorkerPoolPolicy.automation` zawiera [zasady zlecania pracy](worker-pools.md#delegowanie-pracy). Przy edycji klient odsyła bieżący `grant_id`. Gateway nadaje nową wartość przy zmianie uprawnień, włączeniu, wyłączeniu lub zmianie konfiguracji puli. Pominięcie istniejących zasad przez starszego klienta powoduje odmowę zapisu. Dane o zlecającym, gałęzi i limicie kosztu w `WorkerPoolLease` służą do wyświetlania. Źródło uprawnień wyznacza gateway na podstawie wywołania narzędzia.

Opcjonalna metoda właściciela `PoolGit` udostępnia [klonowanie przez SSH](worker-pools.md#clone-via-ssh). `get` zwraca konfigurację projektu i klucz publiczny. `generate` tworzy brakujący klucz, `probe` odczytuje odcisk hosta bez uwierzytelnienia, a `rotate` i `delete` usuwają poprzednie powiązanie. Tylko pomyślne `save` i `check` zwracają `head` i `checkout_revision`. Klient przesyła je jako `git_head` i `revision` w `RequestPoolWorker` z wyłączonym `include_changes`. `source_workspace_id` wskazuje workspace dla wyników. Bez `git_head` obowiązuje zwykła migawka lokalna.

Kreator wymaga pięciu dodatkowych metod właściciela. `GetPoolConfiguration` zwraca ustawienia i nazwy zapisanych poświadczeń. `CheckPoolConfiguration` sprawdza dostęp bez zapisu i przydziału. `SavePoolConfiguration` przyjmuje dane uwierzytelniające tylko do zapisu. Brak wartości w mapie zachowuje obecny klucz, pusty napis usuwa opcjonalny token sesji AWS. `DeletePoolConfiguration` usuwa konfigurację i politykę pustej puli. Edycja, zmiana polityki i usuwanie wymagają aktualnej rewizji. `TestPoolWorker` wymaga rewizji, potwierdzenia kosztu i UUID próby. Zwraca przydział z `trial=true`. Wyniki testu dotyczą danej konfiguracji infrastruktury.

Status (2026-12-13, kod źródłowy). Web i Desktop pokazują [wstrzymanie pracy po odmowie dostawcy](#wstrzymanie-pracy-po-odmowie-dostawcy) i pozwalają przejrzeć własną wiadomość przed wysłaniem nowej.

Status (2026-12-13, kod źródłowy). Web i Desktop zapisują lokalnie
[widoczność narzędzi i widoków](#widoczność-narzędzi-i-widoków) wybraną
w **Threads → Thread list** oraz **Appearance → Navigation**.

Status (2026-12-13, kod źródłowy). Na [iOS i Androidzie](mobile.md) menu **Tools**
otwiera kolejkę decyzji, plan dnia, wyszukiwanie wiadomości projektu, Issues i Pull requests.
Aplikacja wywołuje RPC gatewaya bezpośrednio. Plan dnia zapisuje lokalnie.

Status (2026-12-13, kod źródłowy). Web, Desktop oraz aplikacja na iOS i Androida obsługują [tryb głosowy](#tryb-głosowy) w nowych i istniejących wątkach oraz w prywatnym czacie z botem Codex. Na telefonie można wyciszyć mikrofon podczas łączenia i ponowić próbę po błędzie kanału sterującego. Wybór głosu zależy od wersji CLI. Na telefonie potrzebny jest nowy build z WebRTC i zgoda na przesyłanie dźwięku.

Status (2026-12-12, kod źródłowy). Web i Desktop otwierają wspólną [kolejkę decyzji](execution.md#kolejka-decyzji-właściciela).
Odczyt oczekujących kart bota jest opcjonalnym rozszerzeniem `GetBot`.

Status (2026-12-14, kod źródłowy). Web i Desktop pokazują powiązane wątki oraz ich PR-y w [widoku Issues](#widok-issues).
BFF przekazuje datę utworzenia zgłoszenia na [liście Issues](#lista-issues) w formacie RFC 3339.

Status (2026-12-12, kod źródłowy). Web i Desktop używają [SearchProjectMessages](#wyszukiwanie-wiadomości-projektu)
dla jednego lokalnego projektu. Na starszym gatewayu wybór zakresu projektu się nie pojawia.

Status (2026-12-12, kod źródłowy). Web, Desktop i mobile potwierdzają przerwanie tur dla jednego oczekującego polecenia aktualizacji workera.

Status (2026-12-12, kod źródłowy). Web i Desktop wysyłają [prośbę o rutynę z cytatem](#szkice-i-załączniki-botów)
bez zmiany szkicu wiadomości właściciela.

Status (2026-12-12, kod źródłowy). BFF usuwa zarchiwizowane rodziny wątków
z migawki paska bocznego. Po przywróceniu rodzica gateway ponownie przesyła
również agentów zarchiwizowanych wcześniej osobno.

Status gałęzi rozwojowej (2026-12-12). Web i Desktop zwalniają zamknięte widoki wątków oraz przerywają pobieranie multimediów po usunięciu odtwarzacza. [Pamięć klientów](client-performance.md)

Status gałęzi rozwojowej (2026-12-12). Web i Desktop wykorzystują bieżący indeks wątków przy nawigacji, anulują zastąpione wyszukiwania archiwum i pomijają odświeżenia listy szkiców po własnych zapisach bez luki. Szczegóły w [opisie wydajności klientów](client-performance.md).

Status gałęzi rozwojowej (2026-12-12). Web i Desktop [pobierają pliki wątku](#pliki-wątku) z ograniczonym wyprzedzeniem. BFF oddziela ruch zakresów od interaktywnych wywołań gRPC.

Status gałęzi rozwojowej (2026-12-12). Web i Desktop wyświetlają siatki STL, OBJ i 3MF oraz sceny GLB, glTF i FBX w [karcie pliku](#pliki-wątku), w rozmowie i w bocznym panelu 3D. Limit podglądu wynosi 100 MiB łącznie z zasobami modelu. Większe modele z katalogu wątku korzystają ze strumienia z kontrolą rewizji.

Status gałęzi rozwojowej (2026-12-12). Widoczne listy Issues i Pull requests
odświeżają się w tle. Podczas pobierania kolejnych stron zachowują pozycję
czytanego wiersza, jeśli nadal jest na liście.
[Wspólny układ list](#wspólny-układ-list-pull-requests-i-issues)

Status gałęzi rozwojowej (2026-12-12). W webie i Desktopie można wybrać głos Codexa i rozpocząć nowy wątek w [trybie głosowym](#tryb-głosowy) bez wysyłania wiadomości tekstowej. Kompozytor pokazuje, kto mówi. Fale i poświata reagują na dźwięk mikrofonu i odpowiedzi Codexa.

Status gałęzi rozwojowej (2026-12-12). Web i Desktop pokazują kartę **Allow control of this app?**
z nazwą programu, PID i ostrzeżeniem o sterowaniu myszą i klawiaturą.
[Zgoda na sterowanie oknem administratora](automation-tools.md#sterowanie-oknem-administratora-na-windows)
może obejmować jedno okno lub wszystkie aplikacje na tym komputerze w turze albo wątku.

Status gałęzi rozwojowej (2026-12-12). Web i Desktop pokazują kompaktowy odtwarzacz
z przebiegiem nagrania i pionową regulacją głośności w wiadomości. Domyślne limity wysyłania
wynoszą 40 MiB na plik i 100 MiB na wiadomość. [Załączniki](#załączniki)

Status gałęzi rozwojowej (2026-12-11). Web i Desktop pozwalają odświeżyć modele dostawcy z ustawień instancji oraz z jej zakładki w panelu wyboru modelu. **Refresh models** pyta o wybraną instancję. **Refresh worker models** w ulubionych i podczas wyszukiwania odświeża cały katalog wybranego workera. [Modele instancji](worker-config.md#93-modele-w-pickerach)

Status gałęzi rozwojowej (2026-12-11). Kompozytor wątku w webie i Desktopie
otwiera jeden panel wyboru modelu, poziomu rozumowania, szybkości i uprawnień.
Panel zachowuje wysokość przy przełączaniu dostawcy i filtrowaniu listy.
Dotyczy nowych i istniejących wątków, nowych wątków bocznych i edycji wiadomości w kolejce.
[Panel modelu w kompozytorze](#panel-modelu-w-kompozytorze)

Status (2026-12-09, kod źródłowy). `GenerateBotMascot` i `POST /api/bots/generate-mascot` przyjmują opcjonalny obraz referencyjny i zwracają kształt do podglądu w kreatorze i ustawieniach bota. [Bots](#bots)

Status gałęzi rozwojowej (2026-12-07). Widok Issues w webie i Desktopie
pokazuje zgłoszenia kont właściciela ze wszystkich komputerów, także przy
wyłączonych Threads, i otwiera z nich nowy wątek. BFF ma odczyt
`GET /api/issues` ze źródłami, filtrami i kursorami per dom.
[Lista Issues](#lista-issues) · [Widok Issues](#widok-issues)

Status gałęzi rozwojowej (2026-12-07). Listy Pull requests i Issues używają
kontraktu w wersji 2: filtry po stronie gatewaya, `ModuleSourceDiagnostic`,
świeżość źródeł (`stale`, `cachedAt`, `refreshing`) i `capabilities` w odpowiedzi
BFF. Pasek boczny obu widoków ma trzy stałe strefy z paskiem szybkich filtrów
i przypiętym paskiem stanu. [Lista pull requestów projektów](#lista-pull-requestów-projektów) ·
[Wspólny układ list](#wspólny-układ-list-pull-requests-i-issues)

Status gałęzi rozwojowej (2026-12-07). W webie i Desktopie Projects, Connectors
(z podstronami GitHub i MCP server) i Skills (dawniej Agent environment) są
osobnymi widokami szyny pod `/projects`, `/connectors` i `/skills`, a nie sekcjami
Settings. Stare adresy `/settings/projects…`, `/settings/connectors`,
`/settings/github`, `/settings/mcp-server` i `/settings/agent-environment` prowadzą
do nowych stron z zachowaniem podścieżki, zapytania i kotwicy. Na iOS i Androidzie
Projects, Connectors, GitHub i Agent environment pozostają w Settings; mobile nie
ma strony MCP server.

Status (2026-12-06, kod źródłowy). W webie i Desktopie zmiany plików w transkrypcie
wyświetlają diff bez paska narzędzi, zgodnie z układem ustawionym w Settings.

Status (2026-12-06, kod źródłowy). W webie i Desktopie ostrzeżenie o utracie połączenia z gatewayem zajmuje osobny wiersz pod nagłówkiem wątku, rozmowy z botem, wymiany botów i grupy botów.

Status (2026-12-06, kod źródłowy). Właściciel może w konfiguracji bota przyznać uprawnienia prywatnego czatu również rozmówcom z komunikatorów i innym botom. [Uprawnienia bota](bots.md#uprawnienia-bota-w-różnych-turach)

Status (2026-12-06, kod źródłowy). W webie i Desktopie odpowiedź agenta w wątku pojawia się linia po linii bez pulsującego kursora. Zakończenie odpowiedzi odsłania także ostatnią niepełną linię.

Status (2026-12-06, kod źródłowy). Gateway z SQLite zgłasza `ClientCapabilities.independent_bot_groups`. Web, Desktop i mobile mogą wtedy utworzyć grupę bez projektu. `ListBotRooms` bez filtra zwraca grupy właściciela, a dawne zapytanie o pokoje konkretnego projektu zwraca pustą listę. [Grupy botów](pokoje-botow.md)

Status (2026-12-06, kod źródłowy). W rozmowie z botem pole `BotApproval.questions` zawiera uporządkowaną listę pytań i opcji. Pole `BotQuestion.multiple` (3) włącza wielokrotny wybór dla pojedynczego pytania. Dla zadania z komunikatora `source_context` wskazuje źródło i odbiorcę odpowiedzi. Pole `prompt` nadal zawiera pełną treść karty dla starszych klientów. Klient rozstrzyga cały zestaw jednym wywołaniem `AnswerBotApproval`. [Pytania bota](bots.md#zgody-pytania-i-edycja)

Status (2026-12-05, kod źródłowy). Gdy web, Desktop lub mobile ponownie zapisuje ten sam szkic,
klient czeka na zakończenie poprzedniego zapisu, łącznie z odzyskaniem szkicu po konflikcie rewizji.
Dopiero wtedy wysyła kolejne edycje.

Status (2026-12-05, kod źródłowy). Agenci dostają instrukcję podawania zweryfikowanych
ścieżek do utworzonych plików. Linki `./` otwierają dokładny plik w podglądzie
wątku w webie, Desktopie, iOS i Androidzie. [Pliki wątku](#pliki-wątku)

Status (2026-12-05, kod źródłowy). Kompozytor web i desktop wskazuje komputer,
na którym brakuje pamięci, zapowiada automatyczny start oczekujących tur
i umożliwia anulowanie startu czekającego na wysłanie. [Kolejka](#kolejka)

Status gałęzi rozwojowej (2026-12-05). W webie i Desktopie konfiguracja
istniejącej instancji Claude z logowaniem urządzenia w zakresie **All workers**
zapisuje pola **Claude Code** i **Personal settings** po wyjściu z pola
tekstowego, naciśnięciu Enter lub zmianie opcji. Canopy dodaje te edycje
do ostatniej potwierdzonej rewizji definicji na gatewayu, z którego ją pobrał.
Pozostałe zmiany formularza, w tym sekrety, wymagają zatwierdzenia.
Ustawienia konkretnego workera zatwierdza osobny przycisk.
Pola **Claude login folder** i **Claude settings folder** wskazują odpowiednio
konto zalogowane w Claude Code i źródło ustawień. Menu **Settings and history**
opisuje, gdzie trafi historia nowych wątków, jeszcze przed wyborem trybu.

Status gałęzi rozwojowej (2026-12-04). W istniejącym wątku web i desktop
kompozytor pokazuje, że sprawdza poprzednią wysyłkę. Jeśli wynik pozostaje
nieznany po zakończeniu sprawdzania, można ponowić tę samą wiadomość albo
odblokować szkic do edycji. [Szkice kompozytora](#szkice-kompozytora-i-przekazywanie-między-urządzeniami)

Status (2026-12-04, kod źródłowy). Obok `GatewayService` gateway podaje sześć
domenowych usług UI (`BotService`, `GitHubService`, `DiagnosticsService`,
`ComputerService`, `ConnectorService`, `ThreadService`) z tymi samymi handlerami,
uwierzytelnieniem, polityką aktora, trasowaniem i diagnostyką. BFF i mobile mają
typowane klienty domenowe z powrotem do `GatewayService` na starszym gatewayu,
a część tras `/api/*` korzysta z pomocnika `rpc-route.ts`. [Usługi domenowe](#usługi-domenowe)

Status (2026-12-04, kod źródłowy). W webie i desktopie powód blokady wysyłania podczas przesyłania załączników pojawia się przy przycisku akcji. [Załączniki w tekście](#załączniki-w-tekście)

Status gałęzi rozwojowej (2026-12-04). Przycisk kompozytora web i desktop
płynnie zmienia szerokość i treść między Continue i Send oraz przy pojawianiu
się i znikaniu Queue. [Kompozytor](#wskaźnik-kontekstu-composera)

Status gałęzi rozwojowej (2026-12-04). Pasek kompozytora web i desktop pomija
podpowiedzi skrótów Steer i Queue. [Kompozytor](#wskaźnik-kontekstu-composera)

Status (2026-12-03, kod źródłowy). Każde żądanie `GatewayService` niesie niezmienny `ActorContext` z interceptora listenera, a metody `localServiceOnly` są egzekwowane przed handlerem. Logowanie użytkowników pozostaje otwartą decyzją. [GatewayService](#2-gatewayservice)

Status gałęzi rozwojowej (2026-12-03). Web i Desktop udostępniają
**Connectors → MCP server** (dawniej Settings → MCP server) na gatewayach obsługujących zewnętrzne MCP. Widok
pobiera stan, zmienia ustawienia i obsługuje zgody przez odpowiednio `GET`,
`PUT` i `POST /api/mcp-server`. W trybie reverse proxy właściciel wybiera adres
nasłuchu z listy lokalnych interfejsów. W trybie Tailscale Serve gateway ustawia
adres HTTPS i zwraca zaobserwowany stan wpisu. Podczas wyświetlania strony
w aktywnej karcie widok odświeża stan i listę próśb. Właściciel porównuje identyfikator prośby i adres
powrotu pokazane w przeglądarce, a następnie zatwierdza lub odrzuca prośbę
w ustawieniach. Zmiana publicznego originu cofa zgody. Wyłączenie nasłuchu
pozostawia listę autoryzowanych aplikacji i pozwala cofnąć ich dostęp.
Klient MCP może zmienić domyślny tryb wątku w granicach uprawnień właściciela
i odczytać pytania oraz prośby o zgodę na użycie narzędzi.
[Serwer MCP gatewaya](external-mcp.md)

Status (2026-12-03, kod źródłowy). **Steer** z kompozytora lub kolejki korzysta
z ustawień aktywnej tury, także po zmianie szybkości. Gdy wiadomość wraca
do kolejki, zachowuje wybór zapisany dla niej. Web, Desktop i mobile odczytują
wynik dostarczenia ze strumienia wątku. [Kolejka](#kolejka)

Status (2026-12-03, kod źródłowy). Web i Desktop pokazują uchwyt przeciągania
w kolejce dopiero od dwóch wiadomości. [Kolejka](#kolejka)

Status (2026-12-03, kod źródłowy). Web, Desktop i mobile usuwają wygasłe szkice przy wczytaniu. Migracja zachowuje dotychczasową kopię do potwierdzenia zapisu szkiców. [Szkice kompozytora](#szkice-kompozytora-i-przekazywanie-między-urządzeniami)

Status (2026-12-02, kod źródłowy). Gdy ponownie łączy się strumień przeglądu, powłoka Web i Desktop zachowuje otwarty widok, pozycję przewijania i fokus edytora. Dodatki pluginów w głównym obszarze treści wracają po wznowieniu strumienia.

Status (2026-12-02, kod źródłowy). `GetPluginActivity` zwraca hostowi pluginów
aktywność właściciela z bieżącego gatewaya i opcjonalny tekst ostatnich odpowiedzi.
[Aktywność dla pluginów](#aktywność-dla-pluginów)

Status (2026-12-02, kod źródłowy). Web i Desktop odczytują prywatny kalendarz
**Activity** przez `GET /api/owner-activity` i gRPC `GetOwnerActivity`. BFF
nie buforuje odpowiedzi, a karta PNG powstaje w kliencie.
[Statystyki aktywności](usage.md#statystyki-aktywności)

Status (2026-12-02, kod źródłowy). BFF zwalnia uchwyty anulowania po każdym odczycie współdzielonym i wykonywanym na żądanie. Zamknięcie sesji nadal przerywa oczekujące odczyty. [Współdzielone odczyty](#współdzielone-odczyty)

Status (2026-12-03, kod źródłowy). Snapshot połączonego komputera zachowuje wczytany panel i listy PR wątków o potwierdzonym innym domu. Rewizja PR odświeża wczytaną stronę przez SSE. Wyparcie wpisu z cache BFF pozostawia ostatnią odpowiedź w widoku, a kolejne odświeżenie wyzwala zmiana jego danych. [Współdzielone odczyty](#współdzielone-odczyty)

Status (2026-12-02, kod źródłowy). Pickery doradcy zapisują `AdvisorConfig.effort`
razem z modelem w ustawieniach, istniejącym wątku lub szkicu nowego wątku.
Pole korzysta z poziomów z katalogu modelu doradcy.
[Doradca wątku](threads.md#doradca-wątku)

Status (2026-12-01, kod źródłowy). Mini Preview w webie i desktopie zachowuje
subskrypcję podczas synchronizacji historii wątku. Po szybkim wywołaniu
narzędzia pokazuje stan połączenia aż do nadejścia obrazu.

Status (2026-12-01, kod źródłowy). W menu **Bot actions** webu i desktopu właściciel wybiera **Summarize conversation**.
Po potwierdzeniu bot podsumowuje prywatną rozmowę. Nowa sesja zaczyna się
od zapisanego podsumowania. Dopiero wtedy znikają objęte nim wiadomości.
Przy błędzie **Retry** ponawia tę samą operację.

Status (2026-12-01). Właściciel widzi rozmowę ze swoim botem w Canopy razem
z wiadomościami przyjętymi ze Slacka, Telegrama i Discorda. Etykieta wiadomości
wskazuje nadawcę i źródło albo potwierdzone miejsce wysyłki. Przy wysłanym
pliku można otworzyć załącznik.
[Wspólna rozmowa](bots.md#wspólna-rozmowa-i-adres-odpowiedzi)

Status (2026-12-01). W web i desktopie „Edit message” otwiera wiadomość z kolejki w głównym kompozytorze, razem z załącznikami, wzmiankami, cytatami i ustawieniami tury. „Save” zapisuje zmiany na dotychczasowym miejscu w kolejce. Po zapisie lub anulowaniu wraca wcześniejszy szkic.

Status (2026-12-01). Po migracji z PostgreSQL wykonanej wcześniejszym wydaniem serwer zgłasza oczekujące potwierdzenie w `GetClientCapabilities`. Web i Desktop Remote pokazują wtedy informację o SQLite na całym ekranie, także po otwarciu linku do wątku. **Accept and continue** wywołuje `AcknowledgeServerSqliteMigration` dla identyfikatora bieżącej instalacji. Po udanym zapisie właściciel może wrócić do wybranego widoku. [Instrukcja dla administratora](deploy.md#zabezpieczenie-bazy-po-migracji-serwera)

Status (2026-11-30). Karta przeglądarki i okno desktopowe pokazują nazwę aplikacji, projektu i otwartego wątku, np. `Canopy - Atlas - Plan wydania`. Wątek poza projektem ma krótszy tytuł, np. `Canopy - Plan wydania`. Zmiana nazwy projektu lub wątku aktualizuje tytuł. Po otwarciu ustawień pojawia się nazwa sekcji, np. `Canopy - Settings - Appearance`. Zamknięcie ustawień przywraca aktualny tytuł strony.

Status (2026-11-30). Wspólne tooltipy (`tooltip`) w web i desktopie otwierają się
pojedynczo po 600 ms najechania. Sąsiednia kontrolka ma własne opóźnienie.
W kompozytorze pełne nazwy projektu, workspace’u i gałęzi pozostają
dostępne po skróceniu lub ucięciu ich etykiet. Fokus z klawiatury od razu pokazuje
podpowiedzi przypisane do kontrolek.

Status (2026-12-01). Kompozytor web i desktop zachowuje niezależne ustawienia
przeglądu planów i zmian oraz odpowiedzi końcowych. Pokazuje zapisany wybór doradcy
również po uruchomieniu wątku. Zapisuje go przez `UpdateThread` i pokazuje stan
ostatniej wczytanej konsultacji z historii wątku. [Doradca wątku](threads.md#doradca-wątku)

Status (2026-11-29). Web, desktop i mobile zapisują opcjonalną archiwizację po okresie
bezczynności w osobnej sekcji ustawień konta. [Archiwizacja bezczynnych wątków](#archiwizacja-bezczynnych-wątków)

Status (2026-11-29). Web i desktop ustawiają cel wątku w popoverze nad kompozytorem zamiast w oknie dialogowym: cel jako dokończenie zdania „Done when…”, warunki jednym kliknięciem, presety budżetu tokenów dla Codexa. Szkic zostaje po zamknięciu.

Status (2026-11-29). Web, desktop i mobile pokazują ustawienia doradcy na osobnej
karcie **Advisor** w **New threads** i w ustawieniach wątków projektu. Karta
w **New threads** zapisuje zakres osobistego doradcy w `ThreadDefaults.advisor_projects`. Brak pola obejmuje
wszystkie projekty. Obecność pola ogranicza dziedziczenie do `project_ids`
i osobnego wyboru `no_project`. Zaznaczenie projektu wspólnego dla kilku
połączonych komputerów zapisuje identyfikatory projektów, które lista grupuje
pod jego nazwą. Przy tworzeniu wątku gateway stosuje zakres do projektu
wybranego workspace’u. [Doradca wątku](threads.md#doradca-wątku)

Status (2026-11-29). Web i desktop pokazują komentarze do cytatów w treści
wysłanych wiadomości w czatach botów i wątkach.

Status (2026-11-29). Web i desktop animują nowe linie wiadomości agenta także wewnątrz już widocznego akapitu.

Status (2026-11-29). Settings pokazuje urządzenia wykryte na workerze i granty projektów. Podgląd wątku obsługuje wybór celu na innym workerze tego samego gatewaya. [Współdzielone urządzenia](automation-tools.md#urządzenia-innego-workera)

Status (2026-11-30). Ustawienia projektu udostępniają wspólny katalog ról dla wszystkich jego workerów. Użytkownik może wybrać rolę nowego wątku lub wskazać subagenta przez `@`. [Role projektu](agent-bus.md#role-projektu)

Status (2026-11-29). Wybór programu ACP, zapisany profil, wybór modelu i lista aktualizacji pokazują znak agenta. Nazwa i akcent identyfikują instancję. **Use installed command** wypełnia formularz poleceniem z katalogu. **Install on worker** sprawdza dostępność na wybranym własnym workerze i pokazuje wersję do zatwierdzenia. **Browse agents** otwiera wyszukiwanie. Po instalacji profil pozostaje przypisany do tego workera. Wydania Pi instalowane przez Canopy pokazują wersje silnika i adaptera OpenMA. [Profile ACP](configured-acp.md)

Status (2026-11-28). Web i desktop dodają profile **ACP agent** przez **Settings → Providers → Add**. Właściciel wybiera gotowe polecenie, podaje własne CLI z osobnym polem dla każdego argumentu albo instaluje agenta z rejestru na wybranym workerze. Model i obsługiwane przez agenta poziomy rozumowania pochodzą z katalogu profilu. Wątki używają **Ask first** lub **Full access**. [Profile ACP](configured-acp.md)

Status (2026-11-28). Web i desktop automatycznie doczytują historię wątku z wyprzedzeniem przy przewijaniu w obu kierunkach oraz po odtworzeniu pozycji czytania.

Status (2026-11-28). W web i desktopie wybór innego profilu w kompozytorze zapisuje się w szkicu. Wysłanie wiadomości zatwierdza zmianę. Po błędzie limitu akcja **Continue with…** pozwala kontynuować przerwaną turę na innym profilu bez nadpisania szkicu.

Status (2026-11-28). W historii wątku widać zmianę modelu i poziomu rozumowania
przed wiadomością używającą nowego wyboru. Przy kompaktowaniu klient pokazuje
dostępne liczniki tokenów sprzed operacji i po niej. [Transkrypt](transcript.md)

Status (2026-11-28). Wskaźnik kontekstu web/desktop ma tryb Percentage. Text i Percentage animują zmiany cyfr.

Status (2026-11-28). Web i desktop wybierają sposób rozwiązania konfliktu skilla w bibliotece. [Środowisko agentów](#agent-environment)

Status (2026-11-28). W kompozytorze web i desktopu kliknięcie cytatu od razu zastępuje podgląd edytorem.

Status (2026-11-28). Web, desktop i telefon zarządzają dostępem projektów i botów
do repozytoriów w ustawieniach konta GitHub. [Konto GitHub](#konto-github)

Status (2026-11-28). Załączniki HEIC/HEIF mają podgląd w wątku. Gateway zachowuje oryginał zdjęcia.

Status (2026-11-28). BFF udostępnia pełną listę opublikowanych materiałów wątku przez
`GET /api/threads/[threadId]/artifacts`. Gateway sprawdza właściciela, wybiera manifesty
z widocznych zakończonych tur tego wątku, pomija odziedziczone tury forka i przesyła
wyniki od najnowszego w partiach gRPC `ListThreadArtifacts`. BFF zwraca jedną
listę `items`. Zaimportowane obrazy Markdown
zachowują identyfikator wiadomości. Dla połączonego komputera odczyt działa także
z zatwierdzonego lustra po utracie połączenia.

Aktualizacja (2026-11-27): modal i podgląd Usage w web i desktopie odświeżają
dane w tle i animują cyfry w podsumowaniu.

Aktualizacja (2026-11-26): Settings → Keybindings w web i desktopie ma
zwarte wiersze z chipami klawiszy i wirtualizowaną listę.

Aktualizacja (2026-11-26): web i desktop pobierają pliki wskazanej lokalnej
kopii skilla do przeglądu przed dodaniem jej do biblioteki.

Status (2026-11-25): wspólny katalog web, desktopu i mobile prowadzi do listy
wątków w Threads, alertów użytkownika w Notifications i aktualizacji Canopy
w App updates. [Mapa ustawień](settings-map.md)

Aktualizacja (2026-11-25). Automatyczny mini Preview w web i desktopie śledzi
trwające wywołania automatyzacji. W Desktop pokazuje zrzut zwrócony agentowi
lub bieżący obraz potwierdzonego okna.

Status (2026-11-27): web, desktop i mobile zapisują pozycję Working lokalnie w preferencjach widoku.

Status (2026-11-25): web, desktop i mobile zapisują rozwinięcie Working i Snoozed
w lokalnych preferencjach paska bocznego.

Status (2026-11-25): ustawienia wątków pozwalają wyłączyć automatyczne powiadomienia
agenta o powiązanych pull requestach na całym koncie lub w danym projekcie.

Status (2026-11-25): w edytorze web/desktop można przeciągać załączniki, wzmianki
i cytaty do innego miejsca w tekście.

Status (2026-11-24): web i desktop obsługują dodawanie i cofanie reakcji w prywatnej rozmowie z botem.

Status (2026-11-24): kompozytor istniejącego wątku w web i desktopie otwiera się
w pełnym rozmiarze na końcu rozmowy. Podczas czytania historii zwija się
do jednego wiersza z tekstem i główną akcją.

Status (2026-12-06, kod źródłowy): skróty Usage, Workers, Updates i Provider usage przeszły ze stopki sidebara do dolnej części szyny nawigacji w web i desktopie. Najechanie pokazuje podsumowanie w popoverze otwartym w prawo; kliknięcie ikony otwiera pełny widok. Mobile zachowuje stopkę.

Status (2026-11-24): web i desktop pobierają listę skilli z domu wybranego workera
i umożliwiają archiwizację lokalnej kopii na połączonym komputerze ze wspólną konfiguracją.

Status (2026-11-24): w web i desktopie popover obrazu dopasowuje całą miniaturę
do wolnego miejsca nad lub pod załącznikiem i nie ma własnego przewijania.

Status (2026-11-24): web i desktop łączą subagenta z wątkiem nadrzędnym po
`Thread.parent_thread_id` w indeksie wszystkich projektów. Obejmuje to delegację
do **No project** na połączonym komputerze.

Status (2026-11-24): logo w nagłówku paska bocznego web i desktopu jest elementem
informacyjnym. Kliknięcie pozostawia użytkownika w bieżącym widoku.

Status (2026-11-24): `ListDismissibleMobilePush` dopasowuje dostarczone powiadomienia
do stanu odczytu wyników wątków, wiadomości botów oraz rozstrzygnięcia ich interakcji.

Status (2026-11-24): web, desktop i mobile zapisują kwadratowe zdjęcie projektu
i pokazują je w miejscach, w których wcześniej były inicjały.

Status (2026-11-24): w web i desktopie strona projektu (dziś **Projects → projekt**) ma zakładkę Secrets.
Pozwala dodać sekret projektu, podmienić jego wartość i go usunąć; wartości nie da się odczytać.
Panel wątku oznacza przydział sekretu projektu i cofa go tylko w tym wątku.

Status (2026-11-24): szkic nowego wątku w web, desktopie i mobile jest wspólny dla
projektów i workerów. Powrót do kompozytora odtwarza jego treść.

Status (2026-11-24): wielotematyczne sekcje Settings w web i desktopie mają zakładki.

Status (2026-11-24): w web i desktopie „Manage workers” w kompozytorze nowego wątku
otwiera sekcję Workspaces wybranego projektu. Dla „No project” otwiera Settings → Workers.

Status (2026-11-24): w web i desktopie lokalny wątek można przeciągnąć do Pinned przy każdym sposobie sortowania.

Status (2026-11-24): web i desktop zgłaszają odczyt, gdy wczytany koniec rozmowy
jest widoczny. Sidebar aktualizuje etykietę po zmianie w overview.

Status (2026-11-28). W web i desktopie lista podpowiedzi wzmianek zachowuje wyniki
do końca animacji zamknięcia. Nazwa wybranego skilla może zawinąć się razem z tekstem szkicu.

Status (2026-11-28): `#` umożliwia wybór wątku, zgłoszenia lub pull requestu w kompozytorze nowego i istniejącego wątku. Wyszukiwanie korzysta też z konta GitHub repozytorium workspace’u.

Status (2026-11-23): karta pliku w web i desktopie odtwarza wideo przez HTTP Range.

Status (2026-11-23): `SetProjectColor` zapisuje kolor własnego projektu lub przywraca
automatyczny wybór. Klienci odczytują zmiany koloru z overview.

Status (2026-11-23): web i desktop pozwalają zarządzać profilami Sandbox w ustawieniach i wybierać je w wątkach.
Ikona w nagłówku sidebara ma bok 32 px przy domyślnej skali w każdym kanale.
Nakładka Settings jest dostępna przed pierwszą odpowiedzią z gatewaya.
Nagłówek sidebara pokazuje ikonę i tło uruchomionego frontendu. W Nightly, Becie
i Dev gradient pod drzewem zanika w pierwszych 5,5 rem sidebara, także w wąskim drawerze.
Faviconę, manifest PWA
i ikony ekranów początkowych opisują [zasady wyboru grafiki](release.md#ikony-kanałów).
Appearance zapisuje schemat, palety i szerokość wątku w profilu klienta.
Gateway sprawdza wybrany profil przed wysłaniem synchronizowanego szkicu nowego wątku.
Web, desktop i mobile oznaczają bota jako nadawcę wiadomości dołączanej do trwającej tury.
web i desktop udostępniają Settings → Memory do przeglądania
i edycji notatek agentów i botów, z wyszukiwaniem, filtrami i datą utworzenia.
Web, desktop i mobile obsługują usypianie wątków oraz załączniki
do 40 MiB na plik. Dostęp wątków do konektorów wynika
z grantów projektów.
Pasek wątków w web i desktop ma osobne przyciski sortowania i filtrowania po projektach i workerach.
Web i desktop pokazują automatyczne powitanie tylko po potwierdzeniu przez gateway,
że działa w wersji pierwszego uruchomienia nowej instalacji. [Onboarding](onboarding.md)
Stany źródeł Usage są widoczne w sekcji **Recording gateways**. Przy częściowym
pokryciu kosztu podsumowanie podaje liczbę raportów bez kompletnego kosztu.
Settings → Providers udostępnia edytor wspólnych ustawień CLI Claude, Codexa i Groka
oraz nadpisań pojedynczego workera, z lokalnym kolorowaniem i walidacją JSON.
Zamknięcie osiągniętego celu zapisuje się w ustawieniach widoku urządzenia.
Sparowane telefony mogą rejestrować powiadomienia push z szyfrowanym podglądem.
Sparowany Desktop może wybrać relay Canopy lub skonfigurować własny na zdalnym
gatewayu (2026-11-23).
Relay Canopy wydaje poświadczenie sparowanemu gatewayowi po atestacji telefonu.
BFF serwera i Desktopu zarządza konfiguracją relaya przez GatewayService.
Klienci utrzymują strumień wątku przy dołączaniu
starszej strony z aktualnego checkpointu sekwencyjnego. Gateway obsługuje osobną
subskrypcję oczekujących żądań subagenta.
Edytor harmonogramu pozwala potwierdzić Full access dla nowych wątków. Pole
`Worker.full_access` odzwierciedla ostatni uwierzytelniony raport workera.
Kreatory web i mobilny pokazują token workera oddzielnie od polecenia.
Serwerowe wejścia BFF sprawdzają Host i blokują osadzanie panelu w ramce. Tryb deweloperski
wymaga zgodnego originu przeglądarki. Podglądy SVG zachowują sandbox odpowiedzi HTTP.
Szyna nawigacji w web/desktop (i stopka sidebara na mobile) pomija skrót do Workers przy jednym workerze.
Raport Usage pokazuje koszt i tokeny według workera wykonującego pracę.
W web/desktop przejście z Threads do Bots pomija animację
zamykania panelu subagentów, a powrót do Threads wymaga mniej przeliczeń układu.
Na `dev` tło hover pierwszego nagłówka paneli kompozytora
web/desktop mieści się w zaokrąglonym obrysie stosu.
Akcja Delete bot w web/desktop działa także dla aktywnego bota.
Gateway ogranicza powtórki w strumieniu overview, a BFF współdzieli subskrypcję
przy przełączaniu aktywnego wątku (§ „Współdzielone odczyty”).
W web i desktopie użytkownik wybiera sekcję ustawień w nawigacji, a następnie temat
nad formularzem. Na przykład **Threads → New threads** ustawia wartości domyślne,
a **Threads → Archiving** grupuje archiwizację po okresie bezczynności,
archiwizację po scaleniu PR i retencję historii.
Przy jednym dostępnym temacie formularz otwiera się od razu. Przełączenie
zakładki zachowuje niezapisane pola. Fragment adresu (np. `/settings/threads#topic-archiving`)
otwiera temat także po odświeżeniu. Back zamyka nakładkę jednym krokiem.
W szerokim układzie wyszukiwarka pozostaje nad przewijaną listą sekcji, a w wąskim
układzie jest w menu wyboru sekcji. Oba pola filtrują sekcje, wybierają temat
z dopasowaniem i podświetlają słowa w otwartym formularzu.
Dawne linki do zakładek Thread list i Notifications w General oraz Updates w Workers
prowadzą do aktualnych sekcji i zachowują możliwość zamknięcia nakładki jednym krokiem.
Boczne menu ustawień web/desktop pokazuje ikony obok etykiet sekcji. Web, desktop
i mobile używają logo GitHuba w sekcji GitHub, wtyczki w Connectors i strzałek
w przeciwnych kierunkach w Proxies.
Settings → Open-source licenses w web/desktop pokazuje dołączone pakiety i pełną treść plików licencji.
W web/desktop odmowa dostępu do schowka w trakcie parowania udostępnia w dialogu pełne zaproszenie desktopowe albo kod telefonu. Pole znika po zamknięciu dialogu, użyciu zaproszenia lub utracie jego ważności.
Historia importu pokazuje wynik i rozwijane szczegóły, a harmonogram podaje wynik wykonania przed metadanymi.
Formularz MCP w wątku zachowuje typ wartości liczbowych i logicznych przy wysyłaniu odpowiedzi.
Web/desktop sygnalizuje wysyłanie w wątku na przycisku wysyłki,
a w czacie bota przez przygaszenie dymka. Potwierdzenie dostarczenia zachowuje wysokość wiadomości.
Jawnie zapisany tryb uprawnień wątku ma pierwszeństwo przed historią tur w web/desktop i mobile.
Kompozytor web/desktop utrzymuje dostępne potwierdzenie Full access podczas nadejścia lub zniknięcia prośby o zgodę.
W webie i Desktopie prywatny czat bota pokazuje aktywność ze Slacka, a przebiegi rutyn mają własny widok.
Właściciel ustawia kolejność zakładek i może zatrzymać pracę wybranego modułu.
Po zamknięciu panelu PR zaplanowane odświeżenie awatarów wykonuje się
tylko wtedy, gdy inny otwarty widok nadal ich potrzebuje. Dolna sekcja szyny nawigacji w web/desktop (i stopka sidebara na mobile) pokazuje tylko jeden z paneli Usage, Workers, Updates i Provider limits,
ma osobne ikony Settings i Usage oraz samą kropkę statusu połączenia;
web/desktop wysyła „Continue” jednym kliknięciem z pustego kompozytora istniejącego wątku między turami;
`InstallCli` przyjmuje opcjonalne UUID próby do korelacji raportów;
kontrakt kompozytora i wątków udostępnia szybkość wykonania `service_tier`;
Claude zachowuje 330 s dla interakcji mimo 15-minutowego limitu MCP dla publikacji obrazów;
Preview web/desktop używa potwierdzeń klienta po narysowaniu klatki i zachowuje
subskrypcję przy odświeżaniu metadanych celu oraz naprawie kursora historii;
Widok Connectors pokazuje Slack User do autoryzacji MCP i osobną sekcję
Slack Bot do konfiguracji wiadomości. Bot settings → Messengers wybiera konto
Slack Bot i trasy przez owner-scoped RPC i BFF; instrukcje tras określają
trwałe zachowanie dla źródła, a rozmowy korzystają z narzędzi przyznanych botowi;
web/desktop ma osobny modal Usage z kosztami raportowanymi przez providerów
i szacunkami według stawek API dla modeli, wyświetlanymi z dokładnością do centa,
tokenami, zakresem rejestrowania i filtrami czasu, providera, komputera, żądanej
szybkości oraz aktywności, w tym z podziałem według bota;
nowy wątek web/desktop i natywnego mobile od razu pokazuje prompt i rzeczywisty postęp przygotowania worktree;
web/desktop zachowuje geometrię osi czasu i kotwicę wiadomości przy przejściu z przygotowania do wątku;
czat bota używa `VirtualFeed` i dołącza starsze strony przy przewijaniu, a Home/End przesuwają okno bez animacji;
kompozytor czatu bota w web/desktop pozwala wysłać wiadomość w trakcie odpowiedzi
i udostępnia obok osobny przycisk zatrzymania;
propozycje odpowiedzi pomijają zużyte i wysterowane wpisy kolejki;
porzucone notatki platformy nie udają oczekującego wejścia i nie blokują późniejszych propozycji;
watch odzyskuje stan po powtarzającym się nieokreślonym błędzie gatewaya;
usunięte worktree pokazuje wątek tylko do odczytu z kontynuacją w nowym worktree;
Settings → Worktrees umożliwia ręczne sprzątanie zweryfikowanych niedokończonych checkoutów;
API workspace udostępnia `RevealThreadFile` i `RevealDesktopThreadFile`
oraz stabilne, stronicowane zmiany Git wątku, podgląd dostępnych plików spoza workspace
tylko do odczytu i pobieranie pełnych plików;
Settings → Agent tools grupuje Browser/Desktop/Device z dostępem per worker,
zbiorczym przełącznikiem trójstanowym, automatyczną instalacją przy włączeniu
i zapisanymi domyślnymi ustawieniami sesji narzędzi;
podsumowanie wątku web/desktop pokazuje lokalne zmiany Git
i pozwala pobrać origin przez bezpieczny fast-forward;
kompozytor przełącza gałęzie checkoutu i wybranego worktree.
Lokalne zmiany przy przełączaniu wymagają potwierdzenia stash & pop, także w podsumowaniu wątku.
Web/desktop zapisuje wybór uprawnień Codexa w ustawieniach wątku również podczas pracy.
Zmiana uprawnień bieżącej tury Claude działa bez restartu,
a picker i dialog uprawnień ukrywają Full auto dla Claude na workerze Windows;
opcjonalny wskaźnik kontekstu composera ma tryby Off / Circle / Text / Bar / Percentage w Appearance,
zachowuje ostatni pełny pomiar podczas wznowionej tury Claude, a pickery modelu i wysiłku
dopasowują się do dostępnej szerokości;
lokalne preferencje sidebara zachowują zakres po restarcie gatewaya desktopu na innym porcie;
przełączanie wątków zachowuje status połączenia,
a zapowiedziana aktualizacja gatewaya pokazuje w wątku spokojny komunikat bez akcji odzyskiwania,
a wygaszany kompozytor zachowuje własny szkic bez odczytu nieaktywnego derived.
Usuwanie wierszy osi czasu łączy natychmiastowe wyjścia z animowanym zwijaniem pracy
bez pozostawiania dostarczonego steera jako wiersza oczekującego w DOM.
Stronicowana historia i cache zachowują nadawcę oraz treść starszych wiadomości
od agentów razem z itemami, które je pokazują.
Formularze instancji Claude rozdzielają źródło logowania, prywatny stan i konfigurację użytkownika.
Zakres workera pokazuje też efektywne katalogi z jego ostatniego raportu.
W web/desktop kolumny tabel Markdown zachowują miejsce na całe słowa.
Bezpieczny HTML we wspólnym rendererze Markdown,
lokalne obrazy w podglądzie plików, interaktywny Preview wątku i automatyczny mini
Preview pod podsumowaniem, opcjonalna retencja archiwum oraz poprawione narożniki,
typografia i ikony stosu paneli nad composerem są zaimplementowane.
Automatyczna archiwizacja po merge ma ustawienie konta, nadpisanie projektu i przełącznik w podsumowaniu wątku.
Zmiana na gałęzi rozwojowej (2026-12-01). Web/desktop i mobile informują, że ręczne Delete jest nieodwracalne i zachowuje pliki workspace.
Na `dev` zwijanie composera steruje wyłącznie skończonymi przejściami CSS.
Settings → Devices grupuje revokowane urządzenia w domyślnie zwiniętej sekcji.
Sidebar wyróżnia nieotwarte wątki ze szkicem fioletowym tłem i obrysem.
Web/desktop i mobile pokazują ikony projektów oraz wcięcia i linie hierarchii projekt → worktree → wątki.
Ustawienie „Group by” wybiera brak grup, projekty albo projekty z podgrupami worktree.
Zwija grupy projektów i opcjonalne podgrupy worktree; karty pod projektem
nie powtarzają jego nazwy ani logo, a jedyny wbudowany lokalny worker nie zajmuje miejsca w metadanych.
Przy domyślnym rozmiarze interfejsu nazwa Canopy i podpis kanału mają odpowiednio
20 i 16 px wysokości linii. Kafelek o boku 32 px odpowiada widocznej wysokości
napisów. W Stable nazwa jest wyśrodkowana obok kafelka tej samej wielkości.
Komunikaty w osi czasu używają skali wierszy pracy; szczegóły techniczne są o stopień mniejsze.
Sekcja Working uwzględnia ponownie pracujące wątki i ignoruje wyniki zakończonych subagentów.
BFF materializuje overview, indeks wątków i ustawienia ze wspólnego strumienia gRPC,
aktualizuje wczytane odczyty oraz dogrzewa ogony historii bez cyklicznych HTTP renderera.
Opis dotyczy kodu, nie wdrożenia; dostępność kanałów według [release.md](release.md).

## Wyszukiwanie wiadomości projektu

`POST /api/threads/search-messages` wywołuje `ThreadService.SearchProjectMessages`
(dostępne również przez `GatewayService`). BFF zwraca odpowiedź z `no-store`.
RPC wymaga właściciela, działa lokalnie i odrzuca identyfikatory innego gatewaya.
Na każdej stronie gateway ponownie sprawdza właściciela i aktywny projekt
w tej samej migawce SQLite co wyniki. Nie odpytuje workerów ani połączonych komputerów.

`project_id` wskazuje jeden projekt, `query` to fraza po przycięciu (1–256 punktów
kodowych Unicode po normalizacji NFC). `include_archived` domyślnie jest wyłączone. `limit`
wynosi domyślnie 20, maksymalnie 50. Kolejne wywołanie przekazuje `next_page_token`
jako `page_token` z tym samym projektem, frazą i filtrem. Kursor wiąże te parametry
z właścicielem, czasem z dokładnością do mikrosekund i kluczem wiadomości.
Wyniki są uporządkowane od najnowszych. Zmiana historii między stronami
może zmienić widoczność wiadomości.

`thread_id` wskazuje wątek do otwarcia. `source_thread_id` rozróżnia odziedziczone
elementy o tym samym identyfikatorze dostawcy. Puste `item_id` wskazuje wejście
tury `turn_id`. Dla odpowiedzi i wiadomości dołączonej do trwającej tury
klient szuka konkretnego elementu. `before`, `match` i `after` są zwykłym tekstem.
Identyfikatory celu pozostają w pamięci na czas przejścia. Fraza i fragmenty
nie trafiają do adresu wątku.

## Szybkość wykonania

Status (2026-11-17): zaimplementowane w kodzie; dostępność w kanałach zgodnie
z [release.md](release.md). Szybkość jest niezależna od wysiłku rozumowania.

`CreateThreadRequest`, `Thread`, `Turn`, `ComposerTurnChoices` i
`NewThreadSchedule` mają `service_tier`. `UpdateThreadRequest.service_tier`
jest opcjonalne: brak pozostawia wybór, pusty przywraca domyślne profilu,
a `default` wymusza Standard. `SendMessageRequest.service_tier` jest opcjonalne;
brak i pusty dziedziczą wybór wątku, `default` jawnie go wyłącza dla wiadomości.
Po zmianie modelu odziedziczone przyspieszenie przechodzi tylko wtedy, gdy
model je oferuje; inaczej tura dostaje Standard. Jawne nieobsługiwane
przyspieszenie daje odmowę.
`ComposerDraftContent.service_tier` zachowuje obecność pola i przeżywa
synchronizację szkicu. Ostatni wybór właściciela jest odczytywany bez historii,
również po restarcie gatewaya i przy stronicowanej historii.

Dostępne przyspieszenia i ich opisy dostarcza `ModelInfo.service_tiers` per
model i konto. Przyspieszenie spoza listy, także przy pustej liście, daje
czytelną odmowę; gateway nie zamienia go automatycznie na Standard. Jawny
standard i brak wyboru są akceptowane bez katalogu. Fallback ze steera na
kolejną turę zachowuje nadpisanie. Szczegóły trwałości i walidacji:
[protocol.md](protocol.md#szybkość-wykonania-dostawcy).

## Przygotowanie nowego wątku

Status (2026-11-22): zaimplementowane, w tym zwijanie ukończonej checklisty na
web, desktop i mobile, powrót z listy wątków do przygotowania nowego worktree
i ponawianie po jednoznacznej odmowie. Dostępność w kanałach: [release.md](release.md).

Kompozytor nowego wątku w web/desktop otwiera `/threads/starting/<clientRequestId>`
od razu po wysłaniu, przed oczekiwaniem na Git. Pokazuje tę samą wiadomość użytkownika
oraz zwartą listę kroków z osobnymi stanami oczekiwania, wykonywania, ukończenia,
pominięcia i błędu. Widok pracy agenta pojawia się dopiero po przygotowaniu.
Po potwierdzeniu utworzenia wątku klient zastępuje adres przez `/threads/<id>`;
nie przenosi użytkownika, który w międzyczasie otworzył inną stronę.

Po pomyślnym przygotowaniu web, desktop i mobile automatycznie zwijają listę do wiersza
„Thread prepared”, ze strzałką i separatorem jak przy aktywności tury.
Rozwinięcie pokazuje wszystkie kroki, ich statusy i szczegóły; ręczny wybór
przetrwa wirtualizację wiersza osi czasu. Przygotowanie w toku i nieudane
pozostaje rozwinięte, a pusty wynik nie pokazuje przełącznika.

Web/desktop używa podczas przygotowania tego samego paska kart workspace,
kolumny `chat-column`, guttera paska przewijania, rezerwy na podsumowanie i stopki
`VirtualFeed` co gotowy wątek. Współdzielony separator dnia oraz rezerwa wiersza
akcji pod promptem zachowują odstępy pierwszej wiadomości i checklisty (`mt-3`).
Kompozytor od początku zajmuje docelowe miejsce; podczas przygotowania jest
zablokowany. Przy nowym worktree gateway zapisuje wątek po wstępnej walidacji,
przed operacjami Git. `Thread.preparation_request_id` wiąże stały wątek ze
sceną postępu, do której można wrócić z listy wątków. W czasie aktywnego zadania
powrót do kompozytora daje akcję „Check progress” w miejscu wysyłania.
Kotwica początku osi czasu utrzymuje prompt podczas dopisywania rzeczywistych
kroków i zmiany ich opisów, również gdy lista przestaje mieścić się na ekranie.
Przy pierwszym wysłaniu niezmienionego przykładu z `setup=1` bez załączników,
cytatów ani wzmianek oś od początku śledzi koniec, aby pokazać odpowiedź także
na małym ekranie. Ten wyjątek nie obejmuje trybu głosowego ani wznowienia wysyłki.
Ręczne przewijanie wybiera własną kotwicę czytelnika.

Potwierdzenie `threadId` zmienia adres, ale ta sama scena przygotowania pozostaje
widoczna do wczytania i zmierzenia pierwszej osi czasu. Klient mapuje identyfikator
widocznego wiersza przygotowania na rzeczywistą granicę tury albo wejście i odtwarza
jego offset przed odsłonięciem wątku, bez animacji przewijania ani przejścia maskującego
zmianę układu. Tytuł, przyciski, podsumowanie i aktywność agenta uzupełniają się
po potwierdzeniu; ich obecność nie zmienia zarezerwowanej kolumny promptu.
Gdy pierwszy widok mieści się w całości, dalsze odpowiedzi korzystają ze zwykłego
śledzenia końca; przy długim wejściu pozostaje odtworzona pozycja czytelnika.
Wczytany snapshot bez pierwszej tury (np. cel Codex) odsłania wątek od razu.
Nieudane odtworzenie kotwicy ma limit 2 sekund, aby nie blokować gotowego wątku.

`CreateThreadWithProgress(CreateThreadRequest)` jest addytywnym RPC strumieniowym.
Przenosi `CreateThreadProgress` (`step`, `label`, `status`, `detail`, opcjonalny `thread`)
i korzysta z tej samej walidacji, uprawnień, obsługi szkiców i zapisu wiadomości co
dotychczasowe `CreateThread`. Ostatni potwierdzony wynik zawiera wątek.
Starszy gateway lub dom połączonego komputera może użyć dotychczasowego RPC
ze zbiorczym krokiem startu; klient nie wymyśla wtedy szczegółów operacji.
Natywny mobile korzysta z tego strumienia bezpośrednio przez Connect z przypiętym TLS,
bez BFF. Widok `/thread-starting/<clientRequestId>` otwiera się przed checkpointem
szkicu i RPC; cache parowania przechowuje do 40 przygotowań. Utrata strumienia
lub restart prowadzą najpierw do `GetComposerDraftDelivery`, bez ponownego tworzenia.
Potwierdzony odczyt zwraca `ComposerDraftDelivery.threadId`; klient nie ponawia
mutującego RPC, aby uzyskać identyfikator. Starszy gateway bez tego pola prowadzi
do listy wątków przez `Open threads`. Lista pozostaje pod pierwszą wiadomością tylko
w bieżącej sesji. Szczegóły: [mobile.md](mobile.md#przygotowanie-nowego-wątku).
Zwykłe formularze bez JavaScript zachowują dotychczasowe RPC.

`POST /api/thread-creations` przyjmuje istniejący formularz kompozytora oraz
`X-Requested-With: canopy`, uruchamia zadanie BFF i zwraca `202 { requestId }`.
Id pochodzi z `clientRequestId`; identyczne ponowienie dołącza do istniejącego
zadania, inna treść z tym samym id jest odrzucana. `GET /api/thread-creations/<id>`
zwraca snapshot: prompt, projekt, kroki, wynikowy `threadId`, `done` i publiczny
komunikat błędu. Obie odpowiedzi mają `no-store`. Klient odpytuje tylko trwające
przygotowanie, co około 400 ms; odświeżenie widoku korzysta z tego samego zadania.
Zamknięcie strony nie przerywa operacji na workerze.
Zadanie BFF, które może utworzyć nowy worktree, czeka na wynik RPC do 345 s.
[Limity worktree](worktrees.md).

Szczegóły wykonania kroków mają prywatny, ograniczony cache procesu BFF.
Zakończone wpisy cache'u wygasają po 15 minutach; restart BFF usuwa cache, a zmiana
celu gatewaya anuluje subskrypcje i usuwa poprzednie dane. Trwały wątek nadal można
otworzyć z listy. Przy połączonym komputerze odczyt rekordu w przygotowaniu
sprawdza jego aktualny stan w domu, gdy ten jest dostępny. Niepewny wynik nie powoduje
automatycznego ponownego wysłania promptu z nowym kluczem. Lokalny szkic pozostaje
do potwierdzenia wyniku, a standardowe odzyskiwanie szkicu sprawdza dostarczenie.
Gdy gateway jednoznacznie odrzuci przygotowanie, klient pozostawia treść i pliki
w edytowalnym szkicu. Kolejne wysłanie ma nowy identyfikator.
Jednoznaczne odrzucenie POST przed przyjęciem zadania (400/403/413/429) pozwala
użytkownikowi ponowić wysyłkę z tym samym niezmiennym formularzem i identyfikatorem.
Utrata odpowiedzi ani brak wpisu GET nie uprawniają do takiego ponowienia.
Po utworzeniu wątku klient zachowuje listę pod pierwszą wiadomością w bieżącej
sesji aplikacji (cache do 40 przygotowań, czyszczony przy zmianie gatewaya).
Postęp nie trafia do wejścia modelu ani trwałego transkryptu; odświeżenie strony
gotowego wątku nie odtwarza tej listy z historii.

## Archiwizacja po merge

`ThreadDefaults.auto_archive_on_merge` jest opcjonalnym booleanem: brak w ustawieniach
konta oznacza wyłączenie, a brak w ustawieniach projektu — dziedziczenie z konta.
Ustawienia korzystają z istniejących wersjonowanych zapisów `UpdateUserSettings`
i `UpdateProjectSettings` oraz zmian overview.
`Thread.auto_archive_on_merge` to niezależne, opcjonalne nadpisanie wątku.
`UpdateThread.auto_archive_on_merge` zapisuje je, a `reset_auto_archive_on_merge`
usuwa nadpisanie; jednoczesne podanie obu jest odrzucane. BFF przekazuje oba pola
przez istniejący endpoint ustawień wątku. Klient pokazuje wartość efektywną w kolejności
wątek → projekt → konto → wyłączone; nie zapisuje rozstrzygniętej wartości przy tworzeniu.
Powód `Thread.archived_by = merge` identyfikuje automatyczną archiwizację.
Warunki po stronie gatewaya: [github.md](github.md), interfejs: [threads.md](threads.md#automatyczna-archiwizacja-po-merge).

## Archiwizacja bezczynnych wątków

`UserSettings.thread_auto_archive` i `UpdateUserSettingsRequest.thread_auto_archive`
(pole **908**) zawierają `ThreadAutoArchiveSettings.inactive_thread_days` (**1**).
Brak ustawienia lub `0` wyłącza regułę. Gateway przyjmuje `1–36500` dni.
Sekcję przenoszą istniejące wersjonowane zapisy ustawień, BFF, zmiany overview
i synchronizacja konfiguracji. Gateway ponownie sprawdza ustawienie oraz stan
całej rodziny wątków w transakcji archiwizacji. Wątek główny i zamknięte z nim
samodzielne wątki otrzymują `Thread.archived_by = inactivity`, a wątki boczne zachowują powód `cascade`.
[Zasady archiwizacji](threads.md#automatyczna-archiwizacja-po-okresie-bezczynności)

## Powiadomienia agenta o pull requestach

Opcjonalne `ThreadDefaults.notify_on_linked_pull_requests` jest domyślnie włączone
na koncie. Projekt dziedziczy wartość konta lub zapisuje jawne `true` albo `false`.
Pole korzysta z wersjonowanych `UpdateUserSettings` i `UpdateProjectSettings`,
zmian overview oraz wspólnej konfiguracji połączonych komputerów. Usunięcie wartości
przywraca domyślne zachowanie konta lub dziedziczenie w projekcie.
W web i desktop ustawienie **Notify agent about pull requests** znajduje się w
**Settings → Threads → Conversation** oraz w zakładce **Threads** w ustawieniach projektu.

## Proponowane odpowiedzi

Agent może zakończyć odpowiedź maksymalnie trzema linkami `[Create the PR](canopy:reply)`.
Każdy link zajmuje osobny akapit lub linię końcowego bloku. Etykieta to pełna treść
wiadomości wysyłanej po kliknięciu, w języku rozmowy. Parser `domain/reply-suggestions`
rozpoznaje wyłącznie końcowe akapity najwyższego poziomu; kod, cytaty, listy i zwykłe
linki pozostają treścią. Etykieta ma do 500 znaków, bez formatowania, znaków sterujących
ani komend `!` i `/goal`. Historia zachowuje oryginalny Markdown.

Web, Desktop i mobile pokazują propozycje pod zakończoną turą. Kliknięcie wysyła
`SendMessage` z `reply_suggestion_item_id` i nowym kluczem idempotencji.
Model, wysiłek, szybkość i uprawnienia wynikają z [wyborów następnej tury](#wybory-następnej-tury)
tak samo jak przy ręcznym wysłaniu wiadomości. Jeśli użytkownik wybrał inną instancję,
`SwitchThreadProvider` wysyła propozycję razem ze zmianą profilu lub dostawcy.
Tekst, załączniki i cytaty szkicu pozostają w kompozytorze.

Przy włączonym [Playful mode](#wskazówki-dla-agenta) aktywne przyciski wyróżniają
skróty, np. `Zerg it`. Kliknięcie w dowolnym miejscu przycisku wysyła oryginalną
etykietę i stan `playful_mode` z chwili wyboru. Gateway sprawdza treść propozycji
i zapisuje wyróżnienia w wysłanej wiadomości. Wskazówki dopisuje tylko do tekstu
dla workera. Wybór propozycji nadal nie oznacza, że jej tekst napisał właściciel.

Wybór natychmiast blokuje pozostałe przyciski. Po niepewnym wyniku klient ponawia
to samo żądanie z pierwotnymi ustawieniami i kluczem idempotencji. Każda kolejna wiadomość,
także zakolejkowana albo steered, unieważnia poprzednią grupę. Nieaktywne propozycje
pozostają w historii, ale nie można ich wysłać.

Wpisy kolejki z `withdrawn = consumed` lub `steered` nie zastępują ostatniej własnej
tury przy sprawdzaniu propozycji. Wiadomość już odebrana przez agenta albo dołączona
do bieżącej tury nie blokuje jej późniejszej odpowiedzi. Dostarczone wejście po
źródłowej odpowiedzi nadal unieważnia propozycje. Usunięty wpis użytkownika
(`withdrawn = deleted`) zachowuje dotychczasowe unieważnienie.
Porzucone steery notatek platformy zachowują w API stan `dropped`, zamiast `accepted`;
starsza notatka nie blokuje propozycji z późniejszej odpowiedzi. Zwykłe porzucone
wiadomości nadal mają stan oczekiwania na przeniesienie do kolejki.

Gateway pod blokadą przyjęcia wiadomości sprawdza właściciela, źródłowy item, dokładną
treść propozycji i aktualność ostatniej zakończonej własnej tury. Stare, odziedziczone,
cofnięte oraz niezakończone źródła są odrzucane. Dzięki temu przeładowanie strony,
opóźniony klient i równoczesny wybór na dwóch urządzeniach nie przywracają starych akcji.
Opis przekazywania możliwości harnessom: [worker-config.md](worker-config.md).

## Wskaźnik kontekstu composera

Appearance → Interface → Context display steruje wszystkimi composerami istniejących
wątków web/desktop na urządzeniu. Domyślne Off ukrywa wskaźnik; Circle pokazuje
pierścień zajętości, Text liczbę użytych tokenów i limit, a Bar pasek z procentem.
Percentage pokazuje sam procent zaokrąglony w dół, zgodnie z kartą szczegółów.
W trybach Text i Percentage zmienione cyfry pojawiają się z animacją number pop-in.
Przy ograniczonym ruchu wartość zmienia się od razu. Przycisk obejmuje cały tekst z bocznymi odstępami.
Preferencja używa istniejącego magazynu urządzenia, reaguje na zmiany w innych kartach
i ma reset pola oraz strony Appearance. Wyszukiwarka ustawień znajduje ją przez
`context`, `window` i `tokens`.

Źródłem jest `Thread.context_usage` — osobny, trwały pomiar bieżącego kontekstu
przekazany przez harness, z aktualizacją przez `UsageUpdated.context_usage`.
Nie jest nim suma tokenów wątku ani tury. Brak użycia lub dodatniego limitu ukrywa
wskaźnik, zachowując stały slot, aby nadejście danych nie przesuwało kontrolek.
Po wznowieniu procesu Claude wskaźnik pokazuje ostatni pełny raport także podczas
tury, dopóki dostawca nie zgłosi kolejnego pomiaru z limitem lub go nie unieważni.
Hover, fokus klawiatury i dotknięcie otwierają szczegóły z dokładnymi liczbami
oraz informacją, że jest to ostatni raport providera bez bieżącego szkicu.
Warianty wizualne mają pełną etykietę dostępną dla czytników ekranu.
Pickery composera reagują na własne dostępne miejsce, także w wąskim panelu na
desktopie: najpierw ukrywają ozdobne ikony i strzałki, potem pokazują wysiłek jako
paski, a przy najmniejszej szerokości model jako znak providera. Pełne nazwy zostają
w dostępnych etykietach, podpowiedziach i otwieranych pickerach. Ustawienie Effort
display pozostaje niezmienione. Minimalna szerokość pary kontrolek zapobiega
nakładaniu. Poniżej 24 rem szerokości composera Steer/Queue zachowuje ikonę i menu,
Text układa licznik i limit w dwóch liniach, a Bar skraca pasek. Dodatkowe kontrolki,
np. informacja o załącznikach, mogą zawinąć pasek z zachowaniem miejsca na wysyłanie.
Skróty Steer i Queue działają w edytorze, a menu przycisku wysyłania pokazuje je obok obu trybów.
Prawa krawędź przycisku wysyłania pozostaje na miejscu. Przy zmianie akcji
przycisk animuje szerokość, etykietę i ikonę, a menu wyboru trybu płynnie
się rozwija lub zwija. Przy ograniczonym ruchu zmiana jest natychmiastowa.
Odczyt po kompaktowaniu i cofnięciu rozmowy: [transcript.md](transcript.md).

## Limity kont providerów

`InstanceOnWorker.usage` i `WorkerInstance.usage` mają ostatni snapshot oficjalnego
harnessu. `WatchOverview.worker` aktualizuje konkretny worker; Settings → Providers
scala usage bez dodatkowego odczytu listy. Mierniki, ostrzeżenia composera i karty
błędów web/desktop/mobile korzystają z `domain/provider-usage`. Brak raportu
nie oznacza zerowego użycia. Zasady źródeł i kredytów: [provider-accounts.md](provider-accounts.md#limity-planu-i-dodatkowe-użycie).

## Statystyki zużycia w web/desktop

Status połączenia w sekcji narzędzi szyny nawigacji (na samej górze tej sekcji,
nad limitami dostawców) w web i desktopie pokazuje samą kropkę,
bez etykiety tekstowej. W aplikacji mobilnej stopka sidebara pokazuje kropkę z etykietą
(„Connected”, „Reconnecting…”); samą kropkę zostawia tylko wariant kompaktowy.
Pełny stan pozostaje w dostępnej nazwie przycisku i podpowiedzi, a jego zmiany
są ogłaszane czytnikom ekranu. Kliknięcie kropki nadal otwiera szczegóły i ręczne ponowienie.
Lokalny desktop nadal pomija kropkę przy zdrowym połączeniu z własnym gatewayem.
Skrót do Workers pojawia się po wczytaniu pierwszego snapshotu dla zera lub wielu
workerów. Przy dokładnie jednym workerze skrót jest ukryty niezależnie od jego stanu.
Sekcja Workers jest dostępna z nawigacji Settings.
W szynie nawigacji skrót Workers jest samą ikoną; bursztynowa kropka oznacza, że część
workerów jest offline. Licznik („2 of 3 workers online”) jest w dostępnej nazwie
i podpowiedzi.
Panel Workers pokazuje nazwy i stany workerów ze strumienia overview, najpierw online.
Przy powtarzających się nazwach dopisuje komputer. Wiersz prowadzi do ustawień workera,
a „Add worker” otwiera kreator dodawania. Kliknięcie skrótu otwiera Settings → Workers.
Te akcje wymagają obsługi ustawień workerów przez gateway; bez niej skrót jest samym licznikiem.

Zębatka w stopce sidebara otwiera Settings bezpośrednio.
Pierwsza synchronizacja z gatewayem nie warunkuje otwarcia Settings.
Jeśli strona Settings została otwarta bezpośrednio podczas przerwy w połączeniu,
zamknięcie prowadzi do strony głównej.
Ikona Usage otwiera pełny raport nad bieżącą stroną. Najechanie na nią pokazuje podsumowanie
tokenów i kosztu w USD za ostatnie 30 dni kalendarzowych UTC. Panel pobiera dane przy
otwarciu i co 10 sekund w widocznej karcie. Cyfry obu liczników animują się przy
otwarciu i przy zmianie wartości, zgodnie z ustawieniem ograniczonego ruchu.
Najechanie myszą w oknie szerszym niż 40 rem na Usage, Workers, Updates lub Provider limits pokazuje
jeden panel naraz, bez przenoszenia fokusu. Kliknięcie ikony otwiera pełny widok: raport Usage,
Settings → Workers, Settings → App updates albo Settings → Providers. Panele nie mają osobnego
przycisku przejścia. Stuknięcie lub Enter na skrócie otwiera pełny widok.
Na skrócie **Provider limits** strzałka w dół otwiera podgląd z klawiatury,
a przytrzymanie otwiera go na ekranie dotykowym. Paski w podglądzie mają statyczne
etykiety dostępności z numerem konta, okresem i pozostałym limitem.
W układzie **Provider rings** te same akcje otwierają podgląd jednego dostawcy,
a kliknięcie lub Enter prowadzi bezpośrednio do Settings → Providers → Limits.
Host modalu pozostaje w AppShell niezależnie od szerokości sidebara;
otwarcie na telefonie zamyka nawigację. Starszy gateway bez `GetUsageStats`
nie pokazuje ikony Usage.
Używa wspólnego `Dialog`: natywnego ograniczenia fokusu,
Escape, powrotu fokusu do wyzwalacza i tokenów ruchu; na telefonie zajmuje cały ekran.
Kontrolki zachowują gęstość Settings, a pickery korzystają ze zwartej skali nakładek.

`features/usage` udostępnia widoki Cost i Tokens, okres Today / 7 / 30 / 90 days,
filtry providera, gatewaya, Requested speed i Activity, wykres dzienny oraz
zestawienie według workera, providera, modelu, żądanej prędkości, dnia, aktywności albo bota.
Domyślny podział **Worker** wyświetla się, gdy gateway zwróci dane dla tego
zestawienia. Przy starszej wersji gatewaya pierwszym podziałem jest **Provider**.
**Usage by activity** pokazuje zużycie wątków, advisora, botów, generowania pomocniczego
i nieprzypisanych raportów. **Breakdown → Activity** zestawia te kategorie
według wybranej miary. **Breakdown → Bot** sortuje boty według wybranej
miary. Lista **Activity** zawęża sumy, wykres dzienny i tabelę do wybranego
rodzaju aktywności albo jednego bota. Okres obejmuje dni kalendarzowe UTC łącznie z bieżącym dniem;
Today nie oznacza ruchomych 24 godzin. Dni na wykresie pokazują wartość
po wskazaniu, dotknięciu lub fokusie; klawiatura używa strzałek, Home i End.
Zestawienie dzienne udostępnia te same wartości w tabeli.
Kwoty USD są wyświetlane z dwoma miejscami po separatorze dziesiętnym.
Obliczenia i położenie punktów na wykresie korzystają z niezaokrąglonych kwot.
Podziałka osi kosztu pokazuje najwyżej dwa miejsca po separatorze, a odstęp między
jej znacznikami wynosi co najmniej cent.

Wykres liniowy pokazuje osobne serie providerów ze wspólną skalą pionową,
cienkimi, wygładzonymi liniami i delikatnym wypełnieniem. Krzywe przechodzą
przez rzeczywiste punkty; interpolacja monotoniczna nie tworzy dodatkowych ekstremów
ani wartości ujemnych. Wypełnienie używa tej samej krzywej, a luki pozostają rozdzielone.
Claude ma przygaszoną terakotę,
Codex chłodny szaroniebieski, a Grok ciepły szary; odcienie dostosowują się do motywu.
Logotypy w filtrze, legendzie i tabeli zachowują oryginalne kolory:
Claude pomarańczowy, Codex czarny, Grok biały, z kontrastowym tłem.
Znacznik obok nazwy w legendzie łączy ją z odcieniem serii. Legenda podaje wartości
providerów dla wskazanego dnia; nagłówek sumę tego dnia. Domyślnie wybrany jest
ostatni dzień. Nieznany koszt pozostaje przerwą w serii, bez łączenia przez lukę
ani przedstawiania braku wyceny jako zera. Pojedynczy dzień pozostaje widoczny
jako punkt. Nazwy i wartości są dostępne bez rozpoznawania koloru.
Dane per dzień/provider pochodzą z `UsageDay.providers`, agregowanych
z istniejących koszyków bez dodatkowych zapytań.

`GET /api/usage?days=30&provider=&computerId=` wywołuje owner-scoped
`GetUsageStats` i zwraca protobuf JSON z `Cache-Control: no-store`.
BFF przyjmuje wyłącznie okresy 1, 7, 30 i 90. Modal pobiera dane przy otwarciu,
zmianie filtra, ręcznym Refresh i co 10 sekund w widocznej karcie. Po powrocie
do karty odświeża dane od razu. W danym zestawie filtrów wykonuje jeden odczyt
naraz. Zmiana filtrów i zamknięcie przerywają odczyt po stronie klienta. Podczas
odświeżania modal zachowuje ostatnią udaną odpowiedź wraz z pozycją przewinięcia.
Zmiana widoku Cost / Tokens korzysta z już pobranej odpowiedzi.
Opcjonalny parametr `requestedServiceTier` filtruje żądaną prędkość:
brak parametru oznacza wszystkie, pusty parametr Unknown, `default` Standard.
Fast, Ultrafast i natywne identyfikatory (np. `priority`) pozostają osobne.
Zestawienie Speed oraz filtr opisują wybór utrwalony dla wykonania, nie
potwierdzony tryb naliczania opłaty; modal jawnie wyjaśnia tę różnicę.
UI nie stosuje własnych mnożników prędkości; kwoty wyprowadza gateway z zapisanych
pomiarów. Późniejsza zmiana ustawień wątku nie zmienia klasyfikacji wcześniejszego zużycia.

Parametry `activityKind` i `botId` przekazują filtry aktywności i identyfikatora
bota. Starszy gateway bez `supportsActivityBreakdown` pokazuje dotychczasowe
filtry i zestawienia. Informacja o nieprzypisanym zużyciu jest widoczna także
po wybraniu jednego bota. Szczegóły przypisania: [usage.md](usage.md).

Widok Cost używa `effectiveCostUsd` w podsumowaniu, na wykresie i w podziałach.
Gateway dla każdego raportu wybiera kompletny Reported cost (również znane zero),
następnie kompletny Estimated API cost, a przy braku obu pozostawia koszt nieznany.
Przy częściowym pokryciu podsumowanie podaje liczbę raportów bez kompletnego
kosztu z `unknownEffectiveCostReports`. Kwoty są wyświetlane bez dopisku
o częściowym pokryciu. Brak znanej kwoty jest widoczny jako **Unknown** i
przerwa w serii. Znane zero jest widoczne jako kwota zerowa.

Odpowiedź BFF przenosi również niezależne sumy zgłoszonych kosztów i szacunków
według stawek API modeli. Przeglądarka nie przelicza kwot ani nie pobiera cennika.
Zmiana Cost / Tokens używa jednej odpowiedzi.
Liczniki Input, Output, Cache read, Cache write i Reasoning nie są sumowane podwójnie: cache jest
częścią input, reasoning częścią output, a Total tokens to input + output.
Szczegóły tokenów zależą od danych providera.

**Recording gateways** pokazuje dla każdego gatewaya początek rejestrowania,
ostatni raport i stan: aktualne dane, synchronizacja, wymagane uaktualnienie,
wymagane bezpośrednie połączenie, ostatnie zapisane dane albo offline.
Niepełna partia synchronizacji pozostaje oznaczona do jej zakończenia.
Brak wcześniejszych danych oraz nieznany koszt nie są przedstawiane jako awaria
połączenia. Pusty zakres i błąd odczytu mają osobne stany z podpowiedzią zmiany
filtrów albo ponowieniem.

## Szkice kompozytora i przekazywanie między urządzeniami

Status gałęzi rozwojowej (2026-12-04). W istniejącym wątku web i Desktop wiążą
potwierdzenie wysłania z identyfikatorami szkicu i wysyłki także po odtworzeniu
stanu kompozytora. Potwierdzenie usuwa wysłaną treść, a późniejsze edycje
zachowuje pod nowym identyfikatorem.

`@canopy/domain/composer-drafts` jest wspólnym magazynem lokalnym. Klucz to wątek,
`(project_id, workspace_id, parent_thread_id)` wątku bocznego albo pusty cel zwykłego
nowego wątku. Zmiana projektu lub workera zachowuje szkic. Formularz przy wysłaniu
zapisuje wybraną lokalizację w niezmiennym żądaniu. Przy wczytaniu magazynu klient
przywraca najnowszy wcześniejszy szkic nowego wątku przypisany do lokalizacji, jeśli
brakuje wspólnego szkicu. Odzyskana oczekująca wysyłka zachowuje pierwotne żądanie.

Web/desktop zapisuje osobny protobuf JSON celu w localStorage rozdzielonym według
`client_preferences_scope`; zdarzenie `storage` aktualizuje pozostałe karty.
Mobile zapisuje osobny plik celu atomowo w Documents, według parowania i certyfikatu. Magazyn ma do 100 szkiców,
4 MiB i retencję 30 dni. Przy wczytaniu klient usuwa z urządzenia wygasły wpis,
jeśli nadal zawiera odczytaną treść. Po przekroczeniu limitów sprząta najstarsze szkice.
Migracja zbiorczego klucza lub pliku uzupełnia brakujące cele z zachowaniem daty szkicu.
Klient usuwa źródło dopiero po potwierdzeniu wszystkich zapisów. Po błędzie ponawia zapis
przy kolejnym opróżnieniu magazynu lub po uruchomieniu aplikacji.

Szkic zawiera tekst, wzmianki, cytaty z notatkami i zakresami, metadane plików oraz jawne
wybory modelu, wysiłku i uprawnień. Korzysta z dotychczasowych `AttachmentDraft`
i `QuoteDrafts`; osobny magazyn `permission-drafts` zastępuje wspólny stan szkicu.
Gotowe pliki odtwarzają się po ID bez uploadu. Niedokończony upload po restarcie
ma błąd z instrukcją ponownego dodania pliku. Usunięcie treści i wszystkich plików
usuwa szkic; udane wysłanie czyści go. Znacznik `Draft` w sidebarze ma stałą rezerwę
szerokości. Nieotwarty wątek ze szkicem lokalnym albo z innego urządzenia ma fioletowe
tło i obrys; oczekująca interakcja zachowuje pierwszeństwo. Obserwacja lokalna dotyczy
klucza danego wątku, bez dodatkowych odczytów sieciowych.
`apply(draft, replace)` przyjmuje przejęty szkic gatewaya.

Lokalne `WebComposerDraft.snapshot()` / `restore(snapshot)` zachowują tekst, wzmianki,
cytaty, gotowe pliki i jawne wybory niezależnie od handoffu. Pozwala to zachować
bieżący szkic przed odtworzeniem wysłanej wiadomości i później zamienić oba szkice
(„Swap drafts”). Przywrócenie nadaje nowy `client_request_id`, ale nie cofa ID ani
rewizji gatewaya. Oczekujące wysłanie i niedokończone uploady blokują przywracanie;
kopie plików odwołują się do uploadów, bez przejmowania lokalnych URL podglądu.

Gateway otrzymuje automatyczną kopię po 1,5 s bez edycji, przy utracie fokusu,
opuszczeniu kompozytora i przejściu aplikacji w tło. Nie ma akcji przekazania ani
żądania przy każdym znaku. Zapis lokalny
jest opóźniony o 250 ms i opróżniany przy opuszczaniu. Operacja oczekującego wysłania
zachowuje lokalnie niezmienny payload i idempotency key; ponowienie po restarcie
nie zmienia steer/queue ani ustawień. Taki szkic czeka na rozstrzygnięcie wysłania,
zanim można go przekazać dalej.

Wysyłka nie wymaga `SaveComposerDraft` ani odpowiedzi zapisu już w toku: jeden `SendMessage` lub `CreateThread`
przenosi treść i opcjonalną rewizję ostatniego zapisu. Limit handoffu ani błąd
jego zapisu nie blokują zwykłego wysyłania. Po przywróceniu szkicu zapisanego wcześniej
dla konkretnej lokalizacji klient aktualizuje cel jego istniejącej kopii w gatewayu
przed rozpoczęciem nowej wysyłki. Krótka transakcja kontroluje rewizję
i rezerwuje receipt, dostawa odbywa się poza transakcją, a druga krótka transakcja
zapisuje wynik. SQL nie utrzymuje połączenia ani blokady wątku podczas zdalnego RPC,
pump lub steer; nie ma blokady doradczej właściciela.
Receipt zawiera skrót SHA-256 żądania, bez tekstu i plików; odpowiedź odtwarza
istniejąca idempotencja wiadomości/tworzenia wątku. Spóźniony zapis nie odtwarza
wysłanej treści w gatewayu ani w lokalnym kompozytorze.
Jednoznaczna odmowa zwalnia rezerwację i kompozytor, także przy `Internal`
lub `FailedPrecondition`. Wyłącznie timeout/utrata połączenia zachowują oczekujący
request. `Edit draft` przerywa ponawianie i zachowuje treść z nowym ID szkicu oraz
wysyłki; `Discard draft` usuwa lokalną treść. Obie akcje uprzedzają o możliwym
wcześniejszym wysłaniu i zlecają usunięcie blokady niepotwierdzonej wysyłki w gatewayu.
Nieznany wynik zdalny zachowuje blokadę przejęcia do ponowienia lub jawnego usunięcia;
znana odmowa dostępności komputera zwalnia ją od razu.
Zawieszony fetch formularza tworzenia wątku jest przerywany po 110 s, aby odsłonić
akcje odzyskania szkicu bez odświeżania aplikacji.
Zmiana wątku nie anuluje wysyłki; jej wynik czyści trwały szkic także po nawigacji.
Kompozytor wybiera obiekt szkicu przed renderem i zachowuje go przez wygaszanie
poprzedniego widoku. Końcowy zapis lokalny i synchronizacja dotyczą opuszczanego
wątku, bez ponownego odczytu derived należącego do nieaktywnego komponentu.
Po otwarciu oczekującego szkicu `GetComposerDraftDelivery` sprawdza receipt i natywne
przyjęcie wiadomości, bez ponownego wysłania. Web i desktop w istniejącym wątku
pokazują stan sprawdzania pod kompozytorem. Potwierdzenie czyści szkic i przywraca
edytor. Gdy wynik pozostaje nieznany i gateway nie zgłasza aktywnej próby,
**Retry sending** ponawia zapisane żądanie z tym samym identyfikatorem i trybem
dostarczenia. Dostępne są też **Edit draft** i **Discard draft**. W czasie
wysyłania klient pokazuje postęp w przycisku akcji kompozytora.
Po przejęciu szkicu przez inne urządzenie źródło czyści wyłącznie kopię zgodną
z ostatnim zatwierdzonym zapisem o przejętej rewizji. Późniejsze edycje zachowuje
pod nowym ID wraz z plikami i cytatami; pokazuje cichą informację o przejęciu.
Beztreściowy receipt przejęcia jest prywatny dla właściciela i źródłowego urządzenia,
ważny 30 dni, niezależny od późniejszego zapisu lub wysłania na odbiorcy.

Formularze nowego wątku i wątku bocznego przywracają LF przed walidacją
zakresów UTF-16 wzmianek, odnośników do załączników i cytatów. Dzięki temu
konwersja końców linii na CRLF w `multipart/form-data` nie przesuwa tych zakresów.

| RPC | Kontrakt |
| --- | --- |
| `SaveComposerDraft` | `draft`, `expected_revision`, `mutation_id`; CAS i idempotentne ponowienie przez to samo urządzenie |
| `ListComposerDrafts` | szkice innych urządzeń właściciela; opcjonalnie jeden wątek; strony domyślnie 20, maksymalnie 50; keyset token i `change_revision`; `source_draft_ids` (do 100) zwraca receipty przejęcia, `thread_ids` daje komplet znaczników bez tekstu |
| `ContinueComposerDraft` | ID, rewizja, urządzenie docelowe i mutacja; blokada wiersza, jeden zwycięzca, odzyskanie wyniku na tym samym urządzeniu |
| `DeleteComposerDraft` | ID, rewizja i urządzenie bieżącego posiadacza; usunięcie treści i referencji plików |
| `WatchComposerDrafts` | rewizja właściciela i opcjonalny identyfikator urządzenia, bez treści i pełnych snapshotów; po zatwierdzeniu zapisu hub budzi subskrybentów, bez pollingu DB; reconnect podaje `after_revision` i odczytuje trwały licznik |
| `GetComposerDraftDelivery` | ID szkicu, `client_request_id` i cel; owner-scoped odczyt `confirmed` / `in_flight`, z routingiem do domu zdalnego wątku; nie ponawia wysyłki |

Zakładka `Drafts` z licznikiem jest przyłączona do górnej krawędzi kompozytora.
Nie renderuje się bez dostępnych szkiców. Panel zawiera szkice innych
urządzeń dla celu kompozytora (w tym wspólnego celu nowego wątku), bez
modala, pustego stanu ani ręcznego odświeżania. Każdy wiersz ma jednoliniowy podgląd,
liczbę załączników, urządzenie, względny czas i `Discard draft` (×).
Kliknięcie wiersza przenosi szkic do pustego kompozytora. `Append draft`
dodaje go do istniejącej treści, przesuwając zakresy
wzmianek i cytatów. `Replace local draft` jest jawną alternatywą. Po przejęciu źródło
znika z pozostałych list. Zakładka zastępuje osobny wskaźnik `Draft from …`.
Załączniki przechodzą po ID. Współdzielony cache domyka strony do limitu 100 szkiców,
aby licznik uwzględniał również cele poza pierwszą stroną. BFF prosi o pierwszą
rewizję także przy zgodnym kursorze. Web pomija rewizję już wczytaną oraz przesuwa
kursor listy bez odczytu, gdy następna rewizja dotyczy wyłącznie zapisu z tego
urządzenia. Luka, przejęcie lub zmiana z innego urządzenia odświeża listę.
Oba klienty rezerwują stały slot 32 px/punkty na zakładkę. Web rozwija istniejący
niemodalny popover w warstwie wierzchniej, mobile używa portalu zakotwiczonego
w ramce; bez szczeliny i bez zmiany wysokości osi przy rozwijaniu.
Niepusty kompozytor pokazuje wybór dopisania lub jawnego zastąpienia w wybranym wierszu.
Szkice innych wątków pozostają dostępne przez znaczniki sidebara.
Web ponawia zerwany stream z opóźnieniem rosnącym od 2 do 60 s, zachowując kursor;
samo ponowienie połączenia nie przeładowuje listy.
Lista nie blokuje wierszy szkiców; pomija szkice z zatwierdzonym znacznikiem trwającej wysyłki.
Przejęcie rezerwuje docelowy kompozytor do zapisania wyniku; w tym czasie wysyłka,
kolejne przejęcie i lokalne przywracanie czekają, więc nie gubią przejętego szkicu.

`SendMessage` i `CreateThread` przyjmują `draft_id` i `draft_revision` (920/921).
`CreateThread.initial_quotes` (922) obsługuje cytaty pierwszej wiadomości. Rewizja
przekazanego szkicu jest sprawdzana przed wysłaniem; starsza rewizja zapisu jest
akceptowana tylko przy tym samym kluczu wysyłki. Przejęcie odnawia ten klucz,
więc stara rewizja źródła nie dociera do workera. Szkic nowego wątku może
przechowywać wybrany profil Sandbox. Zapis z pominiętym profilem zachowuje wybór
przez odmowę zapisu, chyba że klient jawnie przesyła `clear_sandbox_profile`.
Przed `CreateThread` i `CreateThreadWithProgress` gateway porównuje ID i snapshot
z aktualnym katalogiem właściciela. Rozbieżność zatrzymuje wysyłkę i wymaga
ponownego wyboru profilu. Oczekiwany digest towarzyszy utworzeniu także na
połączonym komputerze oraz w ponowieniach wysyłki. Payload do 512 KiB, tekst do 100 000 znaków, do 20 załączników, 100 rekordów
właściciela i 30 dni retencji niewysłanej treści. Pruning nie usuwa rozpoczętych
wysyłek; małe receipty usuwa 30 dni po wysłaniu, bez usuwania natywnej deduplikacji.
Treść jest prywatna, nigdy logowana ani dołączana do
historii przed wysłaniem. Zasada domu dla zdalnych celów: [linked-computers.md](linked-computers.md#dom-szkiców).

Panel wątku ma własny odczyt `GetThreadPanel(GetThreadRequest)` w zakresie
właściciela. Zwraca `ThreadPanel`: bezpieczne metadane connectorów i grantów
projektu oraz harmonogramy domu. `SetThreadConnectorGrant` z `project_scope`
zmienia pojedynczy grant projektu z kontrolą rewizji i zwraca odświeżony panel. BFF udostępnia je
jako `GET/PUT /api/threads/:id/panel`; mobile używa tych samych RPC bezpośrednio.
Połączone gatewaye negocjują `remote_thread_panel_v1`; cache odpowiedzi po utracie
domu oznaczamy `stale`, a brak ostatniej odpowiedzi także `unavailable`.
Żadne poświadczenia ani endpointy connectorów nie wchodzą do tego DTO.

## Moduły workspace'u wątku

`features/workspace` utrzymuje rozmowę jako pierwszą kartę oraz karty plików,
pełnego PR i wyniku zadania w tle. Jeden czysty podgląd pliku na wątek może
zostać zastąpiony; Keep tab, dwuklik lub pierwsza edycja go utrwalają. Klucz
zasobu obejmuje kwalifikowane id i zakres wątku. Zamykanie kart nie usuwa PR
ani zadań. Karty korzystają z owner-scoped RPC i wspólnego cache zapytań;
nie powstaje drugi watch historii. Nieaktywne pełne moduły są odmontowane.

Podsumowanie jest osobną kartą/pigułką w obszarze rozmowy. Wiersz PR lub zadania
otwiera pełny zasób jako kartę; `?pr=` zachowuje to samo znaczenie. PR utrzymuje
Summary/Timeline/Code i dotychczasowe akcje. Granty connectorów nadal obejmują
workera i wszystkie jego wątki; sekrety i lineage pozostają w podsumowaniu,
a oczekujące interakcje przy rozmowie.

`ThreadState` przyjmuje początek, zakończenie i reset aktywności automatyzacji
wyłącznie z żywego watcha bieżącego wątku. `AutomaticPreview` uwzględnia
trwające wywołania, turę i workera. Zakończenie tury lub przejście agenta do
innej pracy bez podglądu usuwa miniaturę. Przy otwieraniu wątku i wznowieniu
z kursorem BFF ustawia `WatchThreadRequest.include_preview_activity`. Gateway
może wskazać aktywne wywołanie lub jego źródło do 15 sekund po zakończeniu
ostatniej akcji w tej turze.
Gateway buforuje nowe sygnały aktywności także podczas odczytu i wysyłania
pierwszego snapshotu do obserwatora. Kolejne partie historii w tym samym
połączeniu zachowują przyjętą aktywność. Zmiana epoki historii ją usuwa.

Dla zadań w wątku `AgentPreviewMini` wyświetla obraz tylko do odczytu z limitem
15 klatek/s dla Browser, Desktop i Device. Powiększenie obrazu z wątku w czacie bota pozwala
na 60 klatek/s w ramach tej samej subskrypcji. Gdy Desktop zwraca zrzut, Mini może pokazać
dokładnie ten obraz. Kolejne operacje w tym samym zakresie zachowują subskrypcję.
Samo zakończenie wywołania nie wstrzymuje odbioru klatek. Jeśli worker
jeszcze nie przysłał obrazu, Mini nadal pokazuje stan oczekiwania.
Minimizacja pozostaje w pamięci sesji klienta per wątek. Otwarcie Mini
w sidebarze przekazuje potwierdzony cel do ręcznego Preview i przenosi fokus
na jego pasek narzędzi. Zrzut bez powiązanego okna pozostaje tylko do odczytu.
Ukrycie, offline, odebranie grantu lub archiwizacja kończą watch.

Prawy panel web/desktop łączy Files (drzewo otwierające karty plików), Diff
(lista zmian Git otwierająca wspólną kartę diffów) i Preview
(Browser/Desktop/Device). Otwarcie i szerokość Files są stanem urządzenia;
tryb panelu i szerokość Preview — stanem pamięci strony. Na wąskim ekranie
panel otwiera arkusz. Podgląd automatyzacji jest oddzielony od zastępowalnej
karty pliku i nie zmienia jej stanu. Browser pokazuje karty sesji i pozwala
przełączyć aktywną kartę z paska Preview. Zachowuje ustawiony viewport przy
zmianie szerokości panelu; jego szerokość i wysokość zmienia się wyłącznie przez
jawne pola lub uchwyty w pasku Preview. Natywny mobile
zachowuje arkusze Thread details i Files. Układ, fokus i cykl życia Preview:
[workspace.md](workspace.md#panel-filespreview).

Workspace ogranicza czyste treści do 16 MiB i czterech rozgrzanych plików na webie
(8 MiB i dwóch na mobile); szkice mają osobny wspólny limit 4 MiB. Ukryte widoki
nie utrzymują edytora, wykonawcy składni ani obserwatorów geometrii. Zmiana karty
anuluje odczyt, a anulowanie HTTP odczytu pliku dochodzi przez BFF do RPC.
Otwarte pliki dzielą bounded obserwację zakresu; invalidacja nieaktywnego pliku
oznacza go do rewalidacji przy ponownym wejściu, bez odczytu w tle.

Utrata dostępu do wątku zamyka stream i retry, usuwa jego karty, treści i tokeny,
także gdy odmontowywany komponent nadal trzyma dokument. Unpair/reset zakresu
czyści wszystkie dokumenty i kursory; późna odpowiedź mutacji nie odtwarza cache.
Zmiana tożsamości katalogu zachowuje stary szkic i blokuje zapis. Dopiero jawne
porzucenie zmian oraz Reload akceptują plik z nowego korzenia. Skróty workspace'u
nie przechwytują klawiszy podczas kompozycji IME.

## Odczyty panelu

`ListArchivedThreads` łączy lokalne strony z zatwierdzonymi metadanymi luster,
więc lista i licznik obejmują te same widoczne domy.

Desktop w obu trybach używa dołączonego lokalnego BFF. W remote uwierzytelnia się
owner-scoped poświadczeniem desktopu przez przypięty TLS Network access, bez
tokenu usługi zdalnego webu. `GetClientCapabilities` negocjuje protokół oraz metody;
brakujące funkcje są ukryte lub pokazują stan aktualizacji. SPA negocjuje przy starcie, przy każdej
zmianie połączenia overview (restart, aktualizacja, odwołanie), po powrocie do karty, jeśli od ostatniej udanej negocjacji minęła minuta
i co 5 min jako rezerwa. BFF trybu remote używa udanej negocjacji przez 60 s i negocjuje od razu po
wywołaniu zakończonym Unavailable, Unimplemented lub Unauthenticated; każde RPC pozostaje
uwierzytelnione. Gateway podaje nazwę z tożsamości, bez pełnego snapshotu komputerów. Różnica numerów buildów
przy zgodnym protokole nie jest błędem. [Projekt i migracja](desktop-remote-frontend.md).

## Diagnostics

Settings → Diagnostics w grupie System pokazuje lokalny gateway i wszystkie połączone
komputery; web, desktop i mobile korzystają z tego samego kontraktu.
`GetDiagnostics` zwraca overview, a `GetComputerDiagnostics` stronicowane szczegóły
RPC (maks. 32 metody), sortowane i filtrowane na domu. Zakresy to 1 min, 15 min,
1 h i 24 h. Shared query współdzieli odświeżanie overview co 5 s i szczegółów co
10 s; widoczna partia zachowuje tożsamości wierszy do następnej zmiany sortowania.

Szczegóły obejmują pętlę zdarzeń, CPU/RSS/heap, pulę DB, ingest, subskrypcje
i governor procesów. Rodziny zapytań mają wyłącznie etykiety z allowlisty;
SQL, parametry i błędy sterownika nie trafiają do metryk. Najwyżej 10 rodzin
jest sortowanych po execute p95; osobne rozkłady reserve/execute/release
i transakcji są dostępne również w szczegółach lokalnego RPC. Niepełne pomiary
są oznaczane, a odtworzona historia nie udaje bieżącego stanu procesu.

Odczyty są owner-scoped. Bezpośredni komputer tego samego właściciela udostępnia
diagnostykę przez `diagnostics_v1`; onward wymaga odwoływalnego grantu na domu
(`GetDiagnosticsGrants`, `SetDiagnosticsGrant`). Wewnętrzny odczyt linked zwraca
wyłącznie lokalne dane, bez rekurencyjnego zbierania. Offline i starsza wersja
pozostają osobnymi kartami. Trwała historia, oznaczenie luk, ograniczenia kosztu
i brak pomiaru publicznych payloadów: [diagnostics.md](diagnostics.md).

`SubmitDiagnostics` przyjmuje stałe serie BFF/klientów po auth, z deduplikacją
sesji/sekwencji, kontrolą epoch i wspólnym limitem 60 KiB/min na nadawcę. Dane
klientów pozostają osobno od metryk gatewaya. `PrepareDiagnosticsReport` daje
zredagowany podgląd JSON/Markdown do 256 KiB. `InvestigateDiagnostics` wymaga
podpisanego podglądu i jawnego wyboru istniejącego projektu/workspace/workera
na tym domu; atomowo tworzy zwykły wątek ASK z załącznikiem i receipt idempotencji.
`ResetDiagnostics` utrwala baseline wybranego procesu przed ACK, bez zmiany
runtime governora. Reset linked wymaga bezpośredniego połączenia
z `diagnostics_v1`. Wywołania linked dla `ControlDiagnosticsTrace`
i `ExportDiagnosticsTrace` wymagają `diagnostics_trace_v1` i również działają
wyłącznie bezpośrednio, bez relay.

## Ikony

Favicon, apple-touch-icon, nazwa manifestu i sufiks tytułów stron odzwierciedlają
kanał wersji działającego gatewaya (`Canopy`, `Canopy (Beta)`, `Canopy (Nightly)`),
nie preferencję aktualizacji. BFF rozpoznaje go przez `GetClientCapabilities`
i podaje w HTML przed startem SPA. Manifest jest dynamiczny, z `no-store`;
grafiki kanałów mają osobne URL. Rezerwy przy niedostępności gatewaya i generator
zasobów: [release.md](release.md#ikony-kanałów).

`@canopy/ui/icons` eksportuje mapę `icons`: stabilna nazwa semantyczna → tablica ścieżek `d`.
Wszystkie 87 nazw `IconName` używa Tabler outline (MIT), z `@iconify-json/tabler` 1.2.43.
Wspólny `iconStyle` definiuje viewBox 24×24 i stroke 2.25 (1.5 px przy rozmiarze 16 px).
Webowy `Icon`, mobilny `Icon` i wzmianki renderują jeden obrys bez wypełnienia.
Geometria w `packages/ui/src/icons.ts` zawiera wyłącznie zweryfikowane dane ścieżek;
komentarze wskazują nazwy źródłowych glifów. Licencja i źródło:
`packages/ui/THIRD_PARTY_NOTICES.md`. Logotypy dostawców i konektorów pozostają osobne.

Webowy `Icon` domyślnie używa `--icon-muted`: zinc-500 w jasnym i zinc-400 w ciemnym schemacie.
Hover, aktywacja, fokus klawiatury i wybrany/rozwinięty stan kontrolki ustawiają
`--icon-emphasis` (odpowiednio zinc-700 / zinc-300), również w nagłówkach i nawigacji.
`tone="inherit"` zachowuje kolor semantycznego statusu lub kontrast głównej akcji;
jawne klasy koloru nadal mają pierwszeństwo. Przycisk Thread details używa
`information-circle`; osobne zwinięcie/przywrócenie panelu używa `panel-right`
(`layout-sidebar-right`, czyli obrysu okna z prawym panelem). `view-columns` używa tego
samego glifu w komendach i aplikacji mobilnej; `sidebar` używa `layout-sidebar`.

## Synchronizacja wątku

W osobnym oknie rozmowy `FloatingConversation` korzysta z tych samych tras,
strumieni i kontrolek rozmowy co główne okno. Wyświetla bieżące wiadomości
bez nawigacji, powtórnego mini Preview i obsługi głosu. Pole wiadomości
wątku rozwija się przy pisaniu lub pytaniu wymagającym odpowiedzi.
Gdy okno przepuszcza kliknięcia, pasek tytułu korzysta z tej samej akcji
zatrzymania co pole wiadomości. [Okna i sesja Desktop](desktop.md#okna-i-sesja)

`GetThreadSyncDiagnostics` ma addytywny tryb `summary_only`: zwraca `computers`
z pełnymi licznikami dla każdego domu oraz osiągalnością z runtime łącza.
Nie pobiera ani nie dekoduje historii wątków. `computer_node_id` ogranicza
stronicowane `entries` do wybranego komputera, a `attention_only` pomija gotowe
wątki. Tytuły pochodzą z `thread_metadata` bieżącej generacji lustra;
brak metadanych pokazuje „Untitled thread”. Wszystkie złączenia filtrują właściciela,
także przy identycznych id domu i wątku u innych właścicieli. Domyślny odczyt
zachowuje dotychczasowe stronicowanie i znaczenie liczników dla starszych klientów.
Wspólne `domain/thread-sync-display.ts` łączy strony z podsumowaniami komputerów
i określa statusy, liczniki oraz teksty dla web/desktop i mobile.

Nagłówek wątku pokazuje synchronizację ikoną `arrow-path` w istniejącym miejscu znaku
projektu; nazwa projektu, tytuł i przyciski nie przesuwają się. Ikona zastępuje znak
po 500 ms nieprzerwanej synchronizacji i przenika z powrotem po przejściu do `live`.
Obrót trwa 2 s według tokenów ruchu; przy ograniczonym ruchu ikona pozostaje nieruchoma.
Etykieta dostępności to „Syncing…”, a region statusu ogłasza ją dopiero po 2 s.
Stan komputera poza siecią ma osobną notę, bez ikony synchronizacji.

Breadcrumb wątku i formularza wątku bocznego oraz nagłówek rozmowy bota nie powtarzają
plakietki połączonego komputera. Komputer wątku pozostaje w szczegółach i kontekście composera;
`BotHome` pokazuje lokalizację w szczegółach i ustawieniach bota, gdzie objaśnia miejsce działania.
Nagłówki zachowują dostępny opis „Read-only. {reason}” podczas niedostępności domu,
bez zmiany szerokości breadcrumbu. Widoczne noty i istniejące blokady akcji pozostają bez zmian.

## Ruch formularzy

Otwarcie `Dialog` / arkusza / `Popover` animuje wyłącznie kontener według tokenów
z `routes/layout.css` i `shared/ui/motion.css`. Pola, wiersze ustawień i kroki kreatorów
pojawiają się bez osobnego wejścia, przesunięcia, rozmycia ani opóźnienia.
Nowe wiersze list mogą przenikać lub spokojnie rozwijać wysokość (`rise`, `expand`,
`t-rise`, `t-unfold`), bez podskoków i ruchu poziomego. Przełącznik zachowuje ruch
suwaka po zmianie wartości; przy `prefers-reduced-motion` zmienia stan od razu.

`shake(error)` wymaga jawnego, prawdziwego błędu walidacji i działa jednorazowo
na kontrolce odrzucającej wartość. Brak błędu (`undefined`, pusty tekst, `false`)
nie uruchamia animacji. Sprzątanie usuwa klasę po zakończeniu lub odpięciu attachmentu.
Przy ograniczonym ruchu pozostają kolor, komunikat i `aria-invalid`, bez potrząśnięcia.
`Alert` i awatar bota nie potrząsają się; błędy usług sygnalizuje ich tekst i semantyka.
Dekoracyjne potwierdzenia nie używają krzywych z przeregulowaniem.

## Canopy mobile

`GetThreadBlob` odczytuje obrazy, wyniki komend/narzędzi/zadań i diffy wskazane przez
itemy drzewa wątku. Referencja w `thread_blobs` wymaga zweryfikowanego uploadu lub importu. Odczyt filtruje po
właścicielu i aktywnym wątku. Limit wynosi 8 MiB i jest sprawdzany przed pobraniem
bajtów z bazy. Zdalny identyfikator kieruje odczyt do domu połączonego komputera.
Worker może przesyłać oprócz obrazów `text/plain`, `text/x-diff` i `application/json`;
każdy upload nadal wymaga zgodnego hasha i mieści się w tym samym limicie.

Arkusz sekretów mobile korzysta z istniejących `AnswerThreadSecret` i `RevokeThreadSecret`.
Wartość jest wyłącznie wejściem zapisu; odpowiedzi i snapshoty zawierają metadane.
Kwalifikowane `request_id` kieruje obie metody bezpośrednim łączem do domu wątku,
który sprawdza właściciela. Metody nie należą do allowlisty relay, a lustra nie
replikują sekretów. Gateway pośredniczący nie zapisuje wartości ani payloadu RPC.

### Przyrostowy odczyt wątku

#### Docelowe okna i wznowienie po seq

Poniższy kontrakt jest wdrażany osobnym stosem zmian; dalszy opis kursora rewizji
dotyczy istniejącej ścieżki zgodności. Nowa ścieżka web/desktop/mobile nigdy nie
przesyła pełnej historii w jednej odpowiedzi ani nie używa jej do naprawy błędu.

Pierwsze otwarcie zwraca ostatnie okno (domyślnie 24 tury, na telefonie 12), z limitem
liczby rekordów i zakodowanych bajtów każdej wiadomości. `history_before_turn_id`
i wersja historii służą wyłącznie do stronicowania starszych tur. Nie poszerzają
automatycznie okna reconnect do całej wcześniej otwartej historii. Starsze strony
są pobierane na żądanie, a zmiana historii forka unieważnia ich wersję.

Okno zawiera epokę i trwały seq replikacji wątku, opisany w
[protokole zakresów](linked-computers.md#synchronizacja-zakresami-sekwencji--kontrakt-migracji).
Ten seq obejmuje także metadane; istniejące `last_seq` nadal oznacza seq transkryptu.
Po zastosowaniu partii reducer wspólny dla wszystkich klientów przesuwa seq
atomowo z lokalnym stanem. Reconnect przekazuje ostatni zastosowany seq i epokę;
gateway odtwarza brakujący zakres, a potem kontynuuje live tym samym strumieniem.
Luka wywołuje żądanie brakującego zakresu, nigdy pełnego snapshotu.

Jeżeli klient utracił lokalną bazę albo zmieniła się epoka, pobiera nowe ograniczone
okno. Pozostawia widoczną ostatnią poprawną kopię do czasu otrzymania spójnej bazy.
„Load from scratch” usuwa tylko cache i kursor bieżącego wątku i również pobiera
ograniczone okno. Nie usuwa danych z gatewaya ani nie żąda pełnej historii.

Duże wyniki narzędzi i inne duże itemy mają ograniczony podgląd oraz odnośnik do
treści. Rozwinięcie konkretnego wywołania pobiera ją automatycznie przez owner-scoped
odczyt bloba/itemu. Zwinięte wywołania i grupy nie pokazują akcji pobierania; samo
przewijanie nie uruchamia odczytu. Rozwinięte body zachowuje podgląd i pokazuje mały
stan ładowania lub błąd z „Retry” w skali meta wierszy pracy. Zwinięcie przerywa odczyt,
a pełna treść pozostaje w pamięci sesji klienta, poza reducerem osi czasu. Widoczny
podgląd wiadomości kończy się akcją „Show full message” z rozmiarem treści; zastępuje
podgląd w miejscu. Te same reguły obowiązują web/desktop i mobile.
Skrócony wynik zadania w tle kończy się akcją „Show full output” z rozmiarem gotowej
treści; rozwija ona cały wynik w miejscu. Podczas streamingu rozmiar pozostaje nieznany.
Limit partii wynosi 64 rekordy i 64 KiB protobuf łącznie z kopertą; sam limit tur
nie wystarcza, ponieważ pojedyncza tura może zawierać wielki wynik narzędzia.
Nieznane pola/case nie przerywają watcha. Nierozpoznany item zachowuje stabilne
id i kolejność oraz wyświetla placeholder z możliwością odczytu szczegółów.

Stan wątku rozdziela odczytany cache, catch-up (`applied_seq`, `head_seq`,
`remaining`), live, niedostępny dom i błąd tego watcha. Osiągalny gateway z
nieudanym watchem nie staje się globalnie niedostępny. Niedostępny dom pozostawia
cache i odtwarza watch po powrocie linku. Błąd deterministyczny nie wywołuje
nieskończonego reconnect: klient próbuje nowej ograniczonej bazy, następnie
mniejszego okna, a potem pokazuje przyczynę i akcje ponowienia dla tego wątku.
Diagnostyka zawiera postęp, klasę błędu i rozmiary, bez treści, hostów ani tokenów.

Gateway odczytuje `Turn.first_item_seq` z indeksu po wątku, turze i pozycji
wpisu, niezależnie od strony itemów. W forku obowiązuje numeracja źródła
i granica dziedziczenia. Zero oznacza brak wpisów w chwili odczytu.
W starszych danych bez tego pola web i Desktop szacują położenie brakujących
tur na podstawie czasu rozpoczęcia, a w razie remisu lub braku czasu używają
numeru tury w kolejce.

Wiersz „Show earlier work” zajmuje minimum 44 px. Po ustawieniu pozycji czytania
klient sprawdza obszar nad kompozytorem z marginesem 240 px u góry i u dołu.
Jeśli obejmuje on lukę lub początek załadowanej historii, klient pobiera
starszą stronę i po jej dołączeniu sprawdza obszar ponownie. Naciśnięcie przycisku
doczytuje pracę do wybranej tury z istniejącymi kursorami tur i itemów,
jednym odczytem naraz i kotwiczeniem feedu. Brak postępu granic zatrzymuje
odczyty i pokazuje istniejący błąd z Retry. Cache i wznowienie po seq nie
zastępują tego odczytu; checkpoint pozostaje atomowy. Settings → Diagnostics
podaje `Earlier work rendered` oraz licznik `Timeline recoveries`;
metryki nie zawierają treści ani identyfikatorów.

#### Istniejący kursor rewizji

Łącze między komputerami może dodatkowo scalać tekst w oknie 40 ms i sprawdzać rewizje
konkretnego wątku. Klient UI zachowuje ten sam atomowy kursor snapshotu; addytywne
`ThreadEventUpdate.first_seq` opisuje początek scalonego zakresu i może być ignorowane
przez starszy reduktor. BFF zachowuje własne okno koalescencji 200 ms, a po przepełnieniu
kolejki SSE przerywa upstream i pozwala klientowi wznowić od checkpointu. Pełne zasady:
[linked-computers.md](linked-computers.md#ograniczenia-buforów-synchronizacji).

`WatchThreadRequest.incremental` (802) włącza checkpointy UI. Pierwsze otwarcie bez
`cursor` otrzymuje pełny `ThreadSnapshot` z `cursor` (800): `<uuid-epoki>:<rewizja>`
istniejącego dziennika właściciela. Odczyt kursora i historii odbywa się w tej samej
transakcji repeatable-read. Kolejne otwarcie lub reconnect przekazuje ten kursor w
`WatchThreadRequest.cursor` (801). Gateway sprawdza właściciela przed emisją danych,
a następnie wysyła `ThreadUpdate.delta` (801) z bazowym kursorem, nowym checkpointem,
upsertami itemów/tur, tombstone'ami i zastępowanymi metadanymi (w tym interakcjami,
kolejką, steerami i celem). Klienci współdzielą reducer `applyThreadUpdate`.

Zdarzenia na żywo aktualizują kopię, lecz nie przesuwają jej atomowego checkpointu.
Przy ponownym otwarciu projekcje od ostatniego checkpointu są stosowane idempotentnie.
Brak ciągłości, nieznany/za stary/przyszły kursor, inna epoka, zmiana historii forka
lub przeniesiona historia wymuszają pełny snapshot. Zachowane są też konserwatywne
fallbacki dziennika dla tur ze zmiennymi joinami źródłowymi.

Starszy klient nie ustawia `incremental` i otrzymuje dotychczasowe snapshoty.

`WatchThreadRequest.requests_only` (816) służy do wyświetlania pytań i zgód
subagenta w wątku rodzica. Każdy snapshot zastępuje zestaw oczekujących interakcji
tego subagenta i zawiera wyłącznie powiązane elementy potrzebne do zatwierdzenia
komendy lub zmiany pliku. Pole `Thread.has_pending_requests` (1090) pozwala klientowi
otworzyć subskrypcję także dla pytania asynchronicznego podczas pracy subagenta.

Okno **Decisions** wybiera źródła z bieżącego indeksu wątków i zsynchronizowanej
listy botów. Otwiera najwyżej cztery odczyty równocześnie, reaguje na zmiany
indeksu i ponawia odczyt widocznej kolejki co 5 s. W ten sposób wykrywa także
rozstrzygnięcie starszej karty, gdy najnowsza pozostaje bez zmian. Obie trasy
BFF zwracają odpowiedzi `private, no-store`.

- `GET /api/threads/:threadId/requests` odczytuje pierwszą migawkę
  `WatchThread(requests_only: true)` i zamyka strumień. Przepuszcza tylko
  oczekujące interakcje z `routed_to = human` oraz związane z nimi szczegóły zgód.
- `GET /api/bots/:botId/requests` ustawia `GetBotRequest.include_pending_approvals`
  (pole 2). `GetBotResponse.pending_approvals` (pole 2) zawiera `PendingBotApprovals`
  z listą kart aktywnego bota dla właściciela. Pusta lista oznacza brak kart.
  Brak pola na starszym gatewayu lub w lustrze offline oznacza niedostępny odczyt.

Formularze korzystają z `AnswerInteraction` i `AnswerBotApproval`. Po utracie
dostępu lub błędzie odczytu UI ukrywa nieaktualne formularze. Po niepewnym
wyniku zapisu klient sprawdza stan bez automatycznego ponowienia odpowiedzi.

Nowe web/desktop/mobile ustawiają `WatchThreadRequest.sequence` (811). Pierwszy
odczyt obejmuje 24 ostatnie tury i do 128 itemów w web/desktop lub 12 tur
i do 72 itemów na telefonie. Oba okna mieszczą maksymalnie 512 KiB
publicznych rekordów (384 KiB itemów, po 64 KiB tur i metadanych). Naprawa po
błędzie może zmniejszyć okno do 8 tur i 48 itemów. Starszą historię pobiera się
osobno przez `before_turn_id` oraz `before_item_id` (813); niezależny kursor itemów
pozwala stronicować również jedną ogromną turę i wpisy bez tury. Odpowiedź niesie
`history_items_has_more` i najstarszy identyfikator obu okien. Rozwijanie cytatu
przechodzi przez ograniczone strony, zachowując ciągłe załadowane okno.
Pusta strona jednego okna zachowuje jego ostatnią granicę, dopóki drugie okno
ma starsze dane. Tury dołączone jako kontekst itemów pozostają w cache również
po następnej partii live. Offline odczyt lustra zachowuje te same granice i seq;
router nie stronicuje ponownie już ograniczonej odpowiedzi.

Przy otwarciu i wznowieniu wątku klient ustawia `WatchThreadRequest.include_running_tasks`
(817). Po ustaleniu kursora gateway wysyła `ThreadUpdate.running_tasks` (820)
z własnymi aktywnymi zadaniami wątku. Pierwsza część zastępuje poprzednią listę
także przy pustym wyniku. Duże wyniki mają podgląd. Kolejne zmiany, zakończenia
i usunięcia przychodzą w zwykłych partiach od tego kursora. Odczyt starszej
historii i dogrzewanie cache pomijają tę listę.

Klient trzyma zadania spoza osi czasu w `ThreadSnapshot.supplemental_tasks` (814).
Sekcja Background tasks, przycisk nad polem wiadomości i widok wyniku korzystają
z obu źródeł. Po załadowaniu odpowiedniej strony zadanie przechodzi na oś czasu
bez duplikatu i z zachowaniem nowszego stanu. Dodatkowe wpisy nie przesuwają
granic historii. Ze starszym gatewayem klient ma tylko zadania z wczytanych stron.

Item `user_message` z `client_id` steera otrzymuje odpowiadający rekord `Steer`,
także poza 32 ostatnimi steerami oraz w odziedziczonej historii forka. Razem
z itemem mieści się w budżecie itemów; limit opcjonalnych metadanych nie usuwa
jego nadawcy, treści bez notatki platformy, cytatów ani załączników. Doklejanie
stron i zapis ogona cache zachowują te zależności, z pierwszeństwem nowszego
rekordu już obecnego w otwartym wątku. Starsza wiadomość agenta zachowuje więc
ten sam zwinięty widok i podpis nadawcy co wiadomość na żywo.

Gateway współdzieli ostatnie okna przez LRU o limicie 8 wpisów w całym procesie
(do 4 MiB publicznych rekordów, dodatkowo obiekty i kopie aktywnych odbiorców).
Unieważnienie albo zamknięcie ostatniego watcha usuwa wpis. Jeden wątek ma najwyżej
jeden współdzielony odczyt okna i 8 odczytów różnych zakresów w toku; zakończone
partie nie są cache'owane. Pozostałe odczyty czekają na zwolnienie slotu. Kolejka
metadanych odbiorcy mieści 128 wpisów i 64 KiB protobuf; jej przepełnienie naprawia
autorytatywne odświeżenie kontrolek. Nie są to limity całego heapu ani RSS:
aktywne subskrypcje mają własne ograniczone wyniki i stan transportu.

`ThreadSnapshot.sync_cursor` (811) identyfikuje wątek, epokę i zatwierdzony seq.
Reconnect przekazuje go jako `WatchThreadRequest.sync_cursor` (812); gateway
wysyła `ThreadUpdate.batch` (811), po najwyżej 64 rekordy / 64 KiB protobuf.
Reducer publikuje treść i seq atomowo. Gdy starsza strona obejmuje zmiany aż
do bieżącego seq widoku, klient dokłada jej wiersze i zachowuje główny watch
z jego własnym kursorem. Jeśli w międzyczasie watch wyprzedził stronę, klient
wznawia go od seq tej strony, aby odtworzyć późniejsze edycje i usunięcia
w powiększonym oknie. Nieznana epoka lub przyszły seq daje nowe ograniczone okno.
Duże itemy mają podgląd i `content_ref`; pełna treść jest pobierana wyłącznie na
żądanie przez `GetThreadSyncContent`, w kawałkach do 48 KiB. Uprawnienia i sekrety
nie wchodzą do dziennika lustra: aktualizuje je osobny `ThreadUpdate.controls`.

Dogrzewanie cache używa tej samej ścieżki `sequence`, z addytywnym
`WatchThreadRequest.background` (814). Odczyt kończy się po najwyżej czterech
partiach (256 rekordów, do 64 KiB każda); cel jest ustalony na początku odczytu,
więc stale rosnący wątek nie utrzymuje zadania. Luka ponad 256 seq lub inna epoka
daje nowe ograniczone okno. Przy braku kursora obowiązuje ta sama zasada.
Gateway i lustro używają `page_size` do 24 tur (domyślnie 24) i do sześciu razy
tyle wpisów, maksymalnie 128. Telefon prosi w tle o 8 tur i do 48 wpisów.
Starsza historia pozostaje stronicowana. Tło nie pobiera kontrolek z uprawnieniami ani treści blobów.

Jedyny `WatchOverview` klienta przyjmuje `thread_head_ids` (830), do 32 identyfikatorów.
Co 2 s wykonuje ograniczony odczyt skalarów i emituje `OverviewUpdate.thread_heads`
tylko po zmianie. To seq replikacji, obejmujący również metadane, a nie `Thread.last_seq`.
Odczyt jest owner-scoped. Dla połączonego komputera ogłasza atomowo zatwierdzony,
widoczny seq lokalnego lustra; nie pyta sieciowo domu i nie ujawnia niezatwierdzonych
partii. Zmiana zestawu zastępuje tę samą subskrypcję overview, bez watcha na każdy wątek.

`WatchThreadHeads` (`WatchThreadHeadsRequest.thread_ids`) daje te same head'y z tym samym
zakresem właściciela i odczytem co 2 s, ale bez snapshotu overview. Pierwsza wiadomość
niesie bieżący zestaw, kolejne tylko zmiany. BFF web/desktop prowadzi nim zestaw headów,
a `WatchOverview` otwiera bez `thread_head_ids`; zmiana zestawu otwiera więc tylko ten
strumień, bez nowego snapshotu overview. Identyfikatory wątków połączonych komputerów
odczytuje lokalnie z lustra, jak `thread_head_ids`; metoda nie jest trasowana do domu
ani udostępniana partnerom. Gateway bez tej metody odpowiada `Unimplemented`; przy nim,
`PermissionDenied` i `FailedPrecondition` BFF wraca do `thread_head_ids` i restartu
`WatchOverview`, a po rzeczywistej przerwie strumienia sprawdza metodę ponownie.
Pozostałe błędy ponawia z backoffem do 10 s.

Awaria samego watcha jest lokalna dla wątku. Cache pozostaje widoczny; błędy
deterministyczne powodują jedną próbę bez kursora, jedną z mniejszym oknem, potem
zatrzymanie z „Retry” / „Load from scratch”. Wykryta luka między partiami zachowuje
ostatni atomowy checkpoint i odtwarza wyłącznie brakujący zakres; trzecia kolejna
awaria zatrzymuje watch. Zwykłe zerwanie transportu (natywne `EventSource.onerror`,
na mobile nieskopowane `Unavailable`/`DeadlineExceeded`) nie zużywa tego budżetu:
połączenie ponawia się z backoffem do 30 s. Błąd zgłoszony przez gateway dla wątku
oraz przedwczesny koniec strumienia nadal zużywają budżet napraw.
Nieokreślony błąd gatewaya `Unknown/watch_failed` ma dwie próby wznowienia
z dotychczasowym kursorem i backoffem. Kolejne takie błędy uruchamiają próbę
bez kursora, następnie mniejsze okno i zatrzymanie z akcjami odzyskania.
Zapobiega to odtwarzaniu w nieskończoność zakresu, którego gateway nie potrafi
odczytać. Widoczne wiadomości pozostają do czasu otrzymania nowego snapshotu.
Krótki sukces ani rosnący seq nie zerują budżetu prób
i backoffu: potrzebne jest 10 s stabilnego live. Niedostępny dom emituje
`sync_status.reason=computer_unreachable`; zmiana obecności kończy oczekiwanie,
a klient automatycznie wznawia seq. Awaria watcha przy sprawnym łączu nie zmienia
obecności komputera ani globalnego stanu gatewaya.

Widoczny wątek zawsze należy do `thread_head_ids`, również poza zestawem dogrzewania.
Web/desktop i mobile co sekundę porównują head overview z **kursorem zastosowanym
przez widok**, nigdy z checkpointem cache warmera. Brak postępu przez 10 s przy
wyższym head w tej samej epoce wznawia watch z zachowanym kursorem; nie czyści
historii ani nie żąda snapshotu. Web/desktop traktuje tak samo 10 s sprzeczności
statusu wątku z overview (`running` przy braku trwającej tury w widoku albo
`idle`/`interrupted`/`failed` przy trwającej), także gdy kursor wygląda na aktualny.
Kolejne próby mają odstęp od 30 s, podwajany do 5 min, i nie ustają, dopóki
rozbieżność trwa. Web/desktop po dwóch nieudanych wznowieniach przeładowuje okno
bez kursora, jak odświeżenie strony; mobile wznawia inkrementalnie.
Tło/offline i jawny błąd wątku wstrzymują kontrolę;
powrót nie dolicza czasu nieaktywności. Naprawa zwiększa `Timeline recoveries`
i zapisuje wyłącznie powód `stalled_watch`, czas opóźnienia oraz numer próby,
bez treści, identyfikatora wątku, hosta i tokenu.

Mobilne Details i web/desktop pokazują konkretny powód awarii wątku. Kod RPC,
zamknięta kategoria powodu i rozmiar odrzuconej partii przechodzą również przez
SSE oraz połączony komputer; tekst wyjątku nie trafia do diagnostyki klienta.
Eksport zawiera liczniki kategorii i próbki kodu/rozmiaru, bez identyfikatora wątku.

Nagłówek rezerwuje stałe miejsce na ikonę i kompaktowy licznik pozostałych rekordów
(np. `1.2K`). Dostępna nazwa zawiera dokładną liczbę, a ikona potwierdzenia z zerem
oznacza „Up to date”. Settings → Diagnostics pokazuje trwałe `applied_seq`, `head_seq`,
`remaining` oraz stan catch-up każdego lustra. `GetThreadSyncDiagnostics` jest
odczytem lokalnego gatewaya ograniczonym do właściciela: domyślnie 50, najwyżej
100 wpisów na stronę, kursor `after` i sumy dla całego właściciela. Widoczna strona
odświeża dane co 5 s; tło nie odpytuje gatewaya. Powody awarii są kodami z listy
dozwolonej, obok kodu RPC i rozmiaru błędnej ramki. Odpowiedź nie czyta transkryptu,
tras, hostów, tokenów ani tekstu wyjątków. Duży licznik nie poszerza nagłówka.

Starszy gateway ignoruje nowe pola; pusty kursor w odpowiedzi wyłącza wznowienie.
UI ze zdalną kopią przekazuje kursor bezpośrednio do domu online. Zimny klient
sekwencyjny pobiera ograniczone okno z domu; offline czyta ograniczone lokalne
lustro. Starszy watch nadal może rozpocząć od lustra, a następnie stanu domu. Szczegóły:
[odczyt połączonych komputerów](linked-computers.md#odczyt-i-dostępność).

Każdy `WatchThread` i `WatchOverview` ma własny kanał subskrypcji, także gdy desktop
i sparowany telefon oglądają ten sam lokalny wątek. Zamknięcie jest idempotentne:
abort i późniejsze sprzątanie generatora usuwają wyłącznie własną subskrypcję,
nigdy zestaw utworzony już przez reconnect. Handler abort jest odpinany przy końcu
generatora. Heartbeat SSE potwierdza transport BFF, nie kompletność transkryptu.

`domain/thread-watch-state.ts` rozróżnia potwierdzenie gotowości (snapshot lub
partia `caught_up`), jawny catch-up oraz wiadomości neutralne. `controls`, metadane
i nieznane case zachowują poprzednią gotowość; odświeżenie kontrolek co 5 s nie
przełącza klienta na `syncing` i nie otwiera nowego watcha. Pierwsze `controls`
po wznowieniu również nie potwierdza zakończenia catch-up.

Regresje `tests/integration/thread-multiclient.test.ts` obejmują obie kolejności
abort/sprzątanie, gRPC z koalescencją BFF obok telefonu Connect przez przypięty TLS,
steer, pytanie dziecka do rodzica, anulowanie i wznowienie z dyskowej kopii desktopu.
Po przerwaniu dostarczania live ponowne otwarcie wątku odtwarza zmiany od zapisanego
checkpointu; czyszczenie prywatnej kopii historii nie jest potrzebne.

Web przechowuje ostatnie kopie w pamięci jednej sesji SPA: LRU do 12 wątków i 64 MiB
zakodowanych snapshotów (bieżący otwarty ekran jest liczony osobno). Nie używa IndexedDB
ani localStorage. Powrót do wątku od razu odtwarza nagłówek, composer i oś z tej kopii,
pokazuje ciche „Syncing…” i otwiera SSE z kursorem. BFF przekazuje go do gatewaya;
nie przechowuje kopii użytkowników na serwerze. Reconnect wylicza URL z ostatniego
checkpointu. Cache znika po opuszczeniu dokumentu albo zniszczeniu powłoki aplikacji,
w tym przejściu do wyboru połączenia desktopu. Akcje nadal idą do autorytatywnego
gatewaya, który sprawdza ich aktualny stan. Zimny odczyt pokazuje istniejący skeleton
osi czasu bez komunikatu „Connecting…”.

Mobile utrwala protobuf snapshotu w prywatnym katalogu cache aplikacji, osobno dla
każdego parowania: LRU 16 wątków / 64 MiB, do 16 MiB na wpis, z dodatkowym LRU
6 wątków / 24 MiB w pamięci. Odczytuje bazę przed otwarciem watch, aby kursor zawsze
odpowiadał nakładanej kopii. Unpair i wykrycie revocation usuwają obie warstwy oraz
blokują spóźnione zapisy. Szczegóły trwałości i zakresu danych: [mobile.md](mobile.md#interfejs-zgodny-z-web).

Natywny klient `apps/mobile` korzysta z tego samego `GatewayService` przez Connect
z binarnym protobuf i natywnym streamingiem HTTPS przypiętym do certyfikatu komputera.
Wspólny listener Network access obsługuje telefony i połączone komputery;
przeglądarka nadal komunikuje się wyłącznie z BFF. Telefon nigdy nie otrzymuje
`CANOPY_UI_SERVICE_TOKEN`.

Settings → Devices tworzy 10-minutowy kod/QR, listuje urządzenia i odwołuje
zaproszenia/tokeny przez BFF `/api/mobile-devices` i `/api/mobile-devices/:id`.
Aktywne urządzenia są widoczne od razu; revokowane rekordy pozostają w domyślnie
zwiniętej sekcji `Revoked devices`.
RPC administracyjne to `GetMobileDevices`, `CreateMobilePairing`, `RevokeMobilePairing`
i `RevokeMobileDevice`; są dostępne z service tokenem lub odwoływalnym poświadczeniem
sparowanego telefonu albo desktopu. Publiczne
`MobilePairingService.ExchangeMobilePairing` jednorazowo wymienia kod na revocable
token urządzenia, przechowywany jako hash w DB i w SecureStore na telefonie.
`UnpairMobileDevice` odwołuje wyłącznie bieżące urządzenie z context auth.

Sparowany telefon może odczytać `GetClientCapabilities.mobile_push`
i zarządzać własnym pushem przez `SetMobilePushSubscription`. Włączenie przyjmuje
token Expo i klucz podglądu. `ResolveMobilePush` przyjmuje losowy identyfikator
i zwraca wątek lub bota bieżącego właściciela i parowania. `ListDismissibleMobilePush`
przyjmuje do 100 identyfikatorów i zwraca te z bieżącego parowania, które dotyczą
przeczytanych wyników wątków, przeczytanych wiadomości botów lub zamkniętych
interakcji z ostatniej doby. Te RPC
wymagają tokenu telefonu na listenerze Network access. Podglądy są szyfrowane od gatewaya
do telefonu. [Powiadomienia](notifications.md#push-na-ios-i-androidzie).

BFF serwera i Desktopu odczytuje `GetClientCapabilities.push_relay_settings`
i zarządza relayem przez `GetPushRelaySettings` oraz `UpdatePushRelaySettings`
(`GET /api/push-relay` i `PUT /api/push-relay`, bez cache).
Gateway wymaga tokenu usługi na prywatnym listenerze procesu albo ważnego
poświadczenia Desktopu sparowanego z tym właścicielem na listenerze Network access.
`PushRelaySettings.managed_origin` wskazuje dostępny relay zarządzany, a
`managed_enabled` jego aktywność. `UpdatePushRelaySettings.use_managed` zapisuje
wybór relaya zarządzanego bez poświadczenia od użytkownika.
Odpowiedzi zawierają adres własnego relaya, informację o skonfigurowanym prywatnym
CA i dostępności relaya Canopy.
Token relaya zapisuje się zaszyfrowany w lokalnej bazie. Zmiana adresu wymaga
nowego tokena, a zmiany konfiguracji działają bez restartu. Na serwerze zapis
z BFF zastępuje początkową konfigurację środowiskową, także po usunięciu relaya.

`GetClientCapabilities.managed_mobile_push` ogłasza automatyczną aktywację
relaya Canopy dla sparowanego telefonu. `BeginManagedMobilePush` przyjmuje
token Expo i podaje wyzwanie do App Attest lub Play Integrity oraz, na Androidzie,
numer projektu. `CompleteManagedMobilePush` przyjmuje dowód i klucz podglądu
po przypiętym TLS. Token relaya pozostaje przy gatewayu. Gdy aktualne poświadczenie
już istnieje i nie trzeba ponawiać atestacji, odpowiedź Begin ma puste
`enrollment_id`, a telefon odnawia subskrypcję przez `SetMobilePushSubscription`.
W trakcie ponownej atestacji `refresh_existing_grant` pozwala odnowić subskrypcję
z dotychczasowym ważnym poświadczeniem. Własny relay korzysta z
`SetMobilePushSubscription` bez atestacji.

Token telefonu daje ten sam dostęp właściciela do RPC GatewayService co BFF,
w tym administrację workerami, siecią, urządzeniami i aktualizacjami.
Handler każdej operacji nadal sprawdza właściciela. Lokalny kanał sterowania
aplikacją desktopową pozostaje dostępny tylko jej własnemu service tokenowi.
`WatchOverviewRequest.include_snapshot` (762) żąda początkowego
`OverviewUpdate.mobile_snapshot` (763: overview i wątki), aby odtworzyć stan po
reconnect. `mobile_device` (760) i `mobile_pairing` (761) zawierają tylko metadane,
bez sekretów. `mobile_routes` (764) przekazuje aktualne adresy i ten sam pin.
Revoke kończy otwarte streamy w procesie gatewaya. Starsze parowania wymagają ponownego QR.
[Transport, model uprawnień, development builds i dokładne komendy](mobile.md).

## Konto GitHub

`GetPullRequestImage` i BFF `POST /api/github/image` udostępniają obrazy z opisu PR,
komentarzy i review. Gateway sprawdza właściciela, wybrane konto i przynależność
węzła do PR, rozwiązuje prywatny URL przez `bodyHTML`, a zwraca wyłącznie ograniczony
raster jako data URL. Podpisy URL i poświadczenia pozostają w gatewayu. Widoki GitHub
jawnie włączają obsługę obrazów PR we wspólnym rendererze;
wątki agentów mają osobny importer lokalnych obrazów Markdown, a zewnętrzne URL
pozostają linkami. Limity i cache: [github.md](github.md#obrazy-w-treści-pr).

**Connectors → GitHub** na web/desktop i Settings → GitHub na mobile korzystają z RPC opisanych w
`proto/canopy/ui/v1/github.proto`: konta, start/status/cancel device flow,
disconnect, jawny wybór istniejącego PAT i stronicowane instalacje/repozytoria.
Web używa POST `/api/github/{accounts,begin,status,cancel,disconnect,pat,installations,repositories}`.
Odpowiedzi mają `Cache-Control: no-store`; sesję próby wiąże cookie HttpOnly BFF,
które nie jest poświadczeniem GitHub. Mobile używa swojego odwoływalnego tokenu urządzenia.

`GetGitHubAgentAccess` i `SetGitHubAgentAccess` obsługują projekty, boty i zgodę na zapis
dla wskazanego konta i repozytorium. BFF udostępnia POST `/api/github/agent-access`
i `/api/github/set-agent-access`. Zapis wymaga rewizji ostatniego odczytu. Po konflikcie
klient pobiera aktualny wybór. Na połączonym komputerze dom konta wymaga `github_agent_access_v1`.

`configured=false` oznacza brak publicznej konfiguracji GitHub App, bez błędu całego widoku.
Kod użytkownika jest kopiowalny, a link otwiera tylko `https://github.com/login/device`.
`device_code`, access/refresh tokeny i zaszyfrowane rekordy nie są DTO. Anulowanie nie zależy
od widoczności UI; restart gatewaya wznawia bezpiecznie niewygasłe próby. Wybrany dom konta
otrzymuje żądania przez bezpośrednie łącze `github_accounts_v1`, bez synchronizacji sekretów.
Inline `ConnectGitHub` zgłasza sukces tylko do odświeżenia odczytu, bez wykonania mutacji.
Disconnect usuwa lokalne poświadczenia; pełne revoke użytkownik wykonuje na GitHub.
Edycja metadanych PR korzysta z `GetPullRequestMetadata`, `UpdatePullRequestDetails`,
`RequestPullRequestReviewers`, `SetPullRequestAssignees` i `SetPullRequestLabels` oraz capability
`github_pr_metadata_v1`. Klient wysyła rewizję i ID, nigdy endpoint ani poświadczenie.
Każda zmiana wymaga Apply; konflikt pokazuje porównanie i odświeżenie, a wynik uncertain
nie jest odtwarzany po utracie połączenia. Odczyt i zapis podlegają owner-scoping domu PR.
Picker reviewerów pokazuje bieżące requesty jako zaznaczone. Apply wysyła tylko różnicę;
Re-request review jest osobną akcją przy wykonanym review.
`RerunPullRequestChecks` przyjmuje run/attempt, enum failed/all/job i opcjonalny job ID;
`CancelPullRequestCheckRun` wymaga potwierdzenia z Prepare. Linked computers negocjują
`github_pr_write_v1` dla CI. BFF udostępnia POST `/api/github/rerun-checks` i `/api/github/cancel-run`.
Receipt accepted potwierdza zlecenie, a watch/polling odczytuje późniejsze queued/in-progress.
Nie ma dispatch/debug/force-cancel ani automatycznego replay po uncertain.
Szczegóły i kontrakty: [GitHub](github.md).

### Lista pull requestów projektów

Status gałęzi rozwojowej (2026-12-07). Web BFF podaje
`GET /api/pull-requests` z parametrami `projectId`, `state` (domyślnie
`open`), `query`, `limit` (domyślnie 30, maksymalnie 100) i `cursor`.
Kontrakt w wersji 2 dodaje `involvement` (`authored`, `assigned`,
`review_requested`, `any_mine`), `reviewStatus`, `checksStatus`,
`linkedOnly`, `repository` (`owner/name`), `refresh` oraz powtarzalne
`refreshSourceId`. Każdy parametr występuje najwyżej raz, `all` lub pusty
oznacza brak filtra, a odświeżenie z `cursor` daje HTTP 400.
Wynik zawiera `items`, `sources`, `homes`, `nextCursor`,
`listContractVersion`, `availableRepositories` (autoryzowane repozytoria
przed filtrem repozytorium) i `capabilities` (`involvement`, `reviewStatus`,
`checksStatus`, `linkedOnly`, `repository`, `selectiveRefresh`), które są
prawdziwe tylko przy kontrakcie w wersji 2. Pozycje i
źródła używają protobuf JSON z dodatkowym `homeId`. Wiersz ma też `assignees`,
`requestedReviewers`, `viewerRelations` i `unknownFields`; źródło `viewerLogin`
i `supportedFilters`. Status źródła (`ModuleSourceState`) niesie `stale`,
`cachedAt`, `refreshing`, `verifiedAt`, `retryAt` i do ośmiu
`diagnostics` (`ModuleSourceDiagnostic`: `reason`, `detail`, `action`,
`actionUrl`, `subject`, `unit`, `affectedCount`, `omittedCount`, `retryAt`,
`filters`); znaczenie pól opisuje
[Lista pull requestów projektów](github.md#lista-pull-requestów-projektów).
Pusty `homeId` identyfikuje lokalny gateway. Każdy dom ma etykietę i bieżący stan
`ready`, `offline`, `unsupported` lub `unavailable`, a dom bez obsługi filtrów
wersji 2 także diagnozę z akcją `update_computer`
([Federacja list modułów](linked-computers.md#federacja-list-modułów-w-wersji-2)).

`POST /api/pull-requests/resolve` przyjmuje `homeId`, `repositoryName`,
`repositoryKey`, `number` i `sourceId` pozycji. Zwraca `pullRequestId`
otwierany przez `GetPullRequest` lub `externalUrl` dla pozycji z
konektora. Oba endpointy używają `Cache-Control: private, no-store`.

BFF scala strony według aktualizacji, domu i klucza PR-u. Przechowuje
wyłącznie kursory domów i pozycje w ich stronach. Żądanie wznowienia
odczytuje strony z autoryzowanych domów ponownie. Zmiana zakresu dostępu lub
wygaśnięcie kursora zwraca HTTP 409 i wymaga rozpoczęcia od pierwszej strony.
Resolve z nieaktualnym `sourceId`, na przykład po rotacji tokenu konta,
też zwraca HTTP 409.

Klient (`TrackedFeed` w `features/tracked`) po 409 z listy lub kolejnej
strony czyta pierwszą stronę jeszcze raz. To jedyne ponowienie: kolejny 409
pokazuje błąd. Zmiana filtrów serwerowych od razu czyści `nextCursor`.
Udany odczyt kolejnej strony po błędzie przywraca stan gotowości. Ponowne
użycie listy starszej niż 30 s odczytuje ją od nowa. Po 409 z resolve klient
pokazuje komunikat **Access to this pull request changed** i odświeża listę.
Nowy odczyt anuluje poprzedni. Dalsze strony są scalane po kluczu źródła.
Lista i pasek boczny korzystają z jednego wspólnego odczytu. Zmiana
`clientPreferencesScope` lub parowanie gatewaya wywołuje
`resetTrackedFeeds()`: listy, kursory, filtry i zapamiętane wiersze znikają,
a trwające odczyty są anulowane. `GatewayCapabilities.confirms("/pull-requests")`
daje `undefined`, dopóki web nie pozna metod gatewaya. Gdy gateway nie podaje
listy metod albo brakuje `ListProjectPullRequests`
i `ResolveProjectPullRequest`, daje `false`. `supports()` nadal sprawdza tylko
`GetPullRequest`
i `LinkThreadPullRequest`, więc bezpośrednie linki do PR-ów działają.

## Connectors

Strona odczytuje `/api/connectors` (lokalne rekordy) oraz `/api/bots` (lista z domów).
Odczyty nie czekają na partnera: zwracają lokalne konta i ostatnią listę botów, a peer
odświeża się w tle. `ListBotsResponse.unavailable_computers` oraz `refreshing_computers`
pozwalają odróżnić utracone łącze od powolnego odczytu bez błędu całej strony.
Odświeżanie jest single-flight, z cooldownem/backoffem po stronie gatewaya.

Arkusz „Thread details” ma stały nagłówek; tytuł wątku i menu zmiany nazwy są
pokazane raz, we wspólnym `ThreadPanel` używanym też na desktopie. Pełny tytuł
jest dostępny w tooltipie (na telefonie po przytrzymaniu) i w dialogu zmiany nazwy.
Pusta lista konektorów w module Connectors zajmuje jeden wiersz „Connectors · None” z linkiem „Manage”.
Panel web/desktop i mobile nie powtarza modelu, uprawnień, statusu ani zużycia tokenów i kosztu.
Model i uprawnienia pozostają w kompozytorze, a status w nagłówku wątku i sidebarze.
Sekcja położenia ma osobne wiersze komputera, pełnej zawijanej ścieżki „Worktree”/„Directory”
(monospace, `~`, wyróżniona nazwa folderu, kopiowanie) oraz gałęzi. „Branch” jest pickerem z wyszukiwaniem
lokalnych i znanych zdalnych gałęzi; nazwa nie jest skracana, baza „from …” zajmuje osobną linię.
Odłączony HEAD ma tekst „Detached at ‹commit›”. Podczas pracy oraz dla starszego/offline workera
wybór jest wyłączony z powodem. Te same zasady obowiązują w mobile.

`GET /api/threads/[threadId]/branches` → `ListThreadBranches`; `POST` z `{ branch, remote, stashChanges }` →
`SwitchThreadBranch`. `stashChanges` jest opcjonalne i domyślnie wyłączone. Web/desktop pyta o zgodę
na przeniesienie lokalnych zmian na wybraną gałąź. Mobile wywołuje RPC bez BFF i wymaga czystego checkoutu.
Kompozytor korzysta z `POST /api/worktrees/branches` → `ListWorkspaceBranches` oraz `PUT` →
`SwitchWorkspaceBranch`; oba przyjmują `workspaceId` i opcjonalne `worktreeId`, zapis dodaje `branch`,
`remote`, `stashChanges`. Odczyt dotyczy wybranego katalogu, również zewnętrznego worktree.
Odpowiedź przełączenia zawiera `detail`, gdy przywrócenie zmian albo końcowy hook Git wymagają uwagi.
UI pokazuje ostrzeżenie i rozwijane „Show details” z kopiowaniem wskazówek odzyskiwania.
W kompozytorze ostrzeżenie otwiera dialog „Review branch switch”, aby zachować układ wiersza lokalizacji.
Gateway sprawdza właściciela i aktywność całego checkoutu; worker sprawdza świeży status przed zmianą.
Połączone wątki i workspace'y wykonują operację na domu,
z negocjacją capabilities. Komunikat trafia do osi czasu, a notatka do następnej tury agenta.
Szczegóły: [worktrees.md](worktrees.md#przełączanie-gałęzi-z-podsumowania).

`connectors.proto` i osiem RPC `GatewayService` obsługują katalog, nazwane konta,
granty, test, disconnect, aplikacje OAuth oraz begin/complete autoryzacji.
`SetConnectorAccess` przyjmuje `all_projects` i `project_ids`, a brak obu pól
pozostawia dostęp projektów podczas edycji botów. DTO kont i panelu wątku
sygnalizują obsługę grantów projektów przez obecność pola `all_projects`.
Publiczne DTO nie zwracają poświadczeń. BFF `/api/connectors/**` wiąże sesję OAuth
prywatnym cookie w webie, a w desktopie sekretem procesu BFF, i przekazuje callback
do gateway. Wynik callbacku jest jawny
(`account` albo bezpieczny `error`) i kończy się małą stroną wyniku, również po
odmowie/wygaśnięciu. Strona nie wyświetla treści błędów dostawcy. Desktop pozwala
na cross-site wyłącznie dla `GET /api/connectors/oauth/callback` z nawigacją
dokumentu (`Sec-Fetch-Mode: navigate`, `Sec-Fetch-Dest: document`, jeżeli obecne).
To jedyny wyjątek bez sekretu sesji desktopowego BFF; Host nadal musi odpowiadać
`CANOPY_WEB_ORIGIN`, a gateway wymaga rozpoczętego logowania, jednorazowego state,
bindingu, właściciela, konta i TTL. To wspólna ścieżka dla wszystkich
konektorów OAuth, także aplikacji GitHub i własnych MCP. Parowanie urządzeń nie
korzysta z przekierowań do BFF i nie ma wyjątku od kontroli origin.

Widok Connectors korzysta z istniejących Dialog/Select/Checkbox/Disclosure.
`features/connectors` dzieli konto, access picker, formularz aplikacji OAuth,
formularz połączenia i katalog narzędzi. Wspólne `useConnectorAccounts` ładuje
katalog dla bota/composera/wątku i odrzuca spóźnione odpowiedzi po zmianie widoku.
`ToolCall.connector_account_id/type/name` (520–522) zapewniają logo i etykietę konta
na osi czasu; gateway kanonizuje je z własnego katalogu. [Projekt i ograniczenia](connectors.md).

### Łączenie konta z rozmowy z botem

Zdarzenie z `BotMessage.connector_setup_account_id` (459) wyświetla kartę w aktywnej,
prywatnej rozmowie z botem. Starsze wersje aplikacji mogą pokazać tekst zdarzenia. Identyfikator
konta jest lokalny dla domu bota. Przy bocie z połączonego komputera karta odsyła
do rozmowy na tamtym komputerze bez wyszukiwania konta w lokalnym katalogu.

Web i Desktop pobierają typ usługi, nazwę konta, pełny adres serwera i stan z
`GET /api/connectors?botId=…` (`ListConnectors`). **Sign in** i **Add token**
są dostępne tylko przy aktualnym grancie dla tego bota lub wszystkich botów.
Karta pozwala ponowić autoryzację po błędzie testu. `ConnectAccountDialog`
zachowuje nazwę, adres, transport i metodę uwierzytelnienia przygotowanego konta.
Przy koncie dostępnym też dla innych botów lub wątków formularz ostrzega o współdzielonym
dostępie. Zapis używa rewizji konta. Token, nagłówki i kod logowania trafiają wyłącznie
do odpowiednich tras `/api/connectors`. Klient nie wysyła wiadomości do bota.

Web otwiera logowanie w osobnej karcie, a przy blokadzie nowej karty korzysta
z bieżącej. Desktop korzysta z przeglądarki systemowej i dotychczasowego powrotu
przez Connectors. W obu klientach można też wkleić kod w formularzu.
Po zapisaniu tokenu lub nagłówków karta wywołuje `TestConnector` na zapisanym koncie.
Podczas testu ukrywa przejściowy stan **Connected**. Po odrzuceniu poświadczeń
pozwala podać je ponownie, a po utracie łączności z Canopy ponowić test.
Po teście, także nieudanym, po powrocie do otwartego formularza lub zdarzeniu
`connectorsChanged` klient odświeża katalog bota. Przy OAuth wystarcza wynik
wymiany kodu widoczny w katalogu.

Jeśli po zapisaniu decyzji gateway zgłosi błąd platformy `vault_session_missing`,
czat kieruje właściciela do wysłania nowej wiadomości. Właściciel nie musi
ponownie wypełniać karty. Przy tym błędzie czat nie pokazuje **Retry** ani
skrótów do konfiguracji. W starszych wpisach z kodem `configuration` klient
rozpoznaje ten przypadek wyłącznie po źródle `platform` i pełnej treści
dawnego komunikatu. **Show details** zachowuje oryginalny kod i opis.

## Połączone komputery: zdalne wątki

Wiadomości szyny z innego komputera korzystają z tego samego `Turn.sender` i
`Steer.sender` co lokalni agenci. `AgentSender.bot_id`, `bot_shape` i `bot_color`
opisują bota, `computer_name` daje cichy podpis komputera. Snapshot autora działa
także bez wpisu w lokalnym katalogu. UI renderuje `message_text` zamiast koperty
z `input_text`; `platform_note` pozostaje kontekstem modelu. Linki autora używają
kwalifikowanych id jego domu.
Podpis autora zachowuje stałe frazy w jednym wierszu. Przy braku miejsca najpierw
obcina chip tytułu (pełny tytuł w tooltipie), potem nazwę modelu; na telefonie
grupa metadanych może przejść w całości do drugiego wiersza.

Wątki, workery i projekty połączonych komputerów przychodzą tym samym `GatewayService` co własne,
z id kwalifikowanym węzłem domu (`<uuid>~<node16>`) i polem `node_id` (800 dla projektu i wątku,
802 dla workera; 800–801 workera zajmują CLI). Przeglądarka i telefon
odsyłają id bez zmian; trasowanie do domu robi gateway (`apps/gateway/src/api/routed.ts`). `GetOverview`
ma `computers` (800), `OverviewUpdate` zmiany `computer` (800) i `computer_removed` (801). BFF przyjmuje
kwalifikowane id tam, gdzie wcześniej wymagał uuid (`EntityId`: kolejka, fork, przypięcia sidebara).
Szczegóły, lista metod i błędy niedostępności: [linked-computers.md](linked-computers.md),
„Konkretny protokół etapu 2”.

Partner z capability `thread_mirror` pozostaje na liście po utracie łącza. `GetThread`,
`WatchThread`, `ListThreads` i metadane overview korzystają wtedy z trwałego lustra; online
odczyt pozostaje trasowany do domu. UI pokazuje krótki status „read only” z czasem zmiany obecności
we wspólnym pasku nad composerem (z celem i subagentami), bez bannera u góry wątku. Szczegóły
braku kolejkowania i dostępności plików są pod ikoną informacji. Wiersze zachowują zwykły czas aktywności
i stonowaną ikonę komputera; „Last seen” jest przy samym komputerze w ustawieniach.
Composer, zgody i akcje są zablokowane. Żaden zapis nie trafia do lustra ani kolejki na później.
Metadane plików są czytelne offline, zawartość/miniatury są pobierane z domu tylko online
(„Available when Laptop B is connected”). Bez `thread_mirror` pozostaje zachowanie etapu 2,
z informacją o aktualizacji dla odczytu offline. Szczegóły kursora, resync i zakresu projekcji:
[etap 3](linked-computers.md#konkretny-protokół-etapu-3).

Po reconnect `OverviewUpdate.computer_snapshot` (802) zastępuje widoczne wątki, projekty i workery
jednego `node_id`. Pozwala usunąć z otwartego UI wiersze znikające podczas rozłączenia bez
naruszania stanu innych komputerów. Następne pojedyncze aktualizacje działają jak wcześniej.

Mapowanie identyfikatorów dla partnera działa na osobnej kopii wiadomości strumienia. Wiadomości
Huba są współdzielone: lokalny overview i watch wątku muszą zachować lokalne `project_id`,
także podczas pracy w worktree, a partner otrzymuje identyfikator globalny. Rekord wątku nadal
zawiera pełne metadane projektu i worktree; aktualizacja statusu nie jest częściowym rekordem.

`Workspace.git_origin` (216) niesie znormalizowaną tożsamość z workera, zachowaną także w lustrze.
Web wylicza z surowych rekordów wspólne wybory projektów (`@canopy/domain/projects`): zgodny origin
łączy różne komputery, nazwa lokalna wygrywa, pozostałe są aliasami. No project występuje raz.
Picker workera pokazuje jedną płaską listę ze wszystkich komputerów: najpierw dostępne workery,
potem pozostałe, w obu grupach alfabetycznie po nazwie. Nie ma nagłówków komputerów.
Wiersz zawiera kropkę stanu, nazwę i cichy status z systemem; nazwa komputera jest sufiksem
tylko dla powtarzających się nazw workerów. Zamknięty picker pokazuje samą nazwę workera,
a tooltip także komputer i stan. Wyszukiwanie nadal uwzględnia komputer. Niedostępne workery
pozostają na liście, przygaszone i z powodem; pickery uruchomienia blokują ich wybór.
Wybór zachowuje oryginalne id workspace'u i `workspace.project_id`, więc CreateThread nadal
trasuje do jednego domu. Ten sam porządek i prezentację stosują pickery botów, harmonogramów,
dodawania projektu i ustawień. Dotychczasowe ograniczenia domu oraz zakresu konfiguracji
pozostają; domyślny worker i filtry ustawień mogą wskazywać offline worker.
Settings → Workers zachowuje grupowanie komputerów jako widok zarządzania.
Sidebar (filtr, grupy) i paleta poleceń korzystają z tych samych wyborów; ustawienia pozostają lokalne.
Widok Projects (sidebar, a poniżej `lg` strona `/projects`) pokazuje sumę projektów wszystkich połączonych
komputerów (te same wybory) i przy każdym cicho komputery z jego workspace'ami. Stronę projektu otwiera
tylko projekt z rekordem na tym komputerze; projekt wyłącznie partnera nie jest linkiem.
Reguły niejednoznaczności i zgodność: [linked-computers.md](linked-computers.md#tożsamość-projektu-według-git-origin).

`AddProject` (BFF: `POST /api/projects`, body = `AddProjectRequest` w protobuf JSON, limit 61 min)
dodaje katalog workera jako workspace: `directory_path` (istniejący katalog), `init`
(`parent_path` + `name`: nowy katalog i `git init`) albo `clone` (`parent_path`, `name`, `url`).
Odpowiedź: `project`, `workspace` i `attached` (katalog dołączył do projektu o tym samym git origin).
Opcjonalne `project_id` (5) dołącza katalog do jawnie wybranego projektu właściciela; projekt i worker
są sprawdzane przed klonem, a drugi workspace tego projektu na tym samym workerze jest odrzucany.
`CloneProject(AddProjectRequest)` (BFF: `POST /api/projects/clone`, NDJSON, limit 61 min)
wykonuje to samo owner-scoped dodanie projektu/workspace'u i strumieniuje `CloneProjectUpdate`:
`progress` z fazą, opcjonalnym procentem/licznikami/transferem i ostatnimi oczyszczonymi liniami Git,
potem `result` z `AddProjectResponse`. Web/desktop i mobile używają go dla `Worker.clone_progress`;
starszy worker zachowuje `AddProject` i stan nieoznaczony. Przerwanie strumienia anuluje git na workerze,
także przez linked computers; błąd w UI zachowuje log i Retry. Bufor gatewaya mieści 8 snapshotów,
wolny odbiorca kończy wyłącznie swoją operację. Log pozostaje nietrwały.

`GetWorkspaceCloneSource(workspace_id)` (BFF: `GET /api/workspaces/{id}/clone-source`) zwraca edytowalny,
pozbawiony poświadczeń URL origin, odczytany na workerze źródłowym. Brak/niebezpieczny origin daje pusty URL.
Odczyt jest tylko na żądanie, bez przechowywania URL w overview lub lustrze.
Kwalifikowany `worker_id` trasuje wywołanie do domu workera. `Worker.project_sources` (**805**) mówi,
czy worker tworzy katalogi i klony. Reguły, ścieżki i poświadczenia:
[linked-computers.md](linked-computers.md#dodawanie-projektu-na-dowolnym-komputerze).

`ListDirectory` rozwiązuje każdy segment ścieżki na workerze: dokładna nazwa ma pierwszeństwo,
a bez niej dopuszczalne jest jedno dopasowanie bez uwzględniania wielkości liter. Odpowiedź `path`
zawiera rzeczywistą ścieżkę; picker aktualizuje jej pisownię przed dodaniem katalogu. Kilka dopasowań
zwraca błąd z nazwami kandydatów i prośbą o dokładną nazwę. Brak katalogu kończy ładowanie błędem
z instrukcją sprawdzenia ścieżki. Te same zasady obowiązują na połączonym komputerze.

## Połączone komputery: udostępnianie przez pośrednika

Etap 7 dodaje do `LinkedComputer` pola `via_node_id`, `via_name`, `relay_origin`,
`share_onward_node_ids` i `unavailable_reason`. `PUT /api/computers` z akcją `share_onward`
zastępuje wybór innych bezpośrednich partnerów udostępnianych danemu `node_id`.
Wpis pośredni nie ma tras ani pinu, a `relay_origin` jest informacją o dostępie do nas,
bez dostępu w drugą stronę. Id rzeczy nadal wskazuje rzeczywisty dom (`uuid~home16`).
UI pokazuje „via …” i blokadę z powodem niedostępności pośrednika. Administracja wymaga
istniejącego service tokenu; ustawienia i sekrety nie są przesyłane przez relay.
[Protokół, odwołanie i zakres konfiguracji](linked-computers.md#konkretny-protokół-etapu-7).

## Połączone komputery: wspólna konfiguracja

Ustawienia konta synchronizuje capability `config_sync`, bez opt-in per sekcja.
`GetComputers` zwraca `config_group`, `config_notices` oraz obie zgody i stan synchronizacji
przy bezpośrednim partnerze. `CreateComputerPairing` i `LinkComputer` przyjmują `share_config`;
`ManageComputer` z akcją `share_config` zmienia lokalny wybór. Konfiguracja przechodzi dopiero
po zgodzie obu stron. `ManageConfigNotice` (`restore`, `dismiss`), przez
`PUT /api/computers/notices`, wymaga tokenu serwisowego BFF jak zarządzanie komputerami.
Restore tworzy nową wspólną zmianę, Dismiss ukrywa zwykłą notkę wyłącznie lokalnie.
Powód `choice` oznacza nierozstrzygnięte wartości: Restore wybiera wersję partnera, a Dismiss
zapisuje bieżącą jako nową wspólną zmianę (UI: Use the other’s / Keep this computer’s).
Od etapu 2 to samo dotyczy instancji providerów, list modeli i proxy: zwykłe zapisy
(`SaveProviderInstance`, `SetInstanceModels`, `SetInstanceWorkers`, `SaveProxy`, `DeleteProxy`, …) są wspólne,
a ścieżki CLI i ustawienia workerów zostają na komputerze. `ConfigNotice.local_id` to id elementu na tym
komputerze (puste, gdy go już nie ma), a `item_name` jego nazwa. Usunięcie na innym komputerze to jedna
notka z `field` = `deleted`. Wartość sekretu w notce to zawsze „A different key”.
[Protokół i etapy](linked-computers.md#konkretny-protokół-wspólna-konfiguracja).

Od etapu 3 nazwa, rodzaj i archiwizacja projektu, ustawienia projektu bez workspace'u oraz polityka
worktree konta i projektu bez `location` są wspólne. `Project.global_id` (801) identyfikuje projekt
po scaleniu origin; `id` nadal wskazuje lokalny wiersz. Gateway tłumaczy `project_id` przez aliasy
w wywołaniach trasowanych i zbiera workspace'y partnerów w jednym projekcie. Id workspace'ów i workerów
zachowują kwalifikator komputera. Ustawienia worktree z workerem zapisuje jego dom; edycja jest trasowana.
Widok Projects i strona projektu używają `ConfigNotice` oraz Restore; sekcja „Workspaces” pokazuje
nazwę workera i komputera w zwartych wierszach, kopiowanie ścieżki i menu edycji/usunięcia także dla partnera.
„Add workspace” otwiera wybór workera, istniejącego katalogu, klonu lub kopii
workspace'u; mobile używa arkusza. `GetWorkspaceCopyManifest` zwraca metadane
bez treści, z listą pominiętych zależności i podsumowaniem Git. UI pokazuje repozytorium
jako stałe podsumowanie, a picker wyłącznie dla plików ignorowanych.
`CopyWorkspace.ignored_selection` wybiera tylko te pliki; całe repozytorium jest
dodawane automatycznie. `StartWorkspaceCopy` uruchamia kopię w tle (trwałe zadanie
w gatewayu klienta), `ListWorkspaceCopyJobs`, `CancelWorkspaceCopyJob`, `RetryWorkspaceCopyJob`
i `DismissWorkspaceCopyJob` nią zarządzają, a postęp przychodzi jako
`OverviewUpdate.workspace_copy_job`. `CopyWorkspace` nadal strumieniuje postęp kopii trzymanej
przez klienta. BFF udostępnia `GET /api/workspaces/{id}/copy-manifest`,
`GET`/`POST /api/workspaces/copy-jobs` oraz `POST /api/workspaces/copy-jobs/{id}?action=cancel|retry`
i `DELETE /api/workspaces/copy-jobs/{id}`.
Wewnętrzne `WorkspaceCopySource` i `WorkspaceCopyTarget` sprawdzają właściciela
we właściwym domu. Szczegóły: [workspace-copy.md](workspace-copy.md).
`UpdateWorkspace` i `RemoveWorkspace` trasują kwalifikowane id do domu workspace'u.
Opis: „A new thread runs in one of these directories on the project's workers.”.
API i UI 0050 zostały usunięte. Dawne deklaracje protobuf zostają zarezerwowane; `GetSharedConfig`
i `ManageSharedConfig` zwracają Unimplemented, a `PushSharedConfig` nie jest obsługiwane na łączu.

Od etapu 6 workery mają rekordy, które zapisuje wyłącznie ich dom. `ListWorkerRecords`
(`GET /api/workers/records`) zwraca kopie rekordów workerów innych komputerów grupy konfiguracji:
kwalifikowane `worker_id`, nazwę komputera, tagi, nadpisanie częstotliwości CLI, stan instancji
(`key_set` bez wartości), workspace'y i ustawienia worktree, z lokalnymi id
elementów wspólnych. `read_only_reason` jest pusty, gdy edycja dociera do domu; inaczej zawiera powód
z obecności. `OverviewUpdate.worker_records_changed` (822) oznacza nową kopię. `RenameWorker`,
`SetInstanceWorker`, `SetWorkerCliUpdateSettings`, `SetEnvironmentTags`, `Get`/`UpdateWorktreeSettings`,
`RefreshProviders`, `InstallCli`, `CheckCliUpdates` i `StartProviderLogin`
z kwalifikowanym workerem trafiają do domu. `SetInstanceWorkers` z workerami kilku komputerów
gateway rozdziela. Dostęp connectorów synchronizuje się w rekordach kont zamiast rekordów workerów. [Rekordy workerów i edycja zdalna](linked-computers.md#rekordy-workerów-i-edycja-zdalna).

Etap 7 uzupełnia te listy w Providers, Agent environment i Worktrees, z grupami komputerów
i blokadą zmian dla `read_only_reason`. `GetInstanceWorker` (POST `/api/workers/:id/instance`) zwraca
stan i nadpisania jednej instancji bez sekretów oraz runtime odziedziczony w domu. `proxy_id` wspólnego
proxy przechodzi przez aliasy; id proxy `worker_scoped` nie wraca do wywołującego.
`CreateBot` trafia do komputera wybranego workera. `CreateSchedule` trafia do domu wskazanego wątku
albo konkretnego workspace'u nowego wątku. Edycja i status harmonogramu są trasowane według jego id;
`ListSchedules` zbiera wyniki z osiągalnych domów. Zdalne utworzenia nie wymagają Share configuration
i nie trafiają do kolejki, gdy dom jest niedostępny.

## Workery: kreator i zarządzanie

Kreator instalacji używa dodatkowych, addytywnych RPC `FetchWorkerInstall` (stream bajtów
lub metadane mirrora własnej wersji gatewaya; jawny fallback kanału zwraca URL wydania)
oraz `WorkerSsh` (stream operacji `key`, `rotate`, `probe`, `install`). Oba RPC są
dostępne tylko z tokenem usługi BFF, nie z tokenem urządzenia mobilnego.
`GetWorkerSetup` zawiera również `gateway_version` i `channel`.

Publiczne GET `/install/worker.sh`, `/install/worker/<os>/<arch>` i `?sha256=1`
nie wymagają enrollment tokenu ani credentialu. BFF przekazuje stream bez buforowania
całej binarki; sprawdza błąd mirrora przed nagłówkami HTTP. GET `/api/workers/install`
rozwiązuje metadane platformy dla kreatora. POST `/api/workers/ssh` przekazuje NDJSON
`{event: WorkerSshEvent}` albo `{error: string}`, z wyłączonym cache i buforowaniem proxy.
Origin web ustala BFF z własnego requestu. Klucz prywatny i świeży token enrollment
SSH nigdy nie trafiają do strumienia przeglądarki; stream zawiera klucz publiczny,
fingerprint, zredagowany output i metadane enrollment. Anulowanie requestu zamyka SSH.
W kreatorach web i mobilnym zwykła instalacja pokazuje token oddzielnie od polecenia.
Terminal workera przyjmuje go przez ukryty prompt lub stdin.

`GetWorkerSetup` zwraca publiczny `gateway_url` (`UserSettings.worker_gateway_url`,
pole **700**, domyślnie pierwszy adres Network access), pełny `gateway_fingerprint` oraz metadane ostatnich
enrollmentów właściciela, bez tokenów. `UpdateUserSettings.worker_gateway_url` (optional,
**700**) podlega `expected_version`; pusty string przywraca wybór automatyczny. Adres musi być
originem HTTP(S), z portem gRPC, bez userinfo, ścieżki, query ani fragmentu.

| RPC | BFF | Efekt |
|---|---|---|
| `GetWorkerSetup` | `GET /api/workers/setup` | adres i metadane zaproszeń |
| `CreateWorkerEnrollment`, `RevokeWorkerEnrollment` | `POST /api/workers/manage/enroll`, `revoke-enrollment` | nazwa + ręczne tagi (zapisane przy zaproszeniu, stosowane atomowo przy rejestracji) → token zwracany raz; odwołanie tylko nieużytego zaproszenia właściciela |
| `RenameWorker`, `RotateWorkerCredential` | `POST /api/workers/manage/rename`, `rotate` | zmiana nazwy; rotacja zwraca credential raz i zamyka link |
| `RevokeWorker`, `ArchiveWorker` | `POST /api/workers/manage/revoke`, `archive` | odłączenie i blokada reconnect; archive dodatkowo archiwizuje worker i workspace'y |

Mutacje sprawdzają właściciela w zapytaniach DB. `Worker.revoked_at` ma pole **700**;
revoked worker zostaje na liście z `online = false`. `OverviewUpdate.worker_removed`
(**700**) usuwa archiwalnego workera, a `enrollment` (**701**) dostarcza metadane
zaproszenia (w tym `worker_id` po wymianie); żaden stream nie zawiera sekretu.
Zmiany projektu po archiwizacji workspace'ów również idą przez overview.
Kreator obserwuje istniejący `Worker` stream, wykryte CLI i używa `SetInstanceWorker`
w ostatnim kroku. BFF ustawia `Cache-Control: no-store` na odpowiedziach zarządzania.
Pełne zasady tokenu, usług i zachowania historii: [worker-config.md](worker-config.md#dodanie-maszyny-z-ui).

### CLI dostawców

`Worker.cli_tools` (**800**) i `Worker.arch` (**801**) pokazują CLI workera z najnowszą wersją, akcją i powodem
blokady. Gateway sprawdza uprawnienia do `InstallCli` i `CheckCliUpdates`. BFF przekazuje żądania przez `POST /api/workers/cli/install` i `POST /api/workers/cli/check`.
W **Settings → Workers → Agent CLIs** i w popoverze aktualizacji **Update** dotyczy jednego raportu. **Update all** przy nazwie agenta obejmuje instalacje tego produktu. **Update all CLIs** wysyła osobne żądanie dla każdego dostępnego celu z listy. Obie akcje zbiorcze obejmują natywny CLI tylko przy `upgrade_only_supported` i przekazują dokładny cel z `upgrade_only`. Starsze workery zachowują pojedynczy **Update**. Dla ACP żądanie zawiera `worker_id`, `tool_id`, dokładną wersję i `expected_source` z raportu. Identyczne identyfikatory profili na różnych workerach pozostają rozróżnialne. Na połączonym komputerze gateway sprawdza udostępnianie konfiguracji. W zakładce **Agent CLIs** wybranego workera widać również metodę instalacji, stan i szczegóły błędów. Kropka przy Workers sygnalizuje dostępną aktualizację. [CLI dostawców](provider-cli.md)

Opcjonalne `InstallCliRequest.install_id` (**5**) jest UUID próby przekazywanym do workera;
puste pole zachowuje generowanie id w gatewayu. To pole oraz raportowe
`CliInstallStatus.install_id` i `UpdateStep.request_id` kroku CLI są nieprzezroczyste dla
routingu komputerów: nie dostają sufiksu domu i nie wybierają trasy. `worker_id` nadal
podlega zwykłemu routingowi i kontroli właściciela. Id służy wyłącznie korelacji;
nie zapewnia trwałego uruchomienia, deduplikacji żądań ani odtwarzania po rozłączeniu.

### Narzędzia automatyzacji

Status (2026-11-17): narzędzia, interaktywny Preview i osobna zakładka Agent tools
z automatycznym startem instalacji przy włączeniu i ustawieniami sesji są zaimplementowane w kodzie;
dostępność w wydaniach wynika z promocji kanałów. Szczegóły kontraktu:
[automation-tools.md](automation-tools.md).

`Worker` zawiera raport `agent_tools` z wersją, ścieżką, instalacją i readiness
`agent-browser`, `agent-desktop` oraz `agent-device`. BFF wystawia owner-scoped
akcje `POST /api/workers/agent-tools/{refresh,install,enable,run}`, które
wywołują odpowiednio `RefreshAgentTools`, `InstallAgentTool`,
`SetAgentToolEnabled` i `RunAgentTool`. Gateway sprawdza własność workera,
online/capability oraz grant przed wysłaniem komendy do workera.
Jednorazowy `RunAgentTool` zachowuje ograniczony wynik diagnostyczny inline
(PNG do 4 MiB, tekst do 512 KiB), bez publikacji w transkrypcie.

Settings → Agent tools pokazuje niezależnie rozwijane karty Agent Browser,
Agent Desktop i Agent Device. Każda ma domyślnie wyłączone granty per worker,
status gotowości, wersję, instalację/aktualizację i log na żądanie.
Zbiorczy przełącznik ma stan włączony, wyłączony i mieszany; kliknięcie mieszanego
włącza dostęp na dostępnych workerach. Niedostępne cele pozostają w liczniku
i mają wyjaśnienie blokady. Stan i błędy operacji są wspólne dla kart także po
zwinięciu; podsumowanie sygnalizuje instalacje i błędy bez rozwijania.
`SetAgentToolEnabled(enabled=true)` uruchamia potrzebną instalację przez
istniejący workerowy instalator, z runtime Browser, a potem zapisuje grant.
Włączenie wymaga online; wyłączenie lokalnego grantu działa też offline.
Szczegóły ręcznego przygotowania OS/SDK i ograniczeń są w automation-tools.md.
Sterowanie użytkownika pozostaje w Preview wątku.

W **Worker access → Agent Desktop** klient pokazuje **Allow physical input**,
gdy gateway zwraca opcjonalne pole `WorkerAgentTool.allow_physical_input`.
Zmiana zapisuje się od razu przez `SetAgentToolEnabled` dla jednego workera.
Włączenie wymaga dostępu do Agent Desktop oraz połączenia z workerem.
Zgodę można cofnąć również offline. Obowiązuje od następnej tury.
Wyłączenie Agent Desktop usuwa tę zgodę. Włączenie zbiorcze jej nie przywraca.

Wiersz obsługiwanego Maca zawiera również
**Allow use while locked**. Przełącznik jest domyślnie wyłączony. Włączenie
wymaga połączenia z Makiem i dostępu do Agent Desktop. Wyłączenie działa
również po rozłączeniu Maca. Przełącznik zbiorczy i **Allow physical input**
nie nadają tego uprawnienia. Cofnięcie dostępu do Agent Desktop je usuwa.
Klient wysyła osobną zmianę `allow_locked_use`, także dla wartości `false`.

Podczas zatwierdzonej operacji przy blokadzie nagłówek pracy w wątku pokazuje
**Working while locked**. Mini Preview pulpitu znika. Po ostatnim wywołaniu
status pozostaje przez 1,2 s, żeby nie migał między kolejnymi czynnościami.
Zakończenie tury lub utrata połączenia usuwa go od razu. Historia nie odtwarza
tego statusu. [Zdarzenia na żywo](protocol.md#dostęp-do-aplikacji-w-tle-na-macos)

`WorkerAgentTool` udostępnia klientowi bieżący katalog Device, obsługę połączeń między workerami i rewizję grantu. Wysłanie `device_sharing` w `SetAgentToolEnabled` zapisuje pełną listę wybranych projektów i telefonów oraz dostęp dla wątków poza projektem. Klient dołącza odczytaną `expected_revision`. Po konflikcie pobiera aktualny wybór. Edycja udostępniania i przełącznik lokalnego dostępu są osobnymi operacjami.

`UserSettings.agent_tool_defaults` i odpowiadające pole `UpdateUserSettingsRequest`
przechowują Browser (viewport i preferencja kolorów), Desktop (domyślna aplikacja) oraz Device
(platforma, start emulatorów i czas oczekiwania). UI korzysta ze wspólnego
`PUT /api/settings/user`, wersjonowania i synchronizacji overview; zapis jednej karty
zachowuje pozostałe narzędzia. Formularz potwierdza sukces według stanu zapisanego
przez gateway, a nie optymistycznego podglądu. Reset wymaga Save defaults.
Zapis i reset ustawień sesji nie zmieniają zgód workerów.
Zakres to wszystkie workery użytkownika; wartości i pierwszeństwo jawnych argumentów
opisuje [automation-tools.md](automation-tools.md#domyślne-ustawienia-sesji).

W wątku `WatchAgentPreview` przyjmuje `thread_id`, `scope` i `max_fps`.
[Podgląd bezpośrednio w czacie bota](#aktywność-w-rozmowie) korzysta z osobnego
wariantu tego wywołania. W wątku `scope` wybiera
wyłącznie narzędzie i cel. Gateway wyprowadza sesję i worker z własnego wątku,
sprawdza grant i `agent_preview_v1`. `SendAgentPreviewInput` wiąże ograniczoną
partię wejścia z tym samym `thread_id` i wydanym `preview_id`.
Addytywne `client_ack=true` włącza potwierdzanie klatek przez klienta:
`AckAgentPreview(thread_id, preview_id, frame_id)` potwierdza wyłącznie klatkę
przekazaną przez tę subskrypcję, po sprawdzeniu właściciela, aktualnego grantu
i tego samego żywego łącza workera. Web/desktop wysyła ACK po narysowaniu obrazu
na canvasie, bez czekania na kolejny cykl odświeżania ekranu. Pełny podgląd
pomija `max_fps`. Gateway wybiera do 60 klatek/s z osobnym kanałem workera
lub do 20 klatek/s ze starszym workerem. Starszy gateway stosuje własny limit. Aplikacja mobilna potwierdza przyjęcie klatki
przed zakończeniem dekodowania. Dla starszych klientów z `client_ack=false`
odbiór potwierdza gateway.

BFF wydziela osobne pule HTTP/2 dla subskrypcji obrazu i dla potwierdzeń
oraz wejścia. Każda z nich rozdziela ruch lokalny i połączone komputery.
Dotyczy to też podglądów w rozmowach z botami. Między przeglądarką a BFF
obraz ma własny strumień SSE. Przy HTTP/1.1 strumienie i krótkie żądania
nadal dzielą limit połączeń przeglądarki do tego samego serwera.

Jeśli cel Desktop/Device zmieni się przed dekodowaniem obrazu, klient potwierdza
odrzucenie starej klatki, aby nie blokowała pierwszej klatki nowego celu.
Web i desktop ponawiają przerwany strumień Preview z rosnącym odstępem,
do trzech prób. Każda próba otwiera nową subskrypcję i ponownie sprawdza
dostęp. Oczekujące wejście i klatki należą do poprzedniej subskrypcji.
Device może otworzyć katalog przed Ready po sprawdzeniu instalacji dokładnej
wersji `0.21.37`, grantu i braku trwającej instalacji; Browser/Desktop oraz
wywołania modelu/MCP/`RunAgentTool` nadal wymagają Ready.

W Preview Device `scope.device_id` wybiera cel z katalogu również dla Linux/Web;
worker rozwiązuje go na katalogowy `--device`. Przekazany identyfikator ma
do 16 KiB UTF-8, bez znaków sterujących, wiodącego `-` ani wartości z samych
białych znaków. Jednorazowy `RunAgentTool` nadal odrzuca `device_id` dla Linux/Web.

BFF udostępnia `POST /api/threads/[id]/preview/events` jako SSE z ciałem protobuf
JSON oraz `POST /api/threads/[id]/preview/input` dla wejścia. Anulowanie HTTP
zamyka watch przez RPC aż do workera. Klatki i wejście nie przechodzą przez
`WatchThread` ani historię, a klient nie otrzymuje adresu lub portu strumienia
workera. Granice ACK, dzierżawy i rozmiarów:
[protocol.md](protocol.md#interaktywny-podgląd-wątku).
`POST /api/threads/[id]/preview/ack` przekazuje potwierdzenie narysowania klatki.
Połączony dom musi ogłaszać `agent_preview_client_ack_v1`; brak capability
odrzuca nowy tryb przed otwarciem watcha. Potwierdzenia korzystają z dotychczasowego
`AgentPreviewAck`. Osobne połączenie z workerem wymaga `agent_preview_stream_v1`,
a [między gatewayami](linked-computers.md#osobne-połączenie-podglądu) wymaga
`preview_link_v1`.

Screenshot zwrócony modelowi przez MCP ma osobny limit mostka 6 MiB i jest
zapisywany w transkrypcie providera oraz `PreviewStore`; końcową trwałą galerię
tworzy `show_images`. To osobne ścieżki od nietrwałych klatek Preview
([agent-visuals.md](agent-visuals.md#zrzuty-narzędzi-automatyzacji)).

### Logowanie z sejfu osobistego

W prywatnej rozmowie z lokalnym botem karta prośby o logowanie pokazuje bota,
witrynę HTTPS, cel, nazwy pól i workera, jeśli jest znany. **Allow sign-in**
przy wybranym wpisie wysyła `UpdatePersonalVault` z akcją `grant_login`.
**Save and allow sign-in** zapisuje nowy wpis i nadaje dostęp przez
`save_login_grant`. Samo dodanie wpisu w **Manage personal vault** nadal
używa `save` i nie nadaje dostępu.

Zgoda pozwala temu botowi zalogować się we wskazanej witrynie na zaufanym
workerze do zadań zleconych przez właściciela. Bot może korzystać z tej samej
sesji do jej wygaśnięcia lub cofnięcia dostępu. Modele nie otrzymują nazwy
użytkownika ani hasła z sejfu. Właściciel rozwiązuje testy CAPTCHA,
przechodzi weryfikację dwuetapową i wykonuje płatności.

Karta odnajduje zgodę po identyfikatorze prośby i bota. Po jej przyznaniu
pokazuje workera z `VaultGrant.browser_worker_id`. Puste pole przy starszej
zgodzie na logowanie oznacza, że bot nie może się zalogować. Właściciel
cofa taką zgodę w sejfie i zatwierdza nową prośbę. Po cofnięciu zgody bot nie
może już korzystać z konta przez Canopy. Konto pozostaje zalogowane w witrynie
do czasu wylogowania lub wygaśnięcia sesji.

### Wypełnianie pól z sejfu

Dla danych do faktury (`billing`) i wysyłki (`shipping`) karta pokazuje bota,
witrynę HTTPS, cel, nazwy pól i workera, jeśli jest znany. **Allow form filling**
nadaje dostęp do wybranych pól istniejącego wpisu przez `grant_profile`.
Po wybraniu **Add entry** formularz informuje o zapisie danych w sejfie.
**Allow form filling** tworzy wtedy wpis z żądanymi polami i nadaje dostęp
przez `save_profile_grant`. Bot może wypełniać te pola w tej witrynie
na zatwierdzonym workerze do odwołania. Właściciel sprawdza i wysyła
formularz oraz wykonuje płatności.

Karta i lista uprawnień pokazują workera ze zgody. Starsza zgoda bez
`browser_worker_id` nie pozwala wypełniać pól. Właściciel musi ją cofnąć
i zatwierdzić nową prośbę. Cofnięcie dostępu nie usuwa danych, które
witryna już otrzymała.

### Historia użycia sejfu

**Manage personal vault → View history** pokazuje właścicielowi historię
całego lokalnego sejfu, również po usunięciu wpisów. Widać czas, czynność,
wynik, bota, witrynę, cel i identyfikator zadania oraz nazwy pól bez wartości.
Wyszukiwanie po bocie, witrynie lub zadaniu i filtr czynności obejmują
załadowane strony. Pierwszą stronę zwraca `GetPersonalVault` w `activity`.
**Load older activity** przekazuje `nextActivityCursor` jako parametr
`activityCursor` lokalnego GET. Błąd pobierania kolejnej strony pozwala
ponowić próbę bez utraty dotychczasowych wyników.

Wynik `released` oznacza przekazanie danych do przeglądarki. Nie potwierdza
logowania, wypełnienia pól ani wysłania formularza. Wynik `reported`
oznacza zgłoszenie płatności przez właściciela.

### Przejęcie sterowania przeglądarką

Właściciel wybiera **Take control** w asynchronicznym pytaniu `ask_user`
z `browser_handoff=true` lub na karcie w prywatnej rozmowie z lokalnym botem.
Karta sprawdza aktualność prośby w `/api/threads/[threadId]/requests`.
**Dismiss request** anuluje pytanie przez `AnswerInteraction(cancelled=true)`.
Zwykły formularz odpowiedzi nie obsługuje tej prośby.

Oddzielny podgląd bez raportów i zrzutów pokazuje protokół, host i ewentualny
port aktywnej witryny. BFF wyłącza zapis strumienia w pamięci podręcznej
przez `no-store`. Klient wyświetla klatki i przyjmuje wejście dopiero po
otrzymaniu zgodnego `browser_handoff_id` w strumieniu Preview. Przy braku
potwierdzenia nie przełącza się sam na zwykły podgląd. Gdy właściciel zamknie
okno po niepotwierdzonej próbie, klient ponownie udostępnia zwykły podgląd,
o ile worker nie blokuje dostępu.
Właściciel powinien ufać workerowi. Blokada obejmuje tylko narzędzia
Canopy Browser. W zwykłym wątku projektu agent może nadal mieć dostęp do powłoki.
Przed oddaniem sterowania trzeba zakończyć lub wyczyścić prywatne formularze.

Jeżeli worker wykryje wypełnione prywatne pola lub nie zdoła ich sprawdzić,
wysyła `return-blocked` bez obrazu, z `browser_returned=false`. Dla trwającej
próby zwrotu i zgodnych `browser_handoff_id` oraz `preview_id` klient kończy
oczekiwanie na potwierdzenie. Zachowuje obraz, sterowanie i otwarte pytanie.
Właściciel może dokończyć lub wyczyścić formularze we wszystkich kartach.
Przy kilku kartach przycisk z ich liczbą otwiera listę. **Close tab** przy nazwie
zamyka wybraną kartę, a **Close preview** w nagłówku zamyka cały podgląd.
Po sprawdzeniu aktywnej strony można ponowić **Return control**.
Ponowienie usuwa ostrzeżenie.

Przy utracie ochrony wcześniejszych wpisów `return-blocked` zachowuje
`BROWSER_MASKS_LOST` dla zgodności ze starszymi klientami. Web i Desktop
pokazują `BROWSER_RESET_NOTICE` z prośbą o zapisanie pracy przed resetem.
Podgląd pozostaje aktywny, a **Return control** jest niedostępne.

Po restarcie workera agent może sam wznowić odczyt wcześniej oddanej
przeglądarki, jeśli worker potwierdzi zgodność strony i odtworzy filtry.
Reset przydaje się, gdy nie można bezpiecznie odzyskać dostępu.

Po restarcie workera właściciel może wejść w **Browser Preview → Take control**
w lokalnym wątku, nawet jeśli zwykły podgląd nie działa. Po przejęciu sterowania,
nieudanej próbie lub utracie ochrony klient sprawdza możliwość resetu przez
`POST /api/threads/[threadId]/preview/reset` z ciałem `{}` (RPC `ResetThreadBrowser`).
**Reset browser** pojawia się tylko po otrzymaniu krótkotrwałego tokenu dla tego
wątku. Odpowiedź ma `no-store`. Klient trzyma token wyłącznie w pamięci na czas
bieżącej próby. Dopiero gdy właściciel potwierdzi utratę kart i niezapisanej pracy,
klient wysyła `{token}` na ten sam adres. Zakończenie strumienia Preview nie rozstrzyga
wyniku resetu. Klient czeka na odpowiedź RPC i nie powtarza operacji automatycznie.
Po błędzie lub wygaśnięciu tokenu **Check again** ponownie sprawdza dostępność resetu.
Kolejny reset wymaga ponownego potwierdzenia.

Po udanym resecie klient usuwa lokalną blokadę. Reset zamyka sesję przeglądarki
bez zwrotu sterowania i bez odpowiedzi na pytanie. Właściciel może zamknąć okno,
odrzucić pytanie przez **Dismiss request** i poprosić agenta o
[rozpoczęcie nowej sesji](automation-tools.md#przejęcie-przeglądarki-przez-właściciela).

Zamknięcie okna, rozłączenie i anulowanie prośby nie zdejmują blokady.
Właściciel może ponownie otworzyć prośbę. **Return control** wysyła osobne
wejście `return-browser`. Klient czeka na `closed` z `browser_returned=true`
i zgodnym identyfikatorem. Gateway odpowiada na pytanie. Zwrot sterowania
nie potwierdza płatności. **Take control** w Browser Preview wątku pozwala
też odzyskać sterowanie bez karty. Ten tryb (`manual`) pozostawia pytanie otwarte.

Po zwrocie sterowania narzędzia Browser filtrują widoczny tekst strony,
który trafia do agenta. W tej samej witrynie agent może korzystać ze zwykłych
widocznych elementów interfejsu. Może otwierać linki, klikać przyciski
i wypełniać pola, które nie wymagają prywatnych danych. Przy formularzach
z danymi prywatnymi, testach CAPTCHA lub płatnościach agent może ponownie
poprosić właściciela o przejęcie sterowania. Płatności wykonuje właściciel.

## No project i katalogi scratch

`GetOverview.projects` zawiera projekt systemowy właściciela o `Project.kind = "scratch"`
(nowe pole **410**); zwykłe projekty mają `kind = "project"`. Jest pierwszy w odpowiedzi.
Klient ukrywa go w zarządzaniu projektami, ale pokazuje w pickerze nowego wątku, filtrze
sidebaru, domyślnym wyborze workspace'u i harmonogramach. Workspace'y scratch są provisionowane
automatycznie na dostępnych dla właściciela workerach zgłaszających `Hello.scratch_root`. Baza to
`<data_dir>/scratch/<user-id>`. Zmiany workerów publikują
również aktualny projekt scratch przez `WatchOverview.project`.

`CreateThread` zachowuje istniejący kontrakt: `project_id` i `workspace_id` wskazują systemowe
zasoby wybrane z overview. Dla nowego głównego wątku scratch `cwd` musi być pusty: gateway nadaje
`<workspace.root_path>/<thread.id>`. Wymuszenie własnego cwd daje `InvalidArgument`.
Fork i wątek boczny dziedziczą katalog źródła. Komenda workera ma `ThreadSpec.scratch = true`
(pole **410**): worker tworzy katalog przed uruchomieniem harnessu, sprawdza jego składniki i odrzuca symlinki.
Błąd utworzenia/walidacji to `SCRATCH_NOT_ALLOWED`; zwykłe wątki nie tworzą brakujących katalogów.

`Thread.cwd` pokazuje pełną ścieżkę. `ListThreads`, wyszukiwanie, wzmianki, archiwum i szyna
zachowują dotychczasowe reguły właściciela oraz drzewa. `sidebar.project_ids` może wskazywać
systemowy projekt, a `ThreadDefaults.workspace_id` — jego workspace. `NewThreadSchedule`
używa jego `project_id` i wybranego `workspace_id` z `placement = "specific"`; każdy run ma nowy cwd.
Botowy `list_projects` zwraca także `kind = "scratch"`; `start_thread` z identyfikatorem
projektu systemowego i workspace'em wybranego workera korzysta z tego samego nadawania cwd.
`CreateWorkspace`, `UpdateWorkspace`, `RemoveWorkspace`
i `UpdateProjectSettings` nie pozwalają ręcznie modyfikować zasobów systemowych.

Scratch powstaje dopiero przy `CreateThread`. `SearchFiles` w scope nowego wątku scratch
zwraca pustą listę; `ListMentionCatalog` pobiera komendy i umiejętności z katalogu domowego workera.
Scope istniejącego wątku używa jego cwd. Pliki są zachowywane bez automatycznego cleanupu,
także po archiwizacji lub usunięciu wątku; panel szczegółów opisuje ręczne sprzątanie.

## Sekrety projektu

Zasady przechowywania, przydziałów i cofania opisuje [secrets.md](secrets.md).
Web i desktop pokazują zakładkę **Secrets** w Projects → projekt
(`features/projects/secrets`). Zakładka pojawia się przy zwykłym projekcie tego gatewaya,
gdy `GetClientCapabilities.methods` zawiera `ListProjectSecrets`. Projekt połączonego
komputera (`Project.node_id`) jej nie ma: w pierwszej wersji sekretami zarządza jego dom.

Lista zawiera nazwę (czcionka o stałej szerokości, zawijana) i czas `updated_at`.
Akcje wiersza to **Replace value** i **Delete**, a **Add secret** jest w nagłówku grupy.
Dialog dodania przyjmuje nazwę i wartość. Dialog podmiany przyjmuje tylko nową wartość.
Nazwa i rozmiar są sprawdzane przed wysłaniem regułami `PROJECT_SECRET_NAME_PATTERN`
i `PROJECT_SECRET_MAX_BYTES` z `@canopy/domain`. Nazwa jest wrażliwa na wielkość liter.
Istniejącej nazwy nie można dodać drugi raz; UI odsyła do Replace value.
Pole wartości jest tekstowe z maskowaniem (`-webkit-text-security`), bez autouzupełniania,
korekty i podpowiedzi menedżerów haseł; przełącznik **Show value** ma `aria-pressed`.
Jednowierszowe pole usuwa znaki nowej linii z wklejanego tekstu. Dlatego wklejenie lub upuszczenie tekstu
z `\n` albo `\r` (np. klucz PEM) przejmuje cały tekst bez zmian, poza polem. Pole pokazuje wtedy
tylko „Multiline value pasted” (readonly) i przycisk **Clear value**, a wartości nie da się odsłonić.
Przycisk **Paste value** czyta schowek przez `navigator.clipboard.readText()` z tą samą zasadą.
Wartość istnieje tylko w stanie dialogu i w żądaniu HTTPS do BFF. Dialog czyści ją
przy wysłaniu, zamknięciu i odmontowaniu. Rejestruje też niewysłaną pracę,
więc aktualizacja nie przeładuje strony w trakcie wpisywania. Po błędzie zapisu użytkownik wpisuje
wartość ponownie. Usunięcie potwierdza dialog „Delete secret?” z fokusem na Cancel;
po usunięciu fokus wraca do Add secret. Teksty dialogów mówią, że zapis i usunięcie
cofają tę nazwę w wątkach, które jej używają. Nie obiecują natychmiastowego
usunięcia pliku z odłączonego workera.

BFF (`routes/api/projects/[projectId]/secrets`): `GET` → `ListProjectSecrets`,
`PUT [name]` z `{value}` (1–32768 znaków, bez innych pól; limit bajtów sprawdza gateway) → `PutProjectSecret`,
`DELETE [name]` → `DeleteProjectSecret`. Odpowiedzi mają `cache-control: no-store`.
`PUT` nie używa `call()`/`failWith()`: przyczyna transportu może zawierać żądanie.
Przekazuje wyłącznie odpowiedź gatewaya bez przyczyny transportu
(`InvalidArgument`, `NotFound`, `PermissionDenied`, `FailedPrecondition`,
`ResourceExhausted`, `Unimplemented`), a w pozostałych przypadkach stały komunikat.
Lista żyje w komponencie, bez wspólnego cache `queries`. Wartości nie trafiają do overview,
diagnostyki ani logów BFF.

Zakładka ma etykietę **Logins and secrets**. Nad grupą Secrets jest grupa **Logins**
(`ProjectLoginRow`, `ProjectLoginDialog`), widoczna, gdy gateway obsługuje `PutProjectLogin`.
Wiersz pokazuje nazwę, odznakę trybu (Automatic / Ask each time), nazwę użytkownika
(z dopiskiem, gdy jest ukryta przed agentami), strony, kod jednorazowy i zgodę na użycie
poza przeglądarką. Dialog **Add login** / **Edit NAZWA** ma pola: nazwa (tylko przy dodaniu),
strony (jedna na wiersz), nazwa użytkownika, przełącznik **Show username to agents**,
hasło (przy edycji puste pole zachowuje zapisane), klucz konfiguracji kodu jednorazowego,
notatka, wybór **Agent use** i przełącznik **Allow outside the browser**. Przy edycji
zapisany kod ma akcje **Replace setup key** i **Remove**. Hasło i klucz korzystają z
`SecretValueInput` i podlegają tym samym zasadom co wartość sekretu. Podgląd **Current code**
liczy kod lokalnie w przeglądarce z wpisanego klucza, żeby właściciel mógł go porównać
z aplikacją. BFF: `PUT api/projects/[id]/logins/[name]` z `{websites, username, showUsername,
notes, askEachTime, outsideBrowser, password?, oneTimeCodeSetup?}` → `PutProjectLogin`,
z tą samą obsługą błędów co zapis sekretu; usunięcie używa `DELETE …/secrets/[name]`.

Panel wątku pokazuje przydział sekretu projektu jak zwykły aktywny sekret.
`ThreadSecret.project_secret` (9) niesie nazwę i jest pusty przy ręcznej prośbie.
Wiersz pokazuje nazwę czcionką o stałej szerokości. Przycisk cofania ma etykietę
„Revoke NAZWA in this thread” i kończy tylko dostęp tego wątku przez `RevokeThreadSecret`.
Usunięcie z projektu jest osobną akcją w ustawieniach. Przydział sekretu projektu
nie tworzy karty prośby nad kompozytorem. Wyjątkiem jest login w trybie Ask each time:
decyzja `pending` z `ThreadSecret.kind = "login"` pokazuje nad kompozytorem kartę
`ThreadLoginApproval` z **Allow for this turn** i **Decline**. Dla przeglądarki karta pyta
„Use login …?” z originem z `ThreadSecret.origin`, dla pliku (`ThreadSecret.access = "file"`)
„Give login … to the agent’s commands?”. Login w panelu to decyzja na turę: wiersz ma ikonę
osoby i etykietę „this turn” z podpowiedzią, gdzie agent może go użyć, a Revoke cofa go
do końca tury. Nagłówek grupy brzmi „Logins” albo „Logins and secrets”. Pasek Browser Preview ma menu **Fill login**
(`PreviewLoginMenu`) z loginami pasującymi do originu strony. Wybór pola wysyła wejście
`login`; wartość dodaje dopiero gateway, a worker wpisuje ją w pole z fokusem.

## Bots

Generowanie maskotki przez BFF używa `POST /api/bots/generate-mascot` z wiadomością
`GenerateBotMascotRequest` w JSON protobuf. Klient podaje `botId` dla zapisanego
bota albo wybór instancji, modelu oraz workera ze szkicu. Wejście to `prompt`,
`referenceImage` (bajty w base64) albo oba pola. `ClientCapabilities.bot_mascot_reference_image`
potwierdza obsługę obrazu przez gateway.
`GenerateBotMascotResponse.shape` można przesłać w `CreateBot` lub `UpdateBot`.
Samo wywołanie generowania nie zmienia konfiguracji ani rozmowy. [Wygląd bota](bots-wizard.md)

Boty bezpośrednich partnerów mają kwalifikowane id i `Bot.node_id` (800). `ListBots` sumuje
domy, pozostałe dozwolone akcje trasują do domu; `WatchBotConversation` zachowuje strumień
kart i odpowiedzi. `GetBotProviderInstances(GetBotRequest)` / `GET /api/bots/:botId/providers`
dostarcza bezsekretowy katalog providerów domu do edytora i zmiany modelu. Online `ReadBotExchange`
pobiera rozmowę między botami z domu odbiorcy, offline z pełnego lustra. `remote_bots` obejmuje
trwałe lustra rozmów z kartami i metadanymi rutyn/przypomnień. Po utracie łącza lista i odczyt
zostają, UI pokazuje maszynę i przyczynę, blokuje composer, karty, edycję i akcje. Connectory
autoryzuje się w domu bota; lokalne konta nie są jego katalogiem. Szczegóły capability,
allowlisty i błędów: [etap 5](linked-computers.md#konkretny-protokół-etapu-5).

### Wątki zlecone przez bota

`GET /api/bots/:botId/delegated-threads` wywołuje `ListBotDelegatedThreads` w domu bota.
Aplikacja mobilna wywołuje tę metodę bezpośrednio przez Connect po otwarciu panelu.
Oba moduły, Threads i Bots, muszą być włączone u wywołującego i w domu bota. Z połączonego
komputera wymagany jest odczyt na żywo. Identyfikatory wątków w odpowiedzi dostają
oznaczenie komputera tak jak w overview.

Gateway stosuje te same reguły co [liczniki aktywności](bots.md#aktywność-zleconych-wątków).
Uwzględnia bezpośrednie powiązania w `bot_started_threads` w domu bota. Pomija cudze,
usunięte, przeniesione i zarchiwizowane wątki oraz wątki z archiwalnych projektów.
Zwraca do 20 wątków z polami `thread_id` i `state`. W zadaniach Desktop
`BotDelegatedThread.desktop_computer` zawiera nazwę zatwierdzonego komputera.
Web i Desktop pokazują ją zamiast projektu również po zakończeniu zadania.
Najpierw są wątki czekające na odpowiedź lub zgodę
(`waiting`), potem pracujące (`working`), następnie wątki w kolejce lub z zadaniem w tle
(`queued`, `background`), a na końcu zakończone lub bezczynne (`finished`, `idle`).
W każdej grupie decydują malejąco czas aktualizacji i identyfikator.
`has_more` wskazuje, że lista zawiera tylko część wyników. Tytuły i projekty pochodzą z overview.

### Historia przebiegów rutyny

`GET /api/bots/:botId/routines/:routineId/runs` wywołuje `ListBotRoutineRuns`.
Gateway sprawdza właściciela, bota i przynależność nieusuniętej rutyny. Zwraca do 20 tur
od najnowszej według czasu utworzenia i identyfikatora. Klient przekazuje niepuste
`next_before` jako parametr `before` następnego żądania. Kursor musi należeć do tej samej
rutyny. Odczyt obejmuje również kontynuacje. Opis działania i jego wynik nie zawierają
surowych argumentów ani odpowiedzi narzędzia. Dla zakończonej tury klient może otrzymać
do 4000 znaków ostatniej zapisanej odpowiedzi asystenta po zamaskowaniu poświadczeń.

Web i Desktop przekazują `routineHistory=1` przy odczycie `/api/bots/:botId/events` i
`/api/bots/:botId/history`. BFF ustawia `WatchBotConversationRequest.omit_routine_activity`
(1112). Na iOS i Androidzie klient ustawia to pole bezpośrednio w strumieniu i przy odczycie
starszych stron. Historię pobiera przez Connect metodą `ListBotRoutineRuns`.
Gateway pomija zdarzenia rutyn czasowych i ich kontynuacji w zapytaniu SQL przed
podziałem na strony, także przy aktualizacjach przyrostowych. Każdy wariant ma własny
zakres kursora, więc po aktualizacji klient jednorazowo odświeża zapisaną końcówkę rozmowy.
W pełnej rozmowie pole `BotMessage.routine_activity` (463) oznacza te zdarzenia.
Dzięki temu gateway może je też pominąć w kopii rozmowy z komputera offline.
[Historia rutyny w profilu bota](bots.md#historia-rutyny)

Rutyny bota są częścią `BotConversation.routines` (pole 560), jednorazowe pobudki
`reminders` (561). Ten sam strumień SSE aktualizuje panel bez wpisów technicznych
w rozmowie. `SetBotRoutineEnabled` / `DeleteBotRoutine` i `CancelBotReminder` sprawdzają
właściciela i bota. BFF: `PUT|DELETE /api/bots/:botId/routines/:routineId` oraz
`DELETE /api/bots/:botId/reminders/:reminderId`. Tworzenie/edycja instrukcji i crona
odbywa się wyłącznie przez narzędzia bota. `Bot.owner_user_id` (560) pozwala zapisać
lokalną preferencję panelu osobno dla właściciela. `BotApproval.routine_title` (560)
opisuje pochodzenie widocznej karty. Szczegóły ukrytych tur: [bots.md](bots.md).

### Aktywność w rozmowie

Status (2026-12-06, kod źródłowy). Web, Desktop i mobile renderują wiersz nad polem
wiadomości z `BotConversation.chat_activity` (1115). Pole niesie zamknięty zestaw
stanów prywatnego czatu i przechodzi przez ten sam strumień co historia, również
w aktualizacji bez nowych wiadomości. Przy `IDLE` znika status samego bota.
Przy `UNSPECIFIED` starszego gatewaya telefon korzysta z `status_line` i `working`.
`status_line` pozostaje dostępne dla podglądu pracy w tle.

`BotConversation.preview_turns` (1116) zawiera do czterech wpisów. W prywatnym
czacie bota wpis z pustym `thread_id` oznacza, że bot sam korzysta z narzędzia.
Pole `turn_id` wskazuje turę bota, a `desktop_worker_id` i `desktop_computer`
wskazują komputer. W webie i Desktopie rodzaj podglądu zależy od `direct_tool`.

| Narzędzie | `direct_tool` | `desktop_app` | Przykładowy status |
|---|---|---|---|
| `use_browser` | `browser` | `Browser` | Using Agent Browser on MacBook Pro |
| `use_device` | `device` | Nazwa urządzenia | Using Pixel 9 via MacBook Pro |
| `use_desktop` | Puste | Nazwa aplikacji | Using MacBook Pro · Brave |

Przy pustym `desktop_app` klient pokazuje np. **Working on MacBook Pro**.
Narzędzia działają też przy wyłączonym module Threads. Na komputerze docelowym
nie potrzeba projektu, katalogu roboczego ani dostawcy modelu. Dla Agent Device
właściciel musi udostępnić działające urządzenie do pracy bez projektu.

Przycisk **Stop reply** obok pola wiadomości zatrzymuje całą odpowiedź, także
przy zwiniętym podglądzie lub bez obrazu. Dla tej tury klient wysyła
`POST /api/bots/:botId/interrupt` z `expectedTurnId` równym `turn_id`.
BFF przekazuje do `InterruptBot` identyfikator bota ze ścieżki i identyfikator tury.
Spóźnione żądanie nie zatrzyma kolejnej odpowiedzi. Dla zwykłej odpowiedzi
o dostępności przycisku decyduje `working`, a klient nadal wysyła `{}`.

Podgląd bota pojawia się tylko z niepustym `desktop_app` w aktualnym
strumieniu rozmowy. Widoczny, rozwinięty podgląd w panelu szczegółów lub nad
czatem wysyła `POST /api/bots/:botId/preview/events`. BFF przyjmuje wyłącznie
`botId` zgodne ze ścieżką (również kwalifikowane), `botTurnId` i opcjonalne
`maxFps`. Gateway ustala cel na podstawie zatwierdzonej czynności. `WatchAgentPreview` zwraca klatki
PNG w trybie `screenshots` z rosnącym `frameId` w ramach jednego `previewId`.
Klient prosi o jedną klatkę na sekundę także po powiększeniu. Nie otwiera
`WatchThread`, nie wysyła potwierdzeń klatek ani poleceń do komputera.
Zwinięcie lub ukrycie podglądu kończy odbiór i usuwa obraz. Zmiana tury,
narzędzia, komputera lub etykiety celu zamyka poprzednią subskrypcję.
Podgląd Agent Browser w czacie bota służy wyłącznie do oglądania. Przejęcie
przeglądarki przez **Take control** nadal dotyczy osobnej sesji wątku.

Wpisy z niepustym `thread_id` dotyczą zadań zleconych w wątkach
(`start_thread`), po jednej parze `thread_id` i `turn_id` na wątek. Gateway sprawdza
właściciela, moduły Bots i Threads, bieżący zakres projektów oraz pochodzenie
zlecenia z prywatnego czatu. Uwzględnia wątki uruchomione przez tego bota
z `required_agent_tool` ustawionym na `browser`, `desktop` lub `device`.
Dla Browser i Device może wskazać pierwszą turę albo kolejną zleconą przez
bota osobną turę w tym wątku. Dla Desktop wskazuje tylko zatwierdzoną turę.
Poza zakresem projektów gateway obsługuje jeszcze dawne zatwierdzone zlecenia
Desktop bez projektu. Wykonywana tura ma pierwszeństwo przed oczekującą w kolejce.
Dopisek do cudzej tury, praca w tle, wiadomość z komunikatora i sesja
z sejfem nie są źródłami podglądu.

W webie i Desktopie każda para wątku i tury z niepustym `BotPreviewTurn.desktop_computer`
w bieżącym strumieniu ma własny wiersz nad polem wiadomości i przycisk **Stop task**.
Wiersze zastępują ogólny komunikat o oczekiwaniu na wynik wątku. Pokazują
`Working on MacBook Pro`, a w trakcie wywołania Desktop np. `Using MacBook Pro · Brave`.
Nazwa aplikacji pochodzi tylko z `ThreadAutomationActivity.app` dla tego wątku i tury.
Po zakończeniu wywołania lub wycofaniu aktywności nazwa aplikacji znika.
Rozwinięcie wiersza pokazuje tytuł i **Open thread**. Przy kilku zadaniach
tytuły widać już przed rozwinięciem.

**Stop task** działa także przy zwiniętym podglądzie. Klient wysyła
`POST /api/threads/:threadId/interrupt` z `expectedTurnId` równym `turn_id` z tej
samej pary. BFF przekazuje oba identyfikatory do `InterruptThread`. Gateway
anuluje tę turę w kolejce lub przerywa ją w trakcie pracy. Jeśli już się
zakończyła, żądanie nie zatrzyma kolejnej. Zwykłe zatrzymanie z wątku
nadal przyjmuje `{}`. **Stop reply** pozostaje osobną akcją bota.

Lista wchodzi do skrótu stanu sterowania. Zakończenie delegowanej tury
zmienia stan także przy tej samej historii i `chat_activity`. Gateway
przesyła całą listę również przy `controls_unchanged`, aby nowy odbiorca
z zapisanym kursorem mógł wznowić obserwację. Strony starszych wiadomości
(`before_seq > 0`) i [lustra offline](linked-computers.md#podgląd-zleceń-bota)
mają pustą listę.

BFF otwiera `WatchThread` dla wskazanych wątków i przekazuje zmiany
aktywności przez strumień rozmowy. Aplikacja mobilna otwiera `WatchThread`
bezpośrednio. W obu przypadkach `watchPreviewActivity` zaczyna obserwację
od zapytania o bieżącą aktywność. Tylko potwierdzenie przez gateway
źródła dla zgodnej pary identyfikatorów może uruchomić
[automatyczny mini Preview](automation-tools.md#automatyczny-mini-preview).
Odczyt historii i samo zlecenie nie uruchamiają transmisji obrazu.

Przyjęte wypowiedzi z komunikatorów i potwierdzone wysyłki przechodzą przez
zwykłą paginację oraz przyrostowe aktualizacje historii. Pole
`BotMessage.messenger_label` (456) podaje autora i źródło lub miejsce publikacji.
Gateway uzupełnia etykiety strony historii właściciela przy odczycie. Zachowuje
oryginalny zapis na potrzeby historii modelu. Gdy Slack zwróci nazwę po wyświetleniu
wiadomości, klient może ją odebrać w aktualizacji przyrostowej tej tury.
Wpis potwierdzonej bezpośredniej wysyłki oraz prywatna wiadomość
`message_user` z komunikatora korzystają z `BotMessage.attachments`. Dzięki
temu klient pokazuje pliki także w wiadomości wysłanej bez tekstu.

Opcjonalne pole `BotMessage.messenger_post` (465) dotyczy potwierdzonej
wysyłki narzędziem lub dostarczonej odpowiedzi. Gateway sprawdza właściciela,
bota, turę i zapis dostarczenia. `destination_key` to klucz do porównywania
komunikatora, konta, kanału lub rozmowy prywatnej i wątku. `account_name`
podaje nazwę konta z chwili wysyłki, o ile zachowała się w etykiecie.
`approval_id` wskazuje `BotApproval.id` tylko dla automatycznej zgody na to
samo wywołanie i cel. Na połączonym komputerze oba identyfikatory zgody
mają ten sam przyrostek komputera.

Klient zachowuje identyfikator każdej wiadomości. Włącza regułę do jej
szczegółów dopiero po odczytaniu obu wpisów. Brak pola, np. przy starszym
gatewayu, zachowuje osobne karty. Zdarzenie o kodzie
`MESSENGER_REQUEST_FAILED` pozostaje widoczne poza zwiniętymi grupami zdarzeń.
Zmiana wersji kursora jednorazowo odświeża zapisaną końcówkę rozmowy
z aktywnością rutyn i bez niej.

Status (2026-12-06, kod źródłowy). `BotMessage.thread_reply_excerpt` (458)
przenosi krótki fragment odpowiedzi zapisanej w raporcie z tury wątku dla
prywatnego czatu bota. Fragment dotyczy raportowanej tury także po późniejszej
pracy w wątku. Pola `text` używa się nadal jako opisu zdarzenia.

Status (2026-12-06, kod źródłowy). `BotRoomDiscussion.active_workspace_bot_id`
(13) wskazuje bota, który zlecił trwającą turę workspace’u. Lekki
`GetBotRoomActivity` podaje te same delegacje jako mapę
`workspace_thread_bots` (4) według identyfikatorów dyskusji. Oba odczyty
podają identyfikator delegującego bota także po zakończeniu jego zadania.
Mapa `running` nadal zawiera wyłącznie stany trwających zadań botów.
[Aktywność grupy](pokoje-botow.md#kiedy-boty-pracują)

`Bot.unread_count` (561) i `last_read_seq` (562) obejmują widoczne wiadomości bota
do użytkownika, w tym jawne `message_user`; ukryte wykonania nie zwiększają licznika.

`DeleteBot` / `DELETE /api/bots/:botId` przyjmuje aktywnego lub archiwalnego bota.
Żądanie trafia do jego domowego gatewaya i korzysta z tej samej kontroli właściciela.
Szczegóły zatrzymania pracy i retencji opisuje [cykl życia botów](bots.md#6-api).

`POST /api/bots/:botId/summarize` wywołuje `SummarizeBotConversation`.
BFF bierze identyfikator bota ze ścieżki. Pusty `conversationId` wskazuje
prywatny czat właściciela. Klient generuje `requestId` po potwierdzeniu
i ponownie wysyła ten sam identyfikator, gdy zabraknie odpowiedzi.
Zamknięcie okna postępu pozwala wrócić do czatu podczas podsumowywania.
Wyjście z czatu przerywa oczekiwanie klienta i przekazuje sygnał anulowania
do gatewaya.

`MarkBotRead` / `POST /api/bots/:botId/read` potwierdza `through_seq` monotonicznie,
z kontrolą właściciela i ograniczeniem do istniejących wiadomości. UI potwierdza
snapshot tylko w widocznej karcie. Odpowiedź zachowuje podgląd ostatniej wiadomości.

`RenameProject` zmienia nazwę zwykłego projektu właściciela. `ArchiveProject` atomowo
archiwizuje projekt, workspace'y i wątki przez istniejący lifecycle oraz anuluje
harmonogramy projektu, zachowując historię i pliki workerów. Scratch jest wykluczony.
`OverviewUpdate.project` z `Project.archived_at` (pole **480**) usuwa projekt z indeksu.
Obie operacje są dostępne również botom z tą samą walidacją; archiwizacja wymaga zgody.
Właściciel archiwizuje projekt w Projects → projekt, sekcja **Archive** („Archive project…”,
potwierdzenie „Archive project?” z liczbą głównych wątków; BFF `POST /api/projects/:projectId/archive`).
Akcja jest tylko przy zwykłym projekcie tego komputera: nie przy scratch ani projekcie połączonego komputera.

`SetProjectColor` (BFF: `PUT /api/projects/:projectId/color`) przyjmuje kolor
szesnastkowy w formacie `#RGB` lub `#RRGGBB`. Pusty ciąg przywraca dobór z nazwy.
Operacja obejmuje aktywne zwykłe projekty właściciela. `Project.color` przenosi zapisane
`#rrggbb` w odpowiedzi, snapshotach i zmianach overview. Pusta wartość wskazuje kolor
automatyczny, również w projektach zapisanych przed migracją.

`SetProjectImage` (BFF: `PUT /api/projects/:projectId/image`) przyjmuje kwadratowy
PNG, JPEG lub WebP do 10 MiB i 4096 × 4096 pikseli. Puste bajty usuwają zdjęcie. Gateway sprawdza
właściciela i stan projektu, normalizuje kadr do PNG 128 × 128 z przezroczystością,
usuwa metadane źródła i zapisuje zakodowaną miniaturę do 24 KiB. Pole
`Project.image_base64` trafia do odpowiedzi oraz snapshotów i aktualizacji overview.
Limit snapshotu w BFF wynosi 8 MiB, tak jak w kolejkach routingu overview gatewaya.
Puste pole przywraca inicjały w kolorze projektu.

W web i desktopie właściciel otwiera **Projects → projekt → Project details**.
Wiersz **Project image** pozwala wybrać plik, przesunąć obraz w kwadratowym podglądzie
myszą, dotykiem lub strzałkami, wyśrodkować kliknięty punkt, zmienić powiększenie
i zapisać kadr. Akcja **Remove** przywraca inicjały po potwierdzeniu. Te same
oznaczenia projektu są widoczne w nagłówkach, na pasku bocznym, w selektorach
i palecie komend.

W webie i Desktopie ekran konfiguracji oznacza dodawanie projektów jako opcjonalne.
Lista projektów wyjaśnia, że projekt wskazuje katalog do pracy agenta.
Może to być np. katalog z fakturami. Prywatną rozmowę z botem można zacząć
bez dodawania projektu.

Sekcja Bots korzysta z tego samego `GatewayService` i uwierzytelnienia BFF. Osobny
kontrakt `bots.proto` opisuje CRUD botów, rozmowy i ich stream, zgody oraz zdalne MCP.
`ListBotApprovalRules` i `DeleteBotApprovalRule` są owner-scoped i trasowane do domowego
gatewaya bota. BFF: `GET /api/bots/:botId/rules` oraz
`DELETE /api/bots/:botId/rules/:ruleId`. Reguły powstają wyłącznie z utrwalonej opcji karty:
`AnswerBotApproval.rule_option_id` (1001) zapisuje dokładnie wybrany zakres i zatwierdza
bieżącą akcję w jednej transakcji. `BotApproval.rule_options`, `allowed_by_rule`, `thread_id`
i `request_id` (1001–1004) przenoszą opcje, kopię użytej reguły lub widok oryginalnej zgody
narzędzia w wątku. Odpowiedź na taki widok jest kierowana do tego samego żądania lokalnie
lub przez istniejącą trasę połączonego komputera; nie tworzy drugiej decyzji.

Dla karty z `thread_id` klient oferuje **Allow once** i **Deny** bez zmiany polityki bota.
Dla dostępu w tle na Macu i sterowania aplikacją jako administrator na Windows
gateway wiąże kliknięcie z uwierzytelnionym właścicielem w `AnswerBotApproval`.
W transakcji odpowiedzi sprawdza właściciela, dostęp obu modułów, aktywną turę
i powiązanie wątku z botem, w tym aktualne powiązanie na połączonym komputerze.
Do zgody potrzebny jest poprawny opis i cel czynności. Karta nie nadaje uprawnień
na przyszłość. Samo `bot_thread_access` w `AnswerInteraction` nie upoważnia do tej decyzji.

#### Zgoda na dostęp bota do przeglądarki, urządzenia lub pulpitu

Dla `use_browser`, `use_device` i `use_desktop` gateway wysyła kartę `BotApproval`
rodzaju `approval`, bez `thread_id`, z jedną opcją `rule_options`. Jej `kind`
to odpowiednio `browser`, `device` lub `desktop`. Pole `target_id` wskazuje
workera. Klient pokazuje **Computer**, **Task** i **Access**, a dla Agent Device
również **Device**. Karta nie pozwala edytować zadania ani zmieniać polityki bota.

**Deny** odrzuca prośbę. **Allow once** daje botowi dostęp do wskazanego narzędzia
na wybranym komputerze do końca odpowiedzi, także na kolejne czynności w tej turze.
Dla Agent Device zgoda obejmuje tylko wybraną platformę i urządzenie.
Bot pyta również w trybie **Never (full access)**, jeśli nie ma odpowiedniej
reguły. **Stop reply** kończy bieżącą turę. Zwolnienie sesji Agent Device
nie zamyka aplikacji na urządzeniu.

W **Decisions** dostępne są tylko **Deny** i **Allow once**. W czacie
**Always allow** otwiera dodatkowe potwierdzenie z fokusem na **Cancel**.
Właściciel widzi zakres przyszłego dostępu i jego skutki. W osobnej sesji
Agent Browser bot może czytać strony i wysyłać formularze. Na urządzeniu
widzi ekran i może sterować aplikacjami, również z zalogowanymi kontami.
Na pulpicie ma dostęp także do innych okien. Dopiero potwierdzenie wysyła
`rule_option_id`. Gateway wiąże regułę z botem, celem i wersją uprawnień.

Po zatwierdzeniu **Manage rules** otwiera listę **Allowed actions**.
Przy automatycznej zgodzie **Manage rule** pokazuje użytą regułę na początku
listy. Właściciel może też wybrać **Edit bot → Allowed actions → Remove rule**,
aby cofnąć zgodę na kolejne zadania.

Przed utworzeniem wątku przez `start_thread` z `required_agent_tool=desktop`
gateway może przesłać kartę z opcją `desktop`. Dla takiego zlecenia **Allow once**
zatwierdza tylko wskazane zadanie. Prośby o uprawnienia z uruchomionego wątku
nadal wymagają osobnej decyzji.

#### Konfiguracja uprawnień bota

`BotConfiguration.trusted_run_permissions` (1006) rozszerza uprawnienia dopuszczonych tur z komunikatorów i wymian między botami. Pole może ustawić właściciel. Przy tworzeniu domyślną wartością jest `false`, a pominięcie pola przy aktualizacji zachowuje poprzednią wartość, także przy zapisie ze starszego klienta.

`BotConfiguration.thread_permission` (1001) wybiera domyślne uprawnienia nowych wątków bota.
Pole jest opcjonalne: brak przy aktualizacji zachowuje zapisany wybór, przy tworzeniu
oznacza `user_default` (**Inherit default**), czyli domyślny tryb właściciela z Settings → Threads.
Stałe nadpisania: `ask`, `read_only`, `accept_edits`, `full_auto`, `full_access`.
Migracja zamienia brak wyboru i `same_bot` na `user_default`, zachowując jawne wybory.
`ThreadDefaults.subagent_permission_mode` (7) jest ustawieniem użytkownika w DB:
`UNSPECIFIED` = **Same as parent**, pozostałe wartości ograniczają tryb nowych subagentów
do wyboru właściciela i sufitu rodzica. Ustawienia projektu nie przyjmują tego pola.
`Thread.permission_mode_note` (1040) opisuje ograniczenie przy tworzeniu; panel szczegółów
web i mobile pokazuje je obok zapisanego trybu. Jawna późniejsza zmiana trybu czyści tę notatkę.
`ListThreadApprovals` pobiera tylko oczekujące zgody narzędzi aktywnych tur właściciela,
bez snapshotów wątków. `thread_id` jest kotwicą trasowania; `other_thread_ids` uzupełnia
partię do 512 wątków tego samego domu. Zdalne karty używają kwalifikowanego id oryginalnego
żądania, więc odpowiedź nie wyszukuje karty na innych komputerach. Szczegóły i zestaw
chronionych akcji: [bots.md](bots.md).
`SidebarSettings.pinned_bot_ids` ma numer 350. Pełny zakres: [bots.md](bots.md).

## Git worktrees

`GetWorktreeSettings` / `UpdateWorktreeSettings` (zakres: projekt lub wszystkie × komputer lub wszystkie, nadpisania z wersją; konflikt = 409 w BFF) oraz `ListGitRefs(workspace_id)` dla kompozytora (refy, poprzednie worktree, efektywne ustawienia; `supported = false` dla starszego workera). `CreateThreadRequest.workspace_mode`, `base_ref`, `worktree_id`; `Thread.worktree`. BFF: `/api/worktrees/settings` (POST odczyt, PUT zapis), `/api/worktrees/refs`. UI: Settings → Worktrees, pickery workspace i refu pod kompozytorem nowego wątku, gałąź w nagłówku, panelu i karcie wątku. Szczegóły: [worktrees.md](worktrees.md).

`ListWorktrees` zwraca bieżące rekordy w zakresie projektu/komputera albo pojedynczy rekord po id
(również usunięty), status i przyczynę niedostępności. `CleanupWorktrees` przyjmuje `dry_run`,
zwraca listę „would remove / kept” albo wyniki usunięć. `RemoveWorktree` wymaga id i oczekiwanego HEAD;
`confirm_local_changes` oznacza jawne potwierdzenie utraty lokalnych plików. `RevealWorktree` otwiera
folder na workerze. BFF: `/api/worktrees` (POST lista, DELETE usunięcie),
`/api/worktrees/cleanup` i `/api/worktrees/reveal` (POST). Wszystkie operacje są owner-scoped,
zdalne przez linked computers wymagają capability `remote_worktrees`. `Thread.worktree.removed_at` zachowuje historię
i wyłącza akcje usuniętego katalogu. Pola Cleanup dziedziczą zakresy ustawień Creation/Branches.

W ustawieniach `ListWorktrees` może podać `failed_cleanup_token` lub `failed_cleanup_reason`
dla odkrytego zablokowanego wpisu. `CleanUpFailedWorktree` przyjmuje `worktree_id`,
`expected_cleanup_token` i jawne `confirmed`, przez `POST /api/worktrees/failed-cleanup`.
Gateway ponawia discovery workspace'u właściciela i wymaga włączonego modułu Threads.
Id zakwalifikowane komputerem kierują akcję do gatewaya, który znalazł wpis.

`ContinueThreadInWorktree(thread_id, base_ref, client_request_id)` tworzy nowy wątek główny z nowym
worktree w workspace źródła, zachowując ustawienia agenta i dodając skrót widocznej rozmowy przed
uruchomieniem sesji. Źródło musi mieć usunięte zarządzane worktree i pozostaje tylko do odczytu;
może być zarchiwizowane. BFF: `POST /api/threads/[threadId]/continue-worktree`.
Idempotencja obejmuje przygotowanie worktree; powtórzenie żądania zwraca ten sam nowy wątek.
Pełna historia dostawcy i niezapisane lokalne pliki nie są odtwarzane. Starszy gateway wymaga
aktualizacji; bez dostępnego workera lub domu akcja pozostaje nieaktywna.

`PreviewThreadTransfer(thread_id, worker_id)` zwraca, co przejdzie na inny worker tego gatewaya (albo powód
blokady), `StartThreadTransfer(thread_id, worker_id, workspace_id, local_files, confirmed_secrets, expected_head)`
zaczyna przeniesienie w tle, a `GetThreadTransfer(id)` zwraca jego stan i postęp. BFF:
`PUT`/`POST /api/threads/[threadId]/transfer` i `GET /api/thread-transfers/[transferId]`. Szczegóły:
[thread-transfers.md](thread-transfers.md).

`ThreadWorktree.external`, `locked`, `prunable`, `missing`, `unavailable_reason` opisują pochodzenie
i dostępność. Lista łączy git z rejestrem; wybór odkrytego id rejestruje wpis jako zewnętrzny
dopiero przy tworzeniu wątku. Wpisy zewnętrzne są tylko do odczytu w ustawieniach.
Discovery, weryfikacja wyboru i zgodność starszych workerów: [worktrees.md](worktrees.md#worktree-utworzone-poza-canopy).

## Widoczność narzędzi i widoków

W webie i Desktopie wszystkie widoki na pasku nawigacji oraz **Activity** są
domyślnie włączone. Domyślnie wyłączone są **Today priorities**, **Suggestions for repeated tasks** i **Decisions**.
Zmiany widać od razu we wszystkich kartach tego samego profilu i originu
(`DevicePreferences`, zdarzenia `storage`). Ustawienia widoczności nie zmieniają
ustawień konta Threads i Bots ani pracy agentów.

**Settings → Threads → Thread list → Sidebar** zawiera przełącznik **Today priorities**.
Wyłączenie go ukrywa [plan dnia](#lokalny-plan-dnia) nad listą wątków i akcje planowania w menu
wątku. Plan nadal uwzględnia usunięcia wątków.

W **Settings → Appearance → Navigation** grupa **Account** zawiera **Tips and examples**
(`GeneralSettings.tips_and_examples`). Po wyłączeniu klient ukrywa przełączniki skrótu Explore
i obu rodzajów sugestii. Zachowuje ich wartości. **Reset appearance** przywraca domyślne
ustawienia urządzenia i pozostawia wybór konta oraz **Today priorities** bez zmian.
**Navigation labels** przełącza szynę między **Automatic**, **Icons only** i **Icons and names**.
Przycisk **Show labels** lub **Hide labels** zmienia ten sam wybór. Wyłączenie **Label toggle**
(`showNavigationLabelToggle`, domyślnie `on`) ukrywa przycisk i zachowuje wybrany tryb.

Widoczność **Explore Canopy** i **Today** oraz **Task suggestions** w nowym wątku to niezależne pola
`showExplore`, `showTodayView` i `taskSuggestions` preferencji urządzenia dla gatewaya.
Wszystkie trzy są domyślnie włączone. Pole `repeatSuggestions` steruje
[rozpoznawaniem powtarzanych zadań](threads.md#kolejny-krok-po-odpowiedzi).
Wyłączenie go lub reset wyglądu usuwa lokalną historię tej funkcji.

- **Views** steruje widocznością Connectors, Issues, Pull requests, Projects, Skills, Automations, Autoresearch, Today i Explore Canopy
  w szynie i szufladzie. Ukrycie skrótu pozostawia otwartą stronę na miejscu.
  Bezpośrednie linki, paleta poleceń i skróty klawiaturowe (domyślnie Mod+3…9)
  nadal działają z zachowaniem przypisań.
- **Optional tools** steruje narzędziami dostępnymi dla włączonych modułów
  i bieżącego gatewaya. Wyłączenie **Decisions** ukrywa kolejkę i jej polecenie
  w palecie. Pytania i zgody pozostają w rozmowach. Wyłączenie **Activity**
  ukrywa kalendarz aktywności, a zbieranie statystyk działa dalej.

## Autoresearch

Na komputerze widok `/autoresearch` (Mod+9) działa na gatewayu z metodą `Autoresearch`.
Pozycja w nawigacji, jej widoczność w ustawieniach i polecenie w palecie zależą od
negocjacji tej metody. Parametr `run` otwiera badanie po jego identyfikatorze.
Bez parametrów widok otwiera ostatnio zmieniony szkic, a w razie jego braku
pierwszą pozycję historii lub formularz pierwszego badania. Parametr `create=1`
otwiera nowy formularz. Klient dodaje do adresu parametr `draft` z lokalnym UUID
szkicu, również przy kopiowaniu konfiguracji. Na wąskim ekranie pole wyboru
pokazuje szkice przed badaniami.

Web i Desktop przechowują [szkice badań](autoresearch.md#szkice-badań) w pamięci
okna i w `sessionStorage` według `clientPreferencesScope`. Osobne wpisy zawierają
edytowalne pola, rozmowę i identyfikatory planowania. Nie odtwarzają zgód,
nadpisanych uprawnień ani wyniku walidacji. Przy braku miejsca w pamięci sesji
formularz ostrzega przed odświeżeniem strony. Szkic pozostaje dostępny w pamięci okna.

Szkic obsługuje wysyłkę `plan` niezależnie od widoku. Widoczna historia sprawdza
przez `proposal` stan oczekujących odpowiedzi. Wyjście przerywa odczyty.
Jeśli przeładowanie strony przerwie wysyłkę przed otrzymaniem identyfikatora
wątku, klient czeka na decyzję właściciela. Ponowienie tej samej wiadomości
z tymi samymi ustawieniami zachowuje UUID żądania. Spóźniona odpowiedź nie
przywraca odrzuconego szkicu ani planu zastąpionego nowym.

Formularz korzysta z tej samej konfiguracji w planowaniu i edycji ręcznej.
**Set item target** aktualizuje rozpoznany pierwszy wiersz instrukcji
[zbioru z ocenami](autoresearch.md#zbiór-z-ocenami). Edytor nie ma osobnej
kopii celu. Po przekroczeniu limitu tekstu zachowuje treść i wskazuje pole
do skrócenia. W podglądzie rozpoznany cel jest oddzielony od instrukcji.
Edytor i przycisk kopiowania zachowują kompletny tekst.

Propozycja pokazuje zmianę limitów i ostrzega o zmianie celu. Zmiana samego
progu akceptacji też wymaga decyzji właściciela. **Apply proposal** jest
dostępne tylko dla konfiguracji zgodnej z wysłaną. Walidacja otwiera okno
**Review before starting**. Dopiero jawny start wysyła żądanie `start`.

Przy walidacji metod **Web sources** i **Experiment** klient przesyła w konfiguracji
`permissionMode` z ustawień nowych wątków lub z pola **Agent permissions**.
Klient sprawdza tryb zwrócony przez gateway przed udostępnieniem startu.
Brak pola oznacza **Ask first**. Gateway sprawdza zgodność trybu z workerem
i agentami, a przy starcie zapisuje go w konfiguracji przebiegu.

`Thread.autoresearch_role` rozróżnia planistę (`planner`), badacza (`researcher`),
wykonawcę (`implementer`) i recenzenta (`reviewer`). Tylko trzy ostatnie role mają
`autoresearch_id`. Pole `include_autoresearch` w `ListArchivedThreadsRequest`
i `SearchProjectMessagesRequest` obejmuje także liczniki i zakres kursora.
Po zmianie filtra klient zaczyna od pierwszej strony. Stan filtra zapisuje lokalnie.
Właściciel może nadal otworzyć każdy dostępny wątek po identyfikatorze.

Po zatwierdzeniu końcowego stanu `OverviewUpdate.autoresearch_finished` zawiera
identyfikator, skrócone pytanie i status. Po usunięciu `autoresearch_deleted`
przekazuje identyfikator, również dla scenariuszy i badań bez wątków.
Klienci odświeżają historię i porzucają nieaktualny odczyt. Po przerwie
w połączeniu źródłem aktualnego stanu jest metoda `Autoresearch`.

[Panel **Agent activity**](autoresearch.md#praca-agenta-na-żywo) odczytuje fazę,
role i identyfikatory wątków z nagłówka badania. Otwarty panel korzysta z istniejącego
strumienia `WatchThread` dla jednego wybranego wątku. Na komputerze jest to SSE
`/api/threads/{id}/events`, na telefonie standardowa subskrypcja wątku. Po zmianie
wątku klient zamyka poprzednią subskrypcję. Zamknięcie panelu też ją zwalnia.
Odczyt nie oznacza wątku jako przeczytanego. Zmiana roli dociera z aktualizacją
badania, a fragmenty odpowiedzi bezpośrednio ze strumienia.

Wspólna funkcja `researchLines` w `@canopy/ui/autoresearch` wybiera maksymalnie
60 wpisów z ostatnich pięciu własnych tur. Zamiast polecenia sterującego wyświetla
numer rundy, oznaczenie raportu lub numer tury. Pomija wewnętrzne rozumowanie,
surowe wywołania i wyniki narzędzi. W podglądzie wiadomość ma do 4000 znaków.
Pełna historia pozostaje dostępna w wątku. Panel nie pobiera wcześniejszych
stron rozmowy ani nie zapisuje transkryptu w rekordzie badania.

BFF `POST /api/autoresearch` wywołuje metodę lokalnego gatewaya w imieniu właściciela.
Wszystkie odczyty i zmiany dotyczą właściciela. Cache pomiarów nie trafia do klienta.
W formularzu `clone` wskazuje identyfikator badanego przebiegu. Parametr `trial`
pozwala użyć zakończonej próby jako nowego punktu odniesienia. Parametr `inputs`
z `clone` wskazuje zapisane wejścia (−1) lub wyjścia konkretnej próby (numer rundy).
W **Infrastructure** wybór rundy na karcie workera otwiera próbę. Nagłówek
`infrastructure` podaje listę maszyn, postęp, koszty, liczniki przesyłu
i numery oczekujących rund. Zawartość danych i artefaktów omija klienta.
Klienci pokazują nazwane pola i propozycje zmian. Zgoda na pomiar, walidacja
i start są odrębnymi krokami. Modyfikacja szkicu unieważnia podgląd.

| Akcja | Zachowanie |
| --- | --- |
| `plan`, `proposal` | Każda wiadomość ma nowy UUID ponowienia. Pierwsza tworzy wątek, następne wymagają jego zgodnej tożsamości i ustawień. Odczyt wskazuje odpowiedź na konkretną wiadomość. Zwraca stan, tekst oraz opcjonalną propozycję konfiguracji. Po odrzuceniu propozycji stan `failed` może zawierać `suggestedReply` z prośbą o poprawkę. Klient podpowiada ją tylko w pustym polu i czeka na decyzję właściciela. |
| `templates`, `saveTemplate`, `removeTemplate` | Lista do 50 konfiguracji właściciela. Zapis i usunięcie wskazują UUID szablonu. Zapis usuwa potwierdzenie wersji, wyliczone przydziały agentów, wersje wejść i wycenę puli. |
| `validate` | Sprawdza ustawienia i zwraca konfigurację z podsumowaniem. Przy pomiarach wskazuje commit, przy scenariuszach skrót pliku oraz odczytane kryterium i limit rund. Przy `autoAgents` wylicza `assignments`. Przy `fleet` sprawdza workery, zapisuje wskazane wejścia na głównym workerze i wycenia wybraną pulę. |
| `restore` | `index` równy −1 wskazuje wejścia, a numer próby jej wyjścia. Zwraca `path` nowego katalogu w głównym workspace. Każde wywołanie tworzy osobny katalog. |
| `enqueue` | Dodaje hipotezę do kolejki natywnej lub przekazuje ją programowi prowadzącemu scenariusz. |
| `start` | UUID przebiegu jest kluczem ponowienia startu z tą samą konfiguracją. `rounds=0` oznacza świadome wyłączenie limitu rund. Dostępne są również `maxMinutes`, `budgetUsd`, `stopOnExhaustion`, a w eksperymentach `target` i `patience`. |
| `delete` | Wymaga zakończenia badania i pracy wątków. Usuwa dostępne wyłącznie temu badaniu dane właściciela i zleca sprzątanie. Zwraca pustą odpowiedź także przy ponowieniu przez właściciela. Dla cudzego lub nieznanego UUID zwraca ten sam błąd braku wyniku. |
| `pause`, `resume`, `stop` | Zmiana stanu. Odpowiedź może pomijać próby. Po zmianie klient odświeża historię i otwarty przebieg. |
| `history` | Do 50 podsumowań według czasu aktualizacji i UUID, malejąco. Wartość `next` trafia do `before` następnego żądania. Pusty kursor oznacza koniec. |
| `sync` | `revision` określa ostatnią znaną rewizję, `after` wyłączną dolną granicę indeksów, opcjonalne `until` włączną górną. Odpowiedź zawiera rewizję, `more` i po zmianie nagłówek z maksymalnie 256 skrótami prób. |
| `details` | Pełne dane wskazanych prób, do 12 numerów w jednym żądaniu. |
| `mark` | Ustawia stan przypięcia `marked` dla próby `index`. Ponowne ustawienie tej samej wartości nie zmienia rewizji. |
| `export` | Po `after` do `until` włącznie, do 64 pełnych prób wraz z potrzebnymi rodzicami. Gateway kończy porcję po osiągnięciu 512 KiB treści prób. |
| `list`, `get` | Pierwsze 50 podsumowań lub pełny mały przebieg w jednej wiadomości. Współczesne widoki korzystają z odczytów stronami. |

Pierwsze żądanie `sync` używa wartości −1 dla obu kursorów. Następne przedziały
pierwszego odczytu klient pobiera po cztery równolegle. Kolejne odświeżenia czytają
wyłącznie zmiany, strona po stronie. Klient zachowuje rewizję z pierwszej strony
i publikuje ją po powodzeniu wszystkich żądań. Zmiana na przeczytanej już stronie
wraca w następnym odświeżeniu. Błąd lub anulowanie nie przesuwa kursora.
Skrót zawiera hipotezę, przewidywanie, numer rodzica, decyzję, metryki, czas,
przypięcie, strategię, informację o wcześniejszym zakończeniu i liczbę źródeł.
Analizę, dowody, parametry, warunek obalenia, odnośniki, próbki i pliki
klient dociąga po wybraniu próby. Pamięć potrzebna na indeks nadal rośnie wraz
z liczbą prób. Pełny raport agenta przychodzi tylko na pierwszej stronie.

Widok na komputerze odświeża aktywne badanie co 3 s, a pierwszą stronę historii
i wstrzymany przebieg co 10 s.

Na [iOS i Androidzie](mobile.md#autoresearch) trasa `/autoresearch` otwiera historię.
Parametry `run` i `create=1` prowadzą do szczegółów i formularza. Klient wywołuje
te same akcje przez Connect w ramach sparowania. Odczyty współdzielą pamięć
podręczną sesji. Widoczny ekran odświeża historię co 15 s, aktywne badanie co 3,5 s,
a wstrzymane co 12 s. W tle i bez połączenia automatyczne odświeżanie ustaje.
Starszy gateway zwracający `Unimplemented` powoduje wyświetlenie prośby o aktualizację.

**Branch map** odtwarza gałęzie ze wskazanych przez badacza punktów wyjścia.
Pole `parentIndex` równe 0 wskazuje pomiar domyślny lub pytanie, a dodatnie
wskazuje wcześniejszą rundę. Brak pola w starszej próbie oznacza nieznane pochodzenie.
Opcjonalne `prediction` i `falsification` opisują przewidywany wynik i warunek
obalenia. **Hypotheses**, mapa i wykres współdzielą wybór rundy. Panel szczegółów
porównuje metryki i parametry z punktem wyjścia, a w badaniu źródeł pokazuje
ocenę, uzasadnienie i odnośniki. **Report** udostępnia syntezę agenta.
**Export report** zapisuje w Markdown także pochodzenie prób i różnice pomiarów.
Eksport ogranicza zakres do ostatniej widocznej próby z chwili rozpoczęcia.
Jeżeli w trakcie zapisu oczekująca próba uzyska wynik, eksport trzeba powtórzyć.
Klient zapisuje porcje bezpośrednio do pliku tam, gdzie jest to możliwe.
Przeglądarki bez tej funkcji składają plik do pobrania jako obiekt `Blob`.
[Metody badawcze i wybór workera](autoresearch.md)

## Automations

W widoku `/automations` (Mod+8) właściciel zarządza przepływami i zaplanowanymi
zadaniami. Sekcja **Scheduled tasks** i **Settings → Scheduled tasks** korzystają
z tej samej listy, okna edycji i aktualizacji na żywo. Zadania zachowują swoje
terminy, uprawnienia, historię oraz obsługę połączonych komputerów.
Na wąskiej liście termin może zajmować dwa wiersze. Po rozwinięciu zadania
widać cały zapis, także w przypadku długiego wyrażenia cron.

Link `/automations?new=task` otwiera okno nowego zadania. Parametr `template` przyjmuje
nazwę wbudowanego szablonu (`cron`, `github`, `checks`, `atlassian`, `close`, `failure`).
Adres `/automations?template=blank` otwiera pusty przepływ z ręcznym wyzwalaczem.
Przy przejściu przez [Use again → Create automation](threads.md#ponowne-użycie-polecenia)
klient dodaje krok **Send message** z poleceniem i wątkiem docelowym.
Po wybraniu **Include earlier messages** krok zawiera instrukcje z kilku tur
po sprawdzeniu i ewentualnej edycji przez właściciela. Klient przekazuje je
jednorazowo w pamięci, w obrębie tego samego gatewaya. Treść nie trafia do adresu
ani historii nawigacji.
Po otwarciu edytora aplikacja usuwa parametr z adresu. Szablon jest wstrzymanym szkicem.
Dla wyzwalacza **Schedule** można wybrać godzinę, dzień tygodnia, dni robocze lub
cykl godzinowy. **Custom (cron)** udostępnia pełne wyrażenie. Powrót z podglądu
zachowuje własny zapis. Podgląd terminów nadal oblicza gateway.

**Workflows** obejmuje przepływy bieżącego gatewaya. Można rozpocząć od szablonu,
pustego grafu lub kopii. Edytor Svelte Flow zapisuje współrzędne kroków i połączenia.
Węzły można przesuwać, łączyć przez przeciąganie między portami lub wybierać
z listy w panelu. Przycisk **+** przy wolnym wyjściu, także przy **Yes** i **No**,
dodaje połączony krok i otwiera jego formularz. W panelu można też wstawić krok
między dwa połączone węzły. Gdy cały graf nie mieści się w czytelnej skali,
edytor przybliża krok wybrany z listy. **Fit to view** pokazuje cały graf,
a **Arrange steps** układa kroki według kolejności wykonania.
**Preview** przechodzi przez graf na przykładowych danych, podświetla wybraną
ścieżkę i pokazuje treść wiadomości. Podgląd nie uruchamia akcji.
Przy próbie zapisu edytor wskazuje brakującą nazwę lub otwiera pierwszy krok
wymagający poprawy i pokazuje komunikat nad jego polami. Nowy przepływ i kopia
są domyślnie wstrzymane. Stan **Paused** lub **Enabled** widać przy przełączniku
także na wąskim ekranie. W edytorze zmiana stanu wymaga zapisu.

Jeden graf ma jeden wyzwalacz i do 40 kroków łącznie. Gateway odrzuca pętle,
odłączone kroki, więcej niż jedno połączenie z tego samego wyjścia i niepoprawne
cele. [Definicja grafu i warunki](../packages/domain/src/automations.ts)
są wspólne dla edytora i gatewaya. Warunek porównuje jedno pole, pomija wielkość
liter i skrajne odstępy. Można m.in. porównywać początek lub koniec tekstu.
**Is one of** i **Is not one of** porównują całe pole z każdą z wartości
rozdzielonych przecinkiem i pomijają puste pozycje. Wynik wybiera **Yes** lub **No**. Pusta gałąź kończy
ścieżkę. Kolejne warunki dają koniunkcję lub alternatywę w zależności od połączeń.

- **Manual** uruchamia się przez **Run now**.
- **Schedule** używa pięciu pól cronu, strefy IANA i odstępu co najmniej 5 minut.
  Po przerwie gateway nadrabia raz i oblicza kolejny termin od bieżącego czasu.
  **Run now** przekazuje zdarzenie `manual` zamiast `cron` i zachowuje termin.
- **Issue event** reaguje na utworzenie, aktualizację, zamknięcie, ponowne otwarcie,
  przypisanie, usunięcie przypisania i zmianę tytułu lub statusu zgłoszenia GitHub,
  Jira lub Linear. Jira i Linear obsługują też zmianę priorytetu.
  [Zakres i ograniczenia odczytu](connectors.md#zdarzenia-zgłoszeń-w-automations)
- **Pull request event** śledzi zmiany stanu PR-a, CI i review w GitHubie.
  [Zdarzenia PR i limity listy](github.md#pull-requesty-w-automations)
- **Thread event** sprawdza co 15 sekund tury rozpoczęte przez właściciela
  w aktywnych wątkach wybranego projektu. Reaguje na zakończenie, błąd lub przerwanie
  tury oraz na prośbę o zgodę, która w chwili odczytu nadal czeka na człowieka.
  Samo zdarzenie nie udziela zgody. Tury rozpoczęte przez automatyzacje są pomijane,
  więc wiadomość wysłana przez przepływ nie uruchamia kolejnego przepływu.
  `status` opisuje wynik tury lub przyjmuje wartość `pending` dla prośby.
  `state` podaje bieżący stan wątku.

Tytuł i wiadomość mogą zawierać zmienne, np. `{{key}}`, `{{title}}` i `{{url}}`.
Podstawienie jest jednokrotne. Dla harmonogramu i wyzwalacza ręcznego tylko
`{{event}}` ma wartość. Przy zdarzeniach z projektu gateway poprzedza wiadomość
informacją o niezaufanej treści, również gdy podstawiony tekst zaczyna się od `!`.
Nowy wątek korzysta z wybranego projektu, workspace’u, agenta, modelu i opcjonalnie
nowego worktree. Tworzenie wątku oraz dodanie wiadomości do kolejki używają
**Ask first**.

Wiadomość, zmiana tytułu, archiwizacja i przywracanie mogą dotyczyć wskazanego
wątku albo ostatniego wątku utworzonego wcześniej na danej ścieżce. Dla **Thread event**
można też wybrać wątek, z którego pochodzi zdarzenie. Dla zgłoszeń i PR-ów
gateway [zapamiętuje powiązanie](data-model.md#automatyzacje) z wątkiem tworzonym
przez przepływ w tym samym projekcie. Inny przepływ może użyć tego powiązania.
Przykładowo **Plan Jira tasks** tworzy wątek, a **Archive resolved Jira work**
archiwizuje go po zamknięciu zgłoszenia. Oba szablony wymagają wyboru tego samego
projektu. Brak lub kilka pasujących wątków zatrzymuje akcję.
Archiwizacja przerywa pracę, anuluje kolejkę
i harmonogramy oraz obejmuje aktywne wątki boczne. Przywrócenie nie wznawia zadań.

Gateway zleca akcje po kolei. Nie czeka na zakończenie tury przed zleceniem
kolejnej akcji. Błąd przy zlecaniu zatrzymuje dalsze kroki i zachowuje wcześniejsze
skutki. Późniejszy błąd agenta zmienia wynik w historii.

**View runs** w menu przepływu otwiera kartę **Runs**. Widać na niej kolejne kroki,
numery tur i do 200 znaków odpowiedzi końcowej. **Open answer** przechodzi do
konkretnej odpowiedzi, **Open turn** do wiadomości rozpoczynającej turę,
a **Open thread** do wątku, w którym można np. odpowiedzieć na pytanie.

- **Queued** i **Running** oznaczają oczekiwanie w kolejce lub trwającą pracę.
  **Needs approval** i **Needs input** wskazują otwartą prośbę do właściciela.
- **Completed** oznacza, że akcje się powiodły, a zlecone tury zakończyły się
  pomyślnie. To stan wykonania, bez niezależnej oceny treści odpowiedzi.
  **Skipped** oznacza ścieżkę bez akcji.
- **Failed**, **Interrupted** i **Cancelled** opisują błąd, przerwanie i anulowanie.
  **Partially completed** oznacza, że część akcji się powiodła, a przy innych
  wystąpił problem. Stan i odnośnik przy każdym kroku pomagają sprawdzić skutki.
- **Sent** oznacza starsze zlecenie bez zapisanego powiązania z turą.
  **Result unavailable** oznacza brak dostępu do powiązanej tury.

W `AutomationRun.steps` gateway zwraca kroki w kolejności wykonania. Dla akcji
**Create thread** i **Send message** zapisuje w historii identyfikator wątku
i żądania. Przy każdym odczycie ustala na tej podstawie konkretną turę, jej
otwarte decyzje i identyfikator odpowiedzi. Kolejne wiadomości w tym samym wątku
nie zastępują wyniku. Historia nie przechowuje kopii odpowiedzi. Po usunięciu
wątku lub utracie dostępu do niego gateway pomija odnośnik i podgląd.
Lista przepływów i historia odświeżają się co 30 sekund w widocznej karcie,
po powrocie do niej lub na żądanie.
Wyłączenie Threads wstrzymuje automatyczne sprawdzanie wyzwalaczy.

[API](protocol.md#automatyzacje-w-api-ui) obsługuje `GET`, `PUT` i `DELETE` pod
`/api/automations` oraz `POST /api/automations/run`. Zmiany wymagają aktualnej
rewizji. Gateway zapisuje pozycję odczytu i rezerwuje uruchomienia przed
wykonaniem akcji. Wstrzymanie blokuje nowe uruchomienia. Po awarii rezerwacje
bez wyniku dostają stan **Interrupted**, bez automatycznego ponowienia.
Przed ręcznym powtórzeniem trzeba sprawdzić wątki, bo część akcji mogła się wykonać.
[Trwałość i limity historii](data-model.md#automatyzacje)

### Testowanie przepływu

W **Preview** edytor sprawdza bieżący szkic lokalnie. Podświetla wybrane
połączenia oraz kroki i rozwija zmienne. Zmiana karty zachowuje dane testowe.
Zmiana wyzwalacza lub wyjście z edytora je zeruje. Podgląd nie wykonuje akcji,
nie zmienia historii ani pozycji odczytu i nie sprawdza uprawnień do wykonania akcji.

- **Import JSON** przyjmuje plik lub tekst. **Apply JSON** zastępuje dane jednym
  płaskim obiektem. W oknie widać bieżące dane w obsługiwanym formacie.
  Do testu zgłoszenia można użyć `{"key":"APP-52","title":"Bug in payments"}`.
  Liczby i wartości logiczne stają się tekstem, a `null` i pominięte pola pozostają
  puste. Usługa i zdarzenie wynikają z wyzwalacza. Dla pull requestu `status`
  odpowiada polu `state`, a dla wątku `key` odpowiada `threadId`. Harmonogram
  pozwala symulować zarówno `cron`, jak i `manual`. **Show all fields** rozwija
  dodatkowe pola. Obowiązuje limit 65 536 znaków na obiekt, 16 000 na opis,
  2048 na URL i 1024 na każde inne pole. Nieznane pola i zagnieżdżone obiekty
  są odrzucane. Surowe żądania webhooków wymagają przygotowania danych.
- **Load issues**, **Load pull requests** i **Load threads** pobierają na żądanie
  do 20 ostatnio aktualizowanych zgłoszeń GitHub, Jira lub Linear, pull requestów
  GitHub albo aktywnych wątków z wybranego projektu. `POST /api/automations/samples`
  odczytuje bieżące dane z dostępnych źródeł. Test symuluje zdarzenie, także gdy
  dany rekord go nie wywołał. Nowy odczyt wymaga aktualnego dostępu.
- W zapisanym przepływie **Save scenario** zapisuje wszystkie pola, nazwę oraz
  ścieżkę ze szkicu. Przed zapisem usuń sekrety i dane prywatne. Zapisana kopia
  pozostaje na gatewayu po zmianie dostępu do źródła. **View scenarios** porównuje
  wszystkie zapisane ścieżki z bieżącym szkicem. **Path changed** oznacza zmianę
  identyfikatora, typu kroku lub wyjścia warunku. Porównanie pomija pozycje kroków,
  teksty wiadomości i wybór wątku. Wybierz scenariusz, żeby odtworzyć dane.
  **Update scenario** zastępuje dane i oczekiwaną ścieżkę. Scenariusze można też
  usuwać. Zmiana wyzwalacza może uniemożliwić ponowne użycie starszego przykładu.
- `GET` i `PUT /api/automations/scenarios` używają osobnej rewizji zestawu
  (do 20 scenariuszy, 400 000 bajtów łącznie po zapisaniu jako JSON). Zestaw
  jest wspólny dla klientów tego samego gatewaya, także [telefonu](mobile.md#testowanie-przepływu-na-telefonie).
  Przy konflikcie wybierz **Reload** i sprawdź zmiany przed ponownym zapisem.
  Usunięcie przepływu usuwa zestaw.

## Lokalny plan dnia

Status (2026-12-13, kod źródłowy). Aplikacja mobilna używa wspólnego modelu
`@canopy/client-state/today-plan`. Zapisuje plan w prywatnym pliku przypisanym
do parowania. Usunięcie parowania usuwa plik. Gdy plan jest otwarty, dla wpisów
spoza aktywnego indeksu aplikacja kolejno wywołuje `GetThread`, aby można było
otworzyć również wątki z archiwum. Po zamknięciu planu przerywa odczyt.

Status (2026-12-12, kod źródłowy). Web i Desktop przechowują [priorytety na dziś](threads.md#priorytety-na-dziś)
w `localStorage` pod kluczem `canopy:daily-plan:v1:<clientPreferencesScope>`.
Zakres połączenia jest taki jak dla lokalnych preferencji widoku. Plan nie synchronizuje
się między urządzeniami. Zawiera cel oraz uporządkowane wpisy z identyfikatorem wątku
(także kwalifikowanym), datą kalendarzową i stanem ukończenia. Tytuły i nazwy projektów
pochodzą z bieżącego przeglądu właściciela. Karty odbierają zdarzenia `storage`,
a przed zmianą klient wczytuje ostatni zapis. Po błędzie zapisu pokazuje ostrzeżenie
i zachowuje zmiany w pamięci karty do kolejnej próby przy edycji.

Klient przelicza datę według kalendarza urządzenia przy odczycie, edycji, wznowieniu
widoku i na granicy minut. Po zmianie strefy daty późniejsze niż jutro mają własne
nagłówki. Wpisy starsze od dzisiaj klient porządkuje od najnowszego dnia,
z zachowaniem kolejności w jego obrębie.

Gdy w rozwiniętej sekcji brakuje wątku w aktywnym indeksie, klient sprawdza jego
metadane przez istniejący `GET /api/threads/:threadId` (`GetThread`). Wątek
archiwalny można otworzyć. Brak dostępu, odłączenie komputera lub brak wątku
po ponownym otwarciu nie ujawniają poprzedniego tytułu. Sam brak w indeksie
lub błąd odczytu nie usuwa wpisu. Klient usuwa go po zdarzeniu `thread`
z `deletedAt` albo po wybraniu **Remove from plan**. Zmiany planu nie wywołują
operacji zapisu na wątku.

## Pasek boczny i cykl życia wątku

W Settings → General → Modules właściciel włącza lub wyłącza Threads albo Bots.
`UserSettings.modules.enabled` przechowuje jeden lub dwa różne identyfikatory
(`threads`, `bots`); wcześniejsze konta mają oba. Klienci zawsze układają moduły
w kolejności Threads, Bots, a kolejność zapisana przez starsze wersje nie ma znaczenia.
Wejście na `/` otwiera pierwszy włączony moduł.
Bezpośredni link do włączonego modułu otwiera wskazany widok, a do wyłączonego
prowadzi do pierwszego dostępnego modułu. Po wyłączeniu modułu znikają jego
polecenia, ustawienia i lista. W aplikacji mobilnej znika też jego zakładka. W web
i desktopie ikona modułu zostaje w szynie nawigacji, przygaszona, z nazwą „…, turned off”;
jej kliknięcie i skrót Mod+1/Mod+2 prowadzą do Settings → General. Gateway wstrzymuje wykonywanie zadań tego modułu.
Ponowne włączenie przywraca dostęp do historii i wznawia obsługę aktywnych harmonogramów.
Szczegóły rozłączenia agentów opisuje [bots.md](bots.md).

Kompozytor nowego wątku ma własny adres `/threads/new`. Starsze linki
`/?project=…` i `/?workspace=…` zachowują wybór projektu i workera.
BFF przekazuje `ClientCapabilities.offer_onboarding` jako `offerOnboarding`
w `GET /api/gateway-capabilities`. Brak sygnału od starszego gatewaya prowadzi
do zwykłego kompozytora. [Reguły powitania](onboarding.md#1-pierwszy-wątek)
W aplikacji mobilnej przy jednym włączonym module przełącznik zakładek znika;
web i desktop nie mają przełącznika, widoki wybiera się w szynie. Gdy użytkownik
wyłączy moduł otwarty pod oknem ustawień, dialog pozostaje otwarty,
a przekierowanie następuje przy jego zamknięciu.

Przy przejściu z wątku do Bots pasek boczny i główny widok zmieniają się razem,
również gdy w wątku pracują subagenty. Gdy ostatni subagent kończy pracę w otwartym
wątku, jego panel nad kompozytorem zwija się przed usunięciem. Przy powrocie do Threads
miejsce na szczegóły wątku jest ustalone przed pierwszą klatką. Wysokości elementów
podsumowania i szerokości kart workspace’u pochodzą z powiadomień `ResizeObserver`.
Przełączanie Threads ↔ Bots nie zmienia położenia treści po jej pierwszym renderze.
Ekrany startowe i nowy wątek boczny używają `CenteredContent`: automatyczne marginesy centrują treść,
a w krótkim oknie nadmiar rośnie w dół i przewija się bez obcinania nagłówka.
Autofocus edytora nie przewija kontenerów. Statusy ładowania, braku providerów i błędu
na ekranie Bots zajmują wspólną zarezerwowaną komórkę. `ModelControls` ma stałe
sloty modelu i wysiłku; model może się skracać na wąskim ekranie. Nazwy korzystają
synchronicznie z katalogu w pamięci powłoki, a aktualizacja katalogu nie przesuwa
sąsiednich kontrolek, również w composerze istniejącego wątku. `ComposerBox` rezerwuje
od pierwszego renderu rozmiar przycisku Send właściwy dla breakpointu; pomiar
niestandardowych przycisków nie zmienia odstępu po zamontowaniu zwykłego Send.
Nowy wątek na workerze z obsługą worktrees rezerwuje także wiersz workspace/ref
przed odczytem Git, aby późne dane nie zmieniały wysokości wycentrowanej treści.

`Thread.started_automatically` (1113) opisuje utworzenie wątku niezależnie od autora
ostatniej tury. Gateway odczytuje znacznik zapisany przy tworzeniu, a dla starszych
wątków korzysta z danych delegacji bota, zlecenia agenta lub grupy botów oraz
powiązania z automatyzacją. Uwzględnia też pochodzenie z harmonogramu i relację
z rodzicem. `spawned_by_agent` nadal służy do odróżniania subagentów.
Web, Desktop, iOS i Android zapisują lokalnie `automaticSection` i `automaticThreadsExpanded`
(domyślnie oba wyłączone). Przy braku pola ze starszego gatewaya klient rozpoznaje
jeszcze `schedule_id`. Wątki bez informacji o pochodzeniu pozostają na zwykłej liście.

`Thread.started_by_thread_id` (1114) wskazuje źródło samodzielnego `start_thread`.
Dla pierwszej tury gateway sprawdza zakończone wywołanie, cel i właściciela
albo odczytuje kwalifikowany identyfikator nadawcy zapisany po uwierzytelnieniu
połączonego komputera. Działa to również dla starszych wątków z zachowanym zapisem
uruchomienia. Kolejne wiadomości nie zmieniają źródła. Pole nie wpływa na
`parent_thread_id` ani uprawnienia. Web i Desktop przy wyłączonym
`automaticSection` grupują tylko wątki z tym polem, a stan rozwinięcia nadal
przechowują w `automaticThreadsExpanded`.

`Thread.detached_from_source` (1118) jest opcjonalne. Gateway zwraca je dla
samodzielnych wątków automatycznych. Brak pola, także na starszym gatewayu,
ukrywa akcję. Tylko właściciel może ustawić `UpdateThreadRequest.detached_from_source`
(1062) w aktywnym wątku. Wartość `true` wyłącza grupowanie według źródła
i przechodzenie z niego do tej gałęzi przy archiwizacji. `false` przywraca
domyślne reguły. Pominięcie pola zachowuje stan. Gateway zapisuje wybór
w `threads.settings` i rozsyła go w aktualizacji wątku. Dane o utworzeniu,
uprawnienia i relacje wątków bocznych pozostają bez zmian.

`Thread.started_by_bot_id` (1115) pochodzi z `bot_started_threads`. Gateway sprawdza,
czy bot należy do tego samego właściciela i czy nie został usunięty. Pole jest
niezależne od ostatniego nadawcy i obserwatorów. Przy włączonym `automaticSection`
klient grupuje wyniki według ID bota lub wątku źródłowego. Nazwy pobiera ze
współdzielonej listy botów, tytuły z pełnego indeksu wątków. Klucze zwiniętych
grup trafiają do `collapsedSidebarGroups`. Bez ID źródła klient stosuje grupę
harmonogramów lub pozostałych automatyzacji.

`UserSettings.sidebar` synchronizuje przypięcia (`pinned_thread_ids`, `pinned_bot_ids`).
Filtr projektów (`project_ids`, puste = wszystkie), grupowanie, kolejność grup, włączenie sekcji Working
oraz rozwinięcie Working, Snoozed i Archived są lokalne dla urządzenia i gatewaya, przez wspólny
`@canopy/client-state/device-view`. Web i desktop używają localStorage z nieprzezroczystym
zakresem z BFF (`GET /api/gateway-capabilities`, `clientPreferencesScope`); mobile
pliku JSON z zakresem certyfikatu i parowania. Brakujące pola są jednorazowo kopiowane
ze starych lokalnych i synchronizowanych wartości, potem nie podążają za gatewayem.
Dawne pola pozostają w proto i DB dla starszych klientów, ale synchronizacja konfiguracji
ich nie eksportuje ani nie stosuje. `archived` nie steruje listą.
Lokalny BFF desktopu używa stałej tożsamości zakresu w swoim profilu przeglądarki,
nie tymczasowego portu lokalnego gatewaya. Restart lub ponowne uruchomienie lokalnej
konfiguracji zachowuje grupowanie, kolejność projektów i sekcję Working. Zdalny desktop
nadal identyfikuje gateway odciskiem certyfikatu, a serwerowy web — adresem gatewaya.
Stare klucze lokalnego desktopu zawierają hash dawnego adresu gatewaya i nie dają
pewnego przypisania do nowego zakresu. Po aktualizacji może być potrzebny jednorazowy
ponowny wybór preferencji; kolejne restarty zachowują już ten wybór.
`UpdateUserSettings.sidebar` nadal zastępuje sekcję z kontrolą `expected_version`;
nowe klienty zachowują stare pola przy zapisie przypięć, a `WatchOverview.user_settings`
dostarcza zmiany przypięć innym urządzeniom.
Web/desktop i mobile zapisują w tym samym zakresie `groupByWorktree` (domyślnie false)
i `collapsedSidebarGroups` (domyślnie puste). Dodatkowy podział działa tylko przy
grupowaniu projektów, bez zmian proto ani zapisu konta. Nagłówki projektów i katalogów
tworzą granice ręcznego porządku; wyszukiwanie omija zapisane zwinięcia.
Szczegóły kart i identyfikacji grup: [threads.md](threads.md#wiersz-wątku).
Wyszukiwanie i przypięcia respektują filtr. Przypięte wątki boczne użytkownika są samodzielnie dostępne w „Pinned”.
Subagenci (`Thread.spawned_by_agent`, mapowane z `threads.origin = agent`) nie mają wierszy w sidebarze,
także w „Working”, „Pinned” i archiwum. Nadal należą do indeksu: pytanie lub zgoda skierowana do
człowieka wyróżnia rodzica, pokazuje „Subagent needs input” i wyłącza drzewo z „Working”.
Jeśli filtr projektu lub workera obejmuje rodzica, wiersz uwzględnia aktywność
i pytania jego subagenta również wtedy, gdy subagent pracuje poza tym filtrem.
Pytania pozostają w istniejącym panelu nad kompozytorem; wyszukiwanie wątków i bezpośrednie linki
nadal prowadzą do subagentów. Wątki boczne utworzone przez użytkownika zachowują dotychczasowe zachowanie.
Wspólny selektor sekcji `@canopy/domain/sidebar-entries` ignoruje nieprzeczytane wyniki
subagentów oraz wcześniejszych tur wątków, które już pracują ponownie. Pytania do użytkownika
mają pierwszeństwo; wynik zakończonego wątku głównego lub bocznego użytkownika nadal
wyłącza drzewo z Working, także przy samych zadaniach w tle. Licznik Working obejmuje
wyłącznie drzewa w tej sekcji; przypięte pozostają w Pinned.

`SetThreadSnooze` przyjmuje `thread_id`, `snoozed` i opcjonalny `snoozed_until`.
`snoozed = false` wybudza wątek, a `snoozed = true` bez terminu usypia bezterminowo.
Gateway sprawdza właściciela i przyszły termin oraz publikuje zmianę w `WatchOverview`
i strumieniu wątku przy zapisie i automatycznym wybudzeniu. Web/desktop używa
`POST /api/threads/:threadId/snooze` z polami `snoozed` i opcjonalnym `snoozedUntil`
w formacie ISO 8601. Natywny mobile wysyła RPC przez Connect. `Thread.snoozed`
i `Thread.snoozed_until` są częścią metadanych. Klient wylicza z nich sekcję
**Snoozed** i uwzględnia stan rodziców przy rysowaniu list i dostarczaniu alertów.

Lineage w panelu szczegółów pozostawia wątki boczne użytkownika widoczne. Subagenci mają jeden
domyślnie zwinięty nagłówek „Subagents” z licznikami pracujących, oczekujących na odpowiedź
i zakończonych. Rozwinięcie zapamiętuje profil urządzenia (`canopy:preferences:subagentsExpanded`).
Na web/desktop Settings → Threads → Conversation → Thread details zawiera „Keep finished subagents in the list” (urządzenie,
domyślnie Off, reset pojedynczej preferencji). Off przenosi zakończone wiersze do osobnego nagłówka
„N finished”, domyślnie zwiniętego. Rozwinięcie zapamiętuje urządzenie
(`canopy:preferences:finishedSubagentsExpanded`). Grupa pozostaje dostępna także bez aktywnych
subagentów; wiersze pokazują dostawcę, tytuł, wynik ostatniej tury i względny czas aktywności.
Kliknięcie otwiera pełną historię i kompozytor subagenta. Zakończenie tury nie blokuje wiadomości
właściciela; archiwizacja wymaga najpierw „Unarchive”, jak w innych wątkach.
On pokazuje aktywnych oraz zakończonych w ciągu ostatnich 10 minut według `last_activity_at`
(fallback `created_at`, bez odmładzania przez archiwizację). Starsze zakończone trafiają do jednego
zwijanego wiersza „Previous subagents · N” z liczbą nieudanych; rozwinięta lista przewija się w miejscu.
Pracujący i oczekujący nie wygasają po 10 minutach. Usunięte wątki nie wchodzą do list ani liczników.

`ListThreads.sidebar_only` (310) zwraca aktywne wątki oraz archiwalne wątki boczne
aktywnego lokalnego rodzica. Pomija wątki boczne zarchiwizowanego lokalnego rodzica,
także w danych sprzed kaskady. Dla subagenta z rodzicem na innym komputerze indeks
zachowuje metadane po archiwizacji. Dzięki temu po ponownym otwarciu szczegółów
rodzica można przejść do zakończonego subagenta.
BFF `GET /api/threads` używa tego indeksu. `include_archived` (270) zachowuje znaczenie dla starszych
klientów; nie jest używane do pobierania całego archiwum przez sidebar.

`ListArchivedThreads` przyjmuje `project_ids` (puste = wszystkie), `query` (fragment tytułu głównego,
bocznego albo nazwy projektu, bez rozróżniania wielkości liter), `page_size` (domyślnie 20, maks. 100),
`page_token` i `count_only`. Zwraca `threads`, `side_threads` tylko rodziców na tej stronie,
`next_page_token` i `total_count` głównych wierszy. Boczne nie są osobnymi pozycjami ani nie zwiększają
licznika. Porządek: `archived_at DESC, id DESC`. Kursor zachowuje mikrosekundy i jest
związany z właścicielem i filtrami; zmiana filtra wymaga pierwszej strony. `%` i `_` są zwykłym tekstem.
BFF `GET /api/threads/archived?q=…&projectId=…&pageToken=…&countOnly=true` ustala strony po 20.
Zwinięta sekcja pobiera wyłącznie licznik, a bieżący wątek przez istniejące `GetThread`.
Zmiana live lub reconnect odświeża licznik i już załadowane strony z nowymi kursorami.

| Metoda | Działanie |
|---|---|
| `SetThreadArchived` | `{thread_id, archived}` obejmuje w jednej transakcji [otwarte gałęzie na tym samym gatewayu](threads.md#archiwizacja-i-przywracanie-powiązanych-wątków). Gateway sprawdza powiązania pierwszej tury z `start_thread` w bazie. Samodzielny wątek dziedziczy powód archiwizacji i zapisuje bezpośrednie źródło w `archived_by_thread_id`. Boczne otrzymują `cascade` i ID rodzica. Przywracanie samodzielnych gałęzi sprawdza ID źródła oraz wspólny czas `archived_at`. Samodzielny wątek można przywrócić osobno, boczny wymaga aktywnego rodzica. Każdy objęty wątek przerywa turę, anuluje kolejkę i harmonogramy oraz otrzymuje aktualizację live. Przywrócenie nie wznawia pracy. `close_thread` zapisuje wątek zamykającego agenta. |
| `SetThreadRead` | `{thread_id, unread}`: jawny stan `Thread.marked_unread`; znacznik zdarzeń z migracji 0019 pozostaje monotoniczny. `MarkThreadSeen` usuwa też jawne nieprzeczytanie. |
| `DeleteThread` | `{thread_id}` → `thread_ids`: nieodwracalne usunięcie wątku i jego nieusuniętych wcześniej dzieci. Trwały outbox zapisuje przerwania przed ukryciem; kolejka i harmonogramy są anulowane, interakcje wygaszane. `deleted_at` ukrywa wątki w API, listach, wyszukiwaniu, wzmiankach i szynie. Zmiana live z `Thread.deleted_at` usuwa wpis z indeksu klienta. |
| `RestoreThread` | Metoda zachowana dla zgodności protokołu. Gateway odrzuca próbę przywrócenia usuniętego wątku, również przed rozpoczęciem czyszczenia historii. |

Pola cyklu życia zajmują numery 270–289, a nowe pola indeksu i ustawień archiwum 310–329.
Migracja `0026_sidebar_threads` dodaje metadane cyklu życia i znacznik nieprzeczytania;
`0028_archive_cascade` rozszerza autora o `cascade` i dodaje indeks archiwum. Filtr, przypięcia
i rozwinięcie sekcji korzystają z JSON ustawień, bez osobnej tabeli.
Web/desktop wysyła akcje `archive`, `unarchive`, `delete`, `read` i `unread`
przez `POST /api/threads/:id/lifecycle`.
W web/desktop i mobile potwierdzenie Delete informuje o trwałym usunięciu
i zachowaniu plików workspace. Po Delete klient nie pokazuje akcji „Undo”.
Archiwizację można cofnąć przez `SetThreadArchived`.

`UserSettings.thread_retention` i `UpdateUserSettingsRequest.thread_retention`
(pole **902**) zawierają `ThreadRetentionSettings.archived_thread_days` (**1**).
`0` oznacza wyłączenie (także brak ustawienia), `1–36500` liczbę pełnych dni od
`archived_at`. Zapis zastępuje tę sekcję z kontrolą `expected_version`; istniejące
BFF i `OverviewUpdate.user_settings` przenoszą ją bez nowego endpointu.
Sekcja podlega synchronizacji konfiguracji. Web/desktop i mobile udostępniają
ustawienie Archived threads (w web/desktop pod Settings → Threads → Archiving), z jawnym zapisem, aby edycja
liczby nie uruchomiła przypadkowo krótszej retencji.
Po rozpoczęciu retencji wątek otrzymuje `deleted_at`, więc klienci używają zwykłej
aktualizacji cyklu życia. Ręczne Delete kwalifikuje wątek do sprzątania niezależnie
od `archived_thread_days`. [Retencja i ochrona historii forków](database-retention.md)

`UpdateThread.title` umożliwia rename (`title_source=user`), a `RegenerateTitle` zleca asynchroniczną generację. Globalne ustawienia `textGeneration`, źródła tytułu i aktualizacje live opisuje [thread-titles.md](thread-titles.md).

Status: **zaimplementowane** (2026-11-15; sesja dostępu do desktopowego BFF,
domyślne „Last used” i ulubione w nowym wątku; dostępność w nightly/beta/stable
według [release.md](release.md) i GitHub Releases):

- kontrakt: `proto/canopy/ui/v1/gateway.proto`,
- rdzeń: `apps/gateway/src/core`,
- dane: `apps/gateway/src/store`,
- serwis: `apps/gateway/src/api`,
- frontend: `apps/web` (SvelteKit 3, Svelte 5, Tailwind 4, `adapter-node`).

## 1. Architektura

```mermaid
flowchart LR
    B["Przeglądarka"]
    K["SvelteKit / adapter-node<br/>powłoka SPA, assety, akcje, JSON, SSE"]
    G["Gateway<br/>stan globalny (SQLite)"]
    W["Workery"]
    B -- "HTTP/1.1: strony, akcje, JSON" --> K
    K -- "SSE: zmiany na żywo" --> B
    K -- "gRPC (HTTP/2): GatewayService<br/>token usługi" --> G
    W -- "gRPC (HTTP/2): WorkerLinkService" --> G
```

- **Gateway jest jedynym stanem globalnym.** Przechowuje projekty, wątki, tury, transkrypty, interakcje i komendy. Orkiestruje workery.
- **SvelteKit jest BFF.** Przeglądarka rozmawia tylko z nim, po HTTP/1.1. Serwer SvelteKit woła gateway po gRPC z prywatnym tokenem usługi, a zmiany na żywo przekazuje przeglądarce przez **SSE**. Prywatny adres BFF i token usługi zostają na serwerze. UI pokazuje publiczny adres gRPC dla workerów, token enrollment i nowy credential rotacji (sekrety jednorazowo), bez klienta gRPC.
- **Frontend jest SPA (`ssr = false` w głównym `+layout.ts`).** adapter-node podaje powłokę i pliki statyczne, przekazuje `/api/*` do gateway i obsługuje istniejące akcje formularzy. Dane tras pobierają klientowe `+page.ts` przez `/api/*`; overview, ustawienia i katalog modeli pobierają stany funkcji. Akcje tworzenia wątku i workspace pozostają po stronie BFF: `enhance` zachowuje walidację, błędy pól i przekierowania bez SSR. Projekt dodaje dialog Add project przez `POST /api/projects`.
- Gateway podaje `GatewayService` i [usługi domenowe](#usługi-domenowe) na tym samym serwerze HTTP/2 co `WorkerLinkService`, a opcjonalnie także na mobilnym HTTP/1.1 listenerze. Interceptory listenerów rozpoznają usługi UI przez jeden rejestr `UI_SERVICES`. Na porcie procesu interceptor `serviceTokenAuth` przyjmuje wyłącznie token usługi BFF (`CANOPY_UI_SERVICE_TOKEN`, porównanie odporne na pomiar czasu). Na listenerze Network access `deviceTokenAuth` przyjmuje wyłącznie aktywny token urządzenia, mapowany na obecnego pojedynczego właściciela; token usługi daje tam `Unauthenticated` ([network-access.md](network-access.md#uwierzytelnianie-na-listenerze)). Workery uwierzytelniają się osobno, w handlerze `WorkerLinkService`.
- BFF zapisuje błędy unary RPC o statusie HTTP 5xx jako `gateway call failed`: nazwa metody (`method`), czas wywołania (`durationMs`), status i oczyszczony komunikat. Log nie zawiera payloadu, metadanych uwierzytelnienia ani przyczyny transportowej.

### Dostęp do lokalnego BFF desktopu

Surowy listener kontrolera przed adapter-node wymaga `X-Canopy-Desktop-Session`
z losowym 256-bitowym sekretem generowanym przy uruchomieniu przez Electron main.
Sprawdza go w stałym czasie przy zgodnej długości wraz z Host/Origin i Fetch Metadata,
również dla plików statycznych, `/desktop`, API i SSE. Odrzucenie daje 403 z `no-store`;
nagłówek znika przed handlerem. Jedyny wyjątek to opisany wyżej GET callbacku OAuth.

Main przekazuje sekret kontrolerowi prywatnym stdin i dodaje nagłówek tylko do żądań
własnego głównego okna i ustawień oraz ich głównej ramki na dokładny origin BFF.
Hook obejmuje wszystkie zasoby, usuwa nagłówek na innych celach i przekierowaniach;
`DocumentPolicy` dodaje go osobno do własnego fetch HTML. Sekret pozostaje w pamięci
main/kontrolera, poza rendererem, URL, cookies, localStorage, plikami i logami.
Origin i magazyny profilu Chromium zachowują preferencje, szkice i stan workspace.

Desktop ukrywa Open in new tab w menu wątku i palecie poleceń. Main i menu kontekstowe
blokują otwarcie wewnętrznych adresów BFF/setupu w systemowej przeglądarce; zewnętrzne
linki pozostają dostępne. HTTPS over Tailscale jest niedostępne dla roli `desktop`,
a sparowane połączenia Network access działają bez zmian. Granica ochrony i ograniczenie
wobec procesu tego samego użytkownika: [desktop.md](desktop.md#granice-i-zgodność).

## 2. `GatewayService`

Stan kodu (2026-12-03). Każda metoda ma wpis w `GATEWAY_RPC_POLICY`. Wpis określa trasowanie żądania, dostęp przez łącze komputerów oraz zakres odświeżenia danych właściciela po udanym zapisie. Na przykład szkice kompozytora obsługuje lokalny gateway, a połączony komputer może odpytać go o potwierdzenie dostarczenia. Handlery sprawdzają uprawnienia zależne od urządzenia i treści żądania. Dodanie metody do kontraktu wymaga uzupełnienia tabeli podczas kompilacji. [Tabela metod](../apps/gateway/src/api/gateway-rpc-policy.ts)

Wywołującego opisuje `ActorContext`, który interceptor listenera ustawia raz na żądanie: `localService` dla tokena usługi BFF na porcie procesu albo `device` dla tokena sparowanego telefonu lub desktopu na Network access ([Network access](network-access.md#uwierzytelnianie-na-listenerze)). Handlery czytają z niego tożsamość i użytkownika, którego dane zmieniają; wywołania przez łącze komputerów nie mają aktora i działają w imieniu właściciela gatewaya. `requireActor` odrzuca żądanie bez aktora kodem `Unauthenticated`. Metody `localServiceOnly` przyjmują tylko aktora `localService`, a pozostali wywołujący dostają `PermissionDenied` przed wykonaniem handlera. [Aktor](../apps/gateway/src/api/actor.ts) · [Egzekwowanie](../apps/gateway/src/api/actor-policy.ts)

| Metoda | Co robi |
|---|---|
| `GetOverview` | workery (online, OS, wykryte CLI, profile, wersja konfiguracji i raport) oraz projekty z workspace'ami; historyczne `allowed_roots` jest puste |
| `WatchOverview` | strumień zmian workerów, projektów i wątków |
| `GetPluginActivity` | [migawka aktywności właściciela dla hosta pluginów](#aktywność-dla-pluginów) |
| `WatchThreadHeads` | head'y wybranych wątków (do 32) jako osobny lekki strumień: od razu bieżące, potem tylko zmiany; nowy zestaw otwiera nowy strumień, a `WatchOverview` trwa dalej |
| `ListDirectory` | przeglądanie dowolnego dostępnego katalogu absolutnego na workerze; pusty `path` otwiera home; odpowiedź zawiera `entries` i rzeczywisty `path` |
| `CreateProject`, `CreateWorkspace` | projekt; workspace = katalog na workerze |
| `AddProject` | katalog na workerze (istniejący, nowy z `git init` albo klon) jako workspace: dołącza do jedynego projektu z tym samym git origin albo tworzy projekt o nazwie katalogu; trasowane do domu workera ([linked-computers.md](linked-computers.md#dodawanie-projektu-na-dowolnym-komputerze)) |
| `UpdateWorkspace`, `RemoveWorkspace` | projekt żyje na workerach, na których ma workspace. `UpdateWorkspace` zmienia katalog na tym samym workerze (`optional root_path`, `label`; jak `CreateWorkspace`: dowolna ścieżka bezwzględna, istniejący katalog potwierdzony przez połączonego workera, bez duplikatu w projekcie na tym workerze). Istniejące wątki zachowują cwd. `RemoveWorkspace` archiwizuje workspace: znika z `Project.workspaces` i nowych wątków głównych; istniejące wątki, ich boczne i forki działają dalej. Obie zmiany idą w `OverviewUpdate.project`; nieznany albo usunięty workspace = `NotFound` |
| `ListThreads`, `GetThread`, `CreateThread` | wątki projektu (pusty projekt = wszystkie wątki użytkownika); jeden wątek; nowy wątek (główny albo boczny, opcjonalnie fork) z opcjonalną pierwszą wiadomością. Gateway sprawdza według ostatniego raportu workera, że dostawca jest dostępny, a profil istnieje, jest dostępny i obsługuje tego dostawcę; fork zachowuje dostawcę rodzica. Fork od tury („Fork from here”, [threads.md](threads.md#fork-od-tury-fork-from-here)): `fork_at_turn_id` (zakończona tura z widocznej historii wątku `fork_thread_id`, także odziedziczona) bez `parent_thread_id` tworzy nowy wątek główny w tym samym miejscu, z profilem sesji i [modelem z kompozytora](#wybory-następnej-tury) (pusty tytuł = „Fork of ‹tytuł›”); tura w toku, spoza historii albo bez punktu u dostawcy = `InvalidArgument`. `Thread.fork_after_turn_id` i `fork_after_turn_ordinal` mówią, od której tury (numer w wątku źródłowym). `model` i `effort` to domyślne wątku (`Thread.model`, `Thread.effort`), sprawdzane z katalogiem profilu, gdy worker go zgłosił i jest kompletny (model po `id` albo `resolved_model`; wysiłek z `efforts` modelu, a bez modelu z modelu `is_default`). Model z katalogu bez `efforts` nie ma wysiłku: `Thread.effort` zostaje pusty ([reguła wysiłku](protocol.md#modele-effort-i-steer)) |
| `SwitchThreadProvider` | `POST /api/threads/[threadId]/messages` z polem `providerSwitch`. BFF przekazuje pełną wiadomość z identyfikatorem próby, wyborem docelowego modelu, wysiłku i prędkości, oczekiwanym dostawcą, profilem, sesją źródłową i identyfikatorem jej przypisania (`expectedProviderBindingId`). Ponowienie wysyła wartości zapisane w szkicu przed pierwszą próbą. Po limicie `continueTurnId` wskazuje oryginalną turę. Odpowiedź ma ten sam typ co przy zwykłej wiadomości. |
| `SendMessage` | wiadomość; idempotentne po `client_request_id` (także między kolejką a steerem). `model` i `effort` nadpisują domyślne wątku tylko dla tej tury. Z katalogiem sprawdzany jest model i wysiłek podany w wiadomości; domyślny wysiłek wątku nie blokuje wyboru modelu: przy starcie tury model bez `efforts` nie dostaje wysiłku, a wysiłek, którego model nie oferuje, zamienia się na `default_effort` modelu albo pusty (`Turn.effort` = to, z czym tura ruszyła; [reguła wysiłku](protocol.md#modele-effort-i-steer)). `delivery`: `QUEUE` (domyślnie, następna tura → `response.turn`) albo `STEER` (do tury w toku → `response.steer`; bez tury w toku działa jak `QUEUE`). Steer ma statusy `pending` → `accepted` → `delivered` albo `queued` (nie wszedł: tura skończyła się wcześniej albo dostawca odmówił; jest następną turą `queued_turn_id`, powód w `reason`); model i wysiłek z wiadomości obowiązują dopiero w tej turze. `permission_mode` nadpisuje tryb uprawnień wątku tylko dla tej tury (`UNSPECIFIED` = domyślny wątku); steer zostaje przy trybie tury, do której wchodzi, a nadpisanie obowiązuje, gdy wraca do kolejki ([tryb uprawnień tury](protocol.md#modele-effort-i-steer)); nieznana wartość = błąd. W transkrypcie steer to item `user_message` z `client_id = steer.id` w turze, do której wszedł, w miejscu, w którym wszedł. Zmiany na żywo: `ThreadUpdate.steer`, snapshot ma `steers` |
| `UpdateThread` | domyślny model, wysiłek i tryb uprawnień wątku (`permission_mode`: nieustawiony albo `UNSPECIFIED` = bez zmian; pełny wybór należy do właściciela; zewnętrzne MCP używa osobnego `SetDelegatedThreadPermissions`; `FULL_ACCESS` tylko na workerze z capability `full_access`, inaczej czytelna odmowa, [protocol.md](protocol.md#modele-effort-i-steer)) (`optional`: nieustawione = bez zmian, pusty = domyślny profilu); dotyczy tur bez nadpisania. Podany wysiłek jest sprawdzany z katalogiem; przy samej zmianie modelu dotychczasowy wysiłek idzie za modelem według tej samej reguły (model bez `efforts`: pusty, wysiłek spoza listy: `default_effort` albo pusty). Zmiana idzie w `ThreadUpdate.thread` |
| `SetDelegatedThreadPermissions` | Ustawia tryb kolejnych tur w granicach delegacji MCP. Podniesienie uprawnień wymaga samodzielnego wątku właściciela i mieści się w domyślnym trybie projektu lub konta. Walidacja i zapis odbywają się na gatewayu wątku. |
| `UpdateTurnPermissions` | jawna zmiana uprawnień dokładnej bieżącej tury (`thread_id`, `turn_id`, `permission_mode`), tylko właściciel, Claude i połączony worker z `claude_live_permissions_v1`; `FULL_ACCESS` wymaga także `full_access`. Wynik zawiera turę z zastosowanym trybem; trwały event `turn_permissions_changed` zabezpiecza utratę potwierdzenia. Wątki połączonych komputerów są trasowane do domu. Domyślne wątku pozostają bez zmian. Przejście na Full access rozstrzyga oczekujące zgody tej tury, zachowując pytania i formularze; pozostałe zmiany nie zatwierdzają wcześniej przechwyconych natywnych operacji shell; automatyzacja przez bridge ponownie sprawdza tryb i grant. BFF: `POST /api/threads/[id]/permissions` z `turnId` i kluczem enuma `permissionMode` |
| `ListModels` | katalog modeli workerów (`WorkerModels`: worker → `ProfileModels` per dostawca i profil → `ModelInfo`: `id`, `resolved_model`, `display_name`, `description`, `hidden`, `is_default`, `efforts`, `default_effort`; `detail` = lista niepełna). Bez `refresh` ostatni raport workera (wysyłany po każdej zmianie konfiguracji), z `refresh` lista od nowa z workera (musi być online). Przy odświeżeniu wskazanego workera opcjonalna para `provider` i `profile_id` ogranicza polecenie do jednej instancji. Odpowiedź zawiera cały zaktualizowany katalog workera. Zmiany na żywo: `OverviewUpdate.models`. Puste `efforts` = model bez wyboru wysiłku albo spoza katalogu dostawcy (np. inne modele pośrednika); taki model jest w pełni używalny. Katalog ma tylko modele, które poprowadzą turę agenta (bez obrazów, wideo, TTS, embeddingów itd.; worker je usuwa). `default_effort` = domyślny wysiłek ustawiony przez użytkownika w harnessie na urządzeniu, jeśli model go oferuje, inaczej domyślny modelu, inaczej pusty; tura bez wysiłku działa właśnie z nim ([protocol.md](protocol.md#modele-effort-i-steer)) |
| `InterruptThread` | przerwanie tury w toku |
| `AnswerInteraction` | odpowiedź na zgodę albo pytanie |
| `WatchThread` | najpierw snapshot (wątek, tury ze zużyciem tokenów, itemy, oczekujące interakcje, ostatnie komunikaty, `last_seq`), potem zmiany na żywo: zdarzenia (`seq` + `ThreadEvent`), wątek, tura, interakcja. Snapshot forka zawiera odziedziczoną historię: tury i itemy wątku źródłowego do punktu forka z `inherited = true` i `from_thread_id`. Tura ma `model` i `effort`: nadpisanie z wiadomości, a od startu wartości faktycznie wysłane do workera (puste = domyślne profilu); tak samo `permission_mode` (od startu zawsze ustawiony). Tura ma swoje źródło (`source_kind`: task, message, report, question, schedule; `source_thread_id`, `schedule_id`, `interaction_request_id`; dla raportu `source_status`, dla pytania `question_kind` i `question_tool`), odczytane z relacji w bazie (widok `turn_sources`), nie z treści. `input_text` to dokładnie to, co dostał model; `platform_note` i `message_text` to ta sama treść rozdzielona na notatkę platformy i właściwą wiadomość. Tura od agenta (task, message, report) i steer agenta mają `sender` (`AgentSender`: wątek nadawcy, tytuł, dostawca, instancja, model, poziom rozumowania, projekt, worker), także spoza drzewa. Snapshot ma `bus_deliveries`, a zmiany przychodzą jako `bus_delivery`: dokąd dotarły wywołania `spawn_thread` / `send_message` tego wątku i status tur docelowych ([agent-bus.md](agent-bus.md#wiadomości-między-dowolnymi-wątkami)) |
| `ListSchedules`, `CreateSchedule`, `UpdateSchedule`, `PreviewSchedule`, `SetScheduleStatus` | harmonogram platformy: lista z autorem i ostatnim edytującym, tworzenie, edycja z kontrolą wersji, podgląd terminów cronu, wstrzymanie, wznowienie i anulowanie. Użytkownik może edytować także zadania agenta. Zakończonego ani anulowanego zadania nie da się edytować ani wznowić. Zmiany na żywo w `ThreadUpdate.schedule` i `OverviewUpdate.schedule`, a snapshot wątku zawiera jego aktywne i wstrzymane harmonogramy |
| `SetGoal` | cel harnessu w wątku ([goals.md](goals.md)): `action` = `set` (nowy cel z `objective`, opcjonalnie `token_budget` tylko dla Codexa; zastępuje otwarty), `pause`, `resume`, `clear`. Zwraca `Goal`; decyzja jest zapisana od razu, harness potwierdza ją raportem (`Goal.native_status`). Codex: komenda `SetGoal` do workera; Claude: tura `/goal …` w kolejce (`trigger = goal`; pauza i usunięcie najpierw przerywają turę). Błędy: brak otwartego celu do pauzy/wznowienia/usunięcia, budżet dla Claude, `objective` > 4000 znaków |
| `StopBackgroundTask` | zatrzymanie zadania w tle (`thread_id`, `item_id` itemu `background_task`, musi być `in_progress`) → komenda `StopTask`; item kończy się `interrupted` (`stop_reason = stopped_by_user`), gdy worker to zgłosi ([execution.md](execution.md#4-zadania-w-tle)) |
| `ListProviderInstances`, `SaveProviderInstance`, `DeleteProviderInstance`, `SetInstanceWorkers`, `SetInstanceWorker`, `SetInstanceModels`, `RefreshProviders`, `StartProviderLogin` | globalne instancje dostawców ([worker-config.md](worker-config.md#9-globalne-instancje-dostawców)): lista z definicją (bez wartości sekretów: `api_key_set`, zmienna-sekret z pustą wartością), wyborem modeli, liczbą wątków i stanem na każdym workerze (`InstanceOnWorker`: włączona, wybór jawny czy z `all_workers`, nadpisania, ostatni raport: `available`, `detail`, `version`, `auth`, `authenticated`, `checked_at`, `synced`); nowa (`create`, id: małe litery, cyfry, `-`, `_`; unikalne w obrębie dostawcy; od razu `all_workers` albo `worker_ids`) albo zmieniona definicja (`expected_revision`; inna = `FailedPrecondition`); usunięcie nieużywanej (używana: `FailedPrecondition`); gdzie działa (wszystkie workery albo wybrane); włączenie i nadpisania na jednym workerze (sekret bez wartości = bez zmian, `api_key` pusty = klucz definicji); modele (`favorites_only` = sama gwiazdka z pickera); ponowne sprawdzenie na workerach online (`ProbeProviders`, `skipped` = pominięte z powodem); logowanie ChatGPT kodem urządzenia (Codex z `own_login`). Każda zmiana definicji albo przypisania zapisuje nowe wersje konfiguracji tylko workerom, których efektywne instancje się zmieniły, i wysyła je tym online; zmiany na żywo w `OverviewUpdate.worker` (`Worker.provider_instances`: id, dostawca, nazwa, kolor, włączona, dostępna, ulubione) |
| `GetSettings`, `UpdateUserSettings`, `UpdateProjectSettings` | ustawienia użytkownika (schemat kolorów, osobne palety Light / Dark, szerokość czatu, przypięcia, domyślne nowych wątków i modele) i projektu (domyślne wątków, nadpisują użytkownika). Gateway przechowuje je w `user_settings` / `project_settings`. Filtr sidebara i geometria paneli należą do klienta. Zapis zastępuje podane sekcje z kontrolą wersji; konflikt z innym urządzeniem = `FailedPrecondition` (BFF: 409), klient pobiera ustawienia od nowa. Zmiany na żywo w `OverviewUpdate.user_settings` / `project_settings` |

Dla workera połączonego komputera `Worker.profiles` w overview zawiera identyfikator
profilu, obsługiwanych dostawców, dostępność i raport `sandbox_support`. Te same pola
trafiają do lokalnej kopii dostępnej po rozłączeniu. Przy starszej kopii gateway może
uzupełnić brakujący raport z ostatniego udanego odczytu domu.

`UserSettings.sandbox_profiles` i `UpdateUserSettingsRequest.sandbox_profiles` (905)
przechowują nazwane zestawy dokładnych domen w ustawieniach właściciela. Zapis
zastępuje podaną sekcję z kontrolą wersji. Pusta lista usuwa cały katalog,
a pominięcie sekcji zachowuje jej dotychczasową wartość. Gateway zapisuje nazwy
i domeny po normalizacji oraz wymaga unikalnych nazw i identyfikatorów.
Web i desktop pokazują katalog w Settings → Threads. Wybór profilu w wątku
zapisuje osobny snapshot z identyfikatorem i skrótem zasad. Menu uprawnień
korzysta z raportu aktualnie wybranej instancji na workerze i pokazuje powód
niedostępności. Zmiana profilu w istniejącym wątku wymaga zakończenia pracy
i potwierdzenia zamknięcia sesji przez workera. Szczegóły i zakres:
[sandbox-profiles.md](sandbox-profiles.md).

UI składa itemy na żywo tym samym reducerem co gateway (`reduceItem` z `@canopy/domain`).

W web/desktop edytor wiadomości i panel oczekującej zgody korzystają z jednego dialogu
potwierdzającego Full access, osadzonego w kompozytorze poza oboma widokami. Nadejście
lub wycofanie prośby o zgodę pozostawia dialog widocznym. Anulowanie zamyka dialog i
przywraca dostęp do bieżącego widoku. Jeśli zmieni się wątek lub tura, której dotyczy
zmiana uprawnień na żywo, dialog zamyka się bez zastosowania wyboru.

### Usługi domenowe

Stan kodu (2026-12-04). `domain_services.proto` dodaje sześć usług w pakiecie
`canopy.ui.v1`. Każda metoda takiej usługi jest metodą `GatewayService` o tej
samej nazwie, żądaniu i odpowiedzi; kontrakt `GatewayService` się nie zmienia.

| Usługa | Zakres | Metody |
|---|---|---|
| `BotService` | boty, rozmowa, zlecone wątki, zgody, wyzwalacze, rutyny, przypomnienia, harmonogramy, komunikatory, MCP botów, aktywność dla pluginów | 60 |
| `GitHubService` | konta i autoryzacja GitHub, dostęp agentów, katalog, konto repozytorium, odczyty, obserwacja, mutacje i tworzenie PR | 60 |
| `DiagnosticsService` | przegląd, historia, analiza, zgody, raporty, logi, źródła logów, śledzenie, diagnostyka synchronizacji wątku | 17 |
| `ComputerService` | połączone komputery, parowanie, zarządzanie, wspólna konfiguracja, przeniesienia i transfery wątków | 13 |
| `ConnectorService` | katalog, konta, OAuth, test, dostęp projektów, zgody wątku, wyszukiwanie zgłoszeń, propozycja wątku, zewnętrzny MCP | 15 |
| `ThreadService` | wątki, obserwacja, wiadomości, steer, przerwanie, cofanie, kolejka, załączniki, bloby, pliki, diff, git, worktrees, wzmianki, wyszukiwanie, szkice, uprawnienia, interakcje | 75 |

Gateway (`apps/gateway/src/api/ui-services.ts`):

- `UI_SERVICES` to `GatewayService` i `DOMAIN_UI_SERVICES`. `isUiService`
  wskazuje usługi, którym `serviceTokenAuth` na porcie procesu i
  `deviceTokenAuth` na Network access ustawiają `ActorContext`. Usługi parowania,
  sterowania desktopem i workerów nadal uwierzytelniają się same.
- `uiRoutes` buduje stos handlerów raz (`guardServerSqliteMigration` →
  `guardModuleWork` → `withDraftDelivery` → `routed` → `uiHandlers` z
  `withLocalServicePolicy`) i rejestruje go dla `GatewayService` i każdej usługi
  domenowej z tymi samymi opcjami, w tym `readMaxBytes`. Wpis
  `GATEWAY_RPC_POLICY`, moduły, trasowanie do połączonych komputerów i odmowy
  `localServiceOnly` działają więc identycznie na obu ścieżkach.
- `pickUiService` sprawdza podczas kompilacji, że stos implementuje każdą metodę
  usługi z tym samym typem. Przy starcie gateway odrzuca metodę domenową bez
  dokładnego odpowiednika w `GatewayService`.
- `ui.gatewayMethodOf` z `@canopy/contracts` zwraca metodę `GatewayService`
  odpowiadającą wywołaniu. Diagnostyka liczy wywołanie domenowe w serii tej
  metody, więc dashboardy się nie dzielą, a budżet `MAX_METHODS` się nie zmienia.
  Ten sam odpowiednik decyduje o dopuszczeniu wywołania podczas przenoszenia
  gatewaya.

Klienci (`@canopy/client-state/ui-services`):

- `uiDomainClients` tworzy typowane klienty `bots`, `github`, `diagnostics`,
  `computers`, `connectors` i `threads` na podanym transporcie. BFF udostępnia
  je przez `gatewayDomains()` i `callDomains()` w `gateway.ts`, na tym samym
  transporcie co `gateway()`: te same pule HTTP/2, limity czasu
  (`gateway-deadlines.ts` rozpoznaje metody po nazwie) i logowanie błędów.
  Mobile zwraca je jako `domains` obok `api`.
- `uiServiceFallback` obsługuje starszy gateway, np. serwer, z którym łączy się
  Desktop w trybie zdalnym. Przed pierwszym wywołaniem domenowym czyta
  `GetClientCapabilities`. Gateway z tą zmianą zwraca nazwy obsługiwanych usług
  w `ClientCapabilities.domain_ui_services`. Wywołanie idzie ścieżką usługi
  domenowej tylko wtedy, gdy gateway ją wymienia; w przeciwnym razie idzie jako
  metoda `GatewayService` o tej samej nazwie. Klient nigdy nie wysyła wywołania
  drugi raz, więc `Unimplemented` z handlera nie powtarza efektów ubocznych.
  Czekanie na wspólny odczyt możliwości liczy się do limitu czasu i sygnału
  wywołania: po upływie limitu wywołanie kończy się `DeadlineExceeded`, po
  anulowaniu `Canceled`, i w obu przypadkach nie trafia do gatewaya. Samo
  wywołanie dostaje pozostałą część limitu, a odczyt możliwości trwa dalej dla
  innych wywołań.
- Nieudany odczyt możliwości (poza `Unimplemented` starego gatewaya) i
  `Unimplemented` na ścieżce domenowej, także w trakcie strumienia, sprawiają, że
  następne wywołanie czyta możliwości ponownie. Unieważnienie dotyczy tylko
  odczytu, który wybrał tę ścieżkę, więc spóźniony błąd nie usuwa nowszego.

Trasy BFF (`apps/web/src/lib/server/rpc-route.ts`):

- `rpcRoute` obsługuje cienką trasę `/api/*` z jednym wywołaniem gatewaya.
  `body` dekoduje i sprawdza żądanie przed wywołaniem, więc błędna treść lub
  parametr kończy się 4xx bez wywołania gatewaya. `messageBody` czyta wiadomość
  kontraktu w protobuf JSON, `schemaBody` czyta JSON zgodny ze schematem Effect,
  a własny `read` może sprawdzić parametry ścieżki.
- `call` dostaje klienty domenowe, parametry, URL i żądanie. Błędy gatewaya
  mapuje `callDomains` tak samo jak `call`. `messageReply` koduje wynik jako
  protobuf JSON; bez `reply` trasa zwraca `{}`. `noStore` dodaje
  `cache-control: no-store`.
- `read` zwraca klucz współdzielonego odczytu BFF, a `invalidates` unieważnia
  podane klucze po udanym wywołaniu w sesji, w której zaczęło się wywołanie.
- Na `rpcRoute` przeszły trasy botów, konektorów, połączonych komputerów, części
  diagnostyki i wątków. Strumienie SSE, trasy z cookies i własnym kształtem
  odpowiedzi pozostają napisane ręcznie; `GET /api/github/events` korzysta już
  z `GitHubService`.

[Kontrakt](../proto/canopy/ui/v1/domain_services.proto) · [Rejestr usług](../apps/gateway/src/api/ui-services.ts) · [Klienty](../packages/client-state/src/ui-services.ts) · [Pomocnik tras](../apps/web/src/lib/server/rpc-route.ts)

### Aktywność dla pluginów

`GetPluginActivity` odczytuje aktywność na bieżącym gatewayu. Zakres
`current` wymaga identyfikatora wątku lub bota, `project` wymaga
identyfikatora projektu, a `gateway` korzysta z całej lokalnej aktywności
właściciela. Wskazanie wątku obejmuje jego rodzinę. Żądanie odrzuca
identyfikatory połączonych komputerów. [API Plugins v1](plugins-api.md)

Migawka zawiera do 16 aktorów, zaczynając od pracujących lub oczekujących
na decyzję bądź odpowiedź. `truncated` sygnalizuje pominięcie kolejnych
aktorów. Żądanie wybiera opcjonalne pola `tools`, `usage`, `messages` i `messageText`.
Gateway odczytuje do czterech narzędzi i dwóch wpisów wiadomości na aktora.
Zakończone wywołania narzędzi i metadane wiadomości wątku pochodzą z
ostatnich 512 zdarzeń jego osi czasu. Liczniki wątku pochodzą z ostatniej
widocznej tury, która raportowała użycie. Subagenci dostawcy nie mają
osobnych liczników. Pole `messageText` wybiera ostatnie zakończone odpowiedzi
agentów oraz prywatne odpowiedzi botów z tekstem ograniczonym do 1024 znaków
Unicode. Migawka pomija tekst wiadomości użytkownika, argumenty i wyniki
narzędzi oraz tytuły wątków.

### Harmonogramy tworzące nowe wątki

`CreateScheduleRequest.target` to `thread` (także pusty, zgodność wsteczna) albo `new_thread`.
Istniejący cel wymaga `thread_id`. Nowy cel wymaga `new_thread: NewThreadSchedule` i pustego `thread_id`:
`project_id`, `placement` (`any`, `least_busy`, `round_robin`, `specific`), `workspace_id` tylko dla
`specific`, `provider`, `provider_profile_id` (pusty = `native`), `model`, `effort` (pusty dozwolony,
modele bez wysiłku działają), `permission_mode` (domyślnie `ASK`), opcjonalny `title`.
Wiadomość pozostaje w `prompt`; opcjonalne `name` nazywa harmonogram (bez niego pierwsze 60 znaków wiadomości).
`concurrency` to `skip_if_running` (domyślne) albo `allow`. Obowiązują dotychczasowe `run_at`/`cron`,
strefy czasowe, minimalny odstęp 5 minut, `until`, `max_runs` i `missed_policy`.

`Schedule` zwraca te ustawienia oraz `recent_runs` — pięć ostatnich wystąpień z `scheduled_for`,
numerem udanego uruchomienia, `thread_id`, `turn_id`, `worker_id`, `workspace_id`, `outcome`, `created_at`.
Pominięcie ma numer 0 i puste odnośniki do wątku/tury. `Thread.schedule_id`, `schedule_name`,
`schedule_run` opisują pochodzenie wątku; UI pokazuje „Started by schedule ‹name› · run N” i ikonę zegara.
Nowe pola istniejących wiadomości zajmują numery 290–309. Nowe harmonogramy są tylko dla użytkownika;
narzędzia agentów nadal planują wyłącznie tury istniejących wątków.

Settings → Scheduled tasks pozwala wybrać cel również bez istniejących wątków. Formularz nowego wątku
używa wspólnych pickerów modelu/instancji, wysiłku i uprawnień, ogranicza wybór workera do workspace projektu
i podaje aktualnie kwalifikujące się workery. Z panelu wątku domyślnie wybiera „In this thread”.
Lista pokazuje projekt, politykę, model i historię z linkiem do wątku i nazwą workera. Zmiany harmonogramów
nowych wątków przychodzą w `OverviewUpdate.schedule`; istniejących również w `ThreadUpdate.schedule`.
Panel szczegółów wątku korzysta z listy harmonogramów aktualizowanej przez `WatchThread`, także
dla połączonego komputera i pustej listy po wykonaniu ostatniego zadania. Osobny odczyt `GetThreadPanel`
służy jako zapasowa lista wyłącznie wtedy, gdy komputer wątku jest nieosiągalny; nie zastępuje
aktualizacji na żywo starszym wynikiem odczytu.
Sam błąd `GetThreadPanel` nie oznacza utraty strumienia: również w desktopie w trybie remote
nie wolno wtedy ukrywać nowych harmonogramów za ostatnią zapisaną, np. pustą listą panelu.
Strumień sekwencyjny subskrybuje zmiany harmonogramów przed odczytem początkowego `controls`,
żeby utworzenie zadania podczas otwierania widoku nie czekało na okresowe odświeżenie.
Przy braku workera puli ponawianie trwa co 5 s; po 2 minutach `skip` pomija, `run_once` zachowuje
jedno zaległe wykonanie (do `until`, jeśli ustawione). `specific` może utworzyć wątek na offline workerze,
korzystając z jego ostatniej dostępności instancji. Szczegóły: [agent-bus.md, sekcja 5](agent-bus.md#5-harmonogram).

### Edycja harmonogramów

`UpdateScheduleRequest` zawiera `schedule_id`, wymagane `expected_version` i `configuration`
(`CreateScheduleRequest`, pełna konfiguracja). Walidacja jest wspólna z tworzeniem, a odpowiedź
`UpdateScheduleResponse.schedule` zawiera nowy stan. Konflikt z innym zapisem, zmianą statusu albo
zatwierdzonym wykonaniem zwraca `FailedPrecondition` (BFF: 409); formularz zachowuje wpisane wartości
i wskazuje konieczność ponownego otwarcia. Odnowienie lease nie zmienia wersji.

Nowe pola `Schedule` mają numery 330–333: `version`, `last_edited_by_user_id`, `last_edited_at`,
`configured_name`. Ostatnie pole zachowuje jawną nazwę, również pustą; dotychczasowe `name` nadal
zwraca etykietę z pierwszych 60 znaków wiadomości, gdy nazwy nie podano. Edycja nie zmienia autora
utworzenia, historii, licznika `runs`, ostatniej tury ani pauzy. Najbliższy termin jest liczony od nowa;
limit `max_runs` jest łączny, a nie od chwili edycji. `thread` można zamienić na `new_thread` i odwrotnie,
ale przy pozostaniu w trybie `thread` nie można wybrać innego istniejącego wątku.
Przejęte, jeszcze niezatwierdzone wystąpienie zachowuje swój klucz historii i użyje nowej konfiguracji
o nowym terminie. Już uruchomiona praca pozostaje bez zmian.

Przy edycji i kopiowaniu zadania w webie i Desktopie formularz rozpoznaje cykl godzinowy,
codzienny, od poniedziałku do piątku lub cotygodniowy. Pokazuje odpowiednie pola
minuty, godziny i dnia tygodnia, również przy wejściu przez **Today → Coming up → Edit**.
Jeśli cykl i godzina pozostają takie same, formularz zachowuje oryginalny zapis cronu.
Pozostałe wyrażenia otwierają się w **Custom (cron)**. Przełączenie na prosty cykl
i powrót w tym samym oknie przywraca ostatni własny zapis.

Settings i panel wątku używają wspólnego menu „…”: `Edit…`, `Duplicate…`, `Pause` lub `Resume`,
`Cancel schedule…` (nieodwracalne anulowanie wymaga dialogu potwierdzenia). Stan jest kropką z etykietą
przy tytule lub w metadanych. Zakończone i anulowane zadania mają tylko `Duplicate…`. `Edit scheduled task`
otwiera ten sam `ScheduleDialog` co tworzenie, wypełniony zapisaną konfiguracją; `Save changes`
zapisuje wersję z chwili otwarcia. `Duplicate…` (w menu i w rozwiniętych szczegółach wiersza, w każdym
stanie) otwiera ten dialog jako `Duplicate scheduled task`: nowe zadanie z ustawieniami źródła —
wiadomość, nazwa, cel (wątek albo nowy wątek z projektem, rozmieszczeniem, workerem, modelem, wysiłkiem
i trybem uprawnień), harmonogram, strefa, limit uruchomień, koniec i zachowanie po przestoju.
`Duplicate task` wywołuje `CreateSchedule`; oryginał i jego historia się nie zmieniają. Minione terminy
nie przechodzą: jednorazowe zadanie dostaje najbliższą pełną godzinę, a miniona data końca zachowuje
odstęp od utworzenia oryginału, liczony od teraz (`duplicateScheduleTimes` w `@canopy/client-state/schedule-display`,
wspólne z mobile). Wystarczy `ListSchedules`: `Schedule` ma pełną konfigurację, a harmonogram nie przechowuje
cytatów ani załączników. `PreviewSchedule` działa również w edytorze, pokazując trzy
najbliższe terminy po zmianie cronu lub strefy. Menu i dialog używają istniejących tokenów ruchu
z `layout.css` i `motion.css`, również przy ograniczonym ruchu.

BFF: `PUT api/schedules/[id]` przyjmuje `UpdateScheduleRequest` (identyfikator z URL jest wiążący),
a `POST api/schedules/preview` przyjmuje `PreviewScheduleRequest`. Zapis zwraca pełny harmonogram,
podgląd — terminy `next_runs`; błędy walidacji mają HTTP 400, konflikt wersji HTTP 409.

Cele i praca w tle w modelu UI (pola od 60, osobno od innych zmian kontraktu):
- `Thread.goal_status` (status otwartego celu albo pusty) i `Thread.background_tasks` (zadania w tle w toku) — także w `WatchOverview`, np. na plakietki w pasku bocznym,
- `Goal`: `objective`, `status` (`active | paused | blocked | budget_limited | usage_limited | achieved | cancelled`), `created_by` (`user | provider`), `token_budget`, `tokens_used`, `time_used_seconds`, `iterations` (Codex: tury kontynuacji, Claude: oceny ewaluatora), `last_reason` (werdykt ewaluatora), `native_status`, czasy,
- `ThreadSnapshot.goal` (otwarty cel albo ostatni zakończony), na żywo `ThreadUpdate.goal`; `Turn.goal_id` (tury celu),
- zadania w tle to itemy `background_task` na osi czasu (`kind`, `command`, `output`, `started_in_turn_id`, `source_item_id`, `stop_reason`); po turze przychodzą jako zdarzenia bez `turn_id`.

Restart workera i błędy komend (pola od 70):
- `Thread.runtime`: `gateway` (agent czatowy w gateway: bez celów i pracy w tle) albo `worker`; UI ukrywa przy wątkach gateway pigułkę „Goal” i „Set a goal…”,
- `Thread.last_turn_status`: jak skończyła się ostatnia zakończona tura (`completed` | `failed` | `interrupted`), do stanu subagentów w panelu nad kompozytorem,
- `Thread.last_message`: w wątkach bocznych początek ostatniej wiadomości agenta (wynik subagenta, do 600 znaków), w głównych pusty; karta subagenta na osi czasu rodzica ([agent-bus.md](agent-bus.md#subagenci-platformy-zamiast-natywnych)),
- `Turn.interrupt_reason`: dlaczego tura jest `interrupted`, np. `worker restarted` (worker już jej nie prowadzi), `the turn was no longer running on the worker` (przerwanie tury, której worker nie zna), `superseded: …`,
- `Turn.error_source` (72): przy `failed` skąd błąd — `platform` (nasza strona) albo `harness` (Codex/Claude zgłosił błąd); treść w `error`, krótki kod w `Turn.error_code` (74), np. `http_connection_failed:401`, `process_exit`,
- `Turn.interrupt_source` (73): przy `interrupted` kto przerwał — `user` albo `system` (np. `worker restarted mid-turn`). Stopka tury w UI pokazuje „Harness error: …” / „Platform error: …”, „by you”, „by the system: …” i dla przerwania przez system akcję „Continue” (wiadomość wznawiająca sesję). Stany i macierz: [durability.md](durability.md#47-stany-tury-i-wątku). Wątek po każdym końcu tury jest `idle`; `failed` tylko dla wątku, który nie powstał,
- `Goal.error`, `Goal.error_at`: ostatnia komenda celu nie powiodła się na workerze; status wraca wtedy do ostatniego stanu harnessu ([goals.md](goals.md#3-statusy)). `goalPending` w UI nie pokazuje wtedy „Starting… / Pausing…”, a `GoalBar` pokazuje błąd.

### Kontynuowanie wątku z kompozytora

W istniejącym wątku web/desktop, między turami, pusty kompozytor bez załączników
i cytatów pokazuje przycisk „Continue”. Aktywacja przycisku wysyła wiadomość
o treści `Continue` zwykłą ścieżką wysyłania, z wybranymi ustawieniami tury.
Skrót wysyłania w pustym edytorze pozostaje nieaktywny. W trakcie tury pusty
kompozytor pokazuje „Stop”.

### Komendy powłoki w kompozytorze

Pierwszy znak `!` włącza tryb powłoki w kompozytorze nowego, istniejącego i bocznego wątku.
Obramowanie zmienia kolor na rose w obu motywach bez zmiany rozmiaru. Zarezerwowany wiersz
pokazuje „Runs as a shell command when delivered.”. Usunięcie `!` przywraca zwykłą wiadomość;
Escape zachowuje dotychczasowe działanie. Spacja przed `!` nie włącza trybu. Sam `!` oraz
komenda z załącznikami, cytatami lub wzmiankami wymagają poprawienia przed wysłaniem.

`SendMessage` zachowuje kolejkę i steer: komenda uruchamia się dopiero przy dostarczeniu wejścia
na workerze. W kolejce nie wykonuje żadnych efektów. Steer używa istniejącej ścieżki harnessu;
Grok nadal wraca do kolejki. Jeśli tura skończy się podczas wykonania steera, kolejna tura
otrzymuje ten sam zapisany wynik, bez ponownego uruchomienia komendy.

`Turn.shell_command` / `shell_result` i analogiczne pola `Steer` pokazują komendę monospace,
kod wyjścia, pierwsze 4 wiersze wyniku oraz „Show output”, bez osobnego podglądu wejścia
harnessu. Zapisane wejście agenta pozostaje bez zmian. Wyniki niezerowego
kodu też trafiają do agenta; timeout, Stop i błąd uruchomienia kończą wejście bez startu agenta.
Nieudany shell steer pozostaje widoczny. Szczegóły wykonania i trwałości: [protocol.md](protocol.md#komendy-powłoki-właściciela).

### Kompaktowy kompozytor podczas czytania historii

Status (2026-11-28): zaimplementowane w web/desktop, w tym wyhamowanie ruchu po szybkim przewinięciu
i wygaszanie kontrolek podczas zwijania pola.
Dostępność w kanałach określają wydania.

Na końcu rozmowy edytor i pasek narzędzi są rozwinięte także przy pustym szkicu
i bez fokusu. W trybie kompaktowym miejsce pod edytorem na komunikat powłoki
zwija się razem z paskiem narzędzi. Pierwsza linia edytora i główna akcja
są wyśrodkowane w pionie w jednym wierszu.

Kompozytor wątku zwija się po celowym przewinięciu w górę o co najmniej 96 px, gdy od końca dzieli co najmniej 192 px. Histereza utrzymuje wąski widok aż do powrotu na dół (wspólny próg feedu: 8 px) albo interakcji z kompozytorem. Nowy fokus, kliknięcie edytora, pisanie, upuszczenie lub wklejenie pliku i otwarcie kontrolek rozwijają pole. Przycisk „Jump to latest” przywraca układ właściwy dla końca rozmowy. Celowe przewijanie ma pierwszeństwo przed istniejącym fokusem. Edytor pozostaje zamontowany i zachowuje fokus również na telefonie.

Małe ruchy przewijania bezpośrednio sterują wysokością pola. Przy szybkim ruchu lub zmianie
kierunku kompozytor rusza z ostatniej wyświetlonej pozycji i zwalnia przy celu.
Pasek narzędzi i podpowiedzi zanikają z lekkim rozmyciem przed przycięciem wiersza.
Przy rozwijaniu wyostrzają się, gdy mają już miejsce. Edytor i główna akcja pozostają ostre. Po zatrzymaniu
przewijania kompozytor domyka się do bliższego stanu także w ostatnich 192 px rozmowy.

Sterowanie postępem, kończenie i cofanie zwijania obejmuje tylko oczekujące przejścia
`CSSTransition` o skończonym czasie końca. Zapętlone animacje potomków, np. spinner
pracy, zachowują własny przebieg i nie są pauzowane, kończone ani anulowane przez morph.

Web/desktop przekazuje badge „N running in background” jako `VirtualFeed.footerAccessory`,
poza naturalną wysokością stopki i rezerwą pustego miejsca w `ThreadComposerSlot`.
Badge stoi po lewej, 8 px nad zmierzoną widoczną krawędzią. „Jump to latest”
pozostaje wyśrodkowany i dzieli z nim rząd, gdy zmierzona szerokość kolumny
mieści badge, wyśrodkowany przycisk i odstęp co najmniej 8 px. Przy braku miejsca
przycisk zajmuje osobny rząd 8 px wyżej. `ResizeObserver` uwzględnia szerokości
obu kontrolek, kolumny, skalę i font interfejsu. Ostatnie zajęte szerokości
pozostają zarezerwowane po zniknięciu kontrolek, więc koniec zadań nie przesuwa
przycisku. Oba elementy pozostają rozdzielone także na telefonie, przy panelach
nad composerem i podczas jego zwijania. Bez `footerAccessory` inne rozmowy
zachowują przycisk 8 px nad stopką.

Wąski widok pozostawia pierwszą linię tego samego edytora i przycisk wysyłania/zatrzymania; narzędzia i metadane są zwinięte i `inert`. Nad nim pozostają gęstsze nagłówki subagentów, kolejki i pytań asynchronicznych. Ich treść jest zwinięta i zachowuje stan. Kliknięcie nagłówka celu, zadań, subagentów lub kolejki rozwija tylko ten panel, a kompozytor zostaje wąski (`data-keeps-compact`); panel otwarty w ten sposób pozostaje otwarty po rozwinięciu kompozytora. Synchroniczne `ask_user` utrzymuje pełny widok. Szkic, wzmianki i historia cofania nie są odtwarzane z kopii.

`ComposerCompaction` obsługuje stan niezależnie od DOM. `ScrollIntent` rozróżnia gesty z inercją, własne korekty `scrollTop` i przewijanie programowe; `VirtualFeed.onreaderscroll` przekazuje wyłącznie ruch czytelnika. Stopka jest nakładką poza scrollerem. Jej naturalny rozmiar obejmuje pole, toolbar, dolny wiersz, zawinięte cytaty, pliki, podsumowania w kompakcie, panele i wspólny dolny inset. `footer-motion.ts` mierzy tę treść, zamiast obserwować klatki animowanej powłoki, i raz aktualizuje przewijalne miejsce na końcu. Ostatni wiersz wraz z akcjami można przewinąć ponad kompozytor w każdym stanie. Przy śledzeniu końca jedna animacja `transform` przesuwa treść razem z powłoką; przy czytaniu historii nie zmienia się widoczna kotwica. Gest przerywa animację z zachowaniem bieżącego położenia. Natywne `overflow-anchor` pozostaje wyłączone. Gradient podąża za nakładką; „Jump to latest” zachowuje pozycję nad zwiniętą krawędzią i wygasa pod rozwiniętym polem. Rozmiary wewnętrzne przełączają się raz, a powłoka animuje wysokość, toolbar i footer przenikają i unoszą się, podpowiedź zanika, a edytor i przycisk wysyłania płynnie zmieniają położenie. Otwarcie używa `--duration-slow`, zamknięcie `--duration-medium` i `--ease-smooth-out`. Reduced motion przełącza natychmiast. W webie i desktopie obowiązują lokalne [ustawienia ruchu](appearance.md#ruch-w-web-i-desktopie).

`ComposerPanelHeader` współdzieli nagłówki subagentów, kolejki i pytań (32 px desktop / 36 px telefon; 28 px w kompakcie). `ComposerPanelBody` utrzymuje ich treść zamontowaną i `inert` po zwinięciu. Ring `ComposerTop` jest poza przycinanym body; nie przechodzi przez `ComposerFold`. Kolejka ma wiersze 36 px, a subagent z podglądem ostatniej wiadomości 40 px. Tytuły mają 14/13 px, tekst pomocniczy 13/12 px, ikony dostawców 14 px, chevrony 12 px. `Icon`/`ProviderIcon` mają jawny `size`, a `TouchTarget size="sm"` zachowuje co najmniej 40 px obszaru dotyku.

Panel subagentów filtruje wyłącznie pracujących i oczekujących na odpowiedź/zgodę (`subagentsOf`). Podsumowanie liczy tylko aktywnych; przy pustej liście znika cały panel, także w kompakcie. Zakończony wiersz wychodzi przez `--duration-quick`; wejście panelu używa `t-rise` / `--duration-fast`, również przy pierwszym montowaniu stosu. Reduced motion wyłącza oba przejścia. Ustawienie „Keep finished subagents in the list” zmienia wyłącznie Lineage, bez wpływu na ten panel i karty na osi czasu.

Przy nawigacji TurnRail rezerwa do wyrównania ostatniego wiersza jest liczona razem ze zmierzoną stopką (`footerHeight + alignmentSpace`). `scrollend` odświeża kotwicę tylko po nawigacji smooth; własne korekty całkowitoliczbowego `scrollTop` zachowują pierwotny offset ułamkowy, aby streaming nie kumulował błędu zaokrągleń.

„Jump to latest” animuje pozostałą odległość do aktualnego końca na każdej klatce (`EndScroll`, `--duration-slow`, `smoothOut`). Pomiar wierszy i zmiana naturalnej wysokości kompozytora aktualizują cel podczas ruchu. Zakończenie animacji uruchamia zwykłe przypinanie dołu bez oczekiwania na natywne `scrollend` ani okno czasowe blokujące korekty. Zmiana skali interfejsu lub safe area aktualizuje pomiar stopki. Gest czytelnika, nawigacja do wiersza i otwarcie foldu przerywają animację; reduced motion i dalekie skoki używają ścieżki natychmiastowej.

Grupy narzędzi w otwartej sekcji pracy są domyślnie zwinięte, także przy jednej grupie.
Przed zapisem zmienionych plików lub ustawień tury BFF sprawdza `ClientCapabilities.queued_prompt_edit`, również w trybie zdalnym desktopu. Starszy gateway nadal może zapisać zmiany tekstu i cytatów. Do zmiany plików lub ustawień potrzebna jest jego aktualizacja.

W web/desktop Settings → Threads → Conversation → Turn activity → „Tool calls” ustawia Collapsed albo Expanded niezależnie
od „While working”. Preferencja jest lokalna dla przeglądarki lub telefonu; ręczny wybór
grupy przetrwa streaming i wirtualizację. Zwinięty nagłówek zachowuje bieżący krok oraz
status pracy. Szczegóły: [timeline-folding.md](timeline-folding.md).

### Pytania nad kompozytorem

Odpowiedź dostarczona w trakcie pracy ma `Steer.source_kind = "answer"` (pole **10**),
tak jak `Turn.source_kind` dla odpowiedzi rozpoczynającej nową turę. Oś czasu pokazuje
**Your answer** dla właściciela lub **Answer from** z nazwą wątku albo bota.
Gateway odczytuje źródło i autora z powiązanej interakcji również przy pobieraniu
historii. Bez tej informacji klient zachowuje zwykłe oznaczenie dostarczenia.

`Interaction.asynchronous` i `InteractionPrompt.asynchronous` (pole **250** w odpowiednich wiadomościach) oznaczają pytanie, przy którym agent pracuje dalej. Domyślne `false` zachowuje zachowanie natywnych interakcji. Async pozostaje w `snapshot.interactions` i strumieniu interakcji, lecz nie zwiększa `Thread.pending_interactions` ani komunikatu czytnika ekranu „waiting for you”.

Nieodpowiedziana interakcja blokująca wygasa po zakończeniu pytającej tury;
`ask_user(wait: true)` także po limicie 120 s. Stan `expired` jest zapisany na osi
czasu i publikowany w strumieniu. `AnswerInteraction` odrzuca spóźnioną odpowiedź
`FailedPrecondition: This request expired.`, także przed sweepem porządkującym turę.

Znany termin odpowiedzi jest trwałym `expires_at` w `Interaction`, osi czasu
(`InteractionPrompt`) i `BotApproval`. Synchroniczne `ask_user` zapisuje termin 120 s
przy utworzeniu; ponowienie nie zaczyna odliczania od nowa. Wcześniejszy termin
transportu wygrywa. In-process MCP Claude przekazuje i egzekwuje 330 s dla interakcji;
wspólny limit serwera SDK wynosi 15 min, aby objąć `show_images`. Natywne interakcje bez znanego limitu, asynchroniczne
pytania i HTTP MCP botów bez limitu Canopy nie dostają terminu.

Karty próśb w kompozytorze, rozmowach botów i aplikacji mobilnej pokazują
`Expires in 1:45` przy tytule. Na wąskiej karcie licznik przechodzi pod tytuł,
z wyrównaniem do prawej. Karta zachowuje jego miejsce po rozstrzygnięciu prośby.
Prośby bez terminu pomijają licznik.
W transkrypcie web i desktopu aktywny licznik mieści się w jednym wierszu z podglądem.
Poniżej 32 rem zastępuje etykietę „Pending”. Po rozstrzygnięciu prośby podgląd
wykorzystuje miejsce po liczniku. [Zwijanie pracy](timeline-folding.md)

Wartość aktualizuje się co sekundę lokalnie w karcie, bez animacji. W ostatnich
25 s licznik ma kolor bursztynowy. Przy zerze pokazuje `Expiring…` do chwili,
gdy gateway rozstrzygnie o wygaśnięciu prośby. Aplikacja
nie ma offsetu zegara serwera, więc odliczanie używa zegara klienta (jego rozbieżność
może zmienić wskazanie, nigdy stan prośby).
Pytania asynchroniczne zachowują możliwość odpowiedzi w kolejnej turze.

`ComposerTop` to wspólna powierzchnia/slot nad polem wiadomości: panel subagentów, kolejka i pytania tworzą jeden stos z jednym nachodzeniem na composer. Warianty `embedded` paneli nie dodają własnych obwódek ani przesunięć. `Composer` wybiera najstarszy zestaw blokujący przed async, przechowuje szkice per id zestawu i używa osobnego `MessageComposer` do zwykłych wiadomości.

Górne narożniki przycisku pierwszego nagłówka odpowiadają obrysowi stosu także przy
dodatkowym opakowaniu panelu. Tło hover i obrys fokusu podążają za tym zaokrągleniem.
Nagłówki między sekcjami mają proste narożniki, a obszar aktywacji przycisku
i przycinanie rozwijanej listy są niezależne od zaokrąglenia nagłówka.
Podgląd tekstu promptu w kolejce używa stopnia 13 / 12 px (telefon / desktop),
o jeden stopień mniejszego od nagłówka; wysokość wiersza i kontrolki pozostają bez zmian.
Ikona kolejki i zastępujący ją uchwyt mają 14 px, tak jak ikona w nagłówku;
slot uchwytu zachowuje 16 px i dotychczasowy cel dotykowy.

Panele nad kompozytorem i menu zadań w tle używają wspólnego `ComposerDisclosureChevron`.
Strzałka zmienia kierunek w pionie razem z panelem. Po zwinięciu wskazuje w górę, po
rozwinięciu w dół. Nagłówek ma 28 px na desktopie, wiersz kolejki 32 px. Na telefonie
oba mają minimum 48 px. Obrys fokusu nagłówka mieści się wewnątrz rogu.
`ComposerPanelBody` rozwija wiersz siatki od 0fr do 1fr z przenikaniem treści.
Otwarcie trwa `slow`, zamknięcie `medium`, oba używają `smoothOut`.
Przy ograniczonym ruchu zmiana jest natychmiastowa.

W wątku i w **Decisions** kliknięcie nagłówka zwija treść pytania i pole odpowiedzi.
Przyciski edytora pozostają przy dolnej krawędzi. Zwinięte części są `inert`.
Po rozwinięciu wracają zaznaczenia, szkic i pozycja na liście opcji.
Podczas czytania historii wątku pytanie asynchroniczne podąża za przewijaniem
w obie strony. Pytanie blokujące pozostaje otwarte, dopóki użytkownik sam go nie zwinie.

Listy nad kompozytorem oznaczone `data-feed-overlay` rozwijają się nad historią.
Pytanie i edytor w wariancie `inline` wliczają się do wysokości stopki.
Przy ręcznym zwijaniu na końcu rozmowy `FooterReserve` dostosowuje rezerwę
do zmierzonej wysokości. Podczas zwijania sterowanego przewijaniem rezerwa
pozostaje stała, więc animacja nie przesuwa czytanej wiadomości.

Podgląd wiersza kolejki pomija znaczniki załączników, a cytaty w tekście zastępuje krótką
etykietą `citationTokenLabel`. Web i mobile używają wspólnego `domain/queue-preview.ts`.
Obok tekstu pozostaje wyciszone podsumowanie (`2 images · 1 file · 1 citation`), w rozmiarze
metadanych; przy pustej wiadomości zajmuje miejsce podglądu. Naciśnięcie otwiera listę nazw
plików i etykiet cytatów, z zawijaniem długich nazw i przewijaniem. Załączniki nie dodają
drugiego wiersza ani nie zmieniają wysokości kolejki. Metadane ustawień są przycinane
przed nieruchomymi akcjami; na telefonie pozostają w menu wiersza.

W wątku i w **Decisions** formularz używa `ComposerBox` pod przewijaną treścią pytania.
**Your answer** lub **Or write your own answer** przyjmuje tekst, pliki i cytaty.
**Attach files**, wklejanie i upuszczanie plików działają tak jak w zwykłej wiadomości.
Zaznaczenie w pytaniu, jego opcjach lub wcześniejszej wiadomości i **Cite** wstawia cytat
w miejscu kursora. Cytowanie z osi czasu rozwija zwiniętą odpowiedź. Ustawienia tury
i polecenia powłoki należą do zwykłych wiadomości. Pytanie poufne zachowuje pole hasła
i ukrytą odpowiedź w historii. Przekazanie przeglądarki ma osobne kontrolki.

Nagłówek rozwiniętego pytania pokazuje **Choose one** przy wyborze jednej odpowiedzi
i **Choose any** przy wielokrotnym wyborze. Pod opcjami widać stan pracy agenta i akcje.
Własna treść, także sam plik lub cytat, ma pierwszeństwo przed wyborem opcji.
Rekomendacja nie zaznacza opcji. W grupie opcji 1–9 wybiera, ↑/↓ przenosi fokus,
a Enter zatwierdza. W edytorze cyfry pozostają tekstem. Skrót wysyłania i strzałka
**Submit and continue** przechodzą do następnego pytania. **Submit answer** wysyła zestaw.
`QuestionSession` pamięta osobny szkic każdego kroku. **Back**, zwijanie i **Send a message**
przy pytaniu asynchronicznym zachowują szkice w widoku, w tym szkic zwykłej wiadomości.
**Skip** pomija pytanie, **Skip all** pomija wszystkie, a **Dismiss** anuluje prośbę blokującą.

`POST api/interactions/[requestId]` przekazuje `AnswerInteraction`. W `answerJson` dla
`ask_user` każdy krok ma odpowiedź `choice`, `text` lub `skipped`. Claude i Codex zachowują
natywne formaty. Klient rozwija cytaty z komentarzami do Markdown w treści odpowiedzi.
Gdy gateway ogłasza `Interaction.answer_attachments`, lista `attachments` zawiera
`attachmentId`, `questionIndex` i `start` każdego pliku w wysyłanych odpowiedziach.
Pominięte kroki nie wysyłają plików. Błąd wysyłki pozwala poprawić
szkic, o ile pytanie nadal czeka. Historia `interaction_prompt` zachowuje zestaw, autora
i pominięcia. [Dostarczanie plików](protocol.md#pliki-w-odpowiedziach-na-pytania)

### Potwierdzenie wiadomości

`SendMessage` z nieznanym wynikiem transportowym pozostaje oczekujący. BFF zwraca
HTTP 202 `{pending: true}`. Kompozytor zachowuje żądanie i jego `client_request_id`
w szkicu do sprawdzenia wyniku. Podczas wysyłania blokuje edycję i pokazuje wskaźnik
w przycisku wysyłki. W web/desktop czytnik ekranu otrzymuje komunikat „Sending…”.
Szczegóły dostarczenia, np. powód przekierowania wiadomości do kolejki, zajmują
miejsce nazwy komputera w wierszu pod edytorem. Po przyjęciu tury nagłówek pracy
przechodzi z „Queued” do „Working” w tym samym miejscu. Potwierdzenie domu obejmuje także `/goal`;
odczyt wyniku nie tworzy drugiej wiadomości po końcu tury. Szczegóły limitów,
trwałych potwierdzeń i lokalnego revision probe: [linked-computers.md](linked-computers.md).

Web/desktop i mobile współdzielą `client-state/composer-connection.ts`. Po pierwszym
potwierdzeniu live krótka utrata połączenia pozostawia Send dostępne przez 1 s;
powtarzane sygnały non-live nie przedłużają tego okna. Wysyłanie w tym czasie
zachowuje niezmienne żądanie i czeka na rzeczywisty live przed każdą próbą.
Stop pozostaje dostępny dla działającej tury także po wygaśnięciu tej tolerancji.
Naciśnięcie podczas reconnect czeka na live i sprawdza, czy nadal działa ta sama
tura; nie zatrzymuje kolejnej. Samo RPC InterruptThread nie jest odtwarzane przy
nieznanym wyniku. Wyjście z wątku lub utrata sesji anuluje oczekiwanie.
Archiwizacja, usunięcie, odmowa dostępu i niedostępny dom blokują akcje bez zwłoki.

BFF dobiera budżet domyślny RPC: odczyty lokalne 10 s, odczyty kwalifikowane
komputerem 15 s, pozostałe zapisy 35 s. Jawny limit danej operacji ma pierwszeństwo;
`SendMessage` zachowuje 10 s i potwierdzanie wyniku. Zwykły fetch JSON ma budżet 40 s.
`MarkThreadSeen` jest best effort: HTTP potwierdza przyjęcie od razu, BFF utrzymuje
jedno RPC na wątek oraz najwyższy oczekujący numer, z limitem 256 aktywnych wątków.
Niepowodzenie markera nie trafia do UI ani do logu błędów operacji użytkownika.

### Reakcje na wiadomości bota

`PUT /api/bots/:botId/messages/:messageId/reactions` wywołuje `SetBotMessageReaction`
z emoji i docelowym stanem `active`. Identyfikatory pochodzą ze ścieżki.
Aplikacja mobilna wywołuje to samo RPC bezpośrednio. Gateway sprawdza właściciela,
rozmowę i kierunek wiadomości. Zapis zwraca pustą odpowiedź. Nowy stan wiadomości
przychodzi przez `WatchBotConversation`, również w przyrostowej aktualizacji po jej ID.
`BotMessage.reactions_available` pozwala klientowi pokazać wybór reakcji przy
obsługiwanych wiadomościach. `BotMessage.reactions` zawiera wybrane emoji.

### Szkice i załączniki botów

**Turn into routine** otwiera osobne okno w prywatnym czacie.
**Bot details → Routines → Add routine** otwiera ten sam formularz bez przykładu. `PreviewSchedule`
oblicza następny termin dla pięciopolowego crona i strefy IANA. Klient pokazuje
go w wybranej strefie, pomija spóźnione odpowiedzi i odświeża podgląd po upływie
terminu. Wysyłka czeka na prawidłowy podgląd i dostępność rozmowy.

**Send request** wysyła `SendBotMessage`. Dla **Turn into routine** dołącza jeden cytat
`agent_message_markdown` ze wskazaniem bota i odpowiedzi. Dla **Add routine** klient
pomija cytaty i używa pustego identyfikatora odpowiedzi w kluczu prośby.
W obu wariantach pomija `draft_revision`, wzmianki i załączniki.
Wartość `client_request_id` ma przedrostek `routine-request:` i skrót SHA-256
identyfikatorów bota i odpowiedzi, tekstu prośby oraz identyfikatora poprzedniej
identycznej prośby (pusty przy pierwszym wysłaniu). Ponowienie po utracie
potwierdzenia trafia do tej samej tury. Gdy historia pokazuje już taką prośbę,
nowa wymaga zaznaczenia **Send this request again**.

Przedrostek wyłącznie ogranicza liczbę utworzeń. W transakcji narzędzia po
sprawdzeniu właściciela gateway łączy `bot_tool_calls` z `bot_routines` po ID
i odrzuca drugie utworzenie w tej samej turze, także po usunięciu pierwszej rutyny.
Zwykłe wiadomości zachowują możliwość zlecenia kilku rutyn. Starszy gateway
obsłuży wiadomość i jej ponowienie, ale nie ograniczy różnych wywołań narzędzia.
[Obsługa w czacie](bots.md#rutyna-z-odpowiedzi-bota)

W czacie bota web/desktop można wysłać kolejną wiadomość w trakcie odpowiedzi
przyciskiem „Send” albo klawiszem Enter na klawiaturze fizycznej. Obie akcje
korzystają z `POST /api/bots/:id/messages` (`SendBotMessage`). Gateway
decyduje, czy dołączyć wiadomość jako wskazówkę do trwającej tury.
Podczas odpowiedzi osobny przycisk „Stop reply” zajmuje zarezerwowane miejsce
obok „Send”, dzięki czemu pole edycji i przycisk wysyłania zachowują pozycję.

`GetBotDraft({bot_id})` zwraca `BotComposerDraft`: tekst, wzmianki, cytaty, metadane
załączników, rewizję i klucz idempotencji wysyłki. `SaveBotDraft({bot_id, draft,
expected_revision})` zapisuje pełny szkic w DB domu bota; konflikt rewizji daje
`FailedPrecondition`. Oba RPC sprawdzają właściciela. Web udostępnia je przez
`GET/PUT /api/bots/:id/draft`; mobile wywołuje te same RPC. Szkic nie jest częścią
publicznego cache rozmowy i nie jest przechowywany w localStorage.

`BotComposerSync` odświeża szkic przy powrocie do rozmowy i po zmianie
ostatniej zapisanej wiadomości właściciela (ID w webie i Desktopie, numer sekwencyjny na telefonie). Pomija spóźnione
odpowiedzi i błędy odświeżenia w tle, jeśli edytor ma już działającą kopię.
Samo wyświetlenie starszego cytatu lub załącznika w tekście nie wywołuje zapisu.
Po konflikcie rewizji klient pobiera aktualny szkic. Jeśli użytkownik zaczął
pisać w pustym polu, a szkic na serwerze jest teraz pusty, klient może raz
ponowić `SaveBotDraft` z nową rewizją i tym samym `client_request_id`. Pusty szkic
nie zawiera tekstu, wzmianek, cytatów ani plików. Gdy obie strony już wyczyściły
treść, wystarczy przyjąć nową rewizję. Klient nie ponawia w ten sposób wysyłki.
**Retry** ponawia nieudany odczyt lub zapis. **Load saved draft** zastępuje
lokalną treść po konflikcie dopiero po udanym odczycie.

W webie i Desktopie `BotChatRequests` pokazuje wiadomość w rozmowie przed
zakończeniem zapisu szkicu. Na czas wysyłki edytor wyświetla puste pole,
zachowując w szkicu tekst, wzmianki, cytaty i załączniki. Błąd zapisu usuwa
tymczasowy wpis i przywraca widok szkicu. Po błędzie wysyłki klient ukrywa
nieudany wpis, dopóki ten sam szkic jest w polu. Ponowienie starszej wiadomości
po zmianie szkicu zachowuje nową treść w edytorze.

W prywatnej rozmowie na telefonie `PendingBotMessages` pokazuje tymczasowy
dymek od chwili naciśnięcia **Send**. Edytor ukrywa treść do zakończenia
wysyłki. Po błędzie wraca do szkicu. Historia zastępuje dymek, gdy po ostatnim
znanym numerze sekwencyjnym wiadomości właściciela pojawi się jego wpis z tym
samym tekstem, plikami, wzmiankami i cytatami. Każdy wpis zastępuje najwyżej
jeden dymek. Przy ponowieniu bez edycji klient zachowuje pierwotny numer
i `client_request_id`. To dopasowanie służy wyłącznie do wyświetlania.
Dopiero potwierdzenie `SendBotMessage` pozwala wyczyścić wysłany szkic.
Gdy potwierdzenie wyprzedzi historię, klient czeka na wpis najwyżej 15 sekund,
po czym usuwa tymczasowy dymek.

`UploadAttachment.bot_id` (3) kieruje upload do domu bota i akceptuje te same typy
plików co wątki. `SendBotMessage.attachment_ids` (452) wiąże pliki z wiadomością,
`BotMessage.attachments` (452) udostępnia wspólne miniatury i viewer. Opcjonalne
`SendBotMessage.draft_revision` (453) czyści tylko wysłaną rewizję szkicu, w tej
samej transakcji co zapis wiadomości. Retry z tym samym `client_request_id`
zwraca tę samą turę, również po związaniu plików. Nieudana wysyłka zostawia szkic.
Limity są wspólne z wątkami i ponownie sprawdzane przy wysłaniu. Nowe operacje
przez połączone komputery wymagają `remote_bot_composer_v1` na całej trasie.

W webie i Desktopie komponent `FileChip` w wiadomościach botów i wątków skraca
długą nazwę pośrodku, żeby zachować rozszerzenie. Dla pliku z podglądem nazwa
otwiera podgląd, a osobny przycisk **Download** pobiera plik przez `?download`.
Dla plików bez podglądu cała karta pobiera plik. Miniatury obrazów i odtwarzacze
audio mają własne kontrolki.
Karta wyróżnia numer wersji zapisany przed rozszerzeniem, np. `v2` albo `rev3`.
W prywatnym czacie mobilnym `BotFileCard` zachowuje końcówkę długiej nazwy,
w tym rozszerzenie. Nazwa otwiera podgląd. Osobny przycisk zapisuje plik
na Androidzie lub udostępnia go na iOS. Wspólna funkcja `attachmentLabels`
rozróżnia kopie na podstawie zawartości.
Gdy w załadowanej rozmowie botów ten sam nadawca przesłał pod tą samą nazwą
pliki o różnych sumach SHA-256, karty pokazują czas wysłania, a przy różnych
dniach również datę. Przy identycznej etykiecie czasu i różnej zawartości
widoczny jest też rozróżniający początek sumy. Klient nie nadaje numerów wersji.

W prywatnym czacie pole `BotMessage.answered_question_id` (464) przy zdarzeniu
systemowym wskazuje zatwierdzone zaparkowane pytanie tego samego bota.
Gateway sprawdza źródło obu tur i śledzi ponowienia po błędzie wykonania.
Do klienta trafia identyfikator pytania, bez wewnętrznego klucza żądania.
Zmiana wersji kursora wymusza jednorazowe odświeżenie migawki. Starszy gateway
pomija pole. Web, Desktop i aplikacja mobilna rozdzielają pytanie i odpowiedź tylko wtedy, gdy
oba wpisy są załadowane i połączone tym identyfikatorem.

### Tryb głosowy

Dla [kanału głosowego Discorda](bots.md#kanał-głosowy-discorda) pole
`ListBotMessengerRoutesResponse.discord_voice_available` potwierdza gotowość
workera i zgodność wersji CLI. Dostęp konta do usługi sprawdza dopiero połączenie.
Pole `discord_access_available` wskazuje obsługę powiązania użytkownika i katalogu
kanałów. Panel **Discord voice** działa niezależnie od tras tekstowych. Przez
`POST /api/messengers/discord` wywołuje `ManageDiscordAccess` dla konta właściciela.
Akcja `begin` zwraca jednorazowe polecenie do wysłania w DM do bota. Tylko ten klient
może odczytać kandydata przez `status` i potwierdzić jego ID przez `confirm`.
Weryfikacja wygasa po pięciu minutach lub po utracie sesji Discorda. `unlink`
odwołuje powiązanie. Akcja `directory` zwraca do 2000 kanałów i 1000 znanych osób
dla edytora tras. Lista nie nadaje uprawnień. Starszy gateway zachowuje wybór ID z trasy.

Przy `voice_control_available` przycisk **Join my channel** wysyła akcję `join`
z `bot_id`, `owner_id` i `channel_id`. Gateway utrzymuje połączenie niezależnie
od panelu. Akcja `status` zwraca `call_bot_id`, `call_channel_id`, `call_state`
(`connecting`, `ready`, `error` lub puste), opis błędu `call_detail` i podczas
połączenia `call_id`. Dotyczy to także [zaproszeń z czatu i Discorda](bots.md#kanał-głosowy-discorda).
**Leave channel** wysyła `leave` z `bot_id` i `call_id`, dzięki czemu stary widok
nie zakończy kolejnej rozmowy. Starszy gateway bez tej flagi wymaga otwartego
strumienia `POST /api/voice`. Żaden tryb Discorda nie korzysta z mikrofonu urządzenia przez Canopy.
[Pola żądania i zdarzenia](protocol.md#połączenia-głosowe-codexa)

Jeżeli wybrana instancja na workerze zgłasza Codex CLI od 0.164 do 0.173, przed rozmową
otwórz **Choose voice** strzałką obok mikrofonu w webie i Desktopie lub przyciskiem
mikrofonu na telefonie. Wybierz Arbor, Breeze,
Cove, Ember, Juniper, Maple, Sol, Spruce lub Vale. **Default** przywraca głos domyślny Codexa.
Sam wybór nie włącza mikrofonu. Canopy zapamiętuje go w lokalnym profilu klienta
dla kolejnych rozmów w wątkach i prywatnych czatach z botami Codex.
Na telefonie zatwierdź rozpoczęcie rozmowy przez **Start voice mode**.
Od wersji 0.174 lub gdy wersja jest nieznana, przy mikrofonie nie ma menu wyboru.
Rozmowa używa głosu domyślnego. Zapisany wybór pozostaje dostępny dla zgodnych instancji.

Na telefonie przed pierwszym użyciem w danym parowaniu Canopy pyta o zgodę na
przesyłanie dźwięku do skonfigurowanej usługi głosowej Codexa. Dotyczy to również
telefonów z przyznanym już uprawnieniem do mikrofonu. W historii zostaje transkrypcja,
a Canopy nie przechowuje nagrań. Zgoda obejmuje wątki i prywatne rozmowy z botami.
Klient zapisuje wersję zgody lokalnie w SecureStore razem z parowaniem.
[Wycofanie zgody](mobile.md) lub usunięcie parowania usuwa ten zapis.

W **New thread** wybierz model Codexa i przy pustym polu wiadomości użyj mikrofonu.
Na telefonie zastępuje on nieaktywny przycisk wysyłania.
Tekst, załączniki, wzmianki i cytaty w szkicu blokują ten przycisk. Canopy tworzy wątek
z wybranymi ustawieniami bez pierwszej tury. Gdy Codex jest gotowy, Canopy prosi o dostęp
do mikrofonu. Po odmowie możesz ponowić próbę w tym samym wątku.

Podczas przygotowania wątku **Cancel voice mode** anuluje samo połączenie. Automatyczny
start wygasa po 45 sekundach, a także po opuszczeniu widoku, ukryciu karty, odświeżeniu
strony lub rozpoczęciu pisania. Wznowienie tworzenia wątku nie włącza mikrofonu.

W webie i Desktopie przycisk **Call** w prywatnym czacie z botem Codex
rozpoczyna rozmowę na żywo. Po wypowiedzi zrób krótką pauzę.
**End call** od razu wycisza mikrofon i odpowiedzi. Połączenie pozostaje otwarte
jeszcze przez 2,5 s, żeby usługa mogła zakończyć transkrypcję. Usługa nie potwierdza
odbioru ostatnich słów. Przed powtórzeniem polecenia sprawdź zapis w czacie.
Anulowanie łączenia lub opuszczenie rozmowy zamyka połączenie od razu.

W istniejącym wątku Codexa oraz na telefonie w czacie z botem Codex wybierz **Start voice mode**
przy polu wiadomości i zezwól na dostęp do mikrofonu. W webie potrzebujesz WebRTC i bezpiecznego
kontekstu przeglądarki, zwykle HTTPS lub localhost. W Desktopie może też pojawić się pytanie systemowe.
Na iOS i Androidzie zezwól aplikacji Canopy na dostęp do mikrofonu. Android
na czas pytania o zgodę wstrzymuje aplikację. Canopy otwiera mikrofon dopiero
po uzyskaniu zgody i powrocie na pierwszy plan. Po odmowie **Open settings**
otwiera ustawienia systemowe aplikacji. Powrót z ustawień nie uruchamia
połączenia. Ponownie wybierz mikrofon w kompozytorze.

W wątku Codexa można włączyć głos w trakcie pracy agenta i zakończyć rozmowę
bez zatrzymywania zadania. Jeśli tura korzysta z innych uprawnień niż wątek
lub rozmawiasz z botem, poczekaj na zakończenie zadania.
Jeśli szkic ma inne uprawnienia niż wątek, wybierz
tryb uprawnień dla wątku. Po połączeniu w kompozytorze widać czas rozmowy i źródło dźwięku.
**You** oznacza mikrofon, **Codex** odpowiedź agenta lub bota, a **Both** oba źródła
jednocześnie. Mikrofonowi odpowiada turkusowa fala, a odpowiedzi Codexa fioletowa. Gdy zapada cisza,
pasek pokazuje **Listening** lub **Mic muted**.

**Mute** wycisza mikrofon. Wciąż słychać odpowiedzi i widać ich falę. **Unmute** włącza
mikrofon, a **End** (w czacie bota w webie i Desktopie **End call**) kończy rozmowę. Podczas łączenia dostępne jest **Cancel**.
Web i Desktop mierzą poziomy obu ścieżek WebRTC lokalnie przez Web Audio. Przy ograniczonym
ruchu pozostają etykiety i statyczna poświata. Bez dostępu do Web Audio rozmowa działa
bez wizualizacji poziomów. Na telefonie poziomy pochodzą z lokalnych statystyk
WebRTC. Przy ograniczonym ruchu zamiast fal widać etykiety, czas i statyczną poświatę.

W wątku zakończone wypowiedzi użytkownika i Codexa trafiają na oś jako
`user_message` i `agent_message` bez `turn_id`. Web, Desktop, iOS i Android
pokazują je jako osobne wiadomości, również przed pierwszym zadaniem.
Gdy Codex zleca pracę agentowi, widok pomija techniczny wpis
`<realtime_delegation>`. Pasującą sąsiednią wypowiedź użytkownika pokazuje
raz, przed zadaniem, z oryginalnym identyfikatorem do cytowania.
Wypowiedzi zarejestrowane w trakcie zadania pozostają przed późniejszą
odpowiedzią agenta, również po ponownym otwarciu wątku.

Jeśli po odpowiedzi SDP usługa zwróci HTTP 504 przy otwieraniu WebSocketu,
gateway informuje o przekroczeniu czasu. Po błędzie na tym etapie na telefonie
można wybrać **Retry call**, gdy wątek lub bot znów jest dostępny. Telefon sprawdza
zgodę i uprawnienia, tworzy nową ofertę WebRTC i zachowuje wyciszenie mikrofonu.

W wątku Codexa powiadomienia z pull requestów i kolejne wiadomości tekstowe
trafiają do kontekstu rozmowy. Gdy agent zada pytanie, wypowiedz nazwę opcji,
powiedz np. „Opcja dwa” lub „Option two” albo zacznij własną odpowiedź
od „Odpowiedź” lub „Answer”. Przy kilku pytaniach odpowiadaj po kolei. Zgody na działania i pola poufne obsłuż w panelu wątku.
Jeśli wysyłasz wiadomość wymagającą osobnej tury, np. z załącznikiem lub zmianą
uprawnień, kompozytor kończy rozmowę.
[Jak worker przekazuje pytania](codex-adapter.md#rozmowy-głosowe)

Wyjście z rozmowy zwalnia mikrofon. W prywatnym czacie bota wiadomość czeka
w kolejce. Wypowiedzi obu stron zostają w historii.
Na telefonie przejście aplikacji do tła kończy rozmowę. Wznowienie aplikacji
nie włącza mikrofonu.

W webie i Desktopie `POST /api/voice` otwiera strumień SSE nad `WatchCodexVoice`.
Aplikacja mobilna wywołuje ten sam RPC bezpośrednio przez Connect na sparowanym
gatewayu z przypiętym certyfikatem. Klient przesyła ofertę SDP
i opcjonalny głos, a odpowiedź odbiera bez automatycznych ponowień. Dźwięk płynie przez WebRTC
do usługi głosowej. Mikrofon pozostaje wyciszony do zestawienia połączenia.
Dane logowania dostawcy pozostają po stronie workera. [Wymagania usługi](codex-adapter.md#rozmowy-głosowe)

### Załączniki

Gateway rozpoznaje HEIC/HEIF z zawartości i zachowuje nazwę, bajty oraz metadane
zdjęcia (w tym EXIF). Klient wybiera podgląd na podstawie typu MIME, również
dla starszych wiadomości, w których zdjęcie zapisano jako `kind = file` bez
wymiarów i miniatury. W web i desktopie najechanie na załącznik pokazuje zdjęcie,
a kliknięcie otwiera je w pełnym rozmiarze. Gdy przeglądarka nie dekoduje HEIC
natywnie, klient odczytuje piksele w osobnym workerze i rysuje je na canvasie.
Pobieranie zawsze zwraca zapisany plik. Podgląd w aplikacji natywnej opisuje
[dokumentacja mobilna](mobile.md).

Gateway rozpoznaje WAV, MP3 (także po ID3), M4A, Ogg z dźwiękiem, FLAC i AAC
po sygnaturach. W MP4 i WebM sprawdza typy ścieżek, aby odróżnić nagranie
dźwiękowe od filmu. Dźwięk zachowuje oryginalne bajty, `kind = file`
i odpowiedni typ `audio/*`. Starszy plik z ogólnym typem binarnym może
dostać odtwarzacz na podstawie rozszerzenia. Samo rozszerzenie nie włącza
wyświetlania inline w odpowiedzi BFF. Pobranie oryginału jest dostępne
również wtedy, gdy przeglądarka nie obsługuje kodeka.

Filmy MP4 (marki ISO/AVC), MOV i WebM są rozpoznawane z nagłówka kontenera jako
`kind = video`; rozszerzenie i MIME klienta nie nadają tego rodzaju. HTML i SVG
pozostają plikami. Odtwarzalność kodeka zależy od platformy (typowo H.264/AAC
w MP4 oraz VP8/VP9 w WebM); nie ma transkodowania. `Attachment.duration_ms` (10)
zawiera czas z nagłówka kontenera, jeśli jest dostępny. Gateway tworzy neutralny
plakat WebP 320×180 przez istniejący sharp, bez uruchamiania dekodera wideo.
`has_thumbnail` oznacza ten obraz; nie jest to pierwsza klatka filmu.

Chipy wiadomości, kolejki i composera pokazują ikonę filmu i znany czas.
Hover pokazuje plakat i Play video; kliknięcie otwiera wspólny `Lightbox`.
Audio ma odtwarzacz w wiadomości, w miejscu załącznika. Widać nazwę, czas,
przebieg nagrania i przycisk pobierania. Przycisk głośnika otwiera pionowy
suwak z poziomem w procentach i przyciskiem wyciszenia. W szkicu odtwarzacz otwiera się przy
plakietce pliku. Rozpoczęcie odsłuchu wstrzymuje poprzednie nagranie.
Oba odtwarzacze czekają na polecenie użytkownika. Film zaczyna wyciszony,
audio z dźwiękiem. Zamknięcie, wyjście poza ekran lub ukrycie karty zatrzymuje
odtwarzanie. Usunięcie odtwarzacza z widoku dodatkowo odłącza źródło i przerywa
pobieranie danych, także podczas wczytywania metadanych.
Suwak pozwala wybrać fragment i pokazuje czas pod wskaźnikiem.
Strzałki na suwaku przewijają o 5 s, a z klawiszem Shift o 0,1 s.

Dla widocznych nagrań do 10 minut odtwarzacz oblicza lokalnie szczytową amplitudę
ze wszystkich kanałów. Pobiera dodatkową kopię z niskim priorytetem, dla plików
powyżej 4 MiB dopiero po naciśnięciu Play. Kliknięcie lub przeciągnięcie na
przebiegu zmienia pozycję odsłuchu. Podczas analizy, dla dłuższych nagrań oraz
po błędzie dekodowania działają odtwarzanie strumieniowe i standardowy suwak.

`GetAttachment` przyjmuje `offset` (801), `limit` (802, do 1 MiB) oraz
`metadata_only` (803). Odpowiedź ma `total_size` (801) i `offset` (802).
Każdy odczyt sprawdza właściciela przed pobraniem wycinka z bazy.
BFF strumieniuje pełne pobranie oraz pojedynczy HTTP Range porcjami po 256 KiB,
z backpressure i anulowaniem RPC. Zwraca Accept-Ranges, 206/Content-Range,
416 dla nieprawidłowego zakresu, obsługuje suffix/open ranges, HEAD i If-Range.
Walidacja ETag następuje po autoryzacji; nagłówki nosniff i bezpieczna nazwa
pobrania obowiązują również filmy. Starszy dom ignorujący pola zakresu może
zwrócić pełny plik: BFF wykorzystuje tę jedną odpowiedź, zamiast pobierać ją
ponownie dla każdego fragmentu. Pełne strumieniowanie wymaga aktualnego domu.

Filmy i audio mają wspólny limit z pozostałymi plikami. Gateway przekazuje
workerowi oryginał. Notatka dla agenta wymienia dostępne sposoby analizy
nagrania oraz znany czas filmu.

Niezmienne bajty załączników i blobów wątku mają `Cache-Control: private,
max-age=31536000, immutable` oraz ETag SHA256 faktycznie wysłanego wariantu.
Query `?thumbnail` i `?preview` tworzą odrębne klucze URL; walidacja ETag następuje
po sprawdzeniu dostępu przez gateway. `Vary: Cookie, Authorization` rozdziela sesje.
Odpowiedzi błędów API, w tym 404 i 409, mają `no-store`, bez ETag.
Obrazy osi czasu korzystają z `loading="lazy"`.

Pliki dołączone do wiadomości (obrazy, zrzuty ekranu, tekst, kod, PDF, archiwa). Platforma nie zgaduje limitów modeli: agent dostaje pliki na dysku workera i sam decyduje, co z nimi zrobić (obrazy może obejrzeć przez `view_image`, [agent-bus.md](agent-bus.md#view_image)).

| Metoda | Co robi |
|---|---|
| `UploadAttachment` | `{name, data}` → `Attachment` (`id`, `name`, `mime_type`, `kind`, `size_bytes`, `width`, `height`, `sha256`, `has_thumbnail`). Typ z treści (`sniff`, `packages/domain`), nie z nazwy ani typu przeglądarki. Odrzuca (`InvalidArgument` z powodem): pusty plik, ponad limit, program (ELF, PE, Mach-O, rozszerzenia `.exe`/`.dll`/...). PNG, JPEG, WebP: zapisane obrócone według EXIF i bez metadanych (EXIF, GPS, XMP), JPEG/WebP ponownie kodowane (jakość 92), PNG bezstratnie; GIF bez zmian; HEIC/HEIF jako oryginalny plik bez miniatury; AVIF i TIFF → JPEG/PNG, jeśli libvips je dekoduje. Załączniki z `kind = image` dostają miniaturę WebP (512 px). Limit pikseli 100 Mpx. SVG i HTML to zawsze `kind = file` |
| `GetAttachment` | `{attachment_id, thumbnail}` → bajty i typ; tylko właściciel (cudzy = `NotFound`) |
| `GetThreadBlob` | `{thread_id, sha256}` → obraz, wynik komendy/narzędzia/zadania albo diff z transkryptu; tylko właściciel, tylko blob wskazany przez wątek z tego samego drzewa (`thread_blobs`), do 8 MiB |
| `MarkThreadSeen` | `{thread_id, up_to_seq}` → użytkownik widział wątek do zdarzenia. W web i desktop koniec zsynchronizowanej rozmowy musi być widoczny. Mobile czeka dodatkowo sekundę. Znacznik `thread_reads.seen_seq` tylko rośnie (najwyżej do `Thread.last_seq`). `Thread.unseen_result` = wynik ostatniej zakończonej tury za znacznikiem (`completed` / `failed` / `interrupted`, pusty = widziane). Zmiana idzie do wszystkich urządzeń przez `OverviewUpdate.thread`. |
| `SendMessage.attachment_ids`, `CreateThread.initial_attachment_ids` (110) | załączniki wiadomości. Każdy tylko raz, tylko własne; zapis wiadomości i powiązanie plików są atomowe. Wiadomość może nie mieć tekstu; `delivery = STEER` dostarcza pliki przed wejściem do trwającej tury. Starszy worker lub odmowa harnessu oznacza kolejkę z powodem |
| `Steer.attachments` (243), `SendMessageResponse.delivery_note` (244) | pliki steera do pokazania w UI; opcjonalna informacja o kolejce przy wysłaniu do starszego domu połączonego komputera |
| `Turn.attachments` (110) | pliki wiadomości (bez ścieżek); UI pokazuje je zamiast notatki |
| `GetSettingsResponse.attachment_limits` (110) | `max_file_bytes`, `max_message_bytes`, `max_files` |

Limity: Settings → Network access → Attachments; domyślnie 40 MiB na plik, 100 MiB na wiadomość i 10 plików.
Wartości zapisane przez właściciela mają pierwszeństwo. Te same trzy limity
obowiązują przy wysyłaniu plików przez `send_message` między wątkami.
Domyślne limity publikacji mediów i transferów narzędzi konektorów pozostają na poziomie
20 MiB na plik i 50 MiB na wiadomość. Narzędzia `show_images` i `show_video`
mają dodatkowo własne [limity publikacji](protocol.md#trwałe-odpowiedzi-obrazami).
`UserSettings.attachment_limits` i `UpdateUserSettingsRequest.attachment_limits` (**701**) zapisują je
w JSON ustawień właściciela, z istniejącą kontrolą wersji. Zakres: 1 bajt–40 MiB na plik,
do 1 GiB na wiadomość (nie mniej niż limit pliku), 1–100 plików; UI podaje MiB.
Kompozytor reaguje na aktualizacje ustawień; gateway odczytuje bazę przy nowych uploadach i wiadomościach.
`UploadAttachment` odbiera pojedynczy komunikat z całym plikiem. Listener urządzeń
przyjmuje dla `GatewayService` do 42 MiB na komunikat, z zapasem na pola protobuf.
Web i desktop mieszczą się w domyślnym limicie ciała żądania BFF (`50M`).

**Notatka platformy.** Gateway składa wejście tury przy przyjęciu wiadomości: `input_text` = notatka + pusta linia + wiadomość (sama notatka, gdy tekstu nie ma), `platform_note` = notatka, `message_text` = wiadomość. UI bierze notatkę i wiadomość osobno (`platform_note`, `message_text`); z cytatami notatka ma też ich blok (niżej, „Cytaty”):

```text
[canopy] The user attached 2 files to this message, saved on this machine. Read them as needed. If available, use view_image for images.
- <worker-data-dir>/attachments/<thread>/<attachment>/image.png (image/png, 245.3 KB, 1920×1080 px)
- <worker-data-dir>/attachments/<thread>/<attachment>/notes.txt (text/plain, 2.0 KB)

Co jest na zrzucie?
```

Ścieżki liczy gateway z `Hello.attachments_root` workera wątku; worker zapisuje plik dokładnie tam przed turą ([protocol.md](protocol.md#załączniki)).

**Worker offline.** Wiadomość z załącznikami do istniejącego wątku idzie do kolejki jak każda (bajty czekają w gateway, worker pobiera je przy starcie tury). Nowego wątku na workerze offline kompozytor nie wysyła (jak dotąd). Worker, który nigdy nie zgłosił `attachments_root` (starsza wersja), nie przyjmie załączników: `SendMessage` zwraca powód.

Popover obrazu otwiera się pod załącznikiem, gdy nad nim brakuje miejsca, a pod
nim jest go więcej. Przy ograniczonej wysokości skaluje całą miniaturę z
zachowaniem proporcji. Długą nazwę skraca w podglądzie, a kliknięcie załącznika
otwiera obraz z pełną nazwą w `Lightbox`. Po błędzie ładowania panel pozwala
przewinąć dłuższy komunikat do przycisku Retry.

Podgląd obrazu pobiera odpowiedź BFF przed utworzeniem adresu Blob dla `<img>`.
Odmowa HTTP pokazuje komunikat JSON i Retry zamiast uszkodzonego obrazu; tekst
korzysta z tej samej obsługi błędu. BFF loguje kod RPC, wariant i oczyszczony
powód, bez zawartości pliku. Błędy nie są cache'owane. Po powrocie połączenia
lub domu pliku otwarty podgląd ponawia odczyt. Szczegóły zgodności starszych
domów: [linked-computers.md](linked-computers.md#podglądy-załączników).

#### Galerie obrazów agenta

Item `image_gallery` zawiera wyłącznie manifest trwałych załączników: identyfikatory,
wymiary, alt, podpisy i opcjonalne pary `before`/`after`. Web pokazuje go poza zwiniętą
aktywnością tury, pod odpowiedzią. Galeria ma dwie kolumny na telefonie i trzy na
większym ekranie, początkowo najwyżej sześć miniatur oraz „Show all N”. Stała proporcja
ramki i miejsce na podpis zapobiegają skokom podczas dekodowania.

Wspólny obserwator widoczności włącza pobieranie miniatur dopiero w viewportcie;
wyjście z widoku przerywa transfer i zwalnia object URL. Pełny obraz jest pobierany
wyłącznie po otwarciu lightboxa. Lightbox zachowuje klawiaturę, zoom, zamykanie
Escape i pobieranie; dodaje poprzedni/następny obraz, licznik, opis oraz wybór
Before/After dla pary. Błąd obrazu ma własne „Retry”, a reconnect ponawia odczyt.
Wszystkie odczyty korzystają z istniejącego owner-scoped API załączników, również
dla kwalifikowanych identyfikatorów połączonego komputera; nie czytają workspace.

W `agent_message` zapisane lokalne obrazy Markdown korzystają z tego samego
lightboxa i API. Manifest `images` przypina załącznik do href i zakresu tokenu
w niezmienionym tekście. Ramka 16:9 rezerwuje miejsce przed pobraniem miniatury;
błąd importu pozostawia klikalny plik i komunikat odzyskiwania. Zdalne URL
są wyłącznie linkami, bez automatycznego żądania do zewnętrznego hosta.

#### Ikony witryn w wiadomościach

W webie i Desktopie linki w treści Markdown wiadomości oraz odnośniki typu
`web` pod wiadomościami botów domyślnie pokazują ikonę witryny. Wybór
**Off** w **Settings → Appearance → Interface → Website icons in messages**
wyłącza pobieranie na tym urządzeniu. Linki pozostają aktywne. Podglądy plików
Markdown nie pobierają ikon.

Przeglądarka pobiera ikonę z `GET /api/link-icon/:domain` w Canopy.
Z linku HTTP lub HTTPS klient wybiera tylko domenę rejestrowalną według listy
ICANN, np. `example.co.uk` dla `docs.example.co.uk`. Pomija adresy IP,
nazwy lokalne, domeny `.onion` i `.arpa`, a także adresy z danymi logowania
lub niestandardowym portem. BFF ponownie sprawdza domenę i wymaga nagłówków
`Sec-Fetch-Site: same-origin` oraz `Sec-Fetch-Dest: image`.

BFF pyta wyłącznie usługę Google pod `https://t3.gstatic.com/faviconV2`.
Google widzi domenę główną i publiczny adres IP serwera Canopy (w Desktopie
zwykle adres użytkownika). BFF pomija subdomenę, ścieżkę, parametry i fragment
linku. Nie odwiedza strony z wiadomości, nie przekazuje ciasteczek ani nagłówków
klienta i nie podąża za przekierowaniami.

BFF przyjmuje wyłącznie statyczny PNG do 16 KiB i 64 × 64 px. Sprawdza typ,
sygnaturę, strukturę i sumy kontrolne pliku. Limit czasu wynosi 3,5 s.
Proces łączy równoległe zapytania o tę samą domenę i przechowuje do 256 wyników
w pamięci (ikona przez 24 godziny, brak ikony przez 5 minut). Do Google wysyła
maksymalnie 12 zapytań jednocześnie i 60 na minutę. Przy błędzie, braku wymaganych
nagłówków lub przekroczeniu limitu w miejscu ikony pozostaje symbol globu.

#### Visuals

`GetVisual(thread_id, visual_id, version)` (0 = najnowsza) zwraca manifest,
kanoniczny `spec_json` i listę wersji. Odczyt jest owner-scoped: wątek musi
należeć do użytkownika i być wątkiem visuala albo pokazywać go (fork).
Obcy lub nieistniejący visual daje `NotFound`. Kwalifikowane ID (`uuid~node`)
kieruje odczyt do domu wątku jak `GetThreadBlob`; niedostępny dom daje
„Available when <computer> is connected.”.

Web/desktop (`apps/web/src/lib/features/visuals`): item `visual` stoi pod odpowiedzią
poza zwiniętą pracą tury (`reply-items.ts`). Spec jest pobierany przez BFF
`/api/threads/:id/visuals/:visualId?version=N` dopiero po wejściu w viewport i przy
wolnym slocie; cache LRU 16 wpisów / 2 MiB. Najwyżej 2 aktywne ramki (1 na wąskim
ekranie); kolejne pokazują opis i „Open visual”, który przejmuje najstarszy slot bez
fokusu. Wyjście z viewportu wysyła `visibility: false` od razu i usuwa ramkę po 5 s;
ukryta karta usuwa ją od razu. Ostatnia wysokość pozostaje zarezerwowana.
Kompilator i kit są ładowane leniwie (`@canopy/domain/visual-compiler`).

`frame-host.ts` tworzy `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer"
allow="">` przez `srcdoc` z nonce i instancją per montaż, przekazuje jeden
`MessagePort` po `load` i dalej czyta tylko sparsowane komunikaty z limitem 10/s
(wysokość 4/s, jedna zmiana na klatkę, 160–720 px). Motyw (Appearance, light/dark,
Interface size) i reduced motion trafiają do ramki przez port przy zmianie.
Stan kontrolek (`local_state`) jest walidowany względem spec i zapisywany tylko
w `localStorage` urządzenia (64 wpisy / 256 KiB) per wersja.

Escape w ramce przychodzi jako komunikat `escape` i zamyka pełny ekran; ramka nie
przekazuje innych klawiszy. Menu akcji jest na telefonie dolnym arkuszem (`sheet`),
więc nie wychodzi poza viewport, nawet gdy nagłówek visuala jest pod paskiem wątku.

Chrome hosta: tytuł, „Version N”, „Open full screen” (dialog z tą samą ramką),
menu „Download HTML” (BFF `?download` kompiluje eksport z CSP, plik
`text/plain` + `attachment` + `nosniff`), „Copy spec”, „Cite visual” (cytat
tekstowy z tytułem, wersją, `visual:<id>@<wersja>` i opisem) oraz wybór wersji.
Nowa wersja zastępuje widok, chyba że ramka ma fokus: wtedy pasek „A new version
is available.” z „Reload”. Nieznana lub wycofana wersja kitu pokazuje
„Update Canopy to open this visual.”, błąd ramki „Couldn't open this visual.”
z „Retry”.

#### Załączniki w tekście

Status (2026-12-26, kod źródłowy). W webie i Desktopie nazwa załącznika w tekście
szkicu i wysłanej wiadomości mieści się w jednym wierszu. Przy krótkim rozszerzeniu,
np. `.png` lub `.xlsx`, Canopy skraca tylko część nazwy przed rozszerzeniem.
W szkicu i w nazwie dostępnej dla czytników ekranu pozostaje pełna nazwa pliku.
Na wąskim ekranie kompozytor zostawia też miejsce na kursor.

W kompozytorach web/desktop załączniki, wzmianki i cytaty można
przeciągnąć w obrębie bieżącego pola. Znacznik wskazuje miejsce wstawienia, a jedno
cofnięcie przywraca poprzednią pozycję. Przeniesienie zachowuje ten sam załącznik
i przelicza zakresy wzmianek oraz cytatów w szkicu.

Podczas przesyłania plików przycisk wysłania, kolejkowania lub zapisu wiadomości
jest nieaktywny. Postęp widać na plakietce pliku. Podpowiedź przy przycisku
pojawia się po najechaniu, fokusie z klawiatury lub dotknięciu.

**Podgląd plików.** Plakietki wiadomości wysłanych, kolejki i kompozytora otwierają
obrazy w `Lightbox` (powiększanie, nazwa, rozmiar, pobieranie), a pliki tekstowe w
dialogu z numerami wierszy na szerokim ekranie, zawijaniem, kopiowaniem i pobieraniem.
Markdown korzysta z tego samego `Markdown` co oś czasu; wybór „Rendered” / „Source”
zapisuje się w preferencjach urządzenia. W web/desktop dozwolony HTML wewnątrz Markdown
renderuje się jako bezpieczne drzewo elementów Svelte (nagłówki, formatowanie, listy,
tabele, `details`/`summary` i `align`), bez skryptów, stylów i handlerów zdarzeń.
Tabele Markdown i osadzone tabele HTML mają wspólną ramkę, wyróżnione nagłówki,
delikatne linie między wierszami i cyfry o równej szerokości. Przeglądarka dobiera
szerokości kolumn według naturalnych miejsc podziału tekstu. Na wąskim ekranie
odstępy w komórkach maleją. Jeśli kolumny nadal się nie mieszczą, można przewijać
poziomo samą tabelę.
Samodzielne pliki HTML pokazują źródło. Podgląd załącznika i obrazu osadzonego w Markdown
workspace'u wskazuje bezpośrednio odpowiedź HTTP. Przy otwarciu SVG w osobnej karcie nadal
obowiązują CSP `sandbox` i `nosniff`. Wariant `?image` odczytu pliku workspace'u sprawdza
typ, kompletność, rozmiar oraz wymiary rastra i ma `Cache-Control: private, no-store`.
Pobieranie załącznika udostępnia oryginalne bajty.

Mysz i fokus klawiatury pokazują kompaktowy `Popover` po 300 ms intencji. Panel
pozostaje otwarty po przejściu wskaźnika do niego; blur i Escape zamykają go.
Dotyk otwiera modal bez hovera. Miniatura zachowuje proporcje, tekst pokazuje kilka
pierwszych wierszy, Markdown krótki wyrenderowany fragment; nazwa i metadane są zawsze
dostępne. Podgląd nie zmienia wymiarów plakietki ani wiadomości.

Treść ładuje się dopiero po intencji lub otwarciu. `GetAttachmentRequest.preview`
(800), również przez BFF `?preview`, ogranicza odczyt bloba w SQL do 128 KiB;
`GetAttachmentResponse.truncated` (800) sygnalizuje niepełny wynik. UI ogranicza też
tekst do 2000 wierszy i jasno wskazuje limit z akcją pobrania całości. Dekoder UTF-8
zastępuje nieprawidłowe sekwencje; NUL i nadmiar bajtów sterujących wyłączają podgląd.
Cache sesji mieści 64 podglądy, współdzieli trwający odczyt i pozwala ponowić błędy.
Odczyt pozostaje owner-scoped; kwalifikowane id kieruje go do domu połączonego
komputera tą samą drogą co obrazy. Pobieranie całości nie korzysta z limitu podglądu.

Plik może stać w tekście wiadomości w miejscu, które wybrał użytkownik: wzmianka `MentionKind.ATTACHMENT` (8) w `SendMessage.mentions` / `CreateThread.initial_mentions` / `EditQueuedTurn.mentions`, `name` = id załącznika z `attachment_ids` tej wiadomości, znacznik `[nazwa]` (`[` jako wyzwalacz w `checkMentions`). Gateway sprawdza, że każdy umieszczony plik należy do tej wiadomości (więc do tego samego właściciela) i stoi w tekście raz, a `label` ustawia na zapisaną nazwę pliku, `source` na jego rodzaj (`image` | `file`, ikona plakietki). Do 100 takich wzmianek ponad limit 50 pozostałych.

- **Dla agenta:** pliki w kolejności w tekście, potem pozostałe; notatka: „Each [Attachment N: name] in the message marks where the user put that file.” i linie `- Attachment N: <ścieżka> (…)`; w dostarczonym tekście `[nazwa]` zmienia się w `[Attachment N: nazwa]` (`numberAttachmentMarkers`, `packages/domain/src/mentions/attachments.ts`). Obrazy trafiają do harnessu za swoim znacznikiem ([protocol.md](protocol.md#załączniki-w-tekście)).
- **Dla UI:** `Turn.message_text` i `Turn.mentions` zostają takie, jak napisał użytkownik; `Turn.attachments` ma kolejność notatki. Fork, historia, wątki boczne i „Full text the agent received” korzystają z tych samych pól.
- **Edycja w kolejce.** Kompozytor przyjmuje nowe pliki przez menu „+”, wklejenie lub upuszczenie. Usunięcie plakietki usuwa plik z wiadomości przy zapisie. Gdy lista plików się zmienia, web wysyła wszystkie wybrane identyfikatory i `attachments_complete = true`. Wzmianki i cytaty idą z zakresami z edytora. Starszy klient może wysłać sam tekst, wtedy gateway odnajduje wcześniejsze wzmianki po znacznikach (`relocateMentions`).
- **Bez pozycji:** wiadomość (np. ze starszego klienta) ma notatkę bez numerów, jak dotąd.

### Edit from here

Strzałka cofnięcia w wierszu czasu własnej wiadomości otwiera kompaktowy popover
„Edit from here”. `PrepareThreadRewind` sprawdza punkt i podaje liczbę wiadomości,
pracę do zatrzymania oraz dostępność checkpointów plików. „Stop and edit” wymaga
świadomego potwierdzenia zatrzymania. Przy checkpointach użytkownik wybiera
„Conversation only” albo „Conversation and files” i może rozwinąć listę ścieżek.
Bez checkpointu potwierdzenie mówi „Files stay as they are.”.

BFF `POST /api/threads/[threadId]/rewind` obsługuje preview, rewind, read i restore.
Mutacja zachowuje klucz idempotencji po utracie odpowiedzi; po otrzymaniu ID
operacji klient czyta `GetThreadRewind`. Podczas operacji kompozytor jest zablokowany.
Udany wynik wstawia tekst, wzmianki, cytaty i nowe powiązania załączników do tego
samego kompozytora przez wspólne `snapshot/restore` szkiców. Inicjalizacja lokalnego
szkicu poprzedza odtworzenie wiadomości; późny montaż persystencji nie nadpisuje
tekstu ani cytatów z „Edit from here”. Dotychczasowy szkic zostaje w pamięci karty;
„Swap drafts” przełącza zachowane szkice. Aktywny szkic zapisuje się lokalnie i
dostaje nowy klucz wysyłki bez cofania rewizji gatewaya. Przycisk jest
nieaktywny podczas wysyłania, uploadu, błędu załącznika i operacji rewind; handler
sprawdza tę samą blokadę, aby odpowiedź wysłania nie usunęła podmienionego szkicu.
Ustawienia agenta
i uprawnień pozostają takie, jakie użytkownik wybrał w kompozytorze; zamiana szkiców
odtwarza ich jawne wybory. Przejście na kartę pliku lub modułu workspace publikuje
szkic po debounce, zachowując ten sam zamontowany kompozytor.

Tury z `rewind_id` oraz ich późne elementy są domyślnie schowane pod
„N messages rewound · Show”. Undo przywraca rozmowę przed następną turą,
pozostawiając pliki i zatrzymane zadania bez zmian. „Edit message” odzyskuje szkic
z trwałej operacji także po ponownym otwarciu wątku. Cytat ze schowanej historii
rozwija jej grupę przed przewinięciem. Gateway egzekwuje wszystkie ograniczenia;
szczegóły i zweryfikowane możliwości harnessów: [threads.md](threads.md).

### Wstrzymanie pracy po odmowie dostawcy

Gdy dostawca odrzuca żądanie ze względu na zasady korzystania z usługi,
`Turn.error_class` ma wartość `policy_rejection`. Wątek pozostaje w stanie `idle`.
Pole `Thread.policy_paused_turn_id` wskazuje turę ze statusem `failed`, przy której
Web i Desktop pokazują bursztynowy komunikat **Work paused**. Komunikat pozostaje
przy tej turze, nawet gdy w kolejce są raporty agentów albo próba rozpoczęcia
kolejnej tury się nie powiodła. Panele nad kompozytorem nadal pokazują
nieukończone zadania i aktywnych subagentów.

**Review request** rozwija ostatnią wiadomość użytkownika sprzed pauzy,
także gdy trafiła do agenta w trakcie tury. W razie potrzeby
klient pobiera starsze strony historii. Pomija raporty agentów, notatki platformy
i wiadomości czekające w kolejce. Podgląd nie zmienia szkicu i niczego nie wysyła.
Osobny przycisk z liczbą oczekujących raportów (np. **View 2 reports**) rozwija
nazwy nadawców i treść raportów (`message_text`) jako zwykły tekst do skopiowania.
**Show details** pokazuje oczyszczone szczegóły błędu dostawcy.

Podczas pauzy pusty kompozytor nie oferuje **Continue**. Użytkownik może wysłać
nową wiadomość także wtedy, gdy raporty czekają w kolejce. Po wyczyszczeniu pola
`policy_paused_turn_id` odmowa pozostaje w historii bez komunikatu o trwającej
pauzie. Przy takiej odmowie nie ma akcji **Retry**.

### Kolejka

Gdy worker na Windowsie zgłasza presję pamięci (`Worker.memory_pressure`),
kompozytor wskazuje jego komputer po nazwie i wyjaśnia, że nowe tury startują
automatycznie po zwolnieniu pamięci. Dalej przyjmuje wiadomości i
umożliwia zatrzymanie aktywnej tury. `Cancel start` wycofuje wskazaną wiadomość
użytkownika, jeśli jej polecenie nadal czeka na pierwszą wysyłkę. Jeśli polecenie
dotarło już do workera, aplikacja pokazuje konflikt i użytkownik może użyć Stop
po rozpoczęciu. Gateway podejmuje oczekujące polecenia po
odzyskaniu zapasu. [Ochrona pamięci workera](process-governor.md#presja-pamięci-na-windowsie)

Status (2026-12-04, kod źródłowy). Web i Desktop zapisują stan zwinięcia kolejki
w pełnym kompozytorze osobno dla każdego wątku w lokalnych preferencjach widoku.
Nawigacja i ponowne uruchomienie klienta przywracają zapisany stan panelu. Klient
pamięta do 100 ostatnio zwiniętych kolejek. Domyślnie panel jest rozwinięty.

`Thread.turn_starting` (162) przenosi ten sam stan startu do overview i aktualizacji wątku. Tworzenie wątku ma etykietę „Starting”, a oczekiwanie na start tury „Queued”.
Podczas tworzenia wątku z pierwszą wiadomością flaga obejmuje też czas od gotowości sesji do zapisania `StartTurn` w outboxie. W tym czasie wątek pozostaje w sekcji Working.

`Turn.dispatched` (162) pochodzi z obecności komendy workera w stanie `pending`, `delivered` albo `completed` — z tego samego warunku, którym gateway chroni wystartowane tury przed zmianami kolejki. Tura `queued` z `dispatched = true` ma zarezerwowane miejsce na osi czasu i etykietę „Queued”. Worker może jeszcze czekać na koniec wcześniejszej tury. Wiadomość pozostaje poza panelem i licznikami kolejki oraz bez jej akcji. `running` nadal potwierdza worker. Gateway zapisuje wiadomość do gotowego, bezczynnego wątku i jej `StartTurn` w jednej transakcji, więc pierwszy snapshot, zdarzenie i odpowiedź pokazują ją już na osi czasu. Przy starcie głowy istniejącej kolejki publikuje zmianę tury przed dostarczeniem komendy. Steer z `status = queued` pozostaje w kolejce do wystartowania jego tury. Web nie dodaje lokalnego wiersza tury przed odpowiedzią gatewaya.

Panel nad kompozytorem pokazuje wyłącznie wiadomości użytkownika (`trigger = user`, puste `source_kind` i `source_thread_id`). Raporty szyny agentów, fallbacki steerów platformy, notatki zadań w tle i inne wyzwalacze platformowe są z niego wykluczone, także przy lokalnym przestawianiu kolejności. Nie wyglądają jak wiadomości użytkownika oczekujące na wysłanie. Reguły dostarczenia i wygaszania raportów: [agent-bus.md](agent-bus.md#asynchroniczność). API kolejki zachowuje możliwość przestawiania tur platformy przez innych klientów.

Steer przyjęty przez RPC (`accepted`) nadal czeka na potwierdzenie wejścia przez
`user_message.client_id`. Dopiero ten item dostaje „Steered into this turn”.
Dla lokalnego bota gateway uzupełnia `Steer.sender` z zapisanego powiązania
`turn_steers.bot_call_id`. Klient pokazuje nazwę bota i stosuje styl wiadomości
od agenta w trakcie dostarczania i w historii. Jeśli
tura skończy się bez niego, gateway publikuje `status = queued`, `queued_turn_id`
i `reason`, nawet bez osobnej odmowy workera. Istniejący panel kolejki pokazuje
powód, a po starcie wiadomość jest wejściem własnej tury. Nie pozostaje wiersz
„Accepted, joins at the agent's next step” przy zakończonej turze.

`VirtualRow` pobiera stan i geometrię wyjścia synchronicznie, a konfigurację przejścia
zwraca przez odroczoną funkcję. Svelte rejestruje dzięki temu całą grupę usuwanych
wierszy, zanim zakończy wyjścia o czasie zero. Bez tego jednoczesne zwinięcie pracy
i usunięcie dostarczonego steera mogło pozostawić oba elementy w DOM mimo poprawnego
stanu klienta; natychmiastowe wyjście nadal kończy się przed kolejnym malowaniem,
także przy ograniczonym ruchu.
Zniszczenie usuniętych wierszy przerywa również pobieranie leniwej treści;
pozostawiony nieaktywny wiersz mógł odczytywać jej propsy po otrzymaniu fragmentu
i generować ostrzeżenia Svelte `derived_inert`.

Wiadomości czekające za turą w toku (tury `queued`) użytkownik układa. Kolejność kolejki to `Turn.ordinal` (gateway startuje najniższą). Operacje działają tylko na turach `queued`, których gateway jeszcze nie wystartował (jego `StartTurn` nie jest w outboxie); taka tura, albo tura, która już wyszła z kolejki, daje `FailedPrecondition` z powodem („this message already started running”, „this message is no longer in the queue”). Każda zmiana idzie do wszystkich klientów jako `ThreadUpdate.turn`.

W webie i desktopie przeciąganie i skróty zmiany kolejności w wierszu są dostępne
od dwóch wiadomości. Panel zachowuje miejsce na uchwyt, aby tekst nie przesuwał
się przy dodaniu lub usunięciu drugiej wiadomości.

| Metoda | Co robi |
|---|---|
| `ReorderQueuedTurns` | `{thread_id, turn_ids}` → podane tury dostają, w tej kolejności, miejsca (`ordinal`), które zajmują razem; tury, których klient nie zna (przyszły w międzyczasie), zostają na swoich. Kolejność zmienia się wśród tur kolejki, więc wystartowane tury nie zmieniają miejsca na osi czasu. Także tury agentów i harmonogramów |
| `EditQueuedTurn` | Aktualizuje wiadomość o podanym `turn_id` i `expected_revision`. `text`, `mentions`, `quotes` i załączniki składają się jak w `SendMessage`. Flagi `mentions_complete`, `quotes_complete` i `attachments_complete` oznaczają pełne listy, także puste. Przy zmianie plików klient przesyła `attachment_ids`. Opcjonalne `model`, `effort`, `service_tier` i `permission_mode` zmieniają ustawienia tej tury. Pominięte pola zachowują poprzedni wybór. Zmiana rewizji lub start tury od otwarcia edycji daje `FailedPrecondition`; `/goal` daje `InvalidArgument`. |
| `DeleteQueuedTurn` | wiadomość użytkownika wychodzi z kolejki: `status = cancelled`, `Turn.withdrawn` (160) = `deleted`; oś czasu jej nie pokazuje |
| `RestoreQueuedTurn` | cofnięcie usunięcia: tura wraca do kolejki na swoje miejsce (idempotentne) |
| `SteerQueuedTurn` | wiadomość użytkownika (także z plikami, cytatami i wzmiankami; wejście takie, jakie dostałaby tura) idzie teraz do tury w toku: w jednej transakcji powstają steer (`Steer.from_turn_id` (160) = ta tura) i jego outbox, a tura wychodzi z kolejki (`withdrawn = steered`). Pliki trafiają do workera przed wywołaniem harnessu. Dalej jak steer z `SendMessage` (`pending` → `accepted` → `delivered`); gdy nie wejdzie, wraca ta sama tura na swoje miejsce w kolejce (`Steer.queued_turn_id = from_turn_id`), nie nowa na końcu. Bez tury w toku = `FailedPrecondition`, wiadomość zostaje w kolejce |
| `UserSettings.composer` (160) | `ComposerSettings.running_delivery`: co robi Enter, gdy trwa tura — `STEER` (domyślnie; Mod+Enter = kolejka) albo `QUEUE` (Enter = kolejka, Mod+Enter = steer) |

Odpowiedź `SteerQueuedTurn` potwierdza przyjęcie próby. Panel kolejki
stosuje aktualizacje tury i steera z `WatchThread`, więc opóźniona odpowiedź
na kliknięcie nie może ukryć opublikowanej już odmowy. Gdy wiadomość wraca
do kolejki, stan jest widoczny pod jej treścią. Steer korzysta z ustawień
aktywnej tury. Jeśli wiadomość wróci do kolejki, wystartuje z własnymi
ustawieniami, w tym z jawnie wybraną szybkością.

W web/desktop Settings → Threads → Conversation → Messages udostępnia „When the agent is working, send messages as”
z wyborem Steer / Queue. Web, desktop i mobile zapisują istniejące
`UserSettings.composer.running_delivery` w JSONB ustawień właściciela; nie potrzeba
nowego pola protokołu ani migracji. Brak wartości nadal oznacza Steer. Menu kolejki
zmienia tę samą preferencję. Dotyczy ona wiadomości użytkownika, bez wpływu na
raporty subagentów i szynę agentów.

Web używa jej dla głównego przycisku i skrótu wysyłania (domyślnie Enter), a skrót
alternatywny (domyślnie Ctrl+Enter / ⌘+Enter) oraz menu przycisku pozwalają wybrać
drugi tryb dla jednej wiadomości. Mobile pokazuje drugi tryb obok głównego przycisku
i udostępnia go także po przytrzymaniu głównego przycisku. Wiadomości z plikami
zawsze trafiają do kolejki. Gdy agent nie pracuje, wiadomość rozpoczyna nową turę.

Klient wybiera tryb z ustawień oglądającego użytkownika i wysyła jawne
`SendMessage.delivery`, również do kwalifikowanego id zdalnego wątku. Dom wątku nie
wybiera trybu z własnych ustawień, więc preferencja działa także z wcześniejszą
wersją gatewaya obsługującą steer/kolejkę. Starsze klienty zachowują swój dotychczasowy
sposób wyboru trybu; gateway nie zmienia semantyki ich wiadomości.

**Wyścig z głową kolejki.** Zmiany kolejki i start jej głowy blokują najpierw wiersz wątku, więc idą jedna po drugiej. Scheduler (`pump`) zapisuje `StartTurn` tylko wtedy, gdy tura nadal jest głową kolejki z rewizją, którą przeczytał (`QueueStore.whileHead`); inaczej czyta kolejkę od nowa. Wystartowana tura ma więc zawsze tekst i miejsce, które użytkownik widział jako ostatnie przyjęte, a zmiana tury, którą scheduler wziął pierwszy, kończy się czytelnym błędem.

### Role agentów

Web i desktop pokazują **Agent roles** w ustawieniach konkretnego projektu.
Domyślny przełącznik właściciela w **Settings → Threads → Sandbox and subagents**
jest wyłączony. Projekt może dziedziczyć wybór właściciela
albo mieć własne ustawienie, również przeciwne do globalnego. Po wyłączeniu ról
`@` nadal wyszukuje pliki, a agent może delegować zadania bez wskazywania roli.
Użytkownik może dodawać i edytować role także wtedy, gdy projekt nie ma jeszcze
workspace’u lub jego workery są offline. Zapisana rola jest dostępna w każdym
workspace projektu. Import przyjmuje również pliki Markdown z katalogu `agents/` pluginu.

`GetProjectAgentRoles`, `SaveProjectAgentRole` i `ImportProjectAgentRole`
przyjmują identyfikator projektu. Gateway obsługuje również wcześniejsze żądania
z identyfikatorem workspace’u lub wątku. Odczyt zwraca role oraz problemy
napotkane przy przenoszeniu wcześniejszych definicji. Listy wyboru pobierają
metadane ról, a edytor pobiera pełną definicję po jej identyfikatorze. Zapis wymaga aktualnej
rewizji edytowanej roli. Usunięcie przez `DeleteProjectAgentRole` również sprawdza
rewizję. Rozpoczęte już wątki zachowują przyjęte instrukcje. BFF udostępnia te operacje pod
`/api/agent-roles` i `/api/agent-roles/import`.

Rola wybrana obok modelu w **New thread** ustawia sposób pracy nowego
wątku. Szkic pamięta jej identyfikator. Wybranie pozycji w sugestiach `@`
wstawia do wiadomości wzmiankę typu `AGENT_ROLE`, z identyfikatorem w `name`.
Agent odczytuje ją jako wskazanie roli przy delegacji przez szynę.
[Format pliku i uruchamianie](agent-bus.md#role-projektu).

### Wzmianki

Status (2026-12-06, kod źródłowy). W webie i Desktopie kliknięcie wzmianki o wątku
w wysłanej wiadomości otwiera wskazany wątek w tym samym oknie. Link używa
identyfikatora zapisanego we wzmiance, więc działa także w starszych wiadomościach.

Status (2026-12-05, kod źródłowy). Lista skilli otwiera się w webie i Desktopie
także wtedy, gdy Codex nadal czeka na katalog pluginów lub aplikacji.
[Katalog Codexa](codex-adapter.md#wzmianki)

Zwinięty kompozytor wątku pokazuje po lewej ikony z licznikami załączników
i poszczególnych rodzajów wzmianek. Cytaty pozostają tokenami w pierwszej linii szkicu,
bez osobnego licznika. Pomija puste grupy; etykiety dostępności i tooltipy
podają rodzaj oraz liczbę. Załącznik liczy się raz, niezależnie od swojego chipu w tekście.
Podsumowanie mieści się w dotychczasowej wysokości pola, a pierwsza linia szkicu lub
placeholder skraca się w pozostałym miejscu. Kliknięcie rozwija pole i ustawia fokus
w edytorze. Rozwinięcie pozostaje nakładką nad osią czasu, ze stałą rezerwą zwiniętego pola.

Komendy, skille, pluginy, pliki, role agentów, inne wątki, zgłoszenia i pull requesty są wstawiane w tekst wiadomości jako chipy. Wyzwalacze w kompozytorze to `/` dla komend, `$` dla skilli i pluginów, `@` dla plików z checkoutu i ról agentów projektu oraz `#` dla wątków, zgłoszeń i pull requestów. Te same pozycje są w menu „+” obok „Attach files”.

Kompozytor łączy wyniki `SearchThreads` z `SearchIssues` dla wybranego wątku
lub workspace. Pole `include_pull_requests` włącza dodatkowe wyniki GitHub oznaczone
`pull_request`. Odpowiedź zawiera konto i system źródłowy, liczbę połączonych źródeł oraz
ostrzeżenia z kont, których nie udało się przeszukać. Szczegóły dostępu opisują
[konektory](connectors.md#zgłoszenia-w-kompozytorze-wątku).

Katalog zakresu (wątek albo workspace, dostawca, profil i folder) jest współdzielony przez kompozytory
karty lub parowania przez minutę. Pusty katalog jest pełnym wynikiem. Web i Desktop sprawdzają katalog
po otwarciu listy lub zmianie zakresu. Wpisywanie kolejnych liter filtruje wyświetlaną listę.
Po błędzie kompozytor zachowuje ostatni wynik dla tego zakresu, jeśli jest dostępny,
i pokazuje komunikat do zamknięcia listy. Ponowne otwarcie ponawia nieudany odczyt.
Gateway łączy równoczesne zapytania o ten sam niezbuforowany zakres w jedno zapytanie workera.
Wyszukiwania plików i wątków z tym samym tekstem są ponownie używane przez 8 s. Po ponownym otwarciu listy kompozytor na nowo sprawdza źródła zewnętrzne.

Podczas kompozycji IME edytor odczytuje model i wykrywa wyzwalacze przy każdym
`input`, lecz nie przeformatowuje DOM aż do końca kompozycji. `compositionend`
odczytuje tekst także bez kolejnego `input`; Enter w czasie kompozycji nie wysyła.
Na ekranach poniżej `40rem` lub z coarse pointer lista sugestii jest w przepływie
kompozytora, z limitem 40% wysokości `visualViewport`. Wybór przez `pointerup`
zachowuje fokus, a `pointercancel` i próg ruchu odróżniają przewijanie od wyboru.
Na desktopie lista otwiera się i wygasa przy krawędzi kompozytora. Podczas zamykania
zachowuje ostatnie wiersze i komunikat. W edytorze etykieta zwykłej wzmianki
może przejść do następnego wiersza na przykład po łączniku. Ikona trzyma się
początku nazwy, a usuwanie i przeciąganie nadal obejmuje całą wzmiankę.
Po `execCommand("insertHTML")` trzeba przywrócić chipowi `contenteditable="false"`,
ponieważ WebKit może usunąć ten atrybut i umożliwić edycję samej etykiety.

Boty używają tego samego edytora z osobnym źródłem: `@` dla botów właściciela i przyznanych konektorów.
`Mention.kind=BOT`, `name=bot_id`, znacznik `@label`; `SendBotMessage.mentions` i
`BotMessage.mentions` mają numer 450. Wątki workera odrzucają ten rodzaj. Composer botów
przyjmuje też obrazy jako `ATTACHMENT`; nie udostępnia skillsów ani katalogu plików workera. Szczegóły:
[bots.md](bots.md#wzmianki-i-cytaty-użytkownika).

Na ekranach poniżej `40rem` lub ze wskaźnikiem `coarse` sugestie są częścią powierzchni kompozytora, nad edytorem, z własnym przewijaniem i limitem wysokości 40% `visualViewport` (aktualizowanym przy zmianie klawiatury/viewportu). Desktop zachowuje popover nad kompozytorem. Każdy `input`, także `insertCompositionText` i `insertReplacementText`, aktualizuje model i sugestie; formatowanie DOM czeka na zatwierdzenie kompozycji. `compositionend` sam ponawia odczyt, a zwykły input i utrata fokusu zerują stan kompozycji. Lista zapobiega utracie fokusu przy `pointerdown`; wybór przez `pointerup` działa także w WebKit, który może pominąć późniejszy `click`. `pointercancel` lub ruch palca większy niż 8 px wyklucza wybór podczas przewijania.

**Kontrakt.** Wiadomość niesie tekst i listę `Mention` (`worker/v1`): `kind` (`COMMAND | SKILL | PLUGIN | FILE | THREAD | BOT | CONNECTOR | ATTACHMENT | ISSUE | AGENT_ROLE`), `name` (nazwa w harnessie; plik: ścieżka względem folderu wątku z `/`; wątek: id), `label` (to, co pokazuje chip), `[start, end)` w jednostkach UTF-16 tekstu (znacznik wzmianki: `/review`, `$transitions-dev`, `@docs/notatka.md`, `#Tytuł wątku`), `path` (skill: SKILL.md; plugin: `app://…` / `plugin://…`; plik: ścieżka absolutna na workerze, ustawia gateway), `source` (`built-in | user | project | plugin | system | admin | app | mcp | platform`), `is_dir`. Tekst bez wzmianek nadal czyta się jak zwykła wiadomość (np. dla starszych klientów).

| Pole / metoda (od 140) | Co robi |
|---|---|
| `SendMessage.mentions`, `CreateThread.initial_mentions` | wzmianki w tekście. Gateway sprawdza je (`checkMentions`, `packages/domain`: zakres w tekście, bez nakładania, znacznik zaczyna się wyzwalaczem, najwyżej jedna komenda i 50 wzmianek, plik bez `..` i ścieżek absolutnych, wątek: uuid **własnego** wątku, nie bieżącego), uzupełnia (`path` pliku, tytuł wątku jako `label`) i składa wejście tury dla dostawcy (niżej) |
| `Turn.mentions`, `Steer.mentions` | wzmianki w `message_text` / `text`: UI rysuje chipy w dymku. Item `user_message` w transkrypcie ma `UserMessage.mentions` (zakresy w jego tekście, razem z notatką platformy) |
| `SendMessageResponse.goal` | wiadomość z komendą platformy `/goal`: reszta tekstu to cel (`SetGoal set`), a wskazane zgłoszenie lub pull request wnosi do celu klucz, tytuł i URL; Codex bez tury, Claude z turą celu |
| `ListMentionCatalog` | `{scope, refresh}` → `MentionCatalog` (`entries`: kind, name, label, description, argument_hint, source, path, icon, aliases, plugin, color; `notes`: czego brakuje i dlaczego). Najpierw komendy platformy (`/goal`), potem katalog harnessu z workera. Pamięć: gateway 30 s, worker (Claude) 5 min albo do zmiany katalogów skilli/komend; `refresh` omija obie |
| `SearchFiles` | `{scope, query, limit}` → `FileSearchResult` (`matches`: path, is_dir, indices; `truncated`; `source`: git / walk). Wyszukiwanie na workerze, tylko w folderze wątku |
| `SearchIssues` | `{scope, query, limit, include_pull_requests}` → zgłoszenia i opcjonalnie pull requesty z repozytorium GitHub workspace’u oraz z kont konektorów dostępnych w tym zakresie, z kluczem, tytułem, URL i opisem |
| `SearchThreads` | `{query, exclude_thread_id, limit}` → wątki użytkownika po tytule (fuzzy), przy równym dopasowaniu najnowsza aktywność; bez workera |

`MentionScope`: istniejący wątek (`thread_id`) albo nowy (`workspace_id`, dostawca, profil, opcjonalnie `cwd`). Worker offline: `Unavailable` z nazwą workera, popup to pokazuje.

**Dostarczenie per dostawca** (`composeMessage`, `packages/domain/src/mentions`; zakresy przesunięte o notatkę):

| | Claude | Codex |
|---|---|---|
| komenda | Claude Code wykonuje `/nazwa` tylko na początku wejścia: chip z środka tekstu idzie na początek (`/review please …`), reszta się zamyka | brak komend z tekstu (komendy Codexa to funkcje jego TUI); tylko komendy platformy |
| skill | skill na początku wiadomości → `/nazwa` (Claude Code ładuje go jak komendę); pozostałe → notatka „use it with the Skill tool: …” | item `skill {name, path}` (Codex wstrzykuje SKILL.md) |
| plugin / aplikacja | notatka (Claude w wątkach platformy nie ładuje pluginów) | item `mention {name, path}` (`app://<id>`, `plugin://<nazwa>@<marketplace>`) |
| plik | `@ścieżka` zostaje w tekście (Claude Code sam dołącza treść) + notatka ze ścieżką absolutną | `@ścieżka` w tekście (jak wstawia ją kompozytor Codexa); obraz dodatkowo jako `localImage` |
| wątek | notatka z tytułem i `thread_id` | jak Claude |

Każda wzmianka ma też `text_element` w wejściu Codexa (zakres bajtów UTF-8 i znacznik). Notatka (bez pustych linii, za notatką załączników):

```text
[canopy] The user mentioned another thread; read it with get_thread / read_thread when you need it:
- "Plan sprintu" (thread_id: 0193…)

Zobacz #Plan sprintu
```

Wątek wspomniany przez użytkownika agent może czytać (`get_thread`, `read_thread`) także spoza swojego drzewa ([agent-bus.md](agent-bus.md#6-reguły-dostępu-i-limity)).

**Co oferuje każdy harness** (Codex 0.164.0, Claude Code przez SDK 0.3.316):

- Codex: `skills/list` dla folderu wątku: `repo` (`.agents/skills` repozytorium, w UI `project`), `user` (`$CODEX_HOME/skills` oraz `~/.agents/skills` właściciela urządzenia: Codex czyta je mimo izolowanego `CODEX_HOME`), `system` (wbudowane, z ikonami i nazwami wyświetlanymi); `plugin/list` (zainstalowane i włączone; w izolowanym domu brak), `app/list` (konektory konta, tylko gdy worker je włączył, `NativeToolsConfig.connectors`). Komend brak.
- Claude: `Query.supportedCommands()` procesu uruchomionego jak tura (folder wątku, faktyczny izolowany `CLAUDE_CONFIG_DIR`, `settingSources` project + local), bez promptu. Skillem jest wiersz odpowiadający folderowi `.claude/skills/<nazwa>/SKILL.md` projektu lub `skills/` katalogu konfiguracji, a także `canopy-environment:<nazwa>` z jawnie ładowanego lokalnego pluginu Canopy; reszta to komendy (wbudowane, `.claude/commands` projektu, MCP). Wbudowane komendy terminala, sesji i ustawień, które trzyma platforma (`model`, `effort`, `clear`, `config`, …), subagentów i harmonogramu (gdy wyłączone) oraz natywny `/goal` (zastępuje go `/goal` platformy) są pominięte. Pluginy urządzenia i prywatne `~/.claude/skills` pozostają poza izolowanym domem; skille projektu i zarządzane przez Canopy są widoczne.
  Osobisty skill z dołączonej kopii ustawień Claude ma w pickerze etykietę bez prefiksu `canopy-user:`. Pełna nazwa nadal identyfikuje skill przy wywołaniu.
- Antigravity: zarządzane skille z prywatnego katalogu instancji oraz skille bieżącego projektu. W wiadomości nazwa wybranego skilla wskazuje agentowi, którą definicję odczytać z dostępnych w sesji. [Katalog Antigravity](antigravity-adapter.md#konfiguracja-i-skille)

### Cytaty

Status: **zaimplementowane na `dev`** (2026-11-15), w tym cytaty z plików workspace'u
w web/desktop; dostępność w kanałach według [release.md](release.md).

`Quote` ma wspólny kontrakt w `quotes.proto` (dotychczasowe `ui.Quote` i numery pól
bez zmian). Boty przesyłają go przez `SendBotMessage.quotes` / `BotMessage.quotes`
(451), zapisują osobno od tekstu i używają tego samego składania cytatów w tekście.
`source_thread_id` cytatu z bota wskazuje jego rozmowę (id bota).

Użytkownik może cytować pytanie i własne wysłane wiadomości, a także odpowiedzi agenta,
rozumowanie, wejście i wynik narzędzia, wynik polecenia, kod oraz diff. Do każdego cytatu
może dodać komentarz. W [odpowiedziach na pytania](#pytania-nad-kompozytorem) treść
cytatu trafia do tekstu odpowiedzi. Poniższe pola dotyczą zwykłych wiadomości.

| Pole | Co robi |
|---|---|
| `Quote` | `text` (zaznaczony lub edytowany fragment, bez znaczników markdown, z podziałami linii), `comment` (opcjonalny), `source_item_id`, `source_thread_id` (item i jego wątek, także odziedziczona historia forka), `source_kind` (`agent_message` \| `reasoning` \| `command_output` \| `tool_call` \| `code` \| `diff` \| `file`, pusty = tekst), `language` (blok kodu z językiem). Opcjonalne `start` (7), `end` (8) wskazują zakres `[start,end)` znacznika cytatu w jednostkach UTF-16 tekstu wiadomości. `source_author` (9), `source_time` (10) to etykiety źródła dla UI, bez znaczenia dla autoryzacji |
| `SendMessage.quotes` (150) | cytaty wiadomości, do 20; tekst cytatu niepusty i do 20 000 znaków, komentarz do 4 000 (`QUOTE_LIMITS`, `packages/domain`). Wiadomość może mieć same cytaty. Działa z `delivery = STEER` (cytaty są w tekście, więc steer ich nie kolejkuje) |
| `Turn.quotes`, `Steer.quotes` (150) | cytaty wiadomości dla bańki użytkownika; `message_text` / `Steer.text` to sama treść użytkownika. Steer, który nie wszedł do tury, staje się turą z tymi samymi cytatami |

`CreateThread` nie ma cytatów: cytuje się w wątku, w którym jest źródło.

Gateway porządkuje cytaty po `start` i odrzuca niepełne zakresy, nakładanie się cytatów
lub wzmianek oraz zakresy poza tekstem. Wskazany wątek źródłowy musi należeć do
właściciela wiadomości. Referencja nie udostępnia cudzej historii. Tekst, metadane
źródła i zakresy wracają w snapshotach bez zmian.

`source_kind = file` oznacza migawkę zaznaczenia z podglądu/edytora pliku.
`source_thread_id` wskazuje jego wątek, `source_item_id` jest pusty, a `source_author`
przechowuje ścieżkę względną (do 4096 znaków zamiast limitu 200 dla autorów).
To metadane pochodzenia od klienta, bez dodatkowego dostępu do dysku lub autoryzacji.
Model otrzymuje etykietę `File path:` i fragment w bloku kodu, z językiem źródła
albo `text`; tekst źródłowy zachowuje wcięcia i białe znaki. Rendered przekazuje tekst
widoczny bez znaczników Markdown. `Jump to source` otwiera kartę pliku.
Wstawienie cytatu z karty wraca do rozmowy i używa istniejącego kursora szkicu.

Przeciąganie z drzewa `Files` nie dodaje kontraktu ani załącznika: web/desktop
wstawia zwykłą wzmiankę `Mention.kind = FILE` z nazwą względną, identyczną z wyborem
przez `@`. Lokalna sesja przeciągania jest związana z wątkiem; obca strona/wątek
nie może użyć jej jako wzmianki. Gateway nadal rozwiązuje ścieżkę i sprawdza zakres
jak dla każdej wzmianki. Szczegóły interakcji: [workspace.md](workspace.md#pliki-w-wiadomości).

**Cytaty w tekście.** Kompozytor przechowuje krótki znacznik `[“początek fragmentu…”]`
i zakres cytatu. Cite (przycisk, menu zaznaczenia lub skrót) oraz cytowanie z panelu PR
wstawiają znacznik przy zapamiętanym kursorze i od razu otwierają nad nim edytor
z fokusem w opcjonalnym komentarzu. Enter zapisuje komentarz, Shift+Enter dodaje
nową linię, a Mod+Enter zapisuje także z pola fragmentu. Escape, Cancel i kliknięcie
poza edytorem zachowują cytat bez niezapisanych zmian. Po zamknięciu kursor wraca
do kompozytora za cytat. Kliknięcie istniejącego znacznika otwiera ten sam edytor;
odtworzenie szkicu i wklejenie cytatów go nie otwierają. Na mobile „Quote passage”
otwiera arkusz edycji fragmentu i komentarza, a „Quote selection” wstawia
zaznaczony tekst bezpośrednio do szkicu ([mobile.md](mobile.md)).

Gateway zastępuje znacznik pełnym fragmentem dokładnie w tym miejscu,
przed przesunięciem zakresów wzmianek i numerowaniem załączników. Wszystkie harnessy
dostają ten sam czytelny format tekstowy; nie potrzeba rozszerzeń konkretnego dostawcy:

`Quote.pull_request` (11) dodaje źródło panelu PR (`source_kind = pull_request`):
id PR, rodzaj (`comment`, `review`, `review_comment`, `check`, `job`, `log`),
id zasobu oraz opis repozytorium, URL, pliku/linii i ograniczonego diffu.
Gateway rozwiązuje metadane w cache wybranego konta właściciela i jego bieżącej
rewizji dostępu. PR musi nadal być powiązany z docelowym wątkiem. Nie ma wywołań
GitHub przy wysyłaniu ani edycji kolejki. Brak źródła wymaga odświeżenia panelu
i ponownego dodania cytatu. Treść cytatu pozostaje edytowalna; metadane klienta
nie zastępują danych źródła. Model otrzymuje etykietę `Pull request … by @… on
owner/repo#N (path:line)` i do 8000 znaków kontekstu diffu z cache w tym samym
miejscu co token. Boty nie przyjmują źródeł PR.

```text
Sprawdź ten fragment:

[canopy citation 1]
> Dostępność i ruch: pełna obsługa.
[/canopy citation 1]

i porównaj go z kolejnym akapitem.
```

`EditQueuedTurnRequest.quotes` (6) i `quotes_complete` (7) zastępują pełną listę
cytatów, także pustą. Starszy edytor bez `quotes_complete` zachowuje cytaty, których
znaczniki nadal występują w nowym tekście w tej samej kolejności; usunięty znacznik
usuwa cytat. Zakresy są ponownie wyliczane i sprawdzane.

**Zgodność ze starszymi klientami.** Cytaty bez zakresów zachowują format notatki platformy przed treścią (`quotesNote`, `packages/domain/src/quotes`): po notatce załączników (jeśli są), oddzielone pustą linią, potem pusta linia i wiadomość. W obu formatach proza jest blockquote (każda linia z `> `), wynik polecenia, wywołanie narzędzia, kod i diff są blokiem kodu z płotkiem dłuższym niż najdłuższy ciąg backticków w tekście (język bloku kodu, `diff`, inaczej `text`). Komentarz po cytacie jako `Comment: …`:

````text
[canopy] The user quoted 2 passages of this conversation. Each quote is the exact text they selected, followed by their comment on it when they wrote one; their message comes after the quotes.

Quote 1, from your message:
> Dostępność i ruch: pełna obsługa.

Comment: Skróć to.

Quote 2, from command output:
```text
FAIL src/a.test.ts
```

Popraw oba miejsca.
````

Źródła cytatu (`your message`, `your reasoning`, `command output`, `a tool call`, `a code block`, `a diff`, `this conversation`) mówią agentowi, skąd fragment pochodzi; identyfikatory itemów zostają tylko dla UI (przejście do źródła).

## 3. Rdzeń gateway (`GatewayCore`)

- **Workery:**
  - przy połączeniu zapisuje stan i ponownie dostarcza outbox,
  - zdarzenia przechodzą przez `Ingest` (jedna transakcja na wątek), a potwierdzenie (`EventAck`) idzie po commicie,
  - zapisuje raport konfiguracji,
  - interakcje zapisuje i rozsyła, a ponownie wysłane i już rozstrzygnięte dostają zapisaną odpowiedź,
  - raporty celów (`goal_state`) aktualizuje w transakcji ingestu (`store/goals.ts`), a zmiany celu i itemów tła odświeżają `Thread` (status celu, liczba zadań w tle).
- **Outbox komend:** każda komenda najpierw trafia do `worker_commands`, potem do workera, jeśli jest online. Po ponownym połączeniu jest dostarczana jeszcze raz, a worker deduplikuje ją po `command_id`.
- **Planista tur:** startuje najstarszą tura `queued`, jeśli wątek jest gotowy (`provider_thread_id`), nic w nim nie biegnie i dla tej tury nie ma jeszcze komendy w outboxie. Uruchamia się po wiadomości, po `thread_ready` i po zakończeniu tury.
- **Wyniki komend:**
  - odrzucone utworzenie wątku → wątek `failed` z powodem (`status_detail`),
  - odrzucony start tury → tura `failed`.
- **Zmiany na żywo:** przez `Hub` (proces gateway). Przy wielu instancjach będzie to `LISTEN/NOTIFY` (docs/durability.md, 4.3).

## 4. Frontend (`apps/web`)

### Pamięć agentów i botów

W Settings → Memory użytkownik przegląda notatki zapisane w gatewayu. Lista
pobiera 20 wpisów przez `POST /api/memory` (opcjonalne `scope`, `projectId`,
`workerId`, `query` i `cursor` w ciele żądania). `GET /api/memory` obsługuje
starsze wersje klientów z parametrami `scope` i `cursor`. Gateway łączy warunki przed stronicowaniem
i zwraca kursor oparty na czasie aktualizacji i ID. Pierwsza strona prosi
o `filterOptions`, które zawiera projekty i workery właściciela z zapisanymi
notatkami, niezależnie od wybranych filtrów. Bez tego pola web i desktop
udostępniają filtr zakresu. Wiersze grupują się według dnia aktualizacji i
pokazują podgląd oraz opcjonalną datę utworzenia. W szczegółach użytkownik może
zmienić tytuł, treść, aliasy i przypięcie albo potwierdzić trwałe usunięcie.
`PUT` i `DELETE /api/memory/[noteId]` przekazują do gatewaya rewizję oglądanej
wersji. Po konflikcie edytor zachowuje wpisany tekst, aby użytkownik mógł
go skopiować przed ponownym wczytaniem listy. Desktop sprawdza dostępność
trzech metod pamięci na podłączonym gatewayu.

### Refleksja

Pole `note_review` w odpowiedzi `GetMemoryHabits` sygnalizuje obsługę
[przeglądu notatek](agent-memory.md#przegląd-wszystkich-notatek). Zawiera stan
i terminy przebiegu, liczbę notatek na początku oraz liczniki przejrzanych,
pominiętych i nieudanych. Opcjonalne `settings.review_notes` włącza przegląd
niezależnie od `settings.enabled` i wyboru projektów. Starszy klient, który
pomija to pole, zachowuje zgodę i nie może zmienić modelu aktywnego przeglądu.

Obecność `settings.review_thread_history` pozwala włączyć wykorzystanie
[historii wątków i subagentów](agent-memory.md#historia-wątków-i-subagentów).
Domyślna wartość to `false`. Wyłączenie `review_notes` zeruje tę zgodę.
Pole `thread_evidence` w sugestii zawiera autora, cytat, czas, tytuł i stan
archiwizacji. `thread_id`, `turn_id` oraz `item_id` wskazują wiadomość
do otwarcia. Dla wiadomości otwierającej turę `item_id` jest puste.

`note_suggestions` zwraca do 50 oczekujących propozycji właściciela z treścią
notatki, uzasadnieniem oraz ewentualną nową treścią i źródłem.
`POST /api/memory/habits/notes/[suggestionId]` przekazuje decyzję do
`ResolveMemoryNoteSuggestion`. Klient podaje rewizję notatki. Przy zatwierdzeniu
edycji wysyła treść, przy usunięciu osobne potwierdzenie `confirm_delete`.
Po konflikcie klient odświeża listę na żądanie użytkownika. Zmiana postępu
lub listy odświeża ten sam odczyt przez `memory_habits_changed`.

Status (2026-11-24): Habits we wspólnym rendererze web i desktop oraz w mobilnym
kliencie Connect łączy modele workerów według dostawcy, profilu i identyfikatora
modelu. Zapis obejmuje wybrane projekty, harmonogram, profil, model i effort.
Gateway dobiera dostępnego workera przy uruchomieniu. Potwierdza to przez
`automatic_worker_selection` w odpowiedzi `GetMemoryHabits`. Dla starszego
gatewaya klient wybiera workera z katalogiem roboczym w każdym wybranym
projekcie. Jeśli taki worker nie istnieje, klient wskazuje potrzebę aktualizacji
gatewaya.

`GET /api/memory/habits` pobiera ustawienia, katalog i sugestie przez
`GetMemoryHabits`. `PUT /api/memory/habits` przekazuje wersjonowane ustawienia
do `UpdateMemoryReflection`. `POST /api/memory/habits/[habitId]` przekazuje
decyzję z rewizjami do `ResolveMemoryHabit`. Ścieżki korzystają z autoryzacji
właściciela gatewaya. Starszy gateway może nadal obsługiwać same notatki.
Lokalny `WatchOverview` z opcją `watch_memory_habits` przekazuje
`memory_habits_changed` przy zmianie zestawu
sugestii do przeglądu lub ich rewizji. Klient odświeża wspólny odczyt
`GetMemoryHabits`. Zdarzenie przenosi jedynie informację o zmianie.
Gateway porównuje sugestie po zakończeniu analizy i rozstrzygnięciu oraz co
około 30 sekund w trakcie subskrypcji, żeby uwzględnić wygaśnięcie dowodów.
[Refleksja](agent-memory.md#refleksja)

### Licencje open source

Settings → Open-source licenses w web/desktop pobiera `/open-source-licenses.json`
z tego samego originu po otwarciu sekcji. To statyczny plik dystrybucji, także przy
połączeniu desktopu ze zdalnym gatewayem. Wyszukiwanie filtruje listę po nazwie,
wersji i oznaczeniu licencji. Nazwy plików i pełna treść licencji oraz plików notice
są renderowane jako zwykły tekst dopiero po rozwinięciu danego pakietu.

### Przyspieszenie aktualizacji workera

`GetUpdates` udostępnia administratorowi `WorkerUpdate.force_update_command_id`
dla oczekującej aktualizacji połączonego workera binarnego tego gatewaya.
Po potwierdzeniu klient wysyła do `ManageUpdates` akcję `force_worker`,
`worker_id`, zapamiętany `worker_update_command_id` i `confirm_restart=true`.
BFF używa istniejącego `POST /api/updates`. Gateway sprawdza oba połączenia,
właściciela, rolę, wersję, stan i id polecenia. Stara zgoda nie obejmuje kolejnej
próby. Flaga `force` w akcjach `worker` i `all` jest odrzucana.
Starszy gateway nie udostępnia tej akcji. Protokół `canopy.update.v1` pozostaje bez zmian.
[Update now](updates.md#update-now)

### Anulowanie aktualizacji Canopy

Status na gałęzi rozwojowej (2026-12-01). `GET /api/updates` przekazuje
`can_cancel_update_run` z `GetUpdates`. Web i Electron używają tego pola, by
pokazać **Cancel updates** podczas oczekiwania binarnego gatewaya.
`POST /api/updates` przekazuje akcję `canopy_cancel_update_run` i id bieżącego
przebiegu w `desktop_request_id` do `ManageUpdates`.
[Anulowanie aktualizacji](updates.md#anulowanie-aktualizacji)

### Notatki aplikacji

`GET /api/updates/whats-new` podaje publiczny, zwalidowany indeks
`releases/notes-v1.json` ze stałego adresu Pages. Nie przyjmuje parametrów,
nie wywołuje gatewaya i nie pobiera tokenów ani danych właściciela. Odpowiedź
ma publiczny cache 15 min; błędy 502 są bez cache i mają akcję Retry w UI.
Desktop czyta ten sam zasób przez ograniczony bridge main, bez zmiany CSP.
Lokalna historia i grupowanie: [updates.md](updates.md#whats-new-po-aktualizacji).

### Współdzielone odczyty

BFF utrzymuje jeden model odczytu dla uwierzytelnionego właściciela i celu gatewaya.
Wspólny `WatchOverview(includeSnapshot: true)` zasila w pamięci overview, indeks
wątków i ustawienia. Każdy SSE renderera otrzymuje od razu aktualny snapshot,
potem zmiany; reconnect BFF odbudowuje model ze świeżego snapshotu. Odczyt gotowego
wątku po id i wpisu cache to O(1); listowanie, klonowanie i kodowanie odpowiedzi
kosztuje O(rozmiar odpowiedzi). Zimny odczyt czeka na dane. Archiwum, starsza historia,
pliki i bloby pozostają stronicowane lub pobierane na żądanie.

BFF przyjmuje do 8 MiB protobuf na `mobileSnapshot` i `computerSnapshot`,
a na pojedynczą zmianę do 1 MiB. Przed pierwszym `mobileSnapshot` buforuje
do 64 zdarzeń o łącznym rozmiarze do 8 MiB, w tym do 1 MiB zmian poza migawkami.
Stosuje je po migawce lokalnej w kolejności odbioru. Gateway dla starszych klientów
powtarza po `computerSnapshot` wpisy workerów, projektów i wątków. BFF pomija
identyczne wpisy w tej kolejności do pierwszej różnicy. Kolejka każdego odbiorcy
w BFF mieści do 128 zdarzeń i 8 MiB. Po jej przepełnieniu ten odbiorca wznawia
strumień od świeżej migawki.

Gdy następna ramka przekroczyłaby limit kolejki odbiorcy overview (256 ramek lub 8 MiB), gateway próbuje
zwolnić miejsce wśród oczekujących podsumowań lokalnych wątków. Może pominąć
identyczne powtórzenie albo zachować nowszy `lastSeq` pracującego wątku, gdy pozostałe
pola są identyczne. Zachowuje kolejność zmian stanu, oczekujących interakcji,
powiadomień i usunięć. Gdy po usunięciu powtórek kolejka nadal przekracza limit,
strumień zwraca `DataLoss`, a klient wznawia go ze snapshotem. Historia wątku
ma osobny strumień z odtwarzaniem według pozycji w trwałym dzienniku.

Wczytane panele, listy PR, proxy, katalogi modeli, boty i aktualizacje dzielą cache
BFF i odczyt w toku. Zdarzenia unieważniają odpowiedni model, a BFF odświeża go
raz na serię zmian. Snapshot po zmianie headów (tylko starszy gateway bez
`WatchThreadHeads`) zachowuje wczytane projekcje i odświeża je w BFF; pełny reset prywatnych danych następuje po rzeczywistej przerwie
lub zmianie widoczności wątków. Nazwane zdarzenie SSE `read-model` niesie klucz, typ i pełny
protobuf JSON odpowiedzi; frontend stosuje je bez kolejnego HTTP ani cyklicznego
odpytywania panelu i list PR. Pełna projekcja zastępuje starszą odpowiedź w toku
bez końcowego odczytu. Zmiana celu gatewaya zamyka strumienie i czyści prywatny
stan przed zmianą tożsamości; wyniki poprzedniej sesji nie mogą go odtworzyć.
Wersja listy PR jest częścią odpowiedzi. Klucz strony pozostaje ten sam dla danego
wątku i offsetu, więc panel zachowuje ostatnią stronę do czasu nadejścia nowej odpowiedzi.
Sesja przechowuje uchwyty anulowania tylko dla odczytów w toku. Po zakończeniu
odczytu jego uchwyt znika, zarówno przy użyciu cache, jak i przy odczycie na żądanie.
Snapshot partnera usuwa prywatne projekcje wątków z tego domu i wątków o nieznanym domu
przed ponownym odczytem. Renderer stosuje reset z BFF raz, a projekcje wątków o potwierdzonym
innym domu pozostają w cache. Odłączenie komputera i rzeczywista przerwa strumienia gatewaya
czyszczą prywatne projekcje w BFF.
Cache BFF obejmuje do 64 modeli / 8 MiB zakodowanego JSON. Renderer zachowuje ostatnią
odpowiedź dla zbyt dużego lub wypartego wpisu. Przy zmianie danych BFF wysyła `read-model`
z `refresh: true`. Obserwowany wpis jest wtedy odczytywany raz na serię zmian, a pozostałe
odświeżają się przy kolejnym użyciu. Starszy renderer dostaje reset przy tej samej zmianie.
Po przepełnieniu rejestru wyparć BFF odświeża odpowiedni prefiks. Przy cofnięciu dostępu
reset usuwa zawartość, także dla wpisów wypartych lub objętych takim prefiksem.
SSE `overview-snapshot` zawiera snapshot i rewizję przerw upstream. Zmiana zestawu
headów nie zwiększa tej rewizji, więc nie unieważnia wszystkich pozostałych odczytów.
Po zwolnieniu subskrypcji SSE BFF przez 500 ms nadal odbiera dotychczasowy zestaw
headów. Przełączenie aktywnego wątku w tym czasie przy tym samym zestawie zachowuje
strumień gRPC. Przy zmianie zestawu BFF pobiera snapshot dla aktualnego wyboru.
Otwierający się SSE otrzymuje ostatnie kursory wątków nadal obecnych w indeksie właściciela.
Planowana zmiana headów lub aktywnego wątku zastępuje SSE bez pokazywania
`Reconnecting…`: ostatni status dostępności obowiązuje do snapshotu albo rzeczywistego
błędu. Zachowuje również `Gateway unavailable` podczas awarii; samo otwarcie nowego
strumienia nie potwierdza odzyskania połączenia. Brak snapshotu nadal podlega
dotychczasowemu limitowi 12 s i przechodzi w niedostępność.
Zerwanie gRPC zamyka subskrypcje SSE; frontend przechodzi przez zwykłe ponawianie.
Limity cache i pomiary: [client-performance.md](client-performance.md).

BFF przekazuje zdarzenia archiwizacji otwartym kartom. Przy nowej subskrypcji
zwraca wątki aktywne i metadane potrzebne do listy **Previous agents**.
Uwzględnia też relacje między komputerami, gdzie zdarzenie potomka może
dotrzeć przed zdarzeniem rodzica. Pełne archiwum pozostaje dostępne przez
stronicowane odczyty. Po przywróceniu rodzica gateway pobiera nagłówki
agentów nadal znajdujących się w archiwum jednym zapytaniem poza transakcją
zapisu. Zachowuje ich status i kolejność publikacji po rodzicu.
Po zdarzeniu archiwizacji następna pełna migawka unieważnia poprzednią
generację dogrzewania historii bez przechowywania identyfikatorów całego archiwum.

Projekty, workery, modele, ustawienia i podobne katalogi zmieniają się tylko po znanych
zdarzeniach albo akcjach użytkownika. Klient czyta je raz, trzyma w pamięci sesji i
aktualizuje po zdarzeniu strumienia lub odpowiedzi własnej mutacji. `QueryCache`
(`@canopy/domain/shared-query`, web i mobile) opisuje te reguły:

- klucz nazywa jedno żądanie (np. `ListBots:archived`); konsumenci tego samego klucza dzielą
  wartość i żądanie w toku, a pusty wynik też jest wczytany;
- zdarzenie lub mutacja unieważnia klucz albo ustawia jego wartość; obserwowany klucz czyta
  ponownie raz na serię zdarzeń (40 ms), a zdarzenie w trakcie odczytu daje jeden odczyt końcowy;
- odświeżenie korzysta z funkcji pobierania jednego z otwartych widoków. Po zamknięciu ostatniego
  widoku wpis czeka na kolejny odczyt, nawet gdy odświeżenie było już zaplanowane;
- odczyt rozpoczęty przed ustawioną wartością jest starszy i zostaje odrzucony; po `forget`
  (unlink, usunięcie) i `dispose` (unpair, nowe parowanie) nic nie wraca do cache;
- nieudany odczyt zachowuje poprzednią wartość i błąd; nieobserwowane wpisy trzyma ograniczony LRU;
- snapshot po ponownej subskrypcji (przerwa w strumieniu) unieważnia wszystkie wpisy raz.

Raport stanu trasy, konta lub narzędzia pojedynczego workera aktualizuje jego wiersz.
Gateway okresowo sprawdza przy tym adresy Git origin workspace’ów i rozsyła wykryte
zmiany projektów. Podłączenie workera i zmiany jego konfiguracji nadal rozsyłają
pełny zestaw projektów, łącznie z dostępnymi katalogami scratch.

`OverviewInvalidation` (`@canopy/domain/shared-query-events`) mapuje zdarzenia na klucze:
`workerRecordsChanged`, `computer` i `computer_removed` → `ListWorkerRecords`;
`agentEnvironmentChanged` → `GetAgentEnvironment`; `models` → `ListModels`; nazwany
`linked_read_completed` → jego RPC. `worker` unieważnia bibliotekę środowiska tylko, gdy zmienia się
obecność, wersja lub stosowana konfiguracja; broadcast powtarzający niezmienione workery nic nie czyta.
Indeks rewizji PR pomija rewizje zerowe i usuwa wpisy skasowanych wątków.
Z archiwum zachowuje do 128 ostatnich niezerowych rewizji. Starsze wpisy
można ponownie zweryfikować po nadejściu kolejnego zdarzenia.
Odłączenie komputera czyści jego wpisy, a nowa migawka zastępuje je
rewizjami dostępnymi w bieżącym zakresie udostępniania.
Web trzyma jeden `QueryCache` na kartę (`lib/shared/queries.svelte.ts`): rekordy workerów
i środowisko agentów są współdzielone przez strony i pickery. **Skills** subskrybuje
`GetAgentEnvironment` przy renderowaniu, więc odczyt nie blokuje nawigacji do zakładek.
`OverviewState.resyncs` rośnie przy pierwszym snapshotcie
i rzeczywistej przerwie połączenia renderera lub BFF; zmiana zestawu headów tego
nie zwiększa. Zakończony odczyt partnera odświeża overview, ale nie ustawienia ani modele.

**Wypychane domeny.** Gateway sam wykrywa zmiany botów, konektorów i proxy (`core/owner-feeds.ts`),
dopóki ktoś obserwuje overview: co 2 s czyta zegar dziennika botów właściciela (`bot_view_clock`,
migracja 0091, O(1) w spoczynku), sygnaturę oczekujących kart oraz skróty kont konektorów i proxy.
Zmiany z harmonogramu, agentów, OAuth, synchronizacji konfiguracji i innych instancji gatewaya są więc
widoczne; zapis przez to API szturcha porównanie od razu (~100 ms). Wysyła `OverviewUpdate.bot` (824,
podsumowanie jak w ListBots, tylko zmienione boty), `bot_removed` (825), `connectors_changed` (826)
i `proxies_changed` (827). Po każdym otwarciu strumienia przychodzi `feeds` (828) z listą domen
wypychanych w całości; `bots` jest na niej tylko, gdy każdy osiągalny połączony komputer też je wypycha
(jego zmiany botów przychodzą z kwalifikowanymi id). Klient bez danej domeny w `feeds` (starszy gateway,
przerwany strumień) zachowuje zapasowe odpytywanie: lista botów co 15 s, Connectors co 30 s.
Wpis w dzienniku rozmowy powoduje porównanie podsumowania z poprzednio wysłanym.
Gateway pomija identyczne podsumowanie. Dla starszych klientów ponawia kartę oczekującej zgody,
gdy zapis rozmowy mógł ją zasłonić. Web/desktop zachowuje stan zgody i wykonania z pełnej listy
lub overview podczas stosowania częściowych odpowiedzi rozmowy i mutacji.
`proxy_accounts` (831) niesie konta upstream jednego proxy CLIProxyAPI po odczycie Management API
([proxies.md](proxies.md#konta-upstream-management-api-cliproxyapi)); klient podmienia je w
`ListProxies` bez ponownego odczytu listy.
Uwagi konfiguracji (`ConfigNotices`) i strona Computers dzielą jeden odczyt `GetComputers`,
odświeżany przez `computer`, `computer_removed` i `shared_config`, z jednym sprawdzeniem na minutę
na widocznej stronie; zaproszenie do parowania sprawdza się co 2 s, dopóki jest ważne. Network access
czyta się co 30 s na widocznej stronie, a lista urządzeń raz na minutę (parowanie i odwołanie
przychodzą zdarzeniami).

Uprawnienia i stan wykonania sprawdza zawsze gateway; cache służy tylko do wyświetlania.

**Oczekujące decyzje.** Treść pytania i opcje przewijają się razem.
Nagłówek, akcje i kompozytor odpowiedzi pozostają widoczne. Przycisk pod treścią wskazuje,
że niżej są dalsze opcje lub szczegóły, i przewija ten obszar. Przy pojedynczym pytaniu
nie ma Back ani Skip all. **Skip question** pomija odpowiedź, a **Dismiss request**
anuluje prośbę blokującą. Zwykła karta zgody pokazuje Allow, Deny i Allow for this session
pod szczegółami, a kompozytor na czas oczekiwania pokazuje przycisk Steer instead
otwierający zwarte pole wiadomości. Szkice, payloady odpowiedzi i semantyka grantów
sesyjnych pozostają bez zmian.
Dla `thread_shell` i `ssh_shell` w wątku i kolejce decyzji można wybrać tylko
**Allow once** lub **Deny**. Karta pokazuje polecenie oraz katalog roboczy,
jeśli worker go podał. Ostrzega, że wcześniejsze polecenia mogą wpłynąć na wykonanie kolejnego.
Przy `ssh_shell` nagłówek karty i wpis w historii wskazują SSH. Karta pokazuje
konto i serwer oraz informuje, że polecenie wykracza poza lokalny sandbox.
Przy otwarciu widoczny jest port i sposób uwierzytelnienia, a przy poleceniu
także nazwa maszyny zgłoszona przez serwer. Każda zgoda dotyczy jednej
czynności i wygasa najpóźniej po dwóch minutach. Właściciel odpowiada
w aplikacji połączonej bezpośrednio z gatewayem, który prowadzi wątek.
Przekazane żądanie z połączonego komputera nie potwierdza tożsamości
właściciela. W takim przypadku gateway odrzuca odpowiedź dotyczącą SSH.
O dostęp do aplikacji w tle na macOS i sterowanie oknem administratora na Windows
Canopy pyta w trybach `ASK` i `ACCEPT_EDITS`. Na Windows uwzględnia również
zgody na turę i wątek. W `FULL_AUTO` i `FULL_ACCESS` nie wyświetla pytania.
`READ_ONLY` blokuje te operacje.
Dla `agent-desktop · desktop_background` karta i historia pokazują czynność,
wyróżnioną nazwę aplikacji i rozpoznany typ kontrolki. Przy blokadzie karta
pyta **Allow one action while locked?**. Opis pomija techniczne identyfikatory
i wpisywaną wartość. W wątku i kolejce decyzji można wybrać tylko
**Allow once** lub **Deny**. Bez nazwy aplikacji lub opisu można tylko odmówić.
Dla `agent-desktop · desktop_request_elevated_input` karta pokazuje **Allow once**
i **Deny**. W [kolejce decyzji](execution.md#kolejka-decyzji-właściciela) to jedyne
opcje. W wątku, jeśli gateway przesyła `desktopInputScopes: true`, w grupie **All apps
on this computer** można też wybrać **Allow for this turn** lub **Always allow in
this thread**. Wybór trafia do `AnswerInteractionRequest.desktop_input_scope`
(`TURN` lub `THREAD`). Brak danych aplikacji pozwala tylko odmówić.
Historia rozróżnia ręczną decyzję, zgodę na turę lub wątek oraz decyzję
wynikającą z trybu uprawnień (**allowed automatically**).
Gdy czeka kilka zgód lub formularzy, widoczny jest licznik i jedno żądanie;
Previous i Next request pozwalają przejrzeć pozostałe bez rozstrzygania bieżącego.

**Kontekst kompozytora.** `ComposerContextRow` oddziela miejsce uruchomienia od uprawnień:
projekt i komputer zajmują pierwszą parę pól, workspace i gałąź drugą. Przy szerokości
kompozytora od 44 rem pary mieszczą się w jednym wierszu, z naturalną szerokością
kontrolek ograniczoną przez ich maksima i stałym małym odstępem; poniżej zajmują dwa wiersze siatki,
niezależnie od długości nazw. Uprawnienia pozostają po prawej, przy górnym wierszu.
Poniżej 34 rem etykieta workspace jest skrócona, a uprawnienia pokazują ikonę.
Pełne nazwy są dostępne w dymkach i menu; gałąź zachowuje końcówkę przy skracaniu.
Przełączenie workspace korzysta z tokenów `swap`/`pop`; zawinięte pary zachowują stałe pola.
Wskazówki i ostrzeżenia są ikonami obok odpowiednich kontrolek (projekt, worker,
workspace, załączniki), z pełnym opisem po najechaniu, fokusie lub tapnięciu.
Ostrzeżenia mają `role=status`, a dymki `aria-describedby`. Zablokowany Send ma
fokusowalny wrapper z konkretnym powodem blokady; Enter respektuje tę samą blokadę.
Lista refów zachowuje kolejność workera wewnątrz dwóch grup: lokalnej i zdalnej.
Nagłówki list zestawu mają nieprzezroczyste tło i przyklejają się do krawędzi obszaru
przewijania bez pionowego paddingu między wyszukiwaniem a nagłówkiem.

**Gęstość Settings.** `features/settings/density.css` definiuje na stopniach skali
([ui-scale.md](ui-scale.md)) tokeny ograniczone do `SettingsDialog`: tekst i etykiety 13 px na desktopie, 15 px na telefonie, opisy 13 px,
nagłówki sekcji 14 px i stron 18 px. Odstęp sekcji wynosi 20/24 px (desktop/telefon),
pionowy padding wiersza 8/10 px, kontrolki i cele kliknięcia co najmniej 32/44 px.
Pola tekstowe na telefonie zachowują 16 px, aby nie uruchamiać automatycznego zoomu.
Treść ma maksymalnie 1024 px, nawigacja 216 px. Na szerokich ekranach boczne menu
pokazuje etykiety sekcji z ikonami, które pomagają wzrokowo odnaleźć sekcję na liście.
Czytnik ekranu odczytuje nazwę linku z etykiety. Na wąskich ekranach sekcje wybiera
się z menu w nagłówku. `SettingsRow` układa tytuł i opis po
lewej, kontrolkę po prawej; na telefonie przechodzi na jedną kolumnę. `Field layout="row"`
zachowuje powiązania etykiety, opisu i błędu z kontrolką; w `settings-form` przechodzi
na dwie kolumny od szerokości 448 px. Wspólne `Fieldset`, `ChoiceCard` i kontrolki
zestawu dziedziczą skalę wyłącznie wewnątrz ustawień. Providers ma zakres nad zwartym
nagłówkiem, listę z wersją, pojedynczym statusem i przełącznikiem oraz definicję
w wierszach. Przełącznik w All workers włącza instancję na wszystkich workerach lub
usuwa wszystkie przypisania; zakres pojedynczego workera zmienia tylko jego przypisanie.

**Background tasks w panelu wątku.** `BackgroundTasksSection` pokazuje własne itemy `background_task`, także bez `turn_id`: najpierw działające, potem trzy ostatnio utworzone zakończone, w każdej grupie od najnowszych (`first_seq`). „Show N more” odsłania resztę. Każde zadanie zajmuje jeden wiersz: kropka statusu, skrócony tytuł, czas trwania i wiek zakończenia po prawej. Błąd i zatrzymanie mają też widoczną etykietę; pełny status jest w tooltipie i nazwie dostępnej. Kod wyjścia pojawia się tylko, gdy jest znany i niezerowy albo zadanie zawiodło. Ikona Stop ma stałe miejsce również po zakończeniu zadania. Wiersz, chip nad kompozytorem i „Open output” w itemie otwierają wspólny `BackgroundTaskDialog` (880 px na desktopie, pełny ekran telefonu). Współdzielony `ui/Terminal` jest ciemny w obu motywach: pasek okna zawiera krótki tytuł (opis harnessu albo program i argument po zdjęciu wrapperów powłoki), skrócone cwd, status z czasem i akcje Stop, Copy command, Copy output. Prompt z kolorowaniem Shiki zawija komendę do trzech wierszy; „Show full command” rozwija resztę we własnym obszarze. Przy kilku działających zadaniach chip najpierw pokazuje menu wyboru. Widoki używają tego samego stanu SSE co oś czasu; bez dodatkowego pollingu. Stop czeka na potwierdzenie workera, błąd pozwala ponowić.

Po zakończeniu zadania lista zachowuje liczbę już widocznych wierszy, żeby następne
sekcje nie przesuwały się w górę. Miejsce na wiek zakończenia jest zarezerwowane także
podczas pracy; zmiana wątku przywraca początkowy limit listy.

`ui/TerminalOutput` używa `LineReveal` i wirtualizacji wierszy o wysokości 20 px (widok + po 8 wierszy zapasu). Nowy output trzyma dół, przewinięcie w górę zwalnia pin; „Jump to latest”, End w obszarze wyjścia albo ręczny powrót na dół przypina ponownie. Esc zamyka natywny Dialog. Parser ANSI renderuje kolory SGR (16/256/truecolour) i podstawowe atrybuty tekstu; pozostałe sekwencje sterujące są usuwane. Copy output kopiuje cały dostępny strumień jako czysty tekst. Log przewija się poziomo wyłącznie we własnym obszarze, dialog nie przewija się poziomo. Oczekiwanie jest przygaszonym wierszem terminala; po zakończeniu pojawia się wiersz statusu wyjścia. Animacje korzystają z tokenów zestawu (`t-modal`, `t-pulse`, reduced motion).

`BackgroundTask` zawiera czasy startu i końca oraz opcjonalny kod wyjścia. Gdy ich brakuje, UI korzysta z czasów zdarzeń zachowanych przez `ThreadState` i kodu powiązanego `commandExecution`. Brakujący czas pozostaje opisany w szczegółach zadania, bez dodatkowego tekstu w kompaktowym wierszu. Cwd pochodzi z komendy albo wątku. `output_blob` nie ma obecnie API do odczytu outputu zadania: modal jawnie wskazuje, że wyświetla i kopiuje dostępny strumień.

**Kontrolki formularzy.** `Select` przyjmuje `options: readonly SelectOption[]` (`value`, `label`, opcjonalnie `description`, `icon`, `group`, `separator`, `disabled`), `bind:value` albo `value` + `onchange(value)`. Renderuje przycisk combobox z listboxem w `Popover`; `name` wysyła wartość przez ukryte pole. Strzałki, Home/End i typeahead zmieniają aktywną opcję; Enter/Space/Tab zatwierdzają, Escape anuluje. Fokus pozostaje na przycisku, a aktywna opcja jest wskazywana przez `aria-activedescendant`. Grupy mają nazwy dostępne, wybrana opcja ptaszek, opisy osobne `aria-describedby`. Na telefonach lista jest arkuszem. Dzieci `<option>` nie są już obsługiwane; wszystkie użycia zostały zmigrowane.

`Popover.maxHeight` nadpisuje limit wysokości zakotwiczonego panelu przez styl komponentu (bez konfliktu klas Tailwind). Picker daty używa większego limitu zależnego od dostępnego miejsca; mobilny arkusz zachowuje własny limit wysokości ekranu.

`FieldValidationPopover` pokazuje błąd obok pola, korzystając z `Popover` i jego
pozycjonowania oraz tokenów ruchu (również reduced motion). Snippet `field(props)`
przekazuje kotwicę, `aria-describedby` oraz obsługę fokusu i wskaźnika do kontrolki.
Komunikat jest ogłaszany przez stały `role="alert"`, także po zamknięciu panelu.
Panel otwiera się po zmianie błędu, fokusie, najechaniu lub dotknięciu pola; nie
przejmuje fokusu. Escape i kliknięcie poza zamykają go. Edytor Environment w Providers
waliduje nazwy podczas pisania; komunikat wskazuje Runtime, Connection lub inny
prefiks zamiast wyświetlać listę wszystkich zastrzeżonych nazw. `FieldError` zachowuje
dotychczasowe działanie w pozostałych formularzach.

`Input` pozostaje wspólnym publicznym API pól. Dla `number` używa wewnętrznego `NumberControl`: tekstowe pole `spinbutton`, własne −/+, min/max/step, strzałki i ograniczenie wartości przy zatwierdzeniu. Puste pole wiąże `null`, nieprawidłowy tekst `NaN`, aby walidacja wywołującego nie uznała go za pustą wartość. Dla `date`, `time`, `datetime-local` używa `DateTimeControl`: sformatowany lokalnie przycisk, `Calendar` z jednym przystankiem Tab i nawigacją po dniach/tygodniach/miesiącach, tekstowy czas HH:MM ze steperami, szybkie wybory i jawne Apply/Cancel. Dane zachowują format `YYYY-MM-DD`, `HH:MM`, `YYYY-MM-DDTHH:MM` bez `Z`. Nieistniejące godziny w luce DST są odrzucane; podwójna godzina jesienią oznacza wcześniejszy moment, zgodnie z dotychczasowym `Date`. `PickerTrigger` współdzieli wygląd i integrację `Field`, `StepperButtons` przyciski zmiany wartości, `ChoiceControl` rysowanie checkboxów/radio w `Input`, `Checkbox`, `Radio` i markdown. Wysoki kontrast (`forced-colors`) świadomie przywraca systemowy wygląd checkboxów/radio; zwykłe motywy używają własnej grafiki.

Kod wg funkcji (`#lib/features/*`), kod tylko serwerowy w katalogach `server/` (SvelteKit nie pozwala go zaimportować w przeglądarce).

| Ścieżka | Rola |
|---|---|
| `src/env.ts` | `GATEWAY_URL`, `GATEWAY_SERVICE_TOKEN` (`defineEnvVars`, odczyt przy starcie, nie przy buildzie) |
| `src/hooks.server.ts`, `features/settings/appearance-state.svelte.ts` | `init` wymaga tokenu usługi. `handle` wstawia do `<html>` schemat, dwie palety inline i szerokość czatu z walidowanego cookie klienta. Skrypt w `<head>` rozstrzyga System. Preferencje są lokalne, a ustawienia konta służą do jednorazowego importu przy braku zapisu. Geometria paneli jest odtwarzana z lokalnego zakresu gatewaya. |
| `lib/server/gateway.ts` | klient gRPC z tokenem; `call` używa wspólnego `gateway-errors.ts`: `InvalidArgument` → 400, `FailedPrecondition` → 409, `Internal` → 500 z oczyszczonym komunikatem gatewaya, transportowe `Unavailable` → 502 „Could not reach the gateway. Check that it is running, then retry.”, domenowe `Unavailable` → 503 z powodem, deadline → 504; pozostałe nieoczekiwane błędy → 500. Komunikaty nie ujawniają adresów URL, tokenów ani lokalnych przyczyn transportu. `attempt` dla akcji formularzy zamienia 4xx w `fail` (komunikat przy formularzu) |
| `lib/server/sse.ts`, `body.ts` | strumień gRPC → SSE: po krótkim sprawdzeniu gateway ramka `ready`, heartbeat co 10 s, przy błędzie ramka `failure`, a przy niedostępnym komputerze `away`; zerwanie połączenia z gatewayem bez `canopy-error-scope` (`canceled`, `unavailable`, `internal`, np. restart gatewaya) tylko zamyka odpowiedź, więc przeglądarka łączy się ponownie z backoffem bez zużywania budżetu napraw wątku; zwykłe wywołania gRPC mają deadline 3 s, strumienie bez limitu całkowitego czasu. Ścisłe dekodowanie JSON (nadmiarowe pola → 400): `readBody` (Effect Schema) i `readMessage` (wiadomość kontraktu w JSON protobuf) |
| `lib/shared/wire.ts`, `http.ts` | JSON protobuf (`toJson` / `fromJson`) między serwerem a przeglądarką: te same schematy po obu stronach; `requestJson` (wywołania BFF z przeglądarki, `HttpError` ze statusem, np. 409) |
| `lib/shared/ui` | prymitywy UI: `Button`, `ButtonLink`, `IconButton`, `Field` + `Input` / `Select` / `Textarea` / `Checkbox` (opcjonalny `aside` obok etykiety, np. znaczniki) / `Radio`, `Fieldset` (grupa kontrolek pod jedną etykietą, z opisem i błędem), `FieldError`, `SearchField` (pole wyszukiwania z lupą), `Badge`, `StatusBadge`, `StatusDot`, `ProjectAvatar`, `Alert`, `EmptyState`, `Dialog` (`size="lg"`: szerszy od `sm`), `Drawer`, `Disclosure` (`remember`: stan w pamięci UI wiersza), `CodeBlock`, `Skeleton`, `SettingsGroup` + `SettingsRow`; wygląd przełącznika segmentowego (`segmented.ts`); `virtual/VirtualFeed` (przewijany czat, opis niżej; `reveal(key)` przewija do wiersza i daje mu fokus) z `SizeIndex` (wysokości wierszy: zmierzone po kluczu, reszta ze średniej grupy, sumy prefiksowe) i `memory.ts` (stan UI wierszy, które lista odmontowała, np. rozwinięte szczegóły); ikony Tabler outline (`@canopy/ui/icons`, wspólna mapa nazw i geometria 24×24 dla web i mobile; stroke 2.25 daje 1.5 px przy rozmiarze 16 px; nazwy `IconName` pozostają stabilne, logotypy dostawców i konektorów są osobne; licencja i źródło: `packages/ui/THIRD_PARTY_NOTICES.md`); warstwa pływająca bez zależności (Popover API, `popover="manual"`, pozycjonowanie z flip/shift w `floating.ts`): `Popover` (zakotwiczony, Escape / klik poza / wyjście fokusu zamyka, fokus wraca do wyzwalacza, na telefonie opcjonalnie arkusz), `DropdownMenu` + `MenuItem` / `MenuCheckItem` / `MenuGroup` / `MenuSeparator` / `MenuSub` (wzorzec menu button: strzałki, Home/End, typeahead, submenu), `Combobox` (WAI-ARIA combobox: autouzupełnianie albo lista inline w pickerach, gotowy na wyszukiwanie po stronie serwera), `SearchPicker` (pigułka otwierająca listę z wyszukiwarką: `Popover` z `Combobox` inline, na telefonie arkusz, opcjonalny link w stopce) + `PickerRow` (opcja listy: znak, nazwa, linia pod nią, status, ptaszek), `TextLink` (link w tekście), `DialogActions` (przyciski dialogu), `ActionForm` (formularz akcji strony z `enhance`: `busy`, `submitted` — błąd strony należy do formularza, który wysłał — i `onsuccess`), `tooltip` (attachment: opóźnienie, od razu przy fokusie z klawiatury, długie przytrzymanie na ekranach dotykowych), `HoverCard` (hover / fokus, stuknięcie na dotyku), `Slider` (dyskretne, podpisane stopnie), `Kbd` + `hotkeys.ts` (`Mod` = ⌘ albo Ctrl), `PillButton` / `PillText` (pigułki kompozytora), `Toaster` + `toast()` (krótkie potwierdzenia, np. „Copied”, z rysowanym ptaszkiem), `GrowIn` (treść, która wrasta i znika wysokością), `ResizeSlot` (miejsce w rzędzie kontrolek płynnie zmieniające szerokość), `ResizeHandle` (uchwyt zmiany szerokości panelu, WAI-ARIA window splitter: przeciąganie myszą / piórem / palcem z pointer capture, jedna aktualizacja na klatkę; strzałki co 16 px, z Shift co 64 px, Home / End, Enter i dwuklik = szerokość domyślna, Escape anuluje; opcjonalnie zwinięcie przy przeciągnięciu poniżej połowy minimum; logika w `resize-handle.ts`), `SheetHandle` (uchwyt arkusza na telefonie: przeciągnięcie w dół zamyka), `Rule` (linia wypełniająca resztę rzędu za etykietą granicy); ruch: tokeny w `routes/layout.css` (wspólna skala: `--duration-*`, `--ease-*`, `--distance-*`, `--scale-*`, `--blur-*`; przy `prefers-reduced-motion` odległości, skale i rozmycie są zerowane, zostaje przezroczystość), przepisy w `motion.css` (klasy `t-*`: menu i popovery rosną od wyzwalacza, dialogi skalują się, arkusze i szuflada wjeżdżają, podpowiedzi, przesuwana pigułka przełącznika segmentowego, akordeon, toast, potrząśnięcie błędu, wejścia `t-swap` / `t-rise` / `t-reveal` / `t-stream`, puls szkieletów; wejście i wyjście warstwy górnej czystym CSS przez `@starting-style`), ich odpowiedniki dla Svelte w `motion.ts` (`expand`, `rise`, `swap`, `iconSwap`, `reorder`, `stagger`, `shake`, `resizeToContent`); otwieranie wolniejsze niż zamykanie, zawartość zamykanego `Popover` / `Dialog` zostaje (inert) do końca wyjścia; `markdown/` renderuje markdown agentów z tokenów `marked` komponentami Svelte (bez `{@html}`, linki tylko http(s)/mailto, obrazy jako linki); `CopyButton` (kopiuje tekst, ikona na chwilę zmienia się w ptaszek); `code/`: podświetlanie składni (`CodeFence` — blok kodu markdown z językiem i kopiowaniem, `CodeFrame` — wspólna rama bloku kodu z nagłówkiem, `LanguagePicker` — pigułka wyboru języka, `CodeLines`, `DiffLines`, `CodeTokens`; opis niżej) |
| `lib/shared/format.ts`, `clock.svelte.ts` | liczby, czasy, JSON; zegar etykiet względnych (tyka co 30 s) |
| `features/explore` | katalog i wyszukiwarka zadań, skróty z palety, pomoc na podstawie stanu instalacji, przewodnik po szkicu i wyniku. [Przebieg i prywatność](onboarding.md) |
| `features/navigation` | powłoka aplikacji: zwijana szyna nawigacji `NavRail` z widokami z `views.ts` (Threads, Bots, Connectors, Issues, Pull requests, Projects, Skills, Automations, Autoresearch z Mod+1…9 oraz Today i Explore Canopy bez numerów) i skrótami narzędzi `NavRailTools`; kropki stanu widoków z `view-status.ts` (oczekujące, nieprzeczytane, praca; `workingTreeCount` z `@canopy/domain/thread-activity`); wyłączony moduł zostaje w szynie przygaszony i prowadzi do Settings → General; `view-memory.svelte.ts`: aktywny widok z trasy, Settings zachowuje ostatni, powrót do ostatniej strony widoku w pamięci karty; `ShellView`: geometria (`--rail-width`, sidebar dla Threads, Bots, Projects, Issues i Pull requests, bez niego `SidebarToggle` znika, a Mod+B nic nie robi); `ViewSidebar` z `ThreadsSidebar` / `BotsSidebar` / `ProjectsSidebar` / `IssuesSidebar` / `PullRequestsSidebar`; skrzynka `SidebarThreads` (projekt, status, tytuł, worker; najpierw czekające na użytkownika, potem `last_activity_at` drzewa; boczne wątki użytkownika pod otwartym drzewem, forki oznaczone; bez wierszy subagentów); wyszukiwarka w sidebarze widoku, `TopBar`, szuflada poniżej `lg` z szyną i sidebarem widoku albo, dla widoku bez sidebara, z samą listą widoków z nazwami, bez rozszerzeń `navigation.sidebar`; wybór widoku z sidebarem zostawia ją otwartą na tę jedną nawigację i najwyżej jedno przywrócenie strony widoku zaraz po niej (`restoreViewPage`: `/bots` → ostatni bot); każda inna nawigacja, anulowanie, akcja w sidebarze lub zamknięcie szuflady kończą to zachowanie, a kliknięcie z modyfikatorem go nie zaczyna; zapytania wyszukiwarek Threads, Bots i Projects (`sidebar-search.svelte.ts`) przetrwają przełączanie widoków; `ModulePage`: strona widoku z treścią ustawień (pasek z breadcrumbem, opcjonalny rząd stron, przewijana treść w szerokości i gęstości Settings), `module-route.svelte.ts` (w `features/settings`) daje jej stronom `SettingsRoute` poza nakładką; Desktop: `SidebarColumn` / `SidebarLayout`, szerokość 220–560 px, najwyżej 45% okna bez szyny, Mod+B i `SidebarToggle`; kolumna animuje szerokość, panel zachowuje szerokość tekstu. `DevicePreferences.view.sidebarWidth` / `sidebarCollapsed` zapisują się lokalnie po 400 ms, osobno dla gatewaya |
| `features/commands` | paleta poleceń (Mod+K): `registry.ts` (`Command`, `CommandRegistry`: źródła poleceń dodawane przez funkcje i strony, warunki `when`, podmenu `children`), `contributeCommands` (`commands.svelte.ts`: polecenia strony na czas jej życia), `app-commands.ts` (polecenia całej aplikacji), `palette.ts` (co lista pokazuje dla zapytania, podmenu, ruch klawiszami), `fuzzy.ts` (dopasowanie rozmyte z podświetleniem), `CommandPalette` / `CommandRow`; wspólny wygląd dialogów w stylu palety: `palette-style.ts`, `PaletteOption` (opcja, która nie jest poleceniem), `PaletteFooter` (legenda klawiszy) |
| `features/overview` | stan workerów, projektów i wszystkich wątków (kontekst, SSE `api/overview/events`; start i każde ponowne połączenie: `GetOverview` + jedno `ListThreads` z pustym projektem, bo strumień niesie tylko zmiany; `subscribe` przekazuje pozostałe zmiany strumienia — ustawienia, harmonogramy — a `resyncs` mówi, że po przerwie trzeba je pobrać od nowa), karta workera w ustawieniach |
| `features/projects` | Add project (`add/`: dialog w stylu palety otwierany poleceniem „Add project” (z jego skrótem) i przyciskiem w widoku Projects, także przy wyłączonym Threads; wtedy Git URL, GitHub repository i Copy from… są wyłączone z wyjaśnieniem, bo gateway odrzuca klonowanie i kopiowanie plików bez Threads; kroki worker → źródło → URL → przeglądarka katalogów; `browse-path.ts`: wpisana ścieżka `~/GIT/pin` = katalog i filtr, `..` zwija się od razu; `directory-listing.svelte.ts`: katalogi workera przez trasowane `ListDirectory`, ostatnie żądanie wygrywa); gdzie biegnie nowy wątek: `placement.ts` (`defaultProject`: `?project=`, projekt twojego domyślnego workspace'u, projekt, w którym ostatnio zacząłeś wątek, pierwszy projekt na jakimś workerze, pierwszy projekt; `defaultWorkspace`: domyślny workspace — projektu nad twoim — jeśli należy do projektu, ostatnio użyty w projekcie, pierwszy na workerze online, pierwszy; „ostatnio użyty” wynika z twoich wątków głównych, nic nie jest zapisywane w przeglądarce), `ProjectPicker` (jeden wybór na wspólny origin między komputerami, jedno No project, alternatywne nazwy w szczegółach i wyszukiwaniu, link „Manage projects”), `WorkerPicker` (workery projektu ze wszystkich komputerów, dla No project wszystkie workery; grupy komputerów i rzeczywisty stan obecności; brak scratch workspace'u wyłącza wybór z wyjaśnieniem; link „Manage workers”). Widok Projects: `ProjectsSidebar`, `ProjectList` (wiersze sidebara albo strony, punkt `projects.listRow`), `ProjectDetail`, `project-list.ts` (`projectHref`, filtr wyszukiwania), akcje workspace'ów `server/workspace-actions.ts`. Workspace zachowuje oryginalny projekt domu; reguły tożsamości: [linked-computers.md](linked-computers.md#tożsamość-projektu-według-git-origin). |
| `features/threads` | `ThreadState` (snapshot + zdarzenia, `reduceItem`; komunikaty ze snapshotu, zużycie i czas tur z `ui.Turn`, odziedziczona historia forka osobno od własnych tur, tury startowane przez workera, aktywne i wstrzymane harmonogramy wątku), `timeline.ts` (granice tur, zagnieżdżenie po `parent_item_id`; niezmienione itemy zachowują swoje węzły), `feed.ts` (wiersze strony wątku: nagłówek zwiniętej historii forka, jej części i wiersze, linia „Forked from ‹źródło› · Turn N”, własna oś czasu, fold pracy na żywo, steery w drodze — tury w kolejce nie są wierszami osi czasu, pokazuje je panel kolejki; niezmienione wiersze zachowują tożsamość, więc delta przerysowuje jeden wiersz), `work-groups.ts` (domyślnie rozwinięte „Working for …” od startu, „Worked for …” po końcu; preferencje urządzenia w Settings → Threads → Turn activity; grupy narzędzi przeplatane postępem; wiadomości commentary w pracy, final_answer poza foldem; bez fazy wiadomość tymczasowo w slocie odpowiedzi, automatyczne zwinięcie dopiero na końcu), `WorkFold`, `WorkGroup`, `AnswerSlot` (stały wiersz odpowiedzi z przejściem wysokości), `WorkFolds` (preferencje i ręczny stan tury oraz grup w pamięci strony; ręczny wybór jest związany ze stanem segmentu i sekwencją odpowiedzi; rozwinięcie podczas pracy wygasa przy odpowiedzi lub końcu, a wybór po końcu przetrwa późne itemy; czytelnik kotwiczy nagłówek zamiast blokować zwinięcie; stan przetrwa wirtualizację; szczegóły: [timeline-folding.md](timeline-folding.md)), `@canopy/domain/turn-origin` (wspólne z mobile; skąd przyszło wejście tury: użytkownik, zadanie albo wiadomość od agenta, raport, pytanie wątku bocznego, harmonogram twój albo agenta; z `source_kind`, `source_thread_id`, `schedule_id`, `interaction_request_id`, nie z treści; notatka platformy `[canopy] …` do pierwszej pustej linii jest oddzielona od dostarczonej wiadomości, pełny tekst pod „Full text the agent received”), `TurnInput` (wejście tury z pochodzeniem i `hops`), `FeedRowView` (wiersz osi czasu; odziedziczona historia jako zwinięta „History from …” nad turami forka; przy łańcuchu forków części podpisane wątkiem z `from_thread_id`), widoki itemów (`components/items`), karty interakcji (zgoda, pytania, formularz MCP; przy `routed_to = parent` kto odpowiada), `ComposerBox` (pole wiadomości: okrągły przycisk wysyłania / zatrzymania, „pigułki” ustawień; `canSend = false` zostawia pole edytowalne, a wstrzymuje wysłanie — powód podaje `ComposerNotice` pod polem), kompozytor wątku z wyborem modelu i wysiłku na dostawcy i profilu wątku (wybór modelu, wysiłku i uprawnień na następną turę rozstrzyga według reguł opisanych w sekcji „Wybory następnej tury”), steer i kolejka: w trakcie tury Enter (przycisk „Steer”) wysyła wiadomość do tury w toku (`delivery = steer`), Mod+Enter albo menu przycisku (`SteerSendButton`) dodaje ją do kolejki — z włączonym queueing (`UserSettings.composer.running_delivery = QUEUE`) odwrotnie; steer w drodze (`pending`, `accepted`) jest wierszem na końcu osi czasu, dostarczony to item `user_message` z `client_id` = id steera w turze („Steered into this turn”, `isSteerMessage`), a ten, który nie wszedł, to tura w kolejce z powodem (znacznik w panelu kolejki); gdy tura skończyła się przed wysłaniem, kompozytor mówi, że wiadomość pójdzie jako następna tura. Zadania w tle: `BackgroundTaskView` (koniec wyjścia na żywo z rozwinięciem, Stop ze stanem oczekiwania), `BackgroundTasksChip` („N running in background” nad kompozytorem, podgląd wyjścia zadania), `ThreadWorkBadges` (cel i zadania w tle w pasku bocznym); zdarzenia zadania po turze (bez `turn_id`) zostawiają item w turze, w której powstał. Tury celu mają znacznik „Goal” (`Turn.goal_id`). `TurnEnd` (stopka tury: status, czas, model i wysiłek tury z `ui.Turn.model` / `effort` nazwami z katalogu, pełne id w podpowiedzi, tryb uprawnień tury z `ui.Turn.permission_mode` — „Full auto” bursztynowo z tarczą ostrzegawczą, tury sprzed zapisu trybu bez niego — zużycie), `PermissionPicker` (tryb uprawnień w stopce panelu modelu: w nowym wątku i wątku bocznym wybór szkicu — `features/drafts`, w trwałym magazynie urządzenia, przetrwa nawigację i restart, znika po utworzeniu wątku; bez wyboru domyślne z Settings → Threads albo tryb wątku głównego; w istniejącym wątku Codexa picker odczytuje i zmienia domyślne uprawnienia wątku przez `UpdateThread`; dla pozostałych dostawców wybór kompozytora idzie w `SendMessage.permission_mode`; dla bieżącej tury Claude na workerze z `claude_live_permissions_v1` pokazuje zastosowany tryb i zmienia go przez `UpdateTurnPermissions`; etykietę „Next turn” dla działającej tury opisuje sekcja „Wybory następnej tury”; „Full auto” bursztynowo z odznaką „No prompts”), `ThreadPermissionsDialog` („Permissions…” w menu akcji wątku: domyślny tryb wątku przez `UpdateThread`, od następnej tury; ostrzeżenie przy wyborze „Full auto”), `PermissionModeTitle`, `permissionLook` w `labels.ts` (ikona i kolory trybu, wspólne dla pigułki, panelu i stopki), worker pod polem z podglądem (`WorkerHoverCard`), menu akcji wątku (wątek boczny, harmonogram, „Model and effort…” — domyślne wątku przez `UpdateThread`, wysyłane tylko zmienione pola, w `ThreadModelDialog` — kopiowanie linku / katalogu / ID), `providers.ts` (dostawcy i profile dostępne na workerze), fork od tury (`fork.svelte.ts`, `fork-point.ts`, `ForkButton`: „Fork from here” w stopce zakończonej tury obok „Copy answer” — te same zasady pokazywania co Copy, na dotyku zawsze widoczny; spinner w przycisku do otwarcia nowego wątku, błąd jako toast; „Fork thread” w menu akcji i palecie od ostatniej zakończonej tury; BFF `POST /api/threads/[id]/fork { turnId }`), panel kontekstu wątku (komputer, pełna ścieżka, picker bieżącej gałęzi, kto odpowiada na zgody, harmonogramy wątku z wstrzymaniem, wznowieniem, anulowaniem i „Schedule a task”, źródło forka z numerem tury („Forked from … Turn N”), linia wątków; otwarty albo zwinięty według ustawień użytkownika), tworzenie wątków (`server/create-thread.ts`, wspólna akcja; dostawcę i profil sprawdza gateway; wątek boczny bierze projekt, workspace i dostawcę z rodzica przez `GetThread`) |
| `features/models` | `model-catalog.svelte.ts` (`ModelCatalogState`: katalog `ListModels` per worker; ziarno z loadu layoutu — brak katalogu nie psuje strony — potem `OverviewUpdate.models` ze strumienia, po przerwie `GET api/models`; `refresh(workerId, target?)` = `POST api/models`, czeka do 100 s, błąd, np. worker offline, w stopce pickera). `catalog.ts`: `ModelOption` (dostawca, profil, id modelu, nazwa i opis z katalogu, `resolved_model`, `is_default`, obsługiwane wysiłki, domyślny wysiłek, `detail` niepełnej listy) — interfejs, którym karmione są pickery; modele profilu z katalogu workera bez `hidden`; puste `efforts` = model bez wyboru wysiłku (pigułka wysiłku znika, nic nie jest zgadywane); pusty `default_effort` = „Default” (decyduje dostawca). Tylko profil bez zgłoszonego katalogu (worker, który go nigdy nie wysłał, np. offline albo starszy) dostaje listę zastępczą: domyślny profilu, model z domyślnych, aliasy CLI, modele z wątków i zastępcze wysiłki per dostawca. `findOption` (id albo `resolved_model`, pusty = `is_default`), `threadModelOptions` (modele dostawcy i profilu wątku + jego bieżący model, także spoza listy), `modelOption` (model spoza listy: co katalog o nim wie, także ukryty, inaczej własny bez wysiłków), `turnOverride` (co wiadomość wysyła dla swojej tury); `useThreadModels` w `model-catalog.svelte.ts` (opcje wątku na żywo, dla kompozytora i dialogu). `ModelPicker` + `ModelRow` (na telefonie arkusz: szyna Ulubione, potem jedna karta na instancję dostawcy (`ModelPickerRail`; karta ma znak dostawcy albo agenta ACP, kropkę koloru instancji i nazwę instancji w podpowiedzi, szyna przewija się przy wielu instancjach, Góra/Dół i Home/End przełączają karty); karta instancji pokazuje tylko jej modele i jej grupę „Legacy models”; w nowym wątku przy otwarciu aktywne są Ulubione, jeśli worker oferuje ulubione modele, inaczej karta instancji wybranego modelu; w istniejącym wątku aktywna jest karta instancji wybranego modelu; wyszukiwarka po nazwie, id, opisie i profilu grupuje wyniki według instancji; w Ulubionych wiersz pokazuje kropkę i nazwę instancji (`InstanceTag`), dla ACP i dla dostawcy z kilkoma instancjami; pigułka dopisuje wtedy nazwę instancji, np. `Claude Opus 5.5 · Proxy`; gwiazdka, ⌘1…⌘9 dla pierwszych ulubionych, Alt+Góra/Dół w polu wyszukiwania przełączają karty, Mod+Shift+F gwiazdkuje podświetlony, własny id modelu (instancji z bieżącej karty); stopka: niepełna lista z powodem, odświeżenie listy workera), `EffortPicker` (nazwa wysiłku, model otwierający picker, reset do domyślnego, suwak; bez wyboru pigułka pokazuje domyślny — wątku, jeśli model go przyjmuje, inaczej modelu, albo „Default”, a suwak pusty kciuk), `ModelControls` (w kompozytorze jeden panel, w dialogach ustawień osobne pigułki; odświeżanie katalogu workera), `ModelIdField` (id modelu z podpowiedziami z katalogów workerów, aliasów i wątków w ustawieniach), `favorites.ts` (ulubione w `UserSettings.model_favorites` przez `SettingsState`: od razu widoczne, błąd zapisu przywraca stan gateway; natywny profil zapisany jako `native`, bo pusty profil znaczy „dowolny”) |
| `features/goals` | cel harnessu w wątku: `goals.ts` (wygląd statusów, dozwolone akcje jak w gateway: pauza tylko aktywnego, wznowienie innego otwartego, budżet tokenów tylko Codex, iteracje jako tury Codexa albo oceny Claude, `goalPending`: „Starting… / Pausing… / Resuming…”, dopóki harness nie potwierdzi decyzji w `native_status`, `showsGoal`: pasek dla otwartego celu i dla osiągniętego po wczytaniu lokalnej listy ukrytych celów, jeśli nie ma go na liście), `GoalBar` (nad kompozytorem: status i skrót celu lub czas pracy, przy blokadzie lub limicie także przyczyna; po rozwinięciu pełna treść, werdykt i `GoalStats` w nagłówku albo pod treścią; pauza, wznowienie, usunięcie z potwierdzeniem i ukrycie osiągniętego celu), `GoalPopover` (ustawienie albo zastąpienie celu w popoverze na górnej krawędzi kompozytora, tej samej szerokości, na telefonie arkusz od dołu; cel jako dokończenie zdania „Done when…” z warunkami dodawanymi jednym kliknięciem, budżet tokenów tylko dla Codexa jako presety albo własna liczba, zdanie o tym, kiedy harness przestanie pracować; Escape i kliknięcie obok zamykają popover i zostawiają szkic do następnego otwarcia), `SetGoalPill` (pigułka „Goal” w kompozytorze, gdy nie ma otwartego celu; także „Set a goal…” w menu wątku) |
| `features/schedules` | harmonogramy: `ScheduleRow` pokazuje jedną linię wiadomości (odrębna jawna nazwa ma wiadomość poniżej), kompaktowy status i metadane: termin, rozwijany licznik uruchomień, skrócony link do wątku, nazwę komputera i ikonę autora z podpowiedzią. Nazwa będąca początkiem wiadomości nie powtarza jej. Strefa jest widoczna tylko przy różnicy względem urządzenia. Szczegóły zawierają pełną wiadomość, następny termin, ostatnią edycję i pięć ostatnich wystąpień z datami tylko na granicy dni; całe wiersze prowadzą do wątków, a tytuł powtarza się tylko przy innym celu. Web i mobilne Settings stosują tę samą prezentację nazw i terminów. `ScheduleActions`: edytuj, duplikuj (także zakończone i anulowane), wstrzymaj, wznów, anuluj z potwierdzeniem; `ScheduleDialog`: raz albo cyklicznie, strefa czasowa, koniec i zachowanie po przestoju. |
| `features/bots` | boty (agenci żyjący w gateway, nie na workerach) — na razie bez backendu, tylko komponenty prezentacyjne z lokalnym modelem widoku (`@canopy/domain/bot-chat`, wspólne z mobile: `BotView`, `ParticipantView`, `ConversationView` z `pinned` i `pinOrder`, `ChatMessageView`, `ChatEventView`, `QuestionView`, `LinkView`; bez typów proto, żeby przyszły kontrakt mapował się w jednym miejscu). Awatary-maskotki wyliczane z id bota (`mascot.ts`: kształt, kolor, oczy), `AvatarStack`, przypięte czaty jako duże awatary z gwiazdką na górze sekcji (`PinnedConversations`), wiersze `BotListItem` / `GroupListItem` (przypnij/odepnij, oznacz jako przeczytane: przycisk „…”, prawy klik, Shift+F10, długie przytrzymanie), `ConversationHeader` (bot, grupa, bot ⇄ bot), oś czatu (`layoutChat` z `@canopy/domain/bot-chat`, etykiety dat w `chat-timeline.ts`: linie dat, „New” przed pierwszą nieprzeczytaną, serie wiadomości z awatarem przy ostatniej i nazwą nadawcy w grupach), `ChatBubble` (markdown botów przez bezpieczny renderer), `ChatEventLine` (rutyny, wiadomości przekazane od innych botów), `QuestionCard` (opcje A/B…, wybór klawiszem litery), `LinkChip`, `MessageActions`, `BotComposer` (załączniki i mikrofon jako „coming soon”), `WatchBar` (czytanie rozmowy dwóch botów, „Close chat”). Menu akcji to `DropdownMenu` z zestawu (`ActionItems`: akcje jako dane; menu kontekstowe kotwiczy się przez `anchorOnly` z `Popover`, więc link zachowuje swoje kliknięcie), podpowiedzi to attachment `tooltip`. Przypięcia będą ustawieniem użytkownika w gateway (nie `localStorage`). W produkcji sekcja Bots pokazuje tylko uczciwy pusty stan (`BotsSectionEmpty`) |
| `features/profiles` | profile dostawców workera (Settings → Workers → worker): `profiles.ts` (stan formularza `ProfileDraft` → `SaveProviderProfileRequest`: sekret bez zmian nie wysyła wartości, klucz „keep / replace / clear”; podpowiedzi przy polach według wspólnych reguł zmiennych z `@canopy/domain`; `withReport`: dostępność na żywo z raportu workera w overview; `initialShown` / `newSince` dla wyboru modeli; wywołania BFF), `ProfileRow` (połączenie, endpoint, zmienne, wątki, status Ready / Pending / Unavailable / Off, menu: edycja, modele per dostawca, wyłącz, usuń), `ProfileDialog` (nazwa, połączenie jako karty `KindChoice`, agenci, endpoint i klucz, `EnvVarEditor` ze zmiennymi i przełącznikiem „Secret”, „Use this profile”; pierwszy błędny element dostaje fokus), `SecretValue` (sekret zapisany: „Set” + Replace / Clear; wpisywanie: pole hasła i „Keep current”), `DeleteProfileDialog` (używany profil: wyjaśnienie i „Turn off”), `ModelSelection` (pełny katalog z wyszukiwarką, All / None dla wyników wyszukiwania, licznik, znaczniki Default / New / Hidden by Codex, „Show new models”, zapis albo „Use the default list”) |
| `features/attachments` | `draft.svelte.ts` (`AttachmentDraft`: natychmiastowy upload przez XHR, limity, postęp i blokada wysłania), `DraftTray` (miniatury i chipy z postępem, błędami i usuwaniem), `MessageAttachments`, `AttachmentChip`, `FileChip` i `AttachmentChipList` (wspólne podglądy w wiadomościach i kolejce), `AttachmentPreview` (opóźniony popover oraz modal obrazu lub tekstu), `AttachmentContent` (Markdown albo numerowane źródło), `EditorAttachmentPreview` (obsługa chipów kompozytora), `AttachmentChipCard` (metadane pozostałych plików i nieudanych uploadów), `ZoomableImage` i `Lightbox` (obraz, powiększanie, podpis, pobieranie), `SeenImage` (obraz widziany przez agenta). `ComposerBox` obsługuje upuszczanie, wklejanie i wybór plików w menu „+”. |
| `features/mentions` | wzmianki w kompozytorze: `MentionEditor` (pole tekstowe na `contenteditable`: model = tekst + zakresy wzmianek, każda zmiana przez przeglądarkę — `insertText`, `insertHTML`, `insertLineBreak` — więc cofanie, IME, sprawdzanie pisowni i klawiatury telefonów działają natywnie; wklejanie zawsze jako czysty tekst, pliki do załączników; Backspace usuwa chip w całości; wyzwalacz na początku linii albo po spacji), `editor.ts` (DOM ↔ model, wykrywanie wyzwalacza, przycinanie z przesunięciem zakresów), `caret.ts` (zaznaczenie i kursor), `kinds.ts` (wygląd chipów: ikona rodzaju albo pluginu, kolor akcentu; rejestr elementów w linii `INLINE_RENDERERS`), `MentionList` (lista popupu: grupy, ikony, opisy, dopasowane litery), `sources.svelte.ts` (`MentionSources`: katalog raz na zakres i filtr fuzzy lokalnie, pliki i wątki szukane z opóźnieniem 120 ms, spóźnione odpowiedzi odrzucane), `ComposerPlusMenu` („+”: Attach files i wyzwalacze), `MentionChip` (chip w wysłanej wiadomości). Popup to `Popover` zakotwiczony na całym polu (nad nim, jego szerokość, `t-dropdown`), fokus zostaje w tekście (`aria-activedescendant`). Dlaczego nie biblioteka edytora: jedyną bogatą treścią są chipy, a ProseMirror/Lexical to 60–150 kB. Elementy blokowe szkicu (załączniki, później cytaty) są nad tekstem w `ComposerBox` (`elements`), a nowy rodzaj w linii to nowy element unii `InlineElement` z rendererem w `INLINE_RENDERERS`. Markdown na żywo (opis niżej): `markdown.ts` (reguły: kod inline, płoty), `inline-code.ts` (DOM kodu inline, wyciszone backticki), `code-blocks.ts` + `CodeBlockField` (blok kodu w polu) |
| `features/settings`, `features/workspaces` | ustawienia jako panel modalny nad aplikacją (wyszukiwarka w bocznej nawigacji filtruje sekcje po nazwach i słowach kluczowych oraz podświetla wpisane fragmenty słów w treści otwartej sekcji, również po przejściu do innej sekcji, z pominięciem osobnych dialogów; breadcrumb strony pod sekcją: projekt albo worker; `SettingsHeading`: tytuł strony pod sekcją z opisem i akcjami), podgląd schematów kolorów; wybór katalogu na workerze (`api/workers/[id]/directory`); `ProjectWorkers` + `ProjectWorkerRow` (sekcja „Workers” ustawień projektu: każdy worker ze statusem i katalogiem projektu albo „Add”; zmiana katalogu i usunięcie z workera), `WorkspaceDirectoryDialog` (dodanie projektu do workera albo zmiana katalogu: `DirectoryPicker`, wymaga workera online), `RemoveWorkspaceDialog` (usunięcie z workera z wyjaśnieniem, że istniejące wątki działają dalej) |
| `features/settings/SettingsOverlay`, `SettingsDialog`, `SettingsBreadcrumb`, `settings-overlay.svelte.ts`, `settings-route.ts` | ustawienia nad bieżącą stroną przez `beforeNavigate`, `preloadData` (klientowe loady) i `goto(url, { shallow: true, persistState: true })`; własny `+page.svelte` z `import.meta.glob`, URL/parametry/wynik akcji z `useSettingsRoute()`, odświeżenie przez `route.refresh("app:…")`. Strona pod spodem pozostaje zamontowana (szkic, scroll, SSE), jest `inert`; fokus wraca do wyzwalacza. Jedna pozycja historii: Wstecz, Escape, X lub tło zamyka dialog; Dalej go odtwarza. Akcje `enhance` odświeżają też dane nakładki. Przy wejściu wprost SPA pokazuje dialog, po czym odtwarza stronę spod niego (`page.state.settingsOver` albo `/`). Błąd danych 5xx ma ręczne i automatyczne ponawianie co 3 s. Po wykryciu nowej wersji pierwszeństwo ma pełna nawigacja. Zagnieżdżone layouty ustawień nie są obsługiwane w nakładce |
| `features/settings/settings-state.svelte.ts` | `SettingsState`: ustawienia konta z gateway, połączone w getterze `sidebar` z lokalnym filtrem i grupowaniem. `updateSidebar` zapisuje tylko `DevicePreferences`; `pinThread` / `pinBot` nadal zapisują konto. Wygląd początkowy z atrybutów powłoki, pełny stan z `GET api/settings` po pierwszym połączeniu i każdej przerwie; zmiany konta przez `OverviewUpdate.user_settings` / `project_settings` (nowsza wersja zastępuje). Zapis konta zastępuje sekcję z `expected_version`; zapisy idą po kolei, zmianę widać od razu i jest nakładana na stan gateway w chwili wysłania. 409: ponowne pobranie i nałożenie zmiany (raz), komunikat przy konflikcie tej sekcji; inny błąd: komunikat i stan z gateway |
| `features/settings/appearance.ts`, `thread-defaults.ts`, `ThreadDefaultsFields` | enumy wyglądu ↔ atrybuty `<html>` i tokeny pełnych palet Light / Dark ([appearance.md](appearance.md)); domyślne wartości nowego wątku: projekt nad użytkownikiem (agent — dostawca, profil, model — jako całość, workspace i uprawnienia osobno); wspólne pola dla Settings → Threads i ustawień projektu („Use my default”) |

W osobnym `EffortPicker` etykieta używa `SwapText` z `align="center"`:
stary i nowy tekst zajmują tę samą komórkę grida i zachowują wspólny środek,
również po usunięciu szerszego tekstu. Centrowanie nie używa `translate`;
`stepSwap` animuje tylko ruch pionowy, przezroczystość i rozmycie według tokenów.
Przy `prefers-reduced-motion` zamiana tekstu jest natychmiastowa. Pozostałe
użycia `SwapText` zachowują domyślne wyrównanie do początku wiersza.

#### Panel modelu w kompozytorze

Pigułka modelu otwiera wyszukiwarkę, poziomy pasek ulubionych i instancji
dostawców oraz przewijaną listę modeli. Wysokość panelu zależy od dostępnego miejsca
na ekranie i pozostaje stała niezależnie od liczby wyników. Wybór modelu pozostawia panel otwarty.
Pod listą widać podpisane stopnie rozumowania dla wybranego modelu oraz reset
do wartości domyślnej. Stopka mieści szybkość, jeśli model ją obsługuje, oraz
przycisk bieżącego trybu uprawnień. Otwiera on osobny widok trybów w tym samym
panelu, z opisem wybranego trybu i profilem sandboxa tam, gdzie jest dostępny.
Włączenie pełnego dostępu nadal wymaga potwierdzenia. Na wąskim ekranie
panel modelu otwiera się jako dolny arkusz.

Trasy:
- `/`: „What should we work on?”; projekt i workspace z `placement.ts`, domyślne projektu nad użytkownikiem, ręczny wybór wygrywa, `?project=` wstępnie wybiera projekt. `ProjectPicker` / `WorkerPicker` pokazują tylko właściwe powiązania. Model, profil dostawcy i wysiłek pochodzą z katalogu wybranego workera (ulubione pierwsze); niewybrany model pozostawia `CreateThread.model` puste. Projekt bez workera, worker offline lub brak agenta blokują wysłanie i wyjaśniają powód; pole pozostaje edytowalne. Bez projektów jest link do ustawień.
- `/threads/[id]`: klientowy `+page.ts` pobiera `GetThread` przez BFF (404 dla nieznanego); SSE daje snapshot i dalsze zmiany. Panel kontekstu pokazuje drzewo, cele i zadania. „New side thread” prowadzi do `/threads/[id]/new-side-thread`: kompozytor z modelem, wysiłkiem, uprawnieniami i domyślnie włączonym dziedziczeniem historii; kontekst miejsca jest tylko do odczytu. Akcja `?/createSideThread` na tej stronie pobiera rodzica przez `GetThread`, bierze z niego projekt, workspace, dostawcę i instancję oraz wywołuje wspólne `CreateThread`. [Szczegóły przepływu](threads.md#nowy-wątek-boczny-w-webie). `/settings/appearance` i `/settings/threads` edytują wygląd i domyślne nowych wątków; `/settings/schedules` pokazuje wszystkie harmonogramy, także zakończone, i pozwala je tworzyć, wstrzymywać, wznawiać i anulować.
- `/projects` i `/projects/[id]`: widok Projects szyny, dostępny niezależnie od modułu Threads. Od `lg` sidebar widoku (`ProjectsSidebar`) ma wyszukiwarkę, „Add project” i listę projektów wszystkich komputerów, a `/projects` prosi o wybór projektu; poniżej `lg` `/projects` sam pokazuje listę z tą samą wyszukiwarką (`sidebarQueries.projects`). `/projects/[id]` (`ProjectDetail` w `ModulePage`, breadcrumb Projects → projekt) zawiera powiązania z workerami i katalogami (`?/createWorkspace`, `?/updateWorkspace`, `?/removeWorkspace`), domyślne wątków projektu, role agentów, loginy i sekrety projektu (zakładka Logins and secrets) oraz szczegóły z archiwizacją, której potwierdzenie podaje liczbę głównych wątków projektu; „New thread” pojawia się tylko przy włączonym Threads. Kotwice `#workspaces`, `#roles` i `#secrets` ze starszych linków otwierają odpowiednie zakładki. `/settings/workers` i `/settings/workers/[id]` pokazują maszyny i linki do ich dostawców.
- `/connectors`, `/connectors/github`, `/connectors/mcp-server`: widok Connectors szyny. Wspólny layout (`ModulePage`) ma rząd stron `SegmentedLinks` (Accounts, GitHub, MCP server, ten ostatni tylko gdy gateway obsługuje jego metody) i jedną `SettingsRoute` stron widoku (`provideModuleRoute` z zakresem `/connectors`: `selectTopic` i `consumeQuery` zmieniają adres tylko wtedy, gdy otwarta jest strona tego widoku bez nakładki Settings nad nią). `/connectors` ładuje konta (`depends("app:connectors")`), przyjmuje `?add=github|custom` i `?connection=` (także zmieniony na już otwartej stronie; `slack-bot-authorized` przełącza na Messaging), a powrót OAuth z Desktopu odbiera przy montowaniu i po każdej nawigacji, także na już otwartą stronę.
- Przeniesione adresy Settings: `movedSettingsHref` (`settings-route.ts`) zamienia `/settings/projects…`, `/settings/connectors`, `/settings/github` i `/settings/mcp-server` na nowe adresy z tą samą podścieżką, zapytaniem i kotwicą, na podstawie `rendererDestinations` z `@canopy/ui/settings`. Korzystają z niego `settingsRedirect`, nakładka Settings (link tego samego originu, `goto` i płytki URL: `settingsOverlay.leave` najpierw zamyka wpis nakładki przez Wstecz, a potem otwiera widok jako nowy wpis, bo płytki wpis dzieli indeks nawigacji ze stroną pod spodem; dawny wpis nakładki z takim adresem, odtworzony przez Wstecz lub Dalej, `settingsOverlay.replaceEntry` zastępuje przez `location.replace` nowym adresem z tym samym zapytaniem i kotwicą: ładuje on aplikację od nowa (z ochroną `beforeunload` niezapisanych plików), zachowuje historię Dalej, a Wstecz ładuje prawdziwą treść poprzedniej strony), `AppShell` (wejście wprost, przed `moduleRedirect`) i zapamiętanie ostatniej strony Settings, które takich adresów nie zapisuje. Stare pliki tras zostają jako puste zaślepki. `GatewayCapabilities.supports` dopasowuje ścieżkę dokładnie albo najdłuższym prefiksem.
- `/issues`: widok Issues szyny, dostępny niezależnie od modułu Threads; `?home=&issue=` wybiera zgłoszenie. [Widok Issues](#widok-issues)
- `/pull-requests`: widok Pull requests szyny z listą w sidebarze. [Lista pull requestów projektów](#lista-pull-requestów-projektów). `/pull-requests/[id]` ma własny `TopBar` (przycisk menu poniżej `lg`, pasek tytułu macOS); `?thread=` nadal przekierowuje do panelu w wątku.
- `/settings/providers`: klientowy `+page.ts` pobiera instancje i pełne katalogi modeli; strona działa też w nakładce. Zakres All workers / worker, status i wersja CLI instancji, definicja (id, kolor, połączenie, runtime i zmienne), nadpisania workera, modele (filtry, ukrywanie, ulubione, własne id i tagi), logowanie, usuwanie. „Add” prowadzi przez Provider → Identity → Config (`pageSlide`). Na telefonie lista i szczegóły są osobnymi panelami.

  Claude ma wspólne `UserConfigurationFields` w tworzeniu, definicji i nadpisaniach workera.
  **Keep settings separate** zachowuje izolację. **Use local settings** korzysta z lokalnych
  ustawień i preferencji, zachowując prywatną historię rozmów. **Share settings and history** współdzieli
  pliki sesji z terminalowym Claude Code w katalogu źródłowym. Oba tryby mają osobne przełączniki
  globalnych instrukcji, osobistych skills i hooks; hooks pozostają domyślnie wyłączone.
  Preferencje przechodzą przez kontrolowaną nakładkę: lokalne ustawienia nie zastępują
  uwierzytelnienia, uprawnień ani narzędzi MCP Canopy. Formularz informuje, że hooki mogą
  zaakceptować wywołanie narzędzia bez pytania. Worker nie przygotowuje ani nie sprząta katalogu
  współdzielonego. Źródło konfiguracji jest niezależne od
  **Claude login folder** (`home_path`) oraz **Canopy data folder** (`shadow_home_path`). Puste
  `source_path` oznacza wykryty katalog konfiguracji Claude workera; `~/…` rozwija worker
  względem swojego katalogu użytkownika. Wybór lokalnej albo
  współdzielonej konfiguracji rozpoczyna od instrukcji i skills włączonych, hooks wyłączonych;
  stary brak konfiguracji oznacza tryb izolowany i wszystkie trzy opcje wyłączone.
  `InstanceRuntime.user_configuration` ustala definicję; obecne
  `InstanceOverrides[Input].user_configuration` zastępuje cały obiekt, a brak dziedziczy
  definicję (jawna opcja `Inherit definition`). Zapisy i odczyty zachowują tę obecność,
  także dla zdalnego workera z `inherited_runtime`. Pozostali dostawcy nie pokazują tych pól.
  `ReportedRuntimePaths` pokazuje tylko niepuste efektywne ścieżki zgłoszone przez workera
  w `ProviderProfile`: `login_home_path` (logowanie), `configuration_home_path` (konfiguracja),
  `session_home_path` (domyślny magazyn nowych sesji) i `private_home_path` (prywatny stan).
  Gateway przenosi te pola do owner-scoped `InstanceOnWorker`, także w statusie zdalnego
  workera; nie wylicza ich z definicji ani nadpisań. Wartości są tylko do odczytu,
  z zaznaczaniem i kopiowaniem; starszy worker bez pól nie pokazuje pustej sekcji.
  Informacja pod ścieżkami wyjaśnia, że istniejące wątki mogą zachować wcześniejszy
  katalog historii przypięty na workerze.
- `/settings/proxies`: połączenia owner-scoped, szyfrowany sekret (Set / Replace), mapowania harnessów i Test connection. Instancje wybierają `proxy_id`; Move to a proxy przenosi zapisane zmienne bez ujawniania sekretu. RPC i endpointy BFF: [proxies.md](proxies.md#api-i-weryfikacja).
- Galerie deweloperskie `/dev/tool-calls` i `/dev/updates` mają własny obszar przewijania wewnątrz powłoki.
- `/bots` pokazuje zapowiedź bez sztucznych danych; `/bots/[id]` daje 404. `/dev/bots` to galeria komponentów, a `/dev/long-thread` to syntetyczna długa historia; obie trasy działają wyłącznie w development, chronione `import.meta.env.DEV`.

`ModelPicker` pokazuje konkretną nazwę modelu bez opisu i etykiety połączenia; dopisuje nazwę instancji dla ACP i dla dostawcy z kilkoma instancjami (`ModelOption.sharedProvider`). Pole `legacy` katalogu przenosi starsze modele do zwijanej grupy „Legacy models” z licznikiem per instancja; wyszukiwanie i ulubione pokazują je bez zwijania. `Combobox` obsługuje takie grupy przez `groupExpanded` (brak wartości = zwykły nagłówek) i `ontogglegroup`; zwinięte opcje nie uczestniczą w nawigacji strzałkami. `ComboboxGroup` używa wspólnego `expand` i respektuje ograniczenie ruchu. Lista modeli w Settings → Providers pokazuje nazwę i id.

`features/bots/wizard` dostarcza prezentacyjne `CreateBotWizard` i `EditBotAppearance`: współdzielony podgląd maskotki, 14 gotowych kształtów, generowanie własnego konturu, kolory i własny picker HSV/HEX, walidację nazwy oraz istniejące pickery modelu/effortu. Instancje i modele przychodzą przez props, a zapis i generowanie przez asynchroniczne callbacki. [Kreator](bots-wizard.md)
- API (JSON): `GET api/overview`, `GET api/threads` (wszystkie wątki użytkownika), `POST api/threads/[id]/messages` (`{text, clientRequestId, model?, effort?, serviceTier?, permissionMode?, delivery?, providerSwitch?}`; `permissionMode` = klucz enuma, tylko ta tura: model i wysiłek tylko tej tury; `delivery` = `queue` (domyślnie) albo `steer`), `POST api/threads/[id]/goal` (`{action: set | pause | resume | clear, objective?, tokenBudget?}` → `SetGoal`), `POST api/threads/[id]/background-tasks/stop` (`{itemId}` → `StopBackgroundTask`), `POST api/threads/[id]/seen` (`{upToSeq}` dziesiętnie → `MarkThreadSeen`), `POST api/threads/[id]/settings` (`{model?, effort?, permissionMode?}` → `UpdateThread`: brak = bez zmian, pusty = domyślny profilu), `GET api/models?workerId=` (ostatnie katalogi), `POST api/models` (`{workerId}`: lista od nowa z workera, 503 gdy offline), `POST .../interrupt`, `POST api/interactions/[id]` (`{allow}` albo odpowiedzi), `GET api/workers/[id]/directory?path=`, `GET api/settings`, `PUT api/settings/user` (`UpdateUserSettingsRequest`), `PUT api/settings/projects/[id]` (`UpdateProjectSettingsRequest`; konflikt wersji → 409), `GET api/projects/[id]/secrets`, `PUT|DELETE api/projects/[id]/secrets/[name]` (sekrety projektu, [opis](#sekrety-projektu)), `GET api/schedules?threadId=&projectId=&includeFinished=true`, `POST api/schedules` (`CreateScheduleRequest`), `POST api/schedules/[id]/status` (`{status: active | paused | cancelled}`), `GET api/providers` (`ListProviderInstances`), `POST api/providers/{save,delete,workers,worker,models,refresh,login}` (odpowiednio `SaveProviderInstanceRequest`, `DeleteProviderInstanceRequest`, `SetInstanceWorkersRequest`, `SetInstanceWorkerRequest`, `SetInstanceModelsRequest`, `RefreshProvidersRequest`, `StartProviderLoginRequest`; nieaktualna wersja albo instancja w użyciu: 409), `GET api/models?unfiltered=1` (katalogi bez wyborów instancji),
- Wzmianki: `POST api/mentions/catalog`, `api/mentions/files`, `api/mentions/threads` (ciało: `ListMentionCatalogRequest`, `SearchFilesRequest`, `SearchThreadsRequest` w JSON protobuf; odczyty, POST tylko dlatego, że ciałem jest wiadomość kontraktu); `POST api/threads/[id]/messages` przyjmuje `mentions` (JSON protobuf `Mention`, najwyżej 50), formularz nowego wątku ukryte pole `mentions` (to samo jako JSON) obok `message`.
- Kolejka: `POST api/threads/[id]/queue` (`{turnIds}`, nowa kolejność), `POST api/threads/[id]/queue/[turnId]` (`{action: "edit", text, expectedRevision, mentions?}` | `{action: "delete" | "restore" | "steer"}`); wiadomość, która już ruszyła = 409 z powodem.
- Załączniki: `POST api/attachments` (surowe bajty w ciele, nazwa w `x-file-name` zakodowana URI, wymagany nagłówek `x-requested-with: canopy`, a `Origin`, jeśli jest, musi wskazywać ten host → `Attachment`), `GET api/attachments/[id]` (`?thumbnail`, `?download`, `?preview`, `?image`), `GET api/threads/[id]/blobs/[sha256]` (podgląd z transkryptu). Odpowiedzi z bajtami: `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cross-Origin-Resource-Policy: same-origin`, `Cache-Control: private, immutable`; inline PNG, JPEG, GIF i WebP oraz HEIC/HEIF i SVG przez `?image` na potrzeby podglądu. Pozostałe pliki mają `Content-Disposition: attachment` (SVG domyślnie jako `application/octet-stream`, tekst i HTML jako `text/plain`). `?preview` zwraca ograniczony prefiks do odczytu jako tekst. `POST api/threads/[id]/messages` przyjmuje `attachmentIds` (tekst może być pusty), formularz nowego wątku pola `attachmentId`.
- SSE: `api/overview/events`, `api/threads/[id]/events`. Overview po zerwaniu zaczyna od świeżego snapshotu. Karta otwiera jeden `api/overview/events` z bieżącym wyborem (`heads`, `active`) i trzyma go przez całą nawigację. Pierwsze zdarzenie `overview-subscription` niesie losowy identyfikator subskrypcji (UUID, wysyłany tylko tym strumieniem); zmiana wątku lub zestawu dogrzewania idzie jako `PUT api/overview/events/{id}` z `{ heads, active }` i aktualizuje dogrzewanie oraz head'y otwartego strumienia, bez ponownego połączenia, odtworzenia snapshotu i `feeds`. Identyfikator działa tylko w sesji BFF tego właściciela i celu gatewaya; nieznany albo zamknięty strumień daje 404, a następne połączenie otwiera się z bieżącym wyborem. Watch wątku otwiera nowy `EventSource` z ostatnim atomowym kursorem kopii klienta; gateway zwraca deltę albo pełny snapshot według reguł opisanych wyżej. W `api/threads/[id]/events` BFF łączy kolejne `item_delta` tego samego itemu i pola w jedno zdarzenie (`lib/server/coalesce.ts`): wychodzi, gdy fragment niesie koniec linii, po 200 ms, przed każdą inną zmianą i na końcu strumienia; kolejność i wynik reduktora są te same co dla pojedynczych delt, scalone zdarzenie ma `seq` ostatniej delty i puste `raw_json`.

`automationActivity`, `automationActivityFinished` i `automationActivityReset`
przechodzą tą samą ścieżką SSE tylko na żywo. Początek i koniec niosą
identyfikatory aktywności, tury i workera, narzędzie oraz bezpieczny cel.
Reset usuwa wskazaną aktywność lub wszystkie aktywności bieżącego watcha.
Sygnały są pomijane w snapshotach, transkrypcie, journalu, lustrze i replayu.
Szczegóły autoryzacji podaje
[protocol.md](protocol.md#lokalne-narzędzia-automatyzacji).

Strumieniowany tekst (wiadomość agenta, rozumowanie, wyjście komendy, narzędzia i zadania w tle) pojawia się linia po linii (`lib/shared/ui/streaming`: `LineReveal`, reguła wspólna z mobile w `@canopy/ui/streaming`): stan trzyma pełny tekst, a widok pokazuje go do ostatniego końca linii; niepełna linia pozostaje buforowana aż do zakończenia itemu albo jego tury (`ThreadDirectory.turnEnded`). Nagłówek tabeli czeka na wiersz separatora, niepełny płot kodu i wiersz tabeli nie są pokazywane jako surowy markdown, otwarty płot renderuje się jako kod. Markdown jest parsowany tylko przy zmianie widocznego tekstu; `StreamingTokens` zachowuje niezależny prefiks i ponownie parsuje ostatni blok. Edycje, zmiana opcji, normalizacja CR i składnia referencji używają pełnego parsera. Niezmienione tokeny niezależnych bloków, punktów list i wierszy tabel zachowują tożsamość (`shareTokens`); późna definicja referencji wymaga odświeżenia także wcześniejszych bloków. Tekst nowej linii wiadomości agenta pojawia się przez przenikanie z lekkim wyostrzeniem (`t-stream-prose-line`, `--duration-medium`), także w istniejącym akapicie, punkcie listy lub cytacie. Dotyczy to również ostatniej linii odblokowanej przy zakończeniu strumienia. Wiersze tabel i linie kodu (`code/CodeLines`) zachowują wejście przez `t-stream`. Przy ograniczonej lub wyłączonej animacji nowe linie pojawiają się od razu. `CodeBlock` dzieli zwykłe wyjście na niezmienne grupy 32 linii, zachowując pełny tekst, zaznaczenie i przewijanie bez dodatkowego opóźnienia. Zasady i pomiary: [client-performance.md](client-performance.md#strumieniowanie-osi-czasu).

Markdown na żywo w kompozytorze (`features/mentions`): pole formatuje markdown podczas pisania, a tekst zostaje dokładnie ten sam (`value` trzyma backticki i płoty). **Kod inline**: fragment w pojedynczych backtickach w jednej linii (`markdown.ts` `codeSpans`) staje się `<code>` w chwili wpisania zamykającego backticka; backticki zostają tekstem obok, wyciszone przez CSS Custom Highlight API (bez znaczników, więc kursor i pisanie są nietknięte). Po każdej edycji linie, w których DOM nie zgadza się z tekstem (dopisany lub usunięty backtick, `<font>` / `<span style>` zostawione przez przeglądarkę), są pisane od nowa przez `insertHTML` — jeden krok cofania: Ctrl+Z najpierw zdejmuje formatowanie; samo cofanie i ponawianie nie jest formatowane. Chip, `<br>` i blok kończą fragment, więc wzmianki obok kodu działają, a wewnątrz kodu wyzwalacze się nie otwierają. **Blok kodu**: linia samego płotu (`` ``` `` albo `` ```ts ``) i Enter zamienia ją w blok (jedna edycja przeglądarki); wklejony albo przywrócony kompletny płot też jest blokiem. Blok to nieedytowalny element z kodem i językiem w atrybutach `data-*` (z nich czyta serializacja), w który montuje się `CodeBlockField`: pigułka języka (`LanguagePicker`: wyszukiwanie po nazwie i aliasach, wybór zapisuje krótki tag, np. `ts`, „Plain text” — żaden), przycisk usuwania i `<textarea>` z przezroczystym tekstem nad podświetloną kopią (`CodeLines`, leniwie i przyrostowo), więc pisanie, IME, wklejanie (dosłowne), cofanie i klawiatury telefonów są natywne. Klawisze w bloku: Enter / Shift+Enter nowa linia z wcięciem poprzedniej (nigdy nie wysyła; Mod+Enter wysyła), Tab / Shift+Tab wcięcie / cofnięcie wcięcia linii albo zaznaczonych linii (2 spacje), ArrowDown w ostatniej linii, ArrowRight na końcu, Enter w pustej ostatniej linii albo wpisany płot zamykający wychodzą pod blok, ArrowUp w pierwszej linii i ArrowLeft na początku nad blok, Backspace w pustym bloku go usuwa. W tekście: Backspace na początku linii za blokiem i ArrowUp z niej wchodzą na koniec bloku, Delete na końcu linii przed blokiem i ArrowDown z niej — na początek (przeglądarka usunęłaby go w całości albo przeskoczyła). Blok na początku pola albo zaraz za innym blokiem ma przed sobą niewidoczną linię (spacja zerowej szerokości, serializacja ją pomija): bez niej przeglądarka nie usunie elementu nieedytowalnego ani nie postawi kursora nad nim. Serializacja: blok to dokładnie ```` ```lang\nkod\n``` ```` (pusty kod: ```` ```lang\n``` ````); kod z własną linią backticków dostaje dłuższy płot. Tylko płoty, które blok zapisze z powrotem tak samo, stają się blokami (niezamknięte, `~~~`, info ze spacjami zostają tekstem), więc tekst zawsze wraca bez zmian. Kopiowanie i wycinanie z pola dają tekst wiadomości (płoty, znaczniki wzmianek). **Pogrubienie i kursywa** są formatowane na żywo w tym samym edytorze Threads i Bots (`inlineSpans`, lexer używany też przez renderer wiadomości); znaczniki pozostają edytowalnym tekstem. Listy pozostają zwykłym tekstem.

Podświetlanie składni (`lib/shared/ui/code`): Shiki (gramatyki TextMate) na silniku wyrażeń regularnych JavaScript (bez WASM), z `@shikijs/primitive` (bez hast/HTML). Język z tagu płotu albo ścieżki pliku (`languages.ts`: aliasy jak `ts`, `py`, `sh`, `yml`, `Dockerfile`); nieznany albo brak → zwykły tekst, kod inline zawsze zwykły. Highlighter (`highlighter.ts`) i każda gramatyka to osobne chunki ładowane przy pierwszym bloku, który ich potrzebuje. Motyw (`theme.ts`) mapuje zakresy gramatyk na role `--code-*` (wartości dla jasnego i ciemnego schematu w `syntax.css`), więc zmiana schematu nie tokenizuje ponownie; bez pogrubień i kursyw, by kolorowanie nie zmieniało szerokości. `Highlight` (`highlight.svelte.ts`) tokenizuje w kawałkach po ~6 ms między klatkami; linia bez kolorów renderuje się jako zwykły tekst w tym samym miejscu. `IncrementalHighlight` trzyma stan gramatyki po każdej linii: rosnący (strumieniowany) blok kontynuuje od ostatniej niezmienionej linii, a niezmienione linie zachowują obiekty i DOM. Diff (`DiffLines`, `diff.ts`) podświetla kod w języku pliku, osobno stronę nową (kontekst + dodane) i starą (kontekst + usunięte); płot ```` ```diff ```` renderuje się jako diff. Wyjście komend i narzędzi zostaje zwykłe.

**Panel kolejki** (`features/threads/queue`, [Kolejka](#kolejka)). Wiadomości czekające za turą w toku są panelem przyczepionym nad kompozytorem (ta sama powierzchnia, zaokrąglone tylko górne rogi, dolna krawędź chowa się pod kompozytorem): wiersz na wiadomość z ikoną kolejki, tekstem w jednej linii, podpowiedzią nadpisań („GPT-5.5 · High effort · Read only · 2 files”; na telefonie w menu) i akcjami — „↳ Steer” (do tury w toku teraz; tylko gdy tura trwa, nieaktywny dla wiadomości z plikami), kosz (usuwa od razu, toast z „Undo” przywraca na miejsce) i „…” (Edit message, Move to top / bottom, Turn on / off queueing; na telefonie arkusz). Kolejność: przeciąganie za uchwyt (ikona kolejki zamienia się w uchwyt po najechaniu albo fokusie, na dotyku zawsze; palcem też, `touch-action: none` tylko na uchwycie) albo Alt+↑/↓ w wierszu (↑/↓ na uchwycie), z komunikatem dla czytników ekranu; wiersze płyną na nowe miejsca (FLIP, `reorder` na `--duration-fast`), wchodzą i wychodzą `expand`. Przeciąganie (`QueueDrag`) nie zmienia kolejności listy w trakcie gestu: trzymany wiersz unosi się (`--scale-lift`, lekki przechył `--rotate-tilt`) i idzie za wskaźnikiem 1:1 w granicach listy, a wiersze, które mija, odsuwają się o jego wysokość, więc widać lukę, w którą trafi. Po puszczeniu wiersz osiada w luce (`--duration-fast`), dopiero wtedy lista zmienia kolejność, a przesunięcia znikają w tej samej aktualizacji, bez drugiej animacji; anulowany gest wraca wiersze na miejsca. „Edit message” otwiera tę wiadomość w kompozytorze, a przy jej wierszu pojawia się „Editing”. Użytkownik może zmienić tekst, pliki i ustawienia tury. „Save” lub skrót wysyłania zapisuje zmiany. „Cancel” lub Escape kończy edycję i przywraca poprzedni szkic. Błąd zapisu zostawia treść w edytorze. Zmiany widać od razu (`QueueState`: lokalna kolejność, ukryte usunięte i wysterowane); gateway je potwierdza, odmowa (wiadomość właśnie ruszyła) przywraca stan z gateway i mówi dlaczego w toaście. Tury wyjęte z kolejki (`Turn.withdrawn`) nie są na osi czasu, a numer „Turn N” je pomija. Usunięcie wiadomości agenta, harmonogramu albo celu nie jest możliwe (tylko kolejność).

**Cytaty na osi czasu (Cite).** Zaznaczenie tekstu w pytaniu lub wiadomości pokazuje
„Cite” przy końcu zaznaczenia: po puszczeniu myszy, ustaleniu zaznaczenia klawiaturą
lub pod uchwytami zaznaczenia na ekranie dotykowym. Przycisk żyje w top layer
(`features/quotes/CiteLayer.svelte`), więc nie przesuwa transkryptu. `Alt+Q` cytuje
bieżące zaznaczenie. Na desktopie otwarcie menu zaznaczenia ukrywa pływający przycisk. Menu udostępnia „Cite” i „Copy text”.
Na dotyku pozostaje systemowe menu zaznaczenia. Cite i akcja cytowania wiadomości wstawiają token w ostatnim
miejscu kursora w kompozytorze, a bez zapamiętanego kursora — na końcu. Fokus wraca
za token. Nie ma zasobnika cytatów nad polem.

Token ma ikonę cytatu i krótki, skrócony fragment; etykieta dostępności to
„Citation: ‹fragment›”. Najechanie lub fokus z klawiatury pokazuje pełny tekst i źródło
(rodzaj, autor, czas). Kliknięcie, dotknięcie, Enter lub spacja otwiera „Edit citation”
i od razu ukrywa podgląd. W edytorze można zmienić fragment, dodać komentarz lub wybrać
„Jump to source”. Backspace/Delete usuwa cały token. Undo/Redo i kopiowanie/wklejanie
wewnątrz kompozytora zachowują jego dane.
`MentionEditor` serializuje cytaty razem z tekstem i wzmiankami, w kolejności tekstu.
Wiadomość z samym cytatem też można wysłać. Wysłana bańka renderuje tokeny
w tych samych miejscach i pokazuje komentarz użytkownika zaraz po tokenie.
Pełny cytowany fragment i źródło pozostają w podglądzie cytatu.
Cytaty starszych klientów bez zakresów pozostają osobnymi blokami.

Podglądy kompozytora i wysłanych tokenów współdzielą `CitationPreview`: dopiero
otwarcie montuje bezpieczny renderer Markdown. Nagłówki używają kompaktowej skali
nakładek, treść ma limit wysokości i przewijanie; tekst pozostaje zaznaczalny.
`citationPreview` z domeny zwraca osobno treść, format, podpis źródła, URL i komentarz.
Podpis zawiera autora, repozytorium z numerem PR, ścieżkę z linią i czas, jeśli są
dostępne. „Open on GitHub” przechodzi przez `safeHref`. W podglądzie kompozytora
komentarz użytkownika jest zwykłym tekstem pod podpisem. Mobile zachowuje komentarz
w pełnoekranowym podglądzie i pokazuje go też w wysłanej wiadomości.

Markdown obejmuje `pull_request` dla `comment`, `review` i `review_comment` oraz
`agent_message_markdown` dla całych wiadomości zachowujących źródło. Istniejące
`agent_message` i `reasoning` zawierają tekst widoczny po renderowaniu, więc pozostają
literalne. Zaznaczenie tekstu w PR dostaje `text_selection`, zachowując metadane PR;
nie jest ponownie interpretowane jako Markdown. Logi, wyniki poleceń, kod, diffy
i nieznane rodzaje również pozostają literalne. Etykiety tokenów i fallback `title`
usuwają składnię Markdown tylko ze źródeł Markdown, wspólną lekką funkcją domenową,
bez parsowania dokumentu przy renderowaniu każdego chipu.

Przycisk Cite mieści się między górą feedu a lepką stopką; przy zaznaczeniu tuż nad
kompozytorem odwraca położenie. `selection.ts` bierze widoczny tekst bez kontrolek
i znaczników markdown, z wcięciami kodu. Jedno zaznaczenie musi mieścić się w jednym
obszarze jednego itemu (`data-quote-item`, `data-quote-kind`); zaznaczenie przez kilka
itemów nie pokazuje Cite. Przejście do źródła rozwija
pracę albo odziedziczoną historię, przewija do itemu i podświetla go (`data-flash`).

**Załączniki w kompozytorze i na osi czasu.** Oba kompozytory (nowy wątek i wątek) przyjmują pliki spinaczem (na telefonie systemowy wybór z aparatem, galerią i plikami), upuszczeniem na okno wątku (nakładka „Drop files to attach”, na samym polu obwódka w kolorze marki) i wklejeniem (zrzut ekranu, skopiowany obraz albo pliki z menedżera plików, także poza polem: [Wklejanie i upuszczanie plików](#wklejanie-i-upuszczanie-plików)). Każdy plik staje się plakietką w tekście ([Załączniki w tekście](#załączniki-w-tekście)): w miejscu kursora, bez kursora na końcu (menu „+” wraca do miejsca, w którym kursor był przed utratą fokusu; upuszczenie wstawia w punkcie upuszczenia), kilka plików naraz jako kilka plakietek oddzielonych spacjami. Plakietka to ten sam chip co wzmianki (`attachments/inline-chip.ts`): ikona rodzaju (obraz albo plik), nazwa ucięta do 16rem, pełna nazwa i rozmiar w podglądzie. Plik wysyła się od razu: w trakcie spinner i cienki pasek postępu w plakietce, po błędzie czerwona plakietka z ikoną alertu. Wysłanie czeka na zakończenie przesyłania, a w razie błędu na usunięcie pliku. Stan siedzi w atrybutach `data-status` / `--progress` ustawianych poza historią cofania, a ikony dzielą jedno miejsce, więc zmiana stanu nie przesuwa tekstu ani nie zmienia wysokości kompozytora. Dotknięcie plakietki obrazu otwiera Lightbox, tekstu lub Markdown modal podglądu, a pozostałego pliku albo nieudanego wysłania kartę z metadanymi i „Remove”.

Plik żyje razem z plakietką (`AttachmentDraft.place`): Backspace i Delete przy plakietce usuwają ją w całości, a z nią plik z wiadomości; „Remove” w karcie usuwa plakietkę tak samo (cofalne). Cofnij i Ponów przywracają plakietkę razem z plikiem: plik bez plakietki zostaje w szkicu, ale nie idzie z wiadomością i nie liczy się do limitów. Kopiowanie i wycinanie w kompozytorze zapisują poza tekstem także typ `application/x-canopy-chips` (tekst z chipami); wklejenie w kompozytorze przywraca chipy, a plakietkę tylko pliku z tego szkicu, który nie ma już plakietki (kopia drugi raz wkleja się jako tekst `[nazwa]`). Tacę plików nad tekstem usunięto: wszystko, czego potrzebowała (postęp, błąd, usunięcie), ma teraz plakietka. Przy wysyłaniu plakietki dostają id wgranych plików (`AttachmentDraft.wire`). Edycja wiadomości w kolejce korzysta z tego samego pola: plakietki i chipy wiadomości, Backspace i Delete usuwają plakietkę w całości, Cofnij ją przywraca, a linia pod polem mówi, które pliki opuszczą wiadomość przy zapisie („plik.txt leaves the message when you save.”). Dodawanie plików do wiadomości w kolejce nie istnieje.

#### Wklejanie i upuszczanie plików

Wklejenie przyjmuje to, co daje przeglądarka (`attachments/clipboard.ts`, `pastedFiles`): zrzuty ekranu i obrazy skopiowane z aplikacji lub przeglądarki (`image/png`), obrazy wstawione w HTML jako `data:` (gdy schowek nie ma ani pliku, ani tekstu), kilka plików naraz oraz pliki skopiowane w menedżerze plików. Chromium (więc i Electron desktopu) zamienia listę plików ze schowka systemu na pliki zdarzenia `paste` na każdym systemie: macOS `public.file-url` (ikonę Findera pomija), Windows `CF_HDROP`/`FileNameW`, Linux `text/uri-list` z URI `file://`. Renderer dostaje dostęp tylko do tych plików, które użytkownik skopiował, więc desktop nie ma własnego IPC do czytania plików ani nowej ścieżki zaufania; pliki idą zwykłym `POST api/attachments` z limitami. Menedżer plików kładzie obok plików ich nazwy lub ścieżki jako tekst: gdy każda linia tekstu to nazwa wklejanego pliku, wkleja się tylko plik. Tekst z plikami (kopia z arkusza albo dokumentu) wkleja się dalej razem z plakietkami. Przeglądarka, która zamiast plików daje tylko ich URI `file://` (np. Firefox na Linuksie), nie wkleja adresów; podpowiedź przy „+” mówi „This browser can't paste copied files. Drag them in or choose Attach files.”.

Wklejenie w dowolnym miejscu okna wątku i nowego wątku (oś czasu, nagłówek, brak fokusu) trafia do kompozytora (`attachments/file-intake.svelte.ts`, `FileIntake`): strona udostępnia go kontekstem i podpina `zone` na swoim obszarze bez sidebaru, a `ComposerBox` z `draft` rejestruje się, gdy nie jest wyłączony. Pliki bierze ostatni zarejestrowany kompozytor, który jest widoczny i nie leży w `inert` (kompozytor schowany za zgodą albo pytaniem nie bierze nic, więc wklejenie nie trafia do niewidocznego szkicu). Wklejenie w inne pole tekstowe zostaje w nim, a wklejenie bez plików nic nie robi. Czat bota korzysta z tego samego mechanizmu przez `BotImageIntake`, przyjmując wszystkie typy plików obsługiwane przez wątki. Nakładka mówi „Drop files to attach”.

Upuszczanie działa na tym samym obszarze (`FileIntake.zone`): oś czasu, nagłówek i kompozytor, bez sidebaru i panelu szczegółów. Gdy pliki spoza strony wiszą nad obszarem, `FileDropOverlay` przykrywa go przerywaną ramką w kolorze marki z etykietą „Drop files to attach”. Nakładka leży absolutnie w obszarze (`relative`), nie zajmuje miejsca i przepuszcza zdarzenia wskaźnika, więc upuszczenie na kompozytor nadal wstawia plakietki w punkcie upuszczenia; upuszczenie gdzie indziej wstawia je w miejscu kursora. Pojawia się na `--duration-fast`, znika na `--duration-quick`, a etykieta dochodzi ze skali modala (`t-drop` w `motion.css`; przy ograniczonym ruchu zostaje samo przenikanie). Nakładkę trzyma `dragover` (przychodzi co najmniej co ~350 ms), a `dragleave` chowa ją dopiero po 120 ms, więc przejścia między elementami nie migają; bez `dragleave` znika 600 ms po ostatnim `dragover`. Przeciągnięcia zaczęte na stronie (zaznaczony tekst, obrazy z osi czasu) nie pokazują nakładki; kolejka zmienia kolejność wskaźnikiem, nie przez drag and drop. Bez widocznego kompozytora nakładka się nie pojawia. Root layout (`holdFileDrops`) blokuje upuszczenie pliku poza celem na każdej stronie: przeglądarka nie otworzy pliku w miejscu aplikacji, a okno desktopu i tak nie nawiguje do `file://` (`will-navigate`).

Pliki nie zmieniają wybranego trybu wysyłania ani domyślnej preferencji: wiadomość może wejść do trwającej tury przez kompozytor albo „Steer now” w kolejce, także na mobile. Starszy worker lub dom oraz odmowa harnessu oznaczają kolejkę z rzeczywistym powodem; koniec tury oznacza następną turę. Grok ACP korzysta z kolejki, bo nie obsługuje wejścia w trakcie tury. Wiadomość użytkownika na osi czasu (także steer) pokazuje umieszczone pliki w tych samych miejscach (`AttachmentChip`). Audio ma odtwarzacz, obrazy, filmy i pliki tekstowe otwierają podgląd z pobieraniem, a pozostałe pliki się pobierają. Załączniki bez pozycji mają osobne miniatury, odtwarzacze lub plakietki obok tekstu. Pełny tekst z notatką platformy jest zwinięty pod „Full text the agent received”. Item `image` pokazuje podgląd tego, co zobaczył model („Viewed image” dla `view_image`, „Image” dla natywnego odczytu, „Generated image”), z wymiarami oryginału, gdy obraz był zmniejszony; nieudany `view_image` pokazuje powód. Item narzędzia z obrazami w wyniku (np. `Read` Claude) pokazuje je pod wejściem.

Strona wątku przewija historię w jednym kontenerze (`VirtualFeed`): wirtualizowana oś `role="feed"` (artykuły z `aria-posinset` / `aria-setsize`). Nakładka kompozytora, gradient i „Jump to latest” są poza nim. `ResizeObserver` mierzy zamontowane wiersze, viewport i stałą rezerwę zwiniętego pola. Do pierwszego snapshotu SSE w miejscu wiadomości stoi `TimelineSkeleton`; snapshot montuje ostatnie wiersze i przypina dół przed malowaniem. Nie ma serwerowego pobrania końca wątku ani skryptu przed hydratacją. Gradient ma geometrię nakładki bez opóźnienia pomiaru. Nowe wiersze animują transform/przezroczystość; wiersze spoza widoku i dołożone na początku nie animują, a wstawione pośrodku tylko według `inserted` (`t-unfold`). Dół pozostaje przypięty podczas strumieniowania i zmiany viewportu przez klawiaturę; wzrost kompozytora nie przesuwa osi, a czytanie wyżej kotwiczy pierwszy widoczny wiersz. Page Up/Down przewijają obszar lub przechodzą między artykułami. Home/End przy fokusie obszaru montują docelowe okno bez animacji przewijania. Ctrl+End przenosi fokus do kompozytora. `/dev/long-thread` (tylko development) dostarcza syntetyczną historię i pomiary.

Przy zmianie wątku klient rozpoczyna subskrypcję SSE przed montażem nowej osi,
żeby pobieranie zmian mogło trwać równolegle z obliczaniem układu. Edytor
nadal czeka na synchronizację wątku. Przy powrocie do końca historii wystarczy
pierwszy pomiar `ResizeObserver`, jeśli potwierdzi wysokość widoku i zapamiętane
wymiary wszystkich zamontowanych wierszy. Zmiana wymiarów i powrót do zapisanego
wpisu wymagają uwzględnienia pomiarów w rozmiarach odstępów przed pokazaniem osi.

Przy przypiętym końcu `VirtualFeed` montuje zapas wierszy nad widokiem.
W czasie przewijania i płynnego skoku do końca utrzymuje zapas po obu stronach
bieżącego widoku. Dopóki granice okna i dane pozostają takie same, kolejne
pomiary i ruchy nie tworzą nowego wycinka tablicy wierszy. Pasywny nasłuch
kółka działa przez czas montażu kontenera. Przy zwalnianiu przypięcia uwzględnia
ruch wykonany już przez przeglądarkę, zanim ustawi kotwicę czytania.

**Paleta poleceń i skróty klawiszowe** (`features/commands`). Mod+K (⌘K na Macu, Ctrl+K gdzie indziej) albo przycisk lupy w górnym pasku (wąskie i dotykowe ekrany) otwiera panel nad przyciemnioną stroną: wyszukiwarka „Search tasks, commands, projects and threads…”, lista w grupach Actions, Explore Canopy, Recent threads, Projects, Settings (puste zapytanie: akcje i 8 ostatnich wątków głównych; projekty tylko w wynikach wyszukiwania), stopka z podpowiedziami klawiszy. Pisanie filtruje dopasowaniem rozmytym (znaki zapytania po kolei, premie za początek słowa i ciągłość, odrzucane dopasowania rozsiane po środku słów; każde słowo zapytania musi pasować do tytułu albo słów kluczowych — wątek znajdzie się też po projekcie, workerze i katalogu); grupy zachowują kolejność, w grupie decyduje wynik, dopasowane znaki tytułu są podświetlone, limity obejmują 4 przykłady, 30 wątków i 10 projektów. Przykłady wyszukiwane są po nazwie i słowach opisujących cel. Pojawiają się przy włączonych wskazówkach i zapytaniu od dwóch znaków. Polecenia **Explore Canopy** i **Ask about Canopy** działają też po ukryciu skrótu w szynie. Szukanie znajduje też wpisy podmenu oznaczonych `searchChildren` (np. „Change theme › Lagoon · Light”), ale tylko po ich własnej nazwie. Podmenu (›) otwiera się w miejscu z okruszkiem; Backspace przy pustym zapytaniu, ← albo przycisk wstecz wraca i przywraca poprzednie zapytanie. Klawisze: ↑↓ (zawijają), Home/End, PageUp/PageDown, Enter, → (wejście do podmenu), Escape zamyka; najechanie myszą podświetla, kliknięcie / dotknięcie wybiera. Wzorzec WAI-ARIA combobox + listbox (fokus zostaje w polu, `aria-activedescendant`, grupy `role="group"`, licznik wyników w `role="status"`); modalny `<dialog>` trzyma fokus, po zamknięciu wraca on do elementu, który był aktywny przed otwarciem (chyba że polecenie otworzyło inny dialog). Polecenia z `href` są prawdziwymi linkami (`<a role="option">`), więc nawigacja idzie zwykłą drogą linków (router, nowa karta z modyfikatorem). Ruch: otwarcie i zamknięcie jak dialogi zestawu (`t-modal`), zmiana poziomu podmenu wjeżdża z boku (`pageIn`, „page side-by-side”), filtrowanie bez animacji wierszy; przy `prefers-reduced-motion` tylko przenikanie.

Przy co najmniej 512 wątkach na bieżącym poziomie palety dopasowuje je lokalny
Web Worker. W trakcie obliczeń lista ma `aria-busy` i blokuje wybór poprzednich
wyników wskaźnikiem. Paleta zachowuje tylko najnowsze oczekujące zapytanie
i pomija odpowiedzi dla starszego zapytania lub indeksu. Jeśli użytkownik naciśnie
Enter lub klawisz nawigacji przed odpowiedzią, paleta oblicza aktualne wyniki
synchronicznie. Tak samo obsługuje mniejsze listy, błąd workera lub brak
odpowiedzi przez 2 s. W podmenu z ponad 80 wynikami `WindowedList` montuje opcje
w pobliżu widocznego obszaru i aktywną opcję, także przy skoku klawiszem Home
lub End. `aria-posinset` i `aria-setsize` odnoszą się do pełnej listy wyników.

Wyszukiwanie przykładów w Mod+K korzysta z tych samych lokalnych reguł rozpoznawania
próśb PL i EN co [Explore Canopy](onboarding.md#2-biblioteka-i-szczegóły-przykładu).
Czytnik ekranu otrzymuje cały tytuł wyniku także wtedy, gdy podświetlenie dzieli go
na kilka fragmentów. Przy wątkach nadal odczytuje też dane projektu i komputera.
Przy wyborze **Plan a message check** pełne polecenie pozostaje w pamięci karty.
Link przekazuje identyfikator jednorazowego odczytu, źródła, termin i ewentualny projekt.
Po zmianie gatewaya lub utracie treści trzeba ponownie podać prośbę.

Nowe polecenie dodaje funkcja albo strona: `contributeCommands(() => [{ id, title, group: "actions", icon, keywords, hotkey, when: () => …, run | href | children }])` — źródło czytane przy każdym listowaniu, więc może zależeć od stanu komponentu; usuwane razem z komponentem. Strona wątku dodaje w ten sposób swoje akcje.

Skróty (paleta wiąże globalnie skróty, które pokazuje; skróty z modyfikatorem działają też podczas pisania w polu, gołe klawisze tylko poza polami tekstowymi; żaden, gdy otwarty jest inny modalny dialog — poza Mod+K):

| Skrót | Działanie |
|---|---|
| Mod+K | paleta poleceń (otwiera / zamyka) |
| Mod+Shift+O | nowy wątek w bieżącym projekcie (projekt wątku, wybrany na stronie nowego wątku, inaczej domyślny); Mod+N / Mod+Shift+N należą do przeglądarki (nowe okno, okno prywatne) i strona ich nie dostaje |
| Mod+B | zwiń / rozwiń pasek boczny widoku (poniżej `lg` otwiera szufladę nawigacji); w widoku bez sidebara nic nie robi |
| Mod+1…9 | przejście do widoku szyny: Threads, Bots, Connectors, Issues, Pull requests, Projects, Skills, Automations, Autoresearch (do ostatniej strony widoku, bez jednorazowych parametrów `add`, `connection`, `create`, `reviewSkill`, `rule`); nie działa, gdy jest otwarty dowolny popover kitu (menu, picker, podsumowanie otwarte najechaniem, podpowiedzi wzmianek), podobnie Mod+B; podpowiedzi (tooltipy), toasty i pasywne komunikaty walidacji nie blokują |
| Enter / Mod+Enter (kompozytor) | wyślij lub wpleć w trwającą turę / dodaj do kolejki |

Polecenia palety: Go to ‹widok› (Mod+1…9), New thread in ‹bieżący projekt›, New thread in… (podmenu projektów), Toggle sidebar, Change theme (osobne palety Light / Dark, np. Lagoon · Light), Change appearance (System / Light / Dark), Chat width, Open settings, Add project (otwiera dialog Add project); na stronie wątku dodatkowo Interrupt (gdy pracuje), Side thread…, Schedule a task…, Model and effort…, Permissions…, Set / Replace the goal… (wątki workera; wyszarzone, gdy cel nie może być teraz ustawiony), Toggle thread details, Copy thread link, Copy thread id, Copy working directory (tylko w wynikach); Recent threads; projekty (podmenu: nowy wątek, strona projektu w widoku Projects, jego wątki); strony widoków poza Settings (Connectors → GitHub, Connectors → MCP server, gdy gateway je obsługuje; Go to ‹widok› znajduje też słowa kluczowe dawnych sekcji Settings); sekcje ustawień (Appearance, Thread defaults, Scheduled tasks, Workers).

Stany: brak gateway (powłoka renderuje się dalej, baner i ponawianie), ponowne łączenie SSE, worker offline (wątek i wiadomości czekają), wątek w tworzeniu lub nieudany, ładowanie (szkielety), puste listy. Układ od telefonu (skrzynka wątków w szufladzie, panel kontekstu jako arkusz) do desktopu (pasek boczny, czat pośrodku, panel z prawej).

Bezpieczeństwo:
- przeglądarka nie zna prywatnego adresu BFF ani tokenu usługi; enrollment/rotacja pokazują właścicielowi nowy sekret tylko raz,
- formularze chroni kontrola `Origin` SvelteKit (CSRF), a endpointy JSON wymagają `content-type: application/json` (formularz z innej strony go nie ustawi),
- workspace może wskazywać dowolny istniejący katalog absolutny dostępny dla użytkownika OS workera: połączony worker sprawdza go przy dodaniu/zmianie i ponownie przy starcie wątku. Tryby uprawnień i sandboxy nadal obowiązują per wątek ([threads.md](threads.md#projekt-na-wielu-workerach-i-systemach)).

Projekt może żyć na wielu workerach (workspace na każdym): ustawienia projektu pokazują każdy worker (system, online) z katalogiem projektu, lista wątków i nagłówek wątku pokazują workera, a wybór katalogu buduje ścieżki separatorem systemu workera. Nowego wątku nie da się wysłać na worker offline (kompozytor mówi dlaczego); istniejące wątki i ich wiadomości na workerze offline czekają na jego połączenie.

DirectoryPicker przy dodawaniu workspace'u otwiera katalog domowy workera, a przy edycji —
obecny katalog workspace'u. Pole „Directory path” przyjmuje wpisaną lub wklejoną ścieżkę;
„Go” albo Enter sprawdza ją na workerze. „Home”, „Up one level” oraz skróty do maksymalnie
czterech katalogów używanych przez projekty na tym workerze ułatwiają nawigację. Pełna ścieżka
skrótu pozostaje w tooltipie. Zapis jest dostępny dopiero po poprawnym odczytaniu katalogu;
picker nie tworzy folderów. Kontrolki korzystają ze wspólnego kitu UI.

Listy workerów nie pokazują ścieżek: kompozytor pokazuje nazwę, status i OS; ustawienia
wątków grupują opcje według projektu i podpisują je nazwą workera (także „No project”).
Harmonogramy i ustawienia botów korzystają z wyborów bez ścieżek. Szczegóły workera nie mają
edytora roots. Katalog nadal jest widoczny i edytowalny w ustawieniach projektu oraz dostępny
w pełnym, zawijanym wierszu katalogu roboczego panelu wątku, tooltipach i kopiowaniu.

Wiersz kontekstu pod polem wiadomości (`ComposerContextRow`) ma tekst 12 px, ikony
12 px i znaki projektów 16 px. Przyciski mają co najmniej 32 px wysokości, a na
telefonie i przy obsłudze dotykowej 40 px. Menu, pola tekstowe oraz wybór modelu
i wysiłku zachowują standardowe rozmiary aplikacji.

Online zdalny wątek z kopią w lustrze pokazuje ją jako pierwszy snapshot SSE z `syncing=true`.
Pasek zachowuje miejsce na ciche „Syncing…”. Dom potwierdza aktualny stan, a gateway lokalny
scala przyrost z lustrem lub odbiera pełny snapshot, jeśli kursor nie jest poprawny.
Klient dostaje następnie zwykły snapshot z `syncing=false`; identyczne itemy i tury zachowują
tożsamość, żeby wirtualizowany feed nie zmieniał kotwicy. Akcje podczas synchronizacji nadal
wykonuje dom ze sprawdzeniem właściciela i bieżącego stanu. Brak lustra zachowuje dotychczasowe
otwarcie z domu. Szczegóły: [linked-computers.md](linked-computers.md#przyrostowe-otwarcie-i-publikacja).

### Koszt aktualizacji renderera

`FeedBuilder` porównuje własne pola wierszy bez tworzenia tablic `Object.entries`
i map przy każdej delcie. Zachowuje tożsamość niezmienionych wierszy i dotychczasowe
reguły porównania danych zagnieżdżonych. Wirtualizacja nadal mierzy rzeczywistą
wysokość Markdown, kodu i diffów; nie zakłada stałej wysokości odpowiedzi.

`BotSettingsHost` pobiera edytor ustawień bota przez dynamiczny import dopiero
przy pierwszym otwarciu, równolegle z listą instancji dostawców. W czasie pobierania
działa istniejący dialog ładowania/błędu. Raz załadowany komponent zostaje dostępny
także podczas animacji zamknięcia. Zmiana bota lub zniszczenie hosta unieważnia
spóźnioną odpowiedź. Procedura pomiarowa: [client-performance.md](client-performance.md).

### Ustawienia CLI instancji

Web i desktop zapisują tekst JSON Claude albo TOML Codexa i Groka przez dotychczasowe
`POST /api/providers/save` (`InstanceRuntime.settings_text`) oraz
`POST /api/providers/worker` (`InstanceOverridesInput.settings_text`).
Mobile używa tego samego kontraktu gRPC. Brak opcjonalnego pola zachowuje
poprzedni tekst, a puste pole usuwa ustawienia danego zakresu.
`ListProviderInstances` zwraca tekst wspólny, a `GetInstanceWorker` zwraca
lokalne nadpisanie i tekst wspólny z domu wybranego workera.
Błąd składni, niedozwolone pole lub typ wartości dają `InvalidArgument`.
Web i desktop ładują edytor kodu oraz gramatykę JSON lub TOML na żądanie.
Sprawdzenie ustawień Claude po przerwie w pisaniu używa tego samego parsera
i schematu co gateway, bez dodatkowego wywołania API.
Zachowanie workera opisuje [konfiguracja workerów](worker-config.md#ustawienia-cli-zapisane-w-canopy).

### Strefa czasowa użytkownika

`UserSettings.timezone` (pole **620**) to nazwa strefy IANA; brak zapisanej wartości
oznacza UTC dla botów. `UpdateUserSettingsRequest.timezone` (optional, **620**)
zmienia wyłącznie strefę i podlega `expected_version`; brak pola zachowuje wartość.
Gateway odrzuca puste, nieznane nazwy i same offsety. Strefa jest częścią JSON
w `user_settings`, więc nie wymaga migracji. Zmiany rozsyła `OverviewUpdate.user_settings`.

Web po pierwszym pełnym pobraniu ustawień porównuje je z `userTimeZone()` i przy
różnicy zapisuje strefę urządzenia istniejącą kolejką zapisów. W danym załadowaniu
aplikacji synchronizuje tylko raz; po 409 pobiera aktualną wersję i ponawia raz,
bez komunikatów konfliktu. Nie uruchamia synchronizacji ponownie po SSE ani reconnect.
Settings → General → Device pokazuje strefę konta w wierszu „Time zone”. Harmonogramy wątków tworzone w web
nadal wysyłają strefę przeglądarki bez zmian.

## 5. Uruchomienie (development)

```bash
export CANOPY_SQLITE_PATH="$PWD/.tmp/dev/gateway.sqlite" # pierwsze polecenie tworzy bazę
export CANOPY_SECRETS_KEY=$(openssl rand -base64 32)   # trzymać stały: szyfruje sekrety w bazie
export CANOPY_UI_SERVICE_TOKEN=$(openssl rand -hex 32) # ten sam dla SvelteKit

# rejestracja workera (wypisuje worker.json; zapisać z chmod 600)
CANOPY_CLIPROXYAPI_API_KEY=... bun apps/gateway/src/cli.ts worker add --name laptop \
  --gateway-url http://127.0.0.1:7443 [--cliproxy-url https://proxy:8443]

bun apps/gateway/src/main.ts          # aktualizacja schematu i serwer gRPC na :7443
CANOPY_WORKER_CONFIG=./worker.json bun apps/worker/src/main.ts
CANOPY_UI_SERVICE_TOKEN=... bun tests/integration/smoke/bff-client.ts "Reply OK"   # klient BFF do testów

# frontend
cd apps/web
GATEWAY_SERVICE_TOKEN=$CANOPY_UI_SERVICE_TOKEN bun run dev                     # http://localhost:5173
bun run build && GATEWAY_SERVICE_TOKEN=... HOST=127.0.0.1 PORT=3000 node build/index.js
```

Załączniki idą przez BFF: `adapter-node` ma domyślnie `BODY_SIZE_LIMIT=512K`, więc w produkcji ustawiamy `BODY_SIZE_LIMIT=50M`, również dla folderu skilla 25 MiB kodowanego base64. Desktop i Docker mają już ten limit; reverse proxy musi go dopuścić.

Zarówno wbudowany, jak i samodzielny web przyjmują zwykłe HTTP na loopbacku. Za proxy
odczytują `X-Forwarded-Proto` i `X-Forwarded-Host` po sprawdzeniu surowego `Host`.
Administrator może ustawić nazwy nagłówków albo stały publiczny `ORIGIN`. Dostęp spoza
loopbacku i uwierzytelnianie proxy opisuje [wdrożenie](deploy.md#dostęp-do-web-reverse-proxy-i-tailscale).
Vite wyłącza CORS. Deweloperski BFF sprawdza origin żądań przeglądarki, w tym formularzy,
z zachowaniem portu. HMR i API działają w tym samym originie co karta Canopy.

### Wydania web bez przebudowy działającego katalogu

`bun run build` zachowuje domyślne `build/`; `BUILD_DIR` zmienia katalog adapter-node. Do restartowanego stacka używać `bun run release` z `apps/web`:

```text
apps/web/releases/
  <commit>-<czas-builda>/
    index.js, adapter-node.js, server/, client/, immutable-files.json
  current -> <commit>-<czas-builda>
```

Skrypt buduje w nowym katalogu, zachowuje hashowane `_app/immutable` z poprzednich wydań, po powodzeniu atomowo zmienia symlink `current` i zostawia trzy wydania (`WEB_RELEASE_KEEP`, minimum 2). `WEB_RELEASES_DIR` zmienia katalog wydań. Każdy manifest zapisuje tylko własne assety, więc retencja nie kumuluje ich bez końca. Stary katalog `build/client/_app/immutable` też jest uwzględniany przy pierwszych wydaniach migracji.

Kopiowanie odbywa się w hooku adaptera **przed** wygenerowaniem tabeli plików statycznych adapter-node 6; późniejsze skopiowanie plików do gotowego `client/` nie wystarcza. Nie kopiujemy starych dokumentów HTML, `version.json` ani modułów serwera. Nieudany build pozostawia poprzednie `current`. Blokada `.build-lock` zapobiega równoległym wywołaniom skryptu w tym samym katalogu wydań. Nie uruchamiać jednocześnie ręcznego builda ani wydania z innym `WEB_RELEASES_DIR`: współdzielą `.svelte-kit/output`. Po przerwaniu procesu można usunąć blokadę dopiero po upewnieniu się, że żaden build już nie działa.

Zmiana dla skryptu restartu stacka:

1. Uruchomić `bun install` w repozytorium i `(cd apps/web && bun run release)`, gdy poprzednie procesy nadal działają. Przy błędzie zakończyć restart bez zatrzymywania działającego stacka.
2. Zapamiętać rzeczywistą ścieżkę nowego wydania: `web_release=$(readlink -f apps/web/releases/current)`.
3. Zatrzymać dotychczasowy web, gateway i worker po ich zapisanych PID-ach; uruchomić gateway i worker dotychczasowymi komendami i poczekać na gotowość gateway.
4. Uruchomić web z zapamiętanego katalogu, zachowując dotychczasowe zmienne proxy, origin, limity uploadu i logowanie PID-a:

   ```bash
   GATEWAY_SERVICE_TOKEN="$CANOPY_UI_SERVICE_TOKEN" \
   GATEWAY_URL=http://127.0.0.1:7443 HOST=127.0.0.1 PORT=3000 \
   BODY_SIZE_LIMIT=50M PROTOCOL_HEADER=x-forwarded-proto \
   bun "$web_release/index.js"
   ```

Symlink wybiera wydanie dla **następnego procesu**; działający serwer nadal używa własnego katalogu. Rozwiązanie symlinka raz przy uruchomieniu gwarantuje to także dla modułów ładowanych leniwie. Nie usuwać katalogu używanego przez proces i nie pozostawiać starego procesu przez więcej cykli niż okno retencji. Sam restart nadal może dać krótkie 502 na proxy; frontend odzyskuje połączenie automatycznie. Rollback: atomowo ustawić `current` na zachowane wydanie i ponownie uruchomić web z jego rzeczywistej ścieżki.

Binarny gateway z wbudowanym web stosuje to samo okno inaczej: każda wersja binarki rozpakowuje
swój build do `CANOPY_WEB_DIR/<wersja>-<hash>` i zostawia trzy ostatnie (oraz każdą, której działający web
dotknął w ciągu 30 minut). adapter-node podaje tylko
własną tabelę plików, więc listener web gatewaya (`packages/transport/src/web/requests.ts`, w procesie
gatewaya, przed handlerem adapter-node) serwuje brakujące `/_app/immutable/*`
z zachowanych wersji (z nagłówkiem `immutable`). Żądanie bez nagłówka `PROTOCOL_HEADER` traktuje
jako zwykłe HTTP, więc kontrola `Origin` działa bezpośrednio na loopbacku i za Tailscale Serve.
Wcześniej sprawdza surowy `Host` (DNS rebinding): adresy IP, `localhost`, `CANOPY_WEB_ALLOWED_HOSTS`,
`ORIGIN`, nazwa z `CANOPY_WEB_HOST` i bieżące nazwy MagicDNS gatewaya; reszta dostaje 421
([deploy.md](deploy.md#gateway-z-wbudowanym-web-jedna-binarka)).

### Nowa wersja, błędy chunków i przerwy w połączeniu

`version.name` to commit + czas builda, identyczny we wszystkich fazach jednego builda. SvelteKit sprawdza `updated` co 60 s, po powrocie fokusu/widoczności i przez nagłówki odpowiedzi danych. Banner „A new version is available — Reload” oraz toast pojawiają się bez odświeżania bieżącego kompozytora. Następna nawigacja klientowa przechodzi przez pełne `location.href`; kliknięcie Reload jawnie przeładowuje stronę. Zmiana wersji ma pierwszeństwo przed nakładką ustawień.

`vite:preloadError`, odrzucone importy dynamiczne, klientowy `handleError` i błędy importu highlightera uruchamiają ten sam banner. Nie ma automatycznego reloadu przy takim błędzie, więc nie ma pętli odświeżeń ani nieoczekiwanej utraty szkicu. Starsze chunki są dostępne w oknie retencji.

Listener `vite:preloadError` nigdy nie wywołuje `preventDefault()`: Vite rozwiązałby wtedy nieudany import do `undefined`, a router SvelteKit czytałby z niego węzeł trasy (`Cannot read properties of undefined (reading 'component')`). Odrzucony import węzła trasy obsługuje SvelteKit: przy zmienionej wersji robi pełną nawigację, w przeciwnym razie `handleError` zwraca błąd ze `scope: "assets"`, a `+error.svelte` pokazuje „Could not load this page” z przyciskiem Reload (bez banera nowej wersji i bez ponawiania przez gateway). Gdy nie pobierze się start aplikacji (entry, root layout lub root error), `app.html` zamienia szkielet `#canopy-boot` na „Could not start …” z przyciskiem Reload; root layout usuwa ten element po zamontowaniu.

`live-source.ts` sam zamyka uszkodzony EventSource i otwiera nowy z opóźnieniami 1/2/4/8/16/30 s oraz jitterem 80–100%. Reguły backoffu i zatrzaskiwania stanu są wspólne z mobile (`client-state/connection-recovery`, [stany i przejścia](mobile.md#stany-połączenia-i-ponawianie)). Udane otwarcie z resynchronizacją zeruje backoff. Retry czeka w ukrytej/offline karcie; focus, widoczność, online i „Reconnect now” wznawiają je od razu z zerowym backoffem. Zdrowy strumień może działać w tle. Heartbeat ma watchdog 30 s; HTTP 200 bez ramki `ready` nie oznacza połączenia. Overview pobiera świeży stan po przerwie i buforuje równoczesne aktualizacje; wątek dostaje nowy snapshot. Status połączenia otwiera popover z aktywnością w stałym wierszu i ręcznym ponowieniem. Popover pozostaje otwarty podczas retry i powrotu połączenia.

W otwartym wątku i rozmowach botów baner stanu gatewaya jest bezpośrednio pod
nagłówkiem, przed osią czasu. Widok rozmowy uwzględnia jego wysokość, także
gdy tekst zawija się w wąskim oknie. Po odzyskaniu połączenia wiersz znika.
Na pozostałych stronach i podczas ładowania lub błędu trasy baner wyświetla
powłoka aplikacji.

Pierwsza porażka, również jawne SSE `failure` i nieudana resynchronizacja, pokazuje
Reconnecting… do 3 nieudanych prób lub 12 sekund bez sukcesu. Potem status przechodzi
w Gateway unavailable i pozostaje w nim do udanej resynchronizacji; kolejna próba,
focus ani ręczne ponowienie nie cofają go do Reconnecting…. Widok błędu trasy
stosuje początkowe okno 12 s. Otwarcie SSE overview czeka na gotowy model BFF,
zamiast powtarzać agregację; pełny overview i lista wątków mają deadline 10 sekund,
ale czytają wyłącznie lokalne rekordy, zatwierdzone lustra i cache. Żaden lokalny
odczyt nie czeka na I/O partnera. BFF rozdziela pule HTTP/2 dla zwykłych wywołań
unary, zakresów plików, strumieni synchronizacji, obrazu Preview i sterowania Preview. Każda z tych grup ma osobne połączenia
dla własnego domu i połączonych komputerów. BFF loguje nazwę nieudanego RPC i czas, bez danych żądania.
Błąd RPC z `canopy-error-scope: computer` (oraz starsze `UNAVAILABLE` z końcówką
„… disconnected”) daje HTTP 409 z zakresem komputera albo SSE `away`, bez globalnej
awarii. UI zachowuje ostatnie dane, a powód pokazuje przy komputerze zgodnie z tabelą
w [linked-computers.md](linked-computers.md#obecność-i-odwołanie).

Powłoka odpowiada 200 także bez gateway; początkowy HTML zawiera szkielet z właściwym schematem i geometrią. BFF zwraca szybko 502/503 dla niedostępnego gateway, a widoki błędów tras i nakładki ponawiają dane co 3 s w widocznej karcie oraz mają Try again. Przy istniejących danych aplikacja zachowuje ostatni stan i szkic podczas ponawiania SSE. Wywołania celowo czekające na worker, np. odświeżanie modeli i logowanie dostawcy, mają osobne dłuższe deadline'y.

Ustawienia Network access, Linked computers i Devices oddzielają wynik ostatniego
żądania od stanu usługi. Początkowy błąd kończy etykiety ładowania, wskazuje
niedostępne dane i udostępnia Retry; ponawianie blokuje przycisk do zakończenia
żądania. Nieudane odświeżenie zachowuje poprzedni snapshot z ostrzeżeniem, że może
być nieaktualny. Udana odpowiedź usuwa błąd. Wspólne podsumowanie Network access
przekazuje ten sam stan również na liście workerów i w kreatorze dodawania workera.
Instrukcja włączenia sieci wymaga potwierdzonego stanu off; nie zastępuje błędu
odczytu ani błędu uruchomienia usługi. Odczyty jednego zasobu nie nakładają się,
a spóźniony odczyt nie nadpisuje wyniku udanej zmiany ustawień.
Przerwa w połączeniu zachowuje również ostatnio potwierdzone capabilities gatewaya,
aby widoku błędu odczytu nie zastępować nieuzasadnionym żądaniem aktualizacji.

### Skill z wątku

W webie i Desktopie pod ostatnią ukończoną odpowiedzią wybierz **Use again → Save as skill**.
Możesz określić, którą procedurę z rozmowy chcesz zachować. Dopiero **Ask agent**
wysyła nową wiadomość do tego samego wątku w trybie **Read only**. Akcja wymaga
aktywnego połączenia, bezczynnego wątku na workerze, obsługi tego trybu przez
dostawcę i dostępnej biblioteki. Nie pojawia się m.in. dla wątku z profilem
piaskownicy ani dla samej zaimportowanej historii.

Pod odpowiedzią wybierz **Review skill**. Sprawdź nazwę, opis zastosowania
i instrukcje. Usuń dane prywatne przed zapisem. Jeśli format odpowiedzi odbiega
od oczekiwanego, pełny tekst pozostaje do edycji w polu instrukcji.
**Save to library** tworzy nowy wpis z plikiem `SKILL.md` przez `SaveLibrarySkill`.
Biblioteka jest współdzielona przez połączone komputery. Wpis nie ma przypisanych
komputerów ani agentów. Instalację można skonfigurować później w **Skills**.

### Agent environment

`GetAgentEnvironment` przyjmuje opcjonalną parę `preview_skill_id` i
`preview_skill_version`. Zwraca wskazany artefakt w `preview_skill_artifact`,
bez zmiany przypisania ani rewizji. Odczyt jest lokalny (biblioteka współdzielonej
konfiguracji), filtrowany właścicielem i ograniczony do nadal istniejącego skilla.
Brak wersji lub obcy/usunięty skill kończy się odmową; telefon nie zatwierdza
przywrócenia bez poprawnego podglądu.

Widok **Skills** (`/skills` w webie i Desktopie, dawniej Settings → Agent environment; na mobile nadal Settings → Agent environment) korzysta z `GetAgentEnvironment`,
`SaveInstructionDocument`, `DeleteInstructionDocument`, `SetEnvironmentTags`,
`PreviewAgentEnvironment`, `ResolveEnvironmentDrift`, `SaveLibrarySkill`,
`DeleteLibrarySkill`, `ResolveSkillDrift`, `PreviewSkillSource`, `AddSkillSource`,
`CheckSkillSource` i `ApplySkillSource`. BFF udostępnia
`/api/agent-environment` (GET/POST/DELETE), `/tags`, `/preview`, `/resolve` (POST).
Skille: `/api/agent-environment/skills` (POST/DELETE), `/skills/resolve` (POST).
POST `/api/agent-environment/skills/use-version` (`UseLibrarySkillVersion`) zleca
archiwizację wskazanych kopii skilla na jednym komputerze i instalację przypisanej wersji.
Żądanie zawiera rewizję, identyfikator raportu i token każdej kopii.
Źródła: `/api/agent-environment/skills/source/{preview,add,check,apply}` (POST).
Aktualizacja (2026-11-26): POST `/api/agent-environment/skills/installer`
(`RunSkillInstaller`) obsługuje interaktywny instalator w web/desktop. Sparowany
telefon wywołuje to samo RPC bezpośrednio przez Connect. Gateway dopuszcza
tylko własnego workera właściciela z `skill_installer_pty_v1`, ogłaszaną
w `EnvironmentWorker.skill_installer_supported` przy aktywnym łączu. Odpowiedzi
mają `Cache-Control: no-store`. Odczyt używa kursora bajtowego, wejście terminala
jest nietrwałe, a `collect` zwraca zweryfikowany artefakt bez zapisu do biblioteki.
Import nadal zatwierdza `SaveLibrarySkill` z bieżącą rewizją.
Workery innych komputerów grupy: GET `/api/workers/:id/environment` (`GetWorkerEnvironment`)
zwraca podgląd, raport, wyjątki maszyn, rewizję domu oraz wybór elementów zapisanej biblioteki.
PUT tego samego adresu (`SetWorkerEnvironmentOverride`) zmienia lub usuwa jeden wyjątek.
POST `/api/workers/:id/environment/skills/archive` (`ArchiveWorkerSkill`) przyjmuje
`target_id`, `archive_token` i `expected_revision` z raportu domu. Zwraca
`WorkerEnvironmentResponse` dla workera wskazanego w URL. Kolejny raport workera zawiera
wynik operacji.
POST `/api/workers/:id/environment/skills/preview` (`PreviewWorkerSkill`)
przyjmuje te same pola z raportu wskazanej lokalnej kopii i zwraca jej artefakt
do przeglądu. Dla folderu blokującego instalację podgląd zawiera w żądaniu również
`skill_id` z raportu i wymaga obsługi importu konfliktów przez workera.
Zapis przejrzanych plików korzysta z `SaveLibrarySkill`.
`WorkerEnvironmentOverride.item` jest globalnym kluczem biblioteki; `version_hash` skilla wskazuje
treść niezależnie od lokalnych numerów wersji. Plugin nie obsługuje przypinania wersji per worker.
Żądanie wymaga rewizji odczytanej z domu, a gateway po obu stronach sprawdza łącze i właściciela workera.
Preview/check mają deadline 125 s (resolver 120 s), nie zwykłe 3 s klienta BFF.
Preview zamraża commit i pliki przez 30 minut; add/apply wymagają jawnego
zatwierdzenia i bieżącej rewizji. Check zapisuje metadane kandydata i zmienia
rewizję; klient pobiera ją przed apply także przy równoczesnym odświeżeniu SSE.
Upload folderu używa base64 w JSON, więc produkcyjny web oraz proxy wymagają
`BODY_SIZE_LIMIT=50M` dla limitu 25 MiB plików. ZIP ma osobny limit 10 MiB.
Każda mutacja wymaga bieżącej `expected_revision`; konflikt daje HTTP 409 i nie
nadpisuje równoczesnej edycji. Draft preview nie zapisuje ani nie synchronizuje
treści. `OverviewUpdate.agent_environment_changed` (820) odświeża widok statusu
bez zamykania edytora. Wszystkie zasoby są filtrowane po właścicielu w gateway;
współdzielone workery pozostają poza zakresem plików globalnych. Szczegóły i limity:
[agent-environment.md](agent-environment.md).

## 6. Ograniczenia na teraz

### Przyrostowy odczyt historii botów

`WatchBotConversationRequest` i `ReadBotExchangeRequest` przyjmują opcjonalne
`incremental` (1100) oraz nieprzezroczysty `cursor` (1101). Bez opt-in odpowiedź
pozostaje pełna. Nowy klient starego gatewaya otrzymuje pełną odpowiedź bez kursora.
Kursor obejmuje właściciela (przez osobną epokę), rodzaj i identyfikator widoku oraz
rewizję trwałego dziennika kluczy `bot_view_changes`. Sam `seq` nie wystarcza:
wiadomość może zostać poprawiona, usunięta albo zmienić prezentację po błędzie tury.

Gateway czyta historię i zegar w jednej transakcji repeatable read. Delta zawiera
upserty `messages`, `removed_message_ids`, `base_cursor` i nowy `cursor`; klient
sprawdza zgodność bazy przed atomowym zastosowaniem. Usunięcia wykonuje przed
upsertami. Brak ciągłości (retencja 10 000 zmian, luka), obca epoka, inny widok lub
przeniesienie bota dają pełny stan. Autoryzacja właściciela jest sprawdzana przed
wyborem delty; kursor nigdy nie stanowi uprawnienia.

Stan sterowania rozmowy (bot i jego konfiguracja, read/unread, karty, rutyny,
przypomnienia, tekst bieżący i status) ma digest SHA-256 w kursorze. Przy zgodności
`controls_unchanged` potwierdza zachowanie tych pól; przy zmianie zastępuje je pełny
aktualny zestaw. Dotyczy to również kart z wątków lokalnych i z połączonych domów,
które mają własne źródła prawdy. Żadna karta z cache nie jest aktywna przed
potwierdzeniem bieżącej subskrypcji. Dziennik przechowuje wyłącznie identyfikatory;
nie kopiuje checkpointów modelu, konfiguracji dostawców ani sekretów connectorów.
Wymiany analogicznie potwierdzają digest konfiguracji `participants`; pole
`controls_unchanged` (1105) zachowuje ten zestaw bez ponownego przesyłania.

Zdalne boty i wymiany przekazują kursor do domu przez istniejącą trasę stage 2.
Nie zmienia to wersji łącza. Starszy dom ignoruje nowe pola i wysyła pełną historię;
offline odczyt nadal korzysta z lustra, bez prawa do wykonywania akcji.

Web utrzymuje rozmowy i wymiany w pamięci SPA, bez IndexedDB. Mobile zapisuje
`BotCachedView` (projekcję oraz kursor) w prywatnych atomowych plikach protobuf.
Oba używają wspólnego reducera, który odrzuca deltę bez dokładnej bazy; po błędzie
klient ponawia odczyt bez kursora. Osobny budżet botów wynosi 16 widoków / 32 MiB,
8 MiB na wpis; mobile ma dodatkowo 6 widoków / 16 MiB w pamięci. Odpowiedzi na
zgody wymagają live oraz pending karty w bieżącej projekcji, również w granicy
wywołania mutacji. Unpair/revocation czyści oba cache; lista botów usuwa chat i
wymiany botów niedostępnych, zarchiwizowanych albo przeniesionych.

### Preferencje General i aktualizacje

Pozycja czytania wątku jest stanem urządzenia, bez RPC i synchronizacji konta.
`DeviceViewPreferences.threadScroll` w istniejącym `canopy.client-view.v2.<scope>`
zachowuje najwyżej 100 ostatnio odwiedzonych wątków: podążanie za końcem albo
stabilny klucz elementu i offset wewnątrz niego. Zapis działa w pamięci i lokalnym
storage; odpowiedź jest identyfikowana przez wiadomość, nawet gdy jej stały slot
zaczyna pokazywać kolejną wiadomość. Tło i wyjście z widoku utrwalają ostatnią pozycję.
Powrót do wątku oraz
reload odtwarzają kotwicę tylko w już załadowanym oknie. Fold i grupa zawierające
kotwicę otwierają się przed pomiarem. Brak elementu lub kotwica poza tym oknem
oznaczają powrót na koniec, bez dodatkowego
pobierania historii. Nowe wątki i czytelnicy podążający za końcem widzą najnowszą
wiadomość, także po aktualizacjach w tle. Odtworzenie nie animuje przewijania;
feed czeka ukryty na pomiar właściwych wierszy, a czytanie historii zaczyna się
ze zwiniętym kompozytorem i dostępnym „Jump to latest”. Korekty wysokości nie
są gestem czytelnika i nie wyłączają podążania. Snapshot dogrzanego cache nie
oznacza obserwowanego na żywo zakończenia pracy i nie uruchamia przejścia do
początku długiej odpowiedzi.

`DeviceViewPreferences.threadSortMode` przechowuje lokalnie `activity`, `created`
albo `custom`; brak wartości inicjalizuje `activity`. Wybór nie jest polem ustawień
konta ani wspólnej konfiguracji. Domyślny tryb pozostaje „Last activity”, ale używa
`Thread.last_reply_at` (ostatnia zakończona wiadomość agenta), z fallbackiem do
utworzenia przed pierwszą odpowiedzią. Wysłanie wiadomości, start tury i zmiana
statusu nie podnoszą wątku. „Created” sortuje po `created_at`, najnowsze najpierw.

„Custom” korzysta z `sidebar_order_key`; nowe wątki zaczynają na górze, stare bez
klucza zachowują kolejność utworzenia. `ReorderThread` przyjmuje id przenoszonego
wątku i opcjonalne `after_thread_id` / `before_thread_id`. Odpowiedź oraz overview
zawierają jeden zmieniony wątek, bez pobierania listy. Puste obie granice oznaczają
górę. Serwer waliduje wszystkie id w zakresie właściciela. Szczegóły migracji:
[data-model.md](data-model.md).

Sekcje Pinned, Needs attention, grupy projektów, Working i Not started by you pozostają rozłączne.
Wybrany tryb porządkuje wątki **wewnątrz** każdej sekcji; kolejność projektów ma
nadal własne ustawienie. Przeciąganie ręczne nie zmienia projektu ani stanu pracy
i nie przekracza nagłówków, z wyjątkiem przypinania/odpinania. Archiwum zachowuje
dotychczasową kolejność archiwizacji. Zagnieżdżone wątki boczne zachowują drzewo;
przypięte boczne można porządkować jak pozostałe korzenie.

Przyciski „Sort threads” i „Filter threads” obok wyszukiwania otwierają osobne
popovery. W filtrze można wybrać kilka projektów lub workerów. Wątek musi pasować
do zaznaczeń w obu kategoriach i do wyszukiwania. Ikona pokazuje łączną liczbę
wybranych projektów i workerów. „All projects” i „All workers” czyszczą wybór
w danej kategorii, a „Clear filters” w pustej liście czyści obie kategorie.
Na wąskim ekranie filtr otwiera się w dolnym arkuszu. Wybór workera używa
`Thread.worker_id` (z kwalifikatorem domu dla połączonego komputera) i obejmuje
listę aktywną, Snoozed i archiwum, wraz z jego licznikiem. Archiwum przyjmuje
powtarzalny parametr `workerId` w BFF (`worker_ids` w gRPC), a kursor strony
jest związany z tym wyborem. Pusty wybór obejmuje także wątki bez workera.
Klient udostępnia wybór workerów, gdy gateway zgłasza `archive_worker_filter`
w `GetClientCapabilities`. Starszy gateway obsługuje dotychczasowy filtr projektów.
W web i desktopie przeciąganie myszą zaczyna się po ruchu o 6 px. Sam klik otwiera
wątek, a Escape anuluje gest. Podczas przeciągania u góry listy pojawia się strefa
przypięcia, także przed pierwszym przypięciem. Upuszczenie tam lub na przypięty
wiersz przenosi wątek do Pinned. Przy sortowaniu „Last activity” i „Created” o jego
miejscu w sekcji decyduje wybrany tryb. Te gesty zapisują wyłącznie przypięcie.
Wyciągnięcie wątku z Pinned do jego sekcji respektuje `confirm_unpin`.

W „Custom” karta przez cały gest podąża za wskaźnikiem w punkcie chwycenia.
Wiersz docelowy odsuwa się przy zaznaczonej krawędzi, a po zwolnieniu przycisku
karta osiada we wskazanym miejscu. Krawędzie
listy pozwalają przewijać ją podczas przeciągania. Po zapisie widoczne wiersze
przesuwają się na nowe miejsca z uwzględnieniem systemowej preferencji ograniczenia
ruchu. Menu udostępnia „Move up/down/to top/to bottom”, a wiersz z fokusem obsługuje
Alt+↑/↓/Home/End.

W Custom wątki są uporządkowane osobno według domu (lokalne najpierw, potem id
komputera). Zdalna kolejność jest widoczna, ale edytowalna tylko w domu wątku;
nie ma przenoszenia kluczy pomiędzy niezależnymi bazami. Przypięcia zdalnych wątków
pozostają dostępne w istniejącym menu. Zmiana klucza jest zwykłą deltą metadanych.

Filtry projektów i workerów, grupowanie i kolejność projektów, widoczność i pozycja sekcji Working, rozwinięcie archiwum
wątków/botów, szerokość i zwinięcie sidebara oraz geometria paneli wątku i PR
należą do urządzenia i gatewaya (`DevicePreferences`,
`canopy.client-view.v2.<scope>` w profilu web/desktop; stary `canopy:preferences:view`
służy tylko migracji). Otwarcie archiwalnego wątku rozwija
archiwum wyłącznie w tym profilu. Pierwszy odczyt inicjalizuje brakujące wartości ze
starych pól konta, kolejne zmiany konta ich nie nadpisują. Stare pola proto pozostają
dla zgodności ze starszymi klientami; nowe klienty nie zapisują do nich zmian widoku.
Synchronizacja połączonych komputerów pomija te pola, także gdy zostały w starszym
rekordzie konfiguracji. Pozostała klasyfikacja ustawień: [settings-map.md](settings-map.md).

`UserSettings.general` (900), przypięcia w `sidebar` i `cli_updates` (901)
są zapisywane w istniejącym JSON właściciela, przez `expected_version`.
Gateway nadal akceptuje i waliduje starą kolejność projektów dla zgodności;
nowe klienty zapisują ją lokalnie. Waliduje też częstotliwości CLI (0, 60, 360, 1440,
10080 minut). `SetWorkerCliUpdateSettings` wymaga właściciela workera i aktualnej
wersji konfiguracji; brak interwału usuwa nadpisanie i przywraca domyślne konta.
Efektywna wartość trafia do `WorkerConfig.cli_update_check_minutes` (900).
Metadane workera zawierają ostatni i następny termin sprawdzenia wersji CLI.

Appearance i Diffs zapisują dodatkowe preferencje urządzenia w walidowanym
`canopy:preferences:*`. Czcionka interfejsu skaluje rem od bazowych 14 px, a rozmiar
monospace jest niezależny; terminal zachowuje wysokość wiersza zgodną z wirtualizacją.
Podglądy używają Markdown, Diff i Terminal z wątków. LaTeX renderuje KaTeX z
`trust: false`, ścisłą walidacją oraz limitami rozwinięć/rozmiaru; nie wykonuje HTML
wiadomości. Wyłączenie przywraca źródło. Preferencje diffów obejmują rzeczywiste
FileDiffEntry i bloki diff. Pasek podglądu w Appearance → Typography zapisuje tę samą
wartość układu co Diffs → Diff viewer.
Ukrywanie whitespace pomija wyłącznie całe równoważne ciągi zastąpień; zachowuje
zmiany mieszające whitespace z treścią. Kopiowanie nadal używa oryginalnego źródła.

General przechowuje powiadomienia i format czasu w localStorage tego profilu.
Powiadomienia powstają wyłącznie z przejść na żywo istniejących wątków w strumieniu
właściciela; snapshot/reconnect nie alarmuje. Treść alertu systemowego jest stała
(bez nazwy wątku i wiadomości). Web wymaga zgody Notification API po akcji
użytkownika; desktop używa walidowanego IPC z zaufanej ramki. Częstotliwość
aktualizacji desktopu pozostaje w store main Electron, poza ustawieniami konta.

Keybindings przechowuje nadpisania w walidowanym `canopy:keybindings:v1`, per profil
przeglądarki/origin. Rejestr dekoruje komendy rzeczywistymi skrótami, zachowując
domyślne przypisania do resetowania. Zagnieżdżone komendy mają identyfikator z drogą
rodzica; osobny katalog opisuje także kompozytor, cytowanie i picker modeli.
Edytor normalizuje Mod zgodnie z platformą, wykrywa konflikty nakładających się
kontekstów i blokuje zastrzeżone skróty przeglądarki. Nagrywanie nie wykonuje komend.
Kompozytor respektuje wybrane skróty po obsłudze nawigacji edytora; bloki kodu
zachowują zwykły Enter jako nową linię.

Lista w web i desktopie jest wirtualizowana w przewijanym panelu ustawień
(`WindowedList`): DOM zawiera wiersze w pobliżu widoku, a fokus klawiatury
pozostaje zamontowany. Wiersz komendy ma jedną linię w szerokim panelu: nazwę,
kontekst działania i skróty jako zwarte chipy klawiszy. Klawisze w chipie otwierają
edycję, a × usuwa skrót. Wąski panel przenosi kontekst i skróty pod nazwę.
Wyszukiwarka i Restore device defaults dzielą jeden pasek.

- **Jeden użytkownik deweloperski** (`CANOPY_DEV_USER_EMAIL`). Logowanie powstanie w SvelteKit (sesja w cookie `HttpOnly`), a tożsamość użytkownika trafi do gateway w metadanych wywołania z tokenem usługi.
- **Jedna instancja gateway** (`Hub` w procesie).
- Workery dodaje kreator Settings → Workers; administracyjny `worker add` pozostaje w CLI. Instancje dostawców (globalne, włączane per worker), ich zmienne i modele są w UI.

## Playful mode

**Settings → Appearance → Interface → Playful mode** jest domyślnie włączony.
Wyłączenie jednym kliknięciem lub dotknięciem wyłącza wskazówki dla agenta,
cytaty, poświatę i animacje na tym urządzeniu. **Reset appearance** przywraca
włączony tryb.

### Wskazówki dla agenta

Kompozytor wysyła oryginalną treść oraz stan przełącznika z chwili wysyłki.
Gateway rozpoznaje pięć poleceń w tekście użytkownika. Przy przekazaniu
wiadomości do workera dodaje jeden akapit z prefiksem `[canopy]`.

| Fraza | Wskazówka |
| --- | --- |
| `orchestrate` | Kieruj pracą. Rozdziel jasno określone zadania między dostępnych subagentów, nadzoruj postęp i zależności, usuwaj przeszkody, oceń wyniki, połącz je i sprawdź całość. |
| `ultrathink` | Przed decyzją sprawdź założenia, ograniczenia i zależności. Porównaj możliwe rozwiązania i ich koszty, poszukaj kontrprzykładów i przyczyn niepowodzenia. |
| `swarm it` | Podziel niezależne części zadania między subagentów lub workerów i wykonaj je równolegle, jeśli ma to sens. |
| `zerg it` | Rozpocznij równolegle każdą niezależną część tak szybko, jak to możliwe. Użyj maksymalnej sensownej liczby subagentów lub workerów w granicach zasobów i uprawnień. Zachowaj kolejność zależnych kroków. |
| `megacook` | Przeanalizuj zadanie dogłębnie, sprawdź przypadki brzegowe i wynik, dopracuj szczegóły bez skrótów. |

Wielkość liter i liczba spacji między słowami nie mają znaczenia. Gateway
pomija kod Markdown, cytaty, wzmianki, rozpoznane linie logów, proste przypisania
i bezpośrednie zaprzeczenia, np. `do not orchestrate`. Skróty działają razem.
Powtórzenie frazy lub użycie kilku wariantów `ultrathink` nie powiela wskazówki.
`zerg it` zastępuje `swarm it`. Obie frazy pokazują wtedy wskazówkę dla `zerg it`.
Losowanie, przerwy i ograniczenie ruchu nie wpływają na wskazówki.

Kompozytor i gateway korzystają z tych samych reguł i tekstów w
`@canopy/domain/playful-prompts`. Przed wysłaniem można najechać na podkreśloną
frazę, dotknąć jej lub w Web i Desktop ustawić w niej kursor strzałkami.
**Agent instruction** pokazuje dokładną angielską wskazówkę dla tej frazy.
Nagłówek powtarza wybrany skrót i ikonę z jego animacji. Ramka i nazwa mają
kolory frazy, a tekst instrukcji zachowuje kolor tekstu w bieżącym motywie.
Podgląd znika przy pisaniu. Dopisek z prefiksem nie pojawia się w kompozytorze
ani w wiadomości użytkownika.

Zasada obejmuje pierwszą wiadomość nowego lub bocznego wątku, kolejne wiadomości,
zmianę dostawcy, kolejkę i dopisanie do trwającej tury. Ponowienie używa
zapisanej decyzji. Zapis edycji w kolejce ustala wskazówki od nowa na podstawie
poprawionego tekstu i ustawienia na urządzeniu, z którego pochodzi edycja.
Przy wyłączonym trybie gateway przekazuje tekst bez dopisku. Treść szkicu,
wiadomości i kopii pozostaje taka sama w obu trybach. Wskazówki nie zmieniają
modelu, uprawnień ani limitów i same nie uruchamiają subagentów.

Dla [zewnętrznego klienta MCP](external-mcp.md#wiadomości-z-mcp) gateway domyślnie
włącza skróty. Przed przekazaniem żądania do gatewaya wątku ustala `via_mcp`
na podstawie nasłuchu. Pomija wartość podaną przez klienta UI. W odpowiedzi
`Thread.created_via_mcp` zasila oznaczenie **MCP** na liście i w nagłówku,
a `Turn.via_mcp` i `Steer.via_mcp` sterują etykietą **Via MCP** nad wiadomością.

Przy wysyłce gateway [zapisuje pozycje fraz i ich instrukcje](transcript.md#5-zapis-po-stronie-gateway).
W historii Web, Desktop, iOS i Android odczytują `Turn.playful_shortcuts` lub
`Steer.playful_shortcuts`. Dymek pokazuje kolory i podkreślenie bez ponownego
wyszukiwania skrótów i bez animacji. Kliknięcie lub dotknięcie frazy otwiera
**Agent instruction** z zapisaną wskazówką. W Web i Desktop można też przejść
do skrótu klawiszem Tab, otworzyć podgląd Enterem lub spacją i zamknąć go
klawiszem Escape. Edycja w kolejce zastępuje wyróżnienia i ich wskazówki.
Późniejsza zmiana ustawienia na urządzeniu nie wpływa na historię. Wiadomości
bez zapisanych pozycji, w tym wysłane przez starszy gateway, pozostają bez wyróżnień.

### Efekty i cytaty

- Podświetlenie obejmuje pierwsze trzy trafienia oraz pierwsze wystąpienie
  każdego pozostałego skrótu. Zmiana frazy usuwa podświetlenie.
  Web i Desktop używają CSS Custom Highlight API bez modyfikowania tekstu
  edytora. W przeglądarkach bez tego API tekst zachowuje zwykły kolor.
- `swarm it` i `orchestrate` wywołują rój kursorów, `megacook` płomienie, a `zerg it` bieg
  pikselowych stworków. Przy `ultrathink`, `ultra think`, `ultra-think`, `think hard`,
  `think harder`, `think even harder`, `think really hard`, `think very hard`
  i `think deeply` fala kropek zapala żarówkę. Efekt nie zmienia ustawień modelu.
- Animacja trwa około sekundy. Pomiędzy animacjami muszą minąć 3 sekundy,
  a dla tego samego efektu 2 minuty. Wszystkie warianty z żarówką dzielą
  jedną przerwę. Poświata pozostaje także w czasie przerwy.
  Ograniczenie ruchu w systemie lub w Canopy wyłącza animacje i poświatę,
  zachowując statyczne podkreślenie i podgląd.
- Przy pustym polu może zmienić się podpowiedź. Po 30 minutach bezczynności
  **Back to work** ustawia fokus w polu. Podczas pracy po 45 sekundach może
  zmienić się ogólny podpis **Thinking…**. Konkretne działania agenta zachowują
  swoje etykiety.
- Cytaty mają ikonę powiązanej czynności. W kompozytorze pojawiają się na
  5 sekund po zmianie modelu i zamknięciu selektora, utworzeniu kopii przez
  **Fork from here**, cofnięciu rozmowy lub potwierdzeniu wysłania `!git commit`.
  Cytat przy Git nie przesądza o wyniku polecenia. Odpowiedź na **Undo** wymaga
  przywrócenia tej samej zmiany w ciągu 15 sekund.
- Gdy liczba pracujących subagentów wzrośnie do trzech, cytat może pojawić się
  przy liczniku. Gdy na jednym lokalnym workerze zacznie pracować co najmniej
  czterech, możliwy jest wariant o obciążeniu komputera. Samo otwarcie wątku
  i spadek liczby agentów nie uruchamiają cytatu. Pytanie subagenta go ukrywa.
- W raporcie użycia cytat przy niezerowej sumie może pojawić się tylko po
  przełączeniu z **Cost** na **Tokens**. Od miliona tokenów wejściowych
  i wyjściowych łącznie ma osobny wariant. Otwarcie i odświeżenie raportu
  nie wywołują losowania. Cytaty przy licznikach znikają po 8 sekundach
  lub wcześniej, jeśli zmieni się kontekst.
- Wspólny moduł `@canopy/client-state/playful` losuje tekst tylko w odpowiednim
  kontekście (4–25%). Po nieudanym losowaniu ta sama kategoria czeka minutę.
  Po wyświetleniu tekstu kolejny może się pojawić po 5 minutach, a z tej samej
  kategorii po 30–120 minutach. Wyjątkiem jest powiązane **Undo**. Web i Desktop
  zapisują w `canopy:playful:*` tylko czasy zakończenia przerw, wspólne dla kart
  profilu. Przy braku dostępu do pamięci przeglądarki limity działają w pamięci karty.

## Wybory następnej tury

**Fork from here** i **Fork thread** odczytują wybór przy kliknięciu.
Web i Desktop wysyłają do `POST /api/threads/[threadId]/fork` identyfikator
`turnId` i opcjonalne `forkSelection` z dostawcą, profilem, modelem, wysiłkiem
i szybkością. BFF przekazuje je w `CreateThreadRequest.fork_selection` (192).
Gateway sprawdza model dla profilu sesji, z której tworzy [fork](threads.md#fork-od-tury-fork-from-here).
Zwykłe pola modelu w `CreateThreadRequest` pozostają pomijane dla forka głównego.
Starszy gateway pomija nowe pole.

Przy wysyłaniu odpowiedzi na pytanie asynchroniczne w wątku web i Desktop
odczytują bieżący wybór z kompozytora tego wątku. Pole `answerSelection` w
`POST /api/interactions/[requestId]` ma ten sam format co `forkSelection`.
BFF przekazuje je w `AnswerInteractionRequest.answer_selection` (10).
[Gateway stosuje wybór](agent-bus.md#pytania-platformy-ask_user-i-get_answers)
tylko wtedy, gdy odpowiedź rozpoczyna nową turę. Szkic wiadomości pozostaje w kompozytorze.

Podczas tworzenia wątku web i Desktop pokazują tryb z wysłanego formularza
(na czas ponowienia z jego zapisanej kopii). Obejmuje on także tryb odziedziczony,
który nie musi występować w szkicu. Bez formularza widok przygotowania pokazuje „Unknown”.

`Thread.last_user_turn_choices` zawiera model, wysiłek, tryb uprawnień, id i czas
utworzenia (`created_at`, z `Turn.queued_at`) ostatniej własnej tury użytkownika. Gateway odczytuje je z `turns`, także poza aktualną stroną
historii. Pomija tury agentów i dostawcy, polecenia shell, odziedziczone tury forka
oraz wycofane wejścia. Dla niewysłanej jeszcze tury w kolejce rozwiązuje brakujące
nadpisania z ustawień wątku; po rozpoczęciu używa wartości zapisanych przy starcie.
Pole jest dostępne w snapshotach i zmianach `WatchThread`, a także w lekkich
metadanych `GetThread`, list, overview i wyszukiwania. Zapytanie skorelowane z wątkiem
odczytuje wyłącznie wybory, bez treści transkryptu. Obowiązuje zakres właściciela wątku.
Lustro połączonego komputera zachowuje wybory również w projekcji metadanych.

Kompozytory web i mobile przywracają model i wysiłek z jawnego wyboru w szkicu,
ostatniej tury użytkownika albo ustawień wątku, w tej kolejności. Jawnie zapisany
tryb uprawnień wątku (`Thread.permission_mode_selected`) ma pierwszeństwo przed
historią u wszystkich dostawców. Po takim zapisie kompozytor bez wyboru w szkicu zostawia `SendMessage.permission_mode`
puste, a gateway rozstrzyga tryb przy starcie tury.
Jawny wybór w szkicu może ustawić uprawnienia swojej wiadomości. Wątki bez zapisanego
jawnego wyboru nadal odtwarzają tryb ostatniej własnej tury. Niewysłany szkic pozostaje
w lokalnym trwałym magazynie klienta.

Model usunięty lub ukryty w aktualnym katalogu ustępuje dostępnemu modelowi
z ustawień wątku, a następnie domyślnemu modelowi jego instancji. Gdy dom wątku
potwierdza `Thread.canSwitchProvider`, kompozytor oferuje też dostępne instancje
workera zgodne z uprawnieniami i zapisanym sandboxem. Wybór innej instancji
kieruje wiadomość do kolejki, także przy tej samej nazwie modelu. Podczas oczekiwania
`Thread.pendingProviderSelection` ustawia model kolejnych wiadomości na cel zmiany. Wznowienie
po niepewnej dostawie używa zapisanego celu i oczekiwanej sesji. Starszy
dom lub worker zachowuje wybór w obrębie bieżącego profilu. Wpis zmiany
w transkrypcie pokazuje nazwy obu instancji i rozwijany opis przekazanego
kontekstu, jeśli gateway go podał. Nieobsługiwany wysiłek ustępuje
domyślnemu wysiłkowi modelu albo pustemu; pigułki pokazują zastosowane wartości.
Preferencja steer/kolejka pozostaje osobnym ustawieniem użytkownika.

W istniejącym wątku Codexa web/desktop zapisuje wybór z pickera przez `UpdateThread`, także
z karty oczekującej zgody. Tryb wątku obejmuje również tury po pobudce wynikiem CI.
Natywna kontynuacja [celu Codexa](goals.md) korzysta z ostatniej polityki przekazanej sesji.
Steer dołącza do bieżącej tury z jej uprawnieniami. „Next turn” oznacza, że tryb następnej tury
różni się od działającej lub tryb działającej tury jest jeszcze nieznany.

Przed pierwszym takim wyborem kompozytor zachowuje tryb szkicu lub ostatniej ręcznej tury
jako wybór wiadomości. Gdy różni się on od trybu wątku, etykieta „This message” pokazuje
zakres wyboru. Po zapisaniu ustawienia stary lub przejęty szkic nadal może zawęzić uprawnienia
swojej wiadomości. Ponowienie już wysłanego żądania zachowuje jego tryb i klucz idempotencji.

W web/desktop picker uprawnień bieżącej tury Claude na workerze
z capability `claude_live_permissions_v1` (`Worker.claude_live_permissions`)
pokazuje rzeczywisty `Turn.permission_mode`, zachowuje poprzedni wybór do
potwierdzenia zmiany i zapisuje nowy wybór szkicu dopiero po sukcesie. Kontrolka
pozostaje dostępna także przy oczekującej zgodzie. Pytania do użytkownika nie
są automatycznie rozstrzygane. Gdy Claude sam podejmuje pracę po zadaniu w tle,
zdarzenie startu i późniejszy snapshot mogą nie podawać trybu tury.
Przy braku trybu („Unknown”) picker nie zaznacza żadnej opcji. Wybór Ask first
nadal wysyła żądanie zmiany tej tury. Full access wymaga potwierdzenia.

Polecenie **Permissions…** w palecie poleceń pozwala sprawdzić i zmienić domyślne
uprawnienia wątku Claude (`Thread.permission_mode`). Zmiana na żywo dotyczy
tylko tury i szkicu. Tura uruchomiona przez gateway bez własnego trybu (np. po wyniku CI)
korzysta z domyślnych uprawnień wątku. „Next” pokazuje tryb następnej wiadomości,
jeśli różni się od bieżącego albo bieżący jest nieznany, także przed pierwszym
zapisem przez `UpdateThread`. Po takim zapisie ponowny wybór bieżącego trybu
może ustawić wyjątek dla następnej wiadomości. Sam odczyt widoku niczego nie zapisuje.
Gdy picker pokazuje wyjątek zamiast uprawnień
działającej tury, web/desktop oznacza go „This message”. Dla Groka i workerów
Claude bez tej capability wybór kompozytora obowiązuje od następnej tury.
Szczegóły: [protocol.md](protocol.md#modele-effort-i-steer).

### Domyślne nowego wątku

Settings → Threads → New threads → Agent ma opcję **Last used**. Web/desktop i mobile
odtwarzają dostawcę, profil, model i zgodny wysiłek ostatniej własnej tury użytkownika,
porównując `created_at` wyborów, nie późniejszą aktywność agenta ani kolejność listy.
`ThreadDefaults.use_last_agent` (8) jest opcjonalny: brak przy pustym dostawcy użytkownika
oznacza Last used; wcześniej zapisany jawny dostawca pozostaje stałą preferencją.
`false` z pustym dostawcą oznacza Any available. W projekcie brak oznacza dziedziczenie,
jawny dostawca ustala całą jednostkę dostawca/profil/model, `true` wybiera Last used,
a `false` z pustym dostawcą nadpisuje użytkownika przez Any available.
Ustawienie synchronizuje się między urządzeniami i połączonymi komputerami.

`GetOverviewResponse.last_used_agent` (4) daje lekki punkt startowy z ostatnim wyborem,
również z zarchiwizowanego wątku lub projektu. Nie obejmuje usuniętych wątków.
Klienci porównują go z bieżącymi metadanymi wątków; bieżący wiersz tego samego id ma
pierwszeństwo, także po wycofaniu wiadomości. Gateway scala punkt startowy z lustrami
połączonych komputerów; lustro odświeża go po zmianie ostatniego wyboru.

Jawne wybory szkicu mają pierwszeństwo. Model jest dopasowywany także przez alias
lub rozwiązany identyfikator. Niedostępny model ustępuje domyślnemu modelowi tej samej
instancji; niedostępna instancja — dostępnym domyślnym. Wysiłek wraca tylko dla tej
samej instancji i gdy model go obsługuje. Reset wysiłku w szkicu wybiera domyślny modelu,
bez ponownego dziedziczenia poprzedniego wysiłku. Uprawnienia nadal pochodzą z ustawień
użytkownika/projektu lub jawnego szkicu; Last used ich nie przenosi.

Picker modelu nowego wątku otwiera Ulubione, jeśli dostępne modele mają ulubione;
przy braku ulubionych pokazuje instancję wybranego modelu. Wyszukiwanie nadal obejmuje
wszystkie dostępne modele. Pozostałe kompozytory zachowują dotychczasową kartę instancji.

## Strony historii i trwałe kursory

Poniższy kontrakt wątków dotyczy starszego watcha bez `sequence`. Nowe klienty
używają niezależnych okien tur i itemów oraz `sync_cursor`, opisanych przy
`WatchThread` powyżej.

Nowy klient ustawia `page_size` w `WatchThread`, `WatchBotConversation` i
`ReadBotExchange`. Zero zachowuje pełną historię dla starszych klientów;
starszy gateway ignoruje nowe pola i nadal zwraca pełny stan. Gateway ogranicza
stronę do 100 tur lub wiadomości. Aktualne karty, kolejka, cel i konfiguracja
nagłówka pozostają kompletne, niezależnie od strony historii.

Wątki zwracają całe tury, łącznie z odziedziczonymi itemami, segmentami pracy
i stopkami. `history_before_turn_id` jest stabilną granicą następnej strony,
`history_has_more` informuje o starszej treści. Kolejne otwarcie watcha z
`before_turn_id` pobiera poprzednią stronę; klient odbiera pierwszą odpowiedź
i zamyka ten pomocniczy watch. `target_item_id` pobiera okno od tury wskazanego
itemu do końca. `history_version` identyfikuje łańcuch forków i przeniesioną
historię; niezgodna wersja lub brak granicznej tury daje świeży ogon
z `history_reset`, zamiast doklejenia obcej historii.

Przy wznowieniu głównego watcha klient przekazuje `from_turn_id` (najstarszą
załadowaną turę, włącznie) oraz `history_version`. Jeśli gateway musi zastąpić
cache pełnym snapshotem, odczytuje całe to okno do najnowszej tury, zamiast
ucinać wcześniej doładowane strony do domyślnego ogona. Nieistniejąca wskazana tura lub
zmiana wersji zwraca świeży ogon z `history_reset`.

Boty i wymiany używają `before_seq` z `history_before_seq`. Numery wiadomości
nie przesuwają się po nowej wiadomości ani edycji. Strona czyta jeden snapshot
MVCC razem z checkpointem. Przy prośbie o starszą stronę klient przekazuje
także swój kursor; luka dziennika, inna epoka lub reset historii zwracają
świeży ogon z `history_reset`. Aprobaty nie są stronicowane ani aktywowane
przez odczyt pomocniczej strony: wymagają potwierdzonego głównego watcha.

Cache utrzymuje ciągłe załadowane okno i atomowy kursor. Dołożenie starszej
strony nie przesuwa kursora głównego watcha i nie zastępuje już otrzymanych
nowszych wierszy. Delty poza załadowanym oknem są pomijane; starszą treść
klient odczyta z gatewaya, gdy do niej dojdzie. Reconnect używa dotychczasowego
kursora dziennika, a niemożliwa resynchronizacja zastępuje okno nowym ogonem.
W wątku z kursorem sekwencyjnym klient porównuje seq zwróconej strony
z ostatnim seq głównego watcha. Tylko jeśli watch zdążył wyprzedzić stronę,
wznawia od jej seq. Wątek ze starszym protokołem oraz rozmowy z botami
i wymiany wznawiają watch od kursora sprzed odczytu strony.
Wszystkie odczyty, granice i itemy pozostają w zakresie właściciela w gatewayu.

Web i mobile proszą o 24 tury starszej historii wątku lub 50 wiadomości. W web pomocnicze
`GET /api/threads/:id/history?before=…&version=…` i `/api/bots/:id/history?before=…&cursor=…`
zamykają watch po pierwszym stanie; wymiany używają `GET /api/bot-exchanges/:id?before=…&incremental=1&cursor=…`.
`VirtualFeed` kotwiczy widoczny wiersz przy dołączaniu starszej treści.
Rozmowy z botami i wymiany w web/desktop pobierają starszą stronę automatycznie
w pobliżu granicy wiadomości. Subskrypcja czatu zachowuje powiększone okno
w pamięci podczas wznowienia, niezależnie od zapisania go w cache.
Cytat w czacie bota odczytuje starsze strony aż do znalezienia źródła i odsłania
jego wiersz w `VirtualFeed`. Cytat w wątku pobiera okno przez `target_item_id`
przed rozwinięciem folda i przewinięciem do celu.
Wyszukiwanie w wątku po wpisaniu zapytania doczytuje wcześniejsze strony aż do
początku; obejmuje wejścia użytkownika i tekst odpowiedzi agenta, także dziedziczony.
Wynik w web otwiera właściwy fold i przewija do tury lub itemu.

Zwykła przeglądarka trzyma historię tylko w pamięci SPA. Electron ma prywatny
cache na dysku przez preload ([desktop.md](desktop.md)); BFF nigdy nie
współdzieli snapshotów między sesjami właścicieli.

Kolejność tur wynika z gatewayowego `ordinal`, a elementów transkryptu z `first_seq`;
czas utworzenia ani kolejność dotarcia aktualizacji nie zmieniają pozycji.
Web wstawia turę bez itemów przed następną turą z wyższym `ordinal`, zamiast
dopisywać ją za nowszymi odpowiedziami. Zdarzenia pracy w tle zachowują kolejność
`seq`. Mobile, scalanie stron i reducer live współdzielą porządek tur; historia
przodków forka pozostaje przed własnymi turami, nawet gdy ich numery się pokrywają.
Spóźniona aktualizacja starej tury poza załadowanym oknem nie tworzy drugiego ogona.
Zużyte wejścia szyny mają `withdrawn = consumed` i nie tworzą pustego „Work — Cancelled”.

## Pliki wątku

W obrębie wątku link otwiera teraz zakładkę w jednym rzędzie z sygnetem projektu
i skracanym tytułem. W web/desktop tytuł wątku jest pierwszą, niezamykalną kartą,
bez osobnego tytułu w breadcrumbs i dodatkowej etykiety `Thread`; przełącznik
pokazuje także karty niemieszczące się w nagłówku. Jeden czysty preview jest
zastępowalny; Edit, Keep tab, dwuklik i Move utrwalają kartę. Close saved tabs
pomija szkice i trwające zapisy. Metadane do 12 kart na wątek są lokalne dla
urządzenia i zakresu klienta; zawartość oraz szkice pozostają wyłącznie w pamięci.
Zmiana karty nie odłącza strumienia wątku ani nie porzuca szkicu composera.
Zamknięcie brudnej karty pyta o zapis lub porzucenie; wyjście chroni przeglądarka,
a desktop ma własny dialog. System mobilny może zakończyć proces bez potwierdzenia.
Linki poza tym kontekstem zachowują istniejący viewer.

Pozycje `:31`, `:31:4`, `:31-40`, `#L31`, `#L31-L40` i `#L31-40` są stanem
widoku. Parser usuwa je ze ścieżki przed RPC; source podświetla oryginalne linie,
Go to line przyjmuje linię lub zakres. Powrót do karty zachowuje scroll, a na webie
także undo edytora. Desktop domyślnie obsługuje `Mod+W` do zamykania aktywnej karty
pliku lub modułu oraz `Ctrl+Tab` / `Ctrl+Shift+Tab` do przełączania wszystkich kart,
również przy fokusie w composerze lub edytorze. Stała karta rozmowy nie zamyka się.
W webie te kombinacje zachowują funkcje przeglądarki. `Alt+PageUp/PageDown`
przełącza karty w obu klientach, również w polach tekstowych;
`Mod+G` i `Mod+S` obsługują pozycję i zapis w pliku. Close/Keep są też komendami
palety z konfigurowalnymi skrótami. Zapis sprawdza również zakodowany JSON ≤512 KiB.

`Files` pokazuje drzewo w prawym panelu lub jego wąskim arkuszu; plik otwiera
pełną kartę workspace'u. `POST /api/threads/:id/directory` wywołuje addytywne
`ListThreadDirectory`: bieżący cwd/worktree, jedna strona do 100 dzieci, bez
rekurencyjnego pobierania. `Load more` dociąga stronę, foldery są przed plikami
w obrębie wczytanych wpisów. Kolor Git ma także literę i opis dostępności.
Symlinki i usunięte pliki są oznaczone i nie otwierają edytora.

Web montuje najwyżej 120 wirtualnych wierszy, łącznie z fokusowanym poza oknem;
strzałki i Home/End obsługują drzewo, kolejne strony zachowują kotwicę po ścieżce.
Jedno kliknięcie otwiera preview, dwuklik utrwala kartę. Ukryte i ignorowane wpisy
pomija domyślnie; `Show ignored files` przeładowuje zakres na żądanie.

Cache drzewa ma 2 MiB zakodowanego payloadu na klienta web, oddzielnie od plików
i historii; do 30 wątków, 128 węzłów katalogów i 30 rozwiniętych folderów na wątek.
Pozostałe dwa miejsca zakresu watch zajmują korzeń i aktywny plik.
Usuwa nieobserwowane wpisy, a gdy aktywna zawartość wyczerpie limit, pokazuje akcję
ponownego odczytu folderu od początku. Dwa listowania działają naraz; kolejka ma
64 miejsca. Niepotrzebne kursory są zwalniane, więc dalsze rozwinięcie może wymagać
odczytu folderu od początku. Zamknięcie obu widoków anuluje pracę i zwalnia kursory;
nie ma pollingu. Własny zapis/usunięcie unieważnia tylko drzewo danego wątku.
Zewnętrzne zmiany dostarcza `WatchThreadFiles` przez osobny
`POST /api/threads/:id/files/events` (SSE); lista ścieżek nie trafia do URL.
Jeden stream współdzielą widoczne drzewo i aktywny plik. Zmiana karty nie otwiera
drugiego strumienia historii. Ukrycie klienta lub ostatniego odbiorcy anuluje watch
i ponowienia. Po powrocie/reconnect stosujemy checkpoint i rewalidację widocznych
katalogów oraz aktywnego pliku; nigdy pełne drzewo ani automatyczny zapis.
Bez capability lub po błędzie pozostaje `Reload files` z informacją o braku live
changes; przy zmianie katalogu podczas paginacji działa `Reload directory`.
Treść drzewa pozostaje w pamięci, poza storage i synchronizacją.

Czysty aktywny plik przyjmuje nowy odczyt. Dirty zachowuje bazę i szkic, pokazuje
`Changed on disk` / `Removed from disk` oraz `Copy changes`. `Compare changes`
przełącza wirtualny, tylko do odczytu podgląd `On disk` / `Your changes`, bez
uruchamiania drugiego edytora. Porównanie tekstu do 400 KiB mieści się we wspólnym
budżecie szkiców; większa lub binarna wersja pozostawia kopiowanie i reload.
`Discard and reload` wymaga potwierdzenia dla dirty. Nie ma force overwrite.
Konflikt hasha ma Connect `Aborted` i BFF HTTP 412; nie rozpoznajemy komunikatu
tekstem. Zmiana korzenia blokuje zapis starego szkicu do nowej lokalizacji.

Viewer zakładki wirtualizuje oryginalne linie, a linię ponad 4096 jednostek UTF-16
dzieli na oznaczone kontynuacje bez utraty znaków. Web montuje do 120 wierszy;
indeks źródła powstaje porcjami. Plik ponad 200 KiB, 10 000 linii lub z linią
ponad 2000 jednostek zaczyna od plain text; `Enable highlighting` jest jawne.
Webowy reader i edytor używają jednego aktywnego Web Workera, również dla
przyrostowych dekoracji edytora. Parser składni nie trafia na główny wątek pliku.
Motyw korzysta ze wspólnych ról `--code-*`, bez ponownej tokenizacji po zmianie palety.

Mobile wywołuje `GetThreadFileHighlight` dla jednego okna do 200 linii przez
Connect. LRU tokenów ma do 128 wpisów / 2 MiB zakodowanego protobuf na klienta
parowania, bez treści źródłowej. Przewinięcie lub tło anuluje poprzedni odczyt;
bez capability, przy błędzie i po timeout treść pozostaje czytelna. Natywna edycja
nie tokenizuje podczas pisania. `Preview changes` pokazuje kolorowany szkic,
a `Keep editing` wraca do pola. Nie dodajemy zależności ani konfiguracji natywnej.

Oba klienty sprawdzają wymiary i odmowę preview z workera przed utworzeniem
bitmapy; limit wynosi 16 MP. Podgląd animowanego obrazu jest statyczny.

Pozostały opis dotyczy wspólnych RPC i kart workspace'u. Dawny modal pliku wątku
nie jest montowany w głównym layoucie. Link z izolowanego widoku transkryptu
przechodzi do workspace'u właściwego wątku; załączniki, bloby i obrazy botów
zachowują własne viewery.

Ścieżka pliku w wiadomości agenta jest zaznaczalnym linkiem: inline code, który wygląda na plik
(`out/report.md`, `C:\work\query.sql`, `~/notes.txt`, `src/app.ts:12`), oraz link Markdown do pliku
(`[raport](out/report.md)`, `file:///…`). Rozpoznawanie (`shared/ui/markdown/file-paths.ts`) wymaga
rozszerzenia; sama nazwa bez folderu musi mieć znane rozszerzenie (także obrazu). Wspólny parser
`@canopy/domain/file-references` obsługuje web i mobile. Kontekst
ustawia `provideThreadDirectory`, więc działa tylko w wątku; poza nim ścieżki zostają zwykłym kodem.

W odpowiedzi z gotowym plikiem agent sprawdza jego istnienie i podaje link
Markdown z pełną ścieżką względem katalogu wątku, np.
`[report.sql](./output/report.sql)` lub `[report.sql](./report.sql)` dla pliku
w korzeniu. Ścieżka `./` może wskazywać plik bez rozszerzenia i przyjmuje
zakodowane spacje, np. `./output/sample%20report.sql`. Takie odnośniki zawsze
otwierają podgląd Canopy. Nie korzystają z podpowiedzi ani wyszukiwania po nazwie.
Jeśli plik zniknie, podgląd zgłosi brak. Jeśli agent nie potwierdzi jednoznacznego
pliku, nie podaje linku.

Dostęp do linku wymaga uprawnień do wątku oraz aktualnego gatewaya i osiągalnego
workera obsługującego dokładne ścieżki. Odczyt używa bieżącego katalogu wątku.
Po przełączeniu worktree, przeniesieniu lub usunięciu pliku wynik może się zmienić.
Link nie jest trwałą kopią ani adresem do wklejenia w komunikatorze. Jeśli
podgląd jest niedostępny, agent może podać zweryfikowaną ścieżkę względną
razem z kontekstem projektu lub worktree, o ile wolno ją ujawnić odbiorcy.
W komunikatorze obowiązuje [dostarczenie załącznika przez bota](bots.md#połączenie-z-wątkami).

Zaznaczenie i kopiowanie zachowują widoczny tekst linków, wzmianek i chipów załączników.
**Cite** zachowuje także ścieżki plików. Zwykłe kliknięcie lub Enter otwiera plik;
przeciągnięcie zaznaczenia przez link nie otwiera podglądu.

Menu kontekstowe ścieżki (`MarkdownFileLink`) udostępnia `Open file`,
`Copy full path` i `Copy relative path`. Akcja `Download file` jest dostępna
w przeglądarce, w trybie Remote i dla innych workerów w trybie Local.
Desktop może dodatkowo pokazać `Reveal in Finder` / `Reveal in Explorer` /
`Reveal in file manager`.
Otwiera się prawym przyciskiem, `Shift+F10`, klawiszem menu lub długim
przytrzymaniem. Ta sama akcja reveal jest w menu `File actions` karty pliku.
W obu trybach potrzebny jest bridge desktopu, wątek i worker bez `nodeId`,
połączony worker z `Worker.file_reveal` oraz odpowiednia metoda w negocjacji.
Nazwa akcji zależy od systemu workera. `POST /api/threads/:id/files/reveal`
przyjmuje `path` i opcjonalne `itemId`. Interfejs usuwa numer linii. BFF wymaga
chronionego origin desktopu i sprawdza, czy cel nie zmienił się podczas odczytu żądania.

- **Local** wymaga flagi `localDesktop` i własnego gatewaya. Przy `RevealThreadFile`
  gateway sprawdza token usługi, rolę `desktop` i `desktop_bundled` w Hello workera.
- **Remote** wymaga flagi `remoteDesktop`. Interfejs porównuje `DesktopStatus.workerId`
  z workerem wątku i sprawdza `workerConfirmed`. BFF dodaje do `RevealDesktopThreadFile`
  identyfikator sesji kontrolera. Gateway sprawdza [tożsamość aplikacji i aktywną sesję](network-access.md#uwierzytelnianie-na-listenerze)
  oraz zgodność workera z wątkiem tuż przed wysłaniem polecenia.

Żadna z tych metod nie przechodzi przez połączone komputery.
Rozstrzyganie ścieżki i granice katalogu powtarza worker; niejednoznaczna nazwa
nie wybiera pliku automatycznie. Niedostępna akcja jest ukryta; błąd wywołania
pokazuje krótką informację z możliwością ponowienia po odświeżeniu wątku.

Ustawienie urządzenia **Open files in** (Settings → Interface, `fileLinks`): **Canopy** otwiera
kartę workspace'u (`features/workspace/WorkspaceFile.svelte`), **Default app**
otwiera jawną ścieżkę od razu w domyślnej aplikacji, ale tylko gdy plik leży na tym komputerze (`onThisComputer`: własny gateway desktopu, wątek bez `nodeId`, worker `desktop_bundled`). Goła nazwa najpierw otwiera podgląd, aby umożliwić wybór przy wielu dopasowaniach. Plik innej maszyny zawsze otwiera się w przeglądarce, a przycisk **Open in default app** jest wtedy ukryty.

Przeglądarka czyta plik przez `GET /api/threads/:id/files?path=&itemId=` (`ReadThreadFile`, do 2 MiB).
Pobieranie pełnego pliku używa `GET /api/threads/:id/files/download?path=&itemId=`.
BFF strumieniuje surowe bajty w porcjach do 1 MiB z `ReadThreadFile`.
Pierwsza porcja ustala ścieżkę, rozmiar i rewizję. Po przekazaniu jej odbiorcy
BFF może czytać do czterech następnych porcji równolegle. Każdą sprawdza pod
kątem rozmiaru, offsetu, ścieżki i rewizji. Wysyła je w kolejności pliku.
Łącznie w procesie BFF na odczyt z wyprzedzeniem przypada do 12 porcji,
w tym gotowe odpowiedzi czekające na odbiorcę. Po wyczerpaniu puli odczyty
na żądanie nadal działają. Jeśli którykolwiek odczyt potrwa co najmniej 5 s,
BFF przestaje zlecać porcje z wyprzedzeniem dla tego pobrania. Błąd porcji
lub anulowanie strumienia przerywa pozostałe wywołania. Podglądy wideo
i modeli nadal pobierają porcje na żądanie.

Dla znanych rozszerzeń skompresowanych archiwów i multimediów oraz zakresów
z `accept_gzip` BFF pomija dodatkową kompresję odpowiedzi gRPC.
Odpowiedź HTTP ma zadeklarowany pełny rozmiar, bezpieczną nazwę w
`Content-Disposition: attachment`, typ `application/octet-stream` i
`Cache-Control: private, no-store`. Wariant `check=1` prosi o jeden bajt,
akceptuje też pełną pierwszą porcję starszego workera i zwraca JSON `{}`.
Niejednoznaczne lub niepełne wyszukiwanie daje 409 z prośbą
o pełną ścieżkę. Starszy dom lub worker bez obsługi pobierania wymaga aktualizacji.

`GET /api/threads/:id/files/video?path=&itemId=` udostępnia wideo z tego samego
odczytu właściciela. BFF rozpoznaje kontener MP4, MOV lub WebM w pierwszych 4 KiB
i podaje go inline z `nosniff` oraz `private, no-store`. Karta pliku dodaje
`omitVideoContent=1` do żądania podglądu JSON, aby odebrać same metadane filmu.
Odtwarzacz dostaje bajty z endpointu wideo.
Pojedynczy zakres bajtów (także otwarty lub końcowy) daje 206 i `Content-Range`,
nieprawidłowy zakres daje 416, a `HEAD` zwraca nagłówki całego pliku.
`ETag` identyfikuje rewizję. Jeśli `If-Range` wskazuje starszą rewizję, BFF
zwraca pełny strumień z kodem 200. Przy przewijaniu BFF czyta bezpośrednio
od żądanego offsetu i kończy na ostatnim bajcie zakresu.

Dla [Creative](creative.md) parametr `creative=1` na `files/download` i
`files/video` wymaga dokładnej ścieżki `./` w katalogu wątku. Klient pobiera
manifest i kolejne rekordy JSONL warstw przez `files/download`. Dla MP4
wykonuje `HEAD` na `files/video`, a przy każdym `GET`, również z `Range`,
przekazuje w `revision` wartość `ETag` bez cudzysłowów. Element `video` nie
pozwala ustawić nagłówka `If-Match`. Brak lub niezgodność rewizji przy takim
`GET` daje 412. Zmiana w trakcie przesyłania przerywa strumień. Identyfikator
wersji kompozycji w manifeście i rewizja odczytu pliku mają osobne znaczenia.

`POST /api/threads/:id/files/creative-edit` przyjmuje `{path, action}`.
BFF sprawdza pochodzenie, ścieżkę i [kontrakt](../packages/domain/src/creative-edit.ts).
Wywołuje `CreativeEdit` na [gatewayu wątku](protocol.md). Operacja `inspect`
zwraca dane kolejnego renderu oraz opcjonalnie edytowalne pola wiersza wskazanego
przez `row`. Po potwierdzeniu `start` zapisuje opcjonalną zmianę i zwraca
identyfikator zadania. `status` i `cancel` używają tego identyfikatora.
Limit czasu odpowiedzi RPC dotyczy pojedynczego wywołania. Render może trwać
dłużej. Przy konflikcie rewizji (412) odśwież podgląd. Przy braku obsługi (426)
zaktualizuj Canopy na komputerze wątku. Po utracie odpowiedzi na `start` sprawdź
plik źródłowy i aktualny podgląd przed kolejną próbą.

Dla [modeli 3D](workspace.md#modele-3d) klient dodaje `omitLargeModelContent=1`
do odczytu JSON. Do 400 KiB włącznie wykorzystuje otrzymaną treść. Dla większych
plików pobiera metadane i otwiera `GET /api/threads/:id/files/model?path=&itemId=`.
Odczyt używa tej samej ścieżki, uprawnień i kontroli porcji co pobieranie pliku.
Nagłówek `If-Match` z `modelRevision` wiąże pierwszą porcję z metadanymi.
Niezgodność daje 412. Zmiana w trakcie transmisji przerywa strumień.
BFF odrzuca pliki większe niż 100 MiB z kodem 413. Zwykłe pobieranie pliku zachowuje swoje limity.

Podgląd w wiadomości uruchamia ten sam odczyt po wybraniu **Preview 3D**.
Zachowuje kontekst wpisu agenta i ścisłą ścieżkę `./`. Powiadomienia z istniejącej
obserwacji plików sygnalizują zmianę bez pobierania kolejnych wersji. Przejście
do karty tego samego pliku pozwala ponownie wykorzystać siatkę lub plik główny sceny z pamięci
po potwierdzeniu rewizji w tym samym wątku. Dla załączników widok używa
strumienia `GET /api/attachments/:id` i obowiązujących uprawnień do załącznika.

[Panel 3D](workspace.md#panel-3d-i-rysunek-wymiarowy) korzysta z tego samego
odczytu. Narzędzie [`show_model`](agent-bus.md#podgląd-modelu-3d-show_model)
przesyła w transkrypcie ścieżkę, ustawienia widoku, odtwarzania i opcjonalny plan.
Dla otwartego modelu ruch kamery, przełączenie rzutu CAD i pomiary korzystają
z geometrii klienta. Zmiana pliku lub `refresh: true` przy włączonym
**Follow agent** inicjuje odczyt. Klient nie wysyła obliczonych wymiarów do agenta.

Klient pobiera zasoby sceny osobnym `GET /api/threads/:id/files/download?path=…`.
Buduje ścisłą ścieżkę względem katalogu odczytanego modelu. Pliki zależne
mają własne rewizje. Limit 100 MiB obejmuje plik główny i dodatkowe zasoby.
[Zasady importu i limity](workspace.md#zasoby-podglądu)

BFF przekazuje skompresowane porcje STL, OBJ i glTF jako jeden plik `application/gzip`
z wieloma członami gzip. Klient rozpakowuje je kolejno do bufora o rozmiarze
źródła. Dla 3MF, GLB i FBX oraz starszego workera bez kompresji odpowiedź zawiera surowe
bajty `application/octet-stream`. Oba warianty mają `private, no-store` i `nosniff`.
Gdy klient ma już pełny plik z odczytu JSON, pomija żądanie strumienia.
Przejście do źródła bez dostępnego początku tekstu używa odczytu JSON bez
`omitLargeModelContent`.

`Copy full path` oraz `Copy relative path` używają ścieżki z odczytu podglądu.
Pełna ścieżka lub `~/…` może wskazywać plik spoza workspace; symlinki są rozwiązywane
na workerze. Warunkiem jest prawo odczytu konta systemowego workera. Plik zewnętrzny
ma `read_only=true`, pusty `relative_path` i pusty `sha256`, więc pozostaje tylko do odczytu
i nie trafia do obserwacji zmian workspace. Odświeża go `Reload`.
Kliknięcie linku przy preferencji `Default app` przechodzi do podglądu Canopy,
jeżeli aplikacja systemowa nie może otworzyć pliku.
`itemId` wskazuje turn źródłowej wiadomości dla podpowiedzi ścieżki. Goła nazwa rozstrzyga się na
domowym workerze: ścieżki z tego samego turnu mogą wskazywać pliki zewnętrzne,
a wyszukiwanie po nazwie pozostaje w katalogu wątku/worktree; pojedyncze dopasowanie otwiera plik, wiele daje wybór
ścieżki. Brak dopasowania pokazuje „Couldn't find … in this workspace.” i rozwijane przeszukane ścieżki;
„moved or deleted” pojawia się dopiero przy braku ścieżki z hashem poprzedniego odczytu. Błędy transportu
pozostają błędami połączenia. Tytuł zawiera nazwę, opis ścieżkę względną i komputer; plik w korzeniu ma `./`.
Obrazy rastrowe pokazują wymiary i rozmiar z ograniczonych bajtów (bez pobierania zasobów zewnętrznych).
Nieobsługiwane binaria i błędy mają własny stan zamiast pustego pola treści. Markdown
ma widok renderowany i źródłowy. Wirtualny viewer oraz dekoracje edytora korzystają
z tokenizacji poza głównym wątkiem i kolorów `--code-*`. **Edit** ładuje edytor
leniwie (`features/files/code-editor.ts`); parser języka nie jest uruchamiany
na głównym wątku. Podgląd załączników zachowuje swój osobny renderer.
Edycja pokazuje znacznik „Unsaved changes” w zarezerwowanym miejscu, `Mod+S` zapisuje
(`PUT …/files` z SHA-256 odczytu), zamknięcie z niezapisanymi zmianami pyta o porzucenie. Zmiana na dysku
od odczytu daje konflikt z akcją „Discard and reload”. **Delete file** potwierdza i usuwa z tym samym
sprawdzeniem hasha; **Open in default app** woła `POST …/files/open`. Edycja jest wyłączona dla plików
obciętych i większych niż 400 KB (limit body BFF 512 KB); dla binarnych przycisk jest ukryty.
Zapis, ponowny odczyt i usunięcie korzystają już z rozstrzygniętej ścieżki. Granice dostępu: [protocol.md](protocol.md#folder-i-pliki-wątku).

## Status Git i pull wątku

`GetThreadGitStatus` i `PullThreadOrigin` przyjmują wyłącznie `thread_id`. Gateway
rozstrzyga właściciela, dom i katalog wątku. BFF udostępnia je jako GET / POST
`/api/threads/:id/git`, bez cache odpowiedzi. Wynik `ThreadGitStatusResponse`
łączy capability i powód niedostępności z typowanym podsumowaniem plików i linii.
BFF czeka na odczyt do 40 s, a na pull do 130 s. Odczyt na połączonym komputerze ma limit 35 s.
UI nie wysyła ścieżek ani nazw refów do tych akcji. Panel czyta przy otwarciu,
zmianie HEAD i zmianie stanu tury oraz na ręczne odświeżenie, bez pollingu.
Renderer scala zdarzenia przez 150 ms. Wspólny QueryCache łączy równoczesne odczyty
jednego wątku. Po ponownym zamontowaniu podsumowania renderer natychmiast pokazuje
ostatni wynik z tego cache i odświeża go w tle bez spinnera; pierwszy odczyt i ręczne
odświeżenie mają wskaźnik pracy. Nowe zdarzenie zawsze wymusza świeży odczyt,
również po zakończeniu tury. Kolejne zdarzenie
podczas odczytu oznacza najwyżej jeden odczyt po jego zakończeniu, bez nakładania.
Mutacja zapisuje nowy wynik do tego samego cache. Worker dodatkowo współdzieli odczyt całego checkoutu
między różnymi wątkami i oknami. Szczegóły:
[worktrees.md](worktrees.md#status-zmian-i-pull-z-origin).

## API zmian Git w workspace wątku

Status (2026-11-17): zaimplementowane w kodzie, strony diffu do 512 KiB;
kanały wydań wynikają z promocji
nightly/beta/stable. `ListThreadDiff` i `ReadThreadDiff` są odczytami owner-scoped,
trasowanymi tak samo jak `ListThreadDirectory`, również do domu połączonego komputera.

`POST /api/threads/:id/diff` wywołuje `ListThreadDiff({thread_id})` i zwraca
zakodowany protobuf `ThreadDiffSnapshot`. Metadane każdego pliku zawierają
ścieżkę, starą ścieżkę dla zmiany nazwy, status Git, liczby dodanych/usuniętych
linii, dokładną liczbę wierszy podglądu i flagę binarną. `complete=false` i enum
`error` oznaczają jawny brak pełnego wyniku; BFF nie przycina listy.

`POST /api/threads/:id/diff/read` przyjmuje
`{snapshotId, path, offset, limit}` i zwraca `ThreadDiffPage` z wierszami,
zerowym offsetem, `lineCount` oraz ewentualnym błędem. Wiersze mają `kind`
(context/addition/deletion/hunk/meta), `text`, opcjonalne `oldLine` i `newLine`.
Limit wynosi 1–200, domyślny klient używa 128; budżet 512 KiB może skrócić stronę,
ale nie pełną treść zmiany. Kolejną stronę wyznacza liczba otrzymanych wierszy.

Klient `features/workspace/diff-api.ts` udostępnia
`listThreadDiff(threadId, signal?)` i
`readThreadDiff(threadId, snapshotId, path, offset, limit, signal?)`
oraz eksportuje wygenerowane typy i enumy. Oba odczyty respektują AbortSignal.
Snapshot powstaje na workerze i przechowuje stabilne strony na dysku przez
maksymalnie pięć minut; udane odświeżenie zastępuje poprzedni snapshot wątku.
Archiwalny wątek nadal pozwala odświeżać listę i czytać zmiany po zakończeniu
sprzątania zasobów workera; archiwizacja wygasza wcześniejszy snapshot.
Usunięty wątek jest odrzucany przez gateway.
Gateway nie zapisuje patchy w bazie. Szczegóły granic i limitów:
[protocol.md](protocol.md#migawki-zmian-git-wątku).

## Konta komunikatorów i trasy botów

Kontrakty z `bot_channels.proto` obsługują następujące RPC w `GatewayService` i `BotService`.
`ListMessengerAccounts`, `SaveMessengerAccount`, `DeleteMessengerAccount`,
`ListBotMessengerRoutes`, `SaveBotMessengerRoute`, `DeleteBotMessengerRoute` i [`ManageDiscordAccess`](#tryb-głosowy).
Publiczne konto zawiera nazwę, provider, identyfikator zewnętrzny, enabled, status
i `connector_account_id`. Pole `requires_slack_user` identyfikuje powiązanie także po
usunięciu tego konta Slack User. Odczyty nie zawierają tokenów. Lista kont zawiera
manifest i URL aplikacji Slack Bot oraz dotychczasowe pola manifestu aplikacji
współdzielonej. Samodzielne połączenie przyjmuje wyłącznie zapisywalne `app_token`
i `bot_token`. Dla aplikacji współdzielonej zapis przyjmuje `connector_account_id`
i `app_token` i ustawia `needs_authorization` do czasu zgody OAuth bota.
`BeginConnectorOAuth.slack_messaging` wybiera tę zgodę, zachowując poświadczenia
MCP. `CompleteConnectorOAuthResponse.slack_messaging` oznacza wynik autoryzacji
bota. Pominięcie tokenów zachowuje dotychczasowe wartości. Identyfikator instalacji wynika z weryfikacji
w Slack, nie z żądania klienta.

BFF wystawia `GET/POST /api/messengers/accounts`,
`DELETE /api/messengers/accounts/:accountId`,
`GET/POST /api/bots/:botId/messengers` i
`DELETE /api/messengers/routes/:routeId`. Operacje kont nie są cache’owane.
Dekoder tych zapisów odrzuca nieznane pola i nie zwraca danych wejściowych
w komunikacie błędu. Poświadczenia trafiają tylko do gatewaya: brak zapisu
w preferencjach, szkicach lub localStorage. Gateway wyprowadza właściciela
z kontekstu, a store sprawdza własność kont i botów.

Sekcja Slack Bot w Connectors → Messaging pozwala użyć niezależnej aplikacji
Slack lub aplikacji zarejestrowanej w Slack User. Dla aplikacji współdzielonej
uruchamia OAuth bota przez `POST /api/connectors/:accountId/oauth` z
`slackMessaging: true`. Pozwala edytować konto, wstrzymać odbiór i usunąć trasy
przez odłączenie Slack Bot. Bot settings → Messengers wybiera podłączone konto i zapisuje trasy,
z odnośnikiem do globalnej konfiguracji. Trasa wymaga jawnej listy użytkowników, waliduje identyfikatory kanałów,
wybiera DM, wzmianki i monitorowanie oraz dostawę do Slack lub Canopy.
Monitorowanie jawnie informuje o turach i kosztach modelu. Instrukcje trasy są
trwałymi instrukcjami zachowania dla wskazanych kanałów i nadawców, np. zapisu
podsumowań w Notion albo delegowania pracy do wątku. Bot może też zarządzać
trasami i ich instrukcjami na prośbę właściciela w prywatnej rozmowie.

Rozmowy komunikatora używają zwykłego katalogu narzędzi przyznanych botowi;
istniejące granty i zasady zatwierdzania nadal obowiązują. Kanał i trasa określają źródło oraz domyślną dostawę odpowiedzi. Wiadomości
z Canopy i komunikatorów mają wspólną historię dla danego bota. Przy zmianie ustawień i zarządzaniu subskrypcjami gateway sprawdza uprawnienia danego uruchomienia bota.
Zdalne boty pokazują nazwę domu i kierują do zarządzania na tym komputerze.
Setup aplikacji jest opisany w [connectors.md](connectors.md#slack-jako-komunikator-bota).

## Lista Issues

`GET /api/issues` zwraca JSON z nagłówkiem `Cache-Control: private, no-store`.
Opcjonalne parametry to `projectId`, `sourceId`, `state` (`all`, `open`, `closed`,
`unknown`), `assignee` (`all`, `me`, `unassigned`, `user:<key>` z podanym
`sourceId`), `query` (do 256 znaków), `limit` (1–100, domyślnie 30) i `cursor`.
Pusty stan i przypisanie oznaczają `all`. Identyfikatory projektu i źródła są UUID.
Końcówka `~node16` wskazuje dom zdalny. `sourceId` ogranicza odczyt do jego domu.
Kontrakt w wersji 2 dodaje `author` (`all`, `me`, `user:<key>` z podanym
`sourceId`), `provider` (`github`, `linear`, `atlassian`), `repository`
(`owner/name`, wymusza `provider=github`; inny tracker daje HTTP 400), `refresh`
i powtarzalne `refreshSourceId`. Odpowiedź ma dodatkowo `listContractVersion`,
`availableRepositories` i `capabilities` (`author`, `provider`, `repository`,
`selectiveRefresh`), prawdziwe tylko przy wersji 2.

- `items[]` zawiera `canonicalKey`, `key`, `title`, `url`, `description`, `status`
  (etykieta workflow), `state` (`open`, `closed`, `unknown`), `priority` (pusty tekst,
  gdy źródło nie podaje priorytetu), opcjonalne `createdAt` i `updatedAt`,
  `assigneeKey`, `assigneeLabel`, `authorKey`, `authorLabel`, `repositoryName`,
  `repositoryKey`, opcjonalne `viewerIsAuthor`, `source`, `otherSources[]`,
  `workspaces[]`, `homeId` i opcjonalne `threadHistory` z [kontraktu ListIssues](protocol.md#lista-zgłoszeń-w-api-ui).
- Źródło składa się z `sourceId`, `accountId`, `provider` (`linear`, `atlassian`,
  `github`), `kind` (`mcp`, `native`), `label`, `tenantKey` i `tenantLabel`.
  Dopasowanie workspace'u ma `sourceId`, `reason` (`repository`, `linear_project`,
  `project_grant`) oraz `workspace` z polami `projectId`, `workspaceId`, `workerId`,
  `projectLabel`, `workspaceLabel`. Do wzmianki służy `accountId` wybranego źródła
  z `source` lub `otherSources`.
- `sources[]` zawiera `source` (także `viewerKey` i `viewerLabel`), `homeId`,
  `supportedFilters` i `status` z polami `sourceId`, `label`, `state`, `detail`,
  `stale`, `refreshing`, `diagnostics[]` (`ModuleSourceDiagnostic`) i opcjonalnymi
  `verifiedAt`, `cachedAt` oraz `retryAt`. Dostępne stany to
  `ready`, `partial`, `rate_limited`, `reconnect_required`, `unsupported`,
  `unsupported_filter` i `unavailable`. Konto Jira może zwrócić kilka statusów
  z tym samym `sourceId` i różnym `tenantKey`.
- `homes[]` zawiera `homeId` (pusty w domu lokalnym), `label`, `state` (`ready`,
  `offline`, `unsupported`, `unavailable`) i opcjonalne `detail`.
- `nextCursor` jest pusty na końcu. Daty mają format RFC 3339. BFF porządkuje
  wiersze po `updatedAt` malejąco, następnie po identyfikatorze domu i
  `canonicalKey` rosnąco. Po HTTP 409 klient pobiera pierwszą stronę od nowa.

Gateway pobiera ograniczoną liczbę stron źródła i oznacza brak pełnego wyniku
stanem `partial` z diagnozą przyczyny. Gdy źródło nie potrafi wykonać dokładnego
filtra, zwraca `unsupported_filter` z diagnozą `filter_unsupported`.
[Filtry i odświeżanie](connectors.md#filtry-i-odświeżanie-listy-zgłoszeń)

### Wspólny układ list Pull requests i Issues

Pasek boczny `/pull-requests` i `/issues` (oraz lista na wąskim ekranie) używa
`TrackedPane` z trzema strefami, z których przewija się tylko środkowa:

1. `TrackedToolbar`: wyszukiwanie, przycisk menu filtrów z liczbą włączonych
   filtrów (`FilterButton`) i **Refresh** (wskaźnik tylko dla odświeżenia
   rozpoczętego przez właściciela). Przy `capabilities.selectiveRefresh`
   Refresh wysyła `refresh`, a Retry grupy diagnoz `refreshSourceId` jej źródeł;
   starszy gateway dostaje zwykły odczyt. Pod nimi `FilterStrip`:
   jedna linia stałej wysokości, przewijana w poziomie, z szybkimi filtrami,
   usuwalnymi chipami (`FilterChip`) pozostałych włączonych filtrów i stałym
   miejscem na **Clear filters**. Szybkie filtry Pull requests to **Assigned to
   me**, **To review** i **By me**, a Issues **Assigned to me**, **Unassigned**
   i **By me**. Filtr, którego gateway nie obsługuje według `capabilities`,
   nie ma szybkiego chipa. Szybkie filtry tego samego wymiaru wykluczają się.
2. `TrackedList`: grupy z przypiętym nagłówkiem bieżącej grupy, ikoną stanu przy
   nagłówku niepełnego źródła, nawigacją strzałkami/Home/End (`rowNav`) i
   **Load more**.
3. `ListStatusBar`: przypięty pasek ze świeżością listy i pigułką problemów,
   otwierającą `ListStatusPanel` w popoverze lub arkuszu. Diagnozy źródeł
   i domów są grupowane według przyczyny i działania (`source-groups.ts`,
   teksty w `source-copy.ts`), najpierw wymagające działania, potem oczekujące,
   potem informacyjne. Grupa ma jedną akcję (`NoticeAction`), np. Retry
   z odliczaniem (`RetryCountdown`), otwarcie Connectors, instalacji GitHub App,
   usunięcie filtra lub komunikat o aktualizacji komputera.

Filtry poza wyszukiwaniem są zapisywane w `localStorage` pod
`canopy:list-filters:v1:<zakres>:<lista>`, osobno dla zakresu gatewaya; wartość,
która nie przejdzie walidacji, zostaje zastąpiona domyślną. Wiersz Pull requests
jest linkiem `/pull-requests/open?repo=…&number=…` z opcjonalnymi `home`, `key`
i `source`; strona rozwiązuje go przez `POST /api/pull-requests/resolve`
i zastępuje adres stroną PR-u albo pokazuje **Open on GitHub** dla pozycji z MCP.

`FeedSchedule` (`features/tracked/feed-schedule.ts`) sprawdza pierwszą stronę
widocznej listy co 2 minuty. Przy `refreshing` klient sprawdza postęp po 0,5 s,
potem po 1, 2, 4 i 8 s, dalej co 15 s przez maksymalnie 2 minuty. Te odczyty
korzystają z cache gatewaya. Gdy obowiązuje limit, zamiast zwykłego odświeżenia
klient planuje odczyt po najwcześniejszym `retryAt` z zapasem 1–3 s, raz na
termin i co najmniej 5 s od poprzedniego automatycznego odczytu. Ukrycie
dokumentu wstrzymuje timer, a wyjście z widoku kończy odpytywanie.

**Load more** i odświeżenie czekają na siebie. Jeśli odświeżenie wypadło
w trakcie pobierania strony, klient wznawia je po odpowiedzi, także po błędzie.
W odwrotnej kolejności używa nowego kursora. W trakcie odczytu źródeł pasek
stanu pokazuje synchronizację, a po niej wiek najstarszej części listy.
Dopóki nie ma wierszy i źródła nadal pracują, widok pokazuje ładowanie.
Przy zmianie grup klient koryguje przewinięcie względem wiersza pod kursorem,
z fokusem albo pierwszego widocznego po przewinięciu.

Na szerokim ekranie bez wybranego wiersza główny obszar pokazuje `ListHome`
(`PullRequestsHome`, `IssuesHome`): jeden stan, pierwszy pasujący z kolejności
wybór wiersza (gdy lista ma wiersze), błąd, wczytywanie, brak konta, brak źródeł,
źródła wymagające właściciela (z grupami diagnoz), brak wyników dla filtrów
z **Clear filters**, brak pozycji. Pusta lista jest pokazywana dopiero po
odpowiedzi gatewaya dla bieżących filtrów. Stany wymieniają się w jednej
komórce siatki bez skoku układu.

### Widok Issues

`/issues` i sidebar widoku (`IssuesSidebar`) korzystają z jednego odczytu
`issueFeed` (`TrackedFeed` w `features/connectors/issue-feed.svelte.ts`).
Obowiązują te same zasady co w liście pull requestów: jedno ponowienie
pierwszej strony po 409, czyszczenie `nextCursor` przy zmianie filtrów i
czyszczenie list przy zmianie `clientPreferencesScope` lub parowaniu, które
usuwa też zapamiętane konta i otwarte zgłoszenie. `setTrackedScope` śledzi
zakres: jego utrata czyści listy i wstrzymuje odczyty, a każdy potwierdzony
zakres po innym albo po braku zakresu czyści je i czyta pierwszą stronę list
w użyciu. Domyślne filtry to stan `open` i wszyscy przypisani. Menu filtrów
ma stan (Open, Closed, All), **Assignee**, **Created by me**, **Tracker**
(GitHub, Linear, Jira; przy co najmniej dwóch trackerach), konto (przy kilku),
projekt (już przy jednym, bo lista obejmuje też zgłoszenia spoza projektów)
i **Repository** spośród `availableRepositories`. Filtr, którego gateway nie
obsługuje według `capabilities`, jest ukryty, chyba że jest już włączony.
Szybkie filtry i pasek stanu opisuje
[Wspólny układ list](#wspólny-układ-list-pull-requests-i-issues). Konta zapamiętuje
pierwsza strona bez filtra konta, więc wybór konta nie skraca menu; konto
Jira z kilkoma witrynami ma jedną pozycję. Przy kilku domach etykieta konta
ma nazwę komputera, a powtarzające się nazwy dostają rozróżnik (komputer,
początek identyfikatora węzła, rodzaj konta albo pełny identyfikator konta,
w razie dalszej kolizji z dowolną inną nazwą także numer).
Projekt i konto wykluczają się tylko wtedy, gdy rekord projektu nie ma
workspace'u na komputerze konta: projekt współdzielony (ten sam identyfikator
z workspace'ami partnera) pasuje do konta partnera, a osobny projekt partnera
scalony po Git origin nie.
`GatewayCapabilities.confirms("/issues")` wymaga `ListIssues`; starszy
gateway dostaje komunikat o aktualizacji bez wywołania API.

Grupa listy to jedna witryna jednego konta w jednym domu (`homeId`,
`sourceId`, `tenantKey`); tak samo klucz komunikatu źródła. Gdy ta sama
etykieta występuje w kilku domach, nagłówek dostaje nazwę komputera, a konto
Jira z kilkoma witrynami `tenantLabel`. Nagłówki, które nadal brzmią tak
samo, dostają `tenantKey`, komputer, początek identyfikatora węzła, rodzaj
konta albo pełny identyfikator konta.
Wiersz to link
`/issues?home=<homeId>&issue=<canonicalKey>` (bez `home` w domu lokalnym)
z kluczem, tytułem, statusem workflow, przypisaną osobą i czasem
aktualizacji; nagłówek grupy ma znak trackera konta. Pasek stanu pod listą
grupuje domy offline, `partial`, `rate_limited` z czasem ponowienia,
`reconnect_required` (lokalnie link do Connectors lub strony GitHub,
zdalnie nazwa komputera, na którym trzeba połączyć konto ponownie),
`unsupported`, `unsupported_filter` i `unavailable` według diagnoz.
Pusta lista z takimi problemami nie jest potwierdzonym brakiem zgłoszeń:
szeroka strona bez wyboru pokazuje wtedy **Issues may be missing** z grupami
diagnoz i ich akcjami, a przy samych filtrach **No issues match these filters**
z **Clear filters**.

Wybór otwiera `IssueDetail`. Pod tytułem, statusem, przypisaniem, czasem
aktualizacji i opisem pojawia się **Linked threads**, jeśli są dostępne
[powiązane wątki](threads.md#historia-pracy-przy-zgłoszeniu).
BFF prosi o historię na każdej stronie. Widok przechowuje ją osobno od
zapamiętanych filtrów i wierszy. Po wyjściu z Issues usuwa ją, po powrocie
odczytuje ponownie. Nie pokazuje historii dla wiersza zachowanego po błędzie.

Dalej widać sekcję **Start a thread** z workspace'ami z
`workspaces[]` (jeden wiersz na workspace z powodami dopasowania; worker
offline, nieznany projekt, wyłączone Threads albo konto lub komputer
zgłoszenia, których ostatni odczyt nie objął, blokują wiersz z podanym
powodem) i sekcję **Accounts**. **Open in browser** przyjmuje tylko adresy
`http` i `https`. Zgłoszenie otwarte z listy zostaje widoczne także po
zmianie filtrów, dopóki pierwsza strona bez filtra projektu nie pokaże, że
jego komputer zniknął albo odpowiedział bez którejś z witryn kont, które je
listowały (dom, konto i `tenantKey`). Odczyt z filtrem konta sprawdza tylko
witryny tego konta.

Wybrane z adresu zgłoszenie, którego nie ma na liście, uruchamia dociąganie
najwyżej trzech kolejnych stron bieżących filtrów. Potem strona pokazuje **Issue not in the list**
z jedną akcją: **Show all issues** (stan `all` bez innych filtrów), gdy
filtry mogą je ukrywać; **Load more**, gdy są dalsze strony; **Retry**, gdy
dom zgłoszenia albo jego konto nie zostały odczytane w pełni. Parametry
adresu znikają dopiero wtedy, gdy pełny odczyt (`all`, bez filtrów, bez
kursora, dom gotowy, wszystkie jego źródła `ready`) nie ma zgłoszenia. Od `lg` lista
jest w sidebarze, a pusta strona opisuje stan listy; poniżej `lg` `/issues`
pokazuje listę z filtrami, a szczegóły mają w pasku tytułu powrót do listy.
Start wątku opisuje [Nowy wątek z issue](threads.md#nowy-wątek-z-issue).
