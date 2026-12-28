# Konfiguracja workerów

Status (2026-12-28, kod źródłowy). Podkomenda [`creative-preview`](creative.md)
używa pakietów Remotion projektu i uprawnień powłoki. Działa bez rejestracji
nowego workera. Pierwsze uruchomienie może pobrać przeglądarkę. Opcja
`--browser` wskazuje lokalną instalację. Dostępność zależy od [wydania](release.md).

Status (2026-12-26, kod źródłowy). [Pomiary Autoresearch](autoresearch.md#umowa-z-workerem)
wymagają Git i interpretera na hoście lub w wybranym obrazie Linux.
Przy wyłączonym `full_access` worker pomija `autoresearch_v1`, `autoresearch_v2`,
`autoresearch_files_v1` i `autoresearch_cleanup_v1`. Odrzuca polecenia pomiaru, transferu i sprzątania. Skrypt bez kontenera działa z uprawnieniami
konta systemowego workera. [Zmiany kodu](autoresearch.md#zmiany-kodu) wymagają
lokalnego Dockera i gotowego obrazu. Tryb **Ask first** dotyczy wątków agenta.

Przy [wybranych wejściach i wyjściach](autoresearch.md#dane-i-artefakty) worker
przechowuje wersje plików w `autoresearch-files-v1/<UUID projektu>` pod swoim
katalogiem danych. Zarezerwuj miejsce na pliki, niedokończone transfery i osobne
kopie do pomiarów. [Usunięcie badania](autoresearch.md#usuwanie-badania) zleca
sprzątanie nieużywanych kopii. Magazyn nie stosuje limitu wieku. Zadbaj o kopie zapasowe
stałego głównego workera. Sama baza gatewaya nie wystarcza do odtworzenia danych.
Przy Dockerze zapisuj zadeklarowane wyjścia bezpośrednio do przygotowanych plików.

Opcjonalna zmienna środowiskowa procesu workera `CANOPY_RESEARCH_RUNNER`
wskazuje bezwzględną ścieżkę do zaufanego programu obsługującego
[scenariusze v2](autoresearch.md#scenariusz-v2). W Windows wymagany jest plik
`.exe`. Zainstaluj program poza projektem i zrestartuj workera. Zmienna jest
potrzebna wyłącznie dla **Scenario file**. Program otrzymuje katalog domowy
i ograniczone środowisko procesu. Może korzystać z lokalnego logowania i sieci.
Konfiguracje zadań i pełne wyniki pozostają w podkatalogu `autoresearch`
katalogu danych workera. Uwzględnij go przy planowaniu miejsca i kopii zapasowych.
Gdy usuniesz badanie, worker sprawdzi powiązanie katalogu z zadaniem,
workspace’em i skrótem konfiguracji. Odmówi usunięcia, jeżeli proces może
nadal działać lub nie można potwierdzić tożsamości katalogu.
Zachowa mały plik potwierdzenia, który blokuje spóźnione uruchomienie.
Dostępność zależy od [wydania](release.md).

Status (2026-12-26, kod źródłowy). [Stała powłoka wątku](execution.md#stała-powłoka-wątku)
w trybach z sandboxem wymaga lokalnego Codex CLI na Linuksie lub macOS.
[Stała sesja SSH](execution.md#stała-sesja-ssh) wymaga systemowego OpenSSH,
znanego klucza hosta i logowania kluczem publicznym. Worker pomija pliki
konfiguracji SSH i wyłącza przekazywanie agenta, portów i X11.
Dostępność zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). [Fizyczne sterowanie w Agent Desktop](automation-tools.md#grant-workera-i-uprawnienia-tury)
wymaga osobnej zgody na każdym workerze.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). W izolowanym wątku przeglądarkowym bota worker może [ponownie zalogować się przez sejf](#odzyskiwanie-logowania-w-agent-browser) do tej samej witryny po utracie Chrome, restarcie workera lub wygaśnięciu sesji witryny. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-14, kod źródłowy). Dla [workerów z pul korzystających z Tailscale](worker-pools.md#tailscale-dla-pul) rejestracja z opcją `enroll --fixed-route` zapisuje `fixed_route: true` w prywatnej konfiguracji workera. Worker pomija `network_route_migration` i zachowuje połączenie TLS przez lokalny port przekazujący ruch do gatewaya również po restarcie. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-13, kod źródłowy). [Pule workerów na żądanie](worker-pools.md) korzystają z jednorazowej rejestracji i [wydzielonej konfiguracji profilu](worker-pool-isolation.md). Stały worker właściciela może pełnić rolę [hosta Dockera](worker-pool-drivers.md#docker). Przed jego archiwizacją zakończ wszystkie przydziały na tym hoście. Gateway obsługuje pule z kreatora i szablony operatora. Próbny worker sprawdza profil bez kopiowania projektu. [Klonowanie przez SSH](worker-pools.md#clone-via-ssh) wymaga obrazu z obsługą `pool_clone_finish` i korzysta z osobnego klucza projektu.

Status (2026-12-12, kod źródłowy). Odczyt fragmentów filmów i dźwięku wymaga programów `ffmpeg` i `ffprobe` w `PATH` procesu workera. Dotyczy też lokalnego workera Desktop. Po instalacji pakietu FFmpeg uruchom ponownie workera lub Desktop, jeśli zmieniła się ścieżka. Bez tych programów nadal działają obrazy i bezpośrednie przekazywanie małych nagrań do zgodnych modeli. [Narzędzia i limity](agent-bus.md#odczyt-nagrań)

Status gałęzi rozwojowej (2026-12-11). W ustawieniach dostawcy można ponownie pobrać modele wybranej instancji na workerach online. [Modele w pickerach](#93-modele-w-pickerach)

Aktualizacja (2026-12-05, kod źródłowy). Worker rozwija tyldę w katalogu logowania Claude i sprawdza ten sam magazyn poświadczeń, którego używa CLI. [Konfiguracja użytkownika Claude](#konfiguracja-użytkownika-claude)

Aktualizacja (2026-12-04, kod źródłowy). Gdy `sharp` zgłasza brak dekodera HEVC, worker odczytuje HEIC przez `libheif-js` w osobnym wątku. Wątek sprawdza limit pikseli przed alokacją bufora RGBA i zwalnia uchwyty dekodera po odczycie.

Aktualizacja (2026-12-03, kod źródłowy). Rotacja lub odwołanie credentiala przerywa tylko trwający handshake tego workera; równoległe handshake'i innych workerów przechodzą. [Tokeny i zarządzanie dostępem](#tokeny-i-zarządzanie-dostępem)

Status gałęzi rozwojowej (2026-12-01). Po ponownym połączeniu worker wysyła raporty CLI i narzędzi automatyzacji. Gateway zapisuje czas sprawdzenia każdego raportu. Jeśli zmienił się tylko `CliToolsReport.checked_at` lub `AgentToolsReport.checked_at`, lustra zachowują dotychczasowe rewizje. Zmiana wersji narzędzia, jego dostępności lub czasu sprawdzenia wydania konkretnego CLI odświeża dane na połączonych komputerach. [Schemat SQLite](migracja-sqlite.md)

Aktualizacja (2026-12-01). Gdy worker odrzuca turę z powodu wyłączonego profilu, komunikat w wątku wskazuje ten stan i kieruje do ustawień dostawcy. Szczegóły zachowują kod i powód zwrócone przez workera.

Aktualizacja (2026-11-30). Właściciel może w podglądzie importu zapisać dodatkowe katalogi Claude na danym workerze. Pole `WorkerConfig.import_claude_config_dirs` dotyczy źródeł odczytywanych przez importer. Osobny wybór konta dostawcy z T3 Code w podglądzie tworzy profil przypisany do źródłowego workera. Profil Claude lub Codexa może korzystać ze wskazanego lokalnego katalogu logowania. [Import](import.md#przepływ)

Aktualizacja (2026-11-29). Gotowe profile ACP, w tym Pi, Oh My Pi i Vercel fx, można przypisać do własnych workerów. Profil zapisuje polecenie, listę argumentów i zmienne środowiskowe. Na wybranym workerze można użyć już zainstalowanego programu albo pobrać wydanie z obsługiwanego źródła. Właściciel sprawdza i uruchamia aktualizacje w Agent CLIs. [Konfiguracja i uprawnienia](configured-acp.md) · [Instalacja](acp-registry.md) · [Aktualizacje](provider-cli.md)

Aktualizacja (2026-11-25): w przeglądarce i aplikacji desktopowej **Settings → Workers → Agent CLIs**
grupuje aktualizacje CLI według dostawcy. Wersje Canopy na workerach sprawdza się
w **Settings → App updates → Status**.

Aktualizacja (2026-11-24): worker obsługuje natywne instancje Antigravity i wykrywa CLI jako `agy`. Logowanie, katalogi i obsługiwane ustawienia opisuje [adapter Antigravity](antigravity-adapter.md).

Aktualizacja (2026-11-24): bot Codexa odczytuje login wybranej instancji przez
lokalne RPC i używa nietrwałego magazynu we własnym procesie.

Aktualizacja (2026-11-24): instalator i parowanie przez SSH obsługują workery na macOS z procesorem Intel.

Aktualizacja (2026-11-24): w web/desktop wiersz workera otwiera jego ustawienia z podziałem na zakładki.

Aktualizacja (2026-11-23) włącza **Use CLI home** domyślnie dla wątków wbudowanej instancji `codex/native` z logowaniem urządzenia na Windowsie, macOS i Linuksie.

Aktualizacja (2026-11-22): katalog konektorów wątku wynika z dostępu jego projektu.

Aktualizacja (2026-11-22): worker raportuje obsługę trybu offline i listy domen
oddzielnie dla instancji dostawcy. Wymagania operatora i diagnostykę odrzucenia
profilu opisuje [sandbox-profiles.md](sandbox-profiles.md).

Aktualizacja (2026-11-21) obejmuje edytor ustawień CLI Claude, Codexa i Groka dla
instancji dostawcy i nadpisania na pojedynczym workerze. Dostępność w kanałach
wynika z [promocji wydań](release.md).
Klienci kolorują składnię JSON i TOML oraz sprawdzają konfigurację Claude
przed wysłaniem zapisu.
Web i desktop obsługują wejścia ze strony konfiguracji do kreatora workera i sekcji **Agent CLIs**.

Aktualizacja (2026-11-20): odczyt natywnie skompresowanych rolloutów Codexa
w rekoncyliacji jest zaimplementowany. Włączenie kompresji przez Canopy pozostaje odłożone.

Aktualizacja (2026-11-19): skrypt, Docker i instalacja ręczna czytają jednorazowy
token enrollmentu z ukrytego promptu terminala lub stdin. Kreatory web i mobilny
pokazują token obok polecenia. Instalacja SSH przekazuje go przez prywatne stdin.

Aktualizacja (2026-11-17): zarządzanie narzędziami automatyzacji jest w osobnej
zakładce Settings → Agent tools, z grantami per worker, zbiorczym stanem mieszanym
i automatycznym startem potrzebnej instalacji przy włączaniu dostępu.
Wspólne ustawienia użytkownika określają początkowy viewport i wygląd Browsera,
domyślną aplikację Desktop oraz platformę, start
emulatorów i oczekiwanie Device.
Polityka konfiguracji użytkownika Claude i oddzielny
wybór katalogów logowania, konfiguracji, sesji oraz prywatnych plików platformy
są zaimplementowane w kodzie, także z obsługą jawnie włączonych hooków
`PreToolUse` i `PermissionRequest`. Dostępność nightly/beta/stable wynika z promocji wydań.
Synchronizacja skilli i pluginów na Windows uwzględnia brak bitów wykonywalności
POSIX. Pluginy Codexa używają natywnej wersji cache i odzyskują niezmienione
katalogi przeniesione przez wcześniejszy harness; zasady własności i driftu
opisuje [agent-environment.md](agent-environment.md#marketplace-i-pluginy--protokół-etapu-4).

Status kont per instancja i worker (CLI, cache, prywatność):
[provider-accounts.md](provider-accounts.md). Ochrona przed lawiną procesów:
[process-governor.md](process-governor.md).

Aktualizacja (2026-11-15): lokalne narzędzia `agent-browser` `0.43.0`,
`agent-desktop` `1.3.1` i `agent-device` `0.21.37` oraz interaktywny Preview
wątku web/desktop są zaimplementowane w kodzie; dostępność nightly/beta/stable
wynika ze zwykłej promocji wydań. Settings → Agent tools służy instalacji,
statusowi, grantom i domyślnym ustawieniom sesji; sterowanie jest w panelu Files/Preview wątku. Preview
wymaga capability `agent_preview_v1`, używa istniejącego WorkerLink i nie
wymaga otwierania portów ani lokalnego ustawienia adresu strumienia.
Konfiguracja, readiness i granty: [automation-tools.md](automation-tools.md).
Nie jest to deklaracja, że funkcja jest już w wydanym buildzie.

Settings → Providers udostępnia logowanie i wylogowanie Claude, Codexa i Groka
przez oficjalne CLI. Potwierdzenie wskazuje komputer oraz wpływ na login
terminala; własny login instancji pozostaje izolowany. Szczegóły przepływów,
capability i ograniczeń platform są w [provider-accounts.md](provider-accounts.md#logowanie-i-wylogowanie-z-aplikacji).

CLI **Claude Code (`claude`), Codex (`codex`) i Grok (`grok`)** muszą być już
zainstalowane na komputerze workera. Dotyczy to desktopu, samodzielnych binarek
i Dockera. Canopy ich nie zawiera ani nie instaluje automatycznie. W zakładce
**Agent CLIs** wybranego workera właściciel może zlecić instalację lub aktualizację
obsługiwanego CLI, także na połączonym komputerze ze wspólną konfiguracją.
**Update all** przy dostawcy w **Workers → Agent CLIs** aktualizuje jego CLI
na workerach tego gatewaya. [Obsługa CLI](provider-cli.md)

Użytkownik zapewnia wersję, login oraz PATH usługi albo ścieżkę pliku wykonywalnego instancji.
Worker sam dobiera PATH z powłoki logowania użytkownika (`$SHELL -l -i -c`, raz na start) i szuka CLI także
w miejscach Bun, Volta, npm, pnpm, Yarn, nvm/fnm, mise/asdf i Homebrew; kolejność, pierwszeństwo zmiennych
i wybór działającej kopii opisuje [provider-cli.md](provider-cli.md#wykrywanie-na-workerze).
W Dockerze CLI trzeba zamontować lub dodać do własnego obrazu; instalacja CLI
na hoście nie udostępnia go automatycznie w kontenerze.

Claude Agent SDK jest biblioteką JS. Każde uruchomienie przekazuje jawne
`pathToClaudeCodeExecutable`; fallback do opcjonalnego binarnego pakietu SDK jest
wykluczony. Brak instalacji pokazuje „Claude Code is not installed on this computer”
w istniejącym statusie providera i instancji. Instancja z własną ścieżką działa
także bez domyślnego `claude` na PATH. Brak CLI nie blokuje połączenia workera
z gatewayem; po instalacji użyj odświeżenia providerów.

Grok używa `WorkerConfig.grok` (pole 640), `PROVIDER_GROK` i tych samych globalnych instancji native/CLIProxyAPI co Claude/Codex. Nowy `worker add` włącza również Groka; istniejące workery wymagają `grok.enabled: true` w konfiguracji zdalnej. Login native jest czytany z domu CLI; endpointy dostają prywatny home procesu i klucz w env. Szczegóły oraz instrukcja uruchomienia: [grok-adapter.md](grok-adapter.md#włączenie-na-stosie-użytkownika).

Boty używają oficjalnego harnessu przypiętego workera i jego efektywnej instancji
native lub proxy, z izolowanym katalogiem sesji. Model i effort należą do bota.
Zgody transportu Canopy MCP są jawnie przepuszczane przez harness; politykę bota
i granty egzekwuje gateway. Ustawienia shella i sandboxa dotyczą osobno wątków
kodujących, a `never` Codexa nie jest opcją bota. Zasady: [bots.md](bots.md)
i [bots-harness.md](bots-harness.md#narzędzia-i-granica-bezpieczeństwa).

Status: **zaimplementowana** (2026-11-16; obejmuje ochronę źródłowego katalogu CLI przed przygotowaniem go jako shadow home):
- kontrakt: `WorkerConfig`, `ConfigApplied`, `Hello.config_version`,
- worker: `apps/worker/src/config` (konfiguracja lokalna i zastosowanie zdalnej),
- gateway: `WorkerLinkOptions.config`, `WorkerLink.pushConfig`,
- schemat: migracja `0002_worker_config`,
- testy jednostkowe, integracyjne (gRPC) i na PostgreSQL.

Gateway przechowuje konfigurację w `worker_configs`; lokalny plik zawiera tylko połączenie.

Nie jest potrzebna konfiguracja naprawy zaległych zdarzeń archiwalnego lub usuniętego
wątku. Po aktualizacji gatewaya journal opróżnia się automatycznie, bez ręcznego
przywracania wątku. Jeśli nowy worker łączy się ze starym gatewayem żądającym
powtarzających się drainów ingestu, po pierwszym drainie zachowuje niepotwierdzone
journale na dysku i wstrzymuje ich wysyłkę. Log `worker events deferred` i licznik
diagnostyki wskazują potrzebę aktualizacji gatewaya. Inne wątki mogą pracować dalej;
nowy gateway automatycznie odblokowuje wysyłkę. Szczegóły: [durability.md](durability.md)
oraz [protocol.md](protocol.md#dostarczanie-transkryptu-at-least-once--idempotencja).
Nowy gateway przekazuje też snapshot i zmiany archiwizacji/przywrócenia przez
`thread_lifecycle_v1`. Worker zachowuje tę informację przy rozłączeniu, a po
reconnect zastępuje ją aktualnym snapshotem. Zadania w tle mogą się zakończyć,
ale nie budzą zarchiwizowanego ani usuniętego wątku nową turą.

## Dodanie maszyny z UI

Na stronie **Set up Canopy** przycisk **Add worker** otwiera ten sam kreator po wczytaniu danych ustawień.
Zamknięcie kreatora wraca do **Set up Canopy**. Odnośnik do **Agent CLIs** przewija szczegóły
wybranego workera do tej sekcji.

1. W **Settings → Workers → Add worker** podaj nazwę i opcjonalne **Worker tags**.
   Picker podpowiada ręczne tagi używane przez Twoje workery. Kreator może jednym kliknięciem
   włączyć Network access i wybiera jego pierwszy adres. W Settings → Workers można zapisać
   własny origin (np. nazwę z Network access); pusty przywraca wybór automatyczny.
   Adres kreatora dotyczy nowych instalacji. Istniejące workery zachowują działający endpoint;
   po włączeniu Network access przechodzą automatycznie na osiągalną trasę z pinem.
2. Wybierz **Install script**, **Docker**, **Manual** albo **Over SSH**.
   Domyślny skrypt pobiera zweryfikowaną binarkę dokładnej wersji gatewaya, rejestruje
   worker i uruchamia usługę użytkownika. Nie wymaga Bun, Git ani źródeł Canopy.
   Obsługuje Linux x64/arm64 oraz macOS x64/arm64. Dla buildów bez wydania kreator pokazuje
   jawny fallback do wydania GitHub z kanału gatewaya; zgodność może wymagać aktualizacji gatewaya.
3. Wybierz **Check connection**. Kreator pokazuje status z istniejącego overview stream,
   wykryte wersje CLI oraz czas ważności tokenu. **Generate new token** odwołuje poprzedni
   token przed utworzeniem nowego. Po zamknięciu kreatora tokenu nie można odczytać ponownie;
   nieużyte zaproszenie można odwołać na liście **Pending enrollments**.
4. Po **Connected** wybierz instancje providerów i **Finish**. Przełączniki korzystają
   z istniejącego `SetInstanceWorker`; zmiany zapisują się od razu. Domyślne przypisania
   globalnych instancji są synchronizowane przy enrollment. CLI dostawców i ich logowania
   instalujesz osobno (`claude`, `codex`, `grok`, `agy`); brak loginu nie blokuje samego połączenia.

Przykład Maca przez Tailscale: ACL muszą pozwalać na TCP do portu Network access.
Wybierz osiągalny adres tego komputera, **macOS** i wykonaj komendę na Macu. Wszystkie metody
instalacji (skrypt, ręczna, Docker i SSH) przekazują `--fingerprint` z pełnym SHA-256.
Enrollment najpierw wykonuje sam handshake TLS i porównuje pin; dopiero potem wysyła token.

Tagi wybrane w kreatorze dotyczą każdej metody, również SSH i ponownego generowania
tokenu. Gateway przechowuje je przy zaproszeniu; komendy i token nie zawierają
tagów. Rejestracja zapisuje je atomowo z workerem. Pierwsze połączenie dobiera już
przypisane instrukcje, skille i pluginy na podstawie tagów ręcznych i automatycznych.
Ponowna instalacja SSH istniejącego workera zachowuje jego konfigurację i tagi;
zmiany wykonuje się w jego szczegółach w Workers.

W web/desktop otwórz **Settings → Workers** i wybierz maszynę pod nazwą jej komputera.
Wiersz pokazuje nazwę, host, system, wersję i stan workera. W jego szczegółach
**Configuration** obejmuje konfigurację i **Provider accounts**. Narzędzia CLI
mają zakładkę **Agent CLIs**. Zakładka **Tags**
pokazuje wykryte OS/architekturę i pozostałe automatyczne fakty tylko do odczytu,
oraz edytowalne **Manual tags**. **Save tags** zapisuje zmianę z kontrolą rewizji,
audytuje ją i uruchamia ponowne uzgodnienie przypisań. Worker offline odbierze
aktualny stan po połączeniu. Workery z połączonego komputera wymagają edycji
w Workers na swoim komputerze macierzystym. Agent environment pokazuje tagi
tylko do odczytu z odnośnikiem **Edit in Workers**.
Plik 0600 zapisuje `gateway_certificate` i `gateway_fingerprint`; WorkerLink oraz niezależny
UpdateService sprawdzają certyfikat i dokładny pin. Nie trzeba instalować systemowego CA.
Listener procesu BFF/lokalnego workera nadal obsługuje dotychczasowe połączenia HTTP(S),
a istniejące pliki z `ca_file` zachowują działanie.

Aktualizacja nie wymaga ponownego enrollmentu. Capability `network_route_migration` pozwala gatewayowi
przesłać zaufany pin i adresy dotychczasowym łączem. Worker weryfikuje nową trasę bez rozłączania starej,
zapisuje atomowo plik z kopią `.bak` i zachowuje pierwotny endpoint w `gateway_fallback`.
Nieudana weryfikacja lub zapis nie przerywa pracy; przyczyna jest widoczna w Settings → Workers.
Wyłączony albo nieosiągalny Network access pozostawia WorkerLink i self-update na porcie serwera.
Zapisana konfiguracja przetrwa restart, a utrata nowej trasy przywróci połączenie z pierwotnym serwerem.
Desktop remote nie nadpisuje zmigrowanego adresu podczas startu; lokalny worker desktopu pomija migrację.

### Skrypt instalacyjny

```sh
curl -fsSL https://canopy.example.com/install/worker.sh | sh -s -- \
  --gateway https://gateway.example.com:7443 --name 'Home server'
```

Wklej token z kreatora, kiedy zweryfikowana binarka wyświetli ukryty prompt.
Automatyzacja zapisuje skrypt jako plik i uruchamia go z `--token-stdin`,
przekazując jedną linię tokenu na stdin z menedżera sekretów lub chronionego pliku.
Opcja wymaga oddzielnego wejścia dla tokenu i pliku skryptu.

Pierwszy adres jest originem **web BFF**, drugi originem **gRPC workera**. Skrypt
wykrywa platformę i pobiera `/install/worker/<os>/<arch>` oraz `?sha256=1` z web BFF.
Gateway udostępnia wyłącznie własną wersję z weryfikowanego mirrora, nigdy „latest”.
Brak binarki daje czytelny błąd. Fallback kreatora używa jawnych `--release-url` i
`--checksum-url` wskazujących to samo wydanie GitHub; SHA-256 jest sprawdzany przed wykonaniem.

Binarka trafia do `~/.local/share/canopy/bin/canopy-worker` (zapisywalny katalog
do self-update), config do `~/.config/canopy/worker.json` z prawami `0600`, także na macOS.
Istniejący config jest zachowywany wraz z adresem gatewaya, bez ponownego enrollment.
`--force` z nowym tokenem jawnie go zastępuje; ponowne uruchomienie instaluje ponownie
binarkę i usługę. Symlink/pusty config bez `--force` jest odrzucany. `--no-service` pomija usługę
i wypisuje komendę ręcznego startu. Token ani credential nie trafiają do outputu.
Pliki tymczasowe są usuwane także po błędzie i przerwaniu.

Usługa systemd `--user` ma `Restart=always`; LaunchAgent ma `KeepAlive=true`.
PATH obejmuje m.in. `~/.local/bin`, Bun, Volta, Homebrew, mise i zainstalowane wersje
Node z mise/nvm oraz npm global prefix, jeśli npm jest dostępny. Skrypt nie instaluje
CLI agentów: wypisuje wykryte `claude`/`codex`/`grok`/`agy` i komendy logowania.
Na Linuxie potrzebna jest sesja systemd użytkownika; po SSH skrypt używa istniejącego
`/run/user/<uid>`. Administrator może wykonać `loginctl enable-linger USER`, aby worker
działał po wylogowaniu. macOS wymaga aktywnej sesji GUI użytkownika dla LaunchAgent.

### Docker i instalacja ręczna

Zakładka **Docker** podaje `docker run` i Compose z obrazem
`ghcr.io/itsoltech/canopy-worker:v<VERSION>` (lub kanałem dla buildu bez wersji wydania).
Enrollment wykonuje się raz z wolumenem `/home/canopy` i terminalem (`docker run -it`); ten sam wolumen przechowuje
config, dziennik i loginy. Obraz bazowy nie zawiera CLI agentów — rozszerz go i zaloguj
dostawców w kontenerze. Na zwykłej maszynie Settings → Workers instaluje i aktualizuje CLI na kliknięcie
([provider-cli.md](provider-cli.md)); w kontenerze tylko je pokazuje. **Manual** pobiera binarkę i `checksums.txt` z tego samego
GitHub Release, sprawdza SHA-256, uruchamia `enroll` i drukuje `service`.
Wygenerowaną usługę zapisuje i uruchamia administrator maszyny/użytkownik według
wydrukowanych poleceń. Szczegóły: [deploy.md](deploy.md).

### Instalacja przez SSH

W **Settings → Workers → Connections → Install over SSH** wybierz **Show public key** i skopiuj
publiczny klucz Ed25519 do `~/.ssh/authorized_keys` docelowego użytkownika.
Gateway tworzy jedną parę na właściciela; prywatny klucz jest szyfrowany AES-256-GCM
tym samym `CANOPY_SECRETS_KEY` co pozostałe sekrety. Nigdy nie trafia do BFF, przeglądarki,
workera ani logów. Rotacja wymaga zastąpienia publicznego klucza na hostach; nie zmienia
credentiali już zarejestrowanych workerów.

W kreatorze **Over SSH** podaj `login@host[:port]` (IPv6: `login@[adres]:port`).
**Check host key** zatrzymuje handshake przed uwierzytelnieniem. Sprawdź pokazany fingerprint
SHA-256 niezależnym kanałem i wybierz **Trust and install**. Gateway zapisuje
pin per właściciel/host/port; późniejsza zmiana klucza jest twardym błędem, bez automatycznej
akceptacji. Rotacja klucza Canopy nie usuwa pinów hostów. Cel musi być osiągalny z gatewaya
przez SSH, a z celu muszą być osiągalne GitHub Releases oraz adres gatewaya dla workerów (np. przez Tailscale).

Gateway wykonuje wyłącznie ustalony `sh -s`, przesyła skrypt i świeży jednorazowy token
przez szyfrowane stdin, bez dowolnych komend od klienta. Output ma limit 128 KB,
redakcję sekretów i usuwanie znaków sterujących; buforowanie linii chroni przed tokenem
podzielonym na pakiety. Handshake ma timeout 15 s, cała operacja 5 minut; anulowanie
zamyka kanał i odwołuje niezużyte zaproszenie. Po aktywacji usługi gateway czeka do
60 sekund na WorkerLink Hello; sam kod wyjścia instalatora nie oznacza połączenia.
Usługa już uruchomiona na celu może
pozostać aktywna po anulowaniu. Operacje są owner-scoped i zapisują audyt bez sekretów.
SSH rozwiązuje wydanie po stronie gatewaya: preferuje jego dokładną wersję, także nightly/beta.
Jeśli jej nie opublikowano, wybiera najnowsze zgodne wydanie kanału (WorkerLink i UpdateService)
i wypisuje wersję zastępczą. Cel pobiera binarkę bezpośrednio z GitHub przez HTTPS;
SHA-256 z manifestu dostaje przez uwierzytelnione stdin SSH i sprawdza przed wykonaniem.
Tym samym kanałem otrzymuje token, który skrypt przekazuje binarce przez potok.
Nie korzysta z originu web desktopu (`127.0.0.1`), dostępnego tylko na komputerze aplikacji.
Adres enrollmentu pochodzi z Network access lub „Gateway address for workers”; pin TLS jest zachowany.
Brak adresu lub loopback dla innego komputera blokuje skrypt z komunikatem:
„Turn on network access or set a gateway address for workers”. Gdy Tailscale jest połączony, pusty adres
oznacza nazwę MagicDNS z Network access, a komunikat błędu podaje adres tailnetu
([tailscale.md](tailscale.md#automatyczne-użycie-tailnetu)). Błędy pobierania nie pokazują porad
dotyczących sesji systemd/GUI; te pojawiają się dopiero przy błędach instalacji usługi.
Output i fingerprint zawijają się w dialogu i można skopiować ich pełną treść.
Ponowna instalacja zachowuje
istniejący config, a SSH wskazuje wtedy istniejący worker zamiast tworzyć drugi enrollment.
Nie ma obejścia mismatchu w UI: administrator musi niezależnie zweryfikować i usunąć
nieaktualny pin z `worker_ssh_hosts` dla właściwego właściciela.

### CLI i usługa użytkownika (źródła / development)

```bash
# Z katalogu repozytorium; wklej token z kreatora po wyświetleniu promptu.
bun apps/worker/src/main.ts enroll --gateway http://canopy-gateway:7443
bun apps/worker/src/main.ts

# Własne lokalizacje (np. drugi worker na tym samym komputerze):
bun apps/worker/src/main.ts enroll --gateway http://canopy-gateway:7443 \
  --config /absolute/path/worker.json --data-dir /absolute/path/worker-data
bun apps/worker/src/main.ts --config /absolute/path/worker.json

# Drukuje unit systemd --user na Linuxie albo plist launchd na macOS:
bun apps/worker/src/main.ts service --config /absolute/path/worker.json
```

W przykładach development powyżej entrypoint działa przez Bun; instalacja binarna
używa bezpośrednio `canopy-worker`. `--config` ma pierwszeństwo przed
`CANOPY_WORKER_CONFIG`; bez obu obowiązują ścieżki per OS opisane niżej. `enroll` rezerwuje
plik z `0600` **przed** wymianą tokenu. Istniejący plik jest odrzucany bez wydania tokenu;
`--force` zapisuje nowy prywatny plik i atomowo go podmienia, nie podąża za symlinkiem.
Nie wypisuje credentialu. Utrata odpowiedzi albo awaria po zużyciu tokenu wymaga nowego
enrollment (lub rotacji credentialu istniejącego workera); token nie odtwarza sekretu.
Przerwanie procesu podczas enrollment może zostawić pusty zarezerwowany plik; po sprawdzeniu
jego zawartości usuń go albo użyj `--force`. Token skopiuj oddzielnie i wklej w ukrytym
prompcie lub dostarcz przez stdin. Nowe polecenia świeżej rejestracji wymagają
binarki lub obrazu z obsługą stdin. Jeśli fallback kanału wskazuje wcześniejszą
wersję, wybierz zgodne wydanie z obsługą tego wejścia i użyj instalacji ręcznej.
Reinstalacja zachowująca config i protokół połączenia działają z wcześniejszymi wydaniami.

Komenda `service` tylko drukuje treść i komendy aktywacji — niczego nie instaluje.
Binarka standalone uruchamia się także przez `canopy-worker run --config …`;
`canopy-worker --version` pokazuje wspólną wersję aplikacji. Drukowana usługa ma
`Restart=always` (systemd) / `KeepAlive=true` (launchd), a binarka używa supervisora
z rollbackiem. Checkout źródeł i Docker pozostają zarządzane zewnętrznie.
Niezależny kanał aktualizacji startuje z lokalnym credentialem po enrollment,
bez oczekiwania na zgodność WorkerLink ani konfigurację CLI; [aktualizacje](updates.md).
Utwórz wskazany katalog `~/.config/systemd/user` albo `~/Library/LaunchAgents`, zapisz
wydrukowany fragment i wykonaj podane komendy. Fragment zawiera absolutne ścieżki do Bun,
repo i configu oraz PATH użytkownika (CLI muszą być tam dostępne). Katalog checkoutu musi
pozostać na miejscu. Na Linuxie `systemctl --user enable --now canopy-worker` uruchamia
usługę użytkownika; działanie po wylogowaniu wymaga osobnego skonfigurowania linger
przez administratora. launchd uruchamia worker w sesji zalogowanego użytkownika.

### Tokeny i zarządzanie dostępem

- Migracja **0044_worker_enrollment** dodaje `worker_enrollments`: właściciel, nazwa,
  SHA-256 tokenu, daty utworzenia/wygaśnięcia/użycia/odwołania i utworzony worker.
  Token oraz credential mają po 32 losowe bajty (base64url); baza zna tylko ich hashe.
  Migracja **0064_worker_enrollment_tags** dodaje ręczne tagi zaproszenia (do 32),
  zapisane wyłącznie po stronie gatewaya i kopiowane przy wymianie tokenu.
- Token jest ważny **30 minut** i działa raz. `WorkerEnrollmentService.Enroll` jest
  anonimowym RPC na tym samym porcie co `WorkerLinkService`, bez tokenu usługi UI.
  Ma wspólny limit **60 prób/minutę na proces gateway**, także dla błędnych tokenów.
  Nie ufa nagłówkom proxy; dla wdrożeń publicznych można dodatkowo ograniczyć IP na brzegu.
  Maksymalnie 20 aktywnych zaproszeń na właściciela; lista obejmuje ostatni dzień (do 100 wpisów).
- Wymiana blokuje wiersz i w jednej transakcji sprawdza ważność, tworzy worker należący do
  właściciela tokenu, zapisuje fakty maszyny, ręczne tagi i początkowy config, synchronizuje instancje
  oraz oznacza token jako użyty. Klient nie wybiera właściciela. Błędy nie odróżniają
  złego, zużytego, odwołanego i wygasłego tokenu; nie odbijają wartości wejścia ani SQL.
- Menu **…**: **Rename**, **Rotate credential**, **Revoke**, **Archive**. Rotacja zachowuje
  ID/workspace'y/historię, natychmiast zamyka link i pokazuje nowy fragment `worker.json`
  tylko raz. Podmień credential, zachowując lokalne `data_dir`/`ca_file`, i zrestartuj worker.
  Revoke ustawia `revoked_at`, odłącza i blokuje reconnect. Obejmuje też rozpoczęty handshake
  tego workera, także gdy żądanie podało jego UUID wielkimi literami. Rotacja albo revoke jednego
  workera nie przerywa handshake'u innych. Gateway pamięta odwołania z czasu trwających handshake'ów
  dla co najwyżej 1024 workerów. Po przekroczeniu tej liczby odrzuca wszystkie trwające handshake'i,
  więc żadne odwołanie nie ginie; workery łączą się ponownie.
- Archive dodatkowo ustawia `archived_at` workera i jego workspace'ów. Wątki i transkrypty
  pozostają czytelne, ale nie mogą pracować na tym workerze. Katalogi na urządzeniu nie są
  kasowane. **Revoke/Archive nie kończą procesów na urządzeniu**; worker po utracie linku
  może nadal wykonywać rozpoczęte zadania. Zatrzymaj jego usługę lokalnie. Ponowne dodanie
  przez kreator tworzy nowe ID i nie przenosi starych wątków.
- Operacje zapisują w `audit_log` aktora, akcję i identyfikator, bez sekretów. BFF zwraca
  odpowiedzi z tokenem/credentialem z `Cache-Control: no-store`; sekrety nie trafiają do
  overview, listy tokenów ani logów. Kreator trzyma token w pamięci do zamknięcia.

Administracyjna ścieżka bez UI pozostaje dostępna:
`bun apps/gateway/src/cli.ts worker add --name NAME --gateway-url URL`.
Wypisuje **sekretny** `worker.json`; przekieruj go do pliku z umask 077, nie do logów.

## 1. Zasada

**Cała konfiguracja workera jest zdalna.** Lokalnie worker zna tylko sposób połączenia z gateway. Worker zawsze łączy się sam (wychodzące HTTP/2), więc działa za NAT-em i firewallem bez otwierania portów.

| Lokalnie (plik na urządzeniu) | Zdalnie (gateway → `WorkerConfig`) |
|---|---|
| `gateway_url`, `worker_id`, `credential` | dostawcy i ich ustawienia |
| `ca_file` (prywatny certyfikat gateway) | dostawcy: włączony, ścieżka CLI, wymagana wersja |
| `trusted_http_origin` (dokładny adres HTTP chroniony przez operatora, np. tunelem) | |
| `data_dir` (dziennik, bloby w drodze, scratch) | profile dostawców (wbudowany `native` i własne) z kluczami i zmiennymi środowiskowymi |
| `ping_interval_seconds` (utrzymanie mapowania NAT) | natywne narzędzia (subagenci, harmonogram) |
| | limity (tury, zadania w tle, drain, zwalnianie) |
| | Codex: wybór logowania urządzenia (`device_login`), przez katalog CLI lub dowiązanie w trybie izolowanym |
| | instancje dostawców: efektywny wynik globalnych definicji i nadpisań workera (sekcja 9) |

## 2. Plik lokalny

```json
{
  "gateway_url": "https://agents.example.com",
  "worker_id": "0196f0c1-0000-7000-8000-0000000000aa",
  "credential": "…",
  "ca_file": "/etc/canopy/gateway-ca.pem",
  "ping_interval_seconds": 30
}
```

- Lokalizacja: `CANOPY_WORKER_CONFIG` albo domyślna per system:
  - Linux: `$XDG_CONFIG_HOME/canopy/worker.json`,
  - macOS: `~/Library/Application Support/canopy/worker.json`,
  - Windows: `%APPDATA%\canopy\worker.json`.
- Dekodowanie jest ścisłe (Effect Schema): nieznany klucz to błąd. Wyjątkiem zgodności są stare `allowedRoots` i `allowed_roots`: są przyjmowane i ignorowane, podobnie jak pole historyczne w zdalnej konfiguracji i bazie. Worker nie ma listy dozwolonych katalogów.
- `full_access` (opcjonalne, domyślnie dozwolone): `false` wyłącza na tym urządzeniu tryb Full access (bez sandboxa). Worker nie ogłasza wtedy capability `full_access`. Gateway odrzuca jawny wybór tego trybu czytelnym komunikatem; przy automatycznym tworzeniu wątku przez bota lub subagenta ogranicza go do Full auto, zapisując powód widoczny w szczegółach web/mobile. Ograniczenie korzysta z ostatniego uwierzytelnionego Hello (`workers.capabilities.fullAccess`), także offline; brak raportu oznacza brak zgody na bypass. Worker sam odrzuca takie tury (`FULL_ACCESS_DISABLED`). Ustawienie jest lokalne, bo o braku sandboxa decyduje właściciel urządzenia, a nie zdalna konfiguracja.
- Plik zawiera poświadczenie, więc jak klucz SSH nie może być dostępny dla innych użytkowników (POSIX: `chmod 600`). Inaczej worker kończy pracę z kodem 78 (`EX_CONFIG`), żeby supervisor nie restartował go w pętli. Na Windows ACL ustawia instalator.
- Plik tworzy rejestracja workera (enrollment): token z UI zamieniany na `worker_id` i `credential`.
- `CANOPY_WORKTREES_ROOT` (zmienna środowiskowa, opcjonalna): absolutny folder nowych worktree bez
  skonfigurowanego `location`. Bez niej worker używa `~/canopy/worktrees`, a bez używalnego katalogu domowego
  `<data_dir>/worktrees`. Obraz Docker ustawia ją na folder w wolumenie danych. Istniejące worktree pod
  `<data_dir>/worktrees` pozostają zarządzane ([worktrees.md](worktrees.md#położenie)).

## 3. Przepływ

```mermaid
sequenceDiagram
    autonumber
    participant W as Worker
    participant GW as Gateway
    participant DB as PostgreSQL
    participant UI

    W->>GW: Hello(config_version = wersja w pamięci, 0 po starcie)
    GW-->>W: Welcome
    GW->>DB: worker_configs (rozwiązanie odwołań do secrets)
    alt wersja inna niż w Hello
        GW-->>W: WorkerConfig(version, ...)
        W->>W: walidacja na urządzeniu (ścieżki, CLI, wersje, profile)
        W->>GW: ConfigApplied(version, applied, issues, providers, profiles)
        GW->>DB: applied_version, applied_ok, apply_report
    end
    UI->>GW: zmiana konfiguracji
    GW->>DB: worker_configs (version + 1) + historia
    GW-->>W: WorkerConfig (pushConfig, gdy online)
    W->>GW: ConfigApplied
```

- **Walidacja jest na urządzeniu**, bo tylko ono wie, czy katalog istnieje i jaka wersja CLI jest zainstalowana:
  - błędny wpis (ścieżka względna, brak katalogu, brak CLI, zła wersja, profil bez klucza) wyłącza tylko ten wpis i trafia do `issues`,
  - błąd krytyczny (np. zduplikowane id profilu) odrzuca całą konfigurację, a worker zostaje przy poprzedniej.
- **Ścieżki:** workspace może wskazywać dowolny bezwzględny katalog dostępny dla użytkownika OS workera. Przy dodaniu lub zmianie workspace'u gateway pyta połączonego workera o katalog. Przy starcie wątku worker ponownie rozwiązuje dowiązania i sprawdza, czy ścieżka istnieje i jest katalogiem. Brak katalogu daje czytelny błąd; zwykły workspace nie tworzy katalogów.
- **Worker bez konfiguracji** odrzuca komendy z `WORKER_NOT_CONFIGURED`.

## 4. Sekrety

- Klucze (np. CLIProxyAPI) i zmienne profilu oznaczone jako sekret są w tabeli `secrets`, zaszyfrowane przez gateway kopertą v1 pod `CANOPY_SECRETS_KEY` (`key_id = env-v1`). Pierścień kluczy z kopertą v2 obejmuje na razie tylko sekrety i loginy projektu: [Koperta i rotacja klucza](secrets.md#koperta-i-rotacja-klucza). `worker_configs.config` (i historia) ma tylko odwołania `{"secretRef": "<id>"}` w `profiles[].apiKey` i `profiles[].env[].value`.
- Gateway rozwiązuje odwołania przy wysyłce. Konfiguracja idzie jednym strumieniem gRPC po TLS do tego jednego workera.
- Worker trzyma klucze **tylko w pamięci**: nie zapisuje ich na dysk, do argv ani do logów. Po restarcie procesu `Hello.config_version = 0`, więc gateway wysyła konfigurację ponownie.
- Rotacja: `worker_config_secrets` wskazuje workery, którym trzeba wysłać nową wersję.

Zmiana względem wcześniejszego założenia „poświadczenia LLM nie opuszczają urządzenia”: dotyczy ono teraz tylko logowania CLI na urządzeniu (`claude login`, `codex login`). Klucze pośredników zarządzane centralnie przechodzą przez gateway.

Dostęp wątku do konta [Connectors](connectors.md) wynika z grantu projektu.
Gateway przekazuje workerowi katalog narzędzi w `ThreadSpec.connector_tools`
i obsługuje ich wywołania przez gRPC. Poświadczenia pozostają w gatewayu.
Konto należy do właściciela wątku. Granty botów są niezależne od grantów projektów.
Aktualny katalog jest dołączany także do każdej kolejnej tury istniejącego wątku;
adapter stosuje zmianę między turami i raportuje ją do panelu. Nie wymaga to
przesyłania poświadczeń konektora ani przerywania bieżącej pracy.

### Odzyskiwanie logowania w Agent Browser

Po udanym logowaniu worker zapisuje w prywatnym znaczniku sesji skrót identyfikatora wątku, zgody i pierwotnego adresu HTTPS. Znacznik nie zawiera danych logowania, ciasteczek ani treści strony. Przy zamykaniu i uruchamianiu worker sprząta przeglądarki z danymi logowania. Sam start workera nie uruchamia logowania.

Gdy agent wywoła `agent_browser_vault_restore`, gateway ponownie sprawdza uprawnienia do tego samego loginu, wątku i workera. Odzyskiwanie wymaga pierwotnego adresu HTTPS bez parametrów zapytania i fragmentu. Worker sprawdza zgodność znacznika i potwierdza utratę sesji. Jeśli Chrome nadal działa i od logowania nie było restartu workera, w tej samej karcie pod pierwotnym adresem musi być widoczny pusty formularz logowania. Błąd odczytu strony nie wystarcza.

Worker zużywa znacznik przed próbą, sprawdza zamknięcie starej przeglądarki, otwiera czysty profil tymczasowy i wysyła formularz najwyżej raz. Agent zachowuje swoją sesję modelu i sprawdza stan witryny przez nowy filtrowany `agent_browser_snapshot`. Koszyk i szkice mogą zniknąć wraz z profilem. Odzyskiwanie nie odtwarza kliknięć, nie składa zamówienia i nie potwierdza płatności.

Przejęcie przez właściciela, wypełnienie profilu do ręcznego sprawdzenia, niepewny wynik akcji lub nieudana próba logowania blokują odzyskiwanie także po restarcie. Samo **Return control** nie przywraca tej możliwości. Potrzebne jest kolejne pomyślnie zweryfikowane logowanie z sejfu.

## 5. Bezpieczeństwo

### Katalogi No project

Scratch ma stałą bazę `<data_dir>/scratch`, zgłaszaną przez workera w `Hello.scratch_root`.
Gateway zapewnia workspace `<data_dir>/scratch/<user-id>`, a `CreateThread` z
`ThreadSpec.scratch` tworzy podkatalog UUID wątku. Worker sprawdza każdy składnik zarządzanego
poddrzewa; symlinki są błędem. Na POSIX nowe katalogi mają `0700`. Brak praw zapisu uniemożliwia
start. Zmiana `data_dir` dotyczy tylko przyszłych niezależnych rozmów. Istniejące wątki i forki
zachowują zapisane cwd, także pod poprzednim `data_dir`.
Stare katalogi muszą istnieć; worker ich nie przenosi ani nie odtwarza w dawnej lokalizacji.
Pliki nie są usuwane automatycznie. Ich pełną ścieżkę i zasady ręcznego usuwania pokazuje panel wątku.

Bez roots worker może uruchamiać wątki w dowolnym katalogu dostępnym dla jego użytkownika
systemowego. Tryby uprawnień i sandboxy nadal obowiązują osobno dla każdego wątku.
Gateway zleca agentom pracę z shellem na urządzeniu, więc zaufanie do gateway obejmuje
uprawnienia użytkownika systemowego workera. Środki:

- worker działa jako **dedykowany użytkownik systemowy** z dostępem tylko do potrzebnych katalogów (to jest właściwa granica bezpieczeństwa na urządzeniu),
- zmiana konfiguracji wymaga uprawnień (właściciel workera albo admin dla współdzielonych) i trafia do `audit_log` oraz `worker_config_history`,
- `ConfigApplied` pokazuje w UI, co faktycznie obowiązuje na urządzeniu.

## 6. Zmiana na żywo

- Każda instancja utrzymuje migawkę efektywnej konfiguracji: połączenie i proxy, zmienne (także sekrety), plik wykonywalny i jego wersję, argumenty, katalogi, logowanie i opcje harnessu. Zmiana nie przerywa rozpoczętych tur ani należących do nich zadań w tle.
- Zmieniona instancja przestaje przyjmować nową pracę do starego runtime'u. Nowe komendy czekają na zakończenie jego tur i zadań, potem worker wymienia runtime i dopiero wpuszcza oczekujące komendy. Bezczynna instancja jest wymieniana od razu. Sterowanie trwającą turą lub zadaniem nadal trafia do starego runtime'u.
- Codex ma osobny `app-server` per instancja, również bez własnych zmiennych. Po drain następuje jeden restart do najnowszej konfiguracji; istniejące wątki używają `thread/resume`. Claude zamyka zachowane procesy sesji przed następną turą; Grok odtwarza proces ACP i ładuje sesję z tego samego katalogu.
- Worker porównuje konfigurację per instancja, nie sam globalny numer `WorkerConfig.version`. Zmiana innej instancji nie restartuje pozostałych. `ConfigApplied` potwierdza przyjęcie wersji; zajęty runtime może jeszcze kończyć pracę na poprzedniej migawce.
- Domyślne modele i effort są wybierane dla nowej tury. Ulubione i widoczność modeli to metadane pickerów, poza konfiguracją procesu.

## 7. Schemat (`0002_worker_config`)

| Tabela | Rola |
|---|---|
| `worker_configs` | bieżąca konfiguracja per worker: `version` (musi rosnąć przy zmianie, trigger), `config` z odwołaniami do sekretów, ostatni raport (`applied_version` ≤ `version`) |
| `worker_config_history` | każda wysłana wersja (trigger), audyt i powrót |
| `secrets` | zaszyfrowane sekrety, unikalna nazwa per właściciel (także globalne) |
| `worker_config_secrets` | które sekrety są używane; blokuje usunięcie używanego sekretu |

## 8. Profile dostawców

> Od migracji `0018_global_providers` profile nie są definiowane per worker: są **globalnymi instancjami dostawców** (sekcja 9), a `WorkerConfig.profiles` workera to ich efektywny wynik. Reguły zmiennych (8.1) obowiązują dalej; wybór modeli (8.2) zastąpiły wybory instancji (9.3). Opis poniżej zostaje jako historia tej wersji.

Status: **zastąpione przez sekcję 9** (kontrakt: `ProviderProfileConfig.display_name/env/disabled`, `ProfileEnvVar`, `ProviderProfile.display_name`; UI: `ListProviderProfiles`, `SaveProviderProfile`, `DeleteProviderProfile`, `SetModelSelection`, `ListModelsRequest.unfiltered`; gateway `store/profiles.ts`; worker `providers/profiles.ts`, `runtime/host.ts`; migracja `0015_provider_profiles`; ekran Settings → Workers → worker).

**Model.** Profil to część konfiguracji workera (`WorkerConfig.profiles`, wersjonowana, z historią):

| Pole | Znaczenie |
|---|---|
| `id` | stały (wątki go zapisują, `threads.provider_profile_id`); dla nowego profilu powstaje z nazwy (`team-proxy`, przy kolizji `-2`…) |
| `display_name` | nazwa w UI i pickerach; zmiana nazwy nie zmienia `id` |
| `kind` | `NATIVE` (logowanie CLI na urządzeniu) albo `CLIPROXYAPI` = endpoint zgodny z API Anthropic/OpenAI pod jednym adresem (Claude `<base>/v1/messages`, Codex `<base>/v1/responses`; np. CLIProxyAPI) z kluczem |
| `providers` | Claude, Codex albo oba (puste = oba) |
| `base_url`, `api_key` | tylko endpoint; klucz jako sekret |
| `env` | zmienne środowiskowe procesu harnessu, każda jawna albo sekret |
| `disabled` | wyłączony przez użytkownika |

Wbudowany profil `native` zawsze istnieje (worker dodaje go, gdy konfiguracja go nie wymienia). Można zmieniać jego połączenie w miejscu, nazwę i zmienne oraz wyłączać go na workerach; nie można go usunąć.

**Usunięcie i wyłączenie.** Profilu, którego używa jakiś (niezarchiwizowany) wątek, nie da się usunąć (`FailedPrecondition`, w UI propozycja wyłączenia): wątek straciłby informację, jak dotrzeć do modelu. Wyłączony profil worker raportuje jako `available = false`, `detail = "disabled"` (bez wpisu w `issues`); gateway odrzuca na nim nowe wątki, a w istniejącym wątku worker odrzuca turę przed uruchomieniem CLI. Po włączeniu działa dalej. Usunięcie nieużywanego profilu usuwa też jego wybór modeli i sekrety.

**Sekrety.** Gateway szyfruje klucz i wartości zmiennych `secret` przy zapisie (`secrets`, nazwa `profile-<uuid>`), w konfiguracji zostają odwołania; sekrety `profile-*`, do których nic się już nie odwołuje, są usuwane przy każdej zmianie. Do UI (odpowiedzi, `ListProviderProfiles`, overview) wracają tylko flagi: `api_key_set`, a zmienna-sekret z pustą wartością. Zapis bez wartości sekretu (`ProfileEnvVarInput.value` nieustawione, `api_key` nieustawiony) zostawia zapisany sekret; `api_key = ""` go usuwa. Zachowanie sekretu działa po nazwie, więc zmiana nazwy zmiennej-sekretu wymaga ponownego podania wartości. Worker trzyma sekrety tylko w pamięci, a w raportach i błędach podaje wyłącznie nazwy zmiennych (testy: `tests/integration/provider-profiles.test.ts`, `worker-profile-env.test.ts`).

**Współbieżność.** `expected_config_version` w `SaveProviderProfileRequest` i `DeleteProviderProfileRequest`: inna wersja = `FailedPrecondition` (BFF 409), UI pobiera profile od nowa.

### 8.1. Zmienne środowiskowe profilu

Reguły są wspólne dla UI, gateway (odrzuca zapis) i workera (wyłącza profil z powodem): `@canopy/domain`, `profiles/env.ts`.

- Nazwa: `[A-Za-z_][A-Za-z0-9_]*`, do 128 znaków, bez powtórzeń (bez rozróżniania wielkości liter); wartość do 32 KiB, bez NUL; najwyżej 64 zmienne.
- **Zakazane zawsze** (ustawia je worker; porównanie bez wielkości liter): `HOME`, `USERPROFILE`, `PATH`, `PWD`, `CLAUDE_CONFIG_DIR`, `CLAUDE_SECURESTORAGE_CONFIG_DIR`, `CODEX_HOME`, `CLAUDE_CODE_ENTRYPOINT` oraz prefiks `CANOPY_*` (klucze endpointów dla Codexa, `CANOPY_<ID>_API_KEY`).
- **Zakazane dla endpointu** (ustawia je profil): `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`. Profil `NATIVE` może je ustawić (np. `ANTHROPIC_API_KEY` zamiast logowania, `CLAUDE_CODE_USE_BEDROCK` + dane AWS).
- Ten sam prefiks obejmuje ustawienia workera (`CANOPY_*`).

Gdzie trafiają:

| Harness | Jak |
|---|---|
| Claude Code | `options.env` każdej tury: środowisko workera, potem zmienne profilu, potem zmienne auth endpointu |
| Codex | każda instancja ma **własny `codex app-server`**, niezależnie od zmiennych; wątki przechodzą między procesami przez `thread/resume` w tym samym `CODEX_HOME`. Steer, przerwanie i zatrzymanie zadania w tle trafiają do runtime'u prowadzącego tę pracę |

Kiedy obowiązują: od następnej tury, po drain zmienionej instancji (sekcja 6). Polecenia, które agent uruchamia, dziedziczą środowisko harnessu (Codex domyślnie pomija w nich zmienne z `KEY`, `SECRET`, `TOKEN` w nazwie — `shell_environment_policy`).

### 8.2. Wybór modeli

Per worker, profil i dostawca użytkownik wybiera, które modele katalogu (`worker_model_catalogs`) widać w pickerach (`provider_model_selections`, poza konfiguracją workera: nie zmienia wersji ani nie restartuje harnessu):

- brak wiersza = katalog taki, jak przysłał worker (z jego własnym `hidden`, np. Codex),
- wiersz: `shown` (widoczne), `known` (katalog w chwili zapisu), `show_new`; model jest widoczny, gdy jest w `shown` albo nie ma go w `known` i `show_new` = true. Model ukryty przez dostawcę można tak pokazać,
- gateway nie usuwa modeli, tylko ustawia `ModelInfo.hidden` w `ListModels` i `OverviewUpdate.models` (`applyModelSelections` w `store/models.ts`); `ListModelsRequest.unfiltered` zwraca pełny katalog (ekran wyboru). Walidacja modelu wątku i wiadomości (`modelProblem`, `turnEffort`) używa pełnego katalogu, więc wątek na ukrytym modelu działa dalej (na żywo: tura na ukrytym `gpt-6-astra`), a picker wątku zna nazwę i wysiłki modelu.

## 9. Globalne instancje dostawców

Połączenie instancji wybiera zapisane **Proxy** z Settings → Proxies, zamiast
osobnego URL i klucza. Nadpisanie workera również może wybrać proxy. Wbudowana
instancja może przełączać Device login ↔ Proxy bez zmiany id, także z istniejącymi
wątkami; **Move to a proxy** przenosi ręczne zmienne połączenia po stronie gateway.
Etykiety połączenia i placeholder nazwy wynikają z aktualnego rodzaju połączenia,
na workerze z uwzględnieniem nadpisania proxy. Migracja `0061`, deduplikacja,
sekrety i dokładne mapowania Claude/Codex/Grok: [proxies.md](proxies.md).

Status: **zaimplementowane** (migracja `0018_global_providers`; gateway `store/instances.ts`, `store/instance-config.ts`; kontrakt UI: `ListProviderInstances`, `SaveProviderInstance`, `DeleteProviderInstance`, `SetInstanceWorkers`, `SetInstanceWorker`, `SetInstanceModels`, `RefreshProviders`, `StartProviderLogin`, `Worker.provider_instances`; kontrakt workera: `ProviderProfileConfig.executable_path/home_path/shadow_home_path/launch_args/own_login`, `ProviderProfile.version/auth/authenticated`, komendy `ProbeProviders`, `StartLogin`; worker `config/remote.ts`, `runtime/host.ts`, `providers/codex/login.ts`; UI Settings → Providers).

### 9.1. Model

**Instancja** łączy harness (Claude Code, Codex, Grok, Antigravity lub ACP) z identyfikatorem `id`. Właściciel definiuje ją w gatewayu i włącza na wybranych workerach. Wątki zapisują tę parę w `threads.provider` i `threads.provider_profile_id`. Przykładowo Claude i Codex mogą mieć instancje o tym samym `id`, a każdy skonfigurowany program ACP dostaje własne `id` w ramach harnessu `acp`.

| Globalnie (`provider_instances`) | Per worker (`provider_instance_workers`) |
|---|---|
| `label`, `accent_color` (kropka w pickerze) | `enabled`: `NULL` = jak `all_workers`, inaczej wybór dla tego workera |
| `kind`: `native` (logowanie harnessu) albo `endpoint` (zapisane proxy) | `proxy_id`: inne proxy lub `NULL` (wybór instancji) |
| `proxy_id`; `base_url`, `api_key` jako projekcja zgodności | `overrides.binaryPath`, `homePath`, `shadowHomePath`, `launchArgs` (ścieżki zależne od systemu) |
| `env` (jawne i sekrety) | `overrides.env`: dodane albo zastąpione po nazwie (bez wielkości liter) |
| `runtime`: `binaryPath`, `homePath`, `shadowHomePath`, `launchArgs`, `ownLogin`, `userConfiguration` | `overrides.userConfiguration`: cała polityka zamiast globalnej; brak = dziedziczenie |
| `favorites` (kolejność), `hidden_models`, `shown_models`, `custom_models` | |
| `all_workers` (także workery zarejestrowane później), `built_in`, `revision` | |

Wbudowana instancja `antigravity/native` używa połączenia natywnego. Pozostałe wbudowane instancje `claude/native`, `codex/native` i `grok/native` istnieją zawsze; można im nadać nazwę, zmienne i ścieżki, wyłączyć na wybranym workerze oraz przełączać Device login ↔ Proxy. Id `native` pozostaje stałe, także dla instancji z istniejącymi wątkami. Nie można ich usunąć.

Przy izolowanej konfiguracji przełączenie połączenia zachowuje katalog sesji: Claude używa tego samego `CLAUDE_CONFIG_DIR`, Codex tego samego `CODEX_HOME` z wpisem `model_providers` przekazanym przez `-c`, a Grok tego samego trwałego katalogu `sessions`. `own_login` zostaje zachowane jako wybór katalogu także podczas używania proxy. Codex wybiera provider również na poziomie procesu (`-c model_provider=…`), zgodnie z `modelProvider` przy tworzeniu i wznowieniu; Device login to `openai`, a proxy instancji `native` to `canopy_native`. Jawne nadpisanie przy wznowieniu zachowuje pełną historię bez tworzenia nowej sesji ([adapter](codex-adapter.md#runtime-wątków)). Claude wznawia sesję przez SDK, a Grok przez `session/load`; oba używają bieżącego połączenia i tego samego magazynu historii, bez wiązania z identyfikatorem providera Codexa. Test gateway↔worker przełącza wszystkie trzy harnessy Device login → proxy → Device login. Jawna zmiana ścieżki katalogu lub `own_login` jest osobną operacją i może wskazać magazyn bez poprzednich sesji; ta operacja nie przenosi historii automatycznie.

#### Znaki agentów ACP

Web, desktop i aplikacja mobilna mają lokalny zestaw znaków dla 15 gotowych profili ACP.
Gateway rozpoznaje profil zainstalowanego CLI po dokładnej nazwie polecenia na `PATH` i całej liście argumentów.
Przykładowo `omp acp` wskazuje Oh My Pi, a `openma-pi-acp` bez argumentów wskazuje Pi z adapterem OpenMA.
Przy ścieżce bezwzględnej worker może potwierdzić tożsamość agenta na podstawie zapisu zarządzanej instalacji lub rozpoznanego pakietu.
Gdy polecenie i argumenty nie pasują do profilu, a worker nie potwierdził instalacji, aplikacja wyświetla ogólną ikonę terminala ACP. Dotyczy to na przykład własnego skryptu.
Zmiana nazwy instancji zachowuje jej znak. [Konfiguracja agentów ACP](configured-acp.md) · [Manifesty rejestru ACP](https://github.com/agentclientprotocol/registry/tree/cb1ae677f995987a76f1116129096576e19d39d7) · [Adapter OpenMA](https://github.com/openma-ai/pi-acp/blob/b7cad983c062c9b30eb779b2cf874895a7bcaa6d/README.md) · [Polecenie Oh My Pi](https://github.com/can1357/oh-my-pi/blob/828ffec8b1250c7da95df78d6ce27857ae9a8df7/README.md) · [Polecenie fx](https://github.com/vercel-labs/fx/blob/b4e78c5b9377c22355788e15eb44106898543a68/README.md)

Wybór znaku służy wyłącznie prezentacji. Wpisy `pi-acp` i `pi` uruchamiają osobne adaptery ze wspólnym znakiem Pi.
Starszy `kimi` i aktualny `kimi-code` zachowują osobne źródła instalacji mimo wspólnego znaku i polecenia `kimi acp`.
Aplikacje renderują ten sam kontur wektorowy w kolorze dopasowanym do motywu. Źródła i warunki użycia są w [informacjach o znakach](../packages/ui/THIRD_PARTY_NOTICES.md#acp-agent-marks).

### 9.2. Synchronizacja

```mermaid
sequenceDiagram
    participant UI
    participant GW as Gateway
    participant DB as PostgreSQL
    participant W as Worker
    UI->>GW: SaveProviderInstance / SetInstanceWorkers / SetInstanceWorker
    GW->>DB: provider_instances, provider_instance_workers (sekrety zaszyfrowane)
    GW->>DB: sync: efektywne profile każdego workera → worker_configs (version + 1, historia), gdy się różnią
    GW-->>W: WorkerConfig (tylko workery, których konfiguracja się zmieniła, online)
    W->>GW: ConfigApplied (per instancja: available, detail, version, auth)
    GW-->>UI: OverviewUpdate.worker (provider_instances)
```

- **Efektywna konfiguracja** = definicja ⊕ nadpisania workera (`effectiveProfile`): jeden `ProviderProfileConfig` na instancję, z jednym dostawcą w `providers`, w kolejności dostawca, `native`, id. Porównanie z zapisaną konfiguracją ignoruje kolejność kluczy (jsonb), więc niezmieniony worker nie dostaje nowej wersji.
- **Wyłączona instancja jest na workerze nieobecna**: nie dostaje ani definicji, ani sekretów. Wyjątki: wbudowane `native` (inaczej worker dodałby je sam) i instancja, której używają wątki tego workera — dostają zaślepkę bez sekretów `disabled: true`, więc próba rozpoczęcia tury daje `PROVIDER_UNAVAILABLE` z powodem `disabled`. Użytkownik może sprawdzić przypisanie instancji oraz ewentualny wymóg aktualizacji w jej statusie na danym workerze.
- Gateway synchronizuje wszystkie workery przy starcie (`syncProviderInstances`, np. zaraz po migracji) i po każdej zmianie; CLI (`worker add --cliproxy-url`) zakłada instancje `cliproxyapi` obu dostawców (albo nadpisania istniejących) i synchronizuje nowego workera.
- **Sekrety**: klucz proxy i zmienne-sekrety w `secrets` (nazwa `instance-<uuid>`), w definicji, nadpisaniach i konfiguracjach tylko `{"secretRef"}`. Sekrety `instance-*` i `profile-*`, do których nie odwołuje się żadne proxy, definicja, nadpisanie ani konfiguracja, są usuwane po każdej zmianie. Do UI wracają tylko flagi (`secret_set`, `api_key_set`, zmienna-sekret z pustą wartością); sekret bez nowej wartości zostaje (zmienna po nazwie).
- **Współbieżność**: `expected_revision` w `SaveProviderInstanceRequest` / `DeleteProviderInstanceRequest`; inna = `FailedPrecondition` (BFF 409).
- Instancji, której używają wątki, nie da się usunąć (`FailedPrecondition`); można ją wyłączyć albo zmienić jej połączenie, z zachowaniem id i katalogu sesji.

### 9.3. Modele w pickerach

W webie i Desktopie akcja **Refresh models** w **Settings → Providers → wybrana instancja → Models** pobiera katalog na wybranym workerze. W zakresie **All workers** odpytuje każdy połączony worker, na którym instancja jest włączona. Wybory widoczności i ulubione nadal obowiązują po aktualizacji katalogu.

Wybór modeli jest globalny dla instancji i nie zmienia wersji konfiguracji: model jest widoczny, gdy jest w `shown_models` albo dostawca go nie ukrywa i nie ma go w `hidden_models`; `custom_models` dochodzą do listy (bez danych o wysiłku, walidacja je przyjmuje); ulubione idą pierwsze, w kolejności użytkownika (`applyInstanceModels`). Gateway oznacza modele jako `hidden`, nie usuwa ich (wątek na ukrytym modelu działa dalej). `ListModelsRequest.unfiltered` daje pełny katalog (ekran ustawień). Gwiazdka w pickerze zmienia ulubione instancji (`SetInstanceModelsRequest.favorites_only`); dotychczasowe ulubione z ustawień użytkownika (`UserSettings.model_favorites`) przeniosła migracja.

Pickery (nowy wątek i wątek) pokazują dla wybranego workera tylko instancje `enabled && available` z `Worker.provider_instances` (z kolorem akcentu i ulubionymi); zmiana workera zmienia listę, a wątek zostaje przy swojej instancji (także wyłączonej). `CreateThread` odrzuca instancję wyłączoną na workerze (`… is turned off on <worker>`) albo niedostępną.

### 9.4. Na workerze

- Profile są identyfikowane parą (dostawca, id): duplikat tej pary jest błędem krytycznym; `native` worker dodaje sam tylko dla dostawców, których konfiguracja nie wymienia. Wyłączona zaślepka nie jest dalej walidowana. Profil dla obu dostawców (konfiguracja lokalna albo starsza; także `native` dodany przez workera) jest rozbijany na instancję per dostawca i tak sprawdzany i raportowany: wyłączony Claude nie wyłącza strony Codexa.
- **Środowisko uruchomienia instancji** (`hasOwnRuntime`): własny plik wykonywalny, `home_path` (katalog CLI właściciela urządzenia wybrany jako źródło logowania), `shadow_home_path` (izolowany katalog harnessu), argumenty uruchomienia, `own_login`. Instancja z `home_path` albo `own_login` bez `shadow_home_path` dostaje własny katalog `<data_dir>/homes/<harness>-<id>` (dwa logowania nie dzielą katalogu).
  - Codex: każda instancja ma własny `codex app-server`: `<binary> app-server … <launch_args>`, `CODEX_HOME` = jej katalog. Wątki instancji z własnym katalogiem żyją w nim (jawna zmiana katalogu instancji z wątkami = ich sesje zostają w starym). Odczyt podczas rekoncyliacji i ograniczenia kompresji opisuje [adapter Codexa](codex-adapter.md#kompresja-historii-na-dysku).
  - Claude: per zapytanie `pathToClaudeCodeExecutable`, `CLAUDE_CONFIG_DIR` w `env` i `extraArgs` (z `--flag wartość`); pomocnicze funkcje SDK (`forkSession`, `getSessionMessages`) czytają katalog z procesu, więc wywołania idą po kolei z ustawionym `CLAUDE_CONFIG_DIR` katalogu instancji.
- **Ochrona loginu Claude/Codex:** prywatny shadow home nie może wskazywać katalogu źródła logowania ani rzeczywistego domu CLI urządzenia, także przez dowiązania, przy własnym źródle loginu, wyłączonym logowaniu urządzenia lub własnym loginie. Błąd systemu plików wyłącza tylko daną instancję. Przygotowanie runtime'u sprawdza ścieżki ponownie; istniejący własny plik loginu nie jest usuwany ani zastępowany. Tryb współdzielonych sesji Claude wybiera osobny katalog sesji i nigdy nie przekazuje go do przygotowania prywatnego home.
  Niestandardowe źródło logowania nie wyłącza ochrony rzeczywistego domu CLI urządzenia.
  Błąd kanonizacji ścieżki oznacza niedostępność sprawdzanej instancji i nie przerywa
  zastosowania konfiguracji pozostałych instancji. Hardlink loginu jest zarządzany
  tylko wtedy, gdy jego urządzenie i i-węzeł odpowiadają znanemu plikowi logowania.
  Hardlink do innego pliku pozostaje chroniony jak własny login.
- **Raport per instancja** (`ConfigApplied.profiles`): `version` (wersja jej pliku wykonywalnego albo dostawcy), `auth` i `authenticated`: endpoint — „endpoint key”; native — login w katalogu (Codex `auth.json`: „ChatGPT” albo „OpenAI API key”, czytany tylko kształt; Claude `.credentials.json`: „Claude account”; na macOS Claude trzyma login w pęku kluczy: nieznane), albo klucz w zmiennych (`ANTHROPIC_API_KEY` itd.). W trybie Codexa **Use CLI home** brak pliku `auth.json` pozwala CLI sprawdzić także login z systemowego magazynu poświadczeń. Native bez logowania, brak CLI albo plik wykonywalny, który się nie uruchamia, robią instancję niedostępną z powodem (`not signed in`, `no Codex login on this device`, `… not found or not runnable`) — bez wpisu w `issues`.
- `InstanceOnWorker.kind` to rodzaj połączenia z tego raportu, także dla wbudowanej instancji `native`
  używającej proxy. Pełny status trafia również do `Worker.provider_instances.status` w overview,
  więc połączone komputery pokazują raport domu z jego nadpisaniami i czasem sprawdzenia.
- **`ProbeProviders`** (UI: Refresh): worker stosuje bieżącą konfigurację jeszcze raz (sprawdza wersje i logowania), wysyła `ConfigApplied` z tą samą wersją i katalog modeli, potem odpowiada. Capability `probe_providers`.

### Ustawienia CLI zapisane w Canopy

W web/desktop ustawienia CLI są w **Settings → Providers**, po wybraniu instancji w zakładce **Configuration**. Format zależy od instancji.
Claude używa JSON w formacie `settings.json`. Codex i Grok używają TOML
w formacie `config.toml`. Zakres **All workers** ustawia wspólne wartości dla workerów
korzystających z wybranej instancji, także przyszłych. Po wybraniu workera
podgląd pokazuje wspólny tekst, a edytor zawiera wyłącznie jego nadpisania.
Worker zastępuje tylko obecne klucze, w tym wartości `false`.
W Groku nadpisanie dotyczy poszczególnych kluczy wewnątrz tabel TOML.
Wyczyszczenie edytora workera przywraca dziedziczenie wszystkich kluczy.

Gateway przechowuje tekst obu zakresów z formatowaniem i komentarzami TOML.
Wspólny tekst synchronizuje istniejący mechanizm konfiguracji połączonych
komputerów, a nadpisanie zapisuje gateway domu workera. Każdy zakres podlega
walidacji składni, kluczy i typów oraz limitowi 16 KiB. Logowanie, sekrety,
uprawnienia i podłączone narzędzia mają własne ustawienia Canopy.
Sekrety zmiennych środowiskowych należy zapisywać w sekcji **Environment**.

Web i desktop kolorują JSON i TOML w edytorze. Mobile koloruje je w lokalnym
podglądzie otwieranym przez **Preview syntax**. Klient sprawdza JSON Claude według
tych samych reguł co gateway po krótkiej przerwie w pisaniu oraz sprawdza
aktualny tekst przy próbie zapisu. Błąd blokuje zapis i pojawia się przy
edytorze. Pusty tekst nadal usuwa ustawienia danego zakresu. Pisanie nie
wysyła żądań walidacji. Gateway nadal sprawdza JSON i TOML przy zapisie.

| Format | Obsługiwane pola |
|---|---|
| Claude JSON | `language` (tekst), `effortLevel` (`low`, `medium`, `high`, `xhigh`), `autoCompactWindow` (liczba całkowita dodatnia), `attribution` (wartość logiczna lub obiekt z tekstami `commit` i `pr` oraz logicznym `sessionUrl`), pola logiczne `alwaysThinkingEnabled`, `autoCompactEnabled`, `includeCoAuthoredBy`, `includeGitInstructions`, `respectGitignore`, `showThinkingSummaries` |
| Codex TOML | `model_reasoning_effort` (`none`, `minimal`, `low`, `medium`, `high`, `xhigh`), `model_reasoning_summary` (`auto`, `concise`, `detailed`, `none`), `model_verbosity` (`low`, `medium`, `high`), `model_context_window` i `model_auto_compact_token_limit` (liczby całkowite dodatnie) |
| Grok TOML | `models.default_reasoning_effort` (`none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`), `models.max_completion_tokens` (liczba całkowita dodatnia), `session.auto_compact_threshold_percent` (liczba całkowita od 0 do 100) |

Claude przekazuje ustawienia do SDK przy otwarciu procesu zapytania. Codex
przekazuje je przy starcie app-servera danej instancji i wymienia go po
zakończeniu aktywnej pracy. Grok czyta je z prywatnego `config.toml` procesu
ACP. Jawny wybór wysiłku dla tury ma pierwszeństwo
przed domyślną wartością instancji, z zachowaniem natywnego pierwszeństwa
`CLAUDE_CODE_EFFORT_LEVEL`. Pliki CLI na komputerze, katalogi sesji i dane
logowania zachowują dotychczasowe położenie i zawartość.
Szczegóły negocjacji opisuje [protokół](protocol.md#ustawienia-cli-instancji).

### Katalog CLI dla wątków Codexa

Wbudowana instancja `codex/native` z połączeniem **Device login** domyślnie
używa trybu **Use CLI home**. Po aktualizacji workera wcześniejsza konfiguracja
bez zapisanego wyboru również używa loginu i ustawień terminala. Katalog określa
`home_path`, następnie zmienna `CODEX_HOME` procesu workera lub `~/.codex`.
Ten tryb działa bez uprawnienia do tworzenia dowiązań.

Pozostałe instancje Codexa domyślnie używają **Isolated**. W tym trybie prywatny
katalog workera może korzystać z dowiązania do plikowego loginu terminala.
Wybór na workerze ma pierwszeństwo przed wyborem w definicji instancji,
a oba przed wartością domyślną. Proxy, własny login instancji i wyłączenie
logowania urządzenia zachowują prywatny katalog. Worker bez capability
`codex_cli_home_v1` stosuje swój dotychczasowy domyślny tryb. Jawny wybór
**Use CLI home** dla aktywnego logowania urządzenia wymaga aktualizacji takiego workera.
Szczegóły historii, importu i generatora tytułów opisuje [adapter Codexa](codex-adapter.md#korzystanie-z-katalogu-cli).

Bot ma prywatny katalog rozmowy w obu trybach. Dla **Device login** i **Own login**
pracuje z kluczem API albo tokenem dostępu ChatGPT pobranym z krótkotrwałego
app-servera uruchomionego z konfiguracją wybranej instancji. Worker odmawia
przekazania loginu, jeśli efektywne adresy docelowe instancji i bota się różnią
lub konfiguracja zawiera nieobsługiwane wymagania zarządzane. W trybie
**Isolated** z logowaniem urządzenia źródłowy app-server nadal korzysta z dowiązań.
Przy **Use CLI home** bot może użyć obsługiwanego loginu CLI bez tworzenia
dowiązań. Proxy korzysta z klucza endpointu. [Logowanie harnessów](bots-harness.md#logowanie-harnessów).

### Konfiguracja użytkownika Claude

`ProviderProfileConfig.user_configuration` określa tryb i niezależne wybory
instrukcji, skilli oraz hooków. Brak wiadomości i `UNSPECIFIED` zachowują izolację.
Gateway zapisuje pełną politykę w `runtime.userConfiguration`; obecne nadpisanie
workera zastępuje ją w całości, również wartościami `false`. Grok i Antigravity obsługują wyłącznie izolację.

Worker ogłasza `claude_user_configuration_v1`. Bez tej capability gateway
wyłącza w przesyłanej konfiguracji tylko aktywne profile `LOCAL`/`SHARED`,
a ich raport pokazuje komunikat o wymaganej aktualizacji workera. Zapisana
polityka i pozostałe profile nie zmieniają się; po aktualizacji workera
negocjacja ponownie wysyła właściwą konfigurację.

| Tryb | Konfiguracja | Nowe sesje | Pliki zarządzane przez Canopy |
|---|---|---|---|
| `ISOLATED` | Dotychczasowa izolowana konfiguracja | Prywatny home | Prywatny home |
| `LOCAL` | Oczyszczone preferencje ze źródła użytkownika | Prywatny home | Prywatny home |
| `SHARED` | Te same oczyszczone preferencje i opcje co `LOCAL` | Katalog źródłowy użytkownika | Prywatny home |

`source_path` jest niezależne od `home_path` źródła logowania. Puste oznacza
dom CLI Claude uchwycony przy starcie workera. Ścieżki bezwzględne, `~`, `~/…`
i `~\…` są obsługiwane; worker rozwija tyldę względem własnego katalogu domowego.
Gateway zachowuje zapis literalny. Ścieżki względne oraz `~innyużytkownik` są odrzucane.
Katalog źródłowy zostaje lokalny przy synchronizacji definicji między komputerami.

`LOCAL` i `SHARED` nie włączają natywnego źródła ustawień `user`: SDK nadal
czyta źródła `project` i `local`, a Canopy przekazuje dozwolone preferencje
z wybranego źródła. Własne MCP, środowisko, logowanie i uprawnienia użytkownika
nie nadpisują konfiguracji Canopy. Instrukcje, skille i hooki są osobnymi
opcjami. Włączenie hooków dopuszcza także definicje `PreToolUse` i `PermissionRequest`.
`PreToolUse` może zatwierdzić narzędzie bez pytania w Canopy; obecny CLI w trybie SDK
nie uruchamia `PermissionRequest`, ale ta definicja nie blokuje tury.
Szczegóły oczyszczania i pierwszeństwa: [claude-adapter.md](claude-adapter.md).

Tryb `SHARED` zmienia rzeczywisty `CLAUDE_CONFIG_DIR` sesji; katalog źródłowy
nie jest przygotowywany ani czyszczony jak prywatny home. Prywatny katalog
platformy nadal obsługuje zarządzane dodatki i przygotowanie logowania.
`CLAUDE_SECURESTORAGE_CONFIG_DIR` wybiera login niezależnie: źródło logowania
urządzenia lub prywatny home dla `own_login`. Zmiana konfiguracji nie zmienia konta.
Istniejące wątki i importy zachowują utrwalony katalog sesji; brak takiego katalogu
nie powoduje odtworzenia pustego magazynu historii.

`ConfigApplied.profiles` raportuje efektywne `login_home_path`,
`configuration_home_path`, `session_home_path` i `private_home_path`.
Ścieżki są danymi właściciela; raport nie zawiera zawartości ustawień ani loginu.

W `home_path` Claude worker rozwija `~`, `~/…` i `~\…` tak jak w `source_path`.
Zapisany profil zachowuje wartość wpisaną przez właściciela. Oba pola mogą
wskazywać ten sam katalog CLI, np. `~/.claude_2`. W trybie `LOCAL` sesje
nadal trafiają do prywatnego katalogu Canopy. Przy pustym `home_path` i włączonym
logowaniu urządzenia worker sprawdza domyślny magazyn CLI, z uwzględnieniem
`CLAUDE_SECURESTORAGE_CONFIG_DIR` z chwili startu workera.

### Środowisko agentów

Worker dopisuje wspólną instrukcję proponowanych odpowiedzi do instrukcji wątków
(`providers/thread-instructions.ts`). Agent może zakończyć odpowiedź 1–3 opcjonalnymi,
przydatnymi następnymi zadaniami, tylko gdy pomagają wybrać konkretny kolejny krok;
nie dodaje ich rutynowo. Każda propozycja to osobny akapit najwyższego poziomu
`[Create the PR](canopy:reply)`, poza kodem, cytatami i listami. Pełna etykieta linku
jest dokładną wiadomością użytkownika wysyłaną po kliknięciu i używa języka rozmowy.
Etykieta ma do 500 znaków zwykłego tekstu, bez formatowania i nowych linii;
nie zaczyna się od `!` ani `/goal`, a nawiasy kwadratowe i backslash wymagają escape.
Propozycje nie zastępują wykonania pracy już zleconej ani nie tworzą wymogu zgody;
nie trafiają do komentarzy w toku ani raportów dziecka do rodzica. UI wygasza cały
zestaw po wybraniu jednej propozycji lub wysłaniu dowolnej nowej wiadomości użytkownika.

Claude dostaje tę instrukcję w `systemPrompt.append`, obok instrukcji wątku i
zarządzanego bloku biblioteki, przy każdym otwarciu `query`, także z `resume`.
`snapshot: false` pozwala zastosować bieżący append również w istniejącej sesji;
domyślny snapshot SDK zachowywałby stary prompt do kompakcji. Zmiana instrukcji
może przez to unieważnić prefiks cache promptu i wcześniejsze extended thinking.
Proces utrzymywany przez zadania w tle zachowuje prompt do ponownego otwarcia.
Codex dostaje ją jako `developerInstructions` przy `thread/start`, `thread/fork`
i zimnym `thread/resume`, także gdy brak rolloutu wymusza odtworzenie pustej sesji.
Ponieważ resume zachowuje wcześniejsze wiadomości developer w historii modelu,
worker po zimnym wznowieniu, forku i odtworzeniu historii przy cofaniu dopisuje
aktualne instrukcje przez `thread/inject_items`
jako wiadomość developer, bez inferencji i bez zastępowania historii.
Już załadowana sesja zachowuje instrukcje do ponownego załadowania. Grok dodaje
instrukcje do prefiksu tekstowego każdego `session/prompt`, również po `session/load`;
ACP nie dostaje osobnego system promptu. Aktualizacja workera odtwarza procesy
harnessów i wznawia istniejące sesje z bieżącą instrukcją, zachowując historię.
Składnia nie wymaga nowego narzędzia ani odświeżenia utrwalonego katalogu narzędzi
starych sesji Codexa. Ten blok dotyczy wątków; boty i generowanie tytułów mają
oddzielne ścieżki instrukcji.

Settings → Agent environment przechowuje w DB wersjonowane dokumenty, skille, pluginy i tagi;
to osobny oczekiwany stan z capability `agent_environment_v1`, nie pole konfiguracji
CLI ani zmienna procesu. Instrukcje trafiają do domyślnych izolowanych domów i
każdego domu instancji wyznaczonego przez `instanceShadowHome`, opcjonalnie również
do domu CLI urządzenia. Zmiana konfiguracji instancji uruchamia ponowne uzgodnienie.
Claude dopisuje tylko zarządzany blok do system promptu, zachowując
`settingSources: ["project", "local"]`. Codex czyta `AGENTS.md` z faktycznego
`CODEX_HOME`. Lokalne teksty poza blokiem pozostają na urządzeniu; dla platformowego
Claude nie są częścią dopisanego promptu. Zmiany dotyczą nowych sesji.
Ponieważ `settingSources` nie blokuje automatycznego odczytu pamięci Claude,
wątki przekazują dodatkowo `claudeMdExcludes`: globalne instrukcje i pliki powyżej
repozytorium/worktree (scratch: powyżej cwd) są wykluczone. `HOME` Claude pozostaje
bez zmian ze względu na logowanie. Wątki Codexa/Groka również zachowują HOME,
USERPROFILE i XDG, aby shell miał konfigurację git, SSH i narzędzi użytkownika.
W trybie izolowanym Codex wyłącza znalezione domowe `.agents/skills` przez natywne selektory `skills.config`
przy starcie app-servera (nowe skille wymagają restartu workera).
Grok wyłącza źródła zgodności i pamięć flagami, a domowe `.agents` przez `[skills] ignore`.
Izolowane `CODEX_HOME`/`GROK_HOME` odcinają globalne instrukcje tych CLI.
Codex scratch wyłącza szukanie korzenia projektu (`project_root_markers=[]`).
Grok scratch wymusza folder trust w prywatnym GROK_HOME bez zaufanych projektów,
żeby nie ładować reguł nadrzędnego repozytorium obejmującego data dir.
Codex korzysta z magazynu logowania wybranego przez tryb instancji, a Grok z jawnego `GROK_AUTH_PATH`.
Prywatne HOME pozostaje dla botów bez shella.
Skille negocjują osobną capability `agent_skills_v1`. Claude ładuje zarządzane
`<actual home>/canopy-environment/skills` jako jawny lokalny plugin bez włączania
user settings. Codex platformowy czyta `<actual CODEX_HOME>/skills`; osobny cel CLI
urządzenia to `~/.agents/skills`, którego nie izoluje zmiana `CODEX_HOME`.
Grok łączy disposable process home z trwałym `<actual home>/skills`. Manifest
własności w `data_dir` pozwala usuwać tylko pliki Canopy; lokalne zmiany wymagają
rozstrzygnięcia driftu. Nie instalujemy zależności ani nie uruchamiamy skryptów.
Pluginy Claude/Codex negocjują `agent_plugins_v1`. Worker zapisuje zatwierdzone
bundle do `plugins/cache/canopy-<uuid>-<harness>/<name>/<version>` w tych samych
rzeczywistych domach. Zarządza wyłącznie własnymi namespace w Claude settings
i registry v2 oraz blokiem pluginów/marketplace w Codex `config.toml`.
Claude używa `local`, a Codex wersji z preferowanego manifestu (lub `local`, jeśli
pole nie istnieje), żeby natywne odświeżenie nie przenosiło katalogu poza receipt.
Nie włącza prywatnych user settings w SDK Claude. Drift plików/aktywacji blokuje
nowe sesje; zgoda i commit są audytowane w gateway. Usunięcie przypisania usuwa
własny kod/aktywację, zachowuje lokalne dodatki. Działający Codex app-server może
wymagać restartu workera z UI po zakończeniu tur, aby odrzucić wcześniejszy cache.
Patrz [agent-environment.md](agent-environment.md#marketplace-i-pluginy--protokół-etapu-4).

### 9.5. Logowanie z aplikacji

`StartProviderLogin` uruchamia krótkotrwały `codex app-server` dla instancji
`native`. Przy `own_login` i capability `codex_device_login` ustawia `CODEX_HOME`
na katalog tej instancji. Przy logowaniu urządzenia i capability
`codex_device_login_linked` ustawia go na dom CLI, tak jak `codex login` w terminalu.
Proces logowania korzysta z tego katalogu bez zarządzanych pluginów. Metoda
`account/login/start` z `chatgptDeviceCode` zwraca adres i jednorazowy kod. UI
pokazuje kod i link „Continue with ChatGPT”, a użytkownik potwierdza w przeglądarce.
Codex zapisuje poświadczenia w wybranym magazynie, a worker po
`account/login/completed` (najwyżej 15 min) wysyła nowy `ConfigApplied`
(„Authenticated · ChatGPT”). Proces wątków instancji startuje ponownie, gdy jest
bezczynny, aby użyć nowego loginu. „Sign in” pod błędem tury najpierw wskazuje
komputer, na którym zmieni się login. [Login odrzucony w turze](provider-accounts.md#login-odrzucony-w-turze).

Logowanie zastępuje login CLI na komputerze workera, więc `StartProviderLogin` wymaga ścisłej własności: `workers.owner_user_id` równe wołającemu. Worker platformowy (`owner_user_id IS NULL`), widoczny dla wielu właścicieli w `ListWorkers`, jest odrzucany. Metody nie ma w `SERVED` ani `WORKER_SETTINGS` (remote-policy): połączony komputer jej nie wywoła, a dom odrzuca ją także przy bezpośrednim wywołaniu przez link. Jedno logowanie na instancję naraz: gateway łączy równoczesne starty tego samego właściciela i celu, worker zwraca kod trwającego logowania zamiast uruchamiać drugi proces. Wynik ostatniego logowania worker raportuje w `ProviderAccountStatus.login_id` i `login_outcome` (`pending`, `signed_in`, `failed`); `StartProviderLoginResponse.login_id` wskazuje, na które logowanie czeka klient, więc kod znika dopiero po jego zakończeniu lub błędzie, a nie po dowolnym nowym odczycie konta. Claude Code nie ma logowania w API SDK: instancja Claude używa logowania urządzenia (`claude login` w swoim katalogu CLI), klucza w zmiennych albo endpointu.

Pomoc **Sign in** w stanie konta korzysta z `ProviderAccountStatus.login_dir` i `login_executable`,
wyznaczonych przez workera z efektywnej konfiguracji instancji i jego nadpisań. Dla własnego logowania
to faktyczny izolowany dom. Dla logowania urządzenia jest to źródłowy dom CLI.
Polecenie ustawia `CLAUDE_CONFIG_DIR`, `CODEX_HOME` lub `GROK_HOME` i cytuje ścieżki
dla systemu workera (Windows: PowerShell). Nie wykonuje polecenia ani nie przenosi plików logowania.
Starszy worker bez tych pól wymaga odświeżenia/aktualizacji zamiast niepoprawnego polecenia bez katalogu.
Odzyskanie po dawnym nadpisaniu przy linkowaniu: [linked-computers.md](linked-computers.md#odzyskanie-konfiguracji-po-nadpisaniu-przy-linkowaniu).

### 9.6. Migracja z profili per worker (`0018`)

Każdy profil każdego workera staje się instancją każdego dostawcy, którego obsługiwał, **z tym samym id** (wątki dalej się rozwiązują). Pierwszy worker (po id) definiuje instancję; późniejszy worker z innym adresem, kluczem albo zmiennymi dostaje je jako swoje nadpisania; profil o tym samym id, ale innym rodzaju połączenia, dostaje instancję `<id>-<n>`, a wątki tego workera przechodzą na nią. `disabled` → wyłączona na tym workerze. Wybór modeli (`provider_model_selections`) → `hidden_models` / `shown_models` instancji (najnowszy), ulubione z ustawień użytkownika → `favorites`; tabela `provider_model_selections` jest usunięta. Na żywym stosie: `cliproxyapi` (oba dostawcy, CLI) i niejawne `native` → `claude/cliproxyapi`, `codex/cliproxyapi`, `claude/native`, `codex/native`; gateway po starcie zapisuje workerowi nową wersję z profilami per dostawca (test: `packages/db/test/global-providers.test.ts`).
