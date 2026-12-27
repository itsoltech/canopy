# Szablony pul workerów i adaptery operatora

**Stan na 2026-12-27.** Sterowniki Kubernetes i Proxmox są wbudowane w gateway. W kodzie źródłowym pule Kubernetes i Proxmox dodawane w Canopy obsługują połączenie bezpośrednie i [Tailscale](#tailscale). Szablony operatora z pliku nadal korzystają z połączenia bezpośredniego. Szczegółowe zasady automatyzacji ustala właściciel puli w Canopy. Sterowniki sprawdzono z lokalnym serwerem TLS i SSH. Przed przekazaniem projektu sprawdź je we własnym środowisku testowym. Dostępność w nightly, beta i stable zależy od [wydania](release.md).

## Włączenie puli

Przygotuj czysty obraz z Git, binarką Canopy i CLI wybranego agenta. Utwórz osobny profil Codexa lub Claude ze współdzielonym proxy. Ogranicz jego budżet. Zacznij od jednego miejsca, bez maszyn w rezerwie i z wyłączoną automatyzacją. Rezerwa może generować koszty, zanim ktoś zleci pierwsze zadanie.

[Izolacja profilu](worker-pool-isolation.md) · [Docker i Boat](worker-pool-drivers.md) · [EC2, Hetzner, Daytona i E2B](worker-pool-cloud.md)

### Konfiguracja w Canopy

1. Przygotuj klaster [Kubernetes](#kubernetes) lub węzeł [Proxmox](#proxmox). W nowych pulach z kreatora gateway sam obsługuje API Kubernetes i SSH. Na węźle Proxmox potrzebne jest ograniczone polecenie do zarządzania maszynami.
2. W **Settings → Workers → Worker pools → Add worker pool** wybierz infrastrukturę, wpisz parametry puli oraz dane połączenia opisane poniżej. Ustaw limity puli. Na ekranie **Review** wybierz **Check connection**. Test nie uruchamia workera. Zapisz pulę i włącz ją, gdy będzie gotowa do użycia.
3. Przy edycji zachowaj identyfikator puli i rodzaj infrastruktury. Canopy zwraca jedynie nazwy zapisanych poświadczeń. W API pominięcie klucza zachowuje wartość, a pusty napis usuwa opcjonalne poświadczenie. Wymaganych pól nie można wyczyścić. Przy zmianie serwera Kubernetes lub certyfikatu CA wpisz ponownie token. Przy zmianie hosta, portu, użytkownika lub kluczy hosta SSH wpisz ponownie klucz prywatny.

W tym trybie nie trzeba ustawiać `CANOPY_WORKER_POOLS` ani tworzyć plików poświadczeń na gatewayu. Właściciel wybiera infrastrukturę z listy. Pule utworzone z wcześniejszym adapterem operatora zachowują jego ścieżkę i wymagania. W takim przypadku zachowaj na gatewayu `kubernetes.py` z `kubectl` lub `proxmox-gateway.py` z OpenSSH oraz działający Python na Linuksie. Domyślny katalog to `/usr/local/libexec/canopy`, a zmienia go `CANOPY_POOL_ADAPTER_DIR`.

### Tailscale

Po skonfigurowaniu [Tailscale dla pul](worker-pools.md#tailscale-dla-pul) na gatewayu wybierz to połączenie w kreatorze. Ogranicz dostęp urządzeń z tagiem `tag:canopy-worker` do portu gRPC gatewaya. Pozostaw działający kanał do zarządzania infrastrukturą. Adapter musi dotrzeć do API Kubernetes, węzła Proxmox albo [dostawcy chmurowego](worker-pool-cloud.md) przed pierwszym połączeniem workera.

1. Jeśli używasz programów operatora, zainstaluj aktualne adaptery wraz z [pool_network.py](../deploy/worker-pools/adapters/pool_network.py) w tym samym katalogu. Dla Proxmox również przy wbudowanym sterowniku umieść moduł obok `proxmox.py` na węźle. Starszy adapter lub skrypt na węźle odrzuci już `probe` w wersji 2.
2. W czystym obrazie Linuksa z glibc umieść w `/usr/local/bin` programy `canopy-worker` z obsługą `pool-network` i `enroll --fixed-route`, `tailscale` i `tailscaled`. Nie uruchamiaj systemowej usługi Tailscale. Użytkownik `canopy` musi mieć zapis do `/tmp`, dostęp do sieci Tailscale i możliwość pozostawienia procesu w tle. Zostaw wolny port `127.0.0.1:9443`.
3. Przed przekazaniem projektu sprawdź rejestrację, zatrzymanie i ponowne połączenie po wznowieniu. Samo `probe` nie uruchamia obrazu. Po zmianie obrazu lub trybu łączności używaj nowych przydziałów.

Przed rejestracją i przy wznowieniu adapter uruchamia jako `canopy` polecenie `/usr/local/bin/canopy-worker pool-network`. Proces sprawdza istniejące połączenie lub uruchamia prywatny `tailscaled` w trybie użytkownika ze stanem w pamięci. Lokalny port przekazuje ruch wyłącznie do wskazanego adresu i portu gatewaya. Błąd weryfikacji certyfikatu przerywa operację. Nie potrzeba urządzenia TUN ani uprawnień administratora sieci. Wyłącz nagrywanie stdin także w usługach pośredniczących.

### Katalog operatora z pliku

1. Ustaw w środowisku **gatewaya** `CANOPY_WORKER_POOLS` na bezwzględną ścieżkę do pliku JSON. Bez tej zmiennej gateway pomija katalog plikowy. Plik może mieć do 256 KiB i zawierać tablicę do 64 szablonów. Na Uniksie zapisz go np. z prawami `0600` lub `0644`. Gateway odrzuca pliki zapisywalne dla grupy lub pozostałych użytkowników.
2. Zabezpiecz cały katalog, programy adapterów i ich zależności przed zapisem przez workery i użytkowników projektów. Zmiana szablonu pozwala wskazać program wykonywany z uprawnieniami gatewaya i adres docelowy rejestracji. Nie umieszczaj w JSON sekretów, tokenów, kluczy ani poleceń powłoki. Nazwa, obraz i identyfikator profilu trafiają do klientów.
3. Uruchom gateway ponownie. Nieznane pola, powtórzone identyfikatory lub błędny wpis przerywają ładowanie całego katalogu. Właściciel musi włączyć nową pulę.

Przed zmianą lub usunięciem szablonu wyłącz pulę, odbierz wyniki pracy i usuń jej środowiska. Zmiana konfiguracji szablonu unieważnia poprzednią zgodę. Do obsługi wcześniejszych przydziałów potrzebna jest pierwotna konfiguracja. Zachowaj też dostęp do adaptera i zasobów u dostawcy. Samo usunięcie wpisu z pliku nie usuwa maszyn.

## Pola szablonu

Tabela opisuje format pliku operatora. W kreatorze Canopy wybór infrastruktury ustala sterownik.

| Pole | Znaczenie |
|---|---|
| `id`, `name` | Unikalny identyfikator do 63 znaków z małych liter ASCII i cyfr, z pojedynczymi łącznikami między członami. Widoczna nazwa ma od 1 do 80 znaków. |
| `driver` | `docker`, `boat` lub `external`. |
| `gatewayUrl` | Osiągalny z workera adres HTTPS gRPC gatewaya, opcjonalnie z portem. Bez loginu, hasła, ścieżki, parametrów i fragmentu. |
| `fingerprint` | Opcjonalny pełny SHA-256 certyfikatu gatewaya. Podaj 64 cyfry szesnastkowe. Pary można oddzielać dwukropkiem, spacją lub łącznikiem. Dla własnego certyfikatu sprawdź odcisk niezależnie przed zapisaniem. |
| `provider`, `profileId` | `codex` lub `claude` i identyfikator instancji ze współdzielonym punktem końcowym API. Identyfikator ma do 63 znaków, zaczyna się literą lub cyfrą i zawiera małe litery ASCII, cyfry, `-` lub `_`. Profil `native` jest wykluczony. Gateway osobno sprawdza właściciela, rodzaj profilu i proxy. |
| `projectIds` | Do 256 identyfikatorów UUID projektów. **Pominięcie lub pusta lista dopuszcza wszystkie projekty właściciela.** |
| `runSetup` | Domyślnie `false`. Tylko Docker i Boat obsługują [skrypt przygotowujący zależności](worker-pool-drivers.md#przygotowanie-zależności) z obrazu. |
| `allowAutomation` | Domyślnie `false`. Wartość `true` dopuszcza automatyczne zlecanie workerów w dozwolonych projektach po włączeniu puli. W **Edit policy → Automation** skonfiguruj [zgody, gałęzie SSH i koszt zadania](worker-pools.md#delegowanie-pracy). Bez osobnej polityki obowiązuje dotychczasowe kopiowanie lokalnego HEAD. |
| `image`, `size` | Docker wymaga przygotowanego lokalnego obrazu i pominięcia `size`. Boat wymaga nazwy własnej zapisanej migawki (do 63 małych liter ASCII, cyfr i łączników, bez łącznika na początku) oraz rozmiaru z tabeli poniżej. Adapter zewnętrzny ustala znaczenie obu pól. Limity to 512 i 64 znaki. |
| `cpus`, `memoryMb` | Liczby całkowite, odpowiednio 1–256 i 256–1 048 576 MiB. Domyślnie 2 i 4096. Dla Boat wartości wynikają z rozmiaru, a jawne ustawienia muszą się z nim zgadzać. |
| `ttlMinutes` | Całkowity limit czasu pracy w minutach od 5 do 1440. Domyślnie 60. Czas uruchamiania i oczekiwania w rezerwie zużywa ten limit. |
| `hourlyUsd` | Przyjęta stawka za godzinę od 0 do 10 000 USD. Domyślnie 0 dla Dockera i adapterów zewnętrznych. Dla płatnych zasobów wpisz rzeczywistą stawkę, bo przy zerowej cenie budżet nie ograniczy czasu pracy. |
| `command` | Tylko dla `external`. Obowiązkowa bezwzględna ścieżka do programu wykonywalnego do 1024 znaków, bez argumentów. |

Domyślne szacunki dla Boat według [cennika](https://docs.boat.dev/pricing) z 2026-12-13 nie obejmują abonamentu, dodatkowych uruchomień, magazynu danych ani modeli. Monitoruj koszty i limity także u dostawcy.

| `size` | vCPU | MiB | USD/h |
|---|---:|---:|---:|
| `small` | 2 | 4096 | 0,018 |
| `default` | 4 | 8192 | 0,036 |
| `large` | 8 | 16384 | 0,072 |
| `xlarge` | 16 | 32768 | 0,200 |

## Przykład adapterów zewnętrznych

Zostaw potrzebne wpisy i zastąp przykładowe wartości, w tym skrót obrazu, UUID projektu, adres gatewaya i ścieżki. [Osobny przykład dla Dockera i Boat](worker-pool-drivers.md#zanim-włączysz-pulę).

```json
[
  {
    "id": "kubernetes",
    "name": "Kubernetes",
    "driver": "external",
    "command": "/usr/local/libexec/canopy/kubernetes.py",
    "image": "registry.example.com/workers/build@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    "gatewayUrl": "https://gateway.example.com:7443",
    "provider": "codex",
    "profileId": "build",
    "projectIds": ["de4b75af-3aa1-42b9-b924-3c7943ba0104"],
    "ttlMinutes": 60,
    "allowAutomation": false
  },
  {
    "id": "proxmox",
    "name": "Proxmox",
    "driver": "external",
    "command": "/usr/local/libexec/canopy/proxmox-adapter",
    "image": "9000",
    "gatewayUrl": "https://gateway.example.com:7443",
    "provider": "claude",
    "profileId": "build",
    "projectIds": ["de4b75af-3aa1-42b9-b924-3c7943ba0104"]
  }
]
```

### Protokół programu

Gateway uruchamia osobny proces dla każdej operacji bez powłoki i bez argumentów. Katalog roboczy to `/`, środowisko zawiera `PATH=/usr/local/bin:/usr/bin:/bin` i `LANG=C.UTF-8`. Dla katalogu plikowego umieść ustawienia dostępu do infrastruktury w osobnych plikach z prawami `0600`, dostępnych tylko dla adaptera. Przekazuj token rejestracji przez stdin aż do [polecenia enroll](worker-config.md#cli-i-usługa-użytkownika-źródła--development). Wyłącz śledzenie poleceń, nagrywanie wejścia i logowanie treści żądań.

Na stdin trafia jeden obiekt JSON zakończony znakiem nowej linii, potem EOF. Pola wspólne to `version` (liczba `1` dla połączenia bezpośredniego, `2` dla każdej operacji puli z Tailscale), `action`, `poolId`, `resource` (UUID przydziału infrastruktury), `image`, `size`, `cpus`, `memoryMb` i `ttlMinutes`. Pominięte `image` i `size` są pustymi napisami. UUID pozostaje stały przy ponowieniach i przekazaniu maszyny z rezerwy do zadania. Może się różnić od identyfikatora żądania użytkownika.

Dla starszej puli z kreatora korzystającej z programu operatora każda operacja otrzymuje dodatkowo obiekt `managed` z nazwą infrastruktury w `infrastructure` oraz mapami napisów `settings` i `credentials`. Adaptery Kubernetes i Proxmox przekazują poświadczenia do lokalnego klienta przez anonimowe pliki w pamięci. Przekazywanie konfiguracji klastra lub SSH wprost od użytkownika pozwoliłoby uruchomić obcy kod, dlatego adaptery budują własną konfigurację z ustalonych pól.

W wersji 2 wyłącznie `enroll` i `start` wymagają dodatkowego pola głównego `tailscale`. Obiekt zawiera jednorazowy `key`, `gatewayUrl` z HTTPS, adresem IP Tailscale i portem oraz `fingerprint` certyfikatu gatewaya (SHA-256 zapisany jako 64 znaki szesnastkowe z małymi literami). Sekret OAuth pozostaje na gatewayu. Po sprawdzeniu własności zasobu przekaż sam obiekt przez stdin jako jeden wiersz JSON do `pool-network`. Nie zapisuj klucza ani nie podawaj go w argumentach lub środowisku procesu.

Zaczekaj na kod wyjścia 0. Tylko przy `enroll` wywołaj następnie `canopy-worker enroll --fixed-route` z osobnym zaproszeniem przez stdin. Pole główne `gatewayUrl` wskazuje wtedy `https://127.0.0.1:9443`, a oba odciski muszą być identyczne. Worker zachowuje tę trasę po wznowieniu.

| `action` | Obowiązki adaptera |
|---|---|
| `probe` | Sprawdź dostęp i szablon w ciągu 30 sekund, bez przydziału zasobów. Kreator wysyła losowy UUID. |
| `create` | Przygotuj czyste środowisko gotowe do rejestracji. Ponowienie dla tego samego UUID musi odnaleźć ten sam zasób. Nie kopiuj tożsamości poprzedniego workera. |
| `enroll` | Tylko ta operacja dostaje dodatkowe `gatewayUrl`, `fingerprint` (pusty bez przypięcia) i jednorazowy `token`. Zarejestruj workera, sprawdź wynik i zapewnij jego start po wznowieniu. |
| `inspect` | Zwróć na stdout wyłącznie JSON, np. `{"state":"running"}`. Dopuszczalne stany to `running`, `stopped`, `pending` i `missing`. Błąd komunikacji wymaga niezerowego kodu wyjścia. |
| `stop`, `start` | Zatrzymaj z zachowaniem dysku lub wznów z tym samym katalogiem domowym i `/workspace`. Nie ponawiaj rejestracji. Nie zastępuj brakującego dysku pustym. |
| `destroy` | Sprawdź własność, usuń maszynę i jej dane. Obsłuż częściowe utworzenie oraz ponowienie po usunięciu zasobu. |

Sukces oznacza kod 0 i puste stdout poza `inspect`. Limit każdego strumienia wyjściowego wynosi 4096 bajtów. Komunikaty błędów nie zawierają treści wyjścia. Gateway czeka maksymalnie 15 sekund na `inspect`, 30 sekund na `probe` i 180 sekund na inne operacje. Przekroczenie limitu kończy proces adaptera, ale już wysłane żądanie do dostawcy lub proces potomny może nadal działać. Ogranicz czas operacji także u dostawcy, kontroluj osierocone zasoby po UUID i weryfikuj własność przed każdą zmianą. Zablokuj równoległą administrację tymi samymi zasobami poza adapterem.

### Kubernetes

Sterownik Kubernetes przydziela Pod i dysk w wydzielonej przestrzeni nazw. Działa też w przygotowanym klastrze zarządzanym, np. Amazon EKS z węzłami EC2. Liczbą węzłów zarządza operator klastra.

**W kreatorze** podaj w `server` adres HTTPS serwera API, np. `https://api.example.com:6443`, a w `namespace` nazwę istniejącej przestrzeni. Wprowadź token konta serwisowego w `apiKey` bez przedrostka `Bearer` oraz certyfikat CA serwera w `caCertificate` w formacie PEM. Zapewnij odnowienie tokenu przed wygaśnięciem. Test wysyła żądanie z `dryRun=All` dla PVC i Podu. Serwer sprawdza uprawnienia do tworzenia i przyjęcie obu manifestów. Test nie sprawdza pobierania obrazu, montowania wolumenu ani dostępu przez `exec`.

**Dla katalogu plikowego** zainstaluj na gatewayu [kubernetes.py](../deploy/worker-pools/adapters/kubernetes.py), Python 3, `kubectl` i plik `/etc/canopy/worker-pool.kubeconfig` z wybranym kontekstem. Użyj przestrzeni `canopy-workers`.

#### Przygotowanie klastra w obu trybach

- Wydziel przestrzeń nazw bez innych autorów zmian. Przyznaj `get`, `create`, `delete` i `watch` dla Podów i PVC oraz `get` i `create` dla `pods/exec`. Wbudowany sterownik wymaga obsługi WebSocket z `v5.channel.k8s.io` przez serwer API i pośredniczące proxy (domyślnie od Kubernetes 1.31). Przygotuj domyślną klasę pamięci z obsługą `ReadWriteOnce`, `fsGroup` i usuwaniem wolumenu po usunięciu PVC. Zabezpiecz ruch sieciowy, w tym dostęp do metadanych węzłów. Zastosuj limity zasobów i zasadę Pod Security Restricted.
- Przypnij obraz przez `@sha256`. Umieść CLI poza katalogiem domowym. Kontener działa z UID i GID 10001, bez tokenu konta serwisowego, i wymaga `/bin/sh` oraz `/usr/local/bin/canopy-worker`. Rejestracja używa `pods/exec`. Pod czeka na znacznik udanej rejestracji, a potem uruchamia workera.
- Dla Tailscale przypisz UID i GID 10001 użytkownikowi `canopy`. Adapter sprawdza obraz, polecenie i UID przed przekazaniem klucza przez `pods/exec`. Każdy nowy Pod czeka też na potwierdzenie połączenia w `emptyDir` w pamięci. Znacznik rejestracji na PVC nie wystarcza do uruchomienia workera. Pod ma `restartPolicy: Never`. Po zakończeniu Podu wznowienie tworzy nowy Pod i ponownie przygotowuje połączenie.
- Pod i PVC mają nazwę `canopy-<UUID>` i etykiety `canopy.dev/job` oraz `canopy.dev/pool`. Limit `activeDeadlineSeconds` kończy Pod niezależnie od gatewaya. Zatrzymanie usuwa Pod, zachowując katalog domowy i projekt na PVC o rozmiarze 20 GiB. Wznowienie montuje ten sam wolumen. Usunięcie zwalnia również PVC. Sprawdź zasady retencji dysków i kopii zapasowych u dostawcy.

### Proxmox

[Adapter Proxmox](../deploy/worker-pools/adapters/proxmox.py) uruchamia [qm](https://pve.proxmox.com/pve-docs/qm.1.html) na jednym wydzielonym węźle. Na tym węźle zainstaluj aktualny `/usr/local/libexec/canopy/proxmox.py` z obsługą `probe`. W `authorized_keys` ogranicz dedykowany klucz publiczny klienta opcjami `restrict,command="/usr/local/libexec/canopy/proxmox.py"`. Ogranicz uprawnienia do obsługi tej puli. Nie uruchamiaj gatewaya z uprawnieniami administratora hipernadzorcy.

**W kreatorze** użyj wpisu `known_hosts` dla konkretnego hosta, także w formie skrótu. Wbudowany sterownik odrzuca wzorce i wpisy z markerami. Podaj nazwę lub adres węzła w `host`, port SSH w `port` i użytkownika systemowego w `user`. Wklej treść dedykowanego klucza prywatnego bez hasła w `identity` i wpis `known_hosts` z niezależnie zweryfikowanym kluczem hosta w `knownHosts`. Dla portu innego niż 22 użyj w tym wpisie postaci `[host]:port`. Gateway przekazuje na węzeł tylko zwykłe pola protokołu, bez `managed`. Dostępu przez `/proc` wymaga tylko wcześniejszy [program na gatewayu](../deploy/worker-pools/adapters/proxmox-gateway.py). Test przez SSH sprawdza zgodność puli, odczyt konfiguracji przez `qm config`, flagę szablonu i brak blokady. Nie klonuje VM ani nie uruchamia systemu gościa.

**Dla katalogu plikowego** na gatewayu zainstaluj [program przekazujący żądania przez SSH](../deploy/worker-pools/adapters/proxmox-adapter) pod ścieżką z `command`. W pliku `/etc/canopy/worker-pool.ssh` skonfiguruj alias `Host canopy-proxmox` z adresem węzła, użytkownikiem, dedykowanym `IdentityFile` i plikiem `UserKnownHostsFile` z niezależnie zweryfikowanym kluczem hosta.

#### Przygotowanie węzła w obu trybach

- Ustaw w skrypcie na węźle `POOL` zgodne z identyfikatorem puli i `TEMPLATE` zgodne z liczbowym ID szablonu w polu `image`. Przygotuj szablon Linux z działającym QEMU Guest Agent, systemd, użytkownikiem `canopy`, zapisywalnym `/workspace` i wyłączoną [usługą workera](../deploy/worker-pools/canopy-worker.service). Usuń identyfikatory i poświadczenia maszyny źródłowej.
- Zarezerwuj w całym klastrze zakres VMID 100000000–199999999. Adapter wyznacza numer z UUID, sprawdza nazwę `canopy-<UUID>` i odmawia pracy przy kolizji lub blokadzie. Nie migruj tych VM między węzłami i nie zmieniaj ich nazw. Utrata widoczności na węźle może wyglądać jak usunięcie VM.
- Adapter tworzy pełny klon i oczekuje na agenta gościa. Używa `qm guest exec --pass-stdin` do rejestracji jako `canopy`. Przy połączeniu bezpośrednim włącza automatyczny start usługi. Przy Tailscale gość wymaga także `/usr/bin/systemd-run` i `/usr/bin/setpriv`. Adapter uruchamia połączenie w osobnej grupie procesów systemd, a usługę workera uruchamia dopiero po jego potwierdzeniu, również po wznowieniu.
- Dodatkowy timer systemd wyłącza gościa po upływie limitu pracy. Timer działa wewnątrz VM, więc operator powinien osobno kontrolować limity na hoście. Adapter czeka na zamknięcie systemu i nie wymusza odcięcia zasilania.

Przed użyciem z danymi projektu sprawdź na pustym środowisku pełny cykl, w tym zachowanie pliku po wznowieniu i usunięcie dysku po `destroy`. Zweryfikuj też sprzątanie po utracie odpowiedzi podczas tworzenia. Jeśli dostawca nadal wykonuje operację po upływie limitu, sprawdź jej wynik przed ręczną interwencją.
