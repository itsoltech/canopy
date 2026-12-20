# Dostęp sieciowy (Network access)

Status (2026-12-20, kod źródłowy). [Potwierdzona sesja Desktopu](#uwierzytelnianie-na-listenerze)
pozwala wskazać plik w menedżerze plików na komputerze tej aplikacji.
Dostępność w kanałach zależy od [wydania](release.md).

Status gałęzi rozwojowej (2026-12-12). Listener stosuje wspólne [okna odbioru HTTP/2](protocol.md#transport-http2) po 2 MiB dla sesji i strumienia. Limit 16 równoczesnych strumieni na sesję pozostaje bez zmian.

Status (2026-12-12, kod źródłowy). Domyślny limit załącznika użytkownika wynosi 40 MiB. Zapisane limity właściciela pozostają w mocy.

Status gałęzi rozwojowej (2026-12-11). Ogłoszenia dla telefonów oznaczają
automatyczne adresy Tailscale. Podczas rozłączenia tunelu gateway podaje port,
na którym telefon może ponowić próbę przez wcześniej zapisaną trasę.
[Zapamiętywanie tras na telefonie](mobile.md#tailscale-na-telefonie)

Aktualizacja (2026-12-03, kod źródłowy): interceptor każdego listenera ustawia niezmienny
`ActorContext` żądania, a metody `localServiceOnly` sprawdza wspólna warstwa przed handlerem
([Uwierzytelnianie](#uwierzytelnianie-na-listenerze)).

Aktualizacja (2026-12-03, kod źródłowy): uwierzytelnienie tokenu urządzenia jest pamiętane
krótko i unieważniane synchronicznie przy odwołaniu
([Uwierzytelnianie](#uwierzytelnianie-na-listenerze)).

Aktualizacja (2026-12-04, kod źródłowy): te same zasady obejmują domenowe usługi UI
obok `GatewayService` (rejestr `UI_SERVICES`,
[usługi domenowe](ui-api.md#usługi-domenowe)).

Aktualizacja (2026-12-03): listener Network access przyjmuje dla `GatewayService`
wyłącznie odwoływalne tokeny sparowanych urządzeń. Token usługi BFF
(`CANOPY_UI_SERVICE_TOKEN`) daje tu `Unauthenticated`. Operacje lokalne wymagają
pozytywnie tożsamości usługi z portu procesu
([Uwierzytelnianie](#uwierzytelnianie-na-listenerze)).

Aktualizacja (2026-11-24): w web/desktop port i odcisk certyfikatu są w zakładce **Connections**.
Zdalny worker dołączony do Desktopu może użyć zweryfikowanej trasy ze swojego
parowania po utracie zapisanej trasy (2026-11-24).

Status (2026-11-23): w ustawieniach Network access można wybrać sieci, z których
gateway przyjmuje połączenia. Wybór obowiązuje na listenerze TLS i w ogłoszeniach
tras. Ustawienia pozwalają też zwiększyć limit załączników do 40 MiB na plik.
Web serwerowy i Desktop w obu trybach pozwalają wybrać relay mobilnych
powiadomień Canopy lub skonfigurować własny.
Tokeny urządzeń obowiązują na listenerze TLS. Odwołanie urządzenia odcina
przygotowane aktualizacje. Worker sprawdza transport przy rejestracji, restarcie i wyborze trasy
zapasowej. Dostępność według [zasad wydań](release.md).

Przełącznik **Settings → Network access → „Let phones and other computers connect”**
uruchamia listener TLS dla połączonych komputerów i telefonów. W tych samych
ustawieniach **Allowed networks** pozwala wybrać dowolną kombinację Tailscale,
sieci lokalnej, publicznego internetu i innych VPN. Gateway zapamiętuje zestaw także
po wyłączeniu dostępu. Zmiana może rozłączyć klientów korzystających z wykluczonej
sieci. Każde połączenie nadal wymaga przypiętego certyfikatu i uwierzytelnienia.

**Połączone komputery są funkcją wyłącznie lokalnego trybu Canopy Desktop.** Kontroler
desktopu ustala wewnętrzną rolę `desktop` dla własnego gatewaya; zwykły start gatewaya
ma rolę `server`. Na serwerze przełącznik nosi nazwę „Let devices and workers connect”
i obsługuje telefony, sparowane klienty desktopowe oraz workery. Nie uruchamia usług
linkowania, discovery/mDNS, luster, wspólnej konfiguracji ani przenoszenia i pośrednictwa między gatewayami.
Połączenia komputerów z certyfikatem klienta są odrzucane. Zapisane dawne relacje
pozostają w bazie jako `inactive`, bez połączeń i synchronizacji.
`GetClientCapabilities.linked_computers` steruje widocznością linkowania w webie
i desktopie remote; brak capability ukrywa tę funkcję, także przy starym gatewayu.

Implementacja: `apps/gateway/src/network/` (`network.ts` — stan i ustawienia, `listener.ts` — serwer TLS,
`addresses.ts` — wykrywanie adresów, `allowed-networks.ts` — kontrola połączeń,
`published-addresses.ts` — ogłaszane adresy, `local-network.ts` — podpowiedź macOS),
migracje **0055_network_access** i **0195_network_access_allowed_networks**,
kontrakt `proto/canopy/ui/v1/network.proto` (`GetNetworkAccess`,
`UpdateNetworkAccess`), UI `apps/web/src/lib/features/network` i `/settings/network`.

## Ustawienia i ich źródło

Ustawienia leżą w bazie gatewaya (`network_access`, jeden wiersz na gateway, owner-scoped jak
`computer_identity`) i są edytowane w aplikacji:

| Pole | Znaczenie | Domyślnie |
|---|---|---|
| `enabled` | przełącznik „Let phones and other computers connect” | wyłączony (bezpieczny desktop) |
| `port` | port listenera | wybierany przy pierwszym włączeniu i zapisywany |
| `hostnames` | dodatkowe nazwy (`host` albo `host:port`), maks. 8 | brak |
| `allowed_networks` | niepusty zestaw rodzajów sieci (`tailscale`, `lan`, `public`, `vpn`) | wszystkie, także po aktualizacji |

Migracja włącza dostęp tylko komputerom, które miały już połączonych partnerów (ich listener działał),
a starą kolumnę `computer_identity.listener_enabled` usuwa. Akcja `ManageComputer` `listener` zniknęła;
jej rolę pełni `UpdateNetworkAccess` `set_enabled`.

**Pierwszeństwo:** baza/UI jest źródłem prawdy. Jedynym wyjątkiem jest `CANOPY_NETWORK_PORT` —
opcjonalny port ustalony przez wdrożenie serwerowe (opublikowany port kontenera). Gdy jest ustawiony,
wygrywa z portem z bazy, UI pokazuje go tylko do odczytu („Set by this server's configuration”),
a zapisany w bazie wybór zostaje na start bez tej zmiennej. Niepoprawna wartość zatrzymuje start gatewaya.

## Mobilne powiadomienia push

W webie serwerowym i Desktop w obu trybach sekcja **Mobile push relay** pokazuje
bieżący relay lub stan bez konfiguracji. **Use Canopy relay** włącza domyślny
relay `https://notifications-relay.canopy.itsol.tech`. **Use custom relay**
przyjmuje własny adres HTTPS i token. Telefon aktywuje relay Canopy przez atestację
po włączeniu **System notifications**. Gateway zapisuje wybór i stosuje go bez
restartu, także przy zamkniętym listenerze telefonu. Przejście na relay Canopy
zachowuje wybory użytkowników i przełącza wysyłkę po aktywacji na telefonie.
W trybie Remote potrzebny jest sparowany Desktop i gateway, który ogłasza obsługę
konfiguracji relaya dla tej sesji. Zapis w panelu ma pierwszeństwo przed domyślną
konfiguracją serwera z otoczenia procesu.
[Wdrożenie relaya](deploy.md#relay-powiadomień-push).

## Listener

Jeden port, HTTP/2 i HTTP/1.1 (ALPN), TLS z certyfikatem tożsamości komputera z
[etapu 1 połączonych komputerów](linked-computers.md#tożsamość-i-certyfikaty). Gateway słucha na `::`
(IPv6 z mapowaniem IPv4), a bez IPv6 w systemie na `0.0.0.0`. Telefon uśpiony w tle albo za NAT-em,
który zapomniał mapowanie, nie zamyka połączenia; jego strumienie (i subskrypcje overview) zostawałyby
otwarte na zawsze. Dlatego listener wysyła każdej sesji HTTP/2 PING co 20 s i niszczy sesję bez
odpowiedzi w 60 s (najpóźniej 80 s od utraty ścieżki); połączenia HTTP/1.1 mają systemowy keepalive TCP.
Handshake TLS ma limit 15 s, żeby krótka przerwa tunelu VPN nie zamykała nowego połączenia.
Serwer prosi o certyfikat klienta,
ale go nie wymaga:

- połączenie **z certyfikatem** w roli `desktop` trafia wyłącznie do `ComputerLinkService` i dodatkowo musi być TLS 1.3
  (dotychczasowe zasady pinu, samopodpisu i `Pair`/`Connect` bez zmian);
- rola `server` odrzuca połączenie z certyfikatem klienta, bez montowania usługi łącza;
- połączenie **bez certyfikatu** trafia do usług urządzeń (telefony, etap 2); bez nich dostaje 403.

Przy wyborze części sieci gateway sprawdza lokalny adres gniazda i adres klienta
przed przyjęciem TLS. Tailscale wymaga lokalnego adresu tailnetu na rozpoznanym
interfejsie i adresu klienta z puli Tailscale. Inne VPN rozpoznaje po lokalnym
interfejsie. Na prywatnym adresie LAN klient z publicznym IP liczy się jako ruch
publiczny (np. po przekierowaniu portu z zachowaniem adresu źródłowego).
Klient z prywatnym IP liczy się jako ruch LAN. Publiczny adres docelowy należy do
sieci publicznej. Reguły używają adresów widocznych dla procesu gatewaya. Jeżeli
router, proxy lub kontener podstawia własny adres źródłowy, gateway widzi ten adres.
Port nadal korzysta z jednego gniazda. Firewall hosta i reguły tailnetu mogą
dodatkowo ograniczyć ruch. Wybór wszystkich sieci zachowuje dotychczasową
dostępność wszystkich interfejsów.

Gateway stosuje nowy wybór od razu do nowych połączeń i żądań. Ogłasza zaktualizowane
trasy i po krótkiej przerwie zamyka sesje na wykluczonych sieciach. Po wyłączeniu
LAN linkowanie może dalej szukać partnerów przez mDNS, lecz nie ogłasza przez mDNS
własnego listenera. Ustawienie dotyczy wyłącznie portu Network access. Serwerowy
port gRPC workerów, reverse proxy oraz osobne HTTPS over Tailscale mają własne
reguły dostępu.

Tożsamość i lista partnerów są gotowe przed otwarciem listenera. Gdy usługa komputerów
jest jeszcze uruchamiana albo już zatrzymywana, `Pair` i `Connect` zwracają `Unavailable`,
bez oceny zaufania. Restart nie odtwarza certyfikatu: listener używa zapisanego certyfikatu
i zaszyfrowanego klucza z `computer_identity`.

### Uwierzytelnianie na listenerze

Listener nie wystawia BFF ani bazy. Sparowane desktopowe BFF korzystają z UI gRPC
na tym samym listenerze, z osobnym odwoływalnym tokenem i przypiętym certyfikatem
([desktop-remote-frontend.md](desktop-remote-frontend.md)); telefony mają ten sam
zakres UI właściciela. Interceptor `deviceTokenAuth` przyjmuje tu wyłącznie tokeny
urządzeń. Token usługi BFF (`CANOPY_UI_SERVICE_TOKEN`) nie jest akceptowany nawet
dla odczytów i kończy się `Unauthenticated`. Główny port gRPC (`serviceTokenAuth`)
przyjmuje wyłącznie token usługi BFF i pozwala BFF zmienić ustawienie także przy
wyłączonym Network access. Tokeny urządzeń nie działają na porcie procesu.

Interceptor sprawdza token i rejestruje strumień urządzenia w jednym synchronicznym kroku.
Gateway pamięta przez 15 s do 1024 zweryfikowanych tokenów, kluczowanych SHA-256 tokenu.
Kolejne RPC urządzenia w tym czasie nie czytają bazy. `last_seen_at` może więc spóźniać się
o ten czas ponad minutową dokładność zapisu. Odwołanie urządzenia (także `UnpairMobileDevice`)
od razu usuwa jego wpisy i przerywa jego strumienie. Odczyt bazy rozpoczęty przed odwołaniem
nie dopuści już tego urządzenia. Zmiany tabeli urządzeń poza odwołaniem wymagają
`MobileDevices.reset()`. Zamknięcie gatewaya wyłącza tę pamięć.

Interceptor każdego listenera buduje raz na żądanie niezmienny `ActorContext`
([actor.ts](../apps/gateway/src/api/actor.ts)). Na porcie procesu jest to aktor
`localService` z `userId` właściciela gatewaya. Na Network access jest to aktor
`device` z `userId`, `deviceId` i `clientKind` (`mobile` albo `desktop`) urządzenia.
Wywołania połączonych komputerów (`canopy.link`) nie niosą aktora.

Operacje lokalne wymagają pozytywnej tożsamości usługi z portu procesu
(`localService`: aktor `localService` i protokół inny niż `canopy.link`).
Metody z `auth: "localServiceOnly"` w `GATEWAY_RPC_POLICY` sprawdza wspólna
warstwa ([actor-policy.ts](../apps/gateway/src/api/actor-policy.ts)) przed handlerem.
Sparowany telefon, zdalny desktop i połączony komputer dostają `PermissionDenied`.
Dotyczy to rejestracji źródeł logów (`WatchDiagnosticsLogSource`,
`ReplyDiagnosticsLogSource`), ogłoszenia obecności
(`ManageComputer` z `action: "presence"`), `OpenThreadFile`, `RevealThreadFile`, kanału
sterowania aplikacją desktopową oraz diagnostyki i powiązania GitHub sesji
przeglądarki bez urządzenia. Metod spoza listy dozwolonej dla łącza (`acceptLinked: false`,
na przykład `OpenThreadFile` i `RevealThreadFile`) połączony komputer w ogóle nie wywoła:
warstwa łącza odrzuca je kodem `Unimplemented`, zanim żądanie dotrze do sprawdzenia
z `PermissionDenied`. Odwołanie urządzenia anuluje jego strumienie.
Gateway opróżnia kolejkę anulowanej subskrypcji overview i sprawdza odwołanie
przed wysłaniem odpowiedzi. `UnpairMobileDevice` po skutecznym odwołaniu własnego
tokena zwraca puste potwierdzenie. Pakiety wcześniej przekazane transportowi
pozostają w transporcie.

Żądanie `GatewayService` na tym listenerze ma limit 42 MiB, z zapasem na pola
protobuf wokół załącznika. Pozostałe usługi mają 32 MiB na wiadomość. Connect
sprawdza limit przed interceptorami uwierzytelniania. Maksymalny i domyślny rozmiar pliku to 40 MiB. Szczegóły limitów i odczytu: [ui-api.md](ui-api.md#załączniki).

Emisja nowego tokena dla desktopu wymaga zaproszenia z Settings → Devices.
DesktopMigrationService zachowuje odczyt tras dla starszych klientów i kieruje
próbę migracji do parowania. Workery bez certyfikatu klienta korzystają z WorkerLink,
enrollmentu i niezależnego UpdateService (etap 3), które same weryfikują tokeny i właściciela.
`DesktopControlService` i `DesktopWorkerService` są dostępne wyłącznie tutaj:
poświadczenie desktopu otwiera sterowanie aktualizacją aplikacji, a osobny credential
workera potwierdza bieżącą sesję i powiązanie właściciela. To osobny strumień od
WorkerLink i zamrożonego UpdateService; nie przekazuje binariów ani adresów feedu.
Osobną metodą UI `RevealDesktopThreadFile` sparowana aplikacja może wskazać plik
na własnym workerze. Gateway wymaga aktora właściciela z `clientKind=desktop`
i identyfikatora bieżącej, otwartej sesji tego urządzenia, potwierdzonej przez
`DesktopWorkerService.Confirm`. Przed wysłaniem polecenia porównuje workera sesji
z workerem wątku. Zamknięcie lub zastąpienie sesji odbiera poprzedniej sesji dostęp.
Metoda ma politykę `localOnly`, więc nie obsługuje wątków połączonych komputerów.

Żądania z nagłówkiem Origin są odrzucane. Minimalna wersja TLS serwera to 1.2
(starsze telefony); komputery same wymagają 1.3.

Log gatewaya (również sidecar desktopu) zapisuje otwarcie TLS, protokół, identyfikator sesji,
zamknięcie z przyczyną i czasem trwania oraz przekroczenie terminu PING. Nie zapisuje adresów,
certyfikatów, tokenów, nagłówków ani payloadów. `pin_check=client_side` oznacza miejsce weryfikacji:
serwer nie może potwierdzić, czy klient porównał jego pin. Wynik „OK” probe w arkuszu telefonu
potwierdza zgodny pin po stronie klienta. Błąd handshake'u ma osobny wpis `tls_handshake_failed`
z kodem błędu (np. `ERR_SSL_UNSUPPORTED_PROTOCOL`). Handshake zerwany przez klienta (`ECONNRESET`)
nie trafia do logu: tak kończą się sondy tras przypiętych klientów i przegrane w ich wyścigu.

### Port

Pierwsze włączenie losuje wolny port z zakresu 20000–31999 (poniżej zakresów efemerycznych Linuksa,
macOS i Windows) i zapisuje go; kolejne starty i ponowne włączenia używają tego samego portu, więc
zapisane trasy partnerów i telefonów pozostają ważne. „Change” ustawia własny port (np. otwarty
w firewallu serwera) albo „Pick a free port”. Zmiana otwiera nowy port **przed** zamknięciem starego:
nowe trasy są zapisywane i ogłaszane przez istniejące połączenia, a stary listener przestaje
przyjmować nowe połączenia. Przez maksymalnie 5 s pozwala dokończyć odpowiedź RPC i przesłać
ogłoszenia otwartymi strumieniami (HTTP/2 używa GOAWAY), potem zamyka pozostałe sockety.
Telefon zapisuje trasy także z odpowiedzi `UpdateNetworkAccess`, więc zmiana portu działa
bez aktywnego overview. Certyfikat i token urządzenia pozostają te same.
Zajęty port niczego nie psuje, a dialog pokazuje „Port N is already used by another app. Choose another
port.”. Zapisany port zajęty przy starcie daje stan `error` z tym samym komunikatem i przyciskiem
„Pick a free port”; gateway startuje normalnie. `EACCES`/`EPERM` → „This computer doesn't allow Canopy
to use port N. Choose a port above 1024.”.

### Adresy

Gateway sam wykrywa adresy IPv4 interfejsów i odświeża je co 10 s (nowe Wi-Fi, włączony VPN).
Rodzaje: `lan` (adresy prywatne), `tailscale` (100.64.0.0/10 na interfejsie Tailscale/utun),
`vpn` (wg, tun, zt…), `public`; pomijane są loopback, link-local, multicast, adresy zarezerwowane oraz
mosty kontenerów i maszyn wirtualnych (docker, br-, bridge/bridge100, veth, virbr, vboxnet, vmnet,
OrbStack, vEthernet, opisowe nazwy adapterów VMware/VirtualBox/Hyper-V). `utun` zostaje tylko dla
adresu Tailscale; pozostałe tunele `utun` i interfejsy pomocnicze macOS (awdl, llw, anpi) są pomijane.
Adres sieci i broadcast są odrzucane według rzeczywistej maski, również poza /24. /31 (łącza punkt-punkt)
i /32 (trasy hosta, m.in. Tailscale) zachowują oba końce. Filtrowanie jest czystą funkcją
`advertisedAddresses`; API systemowe Node nie podaje typu adaptera, więc interfejsy wirtualne rozpoznaje
po nazwie. Sama nazwa nie dowodzi osiągalności; klient nadal weryfikuje przypięty TLS.
Bez Tailscale kolejność to LAN, pozostałe VPN, publiczne IPv4.
Dodane nazwy i adresy publiczne (`hostname`) idą na końcu, na
porcie listenera albo na własnym porcie (`canopy.example.com:8443`, gdy router przekierowuje inny port).
Ogłaszana lista zawiera tylko wybrane sieci. Zapisane nazwy i adresy pozostają
dostępne do edycji. Gateway przypisuje wpis do sieci według dopasowania do
wykrytego adresu lub własnej nazwy MagicDNS, a potem według rodzaju adresu IP.
Nazwy z końcówką `.local` domyślnie należą do LAN, pozostałe nazwy do sieci publicznej.
Zmiana listy jest ogłaszana od razu partnerom (ramka `routes`, [etap 6](linked-computers.md#ogłaszanie-adresów-przez-łącze)).
Nowe QR oraz odpowiedzi `UpdateNetworkAccess` i ogłoszenia `mobile_routes` korzystają z tej samej
przefiltrowanej listy. Telefon zapisuje niepustą listę tras bez ponownego parowania.
Gdy Tailscale jest chwilowo rozłączony i nadal dozwolony, telefon może zachować
także wcześniej ogłoszone automatyczne trasy Tailscale na bieżącym porcie listenera.
Przy pustej liście zachowuje znane adresy do ponowienia połączenia, gdy gateway znów je udostępni.

Lista adresów **nie jest zaufaniem**: każde połączenie i tak sprawdza przypięty certyfikat.

Gdy Tailscale jest połączony i dozwolony, pierwszym adresem jest nazwa MagicDNS, a za nią adres tailnetu.
Przy ograniczonym wyborze gateway sprawdza, czy adres tailnetu jest widoczny na interfejsie
procesu. Używa IPv6, jeśli dostępny jest tylko taki adres
([tailscale.md](tailscale.md#automatyczne-użycie-tailnetu)).

### Podpowiedzi zamiast instrukcji

Pole `note` pojawia się tylko, gdy coś wymaga działania:

- kontener na domyślnej sieci bridge (sam `eth*` i `/.dockerenv`) nie widzi adresów hosta → „Add the
  server's hostname or IP address”;
- macOS odmówił dostępu do sieci lokalnej: połączenie z adresem w podsieci własnego interfejsu kończy
  się `EHOSTUNREACH`/`ENETUNREACH` → komunikat z drogą do System Settings → Privacy & Security → Local
  Network (także zamiast ogólnego „unreachable” przy parowaniu);
- włączony dostęp bez adresów w wybranych sieciach → „No addresses are available on the allowed networks.”

## UI

- **Settings → Network access** w webie, desktopie i aplikacji mobilnej: główny przełącznik
  i podsumowanie „Allowed networks”. „Change” otwiera listę wyboru, a „Apply”
  zapisuje wszystkie zmiany jednocześnie. „Reachable at” pokazuje aktualne adresy.
  Dodane nazwy można edytować po wyłączeniu ich sieci. W web/desktop port i odcisk
  certyfikatu pokazuje **Connections → Port and certificate**, na mobile **Advanced**.
- **Settings → Network access → Tailscale**: stan Tailscale, nazwa MagicDNS i adresy tailnetu z kopiowaniem,
  „Check again” oraz „HTTPS over Tailscale” (przełącznik, adres z kodem QR, port) — [tailscale.md](tailscale.md).
- **Settings → Linked computers**: karta stanu („Network access is on · Reachable at 192.168.1.20,
  100.x.y.z (Tailscale)…” albo „off” z przyciskiem „Turn on”) i link „Manage”. „Link a computer” przy
  wyłączonym dostępie oferuje jednym kliknięciem „Turn on network access and generate a code”; wpisanie
  kodu z drugiego komputera działa bez włączania.

## Inwentaryzacja zmiennych środowiskowych

(a) — bootstrap wdrożenia, zostaje w env; desktop ustawia je sam, UI nigdy nie każe ich ustawiać.
(b) — konfiguracja produktu: baza + UI; env najwyżej jako opcjonalne nadpisanie serwera.

| Zmienna | Klasa | Stan |
|---|---|---|
| `CANOPY_DATABASE_URL`, `CANOPY_SECRETS_KEY`, `CANOPY_UI_SERVICE_TOKEN` | a | bez zmian |
| `CANOPY_HOST`, `CANOPY_PORT`, `CANOPY_TLS_CERT`, `CANOPY_TLS_KEY` | a | port procesu (BFF/worker); bez `CANOPY_HOST` gateway słucha na `127.0.0.1`, obraz ustawia `0.0.0.0` w kontenerze; desktop: loopback |
| `CANOPY_MIGRATE`, `CANOPY_DEV_USER_EMAIL`, `CANOPY_RELEASE_BASE_URL`, `CANOPY_UPDATE_CACHE_DIR`, `CANOPY_UPDATE_CHANNEL`, `CANOPY_SUPERVISED`, `CANOPY_INSTALL_KIND` | a | bez zmian (wdrożenie/updater) |
| `CANOPY_NETWORK_PORT` | a | nowe, opcjonalne: port opublikowany przez kontener |
| `CANOPY_WEB_ORIGIN` (gateway) | a | opcjonalny origin web BFF dla HTTPS over Tailscale; desktop ustawia sam, binarka z wbudowanym web wylicza go z `CANOPY_WEB_PORT` ([tailscale.md](tailscale.md)) |
| `CANOPY_WEB`, `CANOPY_WEB_HOST`, `CANOPY_WEB_PORT`, `CANOPY_WEB_DIR` | a | wbudowany web binarnego gatewaya i obrazu `canopy-gateway`: `off` = headless, loopback `127.0.0.1:3000` (w obrazie `0.0.0.0`), katalog wersji; `CANOPY_WEB_ALLOWED_HOSTS` — dozwolone nazwy `Host` ([deploy.md](deploy.md#gateway-z-wbudowanym-web-jedna-binarka)) |
| `CANOPY_LINK_HOST`, `CANOPY_LINK_PORT`, `CANOPY_LINK_ADDRESSES` | b | **usunięte** → Network access (etap 1) |
| `CANOPY_LINK_DISCOVERY` | b | diagnostyka wykrywania desktopu; serwer nigdy nie uruchamia discovery niezależnie od wartości |
| `CANOPY_MOBILE_PORT`, `CANOPY_MOBILE_GATEWAY_URL` | b | **usunięte** → telefony przez Network access (etap 2) |
| `CANOPY_WORKER_HOST`, `CANOPY_WORKER_PORT`, `CANOPY_PUBLIC_GATEWAY_URL` | b | **usunięte** → workery przez Network access; adres w Settings → Workers (etap 3) |
| `CANOPY_ATTACHMENT_MAX_FILE_MB`, `…_MAX_MESSAGE_MB`, `…_MAX_FILES` | b | **usunięte** → Attachments w Network access, zapis w ustawieniach właściciela (etap 3) |

Workery: kreator wybiera adres Network access, a wszystkie polecenia instalacyjne zawierają pełny pin.
Enrollment sprawdza certyfikat przed wysłaniem tokenu i zapisuje go do `worker.json`; WorkerLink
i UpdateService zachowują walidację CA i porównują pełny SHA-256 zamiast nazwy hosta.
Zmiana adresu w Settings → Workers dotyczy nowych instalacji. Istniejące workery mogą pozostać na
dotychczasowym porcie procesu (`CANOPY_PORT`). Dla zdalnego HTTP operator musi wskazać dokładny
origin chronionego tunelu lub izolowanej sieci w `CANOPY_WORKER_TRUSTED_HTTP_ORIGIN` na workerze
albo w polu `trusted_http_origin` jego prywatnego pliku konfiguracyjnego. Enrollment zapisuje do
tego pola origin jawnie wskazany w środowisku. HTTPS i lokalny loopback działają bez tego ustawienia.
Po włączeniu Network access nowy worker ogłasza capability `network_route_migration`, a gateway
przesyła adresy i pełny SHA-256 przez już uwierzytelniony WorkerLink. Worker sprawdza certyfikat
przed wysłaniem credentiala, następnie wykonuje uwierzytelniony `ProbeNetworkRoute` bez zastępowania
działającego strumienia. Dopiero po sukcesie zapisuje atomowo `worker.json` (0600), zachowuje oryginał
w `worker.json.bak` (0600), a pierwotny endpoint jako `gateway_fallback`. WorkerLink i niezależny
UpdateService przechodzą na zweryfikowany adres z pinem. Restart używa zapisanego adresu i certyfikatu.

Nieosiągalne adresy, błędny pin lub błąd zapisu pozostawiają działające połączenie i plik bez zmian;
Settings → Workers pokazuje „Connected over the server port · secure route unavailable: …”.
Ponowienie następuje po zmianie tras lub po 60 s. Po utracie wcześniej zapisanej trasy worker
może wrócić do pierwotnego endpointu, jeśli jest to HTTPS, loopback lub jawnie zaufany origin.
Worker dołączony do sparowanego Desktopu może dodatkowo wypróbować trasy tego
gatewaya [bez zapisywania nowego adresu](desktop-remote-frontend.md#migracja-i-własny-worker).
Ta reguła obejmuje zarówno WorkerLink, jak i UpdateService, także dla konfiguracji zapisanych przed
aktualizacją. Gdy trasa zapasowa nie spełnia reguły, worker ponawia połączenie z przypiętym
gatewayem. Przy dostępnej zaufanej trasie wyłączenie Network access zachowuje pracę i aktualizacje.
Starsze binarki nie dostają nowych ramek i dalej używają swojego adresu.
Rozszerzenie jest addytywne: `WORKER_LINK_PROTOCOL` bez zmiany, `canopy.update.v1` bez zmian.

Tryb lokalny desktopu utrzymuje BFF i lokalny worker na loopback i pomija migrację;
dawny wybór interfejsu nie otwiera już dodatkowego listenera HTTP.

## Docker i serwer

Dotychczasowy port procesu gatewaya (`CANOPY_PORT`, domyślnie 7443) nadal obsługuje WorkerLink,
Enrollment oraz zamrożony UpdateService — zachowaj istniejące publikowanie/przekazywanie tego portu.
Dotychczasowe wdrożenie jest poprawne również bez dostępu sieciowego. Opcjonalnie opublikuj
dodatkowo port dostępu sieciowego i ustaw go jako `CANOPY_NETWORK_PORT` (szczegóły:
[deploy.md](deploy.md#dostęp-sieciowy-telefony-klienty-desktopowe-i-workery)). Port nie może przechodzić przez
proxy kończące TLS — przekazuj TCP. W kontenerze bez sieci hosta dodaj w Settings → Network access
nazwę albo adres serwera.

## Weryfikacja

`tests/integration/network-access.test.ts`: domyślnie wyłączony; pierwsze włączenie wybiera i zapisuje
port, restart go przywraca; wyłączenie zamyka port; zajęty port przy zmianie (komunikat, stary listener
działa) i przy starcie (stan `error`, „Pick a free port” naprawia); port z `CANOPY_NETWORK_PORT` wygrywa
z bazą i nie da się go zmienić w aplikacji; nazwy hostów (normalizacja, walidacja, limit, powiadomienie
o zmianie); API web; parowanie komputerów przez drugi adres z zaproszenia, ogłoszenie nowej nazwy
partnerowi jako trasy `announced`; klient TLS bez certyfikatu nie dociera do usługi łącza. Klasyfikacja
adresów, podpowiedź macOS i parsowanie `CANOPY_NETWORK_PORT` mają szybkie testy bez Dockera. Pozostałe
zestawy połączonych komputerów działają na tym samym listenerze (`tests/integration/support/computers.ts`).
`tests/integration/network-addresses.test.ts` sprawdza czysty filtr na listach interfejsów macOS,
Linux i Windows, deduplikację, kolejność oraz granice podsieci /23, /24, /25, /31 i /32.
`tests/integration/thread-file-reveal.test.ts` sprawdza, że token usługi BFF na interceptorze
Network access daje `Unauthenticated`, a tokeny telefonu i desktopu dostają `PermissionDenied` przy
pokazywaniu i otwieraniu plików, `ManageComputer(presence)` i rejestracji źródła logów.
`tests/integration/process-ingress.test.ts` sprawdza, że port procesu odrzuca zbyt duże żądanie
z `ResourceExhausted` przed uwierzytelnieniem, także przy domyślnym limicie 32 MiB.
