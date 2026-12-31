# Wdrożenie

Status (2026-12-20, kod źródłowy). Operator gatewaya z SQLite może sprawdzić zajętość
bazy przez `storage inspect --summary` bez skanowania tabel i indeksów.
[Dostępność w wydaniach](release.md)

Status (2026-12-27, kod źródłowy). Standardowy gateway, także w Compose, zawiera sterowniki wszystkich [pul z kreatora](worker-pools.md). Dla [automatycznych VM EC2 i Hetznera](worker-pool-cloud.md) zapewnij wyjście HTTPS i SSH z tego samego publicznego IPv4. Nie trzeba publikować portu gatewaya ani montować gniazda Dockera. Zachowaj programy i stan operatora dla istniejących pul, które z nich korzystają. Plik `CANOPY_WORKER_POOLS` pozostaje opcjonalny. [Przygotowanie Dockera i Boat](worker-pool-drivers.md) · [Adaptery zewnętrzne](worker-pool-templates.md)

Serwer Canopy uruchamia gateway z bazą danych i webem (BFF i SPA). Workery działają na maszynach,
które uruchamiają agentów. Od stable v0.4.0 gateway zawiera również web. Ten dokument opisuje kod na `dev`; poniższe instrukcje
pobierania domyślnie wybierają stable. Wersje i kanały: [release.md](release.md). Wszystko pochodzi z
`ghcr.io/itsoltech/canopy-*` albo z GitHub Releases `itsoltech/canopy`.

Status (2026-12-12, kod źródłowy). Obraz kontenera workera zawiera FFmpeg i ffprobe do [odczytu nagrań](agent-bus.md#odczyt-nagrań). Przy instalacji poza kontenerem dostarcza je administrator maszyny workera.

Status (2026-12-03, kod źródłowy). Gateway zapisuje w logu awarie zadań w tle, m.in. odświeżania
kont, publikacji zmian wątków i sprzątania po transferach. Wpis zawiera stały opis operacji oraz kod RPC,
jeżeli jest znany. Przy powtarzającej się awarii tej samej operacji kolejny wpis pojawia się najwcześniej
po minucie i podaje liczbę pominiętych powtórzeń.

Status gałęzi rozwojowej (2026-12-03). Opcjonalny serwer MCP gatewaya z SQLite słucha na
osobnym porcie. Gateway może skonfigurować HTTPS przez Tailscale Serve. Klienci
spoza tailnetu potrzebują osiągalnego proxy HTTPS.
[Konfiguracja proxy i Compose](external-mcp.md#nasłuch-i-wdrożenie)

Aktualizacja (2026-12-03). Bez `CANOPY_HOST` port procesu gatewaya słucha tylko na `127.0.0.1`
(wcześniej `0.0.0.0`). Obraz, compose, desktop i przykładowy `gateway.env` ustawiają tę zmienną jawnie.
Port procesu odrzuca zbyt duże wiadomości przed uwierzytelnieniem i przyjmuje wyłącznie token usługi BFF.
[Port procesu](#port-procesu-gatewaya-canopy_host)

Status (2026-12-31, kod źródłowy). Wszystkie sposoby wdrożenia używają SQLite. Compose nie zawiera już
usług `postgres` i `migrate`. Instalator i gateway odmawiają uruchomienia na nieprzeniesionej bazie
PostgreSQL i pozostawiają jej dane bez zmian. Taką instalację najpierw
[przenieś wydaniem 0.14.0](migracja-sqlite.md#aktualizacja-instalacji-z-postgresql).
[SQLite w Compose i systemd](#sqlite-w-compose-i-systemd) · [Instalacja bez Dockera](#gateway-z-wbudowanym-web-jedna-binarka)

Aktualizacja (2026-11-30). Na Windows gateway ponawia zmianę nazwy katalogu z rozpakowanym webem,
jeśli system chwilowo blokuje tę operację. Po wyczerpaniu prób zgłasza ostatni błąd zmiany nazwy.
Błąd usuwania katalogu tymczasowego zapisuje osobno w logu.

Aktualizacja (2026-11-24): web/desktop udostępnia ustawienia relaya mobilnych powiadomień w zakładce **Push relay**.

Status (2026-11-24): pipeline wydań buduje gateway i worker dla Maców z Intelem (`darwin-x64`).

Status (2026-11-22): relay mobilnych powiadomień może wydawać poświadczenia
po App Attest lub Play Integrity. Obsługuje ich odwołanie i ogranicza odnawianie
do 90 dni od ostatniej atestacji. Gateway zachowuje obsługę własnych relayów.
Od 2026-11-23 relay Canopy lub własny relay można wybrać w panelu webowym serwera
lub ze sparowanego Desktopu.
Workflow Release publikuje osobny obraz relaya w GHCR.
Operacyjne CLI `migration` obsługuje przeniesienie bazy gatewaya oraz podgląd
Linked Computers.
Gateway i worker są budowane na Bun 1.4.5. Compose izoluje
sieć workera od panelu właściciela, a samodzielny web domyślnie słucha na loopbacku
i sprawdza nagłówek Host. Kod zawiera operacyjne CLI `storage inspect` i jawny
reclaim offline przez `VACUUM`. Dostępność w nightly/beta/stable wynika
z wersji binarki. Polecenia `storage` działają poza migracją i usługami aplikacji.
Migracja `0184` automatycznie zachowuje podglądy obrazów w historii każdego użytkownika, również przy odłączonych workerach.
Od 2026-11-19 w kodzie jednorazowy token enrollmentu jest podawany przez stdin.
Binarny updater na kanale `nightly` wybiera wyłącznie wydania nightly.
Binaria i obrazy Docker mają wykazy [licencji zależności](release.md#licencje-zależności).

Gateway uruchomiony jako serwer (Docker lub samodzielna binarka) ma rolę `server`.
**Linked computers jest dostępne wyłącznie między aplikacjami Canopy Desktop w trybie
lokalnym**; łączenie serwerów nie jest wspierane. Serwer nie uruchamia linkowania,
discovery/mDNS, luster, wspólnej konfiguracji, przenoszenia ani relay. Web i desktop
remote połączone z serwerem nie pokazują tych funkcji. Istniejące rekordy partnerów
pozostają w bazie ze stanem `inactive`, bez połączeń i synchronizacji; nic nie jest usuwane.
Telefony, sparowane klienty desktopowe i workery korzystają dalej z Network access.
Relay powiadomień to oddzielna usługa, dostępna niezależnie od roli gatewaya.

Każdy komputer wykonujący zadania agentów musi mieć osobno zainstalowane
**Claude Code (`claude`), Codex (`codex`) lub Grok (`grok`)** dla używanego providera.
Desktop, binarki workera i obrazy Docker nie zawierają ani nie pobierają tych CLI.
Zapewnij PATH procesu usługi albo własną ścieżkę w konfiguracji instancji, oraz
login/klucz właściwego konta. Claude SDK zawsze dostaje jawny plik wykonywalny;
brak instalacji raportuje jako „Claude Code is not installed on this computer”.
W kontenerze CLI musi być dostępne wewnątrz kontenera, nie tylko na hoście.

Desktop Local przechowuje bazę w pliku SQLite swojego profilu. Tryb remote korzysta z bazy serwera.

## Wybór kanału

| Kanał | Obraz | Binaria | Dla kogo |
| --- | --- | --- | --- |
| `stable` (`latest`) | `canopy-gateway:stable` | najwyższe stable | stabilne wydania main |
| `beta` | `canopy-gateway:beta` | najwyższe stable/beta | testowanie wybranego nightly, branch next |
| `nightly` | `canopy-gateway:nightly` | najwyższe nightly | nowe funkcje z dev |
| `v1` | `canopy-gateway:v1` | najwyższe `v1.*.*` | produkcja z automatycznymi poprawkami i nowymi funkcjami 1.x |
| `v1.2` | `canopy-gateway:v1.2` | najwyższe `v1.2.*` | tylko poprawki |
| `v1.2.3` | `canopy-gateway:v1.2.3` | `v1.2.3` | zamrożona wersja |

Gateway, web i workery powinny być w tej samej wersji (jedna wersja dla wszystkich aplikacji).
Wersję widać w Settings (dół nawigacji), w `GET /api/health`, w `--version` binarek i w logu startu.
`latest` jest aliasem stable, nie buildu main HEAD. Piny wybierają wyłącznie stable.
Binarny updater beta dopuszcza też stable według SemVer. Obrazy Docker beta i nightly
są aliasami ostatniego wydania własnego kanału. Aby przejść kontenerem na stable, zmień CANOPY_TAG.

Pliki wdrożenia muszą pochodzić z tej samej gałęzi co wybrany kanał obrazów:

| Kanał | Compose i `.env.example` | `CANOPY_TAG` | Web |
| --- | --- | --- | --- |
| stable | [`main/deploy`](https://github.com/itsoltech/canopy/tree/main/deploy) | `latest` lub `stable` | wbudowany w `canopy-gateway` |
| beta | [`next/deploy`](https://github.com/itsoltech/canopy/tree/next/deploy) | `beta` | wbudowany w `canopy-gateway` |
| nightly | [`dev/deploy`](https://github.com/itsoltech/canopy/tree/dev/deploy) | `nightly` | wbudowany w `canopy-gateway` |
| konkretne wydanie | ten sam tag wydania | ten sam tag | zgodnie z plikami tego wydania |

Przy aktualizacji wydania z osobnym webem pobierz także plik Compose z wybranego wydania.

## Docker Compose (jeden host)

Instalację workerów z kreatora (skrypt, Docker, ręcznie i SSH) opisuje
[worker-config.md](worker-config.md#dodanie-maszyny-z-ui). Skrypt pod
`/install/worker.sh` jest publiczny; routes `/install/worker/<os>/<arch>` i `?sha256=1`
streamują wyłącznie zweryfikowany worker uruchomionej wersji gatewaya. Reverse proxy musi
udostępniać `/install/*` z BFF i tolerować pobieranie dużych plików. Nie cache'uj odpowiedzi
pomiędzy wersjami gatewaya. Skrypt wymaga curl i sha256sum/shasum, instaluje binarkę
w `~/.local/share/canopy/bin`, config `0600` w `~/.config/canopy/worker.json`.
`--no-service` pozwala uruchomić go bez systemd/launchd; istniejący config zostaje zachowany
przy reinstalacji, a jego zastąpienie wymaga `--force` i nowego tokenu. Kontenery nadal
aktualizuje się przez zmianę obrazu i odtworzenie.
„Update all” pomija gateway i workery zarządzane przez obraz. Ich dostępne wersje
pozostają widoczne ze stanem „Managed externally” i instrukcją ręcznej aktualizacji.

SSH inicjuje **gateway**, nie przeglądarka. Ogranicz jego ruch wychodzący do hostów,
którymi użytkownik może zarządzać. Klucz prywatny Ed25519 per właściciel jest szyfrowany
`CANOPY_SECRETS_KEY`; backup DB musi zachować również ten klucz. Publiczny klucz dodaj do
`authorized_keys` docelowego użytkownika. Pierwszy fingerprint wymaga niezależnego
sprawdzenia i potwierdzenia; mismatch blokuje dalsze połączenia. Gateway nie przyjmuje
dowolnego polecenia SSH, tylko ustalony installer. Sesja systemd użytkownika/linger lub
zalogowana sesja GUI macOS muszą istnieć przed automatycznym startem usługi.
Cel SSH pobiera worker z GitHub Releases przez HTTPS; gateway dostarcza SHA-256 przez
szyfrowane stdin. Nie trzeba wystawiać web BFF desktopu. Włącz Network access albo ustaw
osiągalny „Gateway address for workers” przed instalacją; enrollment zachowuje pin TLS.
Worker akceptuje zdalny HTTP tylko wtedy, gdy operator zabezpieczył trasę i wskazał jej dokładny origin
w `CANOPY_WORKER_TRUSTED_HTTP_ORIGIN` przy rejestracji albo w `trusted_http_origin` istniejącego workera.
Przy instalacji przez SSH najprościej użyć przypiętego adresu HTTPS z Network access.

Weryfikacja instalatora na Linux x64 (osobna baza SQLite i sshd, wolne porty;
komendy z głównego katalogu repozytorium):

```sh
shellcheck scripts/install-worker.sh
bun scripts/build-binaries.ts --target linux-x64 --app worker
docker build -t canopy-worker-install-sshd:test tests/integration/fixtures/worker-install-sshd
mkdir -p .tmp/worker-install-tests
TMPDIR="$PWD/.tmp/worker-install-tests" CANOPY_INSTALL_BINARY_TEST=1 CANOPY_SSH_CONTAINER_TEST=1 \
  bun test tests/integration/worker-install.test.ts tests/integration/worker-ssh.test.ts
```

Test używa prawdziwej binarki, gRPC i OpenSSH; sprawdza hash, prywatny config,
ponowną instalację, błąd autoryzacji, potwierdzenie i mismatch klucza hosta oraz
połączenie workera. W kontenerze fixture `curl` dostarcza lokalną binarkę dla
jednego testowego URL-a wydania i sprawdza flagi HTTPS. Instalator nadal liczy
SHA-256 pobranych bajtów przed uruchomieniem. Zamiast systemd użytkownika
`fixtures/worker-install-sshd/systemctl` zapisuje wywołania i startuje prawdziwy worker,
a test sprawdza unit (`Restart=always`, PATH) i aktywację. To dry-run menedżera usługi,
nie test prawdziwego systemd/launchd; te wymagają sesji właściwego systemu.

Na Linuksie instalator wymaga Pythona 3.8 lub nowszego i Docker Compose z obsługą tagu `!override` (2.24.4 lub nowszy). Pliki wdrożenia pobierz z tej samej rewizji zawierającej instalator. W `.env` wybierz kanał obrazu przez `CANOPY_TAG`, domyślnie `latest` pobiera stable. Można też wskazać dokładny tag. Obraz musi obsługiwać SQLite, czyli pochodzić z wydania 0.13.0 lub nowszego (w nightly od `0.13.0-nightly.10`). Dla archiwalnych rewizji plików wdrożenia sprzed dodania `canopy-server` obowiązuje instrukcja z ich tagu.

```sh
mkdir canopy && cd canopy
CANOPY_REF=dev       # albo tag plików wdrożenia zawierający canopy-server
base="https://raw.githubusercontent.com/itsoltech/canopy/$CANOPY_REF/deploy"
curl -fLO "$base/docker-compose.yml"
curl -fLO "$base/canopy-server"
chmod +x canopy-server
umask 077
curl -fL -o .env "$base/.env.example"
# Uzupełnij CANOPY_UI_SERVICE_TOKEN i CANOPY_SECRETS_KEY. Wybierz CANOPY_TAG.
./canopy-server install
docker compose ps
```

W istniejącym katalogu wdrożenia zachowaj `.env`, nazwę projektu, wolumeny i własne pliki override. Pobierz `canopy-server` jak wyżej, a następnie uruchom `./canopy-server update`. Instalator najpierw szuka śladów PostgreSQL w konfiguracji, kontenerach i wolumenach projektu. Jeśli znajdzie nieprzeniesioną bazę, kończy pracę przed pobraniem obrazu i zostawia działające usługi bez zmian. [Przejście z PostgreSQL](migracja-sqlite.md#aktualizacja-instalacji-z-postgresql)

Bieżący `docker-compose.yml` zawiera usługi `gateway`, `worker-link` i `worker`. Jeśli własny plik override rozszerza dawne usługi `postgres` lub `migrate`, usuń z niego te sekcje przed aktualizacją. Compose potraktowałby je jako niepełne definicje nowych usług i odrzucił konfigurację.

Web pod `127.0.0.1:3000` działa jako właściciel, bez logowania użytkowników.
Udostępniaj go w prywatnej sieci z ograniczonym dostępem (np. ACL Tailscale) albo
przez proxy z uwierzytelnianiem. TLS szyfruje połączenie; nie ogranicza dostępu.
Dotyczy to osobnego i wbudowanego web.

**Przejście z osobnego obrazu `canopy-web` na wydanie z wbudowanym web.**
W tym wariancie obraz `canopy-gateway` serwuje web i nie używa osobnego obrazu `canopy-web`.
W istniejącym `docker-compose.yml`:

1. Usuń usługę `web`.
2. Przenieś jej port do usługi `gateway`: `- "${WEB_BIND:-127.0.0.1}:${WEB_PORT:-3000}:3000"`.
3. Przenieś do `gateway.environment` zmienne, które ustawiałeś dla web: `BODY_SIZE_LIMIT`, a także
   `PROTOCOL_HEADER`/`HOST_HEADER`, jeśli miały inne wartości niż `x-forwarded-proto`/`x-forwarded-host`
   (domyślne w gatewayu), oraz `ORIGIN`. `GATEWAY_URL` i `GATEWAY_SERVICE_TOKEN` nie są potrzebne.
4. Dodaj `CANOPY_WEB_ALLOWED_HOSTS` z publiczną nazwą reverse proxy (adresy IP i `localhost` działają bez tego).
5. Opcjonalnie wolumen `gateway-cache:/home/canopy/.cache/canopy` (stare chunki dla otwartych kart).
6. Przenieś z pliku wydania definicje sieci, przypisania usług i przekaźnik `worker-link` z profilu workera.
   Zachowaj dotychczasowe nazwy i zawartość wolumenów. Samo pobranie nowego obrazu nie zmienia sieci.
7. Uruchom `./canopy-server update`. Wdrożenie z workerem aktualizuj przez `COMPOSE_PROFILES=worker ./canopy-server update`. Po sprawdzeniu nowego gatewaya usuń dawny kontener osobnego webu.

Najprościej pobrać Compose i `.env.example` z gałęzi lub tagu wybranego wydania
z wbudowanym web (tabela powyżej), zachować własne sekrety i dopisać w `.env`
`CANOPY_WEB_ALLOWED_HOSTS`. Bez kroku 1–2 stary kontener `canopy-web` zostaje na ostatniej wydanej
wersji i rozjeżdża się z gatewayem. Gateway to zauważa: każdy web BFF wysyła swoją wersję
(nagłówek `canopy-web-version`; starsze nie wysyłają żadnej), więc przy web innej wersji gateway
loguje ostrzeżenie (najwyżej raz na godzinę na wersję), a przy gatewayu w Settings → App updates
pojawia się „A web app older than the gateway (…) is connected. Remove the separate web service: the
gateway serves the web now.” z odnośnikiem do tej sekcji — ten tekst pokazuje także stary web.
Web od tej wersji sam porównuje swoją wersję z gatewayem i pokazuje nieblokujący baner „This web app
is older than the gateway…” (albo „…newer…”), z „How to fix” i „Dismiss”. Desktop i web uruchomiony
ze źródeł (`0.0.0-dev`) go nie pokazują.

Wszystkie zmienne opisuje [`deploy/.env.example`](../deploy/.env.example). `CANOPY_SECRETS_KEY`
szyfruje klucze providerów i tokeny konektorów w bazie — zachowaj kopię; jego utrata oznacza
ponowne wpisanie sekretów. Opcjonalne `CANOPY_SECRETS_KEYS` i `CANOPY_SECRETS_ACTIVE_KEY_ID`
włączają rotację klucza sekretów projektu; kopia zapasowa musi objąć także te klucze.
[Koperta i rotacja klucza](secrets.md#koperta-i-rotacja-klucza)

Logowanie kont GitHub w Connectors → GitHub (mobile: Settings → GitHub) domyślnie używa oficjalnej aplikacji
**Canopy by IT SOL**. Opcjonalne, publiczne `CANOPY_GITHUB_APP_CLIENT_ID`
i `CANOPY_GITHUB_APP_SLUG` w środowisku gatewaya nadpisują te wartości dla forków.
Compose przekazuje je z `.env`; jawnie puste wartości wyłączają device flow i dają spokojny
stan braku konfiguracji. Nie istnieje client secret ani private key. Tokeny użytkowników i próby device flow
są szyfrowane tym samym `CANOPY_SECRETS_KEY`, wyłącznie w gatewayu konta.
Rejestrację aplikacji i zakres device flow opisuje [github.md](github.md#2-github-app-i-konta).

### SQLite w Compose i systemd

Do instalacji wystarczą obraz, token UI i klucz szyfrowania. Gateway przechowuje bazę w wolumenie `gateway-data`, zamontowanym w `/home/canopy/.local/share/canopy/database`. Kontener działa jako UID/GID 65532 i potrzebuje prawa zapisu do tego katalogu. `CANOPY_SQLITE_PATH` wskazuje plik `gateway.sqlite` w wolumenie.

`canopy-server` sprawdza etykietę obrazu i pobiera z niego dodatkową konfigurację Compose. Przed startem gatewaya uruchamia w tym obrazie `migrate --sqlite-status` bez dostępu do sieci. Potem zapisuje identyfikator bazy w `.canopy-sqlite-<projekt>/installation.json` i przypisuje go do kontenera gatewaya. Gateway porównuje identyfikator także przy bezpośrednim restarcie przez Dockera.

Instalator dodaje wybrany zestaw plików do `COMPOSE_FILE` w `.env`. Jeśli wdrożenie ma własny zestaw plików, umieść `COMPOSE_FILE` w projektowym `.env`. Po zapisaniu konfiguracji zwykły `docker compose up -d` korzysta z tej samej bazy. Polecenie `./canopy-server up` ponawia przerwaną instalację z lokalnym obrazem, a `./canopy-server update` aktualizuje obraz pod ruchomym tagiem.

Zachowaj katalog `.canopy-sqlite-<projekt>` przy aktualizacji plików wdrożenia. Po utracie tego katalogu, usunięciu wolumenu lub jego podmianie instalator zatrzymuje się przed startem gatewaya. Do kopii offline zatrzymaj gateway i zachowaj cały wolumen `gateway-data`, katalog instalacji oraz klucz szyfrowania.

Instalator odmawia aktualizacji, jeśli znajdzie ustawienia, kontener lub wolumen PostgreSQL, a projekt nie ma gotowej bazy SQLite. Po ukończonej migracji dawny wolumen może pozostać na hoście. Instalator go nie montuje i nie usuwa. Przy uruchomieniu samego `docker compose up` gateway wykrywa pozostawione `POSTGRES_PASSWORD` lub `CANOPY_DATABASE_URL`, odmawia utworzenia pustej bazy i podaje w logu przyczynę. Do kontenera trafia tylko znacznik obecności ustawienia, bez hasła i adresu.

Gateway aktualizuje schemat pliku przy starcie, także przy `CANOPY_MIGRATE=0`. Polecenie `migrate --sqlite-status` sprawdza tożsamość bazy bez zapisu.

Jeśli poprzedni proces pozostawił dziennik wycofania wymagający odtworzenia albo plik WAL bez indeksu `-shm`, polecenie statusu weryfikuje prywatną kopię. W takim przypadku w katalogu tymczasowym kontenera może być potrzebne miejsce na bazę i dziennik.

#### Zabezpieczenie bazy po migracji serwera

Ta sekcja dotyczy serwerów przeniesionych z PostgreSQL. Do czasu akceptacji otwarcie lub ponowne połączenie z serwerem wyświetla informację o przejściu na SQLite. Właściciel wybiera **Accept and continue**, aby wrócić do pracy. Gateway zapisuje potwierdzenie dla tej instalacji. Restart ani zmiana urządzenia nie wymagają ponownej akceptacji. Trwające zadania workerów i botów mogą być kontynuowane podczas oczekiwania na decyzję.

W Dockerze sprawdź, czy działający kontener i konfiguracja Compose wskazują ten sam trwały wolumen lub katalog hosta w miejscu pokazanym na ekranie. Instalator `./canopy-server update` konfiguruje to montowanie za Ciebie. Domyślne mapowanie dla usługi `gateway` to `gateway-data:/home/canopy/.local/share/canopy/database`. Przy własnej ścieżce SQLite użyj katalogu wyświetlonego przez gateway.

Jeśli jedyna kopia bazy znajduje się wewnątrz kontenera, jego odtworzenie może bezpowrotnie usunąć wątki, boty i pozostałe dane. Przy takim wdrożeniu:

1. Zatrzymaj gateway, pozostawiając kontener na miejscu. Skopiuj z niego cały katalog bazy razem z plikiem `.authority` i plikami dziennika SQLite. Zachowaj też klucz szyfrowania z konfiguracji wdrożenia.
2. Odtwórz kopię w trwałym wolumenie lub katalogu hosta. Sprawdź zawartość i prawa zapisu dla użytkownika gatewaya.
3. Zaktualizuj montowanie usługi `gateway` w Compose. Przed odtworzeniem kontenera sprawdź w wynikowej konfiguracji źródło wolumenu i ścieżkę docelową. Zachowaj kopię do sprawdzenia historii po uruchomieniu.

#### Binarka pod systemd

Gateway używa `$STATE_DIRECTORY/database/gateway.sqlite`. Dla unitu z tego dokumentu jest to `/var/lib/canopy/database/gateway.sqlite`. Bez `StateDirectory` wybiera `$XDG_DATA_HOME/canopy/database`, domyślnie `~/.local/share/canopy/database`. `CANOPY_SQLITE_PATH` wskazuje inną bezwzględną ścieżkę. Nowa instalacja tworzy bazę przy starcie z samym tokenem UI i kluczem szyfrowania.

Jeśli `CANOPY_DATABASE_URL` jest ustawione, a gotowej bazy SQLite brakuje, gateway odmawia startu. Usługę z danymi w PostgreSQL najpierw [przenieś wydaniem 0.14.0](migracja-sqlite.md#aktualizacja-instalacji-z-postgresql). Zrób to przed użyciem **Update gateway** do przejścia na nowsze wydanie.

Po ukończonej migracji usuń ze starego unitu zależność `Requires=postgresql.service` i kontrole portu PostgreSQL w `ExecStartPre`. Warunki uruchomienia pokazuje `systemctl cat canopy-gateway.service`. Gotowość bazy potwierdza `canopy-gateway migrate --sqlite-status` z konfiguracją usługi. Zachowaj pozostałe kroki startowe i przeładuj konfigurację systemd. Dopiero wtedy zatrzymaj dedykowany PostgreSQL.

### Sieć kontenera gatewaya

Boty działają w gatewayu, więc **kontener gatewaya musi sam dosięgnąć endpointów modeli** instancji
providerów (np. CLIProxyAPI). Endpoint dostępny tylko w prywatnej sieci hosta — typowo adres Tailscale
(`*.ts.net`, `100.x`) — bywa nieosiągalny z bridge'a Dockera (firewall hosta/Tailscale): bot kończy wtedy
turę komunikatem „couldn't reach the model provider”, a log gatewaya `bots: turn failed (Model endpoint
unreachable)`. Workery na hoście działają normalnie. Rozwiązanie: gateway (z web) w sieci hosta, nasłuchujący
tylko na loopbacku (`docker-compose.override.yml` obok `docker-compose.yml`):

```yaml
services:
  gateway:
    network_mode: host
    networks: !reset []
    ports: !reset []
    environment:
      CANOPY_HOST: 127.0.0.1
      CANOPY_PORT: "7443"
      # Bez publikacji portów to adres nasłuchu jest granicą: web tylko na loopbacku hosta.
      CANOPY_WEB_HOST: 127.0.0.1
      CANOPY_WEB_PORT: "3000"
```

Po przeniesieniu gatewaya do sieci hosta lokalny przekaźnik z profilu workera traci adres
`gateway-upstream`. Worker w kontenerze może wtedy korzystać z osiągalnego adresu Network access
z przypiętym TLS. Wbudowany web w tym wariancie pozostaje na loopbacku hosta.

### Dostęp sieciowy: telefony, klienty desktopowe i workery

Telefony, sparowane klienty desktopowe i workery łączą się z jednym portem TLS gatewaya, włączanym w Settings → Network
access ([network-access.md](network-access.md)). W kontenerze ustal port i opublikuj go jako TCP, bez
proxy kończącego TLS:

```yaml
services:
  gateway:
    environment:
      CANOPY_NETWORK_PORT: "24443"
    ports:
      - "24443:24443"
```

Następnie włącz dostęp w aplikacji i w „Reachable at” dodaj nazwę lub adres serwera (kontener na sieci
bridge nie widzi adresów hosta; z `network_mode: host` wykrywa je sam). Firewall hosta musi przepuszczać
TCP na tym porcie. Na serwerze bez kontenera `CANOPY_NETWORK_PORT` nie jest potrzebne: port wybrany
w aplikacji zostaje zapisany w bazie i można go zmienić w Settings.

Ten port jest dodatkiem do istniejącego portu gatewaya, nie jego zamiennikiem. Nowe workery
automatycznie sprawdzają przypiętą trasę ogłoszoną uwierzytelnionym łączem, zapisują konfigurację
z kopią i przechodzą na nią, gdy działa. Bez publikacji portu, przy zablokowanym firewallu lub
wyłączonym Network access dalej pracują i aktualizują się na dotychczasowym porcie. Starsze binarki
również pozostają w pełni obsługiwane. Nie trzeba zmieniać istniejącego Compose ani konfiguracji
systemd. Po udanej migracji późniejsza utrata trasy przywraca pierwotne połączenie także po restarcie.

Serwer nie wykrywa ani nie ogłasza połączonych komputerów w LAN, także z siecią hosta
i włączonym Network access. Nie otwieraj UDP 5353 dla linkowania serwerów.
Wykrywanie dotyczy wyłącznie lokalnych aplikacji desktopowych
([linked-computers.md](linked-computers.md#konkretny-protokół-etapu-6)).

## Dostęp do web: reverse proxy i Tailscale

Ta sekcja dotyczy wszystkich kanałów i obu sposobów uruchamiania BFF.
Web działa jako właściciel i nie ma jeszcze logowania użytkowników. Sam TLS
nie ogranicza dostępu: użyj prywatnej sieci z ACL albo uwierzytelniania na proxy.

**Reverse proxy z TLS.** Przykład Caddy na tym samym hoście (hash wygeneruj
przez `caddy hash-password`):

```caddyfile
canopy.example.com {
  basic_auth {
    canopy <PASSWORD_HASH>
  }
  reverse_proxy 127.0.0.1:3000
}
```

Caddy ustawia `X-Forwarded-Proto` i `X-Forwarded-Host`. nginx wymaga
`proxy_set_header X-Forwarded-Proto $scheme`, `proxy_set_header X-Forwarded-Host $host`,
`client_max_body_size 50m` i `proxy_buffering off` dla SSE oraz własnej konfiguracji
uwierzytelniania. Przy wbudowanym i samodzielnym web dopisz publiczną nazwę
do `CANOPY_WEB_ALLOWED_HOSTS`. Web sprawdza surowy `Host` przed odczytem nagłówków proxy.
Dokumenty panelu wysyłają CSP `frame-ancestors 'none'`; zachowaj ten nagłówek na proxy.

Uwierzytelnianie proxy obejmuje też `/install/*`. Instalator workera musi mieć
dostęp do tych tras: pobierz go z uwierzytelnieniem albo wybierz instalację ręczną/SSH.

**Tailscale Serve.** Web może pozostać na loopbacku, a Serve udostępniać go przez
HTTPS wewnątrz tailnetu. Ręczna konfiguracja wpuszcza osoby mające dostęp do hosta;
ogranicz ten dostęp przez ACL Tailscale. Nigdy nie włączaj Funnel. Integrację
w Settings → Network access i różnice konfiguracji origin opisuje [tailscale.md](tailscale.md).

## Binaria (systemd)

Assety release: `canopy-gateway-<os>-<arch>` (z wbudowanym web), `canopy-worker-<os>-<arch>`
(`linux|darwin|windows`, `x64|arm64`), `checksums.txt`, `manifest.json`.

```sh
TAG=v0.1.0   # dokładne wydanie; stable/beta/nightly rozwiązuj przez API/UI
curl -fLO https://github.com/itsoltech/canopy/releases/download/$TAG/canopy-worker-linux-x64
curl -fLO https://github.com/itsoltech/canopy/releases/download/$TAG/checksums.txt
sha256sum -c --ignore-missing checksums.txt
install -m 0755 canopy-worker-linux-x64 ~/.local/bin/canopy-worker
canopy-worker --version
```

Kanał `v1`/`v1.2`: weź najwyższe wydanie z tym prefiksem (`gh release list -R itsoltech/canopy`).
Na macOS wybierz plik dla architektury Maca (`darwin-x64` dla Intela lub `darwin-arm64` dla Apple Silicon).
Po sprawdzeniu sumy pliku pobranego przeglądarką usuń kwarantannę poleceniem `xattr -d com.apple.quarantine <plik>`.
Przy pierwszym starcie binarka rozpakowuje bibliotekę sharp/libvips do `~/.cache/canopy/native`
(zmiana: `CANOPY_NATIVE_DIR`).

### Gateway z wbudowanym web (jedna binarka)

**Dostępność w stable od v0.4.0.** Poniższe zmienne
`CANOPY_WEB*` i procedura przejścia dotyczą wydania z wbudowanym web. Binarki
starszych wydań wymagają osobnego BFF.

Binarka `canopy-gateway-<os>-<arch>` zawiera też web (BFF i SPA) w tej samej wersji. Jedna usługa
systemd uruchamia supervisor i jeden proces z gatewayem i web, bez Dockera. W przeglądarce lub
aplikacji desktopowej **Update gateway** w **Settings → App updates → Status** podmienia całość bez logowania na serwer.
Gateway zapisuje bazę SQLite w katalogu stanu usługi.

```text
systemd ─ canopy-gateway      supervisor (ok. 55 MB): rollback, execve po aktualizacji
            └─ canopy-gateway gateway: gRPC :7443 (BFF, workery), migracje, boty
                              + web: BFF + SPA na 127.0.0.1:3000, w tym samym procesie
```

Web działa w procesie gatewaya: gateway importuje handler adapter-node z buildu web i obsługuje go
własnym listenerem HTTP. Supervisor nie ładuje gatewaya, więc zostaje małym watchdogiem. W obrazie
Docker nie ma supervisora: kontener to jeden proces. Pomiar na linux-x64 (bezczynnie, z web):
ok. 200 MB RSS w 2 procesach zamiast ok. 320 MB w 3 (supervisor, gateway, osobny proces web);
opóźnienia żądań bez zmian, a przepustowość web przy pełnym obciążeniu ok. 10–15% niższa,
bo BFF i gateway dzielą jeden wątek. BFF łączy się z gatewayem przez gRPC na loopbacku jak
dotąd (`GATEWAY_URL`).

Przy pierwszym starcie danej wersji binarka rozpakowuje swój build web (ok. 30 MB, kilkaset ms)
do `CANOPY_WEB_DIR` i zostawia tam trzy ostatnie wersje: otwarte karty starszej wersji dalej
pobierają swoje chunki po aktualizacji, a rollback używa zachowanego katalogu. Gateway potwierdza
start nowej wersji dopiero, gdy jej web odpowiada na `/api/health` (ta sama wersja, ten sam proces).
Web nowej wersji, który nie wstaje, cofa aktualizację, a wynik w **App updates → Status** podaje
powód, np. „Port 3000 is in use by another process…”. Poza aktualizacją problem z web (zajęty
port, awaria) nie zatrzymuje gatewaya, workerów ani botów: gateway działa bez UI, loguje konkretny
błąd, pokazuje go przy gatewayu w Settings → App updates (np. z desktopu albo telefonu),
`canopy-gateway healthcheck` zwraca 1, a web ponawia start z backoffem (1–30 s).

Błąd web zostaje przy web: każde żądanie ma własną granicę błędu (500, gdy nic jeszcze nie wysłano,
inaczej zamknięcie połączenia), a nieobsłużony rejection lub wyjątek z kodu web (jego moduły
leżą w `CANOPY_WEB_DIR`, więc widać je w stosie) jest logowany i gateway działa dalej. Każdy inny
taki błąd nadal kończy proces, żeby systemd albo Docker go zrestartował. Web dzieli z gatewayem
środowisko procesu, więc lista dozwolonych zmiennych już go nie oddziela od sekretów gatewaya; to
była tylko dodatkowa warstwa (ten sam użytkownik systemu). BFF czyta wyłącznie zadeklarowane
ustawienia (`apps/web/src/env.ts`: `GATEWAY_URL`, `GATEWAY_SERVICE_TOKEN`), nigdy
`CANOPY_DATABASE_URL`, `CANOPY_SECRETS_KEY` ani klucza TLS; pilnuje tego test
`tests/integration/web-secrets.test.ts`. `canopy-gateway web` uruchomiony osobno (testy smoke)
nadal dostaje tylko listę dozwolonych zmiennych. Na Windows nazwy zmiennych nie rozróżniają wielkości
liter (Git Bash przekazuje `SYSTEMROOT`, nie `SystemRoot`), a lista obejmuje podstawy systemu
(`SystemRoot`, `windir`, `ComSpec` itd.): bez `SystemRoot` Winsock nie ładuje dostawców i każde
nasłuchiwanie kończy się błędem „port in use”. Job `native` w CI uruchamia `canopy-gateway web`
z binarki windows-x64 i sprawdza `/api/health`.

**Aktualizacja instalacji z osobnym web.** Binarka sprzed tej zmiany nie miała web, więc web
działał osobno (`bun index.js` z `build-web.ts`, zwykle na porcie 3000). Przed kliknięciem Update
wybierz jedno: (a) zatrzymaj i wyłącz osobną usługę web — wbudowany web zajmie ten sam port
z tymi samymi `PROTOCOL_HEADER`/`BODY_SIZE_LIMIT`; dopisz do `gateway.env` nazwy hostów,
pod którymi otwierasz UI (`CANOPY_WEB_ALLOWED_HOSTS`, niżej); albo (b) zostaw osobny web
i ustaw `CANOPY_WEB=off`. Bez tego nowa wersja zastanie zajęty port 3000 i aktualizacja
zostanie cofnięta z tym powodem; `CANOPY_WEB_PORT` z wolnym portem też wystarczy.

**Instalacja.** Self-update zapisuje obok binarki nowy plik, `.bak` i `.update.json`, więc katalog
binarki musi być zapisywalny dla użytkownika usługi (bez symlinku do pliku):

```sh
sudo useradd --system --home /var/lib/canopy --shell /usr/sbin/nologin canopy
TAG=v0.14.0   # przykład; wybierz dokładny tag z GitHub Releases
ARCH=x64      # arm64 dla serwera ARM
curl -fLO "https://github.com/itsoltech/canopy/releases/download/$TAG/canopy-gateway-linux-$ARCH"
curl -fLO https://github.com/itsoltech/canopy/releases/download/$TAG/checksums.txt
sha256sum -c --ignore-missing checksums.txt
sudo install -d -o canopy -g canopy /opt/canopy/bin
sudo install -o canopy -g canopy -m 0755 "canopy-gateway-linux-$ARCH" /opt/canopy/bin/canopy-gateway
sudo install -d -m 0700 /etc/canopy
```

`/etc/canopy/gateway.env` (`root:root`, `0600`; systemd czyta go przed zmianą użytkownika):

```sh
# Wygeneruj przez openssl rand -hex 32.
CANOPY_UI_SERVICE_TOKEN=…
# Wygeneruj przez openssl rand -base64 32 i zachowaj kopię z backupem bazy.
CANOPY_SECRETS_KEY=…
CANOPY_HOST=127.0.0.1
CANOPY_PORT=7443
# Dopasuj do kanału zainstalowanego wydania.
CANOPY_UPDATE_CHANNEL=stable
# Web (wartości domyślne):
# CANOPY_WEB=on
# CANOPY_WEB_HOST=127.0.0.1
# CANOPY_WEB_PORT=3000
# CANOPY_WEB_ALLOWED_HOSTS=canopy.example.com   # nazwy z reverse proxy (adresy IP, localhost i MagicDNS zawsze)
# CANOPY_OAUTH_REDIRECT_URL=…    # opcjonalnie: własny callback zamiast stałej strony przekierowania OAuth
```

| Zmienna | Domyślnie | Znaczenie |
| --- | --- | --- |
| `CANOPY_WEB` | `on` | `off` = gateway bez web (headless). Inne wartości to błąd konfiguracji. |
| `CANOPY_WEB_HOST` | `127.0.0.1` | Adres nasłuchu web. Adres spoza loopbacku daje w logu ostrzeżenie z tym adresem i przypomnieniem o TLS albo Tailscale Serve. |
| `CANOPY_WEB_PORT` | `3000` | Port web. |
| `CANOPY_WEB_DIR` | `$XDG_CACHE_HOME/canopy/web` (`~/.cache/canopy/web`) | Rozpakowane wersje web; może być wspólny dla kilku instancji (gotowa wersja nie jest nadpisywana, a używana w ostatnich 30 min nie jest usuwana). Bez prawa zapisu: stały katalog `canopy-web-<uid>` w katalogu tymczasowym i ostrzeżenie. |
| `GATEWAY_URL` | `http://127.0.0.1:$CANOPY_PORT` | Adres gatewaya dla web; `https`, gdy gateway ma TLS (`CANOPY_TLS_CERT`). Własny certyfikat musi być wtedy zaufany od startu procesu: ustaw w usłudze `NODE_EXTRA_CA_CERTS` na plik certyfikatu, a `GATEWAY_URL` na nazwę z certyfikatu, jeśli nie obejmuje `127.0.0.1`. |
| `PROTOCOL_HEADER` | `x-forwarded-proto` | Nagłówek protokołu od proxy. Żądanie bez niego to zwykłe HTTP. |
| `HOST_HEADER` | `x-forwarded-host` | Nagłówek hosta od proxy; bez niego liczy się `Host`. |
| `BODY_SIZE_LIMIT` | `50M` | Limit uploadu BFF (biblioteka skilli wymaga 50M); proxy musi dopuścić ten sam rozmiar. |
| `ORIGIN` | brak | Stały origin, np. `https://canopy.example.com`, dla proxy, które nie wysyła nagłówków `X-Forwarded-*`. Jego host jest też dozwolony. |
| `CANOPY_WEB_ALLOWED_HOSTS` | brak | Nazwy hostów (nagłówek `Host`), pod którymi web odpowiada, rozdzielone przecinkami; `.example.com` obejmuje subdomeny. Zawsze dozwolone: adresy IP, `localhost`, nazwa z `CANOPY_WEB_HOST`, `ORIGIN` i nazwy MagicDNS tego komputera. Inne dostają 421 (ochrona przed DNS rebinding). |
| `CANOPY_WEB_ORIGIN` | origin wbudowanego web | Cel HTTPS over Tailscale. Bez tej zmiennej gateway używa `http://127.0.0.1:$CANOPY_WEB_PORT`; nie trafia do web. |

`HOST`, `PORT` i `GATEWAY_SERVICE_TOKEN` web wylicza sam z `CANOPY_WEB_*` i `CANOPY_UI_SERVICE_TOKEN`.

#### Port procesu gatewaya (`CANOPY_HOST`)

| Zmienna | Domyślnie | Znaczenie |
| --- | --- | --- |
| `CANOPY_HOST` | `127.0.0.1` | Adres nasłuchu portu procesu (BFF, WorkerLink, Enrollment, UpdateService). Bez TLS port mówi h2c. Adres spoza loopbacku bez `CANOPY_TLS_CERT` i `CANOPY_TLS_KEY` daje przy starcie ostrzeżenie w logu, poza kontenerem Docker. |
| `CANOPY_PORT` | `7443` | Port procesu. |
| `CANOPY_TLS_CERT`, `CANOPY_TLS_KEY` | brak | Certyfikat i klucz PEM portu procesu; bez nich h2c. |

Starsze wersje bez `CANOPY_HOST` słuchały na `0.0.0.0`. Jeśli zdalne workery łączą się z
portem procesu bezpośrednio (bez Network access), ustaw `CANOPY_HOST` jawnie, najlepiej razem z TLS.

`GatewayService` na porcie procesu przyjmuje wyłącznie `CANOPY_UI_SERVICE_TOKEN`; tokeny telefonów
i desktopów działają tylko na Network access. Connect sprawdza rozmiar wiadomości przed
interceptorami uwierzytelniania. Limit portu procesu to 128 MiB na wiadomość, tyle ile gateway
przyjmuje w raporcie środowiska agenta od workera. `GatewayService` ma 42 MiB, jak na Network access
(załącznik do 40 MiB z zapasem na pola protobuf). Większa wiadomość kończy się `ResourceExhausted`.

`/etc/systemd/system/canopy-gateway.service`:

```ini
[Unit]
Description=Canopy gateway and web
After=network-online.target
Wants=network-online.target

[Service]
User=canopy
Group=canopy
EnvironmentFile=/etc/canopy/gateway.env
Environment=CANOPY_NATIVE_DIR=/var/cache/canopy/native
Environment=CANOPY_WEB_DIR=/var/cache/canopy/web
Environment=CANOPY_UPDATE_CACHE_DIR=/var/cache/canopy/releases
CacheDirectory=canopy
StateDirectory=canopy
ExecStart=/opt/canopy/bin/canopy-gateway
Restart=always
RestartPreventExitStatus=78
RestartSec=5
# Self-update: nowa binarka, .bak, .update.json i blokada obok pliku.
ReadWritePaths=/opt/canopy/bin
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

`systemctl daemon-reload && systemctl enable --now canopy-gateway`. Kontrola:
`curl -s http://127.0.0.1:3000/api/health` (wersja web) i `canopy-gateway healthcheck`
(z tymi samymi `CANOPY_HOST`/`CANOPY_PORT`); log: `journalctl -u canopy-gateway`.
`StateDirectory` daje zapisywalny HOME (`/var/lib/canopy`) dla Git i logów; domyślny
`KillMode=control-group` zatrzymuje także web.

**HTTPS przez Tailscale Serve.** Web zostaje na loopbacku. Najprościej włączyć Settings → Network
access → Tailscale → „HTTPS over Tailscale”: gateway zna origin wbudowanego web, a jego front
wpuszcza tylko właściciela komputera w Tailscale ([tailscale.md](tailscale.md)). Użytkownik usługi
potrzebuje raz `sudo tailscale set --operator=canopy`. Ręczny wpis też działa bez dodatkowej
konfiguracji: Serve wysyła `X-Forwarded-Proto: https`, a `Host` to nazwa MagicDNS, którą gateway
zna z Tailscale i przekazuje web:

```sh
sudo tailscale serve --bg --https=443 http://127.0.0.1:3000
```

Ręczny wpis wpuszcza każdego, kto w tailnecie ma dostęp do tego hosta, a Canopy nie ma jeszcze
logowania użytkowników: ogranicz dostęp przez ACL Tailscale. Nigdy nie włączaj Funnel.

**Reverse proxy wbudowanego web.** Podstawowa konfiguracja TLS i uwierzytelniania
jest w sekcji [Dostęp do web](#dostęp-do-web-reverse-proxy-i-tailscale).
Publiczną nazwę dopisz do
`CANOPY_WEB_ALLOWED_HOSTS=canopy.example.com`; bez tego web odpowie 421 („This host name isn't
allowed…”). Web sprawdza surowy `Host`, nie `X-Forwarded-Host`: skrypt na stronie atakującej może
ustawić nagłówki `X-Forwarded-*`. Proxy bez tych nagłówków wymaga `ORIGIN=https://canopy.example.com`
(wtedy osobny wpis w `CANOPY_WEB_ALLOWED_HOSTS` nie jest potrzebny). Proxy na innym hoście wymaga `CANOPY_WEB_HOST`
z adresem prywatnej sieci; wtedy log pokazuje ostrzeżenie, np.
`web: listening on 10.0.0.5:3000, reachable from other computers. Put a TLS reverse proxy or Tailscale Serve in front of it.`

**Headless.** Web w osobnym miejscu (np. wynik `bun scripts/build-web.ts` uruchomiony przez `bun index.js`)
albo brak UI na tym hoście:

```sh
# /etc/canopy/gateway.env
CANOPY_WEB=off
```

Gateway działa wtedy jak wcześniej, a osobny web dostaje `GATEWAY_URL`, `GATEWAY_SERVICE_TOKEN`
(= `CANOPY_UI_SERVICE_TOKEN`), `PORT` i `BODY_SIZE_LIMIT`. Domyślny adres samodzielnego
nasłuchu to `127.0.0.1`. Ustaw `HOST` na prywatny adres tylko wtedy, gdy dostęp do portu
jest ograniczony do uprawnionego proxy lub przez ACL. Zasady `CANOPY_WEB_ALLOWED_HOSTS`,
`ORIGIN`, `PROTOCOL_HEADER` i `HOST_HEADER` są wspólne z webem wbudowanym. To samo `CANOPY_WEB=off`
działa w obrazie `canopy-gateway`. Desktop ma własny web i nie używa wbudowanego.

Network access, HTTPS over Tailscale i Git działają tak samo jak w Dockerze. HTTPS over Tailscale
na natywnym gatewayu z osobnym web (headless) wymaga `CANOPY_WEB_ORIGIN` (origin tego web
na loopbacku, np. `http://127.0.0.1:3000`) oraz web z `PROTOCOL_HEADER=x-forwarded-proto`.

### Worker

Worker działa jako zwykły użytkownik (jego CLI i loginy są w jego katalogu domowym).
Wklej token rejestracji, kiedy pojawi się ukryty prompt.

```sh
canopy-worker enroll --gateway https://gateway.example.com:7443
canopy-worker service     # drukuje unit systemd --user (macOS: plist launchd) z tą binarką
```

Wynik `service` zapisz jako `~/.config/systemd/user/canopy-worker.service`:

```ini
[Unit]
Description=Canopy worker
After=network-online.target

[Service]
ExecStart="%h/.local/bin/canopy-worker" --config "%h/.config/canopy/worker.json"
Environment="PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin"
Restart=always
RestartPreventExitStatus=78
RestartSec=5

[Install]
WantedBy=default.target
```

`systemctl --user daemon-reload && systemctl --user enable --now canopy-worker`; żeby działał
bez zalogowanej sesji: `loginctl enable-linger $USER`. `PATH` musi obejmować CLI agentów.
Kod wyjścia 78 = zła konfiguracja (bez restartu w pętli).

Binarny gateway i worker po potwierdzonej samoczynnej aktualizacji odświeżają też
kod supervisora. Najpierw blokują nową pracę i czekają na zakończenie aktywnej,
następnie zamykają dziecko i wykonują `process.execve` na zaktualizowanej binarce.
PID głównego procesu widziany przez systemd/launchd pozostaje ten sam; nie jest
potrzebna nowa polityka restartu ani zmiana unitu. `Restart=always` / launchd
`KeepAlive=true` nadal obsługują zwykłe awarie, a wewnętrzny kod 76 nie trafia
do menedżera. Mechanizm działa również bez usługi, na pierwszym planie.
Gdy `execve` jest niedostępne lub zawiedzie, supervisor kontynuuje nadzór i zapisuje
komunikat; wtedy zrestartuj usługę ręcznie w dogodnym momencie.
Po pierwszym wdrożeniu tej poprawki supervisor uruchomiony ze starszego wydania,
które jeszcze nie zna przekazania, wymaga jednego restartu usługi.

Obrazy Docker (`CANOPY_INSTALL_KIND=docker`), instalacje ze źródeł i runtime
desktopu nie używają tego przekazania. W Compose pozostaje `restart: unless-stopped`
do zwykłych awarii. `./canopy-server update` pobiera nowy obraz i odtwarza kontenery, także pod tini. Przekazanie binarki nie zależy od `restart:`
i nie służy do aktualizacji obrazu.

## Przeniesienie bazy gatewaya na inny serwer

Status (2026-11-21, kod w repozytorium): `canopy-gateway migration cutover`
obsługuje próbne odtworzenie, opróżnienie źródła i wznawialne przełączenie serwera przez SSH.
Operator przygotowuje usługi oraz trasy klientów. Dostępność w kanałach wynika z [wydań](release.md).

### Przełączenie serwera przez SSH

Użyj tego samego wydania Canopy z obsługą blokady migracji po obu stronach.
Ustaw bezwzględną ścieżkę `CANOPY_SQLITE_PATH` na obu hostach. Na celu przygotuj pustą lokalizację z miejscem na dwukrotność rozmiaru bazy i działaj jako użytkownik usługi z dostępem do katalogu danych. Koordynator odtwarza próbę w prywatnym katalogu obok bazy. Źródło i cel muszą używać zgodnej wersji schematu SQLite. Gateway przyjmuje też podpisane archiwum SQLite ze starszym schematem. Porównuje oryginalny katalog z podpisanym manifestem, a następnie aktualizuje prywatną kopię przed publikacją.

Oba hosty potrzebują `flock`. Koordynator sprawdza wolne miejsce na pliki transferu.

Zarezerwuj osobny katalog stanu na każdym hoście (0700), a konfigurację JSON
i opcjonalny plik dotenv zapisz z uprawnieniami 0600. Uruchamiaj polecenia jako
właściciel tych plików. Plik źródłowy może wyglądać tak:

```json
{
  "stateDirectory": "/var/lib/canopy-migration/source",
  "environmentFile": "/etc/canopy/gateway.env",
  "target": {
    "destination": "operator@new-gateway.example.net",
    "knownHostsFile": "/etc/canopy/migration-known-hosts",
    "identityFile": "/etc/canopy/migration-ssh-key"
  },
  "drainTimeoutSeconds": 300
}
```

Na celu lokalna konfiguracja odbiornika domyślnie leży w
`~/.config/canopy/gateway-migration-target.json`. Ścieżkę może też ustawić
`CANOPY_MIGRATION_TARGET_CONFIG` w środowisku polecenia po stronie SSH.

```json
{
  "stateDirectory": "/var/lib/canopy-migration/target",
  "environmentFile": "/etc/canopy/target-migration.env",
  "secretFile": "/etc/canopy/relocated-secrets.env",
  "service": { "unit": "canopy-gateway.service" }
}
```

Przyjmuj tylko operatora SSH z uprawnieniami do odczytu prywatnego środowiska,
sterowania usługą i odtworzenia bazy. Przed użyciem sprawdź klucz hosta
i dodaj go do wskazanego pliku known_hosts. Odbiornik to stałe polecenie
`canopy-gateway migration cutover-target` w PATH zdalnego konta. Można
przypiąć je jako wymuszone polecenie dedykowanego klucza SSH i wyłączyć
na tym kluczu przekierowania oraz TTY. Sprawdzanie klucza hosta jest
obowiązkowe. Ścieżka bazy i token usługi pochodzą z konfiguracji
właściwego hosta. Odbiornik dostaje klucz szyfrowania źródła razem z archiwum
przez stdin zaszyfrowanego połączenia SSH.

W pliku dotenv celu ustaw `CANOPY_SQLITE_PATH` i ten sam
`CANOPY_DEV_USER_EMAIL`, którego używa źródło. Zatrzymaj usługę celu przed
przygotowaniem. W jej unicie dodaj obowiązkowy wpis
`EnvironmentFile=/etc/canopy/relocated-secrets.env` po pozostałych plikach
środowiska i przeładuj konfigurację systemd. Plik jeszcze nie istnieje.
Koordynator zapisze go z uprawnieniami 0600 przed pierwszym startem celu.
Domyślny adapter steruje `canopy-gateway.service` przez systemd. Pole
`service.user` przełącza go na instancję użytkownika. Zarządzane wdrożenie może
zamiast tego podać `service` z polami `stop`, `start`, `stopped` i `ready`
jako tablice argumentów. `stopped` zwraca 0 dla zatrzymanej usługi, 1 dla
działającej, a pozostałe kody oznaczają błąd. `ready` zwraca 0 po sprawdzeniu
gotowości. Adapter ma utrzymać cel wyłączony do aktywacji i zapisać trwałe
środowisko startu w taki sposób, by usługa korzystała z `secretFile`.

```sh
canopy-gateway migration cutover start --config /etc/canopy/cutover.json
canopy-gateway migration cutover status --config /etc/canopy/cutover.json
canopy-gateway migration cutover resume --config /etc/canopy/cutover.json
```

`start` pozostawia działające źródło i raportuje wynik izolowanego odtworzenia
na celu. Raport zawiera czasy etapów, wersję schematu, tożsamość sieciową
i liczniki sprawdzonych rekordów. Próba nie uruchamia gatewaya.
Po zakończeniu próby `resume` wstrzymuje nową pracę, czeka na zakończenie
aktywnej, zatrzymuje źródłową usługę i przesyła końcową kopię. Aktywacja zaczyna
się dopiero, gdy cel potwierdzi transakcyjne odtworzenie, a baza źródła zapisze
trwałą blokadę startu. `status` odczytuje zapisany etap, blokadę źródła i ostatni
stan potwierdzony przez cel. Po przerwaniu operacji użyj tego samego pliku
konfiguracji. `resume` uzgadnia stan przed kolejną próbą i wznawia przerwany etap.

Przed trwałym zatwierdzeniem źródła `cutover abort --config FILE` zwalnia
blokadę źródła i sprząta prywatne pliki transferu. Jeśli działający wcześniej
gateway zdążył rozpocząć zamykanie, koordynator kończy zatrzymanie, uruchamia
go ponownie i czeka na gotowość. Jeśli cel jest niedostępny, operacja zapisuje
oczekujące sprzątanie i ponowi je przy `abort` lub `resume`.
Jeśli końcowa baza celu zdążyła się odtworzyć, pozostaje z blokadą startu.
Do nowej próby przygotuj pustą bazę i nowe katalogi stanu. Po zatwierdzeniu
źródła używaj `status` i `resume`, także po utracie odpowiedzi SSH przy aktywacji.
Przywrócenie starej instancji po zapisach na celu wymaga aktualnej kopii bazy.

Po aktywacji sprawdź dostęp klientów i workerów. Stary adres może dalej
działać przez przekierowanie TCP na cel. Dla Desktopu, który ma przejść
na Remote, podaj w konfiguracji celu `networkOrigins` z adresami HTTPS
Network access oraz ustaw port nasłuchu usługi przez `CANOPY_NETWORK_PORT`.
Docelowy certyfikat jest sprawdzany względem odtworzonej tożsamości, a klient
przed połączeniem sprawdza jego pin.

### Dołączanie Desktopu do wspólnego gatewaya

Po uruchomieniu centralnego gatewaya ten sam odbiornik SSH obsługuje
**Join a shared server** w kreatorze Desktopu. Użyj konfiguracji działającego
gatewaya z jego kluczem, kontem właściciela i adresami `networkOrigins`.
Opcjonalne `CANOPY_MIGRATION_JOIN_CONFIG` wskazuje osobną konfigurację odbioru.
Jeśli oba pliki dotyczą tej samej usługi, użyj w nich tego samego
`stateDirectory`, żeby koordynator serializował przełączenia.
Konto systemowe prowadzące import potrzebuje zapisu w katalogu bazy i miejsca na kopię próbną.

Osoba na każdym Desktopie potwierdza dołączenie lokalnie. Może to zrobić,
gdy komputer wróci do sieci. Odbiornik sprawdza podpis paczki danych domowych
i buduje raport na izolowanej kopii. Właściciel wybiera rozstrzygnięcia konfliktów
i zatwierdza sekrety, które wolno przekazać. Sekrety są szyfrowane kluczem
centralnego gatewaya. Klucz dołączanego gatewaya pozostaje na jego komputerze.

Import tymczasowo opróżnia i zatrzymuje centralny gateway. Transakcja zapisuje
dane wraz z potwierdzeniem przypisanym do operacji i skrótu paczki. Po odzyskaniu
łączności kreator może odczytać potwierdzenie i przejść do przełączenia workera.
Jeżeli raport zmienił się przed zapisem, wybierz **Review again** w kreatorze
i zatwierdź nowy raport. Szczegóły danych i powiązań opisuje
[konsolidacja połączonych komputerów](linked-computers.md#konsolidacja-dodatkowego-komputera).

### Ręczny eksport i odtworzenie

Użyj tego samego wydania Canopy po obu stronach. Ustaw `CANOPY_SQLITE_PATH` w środowisku operatora. Eksport tworzy spójną kopię przez `VACUUM INTO`. Odtworzenie wymaga pustej lokalizacji i wyłączonego gatewaya.

**Próba.** W prywatnym środowisku źródła ustaw
`CANOPY_SQLITE_PATH`, `CANOPY_SECRETS_KEY` i ten sam
`CANOPY_DEV_USER_EMAIL`, którego używa gateway. Polecenie może czytać działające źródło.
Wskaż nieistniejący katalog pod zaufanym katalogiem operatora.

```sh
canopy-gateway migration export --bundle ./canopy-trial
```

Przekaż katalog przez zaufany kanał, np. SSH. Zachowaj dostęp właściciela
do katalogu i plików (odpowiednio 0700 i 0600 na Linuksie). Na Windows ogranicz
ACL katalogu i plików tymczasowych do swojego konta. Archiwum zawiera
dane aplikacji, w tym historie i załączniki. Manifest uwierzytelnia je kluczem
źródłowego gatewaya. Przekaż klucz szyfrowania osobnym prywatnym kanałem.
W środowisku celu załaduj ten klucz i ten sam `CANOPY_DEV_USER_EMAIL`.
Wybierz nową ścieżkę próbną, z której nie korzysta żaden działający gateway.

```sh
canopy-gateway migration verify --bundle ./canopy-trial
canopy-gateway migration import --bundle ./canopy-trial --offline
```

Import sprawdza podpis manifestu i skrót prywatnej kopii, z której odtwarza
bazę. Katalog tymczasowy (na Linuksie ustawiany przez `TMPDIR`) musi mieć
miejsce na całe archiwum. Transakcja zatwierdza dane po porównaniu wersji
schematu, właściciela, certyfikatu i zaszyfrowanego klucza tożsamości.
Import odmawia zapisu do
niepustej bazy. Po niejednoznacznym wyniku zachowaj gateway wyłączony i
sprawdź stan docelowej bazy przed powtórzeniem operacji.

Próba obejmuje bazę. Do osobnej próby startu użyj izolowanego środowiska
bez dostępu do rzeczywistych workerów, harmonogramów i integracji.

**Przełączenie.** Wstrzymaj nowe tury i pozwól zakończyć się aktywnym zadaniom
na źródle. Zatrzymaj źródłowy gateway i jego automatyczny restart przed końcowym
eksportem do nowego katalogu (`migration export --bundle ./canopy-final --offline`).
Flaga `--offline` wymaga wyłącznego dostępu do bazy na czas eksportu.
Zaimportuj końcową kopię pod nową ścieżkę
produkcyjną na celu. Skonfiguruj
nasłuch i reverse proxy dla celu, uruchom nową usługę, sprawdź dostęp użytkownika
i połączenia workerów. Środowisko usługi musi zawierać sprawdzone
`CANOPY_SECRETS_KEY` i `CANOPY_DEV_USER_EMAIL`. Po rozpoczęciu zapisów na celu dalsza praca ze starą bazą
wymaga zsynchronizowania z nią aktualnego stanu.

Klucze sieciowe, tokeny klientów i identyfikatory workerów istniejące w bazie
są zachowywane. Wskaż nowy adres klientom albo utrzymaj stary adres przez
przekierowanie TCP. Logowania CLI i pliki projektów pozostają na workerach.
Konfiguracja usług systemowych, adresy hostów i TLS reverse proxy pochodzą ze środowiska każdego hosta.

Z bazą Desktop Local lub jego odtworzoną kopią polecenie
`canopy-gateway migration inspect-links` raportuje rekordy należące do źródłowego
właściciela, oddzielnie od luster, oraz partnerów i wykrytą pracę w toku.
Odczyt nie przenosi rekordów. Stan pracy może się zmienić po odczycie.

### Lokalne testy migracji

Scenariusze serwerowe i konsolidacja używają osobnych baz SQLite
i procesów gatewaya. Transport serwerowy jest sprawdzany przez prywatny
`sshd` nasłuchujący na loopbackie, z własnym kluczem i wymuszonym poleceniem.
Scenariusz Desktopu wymaga zbudowanego runtime. Sprawdza przeniesienie między dwiema bazami SQLite
i odtwarza stan kontrolera po przerwaniu przełączenia.

```sh
bun run --cwd apps/desktop build
CANOPY_LIVE=1 bun run check:tmp \
  ./tests/integration/gateway-relocation.live.test.ts \
  ./tests/integration/gateway-consolidation.live.test.ts \
  ./apps/desktop/test/migration-desktop.live.test.ts
```

## Inspekcja i odzyskiwanie miejsca SQLite

Uruchom `canopy-gateway storage inspect --summary` z katalogiem stanu usługi lub jej
`CANOPY_SQLITE_PATH`. Polecenie sprawdza tożsamość instalacji i czyta liczniki stron.
Pełne `canopy-gateway storage inspect` dodaje rozmiary tabel i indeksów. Na dużej bazie
zaplanuj pełny odczyt poza szczytem. W Compose skonfigurowanym
przez `canopy-server` uruchom polecenia przez
`docker compose run --rm --no-deps migrate storage …` z wolumenem wdrożenia.

SQLite ponownie wykorzystuje wolne strony przy zapisach. Jeśli potrzebujesz zwrócić
miejsce systemowi plików, zatrzymaj gateway, wyłącz automatyczne restarty i wykonaj
sprawdzoną kopię offline. Na dysku z bazą zapewnij dodatkowe miejsce na przebudowę,
do dwukrotności rozmiaru bazy. Polecenie `canopy-gateway storage reclaim --offline`
bierze wyłączną blokadę i przepisuje cały plik przez `VACUUM`. Raport zawiera
zajętość przed operacją i po niej. Po sprawdzeniu wyniku uruchom usługę.

Po migracji z PostgreSQL sprawdź osobno dawny proces bazy, jego regułę restartu,
wolumeny i kopie. Przed wyłączeniem dedykowanego źródła potwierdź gotowość SQLite
i brak innych klientów. Ustal retencję kopii po próbnym odtworzeniu. Polecenia
`storage` nie zarządzają usługami zewnętrznymi ani archiwami. Opcję `--table`,
która działała tylko dla PostgreSQL, usunięto razem z jego obsługą.

## Aktualizacja

- **Docker**: tag kanału (`stable`/`latest`, `beta`, `nightly`, `v1`) wskazuje nowy obraz po wydaniu:
  `./canopy-server update` w katalogu wdrożenia. Instalator sprawdza bazę i pobiera obrazy. Obraz `canopy-gateway` niesie też web, więc to jedna
  aktualizacja; kontener nigdy nie aktualizuje się sam (`CANOPY_INSTALL_KIND=docker`).
  **Settings → App updates → Status** podaje polecenie instalatora dla Compose oraz osobną instrukcję dla samodzielnego kontenera.
  Gateway migruje bazę przy starcie.
  Migracje działają w przód. Przed aktualizacją wersji `X.Y` zrób kopię bazy.
  Zatrzymaj gateway i skopiuj wolumen, katalog instalacji oraz klucz szyfrowania.
  Powrót do starszej wersji po migracji wymaga przywrócenia kopii.
- **Binaria**: w **Settings → App updates → Status** wybierz **Update gateway** lub **Update all**. Gateway pobiera
  binarkę z `manifest.json` kanału, sprawdza SHA-256, zostawia `.bak` i atomowo podmienia plik,
  czeka na koniec aktywnych tur i restartuje się. Ta sama binarka niesie web, więc jedna
  aktualizacja podmienia oba; nowy gateway uruchamia web nowej wersji, a otwarte karty pokazują
  „A new version is available” i do czasu przeładowania pobierają swoje chunki z zachowanych
  wersji. Brak gotowości gatewaya lub web przez 90 s powoduje przywrócenie `.bak`.
  Po potwierdzeniu startu supervisor przechodzi na nowy kod przez `execve`,
  bez zmiany PID-u usługi. Ręcznie: podmień plik (sprawdź `checksums.txt`) i
  `systemctl restart canopy-gateway`. Kolejność: gateway (z web), potem workery. Gateway z
  `CANOPY_WEB=off` i osobny web aktualizuje się jak wcześniej: gateway, potem web.
- **Desktop**: instalator nowej wersji z tego samego release (`Canopy-<wersja>-<os>-<arch>.*`).
- Do przypięcia używaj pełnej wersji (`vX.Y.Z`, `vX.Y.Z-beta.N`, `vX.Y.Z-nightly.N`).
  Nie ma rolling binariów `latest` ani obrazów `sha-*`. Starsze nightly podlegają retencji.

## Relay powiadomień push

Relay działa jako osobny proces. Obraz `ghcr.io/itsoltech/canopy-push-relay`
dziedziczy tag wersji i aliasy kanałów wydania, np. `nightly`, `beta` i `stable`.
Obraz nasłuchuje na `0.0.0.0:24444` i uruchamia relay jako UID i GID 65532.
Przekaż ustawienia przy uruchamianiu kontenera. Zamontuj pliki TLS i poświadczenie
konta usługi Google tylko do odczytu, z uprawnieniami do odczytu dla procesu.
W trybie z atestacją zamontuj trwały katalog SQLite z prawem zapisu dla UID 65532.
Ścieżki w zmiennych wskazują pliki wewnątrz kontenera.

Ze źródeł można go uruchomić poleceniem `bun run --filter @canopy/push-relay start`.
Włącz uwierzytelnianie żądań
push w projekcie Expo aplikacji i udostępnij relayowi poświadczenie z dostępem
do tego projektu. Relay wysyła przez HTTPS do Expo Push Service. APNs i FCM
konfiguruje właściciel aplikacji w EAS.

Gateway wysyła powiadomienia przez `/v1/push` i sprawdza potwierdzenia przez
`/v1/receipt`. Trasa `/v1/dismiss` wysyła cichy push z listą identyfikatorów
do schowania. Ma ten sam zakres poświadczenia i limity co `/v1/push`, ale relay
nie zapisuje dla niej potwierdzeń. Zaktualizuj relay przed gatewayami. Starszy relay
odpowiada na `/v1/dismiss` kodem 404, a gateway wtedy nie usuwa powiadomień w tle.

| Zmienna relaya | Wartość |
| --- | --- |
| `CANOPY_PUSH_RELAY_TLS_CERT_FILE` | Plik PEM z certyfikatem i łańcuchem dla nazwy hosta relaya |
| `CANOPY_PUSH_RELAY_TLS_KEY_FILE` | Plik PEM z kluczem prywatnym serwera |
| `CANOPY_PUSH_RELAY_BEARER_SHA256` | Opcjonalna lista hashy ręcznie wydanych tokenów, każdy jako SHA-256 w hex, rozdzielonych przecinkiem |
| `EXPO_ACCESS_TOKEN` | Token do wysyłki i odczytu potwierdzeń projektu Expo |
| `CANOPY_PUSH_RELAY_HOST` | Adres nasłuchu. Domyślnie `127.0.0.1` ze źródeł i `0.0.0.0` w obrazie |
| `CANOPY_PUSH_RELAY_PORT` | Port TLS. Domyślnie `24444` |

### Relay Canopy z automatyczną aktywacją

Lokalny Desktop domyślnie używa `https://notifications-relay.canopy.itsol.tech`.
Na gatewayu serwerowym włącz tę usługę przez **Settings → Network access →
Push relay → Use Canopy relay**. Można też wskazać zarządzany relay
z atestacją przez `CANOPY_MANAGED_PUSH_RELAY_ORIGIN`. Zapisany wybór ma
pierwszeństwo przed ustawieniami wdrożenia.

Włącz przynajmniej jedną platformę, skonfiguruj podpisaną aplikację i zachowaj
trwały stan relaya. Na publicznym relayu limity rejestracji używają adresu
połączenia TCP. Kieruj ruch bezpośrednio lub przez warstwę transportową zachowującą
adres. Relay nie ufa przekazanym nagłówkom IP.

| Zmienna | Wartość |
| --- | --- |
| `CANOPY_PUSH_RELAY_ENROLLMENT_DB` | Ścieżka do trwałej, prywatnej bazy SQLite relaya |
| `CANOPY_PUSH_APPLE_TEAM_ID` | Prefiks App ID użyty w podpisie aplikacji |
| `CANOPY_PUSH_APPLE_BUNDLE_ID` | Bundle ID aplikacji z App Attest |
| `CANOPY_PUSH_APPLE_ENVIRONMENT` | `production` domyślnie, również dla TestFlight. `development` wyłącznie w odizolowanym środowisku testowym |
| `CANOPY_PUSH_ANDROID_PACKAGE_NAME` | Pakiet podpisanej aplikacji Android |
| `CANOPY_PUSH_ANDROID_CLOUD_PROJECT_NUMBER` | Dziesiętny numer projektu Google Cloud z Play Integrity API |
| `CANOPY_PUSH_ANDROID_SERVICE_ACCOUNT_FILE` | Prywatny plik JSON konta usługi uprawnionego do weryfikacji Play Integrity |
| `CANOPY_PUSH_ANDROID_SIGNING_CERT_SHA256` | Dozwolone odciski SHA-256 certyfikatów podpisujących build, w hex, rozdzielone przecinkiem |
| `CANOPY_PUSH_ANDROID_ALLOW_UNRECOGNIZED_VERSION` | Opcjonalne `1` pozwala zweryfikować ręcznie instalowany APK przy rozpoznanym podpisie aplikacji i integralnym urządzeniu. Domyślnie wymagany jest `PLAY_RECOGNIZED` |

Wyzwanie wygasa po 5 minutach. Atestacja obejmuje platformę i token Expo telefonu.
Relay zapisuje hashe poświadczenia i celu wysyłki. Poświadczenie jest ograniczone
do jednego tokena Expo i platformy, wygasa po 35 dniach i może zostać odnowione
najdalej do 90 dni od atestacji. Gdy odnowienie osiąga tę granicę, telefon ponawia
atestację po otwarciu aplikacji i korzysta z dotychczasowego poświadczenia do jego
wygaśnięcia lub zastąpienia. Migracja bazy relaya daje istniejącym
poświadczeniom okres przejściowy do 35 dni. Po rozparowaniu lub wyłączeniu push
gateway odwołuje poświadczenie na relayu. Jeśli relay jest niedostępny, odwołanie
czeka w trwałej kolejce gatewaya.
Sprawdź atestację na fizycznym iPhonie z TestFlight i na podpisanym APK przed
włączeniem ruchu produkcyjnego. [App Attest w Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/sdk/app-integrity/) ·
[Werdykty Play Integrity](https://developer.android.com/google/play/integrity/verdicts).

### Własny relay z ręcznie wydanym tokenem

Dla każdej instalacji użyj osobnego tokenu z 32 losowych bajtów zakodowanych
jako base64url bez dopełnienia. Oblicz SHA-256 z 43 znaków tokenu bez końca linii.
Po zmianie tokenu usuń jego stary hash z konfiguracji i uruchom relay ponownie.

W **webie serwerowym** lub **Desktopie** otwórz **Settings →
Network access → Push relay → Use custom relay**. Podaj adres HTTPS
i token tej instalacji. Jeśli relay korzysta z prywatnego CA, wklej jego
certyfikat w formacie PEM. Zapis działa bez restartu. Zmiana adresu wymaga
podania tokena dla nowego adresu.

Wdrożenie serwerowe może ustawić wartości początkowe przez `CANOPY_PUSH_RELAY_ORIGIN`
i `CANOPY_PUSH_RELAY_BEARER`. Compose odczytuje obie zmienne z `.env`. Dla
prywatnego CA ustaw `CANOPY_PUSH_RELAY_CA_FILE` na plik PEM z tym CA. W Compose
dodaj zmienną i zamontuj plik tylko do odczytu w override. Gateway korzysta
z tych wartości, dopóki właściciel nie zapisze wyboru w panelu. Po usunięciu
relaya w panelu gateway wstrzymuje wysyłkę. Jeśli wdrożenie domyślnie używa
relaya zarządzanego, panel pozwala wrócić do niego przez **Use Canopy relay**.
Wybór obowiązuje także po restarcie.

Gateway weryfikuje nazwę hosta i łańcuch certyfikatu, wymaga TLS 1.3 i odrzuca
przekierowania. Konfiguracja relaya jest opcjonalna.

Do wysłania alertu relay potrzebuje tokenu Expo i zaszyfrowanego podglądu.
Podgląd odszyfrowuje telefon. [Zakres powiadomień i prywatność](notifications.md#push-na-ios-i-androidzie) ·
[Wymagania buildu mobilnego](mobile.md#powiadomienia-push) ·
[Konfiguracja Expo Push](https://docs.expo.dev/push-notifications/push-notifications-setup/).
