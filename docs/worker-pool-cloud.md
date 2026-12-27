# Pule na EC2, Hetzner Cloud, Daytona i E2B

**Stan na 2026-12-27.** W kodzie źródłowym gateway w Desktopie i na serwerze ma wbudowane sterowniki EC2, Hetznera, Daytona i E2B. W nowych pulach EC2 i Hetznera Canopy domyślnie przygotowuje maszynę i jej połączenie. Testy lokalne obejmują symulowane API, SSH i TLS. Dostępność w nightly, beta i stable zależy od [wydania](release.md).

## Start bez instalowania adaptera

1. W **Settings → Workers → Worker pools → Add worker pool** nazwij pulę, ogranicz ją do wybranego projektu i wybierz infrastrukturę. Gateway może działać za NAT. Do automatycznych VM wystarczą połączenia wychodzące.
2. Wprowadź poświadczenia w kreatorze. Dla EC2 i Hetznera możesz zostawić domyślny region lub lokalizację oraz rozmiar. Dla Daytona i E2B przygotuj [środowisko zarządzane](#środowiska-zarządzane) i połączenie bezpośrednie lub Tailscale.
3. Wybierz [profil Codexa lub Claude](worker-pools.md#połączenie-workera). Ustaw budżet i sprawdź stawkę. Kreator podpowiada 0,06 USD/h dla EC2 i 0,015 USD/h dla Hetznera. To edytowalne szacunki. Sprawdź cennik regionu, dysków, transferu i **płatnego publicznego IPv4**. Zacznij od jednego miejsca, bez automatyzacji i maszyn w rezerwie.
4. **Check connection** odczytuje dane dostawcy. Dla automatycznej VM sprawdza też obraz, rozmiar, dostęp do wydania workera i adres wyjściowy gatewaya. Nie tworzy zasobów. Po zapisaniu wyłączonej puli **Test worker** uruchamia i usuwa **płatną** maszynę z dostępem do sekretów profilu, bez projektu. To pozwala sprawdzić uprawnienia do zapisu, rozruch i rejestrację. Po teście sprawdź wynik sprzątania i dopiero wtedy włącz pulę.

| Infrastruktura | Domyślny wybór | Dane dostępowe |
|---|---|---|
| AWS EC2 | `eu-central-1`, `t3.medium`, 2 vCPU, 4096 MiB | `accessKeyId`, `secretAccessKey`, opcjonalny `sessionToken` |
| Hetzner Cloud | `nbg1`, `cpx22`, 2 vCPU, 4096 MiB | Token projektu z odczytem i zapisem w `apiKey` |
| Daytona | Projekt, region, ID obrazu, dysk | `apiKey` |
| E2B | ID szablonu i buildu | `apiKey` |

### Automatyczne maszyny EC2 i Hetznera

Canopy tworzy dla każdego przydziału świeżą VM z Ubuntu 24.04 x86-64. Gateway generuje parę kluczy SSH i osobną tożsamość TLS. Przez HTTPS pobiera swój publiczny IPv4 z `checkip.amazonaws.com`. Reguła przychodząca na VM dopuszcza wyłącznie TCP 22 z tego adresu (`/32`). Wyjście SSH musi używać tego samego adresu co HTTPS. VPN, proxy lub zmienne adresy NAT mogą uniemożliwić połączenie. Przy ponownym łączeniu gateway może zaktualizować regułę po sprawdzeniu własności zasobów.

Gateway potwierdza [tożsamość hosta](worker-pool-isolation.md#automatyczne-maszyny-w-chmurze), instaluje na VM Git, zgodny program `canopy-worker` i CLI agenta. Wymaga dostępu do GitHub Releases, repozytoriów Ubuntu i npm. Sprawdza manifest wydania, rozmiar i SHA-256 binarki. Przy kompilacji deweloperskiej bez własnego wydania obowiązują te same ustawienia co dla Boat, `CANOPY_BOAT_WORKER_VERSION` i `CANOPY_BOAT_WORKER_SHA256`. W wersji z opublikowanym wydaniem Canopy dobiera je samodzielnie.

Worker używa stałej trasy `https://127.0.0.1:9443` na VM z przypiętym odciskiem TLS. Odwrotny tunel SSH prowadzi do wydzielonego API workerów. Nie trzeba otwierać portu gatewaya, włączać Network access, tworzyć migawki, przygotowywać kluczy SSH ani konfigurować Tailscale. **Gateway musi działać** podczas pracy i sprzątania. W Desktop Local uśpienie komputera zrywa tunel. Po powrocie gateway próbuje go odtworzyć.

- **AWS** wymaga domyślnej VPC z dostępną domyślną podsiecią, trasą do Internetu i wybranym typem instancji w regionie. Canopy ustala konto przez STS `GetCallerIdentity`, wybiera obraz Canonical i tworzy grupę bezpieczeństwa oraz szyfrowany dysk EBS. Klucz musi pozwalać na użycie szyfrowania EBS. Dostęp odczytowy EC2 obejmuje `DescribeImages`, `DescribeInstanceTypes`, `DescribeInstanceTypeOfferings`, `DescribeVpcs`, `DescribeSubnets`, `DescribeRouteTables`, `DescribeInstances`, `DescribeSecurityGroups`, `DescribeSecurityGroupRules`, `DescribeVolumes` i `DescribeNetworkInterfaces`. Do obsługi maszyn potrzebne są `CreateTags`, `CreateSecurityGroup`, `AuthorizeSecurityGroupIngress`, `ModifySecurityGroupRules`, `RunInstances`, `StartInstances`, `StopInstances`, `TerminateInstances` i `DeleteSecurityGroup`. Zatrzymanie pozostawia dysk EBS.
- **Hetzner** wymaga dostępności typu serwera w wybranej lokalizacji i dostępu do serwerów, zapór, kluczy SSH oraz Primary IP. Canopy tworzy osobny adres IPv4 z `auto_delete`. Zatrzymany serwer wciąż jest płatny. Zachowaj pierwotny token do czasu zakończenia usuwania.

Kreator domyślnie wybiera zwrot pracy i usunięcie automatycznej VM po bezczynności. Limit czasu działa również jako timer wyłączenia od rozruchu gościa. Wyłączenie nie usuwa zasobów. Awaria przed przygotowaniem gościa może pozostawić działającą VM. Ustaw niezależne limity i alerty u dostawcy. Sprawdź [odbiór wyników](worker-pool-recovery.md) oraz [izolację profilu](worker-pool-isolation.md).

### Sprzątanie przez gateway

Przed pierwszym zleceniem utworzenia gateway zapisuje w SQLite identyfikator przydziału i dane potrzebne do rozpoznania zasobów. Po utracie odpowiedzi lub restarcie nie ponawia zlecenia. Szuka zasobów po unikalnych oznaczeniach i sprawdza własność. Odszukane ID utrwala przed usunięciem. Rezerwa zachowuje pierwotny identyfikator. Przy braku potwierdzonego ID gateway daje dostawcy co najmniej trzy minuty na ujawnienie spóźnionego zasobu. Jeśli wynik operacji pozostaje niepewny, sprzątanie może wymagać sprawdzenia konta przez operatora. Dotyczy to również odpowiedzi HTTP 422 `idempotency_outcome_unknown` w E2B. Nie usuwaj oznaczeń ani poświadczeń przed zakończeniem sprzątania.

## Tryb prywatny i programy operatora

Poniższa procedura instalacji dotyczy **Private network** na EC2 i Hetznerze, konfiguracji plikowych oraz pul zapisanych wcześniej z programem operatora. Zachowaj dla nich oryginalną ścieżkę programu i katalog stanu. Przy braku programu przywróć go na gatewayu. Aby przejść na sterownik wbudowany, zakończ poprzednie przydziały i utwórz nową pulę. Canopy nie zmienia samodzielnie sieci prywatnej na publiczną.

Programy operatora korzystają z [protokołu `external`](worker-pool-templates.md#protokół-programu). Gateway uruchamia [cloud.py](../deploy/worker-pools/adapters/cloud.py) jako osobny proces dla każdej operacji. Pole `provider` w konfiguracji gatewaya wybiera agenta. Infrastrukturę wybiera pole `infrastructure` w Canopy lub `provider` w osobnym pliku adaptera `pool.json`.

| Infrastruktura | Obraz | Co zostaje po zatrzymaniu |
|---|---|---|
| [EC2](#ec2) | Prywatny AMI z jednym szyfrowanym dyskiem EBS | Dysk. Przy starcie usługę uruchamia systemd. |
| [Hetzner Cloud](#hetzner-cloud) | Własna migawka serwera | Wyłączony serwer z dyskiem. Dostawca nadal nalicza opłaty. |
| [Daytona](#daytona) | Zarejestrowany obraz Linux | Pauza trwałego środowiska wraz z procesami i dyskiem. |
| [E2B](#e2b) | Prywatny szablon z własnym buildem | Pełna pauza środowiska w granicach retencji usługi. |

### Instalacja na gatewayu

1. Użyj dedykowanego konta lub projektu dostawcy. Ustaw limity kosztów, alerty o zasobach działających zbyt długo i niezależną kontrolę pozostawionych maszyn, dysków i kopii. Operator chmury może mieć dostęp do pamięci, plików i danych rejestracji. Sprawdź [izolację profilu](worker-pool-isolation.md) i [zakres kopiowania projektu](worker-pool-transfer.md).
2. Przygotuj Python 3.12. Dla EC2 potrzebujesz `boto3`, dla Hetznera wystarczy biblioteka standardowa. Dla środowisk zarządzanych użyj wskazanych niżej wersji SDK. Do kontroli interfejsów użyto `boto3==1.34.46`, `daytona==2.12.0` i `e2b==2.67.1`. Zainstaluj tylko potrzebne zależności w chronionym środowisku wirtualnym. Przypnij zweryfikowane wersje zależności przechodnich, kontroluj aktualizacje bezpieczeństwa.
3. Zainstaluj [cloud-adapter](../deploy/worker-pools/adapters/cloud-adapter) jako wykonywalny plik `/usr/local/libexec/canopy/cloud-adapter`. Opcjonalnie wskaż gatewayowi inny katalog przez `CANOPY_POOL_ADAPTER_DIR`. Obok umieść [cloud.py](../deploy/worker-pools/adapters/cloud.py), [cloud_vm.py](../deploy/worker-pools/adapters/cloud_vm.py) i moduły wybranych dostawców. Dla Daytona i E2B dodaj [cloud_sandbox.py](../deploy/worker-pools/adapters/cloud_sandbox.py). Skrypt domyślnie uruchamia `/usr/bin/python3 -I`. Przy użyciu środowiska wirtualnego wskaż w zainstalowanym skrypcie bezwzględną ścieżkę do jego interpretera. Zapis do katalogu, programów i zależności pozostaw administratorowi. Gateway sprawdza dostępność pliku wykonywalnego. Sprawdzenie połączenia wykrywa m.in. brak zależności wybranego dostawcy.
4. Przygotuj na gatewayu trwały katalog `/var/lib/canopy/worker-pools/` na lokalnym dysku obsługującym `flock`, atomową zamianę pliku oraz `fsync` katalogów. Zapewnij ciągłość tego stanu przy zmianach kontenera lub hosta. Obsługuj pulę z jednego gatewaya. Wyłącz nagrywanie wejścia, śledzenie wywołań SDK i rejestrowanie treści żądań.

### Pola konfiguracji programu operatora

Przyznaj użytkownikowi gatewaya własność katalogu stanu z punktu 4 i ustaw prawa `0700`. Przy pierwszej operacji na przydziale adapter sam utworzy podkatalog puli z prawami `0700`. Nie trzeba ustawiać `CANOPY_WORKER_POOLS`, przygotowywać `pool.json` ani zapisywać plików z kluczami.

W **Settings → Workers → Worker pools → Add worker pool** wybierz infrastrukturę. Podaj obraz, CPU, pamięć i limit czasu zgodne z opisem dostawcy. Dla EC2 i Hetznera podaj też rozmiar maszyny. Poniższe nazwy pól odpowiadają kluczom API. Wartości w obu mapach są napisami, w tym `network` i `diskGiB`. W polach kluczy SSH wklej pełną treść z podziałem na wiersze.

| Infrastruktura | Ustawienia jawne (`settings`) | Poświadczenia (`credentials`) |
|---|---|---|
| `ec2` | `account`, `region`, `subnet`, `securityGroup`, `networkCidr` | `accessKeyId`, `secretAccessKey`, opcjonalny `sessionToken`, `identity`, `knownHosts` |
| `hetzner` | `location`, `network`, `networkCidr`, `sshKey` | `apiKey`, `identity`, `knownHosts` |
| `daytona` | `project`, `region`, `diskGiB` | `apiKey` |
| `e2b` | `build` | `apiKey` |

Przy edycji identyfikator puli i infrastruktura pozostają stałe. Gateway przechowuje poświadczenia w postaci zaszyfrowanej. Do klienta zwraca jedynie ich nazwy w `storedCredentials`. Pominięcie klucza w API zachowuje wartość. Pusty napis ją usuwa. Wszystkie wymagane poświadczenia muszą pozostać dostępne. W każdej operacji gateway przekazuje przez stdin obiekt `managed` zawierający `infrastructure`, `settings` i komplet potrzebnych `credentials`. Adapter używa standardowych adresów usług dostawcy. Do SDK AWS przekazuje pola poświadczeń jako osobne argumenty w pamięci.

Sprawdź połączenie przed włączeniem puli. Operacja `probe` ma limit 30 sekund. Używa losowego UUID, sprawdza dostęp do API i obraz, a przy EC2 i Hetznerze także parametry rozmiaru maszyny. Nie tworzy zasobów ani katalogów przydziału. Sukces oznacza kod 0 i puste stdout. Test nie potwierdza uprawnień do tworzenia i usuwania maszyn, logowania SSH ani trasy z workera do gatewaya. Te elementy sprawdź na pustym projekcie.

### Tailscale

Przy wyborze Tailscale wykonaj [wspólne kroki instalacji](worker-pool-templates.md#tailscale). Zaktualizuj razem wszystkie używane moduły adaptera. Na gatewayu umieść [pool_network.py](../deploy/worker-pools/adapters/pool_network.py) obok `cloud.py`. W obrazie EC2 i Hetznera zainstaluj go też obok aktualnego `cloud_guest.py` z takim samym zabezpieczeniem przed zapisem. We wszystkich obrazach potrzebne są `/usr/local/bin/canopy-worker` z poleceniem `pool-network` oraz `tailscale` i `tailscaled` w tym samym katalogu.

Gateway używa [protokołu w wersji 2](worker-pool-templates.md#protokół-programu). Przed rejestracją i przy wznowieniu przekazuje jednorazowy klucz osobno od poświadczeń dostawcy. Adapter sprawdza własność zasobu i uruchamia `pool-network` jako `canopy`. Po potwierdzeniu trasy TLS przez `127.0.0.1:9443` pierwsza rejestracja utrwala ją przez `enroll --fixed-route`. Przy wznowieniu adapter sprawdza lub odtwarza połączenie bez nowej rejestracji. Żaden dostawca nie otrzymuje sekretu OAuth.

### Katalog operatora z pliku

Dla każdego identyfikatora puli utwórz dwa katalogi. Zastąp `POOL` wartością `id` z katalogu gatewaya.

- `/etc/canopy/worker-pools/POOL/` zawiera `pool.json` i osobne pliki dostępu wymienione przy danym dostawcy. Chroń katalog przed zapisem przez inne procesy. Użyj zwykłych plików z prawami `0600`, czytelnych dla użytkownika gatewaya. Adapter odrzuca dowiązania w miejscu tych plików. Nie przekazuj kluczy w parametrach, zmiennych środowiska ani w plikach JSON.
- `/var/lib/canopy/worker-pools/POOL/` należy do użytkownika gatewaya i wymaga praw `0700`.

Do pliku wskazanego przez `CANOPY_WORKER_POOLS` dodaj [szablon](worker-pool-templates.md). Poniższe wartości są przykładowe. Zastąp również stawkę własnym kosztem za godzinę. Budżet w Canopy nie uwzględnia wszystkich opłat za zasoby utrzymywane po zatrzymaniu. Dla sterownika `external` pozostaw `runSetup` wyłączone.

```json
[
  {
    "id": "ec2-build",
    "name": "EC2 Build",
    "driver": "external",
    "command": "/usr/local/libexec/canopy/cloud-adapter",
    "provider": "codex",
    "profileId": "build",
    "gatewayUrl": "https://gateway.example.com:7443",
    "projectIds": ["de4b75af-3aa1-42b9-b924-3c7943ba0104"],
    "image": "ami-0123456789abcdef0",
    "size": "t3.medium",
    "cpus": 2,
    "memoryMb": 4096,
    "ttlMinutes": 60,
    "hourlyUsd": 0.1
  }
]
```

Przykłady JSON w dalszych sekcjach pokazują zawartość `pool.json` dla tego trybu. Przy kolejnych pulach zmień `id`, nazwę, stawkę i parametry sprzętu. Pola `image`, `size`, `cpus`, `memoryMb` i `ttlMinutes` muszą odpowiadać ustawieniom w `pool.json`. Puste `size` zapisz jako `""` tylko w `pool.json`, w szablonie gatewaya pomiń to pole. Adres gRPC wymaga HTTPS. Przy własnym certyfikacie podaj w szablonie niezależnie zweryfikowany `fingerprint`.

## Obraz workera

Poniższe wymagania dotyczą obrazów prywatnych i środowisk zarządzanych. Automatyczne VM EC2 i Hetznera przygotowuje Canopy.

Utwórz użytkownika `canopy` bez uprawnień administratora z katalogiem `/home/canopy` oraz prawem zapisu w `/workspace`. Zainstaluj w obrazie certyfikaty CA, Git, CLI wybranego agenta i zgodną z gatewayem binarkę `/usr/local/bin/canopy-worker`. Wyklucz loginy CLI, klucze prywatne, konfigurację i dziennik workera, projekt oraz dane poprzednich uruchomień ze wszystkich warstw i migawek. Ogranicz ruch wychodzący do niezbędnych usług. Zablokuj dostęp użytkownika workera do metadanych hosta, sieci zarządzającej i innych workerów.

### SSH na EC2 i Hetznerze

Programy operatora wymagają prywatnej sieci IPv4, trasy z gatewaya do TCP 22, klienta OpenSSH i **istniejącego, uwierzytelnionego sposobu potwierdzania kluczy nowych hostów**. Skrypty nie dostarczają usługi wydawania certyfikatów. Przygotuj mechanizm przed włączeniem puli.

1. W obrazie z systemd zainstaluj wyłączoną [usługę workera](../deploy/worker-pools/canopy-worker.service) i [cloud_guest.py](../deploy/worker-pools/adapters/cloud_guest.py) jako `/usr/local/libexec/canopy/cloud_guest.py` z prawami `0755`, własność roota. Potrzebne są Python 3.12, `runuser`, `systemctl` i `systemd-run`. Katalog `/var/lib/canopy-pool` ma być nieobecny na obrazie. Wygeneruj unikalne klucze hosta na każdej maszynie.
2. W polu `identity` lub w pliku o tej nazwie podaj dedykowany klucz prywatny klienta OpenSSH bez hasła. W obrazie dopuść jego klucz publiczny tylko z ograniczeniem `restrict,command="/usr/local/libexec/canopy/cloud_guest.py"` w pliku autoryzacji roota. Ustaw `PermitRootLogin forced-commands-only`, wyłącz hasła i inne źródła autoryzacji. Nie pozwól, aby mechanizm wstrzykiwania kluczy dostawcy nadpisał te reguły.
3. Adapter sprawdza alias hosta `<UUID przydziału>.<ID maszyny>.canopy` na podstawie pola `knownHosts` lub pliku `known_hosts` w formacie OpenSSH. Przykładowy alias to `de4b75af-3aa1-42b9-b924-3c7943ba0104.i-0123456789abcdef0.canopy`. Wpis `@cert-authority *.canopy` z publicznym kluczem dedykowanego CA wymaga certyfikatu hosta dla dokładnie tego aliasu. Dla puli dodanej w Canopy przygotuj taki wpis CA przed pierwszym przydziałem. W trybie plikowym można też dostarczać wpis z kluczem publicznym konkretnej maszyny. W obu wariantach zaufany system operatora musi niezależnie potwierdzić powiązanie klucza z identyfikatorem i przydziałem u dostawcy. Sam adres IP, nazwa zgłoszona przez gościa lub wynik `ssh-keyscan` nie zapewniają takiego potwierdzenia. Przewidź wydanie lub odnowienie także przy wznowieniu.
4. Pierwsze połączenie zapisuje w gościu UUID, limit czasu i tryb połączenia. Polecenie wymuszone przyjmuje dane przez stdin. Tylko przy rejestracji otrzymuje jednorazowe zaproszenie i przekazuje je na stdin `canopy-worker enroll` jako użytkownik `canopy`. Przy tworzeniu i wznowieniu adapter ustawia dodatkowy timer systemd liczony od rozruchu. Awaria przed połączeniem SSH, samoczynny restart lub wyłączenie timera mogą pozostawić działającą VM. Monitoruj ją również poza gościem.

Tailscale obsługuje ruch workera do gatewaya. Do zarządzania VM nadal potrzebujesz prywatnej trasy SSH i weryfikacji klucza hosta. Dla tego trybu zainstaluj też `/usr/bin/setpriv` w obrazie. `systemd-run --scope` oddziela proces połączenia od sesji SSH. Usługa workera pozostaje wyłączona przy rozruchu i adapter uruchamia ją po udanym przygotowaniu połączenia oraz rejestracji lub wznowieniu. Przy połączeniu bezpośrednim adapter nadal włącza automatyczny start usługi po rejestracji.

Dla pul z Canopy adapter udostępnia oba pola SSH klientowi OpenSSH przez anonimowe pliki `memfd` z prawami `0600`. Proces SSH musi mieć dostęp do `/proc/<PID adaptera>/fd/`. W argumentach procesu SSH podawane są ścieżki do deskryptorów. Treść poświadczeń pozostaje poza argumentami. Przy braku dostępu próba się nie powiedzie. Zabezpiecz lub wyłącz pamięć wymiany i zrzuty pamięci, ponieważ mogą zawierać poświadczenia.

### EC2

[aws_ec2.py](../deploy/worker-pools/adapters/aws_ec2.py) korzysta z [RunInstances](https://docs.aws.amazon.com/AWSEC2/latest/APIReference/API_RunInstances.html). Przygotuj własny AMI w tym samym koncie i regionie z jednym szyfrowanym wolumenem EBS. Zapewnij rozruch bez IMDS, bez profilu instancji i bez danych `user-data`. Użyj podsieci bez automatycznego IPv6 i grupy bezpieczeństwa ograniczającej SSH do gatewaya. `networkCidr` ma obejmować prywatne adresy tej podsieci.

```json
{
  "provider": "ec2",
  "account": "123456789012",
  "region": "eu-central-1",
  "subnet": "subnet-0123456789abcdef0",
  "securityGroup": "sg-0123456789abcdef0",
  "networkCidr": "10.80.1.0/24",
  "image": "ami-0123456789abcdef0",
  "size": "t3.medium",
  "cpus": 2,
  "memoryMb": 4096,
  "ttlMinutes": 60
}
```

W trybie plikowym `credentials` ma format wspólnego pliku poświadczeń AWS z profilem `[default]`. Zapewnij rotację, w tym odświeżanie poświadczeń czasowych. Adapter sprawdza konto przez STS `GetCallerIdentity`. Potrzebuje operacji EC2 `DescribeImages`, `DescribeInstanceTypes`, `DescribeInstances`, `RunInstances`, `CreateTags`, `StartInstances`, `StopInstances`, `TerminateInstances` i dostępu do szyfrowania używanego przez EBS. Ogranicz w IAM region, obraz, sieć, typ i uprawnienia do zmian według tagów puli. Adapter używa UUID jako `ClientToken`, taguje instancję i dysk oraz wymaga `DeleteOnTermination` na dysku. Sprawdź również retencję wolumenów i kopii w ustawieniach konta.

Adapter czeka na stan `terminated`. Ze względu na [opóźnienia widoczności w API EC2](https://docs.aws.amazon.com/ec2/latest/devguide/eventual-consistency.html) odpowiedź `InvalidInstanceID.NotFound` pozostawia operację w toku. Jeśli gateway był wyłączony przez cały czas widoczności stanu końcowego, potrzebna może być [interwencja operatora](#ponowienia-i-sprzątanie).

### Hetzner Cloud

[hetzner.py](../deploy/worker-pools/adapters/hetzner.py) używa [API Cloud v1](https://docs.hetzner.cloud/reference/cloud). W polu `apiKey` lub pliku `token` podaj token odczytu i zapisu wydzielonego projektu. Jako `image` podaj liczbowy identyfikator migawki. W pliku JSON zapisz go w cudzysłowie. Pole `network` zawiera liczbowy identyfikator sieci, a `networkCidr` musi odpowiadać całemu jej zakresowi. Zapewnij zgodną lokalizację, działającą konfigurację prywatnego interfejsu po rozruchu i trasę wychodzącą do gatewaya oraz potrzebnych usług.

```json
{
  "provider": "hetzner",
  "location": "nbg1",
  "network": 123456,
  "networkCidr": "10.81.0.0/16",
  "sshKey": "canopy-pool",
  "image": "123456789",
  "size": "cpx22",
  "cpus": 2,
  "memoryMb": 4096,
  "ttlMinutes": 60
}
```

`sshKey` to nazwa klucza publicznego w projekcie. Przekazanie klucza zapobiega generowaniu hasła roota przez API. Obraz musi stosować opisane wyżej ograniczenia SSH. Adapter tworzy serwer bez publicznych adresów, dodatkowych wolumenów i automatycznych kopii. Zatrzymanie korzysta z `shutdown`. Brak potwierdzenia zamknięcia wymaga ponowienia lub sprawdzenia serwera. Opłaty za serwer kończą się dopiero po usunięciu.

## Środowiska zarządzane

W nowych pulach z kreatora gateway komunikuje się bezpośrednio z API usług. Daytona korzysta z API v2 i punktu dostępu `https://api.daytona.com/toolbox`. E2B korzysta z REST i protokołu Connect do agenta gościa. Przykłady `pool.json` i wersje Python SDK dotyczą tylko programu operatora.

W obu usługach przygotuj prywatny projekt bez odziedziczonych sekretów. Podaj klucz API w polu `apiKey` lub w pliku `token` w katalogu puli. Użyj obrazu z użytkownikiem `canopy` i bez dodatkowych usług sieciowych. Do rejestracji adaptery używają wejścia procesu przez API dostawcy. Dostawca ma dostęp do tego kanału. Proces workera działa w tle bez systemd i pozostaje częścią zapisu pamięci. Przy wznowieniu Canopy czeka na ponowne połączenie. Nie wykonuj ręcznych zimnych restartów. Sprawdź retencję pauzy, obsługę sesji i zasady przechowywania pamięci z danymi profilu.

Przy Tailscale dostawca ma również dostęp do stdin osobnego polecenia z kluczem dołączenia oraz do pamięci procesu sieciowego. Wyłącz nagrywanie tego kanału. Upewnij się, że środowisko pozwala na ruch wychodzący do Tailscale i utrzymuje odłączony proces po zakończeniu polecenia. Po wznowieniu adapter ponownie wywołuje `pool-network`. Proces workera zachowany w pamięci łączy się przez ten sam lokalny port.

### Daytona

[daytona_pool.py](../deploy/worker-pools/adapters/daytona_pool.py) wymaga [SDK Python 2.12.0](https://pypi.org/project/daytona/2.12.0/) z API v2, trwałych środowisk Linux i obsługi pauzy. Podaj identyfikator projektu, konkretny region oraz ID gotowego obrazu dostępnego w tym regionie. Klucz musi obsługiwać odczyt własnego projektu, obrazu, listy przypiętych sekretów, wyszukiwanie i zarządzanie środowiskami oraz procesami.

```json
{
  "provider": "daytona",
  "project": "project-id",
  "region": "region-id",
  "image": "img_example",
  "size": "",
  "cpus": 2,
  "memoryMb": 4096,
  "diskGiB": 20,
  "ttlMinutes": 60
}
```

Adapter przelicza dwa vCPU na jeden rdzeń i ustawia takie same przydziały oraz limity CPU, pamięci i dysku. Ustawia pauzę po upływie limitu pracy, wyłącza wybudzenie przez żądania i dziedziczony licznik bezczynności. Rejestracja i start korzystają z procesów bez PTY z `keep_logs="none"`. Po ręcznym `stop` zamiast pauzy nie ma pamięci procesów. Adapter odmówi wznowienia takiej maszyny.

### E2B

[e2b_pool.py](../deploy/worker-pools/adapters/e2b_pool.py) używa [SDK Python 2.67.1](https://pypi.org/project/e2b/2.67.1/). Użyj prywatnego szablonu ze współczesnym `envd` obsługującym stdin (co najmniej 0.3.0) oraz `/bin/sh`. Klucz musi pozwalać na odczyt szablonu, wyszukiwanie i zarządzanie środowiskami oraz wykonywanie poleceń. Podaj ID szablonu i ID jego domyślnego buildu. Przed utworzeniem adapter sprawdza zgodność buildu, a tworzy według ID szablonu. Nie przebudowuj ani nie usuwaj szablonu w trakcie używania puli.

```json
{
  "provider": "e2b",
  "image": "templateid",
  "build": "build-id",
  "size": "",
  "cpus": 2,
  "memoryMb": 4096,
  "ttlMinutes": 60
}
```

Dopasuj CPU i pamięć do zakresu szablonu oraz limit do planu konta. Wymagana jest obsługa pauzy z pamięcią. Adapter ustawia `allow_public_traffic=false`, pauzę po przekroczeniu czasu i `auto_resume=false`. Przy ręcznym zatrzymaniu wymaga potwierdzenia agenta gościa. Odłączenie strumienia wyjścia pozostawia proces workera w środowisku. Monitoruj termin usunięcia pauzy również u dostawcy.

## Ponowienia i sprzątanie

W przypadku programu operatora przed pierwszym utworzeniem adapter utrwala zamiar w `/var/lib/canopy/worker-pools/POOL/UUID/record.json`. Zapisuje skrót ustawień, UUID, losowy identyfikator alokacji, fazę, a po uzyskaniu odpowiedzi również ID maszyny. Rekord nie zawiera zaproszenia ani poświadczeń. Zachowaj pliki również po usunięciu zasobów, aby opóźnione polecenie nie utworzyło ich ponownie.

- Odszukaj zasób po `canopy-job` równym UUID przydziału infrastruktury. Sprawdź też `canopy-pool` i `canopy-allocation` odpowiadające polom `id` szablonu i `nonce` z pliku. Zasób z rezerwy zachowuje pierwotny UUID. Po zapisaniu ID dostawcy adapter sprawdza ten konkretny zasób. Nie zmieniaj etykiet, parametrów ani nazwy. Zablokuj równoległą administrację po stronie dostawcy.
- EC2, Daytona i E2B otrzymują również klucz idempotencji. W Hetznerze adapter wyszukuje unikalną w projekcie nazwę `canopy-<UUID>`. Ponowne wywołanie `create` dla niepewnego wyniku sprawdza stan pierwotnej operacji. Adapter nie wysyła nowego żądania utworzenia. `destroy` odnotowuje zamiar usunięcia i obsługuje również opóźnione pojawienie się zasobu.
- Po utracie odpowiedzi i braku potwierdzonego zasobu stan może pozostać `pending`, a usuwanie może być ponawiane bezterminowo. Dotyczy to także awarii między zapisem zamiaru a wysłaniem żądania. Sprawdź dziennik operacji i rozliczenia u dostawcy. Przywróć pierwotną konfigurację i dostęp do konta. Jeżeli dostawca definitywnie potwierdził brak zasobu i operacji w toku, wstrzymaj gateway, potwierdź fazę usuwania w Canopy i zachowaj kopię rekordu. Tylko w tym przypadku można oznaczyć fazę `phase` jako `deleted` przed ponownym uruchomieniem. Nie usuwaj katalogu alokacji.
- Przerwana rejestracja nie powoduje ponownego użycia tokenu. Sprawdź wycofanie dostępu i zakończenie usuwania w Canopy oraz u dostawcy. Zmiana parametrów infrastruktury, obrazu, rozmiaru lub limitu czasu w Canopy albo zmiana zawartości `pool.json` blokuje obsługę wcześniejszych przydziałów. Odbierz wyniki i zakończ je przed zmianą ustawień.

Zacznij od jednego miejsca, bez automatyzacji i maszyn w rezerwie. Z pustym projektem potwierdź rejestrację, dostępność profilu, zapis i odczyt pliku po wznowieniu oraz [odbiór wyników](worker-pool-recovery.md). Sprawdź rozliczenie i usunięcie zasobu. Na osobnym przydziale testowym sprawdź utratę odpowiedzi dostawcy po utworzeniu. Dla programu operatora gateway czeka do 15 sekund na `inspect`, 30 sekund na `probe` i 180 sekund na pozostałe operacje. Zakończenie procesu lokalnego nie anuluje operacji w chmurze.

## Firecracker

Repozytorium nie zawiera bezpośredniego adaptera Firecrackera. Przy własnym hoście KVM operator musi zapewnić nadzór nad procesami VMM, odseparowane dyski, sieć, tożsamość gościa i odtwarzanie stanu po restarcie hosta. Samo API jednej microVM nie zapewnia takiego katalogu maszyn.

Dla istniejącego nadzorcy zastosuj [protokół adaptera](worker-pool-templates.md#protokół-programu). Powiąż UUID z trwałym identyfikatorem maszyny i dysku. Wymagaj uwierzytelnionego kanału do rejestracji, np. izolowanego vsock z powiązaniem po stronie nadzorcy. Przed włączeniem puli potwierdź, że zatrzymanie zachowuje dysk i tożsamość, wznowienie nie podmienia obrazu, a usunięcie zwalnia również zasoby sieciowe. Nie udostępniaj gatewayowi bezpośredniego dostępu do gniazd zarządzających innymi maszynami.
