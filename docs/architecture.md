# Canopy — architektura

## Status

Stan kodu źródłowego na 2027-01-02. Dostępność funkcji w kanałach nightly, beta i stable zależy od [wydania](release.md). Zawartość konkretnego wydania podają GitHub Releases. W nawiasach podano datę ostatniej zmiany opisu.

- **[Wychodzące webhooki](webhooks.md) (2027-01-02).** Gateway zapisuje dostawy zdarzeń wątków w SQLite i wysyła je przez HTTPS. Właściciel zarządza nimi w Connectors, a aplikacja MCP w ramach swojej zgody OAuth.
- **[Creative](creative.md) (2026-12-28).** Polecenie w powłoce workera renderuje projekt Remotion i zapisuje wersje obok siebie. Web, Desktop i aplikacja Expo na iOS i Androida czytają pliki przez istniejący transport wątku. Agent może wskazać fragment przez `show_timeline`. Gateway przechowuje żądanie, a pliki pozostają w katalogu projektu.

- **[Autoresearch](autoresearch.md) (2026-12-26).** Web, Desktop i aplikacje na iOS i Androida obsługują rozmowę o planie, edycję, walidację i osobne uruchomienie. Gateway prowadzi badania w wątkach Canopy i zapisuje szablony, próby, cache oraz limity. Oddzielny wątek recenzuje hipotezy oparte na źródłach. Gateway może dobrać drugiego agenta, rozdzielić [pomiary](autoresearch.md#badanie-rozproszone) na maksymalnie osiem workerów i zamówić maszyny z puli. Workery mierzą propozycje na ustalonym commicie. Zmiany kodu wymagają kontenera. Gateway przekazuje porcje danych między workerami i przechowuje metadane wersji. Pliki pozostają na workerach. Gotowe scenariusze v2 może prowadzić program zainstalowany na workerze. Klienci pobierają zmiany i grupują gałęzie dużych badań. Lista wątków ma osobny filtr badań. Gateway archiwizuje wątki wykonawcze i [usuwa badania](autoresearch.md#usuwanie-badania) na żądanie właściciela. Trwałe kolejki sprzątania działają także po restarcie.
- **[Workery na żądanie](worker-pools.md) (2026-12-27).** Gateway w Desktopie i na serwerze ma wbudowane sterowniki dla wszystkich ośmiu środowisk z kreatora. [EC2 i Hetzner](worker-pool-cloud.md) domyślnie korzystają z automatycznej instalacji na Ubuntu oraz tunelu SSH do wydzielonego API workerów. W [Boat](worker-pool-drivers.md#boat) gateway może przygotować i zatrzymać prywatną maszynę wzorcową, a następnie tworzyć kopie przez `fork`. Gateway zarządza kolejką, kosztami i cyklem życia środowisk. Przy zleceniach botów i agentów sprawdza uprawnienia puli, dozwolone gałęzie i budżet zadania. Pule zapisane przez właściciela w kreatorze na komputerze lub [sparowanym telefonie](mobile.md#zarządzanie-pulami-na-telefonie) korzystają z SQLite i zaszyfrowanych poświadczeń. Dla [Dockera](worker-pool-drivers.md#docker) gateway obsługuje własny kontekst CLI, przekazuje operacje stałemu workerowi albo korzysta z SSH lub obustronnego TLS. Nowe przydziały zachowują identyfikator silnika w postaci skrótu. Dostępny jest też katalog szablonów operatora. Stały worker przygotowuje migawkę workspace’u lub gateway pobiera wybraną gałąź przez SSH z użyciem osobnego klucza projektu. Po pracy gateway może przenieść wątki i zmiany na pierwotnego workera.
- **Baza danych (2026-12-03).** Gateway wykonuje wybrane kosztowne odczyty pliku WAL w osobnym wątku Bun. Gateway uruchamiany ze źródeł, binarka serwerowa i lokalny Canopy Desktop domyślnie używają SQLite od wydania `0.13.0-nightly.11`. [Stan migracji i weryfikacji](migracja-sqlite.md)
- **Komponenty (2026-12-20).** Działają gateway, workery, web BFF, Canopy Desktop (tryb lokalny i zdalny, sesja dostępu do BFF, połączone komputery) oraz aplikacja mobilna. Na wszystkich platformach wątek ma interaktywny Preview Browser/Desktop/Device. Automatyczny mini podgląd wznawia się po powrocie do wątku lub prywatnej rozmowy z botem. [Obraz w wątkach i zleceniach botów](protocol.md#interaktywny-podgląd-wątku) ma własny strumień do klienta. Worker, połączone gatewaye, BFF i aplikacje mobilne wydzielają na podgląd osobne sesje sieciowe.
- **Nawigacja web/desktop (2026-12-26, kod źródłowy).** Szyna może wyświetlać nazwy widoków. Przycisk do ich pokazywania i ukrywania jest opcjonalny. Gdy skrót [Today](threads.md#przegląd-dnia) jest widoczny, zajmuje pierwsze miejsce w szynie i szufladzie, nad Threads. Listę zamyka [Explore Canopy](onboarding.md) z przykładami, pomocą i prowadzeniem przez pierwsze zadanie. Na iOS i Androidzie [Automations](mobile.md#automations) otwiera się przez **Tools → Open automations**. Projects, Connectors, GitHub i Agent environment pozostały w Settings. Widoki Pull requests i Issues pokazują listy z lokalnego gatewaya i maksymalnie czterech dostępnych połączonych komputerów obsługujących daną listę. [Nawigacja web/desktop](#nawigacja-webdesktop)
- **Odczyt w BFF.** BFF materializuje stan odczytu ze wspólnego gRPC overview i współdzieli go między oknami. Dogrzewanie historii odbywa się w BFF. Ustawienia wyglądu są lokalne. Przełącznik [Tips and examples](onboarding.md#wskazówki-i-przykłady) w Appearance korzysta z ustawień konta w gatewayu. [Współdzielone odczyty](ui-api.md#współdzielone-odczyty)
- **Pluginy (2026-12-02).** Web i Desktop obsługują lokalne pluginy, które rozszerzają widoki interfejsu przez publiczne, wersjonowane API. Zatwierdzony kod działa w interpreterze JS w dedykowanym workerze przeglądarki. Ustawienia i zgody należą do lokalnego profilu, a gateway i workery agentów nie uruchamiają kodu pluginu. [Plugins](plugins.md)
- **Grupy botów i kontrola zakończenia (2026-12-07).** Właściciel dobiera do wspólnej rozmowy boty z niezależnymi uprawnieniami do projektów. Gateway zbiera odpowiedzi uczestników, planuje ograniczone budżetem kolejne odpowiedzi między botami w grupie (`request_room_reply`), utrwala zestaw do syntezy i sprawdza zakres danych. Worker prowadzi osobne sesje pokojowe i wykonuje oceny kompletności. [Grupy botów](pokoje-botow.md) · [Kontrola zakończenia](finish-check.md)
- **Boty (2026-12-06).** Prywatne zadania właściciela w tle mają te same uprawnienia bota co jego wiadomość w Canopy. Bot prowadzi jedną rozmowę w Canopy oraz przez Slack, Telegram i Discord. Gateway zapisuje źródło wiadomości, sprawdza adresata wysyłki i udostępnia botowi dozwolone potwierdzenia po odbudowie natywnej sesji. Kanały Slack działają przez Socket Mode z trwałym buforem wiadomości i aktualizacjami aktywnej tury, a nasłuchiwanie konfiguruje się w prywatnej rozmowie z botem. [Wątki i boty](#4-wątki-i-boty)
- **Agenci ACP (2026-11-29).** OpenCode, GitHub Copilot CLI, Pi, Oh My Pi, Vercel fx i inne programy ACP mogą prowadzić wątki na workerach właściciela. Własne profile negocjują ACP v2 Preview lub v1. Worker instaluje wersjonowane dystrybucje i na żądanie właściciela przełącza dany profil na nowe wydanie. Grok i Antigravity używają dedykowanych adapterów v1. [Profile ACP](configured-acp.md) · [Aktualizacje CLI](provider-cli.md)
- **Zmiana dostawcy (2026-11-28).** Wątek może kontynuować pracę na innym profilu lub u innego dostawcy z zachowaniem kontekstu zadania. [Zmiana dostawcy](thread-provider-switching.md)
- **[Agent Desktop na innym komputerze](automation-tools.md#agent-desktop-na-innym-komputerze) (2027-01-01).** Po zgodzie właściciela agent wątku i bot w prywatnej rozmowie mogą korzystać z katalogu MCP na docelowym workerze. Ten sam mechanizm co w lokalnym wątku obsługuje okna, kontrolki i dozwolone wejście fizyczne. Działa to także przez bezpośrednie połączenie gatewayów z obustronnym udostępnianiem konfiguracji.
- **Urządzenia innego workera (2026-11-29).** Wątek może testować aplikację na urządzeniu innego workera podłączonego do jego gatewaya. Gateway autoryzuje oba końce operacji i przekazuje build oraz wyniki między workerami. [Udostępnianie urządzeń](automation-tools.md#urządzenia-innego-workera)
- **Szyna agentów (2026-12-21).** Agent może poczekać na samodzielny wątek uruchomiony przez siebie na dowolnym workerze tego samego gatewaya. Codex, Claude, Grok, Antigravity i konfigurowalni agenci ACP mogą [zmieniać worktree oraz projekt](worktrees.md#zmiana-worktree-przez-agenta) na tym samym workerze. [Szyna agentów](agent-bus.md)
- **Konektory (2026-11-23).** Dostęp wątków do konektorów wynika z grantów projektów (2026-11-22). Wątki poza projektami korzystają z osobnego grantu No project. [Konektory](connectors.md)
- **Serwer MCP (2026-12-03).** Gateway z SQLite może przyjmować połączenia z zewnętrznych agentów przez osobny nasłuch MCP z OAuth. Właściciel zarządza nasłuchem i zgodami w webie lub Desktopie. Gateway może sam obsługiwać Tailscale Serve. [Serwer MCP gatewaya](external-mcp.md)
- **Zużycie.** Statystyki tokenów i zgłoszonych kosztów są trwałe i zawierają szacunki według stawek API OpenAI, xAI, Google i Anthropic. [Zużycie](usage.md)
- **Granice pakietów (2026-12-30).** [Wtyczka Stream Deck](desktop.md#stream-deck) korzysta z ikon i kontraktu komunikacji z Desktopem w `@canopy/ui`. Domena, gateway, worker i pakiety współdzielone nie zależą od `@canopy/ui` ani `@canopy/client-state`. Czyste dane projektowe leżą w `@canopy/domain/design/*`, a stan UI i prezentacja wspólne dla web, desktopu i mobile w `@canopy/client-state`. [Zasady zależności](#zasady-zależności)
- **Usługi domenowe gatewaya (2026-12-04).** Osiem usług domenowych działa poza `GatewayCore`. Linter sprawdza kierunek importów między domenami, a test architektury wykrywa nowe cykliczne zależności między plikami i wskazuje, które z nich przekraczają granice katalogów. `database-runner.ts` i połączenie workera korzystają ze wspólnego modułu transakcji poza `core/`. [Zasady zależności](#zasady-zależności)
- **Repozytoria gatewaya (2026-12-03).** Kod w `api/` i `core/` korzysta z repozytoriów w `store/` i modułach domen. Zewnętrzną granicę transakcji dla powiązanych operacji wyznacza `ActionContext`; repozytorium może wewnątrz niej otworzyć zagnieżdżony savepoint przez `withSqlTransaction`. [Zasady zależności](#zasady-zależności)
- **Usługi domenowe UI (2026-12-04).** Obok `GatewayService` gateway podaje `BotService`, `GitHubService`, `DiagnosticsService`, `ComputerService`, `ConnectorService` i `ThreadService`. Mają te same handlery, uwierzytelnienie, politykę aktora, trasowanie i diagnostykę. Web BFF wywołuje je przez klienty domenowe, także w trasach `/api/*` opartych na `rpc-route.ts`. Mobile udostępnia typowane klienty domenowe obok klienta `GatewayService`. Gateway, który nie wymienia usługi w `ClientCapabilities.domain_ui_services`, dostaje wywołanie jako metodę `GatewayService`. [Usługi domenowe](ui-api.md#usługi-domenowe)
- **Tożsamość żądań (2026-12-03).** Warstwa RPC gatewaya przekazuje niezmienny `ActorContext` każdego żądania: token usługi BFF na porcie procesu albo token sparowanego urządzenia na Network access, zawsze w roli właściciela. To przygotowanie pod wielu użytkowników; zachowanie jednego właściciela się nie zmienia. [GatewayService](ui-api.md#2-gatewayservice)
- **Logowanie użytkowników** nie istnieje. Otwarte decyzje: [§11](#11-decyzje).

Powiązane dokumenty:

- [agent-memory.md](agent-memory.md) — pamięć wątków i botów, zakresy dostępu, wyszukiwanie w gatewayu i edycja w ustawieniach.
- [secrets.md](secrets.md) — zaszyfrowane sekrety projektów w gatewayu, ręczne prośby wątków oraz czasowe pliki na workerach.
- [bots.md](bots.md) — rozmowy botów, trwałość i narzędzia; [bots-harness.md](bots-harness.md) — migracja inferencji na oficjalne harnessy workerów.
- [connectors.md](connectors.md) — współdzielone konta zewnętrznych MCP, OAuth w gateway, granty projektów i botów oraz proxy bez poświadczeń na workerze.
- [github.md](github.md) — konto GitHub App, device flow oraz odczyt, review, cykl PR, metadane i sterowanie CI v1.
- [protocol.md](protocol.md) — kanał gRPC gateway ↔ worker
- [migracja-sqlite.md](migracja-sqlite.md) — postęp migracji bazy gatewaya, zakres zapytań i próby przełączenia.
- [data-model.md](data-model.md) — model danych gatewaya i reguły dostępu
- [worker-config.md](worker-config.md) — zdalna konfiguracja workerów (lokalnie tylko połączenie z gateway)
- [updates.md](updates.md) — niezależny UpdateService, zgodność protokołów, mirror i rollback binarek
- [provider-cli.md](provider-cli.md) — CLI dostawców na workerach: wykrywanie, najnowsze wersje, instalacja i aktualizacja na kliknięcie (nigdy dołączane do Canopy)
- [onboarding.md](onboarding.md) — pierwsza konfiguracja workera i agenta, import, projekty i zadanie przykładowe w web/desktop
- [usage.md](usage.md) — agregaty tokenów, zgłoszonych kosztów i szacunków według stawek API, niezależne od retencji wątków i synchronizowane między połączonymi komputerami.
- [automation-tools.md](automation-tools.md) — lokalne `agent-browser`, `agent-desktop` i `agent-device`: gotowość, granty, bridge MCP i podgląd
- [codex-adapter.md](codex-adapter.md) — adapter Codex app-server: protokół, testy na żywo, izolacja `CODEX_HOME`
- [grok-adapter.md](grok-adapter.md) — Grok CLI przez ACP, native/CLIProxyAPI i MCP narzędzi platformy
- [antigravity-adapter.md](antigravity-adapter.md) — Antigravity CLI przez ACP, izolacja wątków i skille
- [configured-acp.md](configured-acp.md) — konfiguracja OpenCode i innych agentów ACP, uprawnienia oraz wznawianie sesji
- [acp-registry.md](acp-registry.md) — wyszukiwanie i instalacja agenta na wybranym workerze
- [ui-api.md](ui-api.md) — API dla UI, SvelteKit jako BFF (HTTP/1.1 + SSE do przeglądarki, gRPC do gateway)
- [diagnostics.md](diagnostics.md) — Settings → Diagnostics: wspólny widok wydajności komputerów, metryki RPC i łączy, zalecenia, tracing i zbieranie zredagowanych logów
- [mobile.md](mobile.md) — Canopy iOS/Android, Connect przez przypięty TLS, parowanie i automatyczne trasy
- [tailscale.md](tailscale.md) — wykrywanie Tailscale, nazwa MagicDNS jako pierwszy adres i opcjonalne HTTPS over Tailscale dla serwerowego web UI
- [threads.md](threads.md) — projekty, wątki, wątki boczne i forki
- [thread-provider-switching.md](thread-provider-switching.md) — zmiana profilu lub dostawcy, kontynuacja po limicie i zakres przekazywanej historii
- [notifications.md](notifications.md) — alerty systemowe wątków i botów: teksty, podglądy, fokus, dźwięk i brak duplikatów
- [worktrees.md](worktrees.md) — git worktrees: ustawienia w zakresach, tworzenie, status, bezpieczne sprzątanie i zarządzanie
- [transcript.md](transcript.md) — zapis wszystkich zdarzeń, itemy, oś czasu dla frontendu
- [execution.md](execution.md) — tury, praca w tle, subagenci, interakcje, limity
- [goals.md](goals.md) — cele: silnikiem jest harness (Codex goals, Claude `/goal`), platforma je śledzi i steruje nimi z UI
- [agent-bus.md](agent-bus.md) — szyna agentów: delegowanie przez wątki boczne, interakcje, harmonogram; natywna orkiestracja dostawców wyłączona
- [agent-visuals.md](agent-visuals.md) — obrazy w odpowiedziach (`show_images`) i interaktywne visuals (`render_visual`, `render_html`): format, sandbox klientów, trwały zapis
- [thread-transfers.md](thread-transfers.md) — przenoszenie wątku z sesją harnessu i plikami na inny worker
- [workspace.md](workspace.md) — zakładki wątku, karta podsumowania i panel Files/Preview
- [plugins.md](plugins.md) — poradnik Plugins, referencja API i przykłady do uruchomienia w Web i Desktop
- [desktop.md](desktop.md) — Canopy Desktop: kontroler, tryb lokalny, aktualizacje; [desktop-remote-frontend.md](desktop-remote-frontend.md) — tryb zdalny z lokalnym BFF
- [linked-computers.md](linked-computers.md) — połączone komputery (wyłącznie lokalne gatewaye desktopu); [network-access.md](network-access.md) — wspólny port TLS dla telefonów, desktopów, workerów i komputerów
- [deploy.md](deploy.md) — wdrożenie serwera (Docker Compose, binarki, reverse proxy)
- [durability.md](durability.md) — trwałość, graceful shutdown, aktualizacje w trakcie działania
- [`proto/canopy/worker/v1/worker_link.proto`](../proto/canopy/worker/v1/worker_link.proto) — kontrakt łącza gateway ↔ worker

## 1. Cel

Platforma do zarządzania agentami AI dla wielu użytkowników:

- uruchamianie agentów kodujących (Claude Agent SDK, Codex app-server, Grok, Antigravity i konfigurowalne CLI przez ACP) na wielu maszynach i w wielu katalogach, z CLIProxyAPI dla obsługiwanych dostawców,
- boty czatowe z ukrytymi, izolowanymi sesjami harnessów na workerach i trwałą kolejką w gatewayu,
- agenci globalni (dla wszystkich) i prywatni (dla właściciela),
- projekty z wątkami pracującymi w katalogu na workerze, możliwość zmiany dostawcy w rozmowie oraz wątki boczne z opcjonalnym forkiem historii,
- rozmowy agent ↔ agent jako wątki boczne (szyna agentów: tworzenie, follow-upy, statusy), które użytkownik może podejrzeć i kontrolować; natywni subagenci dostawców domyślnie wyłączeni.

## 2. Komponenty

| Komponent | Gdzie działa | Odpowiedzialność |
|---|---|---|
| **Web UI + BFF** | przeglądarka; BFF w procesie gatewaya (serwer) albo kontrolera desktopu | SPA Svelte 5 / SvelteKit (`ssr = false`): wątki, boty, transkrypty na żywo, uprawnienia, ustawienia. adapter-node podaje powłokę z wyglądem użytkownika, wersjonowane assety oraz BFF (`/api/*`, SSE i akcje formularzy) do gRPC gateway. Gateway serwerowy (binarka i obraz) uruchamia BFF we własnym procesie; `CANOPY_WEB=off` daje gateway bez web ([deploy.md](deploy.md#gateway-z-wbudowanym-web-jedna-binarka)). |
| **Desktop** | macOS, Linux, Windows (Electron + kontroler Bun) | Tryb lokalny: kontroler nadzoruje gateway (rola `desktop`) i worker, a BFF działa w jego procesie. Tryb zdalny: tylko lokalny BFF połączony ze zdalnym gatewayem ([desktop.md](desktop.md), [desktop-remote-frontend.md](desktop-remote-frontend.md)). |
| **Mobile** | iOS/Android | Expo development build, Connect protobuf przez streaming `expo/fetch`, token urządzenia w SecureStore. Bez Expo web. |
| **Gateway** | serwer centralny albo lokalny sidecar desktopu (Bun) | Jedyny punkt kontaktu klientów. Autoryzacja właściciela, API, persystencja, outbox komend do workerów, kolejka i narzędzia botów, proxy connectorów, szyna agent ↔ agent, GitHub. Nie wykonuje inferencji. |
| **Worker** | edge device: Linux, Omarchy, macOS, Windows (Bun) | Uruchamia wątki w dozwolonych katalogach oraz ukryte sesje tur botów, przez oficjalne harnessy; wznawia i forkuje wątki. Wykonuje także przyznane narzędzia automatyzacji przez lokalny bridge MCP. Normalizuje zdarzenia i strumieniuje je do gateway. |
| **Push relay** | osobny proces HTTPS (Bun, `apps/push-relay`), domyślnie port 24444; obraz `canopy-push-relay` | Przekazuje powiadomienia gatewayów do Expo Push Service, który dostarcza je przez APNs albo FCM. Gateway wysyła push przez `/v1/push`, sprawdza potwierdzenia przez `/v1/receipt` i chowa powiadomienia cichym pushem przez `/v1/dismiss`. Każde żądanie wymaga poświadczenia bearer: ręcznie wydanego tokenu, którego hash SHA-256 zna relay, albo poświadczenia z automatycznej aktywacji (`/v1/enrollment/*`). Aktywację zatwierdza atestacja Apple App Attest lub Google Play Integrity wykonana przez telefon i przekazana przez gateway. Takie poświadczenie obejmuje jeden token Expo i platformę, a relay zapisuje jego hash w prywatnej bazie SQLite. Relay przyjmuje tylko TLS 1.3 i ogranicza liczbę żądań. Podgląd dociera do relaya zaszyfrowany: relay nie zna tytułu ani treści, a identyfikator rozmowy zostaje na gatewayu ([notifications.md](notifications.md#prywatność-transportu-i-podglądu), [deploy.md](deploy.md#relay-powiadomień-push)). |
| **SQLite** | lokalny plik gatewaya | Użytkownicy, projekty, agenci, workery, wątki, tury, transkrypty, boty, outbox, audyt. |
| **Dostawcy LLM** | zewnętrznie | Anthropic / OpenAI / xAI / Google. Inferencję wykonują oficjalne CLI/SDK na workerze, również dla botów. |

BFF trzyma w pamięci model odczytu jednego właściciela i celu gatewaya, zasilany
przez wspólny strumień gRPC. Frontend dostaje snapshoty i zmiany przez SSE, w tym
gotowe projekcje wczytanych paneli i list. Cache i odczyty w toku są współdzielone
między oknami procesu; historia ma ograniczony ogon oraz strony na żądanie.
Zmiana celu zamyka strumienie i usuwa prywatny stan. Szczegóły: [ui-api.md](ui-api.md#współdzielone-odczyty).

Jedną bazę na lokalnym dysku obsługuje jeden proces gatewaya. Gateway ma jedno połączenie do zapisu i domyślnie cztery do szybkich odczytów. Przy pierwszym kosztownym odczycie otwiera dodatkowe połączenie w osobnym wątku Bun. Migawki tylko do odczytu mogą zarezerwować ten wątek na całą stronę historii, łącznie ze sprawdzeniem właściciela. Transakcje zapisu, savepointy i jawne rezerwacje korzystają z pisarza. Worker łączy się z gatewayem przez WorkerLink i prowadzi własny dziennik SQLite. Połączone komputery mają osobne bazy i synchronizują dane przez protokół Canopy. [Widoczność zmian i zamykanie puli](durability.md#połączenia-sqlite-gatewaya)

Nowy desktop tworzy plik w profilu użytkownika. Wdrożenia Compose instaluje i aktualizuje skrypt uruchamiany na hoście, który wiąże gateway z trwałym wolumenem bazy. SQLite jest jedynym obsługiwanym silnikiem. Desktop i serwer z nieprzeniesioną bazą PostgreSQL odmawiają startu. [Aktualizacja takiej instalacji](migracja-sqlite.md#aktualizacja-instalacji-z-postgresql) [Uruchamianie bazy desktopu](../apps/desktop/src/runtime/local-database.ts) · [Wdrożenie serwerowe](deploy.md#sqlite-w-compose-i-systemd)

Lokalne narzędzia automatyzacji są wykonywane wyłącznie przez worker. Gateway
wykrywa gotowość, przechowuje grant per worker i właściciel oraz autoryzuje
wywołania bieżącej tury; nie uruchamia binarek. Wątki dostają
prywatny workerowy bridge MCP na loopbackie. Osobny, nietrwały podgląd wątku
przenosi obraz i bezpośrednie sterowanie użytkownika przez WorkerLink, gateway
i BFF (SSE). Browser używa natywnego strumienia WebSocket `agent-browser` dla
sesji wątku, Desktop/Device — anulowalnych pętli zrzutów. Klient nie łączy się
z portem ani adresem narzędzia na workerze; gateway egzekwuje właściciela, grant
i bieżące łącze. Po autoryzacji rzeczywistego wywołania lokalnego MCP przez wspólny
bridge gateway publikuje typowaną, nietrwałą aktywność dla żywych obserwatorów
wątku i automatycznego mini podglądu; nie zawiera ona surowych argumentów, URL-i ani
tekstu i nie trafia do historii ([automation-tools.md](automation-tools.md)).

Dla współdzielonego Agent Device wątek, proces modelu i katalog roboczy pozostają
na workerze źródłowym. Worker z urządzeniem prowadzi pulę rezerwacji, utrzymuje
natywną sesję MCP i obsługuje Preview. Gateway łączy oba uwierzytelnione
WorkerLinki na podstawie projektu, grantów i bieżącej rezerwacji.
Workerów można umieścić w osobnych sieciach. Wystarczy, że oba łączą się
z tym samym gatewayem. [Przepływ plików](automation-tools.md#pliki-aplikacji-i-wyniki)

Gateway ma rolę startową: domyślnie `server`; kontroler Canopy Desktop oznacza własny
sidecar trybu lokalnego jako `desktop`. To wewnętrzna decyzja runtime, bez ustawienia
w UI. **Linked computers łączy wyłącznie lokalne gatewaye aplikacji desktopowych**
([linked-computers.md](linked-computers.md)). Serwer Docker/binarny nie uruchamia usług
linkowania ani discovery/mDNS, nie synchronizuje luster/konfiguracji, nie przenosi rzeczy
i nie pośredniczy między gatewayami. Istniejące relacje zachowuje jako `inactive`.
Network access nadal przyjmuje telefony, klienty desktopowe i workery, odrzucając
handshake komputerów. `GetClientCapabilities` ogłasza rolę i `linked_computers`;
web oraz desktop remote chowają linkowanie zgodnie z capability podłączonego gatewaya.

Lokalny odczyt nie czeka na I/O połączonego komputera. Listy korzystają z zatwierdzonych
luster i ostatnich odpowiedzi, a odświeżanie partnerów działa w tle z ograniczeniem
współbieżności i backoffem. Obecność jest oddzielona od danych: utrata łącza wyłącza
akcje wymagające domu, ale nie usuwa jego wątków, workerów ani projektów. Web/desktop
i mobile stosują wspólne reguły `@canopy/client-state/linked-snapshot`. BFF ma oddzielne pule
HTTP/2 dla lokalnych i zdalnych unary oraz lokalnych i zdalnych subskrypcji, więc wisząca zdalna
akcja lub stream nie zajmuje lokalnych slotów. Szczegóły i czasy: [linked-computers.md](linked-computers.md#zsumowany-widok).

### Stan klienta: szkice i workspace wątku

Schemat, palety i szerokość wątku są preferencjami lokalnego profilu klienta.
Nowe klienty jednorazowo kopiują dawne ustawienia konta przy braku zapisu
lokalnego. [Wygląd](appearance.md)

Szkice kompozytora są prywatnymi danymi właściciela, oddzielonymi od historii.
Klient zachowuje lokalny szkic dla każdego wątku i celu nowego wątku.
Gateway przechowuje automatycznie synchronizowane kopie; urządzenie odbierające
wybiera przejęcie. Nie wysyła ich do workerów ani modeli. Szczegóły:
[ui-api.md](ui-api.md#szkice-kompozytora-i-przekazywanie-między-urządzeniami).

Wątek web/desktop i mobile ma lokalny workspace: rozmowę jako pierwszą kartę
(w web/desktop pod tytułem wątku), karty plików (jeden zastępowalny preview
i karty utrwalone), pełnego PR oraz wyniku zadania w tle. Podsumowanie wątku
to pływająca karta w rogu obszaru rozmowy (pigułka, popover albo arkusz),
a prawy panel web/desktop łączy drzewo Files, listę zmian Git `Diff`
z wirtualizowaną kartą wszystkich zmian i zbiorczym review dla agenta oraz interaktywny Preview
(Browser/Desktop/Device), a podsumowanie może mieć pod sobą automatyczny mini
podgląd; natywny mobile ma tytuł jako kartę rozmowy, przełącznik kart i arkusze
`Thread details`, `Files` oraz ręczny, pełnoekranowy `Preview` Browser/Desktop/Device, przesyłany
bezpośrednio przez Connect i przypięty TLS. Metadane kart są stanem urządzenia,
bez synchronizacji między klientami. Treści plików i ich niezapisane edycje
pozostają w ograniczonych cache pamięci, niezależnie od dogrzewania transkryptów.
Gateway wyprowadza zakres plików z właściciela i wątku. Drzewo jest leniwe,
stronicowane; stream zmian niesie invalidacje wybranego zakresu, bez pełnego
snapshotu drzewa ani historii. Szczegóły: [workspace.md](workspace.md),
[ui-api.md](ui-api.md#moduły-workspaceu-wątku) i [mobile.md](mobile.md).

### Nawigacja web/desktop

Status (2026-12-26, kod źródłowy). W **Settings → Appearance → Navigation**
użytkownik wybiera widoczność Decisions, Activity i skrótów do dziewięciu widoków w szynie
i szufladzie. Osobno wybiera widoczność nazw w szynie, przycisku do ich przełączania
i przykładowych zadań pod kompozytorem. Widoczność priorytetów nad listą wątków ustawia w **Settings → Threads → Thread list → Sidebar → Today priorities**.
[Ustawienia widoczności](ui-api.md#widoczność-narzędzi-i-widoków)

Status gałęzi rozwojowej (2026-12-09). Compact zmniejsza szynę i domyślną
szerokość sidebara w układzie kolumnowym. [Skala interfejsu](ui-scale.md)

W webie i Desktopie szyna nawigacji obsługuje jedenaście widoków. Przy samych ikonach od `lg`
ma 48 px w Standard lub 40 px w Compact przy obsłudze bez dotyku. Widoki z numerami to
**Threads**, **Bots**, **Connectors**, **Issues**, **Pull requests**,
**Projects**, **Skills**, **Automations** i **Autoresearch** (Mod+1…9). **Today** i **Explore Canopy** pozostają bez numeru.
**Show labels** rozszerza szynę proporcjonalnie do rozmiaru interfejsu. **Hide labels** przywraca ikony.
Tryb automatyczny pokazuje nazwy przy `offerOnboarding`, gęstości Standard i szerokości od 80 rem. Od `lg` Mod+B i
`SidebarToggle` zwijają lub rozwijają sidebar. Connectors, Skills, Automations, Autoresearch, Today i Explore Canopy
nie mają sidebara, więc w tych widokach nie ma przełącznika, a Mod+B od `lg`
nic nie robi. Poniżej `lg` Mod+B otwiera szufladę nawigacji w każdym widoku. Dolna część
szyny ma skróty Provider usage, Workers, Updates, Usage i Settings, opcjonalne Decisions i Activity
oraz kropkę stanu połączenia. [Decisions](execution.md#kolejka-decyzji-właściciela)
zbiera pytania i zgody dla właściciela. Najechanie na Provider usage, Workers, Updates
lub Usage pokazuje podsumowanie w popoverze, a Settings otwiera się
w nakładce nad bieżącym widokiem. Poniżej `lg` szyna i sidebar widoku są
w szufladzie. Mobile zachowuje zakładki modułów i stopkę sidebara.

Projects (`/projects`), Connectors (`/connectors` z podstronami GitHub i
MCP server) oraz Skills (`/skills`, dawniej Agent environment) są osobnymi
widokami szyny, a Settings ich nie zawiera. Stare adresy `/settings/projects…`,
`/settings/connectors`, `/settings/github`, `/settings/mcp-server` i
`/settings/agent-environment` prowadzą do nowych stron z zachowaniem zapytania
i kotwicy. Na iOS i Androidzie Projects, Connectors, GitHub i Agent environment
zostają w katalogu Settings.

Widok [Autoresearch](autoresearch.md) (`/autoresearch`, Mod+9) udostępnia badania
i raporty na gatewayu z metodą `Autoresearch`. Wymaga włączonego modułu Threads.
Na [telefonie](mobile.md#autoresearch) widok otwiera się z menu **Tools**. Aplikacja
łączy się bezpośrednio ze sparowanym gatewayem przez Connect. Wszystkie klienty
korzystają ze wspólnych funkcji synchronizacji, indeksowania hipotez, grupowania
gałęzi, porównywania prób i eksportu Markdown w `@canopy/ui`.

Widok **Automations** (`/automations`, Mod+8) łączy edytor przepływów z listą
zaplanowanych zadań dostępną także w **Settings → Scheduled tasks**
(`/settings/schedules`). Po wyłączeniu modułu Threads skrót Automations
prowadzi do **Settings → General**, gdzie można ponownie włączyć wątki.

Widok **Pull requests** łączy pull requesty projektów z GitHuba
(konto natywne lub GitHub MCP z grantem projektu), pogrupowane po
repozytoriach, ze stanem CI i review. Widok **Issues** łączy zgłoszenia kont
Linear, Jira (także kilku witryn) i GitHub, pokazuje stan każdego źródła
(np. konto do ponownego połączenia albo limit zapytań) i otwiera z
wybranego zgłoszenia nowy wątek. BFF scala strony z lokalnego gatewaya
i maksymalnie czterech połączonych komputerów oraz podaje stan każdego domu.
Szczegóły: [ui-api.md](ui-api.md#lista-pull-requestów-projektów),
[ui-api.md](ui-api.md#lista-issues), [github.md](github.md#widok-pull-requests)
i [linked-computers.md](linked-computers.md#federacja-issues).

## 3. Diagram komponentów i połączeń

Diagram logiczny pokazuje role, niezależnie od sposobu wdrożenia. Trzy topologie
poniżej pokazują, gdzie działają procesy.

```mermaid
flowchart LR
    subgraph Clients["Klienci"]
        UI["Przeglądarka /<br/>okno desktopu"]
        M["Canopy iOS / Android"]
    end

    BFF["Web BFF (SvelteKit)"]

    subgraph GWBox["Gateway (Bun)"]
        GW["API · autoryzacja właściciela<br/>outbox komend · szyna agentów<br/>kolejka i narzędzia botów<br/>proxy connectorów · GitHub"]
    end

    DB[("Plik SQLite")]

    subgraph Edge["Workery"]
        W["Worker"]
        H["Claude Agent SDK · Codex app-server · Grok, Antigravity i inne CLI przez ACP"]
    end

    LLM["Anthropic / OpenAI / xAI / Google<br/>albo CLIProxyAPI"]

    PR["Push relay"]
    EXPO["Expo Push Service<br/>APNs / FCM"]

    UI -- "HTTP: JSON / SSE" --> BFF
    BFF -- "gRPC HTTP/2" --> GW
    M -- "Connect, przypięty TLS<br/>token urządzenia" --> GW
    GW -- "bun:sqlite" --> DB
    W -- "gRPC bidi stream<br/>połączenie inicjuje worker" --> GW
    W --- H
    H -- "HTTPS" --> LLM
    GW -- "HTTPS, TLS 1.3<br/>poświadczenie bearer" --> PR
    PR -- "HTTPS" --> EXPO
    EXPO -. "push" .-> M
```

### Topologia: serwer (Docker Compose albo binarka)

```mermaid
flowchart LR
    B["Przeglądarka"] -- "HTTPS" --> RP["Reverse proxy TLS<br/>albo Tailscale Serve"]
    RP -- "HTTP 127.0.0.1:3000" --> WEB
    subgraph G["Proces gatewaya (rola server)"]
        WEB["Web BFF + SPA"]
        GW["Gateway gRPC :7443"]
        NA["Network access<br/>(Compose: :24443)"]
    end
    WEB -- "gRPC, token usługi" --> GW
    GW --> DB[("Plik SQLite")]
    P["Telefon"] -- "Connect, pin, token urządzenia" --> NA
    D["Desktop remote"] -- "gRPC, pin, token desktop" --> NA
    WR["Zdalny worker"] -- "WorkerLink, pin z enrollmentu" --> NA
    WO["Worker (istniejący adres)"] -- "WorkerLink" --> GW
```

Serwer nie uruchamia linkowania komputerów. Wydania sprzed wbudowanego web mają
w Compose osobną usługę `web` z tym samym BFF; migracja: [deploy.md](deploy.md#docker-compose-jeden-host).

### Topologia: Canopy Desktop w trybie lokalnym

```mermaid
flowchart LR
    subgraph App["Canopy Desktop"]
        E["Electron main + okno"]
        subgraph C["Kontroler Bun"]
            WEB["Web BFF<br/>127.0.0.1"]
        end
        DB[("Plik SQLite")]
        GW["Gateway (rola desktop)"]
        W["Lokalny worker"]
    end
    E -- "HTTP, sekret sesji uruchomienia" --> WEB
    WEB -- "gRPC, lokalny token usługi" --> GW
    C -. "nadzoruje" .-> GW & W
    GW --> DB
    W -- "WorkerLink, loopback" --> GW
    X["Telefony, desktop remote,<br/>zdalne workery"] -- "Network access" --> GW
```

BFF desktopu wymaga `X-Canopy-Desktop-Session` z losowym 256-bitowym sekretem
uruchomienia, wspólnym wyłącznie dla Electron main i kontrolera przez prywatne stdin.
Listener HTTP sprawdza sekret oraz Host/Origin przed adapter-node, także dla setupu,
statycznych assetów, API i SSE; odrzuca żądania bez autoryzacji kodem 403 z `no-store`.
Main dodaje nagłówek tylko dla własnych okien i głównej ramki na dokładny origin BFF,
a przed handlerem kontroler go usuwa. Jedyny wyjątek bez sekretu to dokładny GET
callbacku OAuth z kontrolą Host i nawigacji dokumentu oraz state/binding/TTL w gatewayu.
Zwykła przeglądarka nie ma dostępu do aplikacji. Origin i magazyny profilu pozostają
bez zmian. HTTPS over Tailscale jest niedostępne dla roli `desktop`, a Network access
sparowanych klientów nadal działa. Ochrona nie izoluje od procesu tego samego
użytkownika zdolnego czytać pamięć lub użyć debuggera; szczegóły w
[desktop.md](desktop.md#granice-i-zgodność).

W trybie zdalnym kontroler uruchamia tylko BFF: nie startuje lokalnego gatewaya,
bazy ani workera. BFF łączy się ze zdalnym gatewayem przez Network access,
sprawdza pin certyfikatu i używa odwoływalnego tokenu rodzaju `desktop`
z parowania, nigdy tokenu usługi serwera ([desktop-remote-frontend.md](desktop-remote-frontend.md)).

### Topologia: połączone komputery

```mermaid
flowchart LR
    subgraph A["Desktop A (lokalny)"]
        GA["Gateway A"]
        WA["Worker A"]
    end
    subgraph B["Desktop B (lokalny)"]
        GB["Gateway B"]
        WB["Worker B"]
    end
    GA <-- "gRPC, wzajemny przypięty TLS 1.3<br/>Network access" --> GB
    WA --> GA
    WB --> GB
    P["Telefon sparowany z A"] -- "Connect" --> GA
```

Każda rzecz ma dom na jednym komputerze; akcje są trasowane do domu, a partnerzy
czytają lustra do odczytu offline. Telefon i klienty widzą zsumowany zbiór przez
gateway, z którym są sparowane ([linked-computers.md](linked-computers.md)).

### Tabela połączeń

| Od → do | Protokół | Kto inicjuje | Uwagi |
|---|---|---|---|
| Przeglądarka ⇄ SvelteKit (BFF) | HTTPS (HTTP/1.1): strony, akcje, JSON; SSE dla zmian na żywo | przeglądarka | Prywatny adres gRPC BFF i token usługi zostają na serwerze; UI pokazuje publiczne adresy dla workerów (z pinem Network access) i jednorazowe sekrety enrollment/rotacji ([ui-api.md](ui-api.md)). |
| Okno desktopu ⇄ lokalny BFF | HTTP na loopback: dokumenty, assety, JSON, SSE | Electron | Sekret sesji uruchomienia w nagłówku dodawanym przez main; bez dostępu z przeglądarki poza wąskim callbackiem OAuth ([desktop.md](desktop.md#granice-i-zgodność)). |
| SvelteKit → Gateway | gRPC (HTTP/2), `GatewayService` i usługi domenowe UI, token usługi | SvelteKit | Komendy i strumienie (`WatchThread`, `WatchOverview`); ten sam serwer co workery. Web wbudowany w gateway bierze adres i token z konfiguracji gatewaya; lokalny desktop dostaje je od kontrolera. |
| Desktop remote (lokalny BFF) → Gateway | gRPC (HTTP/2) przez przypięty TLS, port Network access | kontroler desktopu | Odwoływalny token rodzaju `desktop` z parowania (kod + pin), pełny zakres UI właściciela; bez tokenu usługi ([desktop-remote-frontend.md](desktop-remote-frontend.md)). |
| Mobile → Gateway | HTTPS Connect, przypięty certyfikat | aplikacja | Unary i server streaming przez natywny transport TLS. Jeden listener Network access, automatyczne trasy i osobny odwoływalny token urządzenia; administracja urządzeniami tylko przez BFF. |
| Gateway ⇄ połączony komputer | gRPC HTTP/2, wzajemny przypięty TLS 1.3, port [dostępu sieciowego](network-access.md) | oba | Settings → Network access włącza listener i określa dozwolone sieci. Gateway wykrywa adresy i ogłasza je łączem ([linked-computers.md](linked-computers.md)). |
| Worker ↔ Gateway | gRPC, główny strumień dwukierunkowy i osobna sesja HTTP/2 dla podglądu po negocjacji, TLS | **Worker** | Nowe zdalne workery używają Network access i pinu z enrollmentu. Istniejące zachowują port serwera; automatycznie przechodzą na osiągalny przypięty adres i zachowują fallback. Lokalny worker desktopu używa loopback. Szczegóły: [protocol.md](protocol.md). |
| Worker → Gateway (aktualizacje) | osobny gRPC `canopy.update.v1.UpdateService`, ten sam port HTTP/2 | **Worker** | Zamrożony kontrakt działa także po odmowie WorkerLink. Werdykt, polecenia, postęp, mirror binarki; [updates.md](updates.md). |
| Gateway → lokalny plik SQLite | `bun:sqlite` przez Effect SQL | gateway | WAL, `synchronous=FULL`, transakcje zapisu z `BEGIN IMMEDIATE`. |
| Gateway → push relay → Expo Push Service | HTTPS; do relaya TLS 1.3 z weryfikacją certyfikatu | gateway | Poświadczenie bearer instalacji: ręcznie wydany token albo poświadczenie relaya Canopy z atestacji telefonu. Relay przekazuje zaszyfrowany podgląd do Expo, które dostarcza push przez APNs albo FCM ([notifications.md](notifications.md#prywatność-transportu-i-podglądu)). |
| Worker → LLM | HTTPS (przez SDK/CLI) | Worker | Login CLI (Claude Code / Codex / Grok / Antigravity) zostaje na urządzeniu. Klucz proxy lub endpointu API przychodzi z gateway w `WorkerConfig` i jest trzymany tylko w pamięci workera i env procesu harnessu ([proxies.md](proxies.md)). |

### Dlaczego worker inicjuje połączenie

Edge device zwykle stoi za NAT-em, ma dynamiczne IP lub jest laptopem. Gateway nie może się do niego dodzwonić. Worker otwiera więc jeden długożyjący strumień gRPC do gateway. Komendy z gateway płyną w dół tym samym strumieniem. Na urządzeniu nie trzeba otwierać portów.

## 4. Wątki i boty

| Cecha | Wątek (projekt, wątek główny lub boczny) | Bot |
|---|---|---|
| Runtime | Worker na edge device | Ukryta sesja harnessu na workerze z ustawienia Runs on; kolejka tur, rozmowa i narzędzia w gatewayu |
| Silnik | Claude Agent SDK, Codex app-server, Grok, Antigravity i konfigurowalne CLI przez ACP | Claude, Codex lub Grok z narzędziami platformy przez Canopy MCP |
| Pliki i shell | Tak, w `cwd` wątku (w dozwolonych katalogach workera) | Brak dostępu do projektów i plików użytkownika workera. Przełącznik Files ogranicza narzędzia plikowe do prywatnego scratch rozmowy (200 MiB) i daje `download_file` oraz wysyłanie plików jako załączników; Web access włącza natywne narzędzia sieciowe harnessu ([bots.md](bots.md#dostęp-do-sieci-i-izolowane-pliki)) |
| Miejsce uruchomienia | wątek przypisany do workera i workspace’u, z możliwością zmiany worktree | Runs on wybiera workera. Wspólna rozmowa ma własny home harnessu, a źródło tury wskazuje scratch. Zmiana workera nie przenosi scratch |
| Poświadczenia | Login CLI na workerze albo klucz proxy z `WorkerConfig` | Login instancji lub proxy obsługiwane przez harness; brak credentiali w kontekście bota |
| Transkrypt | `thread_events` + projekcja `thread_items` | Journal workera → `bot_harness_events` → `bot_messages` w rozmowie bota |

Agent to szablon bez miejsca uruchomienia. Wątek przypina agenta (snapshot konfiguracji) do dostawcy, workera i katalogu. Szczegóły: [threads.md](threads.md).

Boty mają własne tabele (`bots`, `bot_turns`, `bot_messages`, `bot_harness_*` i inne),
a nie projekt ani wątek; ich rozmowa nie trafia do `thread_events`. Szczegóły:
[bots.md](bots.md), [bots-harness.md](bots-harness.md).

Wiadomość w Canopy oraz przyjęte wiadomości ze Slacka, Telegrama i Discorda
trafiają do wspólnej rozmowy bota. Gateway zachowuje nadawcę i źródło każdej
tury. Dzięki temu model może podjąć ten sam temat z innego kanału, a gateway
wie, gdzie dostarczyć odpowiedź. W trybie `reply` wysyła ją do źródła, w trybie
`notify` przekazuje podsumowanie właścicielowi w Canopy. Bot może też jawnie
wybrać inny dostępny cel i wysłać do niego wiadomość lub załączniki po zgodzie
na dane konto i rozmowę. Uprawnienia do notatek, załączników i administracji zależą od
pochodzenia tury oraz aktualnych grantów. [Rozmowy przez komunikatory](bots.md#rozmowy-przez-komunikatory)

Slack odbiera zdarzenia przez Socket Mode, Telegram przez `getUpdates`,
a Discord przez WebSocket. Konto Slack Bot może używać samodzielnej aplikacji
albo aplikacji konta Slack User z osobną zgodą OAuth bota. Sekrety pozostają
w gatewayu. Właściciel przypisuje konta i trasy do bota, wybiera kanały,
nadawców, sposób dostarczania i instrukcje. Może skonfigurować nasłuchiwanie
w prywatnej wiadomości w Canopy. Gateway buforuje dopuszczone wiadomości bez
inferencji. Partię z tego samego źródła może dołączyć przez nietrwały
`SteerBotTurn`. Potwierdzenie w journalu oznacza przyjęcie przez harness.
Pozostałe wejścia czekają w kolejce bota na własną turę.

Wątki używają komend workera; boty mają osobną trwałą komendę `RunBotTurn`, bez
sztucznego projektu lub wątku. Gateway wykonuje narzędzia i autoryzuje efekty;
nie ma klienta HTTP inferencji. Interfejs runtime'u wątków:

```ts
interface ThreadRuntime {
  create(thread: ThreadSpec, fork?: ForkSpec): Effect<void, ThreadError>;
  startTurn(thread: ThreadSpec, turnId: TurnId, input: UserInput): Effect<void, ThreadError>;
  interruptTurn(threadId: ThreadId, turnId: TurnId): Effect<void, ThreadError>;
  unload(threadId: ThreadId): Effect<void, ThreadError>;
}
// WorkerThreadRuntime  — zapisuje komendę w outboxie, dostarcza ją przez strumień gRPC do workera
```

## 5. Przepływy danych

### 5.1 Rejestracja i połączenie workera

```mermaid
sequenceDiagram
    autonumber
    actor U as Użytkownik
    participant UI as Web UI
    participant GW as Gateway
    participant DB as SQLite gatewaya
    participant W as Worker

    U->>UI: "Dodaj worker"
    UI->>GW: CreateWorkerEnrollment(name, tags)
    GW->>DB: insert worker_enrollments (SHA-256, tagi, TTL 30 min)
    GW-->>UI: jednorazowy token
    U->>W: canopy-worker enroll --gateway URL
    U->>W: jednorazowy token przez stdin
    W->>GW: WorkerEnrollmentService.Enroll(token, hostname, os, arch)
    GW->>DB: transakcja: worker (owner = U), tagi, config, instancje, zużycie tokenu
    GW-->>W: worker_id + poświadczenie workera
    Note over W: zapis w lokalnym configu (uprawnienia 0600)
    W->>GW: WorkerLinkService.Connect (bidi stream)
    W->>GW: Hello(worker_id, wersja, wykryte CLI, kursory wątków, config_version)
    GW->>DB: update workers (status = online, capabilities)
    GW-->>W: Welcome(ostatnie zapisane seq per wątek)
    GW-->>W: WorkerConfig(katalogi, dostawcy, profile, limity)
    W->>GW: ConfigApplied(issues, dostępność)
    loop co 15 s
        W->>GW: Heartbeat
    end
```

### 5.2 Wątek agenta SDK: utworzenie, tura, strumień transkryptu

```mermaid
sequenceDiagram
    autonumber
    participant UI as Web UI
    participant GW as Gateway
    participant DB as SQLite gatewaya
    participant W as Worker
    participant SDK as Claude SDK / Codex app-server

    UI->>GW: CreateThread(project, workspace, cwd, agent | provider)
    GW->>GW: authz: projekt, workspace, worker, agent
    GW->>DB: insert threads (status = creating) + worker_commands(CreateThread)
    GW->>W: Command.CreateThread(ThreadSpec, ForkSpec?)
    W->>W: walidacja: cwd w dozwolonych katalogach, profil dostawcy
    W->>SDK: nowy wątek / forkSession / thread/fork
    W->>GW: ThreadEvent(thread_ready, provider_thread_id)
    GW->>DB: threads.provider_thread_id, status = idle

    UI->>GW: SendMessage(thread_id, tekst, client_request_id)
    GW->>DB: insert turns (queued) → running + worker_commands(StartTurn)
    GW->>W: Command.StartTurn(ThreadSpec, turn_id, input)
    W->>SDK: (resume w razie potrzeby) query() / turn/start
    loop zdarzenia dostawcy
        SDK-->>W: SDKMessage / notyfikacja JSON-RPC
        W->>W: normalizacja do itemów, journal_seq++, zapis do dziennika
        W->>GW: ThreadEvent(thread_id, event_id, journal_seq, turn_id, body, raw)
        GW->>DB: seq, thread_events (dedup po event_id) + thread_items w jednej transakcji
        GW-->>UI: event (live)
        GW-->>W: EventAck(thread_id, journal_seq)
    end
    SDK-->>W: result / turn/completed
    W->>GW: ThreadEvent(turn_finished: completed, provider_turn_ref, usage)
    GW->>DB: turns.status = completed, następna tura z kolejki
```

### 5.3 Akcje z gateway do workera

```mermaid
sequenceDiagram
    autonumber
    participant UI as Web UI
    participant GW as Gateway
    participant W as Worker
    participant SDK as SDK

    UI->>GW: SendMessage / SteerTurn / InterruptTurn / StopTask / UnloadThread
    GW->>W: Command(command_id, ...)
    W->>SDK: przekaż wiadomość / przerwij turę / zakończ
    W-->>GW: CommandResult(command_id, ok | error)

    Note over SDK,W: Interakcja: zgoda, pytanie, formularz MCP
    SDK->>W: canUseTool / AskUserQuestion / item/*/requestApproval / requestUserInput
    W->>GW: InteractionRequest(request_id, thread_id, turn_id?, item_id, kind)
    GW-->>UI: item interaction_prompt (live)
    UI->>GW: odpowiedź (allow | deny | answer)
    GW->>W: InteractionResponse(request_id, ...)
    W->>SDK: zwróć odpowiedź
```

### 5.4 Bot: kolejka na gatewayu, harness na workerze

```mermaid
sequenceDiagram
    autonumber
    participant UI as Web UI
    participant GW as Gateway
    participant DB as SQLite gatewaya
    participant W as Worker + oficjalny harness

    UI->>GW: SendBotMessage(bot_id, tekst, client_request_id)
    GW->>DB: insert bot_turns (queued)
    GW->>DB: atomowe przejęcie tury, zapis tokenu i lease_until
    GW->>DB: worker_commands(RunBotTurn), bot_harness_turns
    GW->>W: RunBotTurn (historia + instrukcje + schematy MCP)
    loop delty
        W-->>GW: ThreadEvent z journalu
        GW->>DB: bot_harness_events + projekcja tekstu
        GW-->>UI: snapshot rozmowy (live)
    end
    W-->>GW: TurnFinished (wynik, źródło, kod i klasa błędu)
    GW->>DB: bot_messages, bot_turns.status = completed lub failed
```

### 5.5 Agent ↔ agent: szyna agentów

Delegowanie i harmonogramy w wątkach udostępnia **szyna agentów** platformy: wątki boczne (`spawn_thread`, `send_message`, `wait_threads`, `get_thread`, `read_thread`, `list_threads`, `interrupt_thread`, `close_thread`, `list_agents`), odpowiadanie na pytania wątków bocznych (`list_interactions`, `answer_interaction`) i harmonogram (`schedule_wakeup`, `schedule_recurring`, `list_schedules`, `cancel_schedule`). Dwa poziomy: wątek główny orkiestruje, wątki boczne wykonują pracę. Użytkownik może pisać w każdym wątku.

- `spawn_thread` i `send_message` nie blokują; wynik przychodzi jako powiadomienie (steer do trwającej tury, inaczej nowa tura) albo przez ograniczone w czasie `wait_threads`. Wiadomość dziecka do pracującego rodzica domyślnie dołącza do jego tury; gdy rodzic czeka na dziecko, kończy oczekiwanie z treścią wiadomości. Odczytane wejścia oczekujące są wycofywane transakcyjnie.
- `start_thread` wybiera workspace po nazwie albo ID projektu i workera. Wątek
  główny pojawia się w wybranym projekcie, a pierwsza tura może odesłać raport źródłu.
  Na tym samym gatewayu źródło może też poczekać przez `wait_threads` na wiadomość lub wynik z tego wątku.
- Sterowanie obejmuje tylko potomków. Szyna ogranicza liczbę wątków, harmonogramów i przeskoków (`hops`) bez udziału człowieka.
- Narzędzia trafiają do Claude jako serwer MCP w procesie workera, do Codexa jako `dynamicTools`, a do agentów ACP przez serwer MCP przypisany do sesji. Wykonuje je gateway.

Szczegóły, diagram przepływu i reguły: [agent-bus.md](agent-bus.md).

## 6. Wielu użytkowników: agenci globalni i prywatni

Szczegóły i tabele: [data-model.md](data-model.md#reguły-dostępu).

- **Agent globalny** (`scope = global`) — tworzy i edytuje go admin. Może go używać każdy użytkownik.
- **Agent prywatny** (`scope = private`) — widzi go i używa tylko właściciel.
- **Projekty i ich wątki należą do właściciela projektu**, także gdy wątek używa agenta globalnego. Użytkownicy nie widzą nawzajem swoich wątków z tym samym agentem globalnym.
- **Workery** mają właściciela albo są współdzielone. Workspace projektu może wskazywać worker właściciela projektu albo współdzielony. Agent (globalny lub prywatny) nie ma miejsca uruchomienia; decyduje o nim wątek.

Gateway sprawdza właściciela przy każdym odczycie i zapisie danych prywatnych. Zapytania i ograniczenia bazy pilnują powiązań projektów, wątków i workerów.

Wdrożone (2026-12-03): interceptor listenera ustawia dla każdego żądania `GatewayService` niezmienny `ActorContext` (`userId`, rola `owner`, rodzaj uwierzytelnienia, a dla urządzenia jego identyfikator i rodzaj klienta). Handlery w `apps/gateway/src/api/` biorą z niego tożsamość i użytkownika danych, zamiast czytać właściciela z konfiguracji rdzenia. Rdzeń (`core/`) nadal działa dla jednego właściciela instalacji. Logowanie użytkowników i sesje BFF z kontem pozostają otwartą decyzją ([§11](#11-decyzje)). [Aktor żądania](ui-api.md#2-gatewayservice)

## 7. Transkrypt i normalizacja zdarzeń

Worker zamienia natywne zdarzenia dostawców na `ThreadEvent` z ściśle typowanymi **itemami** (wiadomość, rozumowanie, komenda, zmiana pliku, narzędzie, subagent, zadanie w tle, plan, zgoda, wywołanie agenta, ...). Każde zdarzenie, także między turami i bez mapowania, trafia do bazy razem z oryginałem. Duże treści idą do blobów, nic nie jest przycinane. Gateway nadaje jedną kolejność (`seq`) zdarzeniom workera i platformy, a projekcja `thread_items` daje frontendowi gotowy stan.

Model, mapowanie Claude/Codex i sposób ładowania na frontendzie: [transcript.md](transcript.md).

Przy zapisie tekstu gateway zamienia NUL i niesparowane surogaty na U+FFFD, także
w JSON dostawcy. Ta normalizacja obowiązuje również po zmianie silnika. Pozostałe trwałe
błędy danych nie blokują łącza: oryginalne bajty trafiają do kwarantanny, a historia
otrzymuje ostrzeżenie. Kursor i wynik zastępczy muszą być zatwierdzone przed ACK
([trwałość](durability.md#31-dziennik-lokalny)).

Typy protokołu app-server generuje sam Codex (`codex app-server generate-ts`); będą wersjonowane razem z przypiętą wersją Codexa.

## 8. Profile dostawców i CLIProxyAPI

Połączenia są teraz definiowane w Settings → Proxies i wskazywane przez instancje
providerów. Dane, migracja i mapowania: [proxies.md](proxies.md). Opis WorkerConfig
poniżej pozostaje formatem dostawy do harnessów; gateway rozwiązuje współdzieloną
referencję proxy przed wysłaniem konfiguracji.

[CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) to opcjonalny pośrednik zgodny z API Anthropic/OpenAI. Zapisane proxy konfiguruje połączenia Claude Code, Codexa i Groka; publiczne opcje transportu Codexa przechodzą przez `ProviderProfileConfig.proxy_codex`.

**Profil dostawcy** opisuje, jak agent SDK łączy się z modelem. Profile są częścią zdalnej konfiguracji workera (`WorkerConfig.profiles`, [worker-config.md](worker-config.md)); kształt po stronie workera:

```ts
type ProviderProfileConfig =
  | { kind: "native"; id: string; ...wspólne }             // logowanie CLI na urządzeniu; "native" zawsze jest
  | { kind: "cliproxyapi"; id: string; baseUrl: string;     // endpoint, np. http://127.0.0.1:8317
      apiKey: string; ...wspólne };                         // z gateway (secrets), tylko w pamięci workera
// wspólne: providers?, displayName?, env?: { name, value, secret? }[], disabled?
```

- Gateway wysyła profile w `WorkerConfig`, a worker raportuje ich dostępność w `ConfigApplied` (bez kluczy). Gateway przypisuje profil wątkowi (`threads.provider_profile_id`) i wysyła go w `ThreadSpec.provider_profile_id`.
- Klucz jest sekretem platformy (`secrets`, szyfrowany), trafia do workera tylko w `WorkerConfig` i jest trzymany wyłącznie w pamięci.
- Konfiguracji użytkownika urządzenia (`~/.claude/settings.json`, `~/.codex/config.toml`) worker **nie modyfikuje**. Wszystko jest ustawiane per wątek albo per proces.

| | Claude Agent SDK | Codex app-server |
|---|---|---|
| Gdzie | `query({ options })` per wątek | `-c` przy starcie procesu + `thread/start` per wątek |
| Endpoint | `env.ANTHROPIC_BASE_URL = <baseUrl>` | `model_providers.canopy_<id>.base_url = "<baseUrl>/v1"`, `wire_api = "responses"` |
| Klucz | `env.ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY=""`, usuwane `CLAUDE_CODE_OAUTH_TOKEN` | `env_key = "CANOPY_<ID>_API_KEY"`, wartość w env procesu, nie w argv |
| Wybór | per wątek | `thread/start { modelProvider: "canopy_<id>" }`; jeden proces obsługuje wątki natywne i przez proxy |
| Model | `options.model` z agenta | `thread/start { model }` z agenta |

Profile to globalne instancje dostawców, które użytkownik definiuje raz (Settings → Providers) i włącza na wybranych workerach; zmienne środowiskowe i lista zakazanych nazw: [worker-config.md](worker-config.md#81-zmienne-środowiskowe-profilu), instancje, synchronizacja i modele: [worker-config.md](worker-config.md#9-globalne-instancje-dostawców).

Zasady, które z tego wynikają (`apps/worker/src/providers`):

- `options.env` w Claude Agent SDK **zastępuje** środowisko procesu, nie łączy się z `process.env`. Worker kopiuje bazowe env i podmienia tylko zmienne auth.
- Wątki Claude nie ładują ustawień użytkownika (`settingSources: ["project", "local"]`). Ustawienia użytkownika mogą mieć własne `env.ANTHROPIC_BASE_URL` albo `permissions.defaultMode: "bypassPermissions"` (tak wygląda przykład z dokumentacji CLIProxyAPI). Nie mogą przeciekać do agentów platformy.
- Nadpisania `-c` dla Codexa są sprawdzane w testach na prawdziwym CLI (`codex app-server --print-startup-config`).
- CLIProxyAPI powinno nasłuchiwać na `127.0.0.1` tego samego urządzenia. Zdalny adres wymaga `https`.

Autoryzacja Codexa przez `env_key` używa `Authorization: Bearer` ([codex-adapter.md](codex-adapter.md)).

## 9. Bezpieczeństwo

Worker uruchamia kod na prawdziwych maszynach. To główne ryzyko projektu.

- **Cała konfiguracja workera jest zdalna** ([worker-config.md](worker-config.md)), lokalnie tylko połączenie z gateway. Dozwolone katalogi przychodzą z gateway; worker odrzuca `cwd` spoza listy (po `realpath`, odporne na symlinki i `..`). Granicą bezpieczeństwa na urządzeniu jest dedykowany użytkownik systemowy workera.
- **Tryb uprawnień per agent.** Domyślnie każde narzędzie zapisujące lub wykonujące wymaga akceptacji w UI. Tryby bez pytania tylko świadomie i per agent.
- **Poświadczenie workera** jest unieważnialne z UI. Docelowo mTLS lub krótkotrwały token odświeżany przez worker.
- **Logowania CLI na urządzeniu** (`claude login`, `codex login`) nie trafiają do gateway. Klucze pośredników (CLIProxyAPI) są zarządzane centralnie jako zaszyfrowane sekrety.
- **Praca w tle i subagenci** mają limity (liczba, czas życia, głębokość, budżet) i są zawsze widoczni i zatrzymywalni ([execution.md](execution.md#7-limity-i-zasoby)).
- **Prompt injection przez szynę agentów.** Odpowiedź innego agenta to niezaufane dane. Nie rozszerza uprawnień.
- **Audyt.** Komendy, decyzje o uprawnieniach i zmiany agentów trafiają do `audit_log`.

## 10. Struktura repozytorium

Monorepo na Bun workspaces. Każda aplikacja jest osobno wdrażalna, wspólny kod jest w pakietach, kontrakt jest jeden i generowany.

```text
canopy/
├── apps/
│   ├── gateway/          # gRPC/Connect, API, outbox, boty, connectory, GitHub, szyna agentów; wbudowany web
│   ├── worker/           # klient WorkerLink, adaptery Claude / Codex / ACP, journal, pliki wątków
│   ├── web/              # SvelteKit: SPA + BFF
│   ├── desktop/          # Electron + kontroler Bun (tryb lokalny i zdalny)
│   ├── stream-deck/      # wtyczka do sterowania Desktopem i wyświetlania liczników na klawiszach
│   ├── mobile/           # Expo, iOS/Android
│   └── push-relay/       # relay HTTPS powiadomień push do Expo Push Service, aktywacja przez atestację
├── packages/
│   ├── contracts/        # kod TS wygenerowany z /proto (protoc-gen-es), strict
│   ├── transport/        # serwer/klient HTTP/2 (Connect/gRPC), AsyncChannel
│   ├── consolidation/   # projekcja danych źródłowych i katalog tabel dla migracji między gatewayami
│   ├── db/               # schemat, klient i aktualizacje SQLite
│   ├── domain/           # typy domenowe i reguły wspólne dla aplikacji
│   ├── client-state/     # stan UI i prezentacja wspólne dla web, desktopu i mobile
│   ├── codex-protocol/   # typy app-server generowane z przypiętej wersji Codexa
│   ├── acp/              # klient ACP v1 i v2 Preview przez stdio
│   ├── updater/          # katalog wydań, weryfikacja i mirror binarek
│   ├── logs/             # zapis, redakcja i eksport logów
│   ├── process-governor/ # wspólne limity procesów potomnych
│   ├── syntax/           # podświetlanie i układ tekstu kodu
│   ├── ui/               # wspólne zasoby UI klientów (ikony, fonty, maskotki)
│   └── testing/          # pomocnicze narzędzia testów
├── tests/integration/    # testy przekrojowe gateway ↔ worker, interop
├── proto/                # źródłowe pliki .proto (kontrakt)
└── docs/
```

<a id="zasady-zależności"></a>

Zasady zależności:

- `apps/*` → `packages/*`. W kodzie `apps/<aplikacja>/src` reguła `canopy/no-cross-app-imports` sprawdza importy względne i nazwy pakietów innych aplikacji. Kontroler, gateway i worker korzystają ze wspólnych punktów wejścia w `packages/*`. Gateway i desktop uruchamiają gotowy build `apps/web`.
- Z `@canopy/ui` korzystają tylko klienci interfejsu użytkownika (`apps/web`, `apps/mobile`, `apps/desktop` i `apps/stream-deck`). `packages/domain`, gateway, worker, `apps/push-relay` i pozostałe pakiety nie importują go ani nie zależą od niego, także pośrednio przez inny pakiet. Czyste dane projektowe potrzebne poza UI leżą w `@canopy/domain/design/*`: kolory i ich normalizacja, paleta, motywy i schemat kreatora motywów, katalog ustawień, składnia skrótów, geometria kursora agenta i nazwy ikon (`IconName`). Bez zależności od DOM, Svelte ani React Native. `@canopy/ui` reeksportuje je pod dotychczasowymi ścieżkami, a geometria ikon zostaje w `@canopy/ui/icons` i musi definiować dokładnie nazwy z `IconName`. Importy pilnuje reguła `canopy/no-ui-imports`, a zależności w `package.json` test `tools/workspace-dependencies.test.ts`.
- `@canopy/client-state` zawiera czysty stan UI i prezentację wspólne dla klientów: listy i drzewo wątków w sidebarze, przewijanie i dogrzewanie wątków, cache historii, wątków i botów, ponawianie połączenia, szkice i stan kompozytora, wybory dostępu i pull requestów oraz teksty ekranów harmonogramów, CI, błędów i podsumowań pracy. Zależy tylko od `@canopy/domain` i `@canopy/contracts`, bez `@canopy/ui`, DOM, Svelte ani React Native. Korzystają z niego wyłącznie `apps/web`, `apps/mobile`, `apps/desktop` i testy przekrojowe. `packages/domain`, gateway, worker, `apps/push-relay` i pozostałe pakiety go nie importują ani nie zależą od niego, także pośrednio. Reguła używana także przez gateway lub worker zostaje w `@canopy/domain`. Importy pilnuje reguła `canopy/no-client-state-imports`, a zależności test `tools/workspace-dependencies.test.ts`.
- `apps/gateway/src/api/` i `apps/gateway/src/core/` wywołują funkcje repozytoriów i nie importują `effect/sql`, `@canopy/db/sql-dialect` ani `store/storage-sql.ts`; pilnuje tego reguła `canopy/no-sql-in-core-api`. Ogólne zapytania leżą w `store/`, a zapytania zależne od typów domeny w jej module (np. `bots/store-*.ts`). `ActionContext` wyznacza zewnętrzną granicę transakcji przez `store/transaction.ts` i przekazuje jej kontekst kolejnym operacjom; repozytorium może wewnątrz niej otworzyć zagnieżdżony savepoint przez `withSqlTransaction`. `StoreDatabase` to alias typu uchwytu klienta SQL używany na granicy `store/`, a nie furtka do pisania SQL w `core/`. Publikacja zmian i dostarczanie komend pozostają w `core/`.
- **Usługi domenowe gatewaya.** Moduł domeny działa jako usługa z wąskim portem hosta zamiast metod doklejanych do prototypu `GatewayCore`. W `worktrees/` `WorktreeService` obsługuje operacje UI na worktree, harmonogram sprzątania (`core.worktrees.cleanup`), przygotowanie workspace’u nowych wątków, zmianę worktree przez agenta, gałęzie i nazwy gałęzi. Interfejs `WorktreeHost` z `worktrees/ports.ts` udostępnia akcje bazy, zapytania do workerów, publikację wątków, generowanie tekstu i sprawdzenia przy tworzeniu wątku. Implementuje go `coreWorktreeHost` w `core/core-composition.ts`. Moduły spoza `worktrees/` importują go tylko z `worktrees/index.ts`. Wspólne błędy gatewaya (`InvalidError`, `UnavailableError`, `BusRefusal`, `WorkerQueryError`, `describeError`) leżą w liściu `apps/gateway/src/errors.ts`, a `core/` je reeksportuje. Reguła `canopy/no-core-imports` obejmuje moduły `worktrees/`, `github/`, `connectors/`, `messengers/`, `bots/`, `diagnostics/`, `config-sync/` i `computers/`. Ta sama reguła chroni `attachments/`, `device-artifacts/`, `maintenance/`, `migration/`, `proxies/`, `usage/`, `web/`, `worker-link/` oraz plik `database-runner.ts`.
- **Granica transakcji.** Moduł `action-transaction.ts` w katalogu głównym źródeł gatewaya śledzi transakcję na bieżącym łańcuchu wywołań. Korzystają z niego `ActionContext`, `database-runner.ts` i połączenie workera. `database-services.ts` definiuje typy usług dostępnych w tej transakcji. Z `database-runner.ts` nie prowadzi do `core/` żadna ścieżka importów wykonawczych. Rejestrację tras na porcie procesu i na porcie urządzeń składa `api/worker-routes.ts`.
- **Cykle importów.** `canopy/no-gateway-dir-cycles` sprawdza kierunek zależności wykonawczych między domenami. Na przykład boty mogą korzystać z komunikatorów, a połączone komputery z czterech modułów diagnostyki opisanych poniżej. [Test architektury](../tools/gateway-architecture.test.ts) wyszukuje silnie spójne składowe w grafie importów plików. W obrębie każdej cyklicznej składowej sprawdza poszczególne krawędzie. Gdy import przekracza granicę katalogu pierwszego poziomu, test sprawdza także kierunek zależności między katalogami. Nowy moduł, który nie uczestniczy w cyklu plików, może swobodnie korzystać z dozwolonych zależności. [Reguły i sposób aktualizacji wzorca](code-quality.md)
- **GitHub (2026-12-04).** `GitHubService` łączy konta właściciela, tworzenie i wykrywanie PR-ów oraz obserwację checków CI. API i kod składający gateway korzystają z `github/index.ts`. Repozytoria, obsługa wzmianek i sprzątanie worktree importują potrzebne funkcje bezpośrednio z ich modułów, żeby ładowanie funkcji pomocniczej nie tworzyło cyklu przez `GitHubService`. W `core/core-composition.ts` gateway implementuje port `GitHubHost` z `github/ports.ts`: odczytuje checkout na workerze, zapisuje załączniki, publikuje zmiany i zleca ponowne wykrycie PR-u po błędzie zapisu. Obserwacje CI kończą dostarczanie notatek po zatrzymaniu napraw wątków. [Konto GitHub i pull requesty](github.md)
- **Konektory (2026-12-04).** `ConnectorsRuntime` obsługuje konta konektorów, OAuth, katalogi narzędzi, wywołania z wątków i botów, pobieranie i wysyłkę plików Slack oraz sugestie nowych wątków. Port `ConnectorHost` z `connectors/ports.ts` podaje runtime gatewaya zawężony do repozytoriów konektorów (`ConnectorServices`), konta GitHub, transport Slack, limity załączników, publikację próśb o zgodę i blokadę uprawnień tury. Implementuje go `coreConnectorHost` w `core/core-composition.ts`. `withTurnPermissionMutation` i `readTurnPermissions` hosta korzystają z `core/turn-permission-state.ts` z tym samym obiektem runtime co zmiana trybu, szyna agentów i urządzenia zdalne. W `remote-devices/access.ts` odczyt czeka na zakończenie zmiany trybu tury. Przy publikacji ten sam mechanizm działa w trybie `"reject"` i odrzuca operację, gdy zmiana trybu tej tury jest w toku. Zapis plików Slack jako załączników leży w `connectors/slack-attachment-store.ts`. API i kod składający gateway importują z `connectors/index.ts`. Repozytoria, boty, GitHub i funkcje pomocnicze w `core/` importują bezpośrednio moduły-liście (`connectors/store.ts`, `connectors/slack-post-tool.ts`, `connectors/slack-attachment-store.ts` itd.), żeby nie tworzyć cyklu przez `ConnectorsRuntime`. Z tego samego powodu `api/ui-errors.ts` importuje `ConnectorFailure` bezpośrednio z `connectors/store.ts`. [Konektory](connectors.md)
- **Komunikatory (2026-12-04).** `MessengerRuntime` utrzymuje połączenia kont Slack, Telegram i Discord, dostarcza odpowiedzi i uruchamia analizę kontekstu kanału Slack. `createCoreMessengers` w `core/core-composition.ts` przekazuje przez port `MessengerHost` zegar, transport, odczyt załączników, dostarczanie aktualizacji do trwającej tury bota i budzenie kolejki botów. Analiza wybiera workera przez ten port i tuż przed wysłaniem polecenia sprawdza jego połączenie pod blokadami kanału i workera. Gateway odczytuje przez ten port zadanie harnessu tury bota przed dostarczeniem aktualizacji, a konfigurację bota przed wyborem workera do analizy. Runtime bazy jest zawężony do `MessengerStore` i `StoreDatabase`. API i kod składający usługę korzystają z `messengers/index.ts`, a repozytoria, boty, konektory i funkcje pomocnicze w `core/` importują potrzebne moduły bezpośrednio. [Boty](bots.md)
- **Boty (2026-12-04).** `BotsRuntime` prowadzi kolejkę tur botów, a narzędzia platformy z `bots/platform.ts`, `bots/platform-replay.ts` i `bots/tools/` działają przez port `BotPlatformHost` z `bots/ports.ts`. Port podaje właściciela, runtime bazy zawężony do repozytoriów botów (`BotServices`), kontekst akcji, sprawdzenia dostępu bota do wątków i projektów, pliki rozmowy oraz te same operacje na wątkach, projektach, harmonogramach i ustawieniach co UI API. Implementuje go `coreBotPlatformHost` w `core/core-bots-host.ts`, który też składa `BotsRuntime`. Implementacje narzędzi `message_user` i `send_attachment` leżą w `bots/tools/`. Funkcje bez zależności od rdzenia leżą w liściach: przewodnik ustawień w `settings-guide.ts`, archiwum propozycji pluginu w `plugin-proposal-archive.ts`, walidacja cytatów w `store/quotes.ts`. Fragmenty SQL dostępu do rozmowy, z których korzystają oba moduły (`sharedBotTurn` sprawdza pochodzenie tury z kanału, `requireOwnerBotTurn` prywatne pochodzenie uruchomienia bota od właściciela), zdarzenia aktywności i nazwa narzędzia `skip_slack_reply` leżą w `messengers/`. Widok załącznika w historii bota (`storedBotImage`) leży w `store/attachments.ts`. Dzięki temu `messengers/` nie importuje w czasie działania niczego z `bots/`, a zależność biegnie tylko od `bots/` do `messengers/`. API i kod składający gateway importują z `bots/index.ts`. Repozytoria, store hooks, konektory i funkcje pomocnicze `core/bot-*.ts` importują bezpośrednio moduły-liście (`bots/store.ts`, `bots/types.ts` itd.), żeby `bots/index.ts` nie wchodził w cykl importów. [Boty](bots.md)
- **Diagnostyka i synchronizacja konfiguracji (2026-12-04).** `createCoreDiagnostics` w `core/core-diagnostics-host.ts` składa `DiagnosticsService`. Port `DiagnosticsHost` udostępnia bieżące połączenia, liczniki subskrypcji, raportowanie błędów w tle i operacje właściciela. Jedyną usługą Effect potrzebną zapytaniom diagnostyki jest klient SQL. Utworzenie wątku diagnostycznego, zapis załączników i potwierdzenia nadal należą do jednej transakcji akcji. API korzysta z usługi diagnostyki i eksportów `config-sync/index.ts`. Synchronizacja projektów oraz lokalny zapis obrazu korzystają z `project-image.ts`. Moduły mierzące ruch i zapytania importują bezpośrednio liście, np. `diagnostics/query-context.ts` i `diagnostics/sync.ts`. [Diagnostyka](diagnostics.md)
- **Połączone komputery (2026-12-04).** `LinkedComputers` (łącza, lustra, zakresy wątków, przeniesienia) i `LinkedAgents` (szyna agentów między komputerami) działają przez porty z `computers/ports.ts`. `ComputersHost` podaje rolę gatewaya, kontekst akcji, ogrodzenie relokacji, diagnostykę, strumień przeglądu, odejścia gatewaya oraz operacje workerów i wątków potrzebne przy przeniesieniu (`MoveGateway`). `LinkedAgentsHost` udostępnia operacje wątków właściciela, kontrolę odbiorców wątków botów, tworzenie wątków z turą agenta i odczyty przez trasowane API. Zmiany uprawnień tury idą przez `withTurnPermissionMutation` rdzenia z tym samym runtime’em, więc dzielą blokadę z rdzeniem i konektorami. Oba porty implementuje `core/core-computers-host.ts`, a `core/computer-links.ts` uruchamia łącza desktopu. Zapytania repozytoriów korzystają z `ComputerDatabaseRuntime` zawężonego do `ComputerServices`. API i kod składający gateway importują `computers/index.ts`, a moduły niższego poziomu (diagnostyka, boty, config-sync) importują potrzebne liście. Diagnostyka udostępniana partnerom (logi, śledzenie, reset liczników, unieważnienia grantów) dochodzi do `computers/` przez `ComputersHost`, więc w importach runtime `computers/` sięga do `diagnostics/` tylko po liście, które nie importują `computers/` (`query-context.ts`, `message-kind.ts`, `sync.ts`, `registered-method.ts`); typy importuje także z `diagnostics/service.ts` i `diagnostics/collector.ts`. Unieważnienie wysyła `LinkedComputers.sendToPeer`, bez sięgania do stanu łączy. Wspólne liście rdzenia i domen leżą w `apps/gateway/src/` (`thread-update-bytes.ts`, `thread-watch-revisions.ts`, `module-streams.ts`, `device-inventories.ts`, `cli-resource.ts`). [Połączone komputery](linked-computers.md)
- `apps/gateway/src/store/` jest warstwą liści gatewaya: importuje tylko pliki ze `store/`, pakiety oraz pomocnicze `sql-values.ts` i `diagnostics/query-context.ts`. Pracę należącą do innych modułów (dziennik config-sync, rozliczanie użycia, dopuszczanie komend botów, przejścia modułów, wstrzymanie importów, czyszczenie usuniętych wątków, kontrola kont sugestii) store wywołuje przez `StoreHooks` z `store/hooks.ts`, w tej samej transakcji SQL. Implementacje dostarcza `store-hooks.ts` przy składaniu runtime’u. Konta konektorów i GitHuba to osobne usługi `ConnectorStore` i `GitHubStore`. Importy pilnuje reguła `canopy/no-store-upward-imports`.
- Typy protokołu tylko z `@canopy/contracts`. Ręcznie pisane typy dublujące protokół są niedozwolone.
- `tests/integration` może importować publiczne wejścia aplikacji (`exports` w `package.json`), np. `@canopy/gateway/worker-link`.

<a id="11-decyzje-do-podjęcia"></a>

## 11. Decyzje

### Rozstrzygnięte

- **Biblioteka gRPC w Bun:** ConnectRPC (`@connectrpc/connect` + `connect-node`) na `node:http2`. Strumień dwukierunkowy działa po h2c i TLS, także z `@grpc/grpc-js` na Node. Reguły transportu i zamykania: [protocol.md](protocol.md#transport-http2).
- **Dystrybucja workera:** samodzielne binarki `canopy-worker-<os>-<arch>` w każdym wydaniu oraz obraz `canopy-worker`. CLI dostawców nie są dołączane; worker uruchamia zainstalowane na urządzeniu ([provider-cli.md](provider-cli.md), [release.md](release.md)).
- **Interaktywne uprawnienia w Codexie:** zamiast Codex SDK (tylko statyczne `approvalPolicy`) używamy `codex app-server`, który wysyła prośby o zgodę jako żądania JSON-RPC. **Ryzyko:** app-server jest oznaczony jako eksperymentalny. Ograniczamy je przypięciem wersji Codexa, typami generowanymi z tej wersji (`@canopy/codex-protocol`) i zgłaszaniem wersji w `Hello.providers`.
- Gateway wykonuje zapytania przez Effect SQL. Baza SQLite ma własny schemat początkowy i wersję. Starszy plik gateway aktualizuje przy starcie. [Model danych](data-model.md)
- **Framework UI:** Svelte 5 / SvelteKit z adapter-node (web i desktop), Expo (mobile).
- Gateway zapisuje komendy i epoki połączeń w lokalnej bazie, a po restarcie odtwarza kolejkę. Subskrypcje UI działają w procesie gatewaya. [Trwałość](durability.md#42-outbox-komend)

### Otwarte

1. **Logowanie użytkowników.** Własne konta, OAuth/OIDC czy biblioteka zewnętrzna. Warstwa RPC ma już `ActorContext` każdego żądania ([§6](#6-wielu-użytkowników-agenci-globalni-i-prywatni)), ale każdy aktor to właściciel instalacji. Do tego czasu dostęp do serwerowego web chroni loopback, ACL Tailscale lub uwierzytelnianie na reverse proxy, lokalny BFF desktopu wymaga sekretu sesji uruchomienia, a klienci zdalni używają tokenów urządzeń ([deploy.md](deploy.md), [desktop.md](desktop.md#granice-i-zgodność)).
2. **Organizacje/zespoły.** Teraz: użytkownicy + role `admin`/`user`. Czy potrzebny poziom organizacji (tenant)? Dodanie `org_id` później jest kosztowne.
3. **Czy admin widzi prywatnych agentów i rozmowy innych użytkowników?** Wpływa na prywatność i audyt.
