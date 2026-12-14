# Pule workerów na Dockerze i Boat

**Stan na 2026-12-14.** Wyłączoną pulę można zapisać przed uzupełnieniem połączenia workera. Kreator obsługuje automatyczne przygotowanie maszyny Boat bez nazwanej migawki i wspólny Tailscale dla obu trybów Boat oraz wszystkich hostów Dockera. Kod źródłowy obsługuje dodawanie pul Docker i Boat w ustawieniach, wybór hosta Dockera w webie, Desktopie i aplikacji mobilnej, sprawdzanie dostępu bez uruchamiania maszyny oraz szablony z pliku operatora. Dostępność w nightly, becie i stable sprawdź w [wydaniach](release.md).

## Zanim włączysz pulę

1. W trybie **Automatic** dla Boat [instalację wykonuje Canopy](worker-pool-boat-bootstrap.md). Dla pozostałych trybów przygotuj czysty obraz z binarką `canopy-worker` zgodną z gatewayem, Git, certyfikatami CA i CLI wybranego agenta. Sprawdź sumy kontrolne instalowanych plików. Worker działa jako użytkownik `canopy`, ma własny katalog domowy i prawo zapisu w `/workspace`. Projekt trafi tam po rejestracji. Nie umieszczaj projektu w obrazie.
2. [Skonfiguruj Tailscale raz dla wszystkich pul](worker-pools.md#tailscale-dla-pul). Przy połączeniu bezpośrednim ustaw dostępny z maszyny adres gRPC gatewaya z HTTPS. Dla certyfikatu własnego podaj także pełny odcisk SHA-256 w `fingerprint`, sprawdzony niezależnie. Dla adresu z publicznie zaufanym certyfikatem można pominąć odcisk. [Konfiguracja TLS i rejestracja](worker-config.md).
3. W Canopy utwórz profil Codexa lub Claude ze współdzielonym punktem końcowym API i kluczem. Użyj osobnego klucza z ograniczonym budżetem. Sprawdź, [jakie zmienne profilu otrzyma worker](worker-pool-isolation.md). Kod uruchamiany jako użytkownik workera może mieć dostęp do jego danych, a operator infrastruktury do dysku i pamięci maszyny.

Nie kopiuj katalogu domowego z innego workera. Sprawdź także wcześniejsze warstwy obrazu i zawartość migawki. Nie mogą zawierać `worker.json`, dziennika workera, loginów CLI, kluczy SSH, tokenów rejestracji ani plików z sekretami. Każde środowisko dostaje własny jednorazowy token przez stdin. Po rejestracji worker zapisuje prywatny plik `/home/canopy/.config/canopy/worker.json` z trybem `0600`. Wznowienie korzysta z tej samej tożsamości. Nie twórz obrazu ani kopii dla innego zadania z już zarejestrowanej maszyny.

Dla Tailscale w Dockerze i **Saved snapshot** umieść w `/usr/local/bin` aktualny `canopy-worker` z obsługą `pool-network`, `tailscale` i `tailscaled`. Użyj Linuksa z glibc, zapisywalnego `/tmp` i wolnego portu `127.0.0.1:9443`. [Dockerfile puli](../deploy/worker-pools/Dockerfile) kopiuje obie binarki Tailscale. Zbuduj obraz ponownie z aktualnym workerem. Zaktualizuj również stałego workera, jeśli to on obsługuje Docker. W migawce Boat potrzebne są też `systemd-run` i `runuser` do uruchomienia połączenia jako `canopy` poza sesją instalatora. Gateway przekazuje jednorazowy klucz dopiero po sprawdzeniu silnika i tożsamości kontenera. Przy bezpośrednim połączeniu z Dockerem na linuksowym gatewayu Canopy dodaje mapowanie `host.docker.internal:host-gateway` tylko dla takiego adresu.

## Dodawanie puli w Canopy

W **Settings → Workers → Worker pools** wybierz **Add worker pool**. Podaj nazwę i unikalny identyfikator. Po zapisaniu puli identyfikator i rodzaj infrastruktury są stałe. Sprawdź [profil i podpowiedziany adres gatewaya](worker-pools.md#połączenie-workera). Ogranicz pierwszą próbę do jednego projektu. Pusta lista projektów dopuszcza wszystkie projekty właściciela.

| Infrastruktura | Co podać | Co sprawdza gateway |
|---|---|---|
| [Docker](#docker) | Nazwę lokalnego obrazu, np. `canopy-pool:build-1`, liczbę CPU i pamięć. Wybierz **Docker host**. | `docker version` sprawdza dostęp do silnika linuksowego. `docker image inspect` potwierdza obecność lokalnego obrazu dla Linuksa. `docker info` podaje identyfikator silnika. Test nie pobiera obrazu ani nie tworzy kontenera. |
| [Boat · Automatic](#boat) | Rozmiar i klucz API Boat. | Przy wybranym Tailscale sprawdza autoryzację OAuth. Sprawdza w `GET /limits` możliwość przygotowania wzorca i uruchomienia kopii. Weryfikuje wydanie workera w GitHubie. |
| [Boat · Saved snapshot](#boat) | Nazwę własnej zapisanej migawki, np. `canopy-build-1`, rozmiar i klucz API Boat. | Gateway odczytuje [metadane migawki](https://docs.boat.dev/api/reference/snapshots/get-saved-snapshot) przez `GET /saved-snapshots/{name}`. Sprawdza nazwę i stan `ready`. Przy `saving` poczekaj i powtórz próbę, przy `failed` ponownie zapisz migawkę w Boat. |

Ustaw limit czasu i stawkę godzinową. Po uzupełnieniu połączenia możesz sprawdzić dostęp w kreatorze przed zapisem. Samo sprawdzenie dostępu nie uruchamia workera. Nie potwierdza zawartości obrazu, dostępu do gatewaya z nowej maszyny ani uprawnień do tworzenia i usuwania zasobów. **Osobne uruchomienie próbne tworzy rzeczywiste środowisko i może kosztować.** Po włączeniu puli przejdź przez [kontrolę wdrożenia](#kontrola-wdrożenia-i-odzyskiwanie).

Gateway przechowuje klucz Boat w postaci zaszyfrowanej. Przy edycji Canopy pokazuje, czy klucz jest zapisany, bez ujawniania wartości. Aby go zmienić, podaj nowy klucz. Pule dodane w ten sposób nie wymagają pliku z szablonami, pliku z kluczem Boat ani restartu gatewaya.

## Szablony z pliku operatora

Jeśli zarządzasz pulami przez [plik z szablonami](worker-pool-templates.md), ustaw w środowisku **gatewaya** `CANOPY_WORKER_POOLS` na bezwzględną ścieżkę do pliku JSON. Na Linuksie nadaj mu tryb `0600` i udostępnij użytkownikowi gatewaya. Gateway odrzuca pliki zapisywalne przez grupę lub innych użytkowników. Przykład zawiera dwie niezależne pule. Zostaw tylko potrzebne wpisy, podmień adres, profil oraz UUID projektu. Puste lub pominięte `projectIds` dopuszcza wszystkie projekty właściciela.

```json
[
  {
    "id": "docker-build",
    "name": "Docker Build",
    "driver": "docker",
    "image": "canopy-pool:build-1",
    "cpus": 2,
    "memoryMb": 4096,
    "gatewayUrl": "https://gateway.example.com:7443",
    "provider": "codex",
    "profileId": "build",
    "projectIds": ["de4b75af-3aa1-42b9-b924-3c7943ba0104"],
    "ttlMinutes": 60
  },
  {
    "id": "boat-build",
    "name": "Boat Build",
    "driver": "boat",
    "image": "canopy-build-1",
    "size": "default",
    "gatewayUrl": "https://gateway.example.com:7443",
    "provider": "codex",
    "profileId": "build",
    "projectIds": ["de4b75af-3aa1-42b9-b924-3c7943ba0104"],
    "ttlMinutes": 60
  }
]
```

Dla szablonów Boat z pliku zapisz sam klucz API w prywatnym pliku do 4096 bajtów dostępnym tylko dla użytkownika gatewaya (tryb `0600`). Ustaw `CANOPY_BOAT_API_KEY_FILE` na jego bezwzględną ścieżkę. Po zmianie plików uruchom gateway ponownie.

## Przygotowanie zależności

Domyślnie Canopy nie instaluje zależności. Jeśli szablon zawiera `"runSetup": true`, po przekazaniu projektu i przed udostępnieniem workera sterownik uruchamia `/usr/local/bin/canopy-setup` z obrazu. Skrypt działa jako użytkownik `canopy` w `/workspace/project`. Przykładowy plik dla zaufanego projektu z lockfile Bun i obrazem zawierającym Bun w systemowym `PATH`:

```sh
#!/bin/sh
set -eu
exec bun install --frozen-lockfile --ignore-scripts
```

Umieść plik w obrazie jako wykonywalny, z prawem zapisu tylko dla administratora. Przygotuj go do wielokrotnego uruchomienia po przerwaniu konfiguracji. Zwykłe wznowienie zachowanego workera nie uruchamia skryptu. Uwzględnij dostęp do sieci i ryzyko wykonania kodu projektu. Nie zapisuj sekretów w obrazie. W Boat polecenie ma limit 180 sekund, w Dockerze gateway czeka do 190 sekund. Po błędzie lub przekroczeniu czasu gateway zleca usunięcie niegotowego środowiska. Wyjście skryptu jest odrzucane.

## Docker

W kreatorze wybierz **Infrastructure → Docker → Docker host**. Wybór obowiązuje dla jednej puli, także przy zleceniach botów i agentów, tworzeniu rezerwy i późniejszym sprzątaniu. Telefon i przeglądarka przekazują ustawienia do gatewaya. Kontener powstaje na wybranym silniku, a następnie sam łączy się z adresem wskazanym w **Worker connection**.

| Docker host | Gdzie uruchamiany jest klient `docker` | Co skonfigurować |
|---|---|---|
| **Gateway** | Na gatewayu | Zapewnij dostęp do silnika dla konta usługi. Liczy się jego konfiguracja CLI, w tym `DOCKER_CONTEXT` lub `DOCKER_HOST`. Tak działają również dotychczasowe pule i szablony z pliku. |
| **Existing worker** | Na wybranym stałym workerze | Zaktualizuj i podłącz własnego workera do tego gatewaya. Zapewnij jego użytkownikowi dostęp do Dockera i obrazu. Gateway nie potrzebuje wówczas klienta Docker. |
| **Remote via SSH** | Na gatewayu, a na serwerze przez `docker system dial-stdio` | Podaj host, port (domyślnie 22), użytkownika i niezależnie zweryfikowany odcisk klucza hosta `SHA256:…`. Wklej osobny klucz prywatny OpenSSH lub PEM bez hasła. Na serwerze skonfiguruj pasujący klucz publiczny i dostęp do Dockera. |
| **Remote via TLS** | Na gatewayu, przez API silnika z obustronnym TLS | Podaj host zgodny z certyfikatem serwera i port (domyślnie 2376). Wklej certyfikat CA, certyfikat klienta oraz pasujący klucz prywatny w formacie PEM. Serwer musi ufać certyfikatowi klienta. |

Wpisuj samą nazwę DNS, IPv4 lub IPv6 bez nawiasów, schematu i portu. Gateway na Linuksie lub macOS łączy klienta z serwerem przez prywatne gniazdo uniksowe i izoluje konfigurację CLI od domyślnego kontekstu. Na gatewayu z Windows dostępne są **Gateway** i **Existing worker**. Decyduje system gatewaya, także gdy sterujesz pulą z innego urządzenia.

Klucz SSH do Dockera jest niezależny od [klucza projektu do Git](worker-pool-transfer.md) i odcisku TLS gatewaya. Sprawdź odcisk SSH z administratorem hosta. Gateway przechowuje poświadczenia w postaci zaszyfrowanej. Zmiana adresu lub portu wymaga ponownego podania wszystkich poświadczeń. Przy zmianie użytkownika lub odcisku SSH podaj klucz ponownie. Zmiana CA wymaga również ponownego podania certyfikatu klienta i klucza. Przejście na tryb bez poświadczeń usuwa zapisane klucze z puli.

**Dostępność i zmiany hosta.** Na liście widnieją stali, aktywni workerzy właściciela, którzy zgłosili obsługę tej funkcji. Status online oznacza łączność z Canopy. Dostęp do silnika i obrazu potwierdź przez **Check connection**. Możesz zapisać ustawienia z workerem offline. Nowe zlecenia czekają w kolejce bez rezerwacji kosztu, aż worker wróci. Test i ręczne wznowienie wymagają połączenia. Przekroczenie limitu oczekiwania automatyzacji może anulować zlecenie.

Przed utworzeniem kontenera Canopy zapisuje skrót identyfikatora silnika przy przydziale. Przy kolejnych operacjach sprawdza silnik i etykietę zadania. Utrata połączenia lub zmiana silnika nie potwierdza usunięcia kontenera. Przywróć dostęp do pierwotnego silnika, by Canopy mogło dokończyć sprzątanie. Nie zmieniaj kontekstu ani celu połączenia w trakcie pracy. Utrzymuj dostęp i ważność certyfikatów do końca wszystkich przydziałów.

Przed zmianą hosta, wymianą kluczy lub archiwizacją workera wyłącz pulę, anuluj kolejkę i zakończ wszystkie przydziały, również zatrzymane i w rezerwie. Gateway blokuje archiwizację hosta z otwartymi przydziałami. Awaryjne odwołanie dostępu pozostaje możliwe. Może wtedy być konieczne ręczne usunięcie zasobów przez administratora hosta, a przydział może pozostać bez potwierdzenia usunięcia.

### Obraz i izolacja

Klient `docker` musi być dostępny w `PATH` właściwego procesu. Użyj zaufanego silnika obsługującego kontenery linuksowe i limity cgroups. Samo uruchomienie standardowego obrazu gatewaya w Compose nie zapewnia takiego dostępu. Użyj wydzielonego silnika, najlepiej w trybie rootless, i lokalnego gniazda lub połączenia z uwierzytelnieniem i szyfrowaniem. Dostęp do zwykłego demona Dockera daje praktycznie uprawnienia roota na jego hoście. Oddziel sieć workerów od usług administracyjnych i ogranicz ruch wychodzący.

Rozszerz [obraz workera](deploy.md) o wymagane CLI dostępne dla UID i GID 10001. Instaluj je w systemowej ścieżce, np. `/usr/local/bin`. Następnie zbuduj [obraz puli](../deploy/worker-pools/Dockerfile) na silniku wskazanym w **Docker host**. W przykładzie `canopy-worker-cli:build-1` oznacza przygotowany przez operatora obraz bazowy.

```sh
docker build --build-arg WORKER_IMAGE=canopy-worker-cli:build-1 \
  -t canopy-pool:build-1 deploy/worker-pools
docker run --rm --network none --user 10001:10001 --entrypoint /bin/sh \
  canopy-pool:build-1 -ec 'test -w /workspace && canopy-worker --version && codex --version'
```

Sterownik wymaga lokalnej kopii obrazu (`--pull=never`). W produkcji przypnij sprawdzony obraz przez digest. Kontener `canopy-pool-<UUID>` ma etykietę `dev.canopy.pool.job`, limity CPU, pamięci i liczby procesów, wyłączone dodatkowe uprawnienia Linuksa i `no-new-privileges`. Sterownik nie publikuje portów i nie montuje katalogów hosta ani gniazda Dockera. Ograniczenia mogą wykluczać narzędzia wymagające specjalnych uprawnień jądra. Sprawdź działanie wybranego trybu izolacji agenta przed udostępnieniem puli.

Pusty kontener czeka na rejestrację najwyżej przez `ttlMinutes`. Po udanej rejestracji uruchamia workera również przy każdym kolejnym starcie. Zatrzymanie zachowuje warstwę zapisywalną i anonimowy wolumen `/home/canopy` obrazu bazowego. Usunięcie kontenera usuwa oba. Po rejestracji kontener uruchamia workera przez `timeout -k 10` z pozostałym czasem. Obraz musi zawierać narzędzie `timeout` z GNU coreutils lub zgodne. Po przekroczeniu czasu wysyła ono SIGTERM, a po 10 sekundach może zakończyć proces przymusowo. Przy wznowieniu zaczyna się nowy okres. Ten dodatkowy mechanizm działa także po utracie łączności z gatewayem. Przerwa w działaniu gatewaya może opóźnić odebranie wyników i usunięcie kontenera. Monitoruj również zajętość dysku.

## Boat

W kreatorze wybierz **Boat**, a następnie sposób przygotowania maszyny. Domyślna opcja **Automatic** w nowych pulach korzysta z [kopii zatrzymanej maszyny](https://docs.boat.dev/evals#free-trial-fork-instead-of-a-saved-snapshot). Pozwala ominąć wymóg tworzenia nazwanych migawek na aktywnym [okresie próbnym](https://docs.boat.dev/free-trial) oraz w planie 20 USD. Konto musi mieć możliwość uruchamiania maszyn. Przy `subscription_required` sprawdź rozliczenia w Boat. Canopy nie uruchamia subskrypcji ani nie zmienia planu. W czasie okresu próbnego wybierz **Small** lub **Default** i limit do 120 minut.

### Automatic

1. Podaj klucz do jednego środowiska testowego. Sprawdź [zakresy klucza](https://docs.boat.dev/api-keys/scopes). Potrzebne są `account.read`, `sandbox.read`, `sandbox.create`, `sandbox.fork`, `sandbox.stop`, `sandbox.resume`, `exec` oraz możliwość usuwania własnych maszyn i odczytu stanu usuwania. Zacznij od `sandbox.delete-own`. Nie udostępniaj dostępu do rozliczeń. Ustaw osiągalny adres gatewaya oraz profil agenta.
2. **Check connection** odczytuje limity i [weryfikuje wydanie workera](worker-pool-boat-bootstrap.md). Dla gatewaya ze źródeł konieczne jest przypięcie wersji i SHA-256. Test zakłada przygotowanie od zera. Sprawdza dwa starty, wolne miejsce, rozmiar i czas wliczony w plan.
3. Pierwsze zlecenie, **Test worker** lub utworzenie rezerwy uruchamia prywatny wzorzec z `noEnv`, wyłączonym monitoringiem i automatycznym zatrzymaniem po najwyżej 10 minutach. Gateway przygotowuje workera, Git i CLI profilu. Sprawdza zapis dysku po zatrzymaniu. Wzorzec nie otrzymuje tokenu rejestracji, sekretów profilu ani projektu. Opcja własnego skryptu przygotowującego zależności wymaga trybu **Saved snapshot**.
4. Gateway tworzy kopię przez `POST /sandboxes/{id}/fork`. Przed przekazaniem tokenu sprawdza właściciela, widoczność i limit czasu. Przygotowanie i pierwsza kopia zużywają wspólny limit czasu. Dwa starty wymagają tylko jednego miejsca, ponieważ wzorzec jest już zatrzymany przy uruchamianiu kopii. Kolejne przydziały korzystają z tego samego wzorca. Każda kopia otrzymuje własną tożsamość. Usunięcie workera po teście pozostawia zatrzymany wzorzec.
5. Po wygaśnięciu dysku, usunięciu wzorca lub zmianie wersji workera Canopy przygotowuje wzorzec ponownie przy następnym przydziale. Nie wznawiaj ręcznie wzorca. Zmiana identyfikatora operacji zatrzymania blokuje klonowanie. Po sprawdzeniu zasobu usuń zmieniony wzorzec w Boat i ponów zlecenie.

**Edit pool** i **Delete pool** wymagają wcześniejszego usunięcia wzorca przez gateway. Zachowaj działający klucz do czasu zakończenia operacji. Po odwołaniu klucza podaj zamiennik, który widzi dokładnie tę samą maszynę i może ją usunąć. Przy błędzie usuwania konfiguracja pozostaje dostępna do ponowienia. **Edit policy** i wyłączenie puli zachowują wzorzec.

Przed startem Canopy sprawdza dostępny czas i liczbę startów w planie. Przy braku potwierdzenia nie korzysta automatycznie z płatnych nadwyżek. Odczyt limitów nie rezerwuje środków u dostawcy. Równoległe użycie konta może zmienić cenę między sprawdzeniem a startem. Budżet puli obejmuje szacowany czas pracy, a dodatkowe opłaty kontroluj w Boat.

### Saved snapshot

Ten tryb pozostaje domyślny dla istniejących pul ze wskazaną migawką oraz szablonów operatora z pliku. Zapis nowych migawek zależy od planu.

Użyj wydzielonego konta i klucza API z [ograniczonymi uprawnieniami](https://docs.boat.dev/api-keys/scopes). Test dostępu wymaga `snapshot.read` dla źródła migawki. Do pracy sterownik potrzebuje także tworzenia i odczytu maszyn, wykonywania poleceń, zatrzymywania, wznawiania, usuwania oraz odczytu operacji usuwania. Przy rotacji sprawdź, czy nowy klucz może usunąć wcześniejsze zasoby. Nie wpisuj klucza do JSON ani do obrazu.

Przygotuj własną [zapisaną migawkę](https://docs.boat.dev/platform-guide/templates-and-sizing) z czystej maszyny Ubuntu z systemd, bez sekretów konta (`noEnv`). Tworzenie maszyn i przechowywanie migawek może kosztować. Sprawdź [plan i limity](https://docs.boat.dev/pricing). Rozmiar `size` to `small`, `default`, `large` albo `xlarge`. Przygotuj zweryfikowaną binarkę workera dla architektury maszyny oraz [plik usługi](../deploy/worker-pools/canopy-worker.service). Na czystej maszynie wykonaj jako administrator poniższe polecenia z katalogu, do którego przesłano oba pliki.

```sh
useradd --create-home --user-group --shell /bin/bash canopy
install -d -o canopy -g canopy -m 0700 /workspace
install -m 0755 canopy-worker /usr/local/bin/canopy-worker
install -m 0644 canopy-worker.service /etc/systemd/system/canopy-worker.service
systemctl daemon-reload
systemctl disable --now canopy-worker.service
runuser -u canopy -- test -w /workspace
runuser -u canopy -- /usr/local/bin/canopy-worker --version
runuser -u canopy -- codex --version
```

Zapisz migawkę z wyłączoną usługą i podaj jej nazwę w `image`. Zamknij maszynę przygotowawczą. Sterownik tworzy prywatną maszynę z `noEnv: true`, wyłącza monitoring poleceń Boat i włącza migawki dysku. Wysyła token przez pole `stdin` w żądaniu HTTPS do [API Boat](https://docs.boat.dev/api/v1). Rejestracja działa jako `canopy`. Po sukcesie sterownik włącza i uruchamia usługę. Sterownik korzysta z uprawnień administratora do zarządzania usługą. Proces workera działa bez tych uprawnień.

Przy tworzeniu i wznowieniu sterownik ustawia automatyczne zatrzymanie po `ttlMinutes` (5–1440 minut, domyślnie 60). Przed rejestracją i wznowieniem pracy sprawdza limit zwrócony przez Boat. Czas oczekiwania w puli zużywa część tego limitu. Sterownik nie przedłuża go w trakcie pracy. Nie uruchamiaj na tej samej maszynie zintegrowanych agentów Boat, które mogą przedłużać termin. Zatrzymanie zapisuje dysk, a krótkie wznowienie może także zachować działające procesy. Po dłuższej przerwie usługę uruchamia systemd. [Zasady przechowywania dysku](https://docs.boat.dev/snapshots/stop) zależą od Boat. Nie traktuj go jako kopii zapasowej.

## Kontrola wdrożenia i odzyskiwanie

Włącz wybraną pulę. Zacznij od jednego równoległego zadania bez maszyn w rezerwie. Sprawdź na projekcie testowym rejestrację, dostępność profilu, zapis w workspace, zatrzymanie, ponowne połączenie z zachowaniem pliku i usunięcie zasobu. Gotowość maszyny w panelu dostawcy nie gwarantuje jeszcze połączenia workera z gatewayem.

Po utracie odpowiedzi podczas tworzenia szukaj zasobu po UUID pierwotnej alokacji. W Dockerze użyj etykiety `dev.canopy.pool.job`, w Boat `canopy.job`. Boat dodatkowo deduplikuje żądania z tym samym `Idempotency-Key` przez 24 godziny. Przydział maszyny z rezerwy zachowuje jej pierwotny UUID. Nie zmieniaj nazw kontenerów ani etykiet. Przed zmianą lub usunięciem szablonu albo zmianą konta dostawcy zakończ wszystkie jego dzierżawy, także zatrzymane. Jeśli szablon już się zmienił, przywróć poprzednią konfigurację na czas sprzątania.

Jeśli rejestracja została przerwana, nie kopiuj konfiguracji z działającej maszyny i nie ponawiaj zużytego tokenu. Sprawdź unieważnienie poprzedniego dostępu oraz usunięcie maszyny. Zatrzymanie Boat może czekać na zapis dysku. Sterownik nie wymusza zatrzymania kosztem utraty zmian. Usuwanie w Boat jest asynchroniczne. Po błędzie lub przekroczeniu czasu sprawdź operację w panelu dostawcy i potwierdź usunięcie danych.
