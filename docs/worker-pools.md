# Workery na żądanie

Status (2026-12-26, kod źródłowy). Z widoku [Autoresearch](autoresearch.md#worker-dane-i-wyniki)
właściciel może zamówić maszynę do **Web sources** lub **Experiment** w projekcie.
Okno przydziału przyjmuje wyłącznie wersję projektu zapisaną w Git. Po przygotowaniu
workera właściciel wybiera model, sprawdza plan i rozpoczyna badanie.
W [eksperymencie rozproszonym](autoresearch.md#maszyny-z-puli) można zamiast tego
zamówić do siedmiu dodatkowych maszyn z jednej puli. Odbywa się to po zatwierdzeniu
startu przez właściciela, gdy pierwsza partia jest gotowa do pomiaru. Gateway wiąże
żądania z badaniem, sprawdza wersję puli i Git HEAD stałego źródła. Stosuje przydziały
właściciela i limit szacowanego kosztu maszyn. Osobno wskazane wejścia mogą pochodzić
spoza commitu. Gateway odbiera wybrane pliki wynikowe na głównego workera. Po zakończeniu
lub zatrzymaniu badania kieruje jego własne przydziały do [odzyskiwania](worker-pool-recovery.md)
lub wstrzymania zgodnie z polityką puli. Ręcznie wskazane maszyny pozostają pod
kontrolą ich dotychczasowych przydziałów.
**Scenario file** korzysta z istniejącego workera z zainstalowanym programem.
Dostępność zależy od [wydania](release.md).

**Stan na 2026-12-27.** W kodzie źródłowym wszystkie osiem środowisk z kreatora ma sterowniki w gatewayu. Nowe [pule EC2 i Hetznera](worker-pool-cloud.md) domyślnie przygotowują Ubuntu oraz tunel SSH. Kreator podpowiada adres gatewaya i pozwala zapisać wyłączoną pulę przed skonfigurowaniem połączenia workera. Dla pozostałych trybów Canopy dobiera trasę i może korzystać z jednej [konfiguracji Tailscale właściciela](#tailscale-dla-pul). Nowe pule Boat w kreatorze domyślnie przygotowują prywatny wzorzec do klonowania. W kodzie źródłowym Canopy z SQLite właściciel może skonfigurować pulę w kreatorze na komputerze lub telefonie, wybrać [hosta Dockera](worker-pool-drivers.md#docker), a przy przydziale workera wybrać migawkę workspace’u lub klon z serwera Git przez SSH. Lista pul pokazuje zajęte miejsca, rezerwę, hosta i szacowane koszty. W ustawieniach można skonfigurować SSH projektu przed pierwszym przydziałem. Boty i agenci mogą [uruchamiać zadania w puli](#delegowanie-pracy) na zasadach wybranych przez właściciela. Dostępność w nightly, beta i stable sprawdź w [wydaniach](release.md).

Pula określa, gdzie Canopy może uruchomić workera, ile środowisk może działać naraz i co zrobić z wynikami po pracy. Worker do pracy dostaje czyste środowisko, własną tożsamość i katalog jednego projektu. Można w nim prowadzić kilka wątków. Po zakończeniu przydziału maszyna nie wraca do rezerwy.

## Dodanie puli w Canopy

Właściciel gatewaya otwiera w webie lub Desktopie **Settings → Workers → Worker pools → Add worker pool**. Kreator zapisuje ustawienia bez pliku JSON i restartu gatewaya. Na [sparowanym telefonie](mobile.md#zarządzanie-pulami-na-telefonie) otwórz **Settings → Workers → Manage pools → Add worker pool**. Możesz też zacząć w szczegółach projektu, w sekcji **Workspaces → Manage pools**.

W trybie **Automatic** dla EC2, Hetznera i Boat maszynę przygotuje Canopy. Dla innych wariantów przygotuj czysty obraz z workerem Canopy, Git i CLI wybranego agenta. Do uruchomienia workera potrzebujesz profilu Claude lub Codexa ze współdzielonym kluczem API i połączenia z gatewayem.

1. **Pool access**. Nazwij pulę i sprawdź jej identyfikator. Wybierz na początek jeden projekt testowy. Zgoda na wszystkie projekty obejmuje też przyszłe projekty właściciela. Automatyzacja jest domyślnie wyłączona.
2. **Infrastructure**. Wybierz środowisko i podaj parametry obrazu, zasoby, stawkę i wymagane poświadczenia. Zmiana środowiska w trakcie tworzenia czyści poprzednie pola dostawcy. Po wybraniu Dockera wskaż w **Docker host** gateway, stałego workera albo zdalny silnik przez SSH lub TLS. W Boat wybierz **Automatic** lub **Saved snapshot**. Dla Dockera i Boat z zapisaną migawką można włączyć skrypt przygotowujący zależności po skopiowaniu projektu.
3. **Worker connection**. Sprawdź profil agenta i sposób połączenia z gatewayem. Ustaw maksymalny czas pracy od 5 minut do 24 godzin. [Jak działa połączenie](#połączenie-workera)
4. **Pool policy**. Ustaw liczbę miejsc, rezerwę, zachowanie po bezczynności, retencję i budżet. Na początek zostaw jedno miejsce i zero maszyn w rezerwie.
5. **Automation** pojawia się po zaznaczeniu **Allow automation** w pierwszym kroku. Wybierz [uprawnienia, źródło kodu i koszt zadania](#delegowanie-pracy).
6. **Review**. Sprawdź zakres dostępu i szacowany koszt. Jeśli połączenie jest kompletne, możesz je sprawdzić przez **Check connection**. Wybierz **Add worker pool**. Nowa pula pozostaje wyłączona.

| Środowisko | Co przygotować |
|---|---|
| [Docker](worker-pool-drivers.md#docker) | Dostęp do linuksowego silnika Docker przez wybrany host, lokalny obraz na tym silniku, limity CPU i pamięci |
| [Boat](worker-pool-drivers.md#boat) | Rozmiar i klucz API. Tylko przy **Saved snapshot** podaj również nazwę gotowej migawki |
| [Kubernetes](worker-pool-templates.md#kubernetes) | Adres API, certyfikat CA, token, namespace, obraz ze skrótem SHA-256 |
| [Proxmox](worker-pool-templates.md#proxmox) | Numer szablonu VM, adres i konto SSH, klucz prywatny, zaufane klucze hosta i skrypt na węźle |
| [AWS EC2](worker-pool-cloud.md) | Klucze AWS z uprawnieniami EC2 i region z domyślną VPC. Domyślnie `eu-central-1` i `t3.medium` |
| [Hetzner Cloud](worker-pool-cloud.md) | Token projektu z prawem zapisu. Domyślnie `nbg1` i `cpx22` |
| [Daytona](worker-pool-cloud.md) | Projekt, region, obraz, rozmiar dysku, klucz API |
| [E2B](worker-pool-cloud.md) | Szablon, identyfikator kompilacji, klucz API |

Do nowych pul z kreatora nie trzeba instalować adapterów na gatewayu. Przy EC2 i Hetznerze **Automatic** korzysta z płatnego publicznego IPv4 i zezwala na SSH tylko z adresu gatewaya. Canopy ustawia zerową rezerwę i usuwanie maszyny po zwrocie pracy. **Private network** pojawia się przy tworzeniu puli, gdy gateway ma też program operatora. Istniejące pule z takim programem nadal wymagają oryginalnej ścieżki i stanu. [Wymagania i koszty](worker-pool-cloud.md)

### Połączenie workera

**Agent profile** określa, jak agent łączy się z modelem. Worker z puli nie ma dostępu do logowania CLI z Twojego komputera. Dostaje [klucz API i sekrety wybranego profilu](worker-pool-isolation.md#co-trafia-na-maszynę). Warto użyć osobnego klucza z limitem wydatków. Jeśli pasuje tylko jeden profil, kreator wybiera go wstępnie dla nowej puli. Przy kilku profilach wybierz jeden lub odłóż decyzję przez **Set up later**.

W webie i Desktopie **Add agent profile** pozwala dodać profil bez opuszczania kreatora. Wybierz Codex lub Claude oraz zgodne proxy z kluczem API. Jeśli go brakuje, wybierz **Add proxy**. Canopy zapisuje nowy profil w Providers bez przypisywania go do stałych workerów. Profil i proxy pozostaną zapisane również po anulowaniu kreatora.

**Automatyczne EC2 i Hetzner** łączą się przez tunel SSH zestawiany z gatewaya. Gateway sprawdza swój publiczny IPv4 w `checkip.amazonaws.com`. Zostaw go włączonego. Nie musisz wystawiać portu, włączać Network access ani podawać adresu lub certyfikatu.

W pozostałych trybach **Automatic** dobiera połączenie przy zapisie nowej puli. Dla Dockera na gatewayu preferuje adres LAN lub, przy dostępie ze wszystkich sieci, adres hosta kontenera. Gdy nie ma takiej trasy oraz dla pozostałych środowisk wybiera skonfigurowany Tailscale. Bez wspólnej konfiguracji **Automatic** wybiera połączenie bezpośrednie. W **Worker connection** możesz też jawnie wskazać **Direct** lub **Tailscale**. Pula zapamiętuje wybrany rodzaj połączenia. Dodanie wspólnej konfiguracji nie przełącza istniejących pul.

**Direct** pokazuje adres HTTPS z ustawień połączenia workerów lub pierwszy odpowiedni adres z [Network access](network-access.md). Dla adresów ogłaszanych przez gateway kreator pobiera również odcisk certyfikatu. Jeśli brakuje adresu, w webie i Desktopie możesz włączyć dostęp sieciowy przyciskiem **Turn on network access**. Ta zmiana dotyczy całego gatewaya.

Przy bezpośrednim połączeniu sprawdź, czy środowisko ma trasę do wybranego adresu. Przykładowo maszyna w Boat może nie mieć dostępu do Twojej sieci lokalnej. W **Set address and certificate manually** możesz podać inny adres HTTPS z portem gRPC, bez ścieżki i danych logowania. Zmiana adresu resetuje odcisk. Przy własnym certyfikacie sprawdź odcisk SHA-256 niezależnie. Pula zapamiętuje zapisane połączenie. Po zmianie adresu lub certyfikatu wybierz **Edit pool** i sprawdź ustawienia.

Wyłączoną pulę możesz zapisać bez profilu lub adresu. Wybierz **Edit pool**, aby uzupełnić brakujące dane przed sprawdzeniem połączenia, testem lub włączeniem puli. Przy edycji Canopy zachowuje odłożony wybór profilu. [Szablony operatora](worker-pool-templates.md) wymagają kompletnych danych.

### Tailscale dla pul

Właściciel konfiguruje dostęp raz na gatewayu. Obejmuje on Docker na każdym obsługiwanym hoście, oba tryby Boat, prywatne pule AWS EC2 i Hetzner Cloud, Kubernetes, Proxmox, Daytona i E2B. Szablony operatora z pliku zachowują własne połączenie bezpośrednie.

1. Zaloguj komputer gatewaya do Tailscale. Włącz [Network access](network-access.md) i dopuść Tailscale. Gateway musi widzieć własny adres IP Tailscale i mieć dostęp HTTPS do `api.tailscale.com`. Zanotuj port gRPC dla reguł dostępu.
2. W [regułach dostępu](https://tailscale.com/docs/features/access-control) utwórz `tag:canopy-worker`. Ogranicz jego ruch do portu TCP gatewaya. Sprawdź też ogólne reguły zezwalające na cały ruch. Procesy użytkownika workera i operator środowiska mogą mieć dostęp do jego lokalnego gniazda lub pamięci.
3. W [Trust credentials](https://console.tailscale.com/admin/settings/trust-credentials) utwórz [klienta OAuth](https://tailscale.com/docs/features/oauth-clients) z prawem zapisu `auth_keys` tylko dla tego tagu. W **Worker pools → Set up Tailscale** lub w kroku **Worker connection** wklej sekret. Gateway sprawdza autoryzację i zapisuje sekret w postaci zaszyfrowanej, osobno od danych pul. Zapis obowiązuje również po anulowaniu kreatora.
4. Sprawdź adres w kreatorze. Canopy pobiera IP i odcisk TLS z aktywnego nasłuchu gatewaya. **Check connection** sprawdza autoryzację bez dodawania urządzenia. **Test worker** uruchamia maszynę i może kosztować.
5. Przy wymianie sekretu otwórz **Manage Tailscale**. Kolejne uruchomienia korzystają z nowego sekretu. Usunięcie go wymaga uprzedniego przełączenia lub usunięcia wszystkich korzystających z niego pul, również wyłączonych. Nieużywanego klienta unieważnij też w Tailscale.

[Boat Automatic](worker-pool-boat-bootstrap.md#tailscale) instaluje narzędzia samodzielnie. Dla [Dockera i zapisanej migawki Boat](worker-pool-drivers.md) przygotuj zgodny obraz. Dla pozostałych środowisk sprawdź [wymagania obrazu i węzła](worker-pool-templates.md#tailscale). Tailscale zapewnia połączenie workera z gatewayem od chwili rejestracji. Zarządzanie maszyną wymaga osobnego dostępu do dostawcy. W trybie **Private network** dla [EC2 i Hetznera](worker-pool-cloud.md) potrzebna jest prywatna trasa SSH, np. przez router podsieci.

Gateway przekazuje do zaufanego środowiska jednorazowy klucz ważny przez pięć minut. Worker dołącza jako tymczasowe urządzenie z automatycznym zatwierdzeniem. Przed rejestracją sprawdza odcisk certyfikatu gatewaya. Przy wznowieniu Canopy odtwarza trasę z zachowaniem tożsamości workera. Niedostępny Tailscale blokuje uruchomienie. Po zmianie certyfikatu ponownie zapisz pulę.

### Sprawdzenie i włączenie

Na liście **Worker pools** sprawdź stan puli i hosta. **Enabled** oznacza, że pula przyjmuje zlecenia. Jeżeli wybrany host Dockera jest offline, zlecenie czeka na ponowne połączenie. Rezerwa i testy zajmują miejsca w limicie puli. **View workers** pokazuje przydziały danej puli, a **View details** w webie i Desktopie rozwija parametry maszyny, dostęp do projektów i zasady automatyzacji. Na telefonie dotknij nazwy puli.

Dla puli utworzonej w Canopy otwórz menu **…** przy jej nazwie, aby zmienić politykę, wykonać test lub usunąć pulę. Przed zapisem ustawień aktywnej puli sprawdź ostrzeżenie o opłatach przy przycisku zapisu.

- **Check connection** sprawdza dostęp gatewaya do infrastruktury bez tworzenia workera. Zakres zależy od dostawcy. Na przykład Docker potwierdza dostęp do silnika i lokalnego obrazu, a Boat sprawdza limity i wydanie workera w trybie automatycznym albo stan wskazanej migawki. Ten krok nie sprawdza połączenia z wnętrza przyszłej maszyny.
- **Test worker** po zapisaniu puli i potwierdzeniu kosztów tworzy rzeczywistą maszynę, również w wyłączonej puli. Zajmuje miejsce i rezerwuje budżet na pełny czas pracy. Maszyna otrzymuje profil agenta wraz z jego kluczem i sekretami. Gateway sprawdza rejestrację, połączenie, zastosowanie konfiguracji i dostępność profilu. Pomija kopiowanie projektu i skrypt przygotowawczy. Następnie usuwa maszynę. Stan **Passed** wymaga zakończenia usuwania. W Boat **Automatic** Canopy pozostawia zatrzymany wzorzec do kolejnych przydziałów. Anulowanie testu też uruchamia usuwanie. Jeśli operacja się przeciąga, sprawdź zasoby u dostawcy.
- W **Edit policy** włącz **Enable pool** i zapisz. Rezerwa większa od zera może od razu generować koszty. W nowym wątku otwórz menu workera, wybierz **Request a worker on demand**, sprawdź pulę, koszt i [źródło projektu](#jak-projekt-trafia-na-maszynę). Możesz zamknąć okno i śledzić przydział w ustawieniach. Gdy okno pozostaje otwarte, Canopy wybiera gotowy workspace i pozostawia szkic do wysłania.

### Edycja, zmiana kluczy i usuwanie

**Edit pool** pozwala zmienić konfigurację i zastąpić klucze. Gateway szyfruje poświadczenia infrastruktury i zwraca jedynie nazwy zapisanych pól. Puste pole przy edycji zachowuje wartość. Opcjonalny token sesji AWS można usunąć osobno. Po zmianie serwera lub certyfikatu CA Kubernetes ponownie podaj token, a po zmianie połączenia Proxmox ponownie podaj klucz SSH. Zmiana identyfikatora puli lub rodzaju infrastruktury wymaga nowej puli.

Przed edycją lub **Delete pool** wyzeruj rezerwę, zakończ albo anuluj oczekujące żądania, odbierz wyniki i usuń wszystkie maszyny, także zatrzymane. Zaplanuj odnowienie wygasających poświadczeń z wyprzedzeniem. Usunięcie puli usuwa jej ustawienia i zapisane poświadczenia. Projekt i własny obraz pozostają na miejscu. W trybie Boat **Automatic** przed zmianą konfiguracji lub usunięciem puli Canopy usuwa przygotowany przez siebie wzorzec. Limity w **Edit policy** można zmieniać również w trakcie pracy. Jeśli ktoś zapisał nowsze ustawienia, otwórz pulę ponownie. Zmiana konfiguracji wymaga nowego podglądu przed transferem.

Operator nadal może dostarczyć [katalog szablonów z pliku](worker-pool-templates.md) przez `CANOPY_WORKER_POOLS`, również dla [własnej infrastruktury](worker-pool-templates.md#protokół-programu). W UI edytuje się tylko politykę takich pul. Używaj różnych identyfikatorów dla obu źródeł. Zapisana pula ma pierwszeństwo, jeśli później w pliku pojawi się ten sam identyfikator.

## Jak projekt trafia na maszynę

W nowym wątku otwórz menu workera i wybierz **Request a worker on demand**. W **Project source** wybierz, skąd ma pochodzić kod. W obu trybach istniejący workspace projektu na stałym workerze wyznacza miejsce powrotu wyników. Przed zatwierdzeniem sprawdź hosta, zakres transferu i szacowany koszt pełnego uruchomienia. Worker otrzyma też klucz i sekrety profilu agenta. Wybierz zaufane środowisko.

### Clone via SSH

Wybierz ten tryb, gdy chcesz pracować na wersji z serwera Git, także przy wyłączonym komputerze z lokalnym projektem. Konfigurację zapisuje się raz dla projektu. Tego samego klucza można używać przy przydziałach z różnych pul.

W webie i Desktopie wybierz **Manage project SSH** na liście pul albo w kroku **Automation** po wybraniu **Clone via SSH**. Wyszukaj projekt na tym gatewayu. W kreatorze lista obejmuje tylko projekty dopuszczone do puli. Zapis połączenia SSH obowiązuje we wszystkich pulach projektu, nawet jeśli anulujesz edycję puli.

1. W ustawieniach SSH wybierz **Generate key**. Możesz też zacząć w nowym wątku przez **Clone via SSH → Set up SSH → Generate key**. Na telefonie w szczegółach projektu otwórz **Workspaces → Manage pools → Manage SSH settings → Generate key**. Canopy utworzy dla tego projektu klucz Ed25519. Skopiuj **Public deploy key**.
2. Dodaj klucz publiczny do wybranego repozytorium i pozostaw wyłączone prawo zapisu. Na GitHubie otwórz **Settings → Deploy keys → Add deploy key**. Na GitLabie otwórz **Settings → Repository → Deploy keys**. Dla własnego serwera Git skonfiguruj analogiczny dostęp tylko do odczytu.
3. W Canopy wpisz adres SSH, np. `git@github.com:org/repo.git` lub `ssh://git@git.example.org:2222/grupa/projekt.git`, oraz gałąź, np. `main`. Połączenie wykonuje gateway. Musi mieć dostęp do serwera i portu SSH.
4. Wybierz **Get fingerprint**. Porównaj cały odcisk SHA-256 serwera z wartością opublikowaną przez dostawcę lub uzyskaną od administratora osobnym kanałem. Potwierdź zgodność i kliknij **Check and save**. Sprawdzenie odczytu gałęzi nie uruchamia workera.
5. Sprawdź adres, gałąź i SHA commitu. Wybierz **Workspace for results** z tym samym repozytorium. Zatwierdź commit i wybierz **Clone and start worker**. Kolejnym razem wystarczy wybrać **Clone via SSH** i sprawdzić bieżący commit.

Gateway pobiera przez SSH płytki klon wybranej gałęzi i przekazuje workerowi paczkę obiektów Git. Worker odtwarza w `/workspace/project` dokładnie zatwierdzony commit i zapisuje adres `origin`. Klucz prywatny pozostaje na gatewayu. Worker nie otrzymuje przez tę funkcję uprawnień do późniejszego pobierania lub wysyłania zmian. Jeśli gałąź zmieniła się od podglądu, żądanie kończy się błędem. Otwórz je ponownie i sprawdź nowy commit. Przygotowanie maszyny do tego momentu może już generować koszt.

**Klon zawiera wszystkie pliki śledzone w tym commicie.** Canopy nie skanuje ich pod kątem sekretów w trybie SSH. Upewnij się, że można je udostępnić workerowi. Lokalne zmiany i niewypchnięte commity pozostają na stałym workerze. Przed zwrotem wyników połącz go z gatewayem i w razie potrzeby pobierz tam brakujący commit. Canopy nie wykonuje automatycznego `git push`.

W **Edit SSH settings** (na telefonie **Manage SSH settings**) możesz zmienić repozytorium lub gałąź. **Replace key** i **Delete key** usuwają poprzedni klucz i ustawienia z Canopy. Usuń również wpis po stronie serwera Git. Po wymianie dodaj nowy klucz publiczny i skonfiguruj połączenie ponownie. Zmiany wymagają zakończenia lub anulowania oczekujących i trwających klonowań.

[Format, limity i wymagania obrazu workera](worker-pool-transfer.md#klonowanie-gałęzi-przez-ssh)

### Copy workspace

Wybierz tę domyślną opcję, jeśli potrzebujesz zmian, których nie ma jeszcze na serwerze Git. Po sprawdzeniu podglądu wybierz **Copy and start worker**.

Źródłem jest aktywny workspace Git na stałym workerze tego samego gatewaya. Musi być dostępny podczas podglądu i przygotowania kopii. Wybierz katalog projektu, z którego chcesz pracować. Nie ma ciągłej synchronizacji.

- Domyślnie worker dostaje w `/workspace/project` bieżący commit z tym samym SHA, metadanymi autora i nazwą gałęzi. Starsza historia, adresy remote, hooki i loginy Git zostają na źródle. Nie trzeba publikować commitu na serwerze Git.
- **Include local changes and untracked files** dodaje bieżące wersje plików z dysku, usunięcia i nowe pliki. Na celu zmiany pozostają poza indeksem. Użyj **Current checkout**, bo osobne drzewo robocze z commitu nie zawiera tych zmian.
- Przejrzyj wykluczenia. Ignorowane pliki nieśledzone są pomijane. Podejrzane zmiany pozostają lokalnie, a wykrycie sekretu w samym commicie blokuje transfer. Skaner nie rozpoznaje wszystkich sekretów. Upewnij się, że możesz udostępnić projekt operatorowi maszyny.
- Po potwierdzeniu źródło sprawdza ponownie skrót wybranego stanu. Jeśli stan się zmienił, ponów podgląd. Gateway przekazuje zweryfikowane dane przez łącza workerów. Po skopiowaniu opcjonalny skrypt z obrazu może przygotować zależności.

[Format kopii i ograniczenia Git](worker-pool-transfer.md) · [Co otrzymuje profil workera](worker-pool-isolation.md) · [Skrypt przygotowawczy](worker-pool-drivers.md#przygotowanie-zależności)

## Jak odebrać wyniki

| Polityka po bezczynności | Co robi Canopy |
|---|---|
| **Stop the worker** (domyślna) | Zatrzymuje maszynę z zachowaniem dysku. Nowa tura istniejącego wątku może ją wznowić. Po okresie retencji Canopy może ją uruchomić, aby odebrać wyniki. |
| **Delete after transferring work back** | Próbuje przenieść wątki, sesje i stan Git do osobnych drzew roboczych na pierwotnym workerze. Automatyczne usunięcie wymaga potwierdzenia wyników. |

W obu przypadkach oryginalny katalog projektu pozostaje bez zmian. Przejrzyj zwrócone drzewo i sam zdecyduj, które zmiany scalić. Jeżeli źródło jest offline, stan plików się zmienił lub wyników nie można potwierdzić, Canopy zatrzymuje maszynę z ostrzeżeniem. Wznów ją i użyj **Move to another worker…** w menu wątku. Najpierw zabezpiecz pliki poza projektem i potrzebne artefakty generowane. **Delete worker** jest ręcznym usunięciem wraz z danymi i nie wykonuje transferu.

Retencja u dostawcy może być krótsza od ustawionej w Canopy. Monitoruj też dyski zatrzymanych maszyn. [Kryteria bezczynności, potwierdzanie wyników i sytuacje wymagające interwencji](worker-pool-recovery.md).

## Kolejka, czas i koszty

Przy stanie **Queued** gateway wskazuje przyczynę oczekiwania pierwszego zlecenia. Gdy host wróci lub zwolni się miejsce, Canopy samo ponowi próbę. Przy braku budżetu sprawdź limit miesięczny w **Edit policy**. W wyłączonej puli **Resume worker** pozostaje niedostępne do jej włączenia. Wskazówki dotyczące odzyskania plików pojawiają się przy zatrzymanym workerze.

**No hourly estimate** oznacza brak dodatniej stawki. W takim przypadku limity kosztów nie ograniczają opłat za nowe uruchomienia. Dostawca może nadal naliczać opłaty. Sprawdź jego cennik i wpisz stawkę w ustawieniach infrastruktury.

- Gdy worker kończy wymianę komunikatów z gatewayem, ręczne zatrzymanie lub usunięcie może chwilę poczekać. Gateway sprawdza wtedy ponownie przydział, połączenie i aktywność. Nowa praca lub utrata połączenia w trakcie oczekiwania blokuje operację.
- Gateway zapisuje kolejkę, przydziały i okresy rozliczeniowe w SQLite. Ponowienie tego samego żądania z tym samym UUID i parametrami wskazuje ten sam przydział. Po restarcie gateway sprawdza niedokończone operacje. Przy utracie odpowiedzi dostawcy usuwanie może potrwać kilka minut. Sprawdź zasoby również po stronie dostawcy.
- Pula dopuszcza 1–100 równoczesnych maszyn. Rezerwa to już uruchomione środowiska bez projektu i rejestracji. Koszt oraz limit czasu biegną również podczas oczekiwania. Przydział wykorzystuje pozostały czas maszyny z rezerwy. Zatrzymana maszyna wymaga wolnego miejsca, dostępnego profilu, włączonej puli i budżetu przy wznowieniu.
- Limit bezczynności wynosi 1–1440 minut, a retencja 1–14 dni. Osobny limit pracy `ttlMinutes` może przerwać trwające zadanie. Po jego osiągnięciu wznów maszynę ręcznie. Dodatkowo sam kontener Docker odlicza czas, a Boat ustawia automatyczne zatrzymanie u dostawcy. Pozostawione dyski i wyłączone serwery mogą nadal generować koszty, szczególnie w Hetzner Cloud.
- Budżet miesięczny w USD dotyczy puli i miesiąca UTC. Zero znosi ograniczenie. Przed startem gateway uwzględnia dotychczasowe wydatki, koszt pozostałego czasu aktywnych maszyn według stawek z momentu ich uruchomienia oraz koszt pełnego nowego uruchomienia. Dla maszyny z rezerwy gateway wykorzystuje już zarezerwowaną kwotę. Przy braku środków żądanie czeka. Jeśli pełne uruchomienie przekracza cały budżet, zmień politykę albo anuluj żądanie. Wyliczenie ze stawki godzinowej nie obejmuje m.in. dysków, transferu i modeli. Ustaw limity również u dostawcy.
- Przed zmianą szablonu lub konta dostawcy odbierz wyniki i zakończ wszystkie przydziały. Wyłączenie puli blokuje wznowienia. Usunięcie szablonu z pliku operatora pozostawia maszyny u dostawcy. Jeśli przydziały już istnieją, przywróć pierwotną konfigurację, aby nimi zarządzać.

## Delegowanie pracy

Po jednorazowej konfiguracji możesz napisać do bota w prywatnej rozmowie w Canopy, np. „W projekcie Sklep uruchom workera z puli Build, pobierz gałąź dev, sprawdź testy i odeślij raport”. Bot uruchamia niezależny wątek przez `start_thread` z `pool_id`. Gateway sprawdza uprawnienia, przygotowuje projekt i uruchamia pierwszą turę. Po jej zakończeniu bot otrzymuje wynik. Przydział można śledzić na liście workerów puli. Zwykłe `spawn_thread` tworzy wątek boczny na workerze rodzica.

### Start bez pytania o każdy przydział

1. W **Pool access** ogranicz pulę do potrzebnych projektów i zaznacz **Allow automation**. W istniejącej puli z włączoną automatyzacją użyj **Edit policy → Automation**. Jeśli widzisz **Customize automation**, wybierz tę opcję i sprawdź dotychczasowe uprawnienia. W pulach z [pliku operatora](worker-pool-templates.md) potrzebujesz `allowAutomation: true`.
2. W **Bot requests** wybierz **Allow automatically** i zaznacz konkretne boty. Opcja wszystkich botów obejmuje też przyszłe boty. Zgoda dotyczy przydziału w tej puli. Bot nadal potrzebuje dostępu do projektu i połączonych modułów Bots i Threads. Polecenie może pochodzić z prywatnej wiadomości właściciela w Canopy albo z utworzonej w ten sposób rutyny. Wiadomości z komunikatorów i zewnętrzne wyzwalacze nie uruchamiają maszyn. Przekazywanie załączników ma [osobne zasady](bots.md#zadanie-na-tymczasowym-workerze).
3. Zaznacz **Allow agent requests**, jeśli [agent z głównego wątku](agent-bus.md#etap-planu-na-tymczasowym-workerze) ma samodzielnie zlecać pracę. Wymaga dostępu do zapisu, głównego katalogu projektu na stałym workerze oraz bezpośredniego polecenia właściciela lub własnego, nieedytowanego harmonogramu. Ani wątek uruchomiony przez bota, ani worker z puli nie zamówią w ten sposób kolejnego workera.
4. W **Project source** wybierz źródło kodu. **Copy workspace** wymaga dostępnego stałego workera i bierze wyłącznie lokalny commit HEAD. **Clone via SSH** używa [zapisanego połączenia projektu](#clone-via-ssh). W **Allowed branches** wpisz do 64 pełnych nazw, każdą w osobnym wierszu, np. `main` i `release/stable`. Wielkość liter ma znaczenie. Wzorce z gwiazdką są niedozwolone.
5. Ustaw **Maximum estimated cost per task (USD)** i **Monthly budget (USD)**. Sprawdź podsumowanie, zapisz i włącz pulę. Ręczne testowanie maszyny może generować opłaty.

Bot lub agent może wskazać gałąź przez `git_branch`. Bez tego argumentu Canopy używa gałęzi zapisanej w projekcie, jeśli znajduje się na liście. Odcisk hosta weryfikujesz przy konfiguracji. Potem gateway sprawdza go przy każdym połączeniu. Zmiana klucza hosta, brak gałęzi lub przesunięcie jej końca między sprawdzeniem a klonowaniem przerywa operację. Kod pochodzi z dokładnie jednego commitu. **Klon zawiera również śledzone pliki z sekretami.** Dopuszczaj zaufane gałęzie, zwłaszcza gdy obraz uruchamia skrypt przygotowawczy. W trybie SSH stały worker może być offline do [zwrotu wyników](#jak-odebrać-wyniki).

**Ask every time** wymaga potwierdzenia każdego zlecenia bota, również w Full access. **Off** wyklucza boty. Dostęp agentów jest niezależny. Przy nowej konfiguracji domyślnie żaden bot nie jest zaznaczony, a agenci nie mają dostępu. Pule z włączoną automatyzacją bez szczegółowych ustawień zachowują poprzednie zasady. Kopiują HEAD, dopuszczają agentów i wymagają zgody dla botów poza Full access. Nie mają osobnego limitu na zadanie.

### Ile może kosztować jedno zadanie

Limit obejmuje przydział workera, w tym przygotowanie, czas z rezerwy przypisany maszynie oraz kolejne wznowienia. Dla automatycznego startu bez pytania przy dodatniej stawce trzeba podać kwotę wystarczającą na pełny okres pracy. Przy stawce 2 USD/h i limicie 30 minut jedno uruchomienie wymaga 1 USD wolnego budżetu. Jeśli po 15 minutach zatrzymasz workera, koszt wyniesie 0,50 USD. Aby go wznowić, limit zadania musi wynosić co najmniej 1,50 USD. Zero w polu limitu oznacza brak tego ograniczenia tam, gdzie jest dozwolone. Przy stawce 0 USD/h szacowany koszt zawsze wynosi zero.

Miesiąc UTC zmienia budżet puli. Koszty zadania sumują się przez cały okres przydziału. Jeżeli brakuje budżetu na następny pełny okres, worker pozostaje zatrzymany. Aby odzyskać wyniki, zwiększ limit i wznów go ręcznie. Przy ręcznym wznowieniu obowiązuje bieżący dodatni limit zadania lub wcześniej zapisany limit, jeśli bieżący wynosi zero. Budżet miesięczny nadal obowiązuje. Są to szacunki czasu działania. Ustaw niezależne limity u dostawcy infrastruktury i modeli.

Zmiana uprawnień, źródła, listy gałęzi lub limitu zadania unieważnia oczekujące zlecenia. Ponowne włączenie dostępu nie przywraca poprzedniej zgody. Już uruchomione zadania mogą dokończyć pracę do limitu czasu. Automatyczne wznowienie wymaga aktualnych uprawnień. Po zmianie zasad właściciel może ręcznie wznowić workera i odebrać wyniki.
