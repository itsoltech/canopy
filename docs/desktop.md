# Canopy Desktop

Status (2026-12-30, kod źródłowy). Na Windows i macOS można włączyć
[sterowanie z klawiszy Stream Deck](#stream-deck) w trybie Local i Remote.
Dostępność Desktopu zależy od [wydania](release.md). Publikacja wtyczki
w Elgato Marketplace jest osobnym krokiem.

Status (2026-12-28, kod źródłowy). Renderer ogranicza przeliczanie stylów
[pasków okna](#paski-okna-macos) podczas zmian w rozmowie. Dostępność
w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). W trybach Local i Remote lokalny BFF
oddziela połączenia [podglądu wątków i zleceń botów](automation-tools.md#interaktywny-preview-wątku)
od synchronizacji. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). [Activity notch](#activity-notch) pomija
wątki uruchomione automatycznie. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Na Windows i Linuksie [przyciski okna](#kolory-okna-i-paski-tytułu)
sięgają górnej i prawej krawędzi. W wątku mieszczą się w jednym rzędzie z zakładkami
i wyborem widoku panelu. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Przy [zdalnej aktualizacji](updates.md#zdalna-aktualizacja-aplikacji-desktopowej)
Desktop czeka na bieżące tury i zatrzymuje pozostałe zadania w tle przy restarcie. Dostępność zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Na macOS i Windows Desktop usuwa zbędne
[pliki aktualizatora](#automatyczne-aktualizacje-desktopu). Po imporcie lokalnego
PostgreSQL [kontroler wyjaśnia w logu](#cykl-życia-i-katalogi), dlaczego zachował
pliki klastra. Dostępność w Nightly, Beta i Stable zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). W trybie Remote menu pliku w rozmowie i w podglądzie
pozwala [wskazać plik w menedżerze plików](workspace.md#pliki-w-wiadomości), gdy wątek
działa na workerze tej aplikacji. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). [Przy zamykaniu aplikacji](#cykl-życia-i-katalogi)
Electron obsługuje utratę połączenia z kontrolerem podczas wysyłania ostatniego
komunikatu. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-17, kod źródłowy). W trybie Remote lokalny BFF może raz
[ponowić negocjację z gatewayem](#granice-i-zgodność) po przekroczeniu limitu
czasu, także po wybudzeniu komputera. Równoległe żądania współdzielą obie próby.

Status (2026-12-17, kod źródłowy). Budowa pomocnika Windows wskazuje skrypt
`build.cmd` jawną ścieżką względem katalogu źródeł pomocnika. Działa także wtedy,
gdy system pomija bieżący katalog przy wyszukiwaniu poleceń.

Status (2026-12-27, kod źródłowy). W trybie Local gateway zawiera sterowniki wszystkich
[pul z kreatora](worker-pools.md). Dla [automatycznych VM](worker-pool-cloud.md)
w EC2 i Hetznerze sam przygotowuje Ubuntu i zestawia tunel SSH. Nie wymaga instalacji
Dockera, Pythona ani narzędzi dostawcy. Zostaw Desktop uruchomiony na aktywnym komputerze.
W trybie Remote sterowniki, poświadczenia i połączenia obsługuje sparowany gateway.

Gateway Desktopu osadza skompresowany schemat SQLite i migracje PostgreSQL.
[Limit skryptu](#limity-rozmiaru-pakietu) nadal wynosi 10 MiB na każdej platformie.

Status (2026-12-16, kod źródłowy). W podglądzie 3MF polecenie **Send to**
otwiera [kopię projektu w lokalnym slicerze](#otwieranie-projektów-3mf).

Status (2026-12-14, kod źródłowy). Po otwarciu strony logowania w przeglądarce
Desktop nadal odbiera [powrót OAuth](connectors.md#stały-redirect-oauth)
i przekazuje go do Connectors, także gdy lista kont jest już otwarta.

Status (2026-12-14, kod źródłowy). Podczas [pakowania Desktopu](#limity-rozmiaru-pakietu)
SvelteKit pomija w `canopy-web.js` komponenty stron Automations i Scheduled tasks
oraz ich wspólny układ.

Status (2026-12-14, kod źródłowy). Przycisk **Cancel** przy [pobieranym pliku](#decyzje)
przerywa jego pobieranie w Desktopie.

Status gałęzi rozwojowej (2026-12-14). [Locked use na macOS](automation-tools.md#locked-use-na-macos)
pozwala włączyć dostęp do obsługiwanych, otwartych aplikacji przy blokadzie
Maca. Wątek pokazuje **Working while locked** bez mini Preview.
Funkcja jest eksperymentalna i wymaga dostępu przez macOS Accessibility.

Status (2026-12-14, kod źródłowy). Lokalny gateway obsługuje [rozmowy na Discordzie](bots.md#kanał-głosowy-discorda) i zawiera moduł DAVE. [Limit skryptu gatewaya](#limity-rozmiaru-pakietu) wynosi 10 MiB.

Status (2026-12-12, kod źródłowy). Na obu architekturach macOS podpis aplikacji
i frameworka obejmuje [statyczne zasoby web i pakiety danych Electrona](#podpisywanie-macos-i-gatekeeper)
bez osobnego wywołania `codesign` dla każdego z tych plików.

Status gałęzi rozwojowej (2026-12-14). Paczka Windows x64 zawiera
`CanopyDesktopInput.exe`. Tylko ten pomocniczy proces może poprosić Windows o
podniesienie uprawnień do [sterowania zatwierdzonym oknem](automation-tools.md#sterowanie-oknem-administratora-na-windows).
W trybach `FULL_AUTO` i `FULL_ACCESS` Canopy nie pyta o zgodę na połączenie.
Monit UAC nadal wymaga potwierdzenia na komputerze z Windows.
Worker, terminal, serwer MCP i kontroler zachowują swoje uprawnienia.
Kompilacja wymaga MSVC z narzędziami C++ dla x64 i Windows SDK.
Weryfikacja wydania sprawdza podpis Authenticode i wydawcę. Niepodpisany plik
odmawia działania. Oba procesy pomocnicze korzystają z lokalnego potoku nazwanego
i sprawdzają PID drugiej strony. Proces podniesiony kończy pracę po utracie
procesu uruchamiającego, zamknięciu okna lub przekroczeniu własnego limitu czasu.

Status gałęzi rozwojowej (2026-12-12). W trybie lokalnym i zdalnym główne okno
może korzystać z mikrofonu do rozmowy głosowej z Codexem przez WebRTC.
[Dostęp do mikrofonu](#dostęp-do-mikrofonu)

Status gałęzi rozwojowej (2026-12-10). Klaster PostgreSQL zachowany po imporcie do SQLite
i cache jego binariów są usuwane 14 dni po publikacji importu. Usunięcie odracza
trwająca relokacja. [Cykl życia i katalogi](#cykl-życia-i-katalogi)

Status gałęzi rozwojowej (2026-12-09). Compact zmniejsza górne paski, lewą szynę
i domyślną szerokość sidebara. Windows i Linux dopasowują własne przyciski okna
do niższego paska. W oknie macOS rezerwa pod przyciskami systemowymi uwzględnia
zoom, a karty wykorzystują wysokość nagłówka. [Skala interfejsu](ui-scale.md)

Status (2026-12-08, kod źródłowy). **Activity notch** rysuje własne kształty
maskotek tak samo jak małe awatary botów w rozmowach. [Activity notch](#activity-notch)

Status (2026-12-07, kod źródłowy). W **Activity notch** obracany łuk pierścienia pracy oraz refleks etykiety „Working” używają osobnych, kompozytowanych warstw HTML, bez przeliczania layoutu i stylów w głównym wątku przy każdej klatce. [Activity notch](#activity-notch)

Status (2026-12-07, kod źródłowy). Na macOS (poza pełnym ekranem) górny pas
szyny nawigacji pod światłami okna nie rysuje prawego obramowania i dzieli tło
(oraz gradient kanału wydania) z sąsiednim nagłówkiem; pionowa linia szyny zaczyna
się dopiero pod `--window-titlebar-height`, dzięki czemu żaden podział nie przecina
przycisków okna. Na Windows, Linuksie, w pełnym ekranie, w webie i w szufladzie
szyna pomija ten górny pas, a ikony widoków zaczynają się z kompaktowym odstępem
8 px u góry w Standard. [Pasek okna](#kolory-okna-i-paski-tytułu)

Status (2026-12-06, kod źródłowy). Most nawigacji Desktop przyjmuje dodatkowe
adresy Projects, Connectors, Pull requests i Issues. [Walidacja tras](#granice-i-zgodność)

Status (2026-12-06, kod źródłowy). Po zmianie palety w **Settings → Appearance**
obszar wokół obrysu Activity notch pozostaje przezroczysty. [Activity notch](#activity-notch)

Status (2026-12-06, kod źródłowy). Po wybraniu **Run** własny HTML agenta
działa bezpośrednio w karcie rozmowy. Chromium obsługuje rysowanie,
zaznaczanie tekstu i wejście użytkownika. [Izolacja podglądu i DNS](agent-visuals.md#desktop-osobna-sesja)

Status (2026-12-03, kod źródłowy). Desktop zapisuje położenie głównego okna przed
ukryciem go przy wyjściu z aplikacji i przed instalacją aktualizacji. Przy ponownym
uruchomieniu używa zapisanego monitora, jeśli nadal jest dostępny.
[Pozycja i rozmiar okna](#pozycja-i-rozmiar-okna)

Status gałęzi rozwojowej (2026-12-03). **Connectors → MCP server** (dawniej Settings → MCP server) pozwala skonfigurować nasłuch
oraz zatwierdzać i odwoływać dostęp zewnętrznych aplikacji. Gateway obsługuje
automatyczny dobór portu i Tailscale Serve. W trybie Local ustawienie dotyczy
gatewaya tej aplikacji, w trybie Remote dotyczy podłączonego gatewaya.
[Serwer MCP gatewaya](external-mcp.md)

Status (2026-12-03, kod źródłowy). Dzienny ping użycia jest domyślnie włączony
w nowym profilu i używa stałego nagłówka User-Agent. Aktualizacja zachowuje
dotychczasowe ustawienie.
[Dzienny ping użycia](#dzienny-ping-użycia)

Status (2026-12-02, kod źródłowy). Flaga `--log-memory` włącza zapis próbek pamięci hosta, Electronu i kontrolera Desktop. [Diagnostyka pamięci Desktop](#diagnostyka-pamięci-desktop)

Aktualizacja na gałęzi rozwojowej (2026-12-02). Gdy pobieranie aktualizacji kończy się
systemowym błędem `ENOSPC`, Desktop wskazuje problem z zapisem i prosi o sprawdzenie
wolnego miejsca na woluminie używanym przez aktualizator. [Diagnostyka aktualizatora](#automatyczne-aktualizacje-desktopu)

Status (2026-12-02, kod źródłowy). Na macOS i Windows ustawienia nakładki są w osobnej sekcji **Settings → Notch**, bezpośrednio pod **Notifications**. [Activity notch](#activity-notch)

Status (2026-12-02). Activity notch pozostaje zwinięty, gdy pracę kończy wątek
lub bot otwarty w aktywnym oknie Canopy. [Obsługa i weryfikacja](#activity-notch)

Status (2026-12-02, kod źródłowy). Warstwa pluginu w oknie Desktopu może użyć zbiorczego statusu wątków i botów wybranego według reguł Activity notch. Aktywacja paczki zatwierdza dostęp do samego statusu. [Subskrypcje Plugins](plugins.md#zdarzenia-warstwy)

Status (2026-12-02, kod źródłowy). Na macOS i Windows osobny widget pluginu może być widoczny nad innymi aplikacjami, również po zminimalizowaniu Canopy. Użytkownik włącza go i ustawia jego pozycję w sekcji ustawień danego pluginu. [Widgety pluginów](#widgety-pluginów)

Status (2026-12-01). Na gałęzi rozwojowej Desktop po odświeżeniu listy botów usuwa z prywatnej pamięci podręcznej rozmowy i wymiany ze starej sesji podsumowanego bota. Spóźniony zapis z drugiego okna przechodzi tę samą kontrolę sesji.

Status (2026-12-01). Build Desktop skraca identyfikatory w bundlu gatewaya i zachowuje nazwy funkcji oraz klas. [Limity rozmiaru pakietu](#limity-rozmiaru-pakietu)

Status (2026-12-01). Paczki budowane z tej gałęzi domyślnie używają SQLite w trybie Local.
Paczki macOS dostarczają własną bibliotekę SQLite obok Bun, z obsługą zapytań i FTS5 wymaganych przez gateway.
Nowy profil uruchamia się bez pobierania bazy. Profil z lokalnym PostgreSQL 18 jest importowany
automatycznie z zachowaniem klastra, kluczy i sparowanego workera.
Dostępność w Nightly, Beta i Stable można sprawdzić w GitHub Releases dla danego kanału.
Desktop Remote pokazuje pełnoekranowe potwierdzenie po migracji serwera, z którym się łączy. [Migracja serwera](deploy.md#zabezpieczenie-bazy-po-migracji-serwera)

Status (2026-11-30). W systemowym przełączniku okien tytuł otwartego wątku ma postać `Canopy - Projekt - Nazwa wątku` i zmienia się po przejściu do innego widoku. W wydaniach Beta i Nightly prefiks zawiera kanał zainstalowanej aplikacji, również po połączeniu ze zdalnym gatewayem. [Tytuły widoków](ui-api.md)

Status (2026-11-29). Popover aktualizacji pokazuje osobną sekcję **Agent CLIs**. **Check** pobiera wersje CLI, **Update** aktualizuje instalację wskazaną przy nazwie profilu i workera. Znaki agentów odpowiadają liście w **Settings → Providers** i wyborowi modeli w rozmowie. [Profile ACP](configured-acp.md)

Status (2026-11-28): przycisk **Full screen** w odtwarzaczu filmu i skrót **F**
przełączają odtwarzacz między rozmową a pełnym ekranem.

Status (2026-11-28): w zwiniętym **Activity notch** pierścień pracy obraca się
płynnie. Animacje etykiet ukrytych wierszy pozostają wstrzymane.

Status (2026-11-26): kolory własnego motywu i wybrany akcent obejmują natywne tło okna,
ekrany startowe oraz elementy powłoki korzystające z palety Desktopu.

Status (2026-11-26): menu kontekstowe pola wiadomości korzysta z aktywnej palety Canopy.

Status (2026-11-26): popover aktualizacji w stopce paska bocznego oferuje sprawdzanie,
instalację, ponawianie i restart. Odnośnik **View details** otwiera pełny widok statusu aktualizacji.

Status (2026-11-27): eksperymentalny **Activity notch** w Canopy Desktop na macOS
i Windows działa również przy aktywnym oknie Canopy. Ma trzy położenia: **Notch**
u góry na środku, **Edge**, czyli zakładkę przy dowolnej krawędzi, i **Floating**,
czyli pigułkę w dowolnym miejscu ekranu. Zakładkę i pigułkę przesuwa się
przeciąganiem. Domyślnie Mac używa położenia Notch, a Windows zakładki przy
prawej krawędzi. Nakładka odsłania wiersze kolejno, gdy obrys do nich dorasta,
i rozpoczyna ich wygaszanie przed zwijaniem obrysu. Zmiany liczby, stanów aktywności, tytułów, gałęzi
i kolejności wierszy przechodzą przez krótkie rozmycie. Po zakończeniu pracy
pierścień ikony zamienia się w zielony znacznik ukończenia.
Rozwijanie i zwijanie nie przesuwa obrysu, bo natywne okno rośnie tylko w dół
od stałego narożnika.
Ikony próśb i błędów oraz kolory etykiet odpowiadają liście wątków.
Wiersze rozwiniętej listy wyglądają jak wiersze wątków w pasku bocznym: projekt
ze znakiem i etykietą stanu, tytuł, a pod nim worker, gałąź i znak dostawcy.

Status (2026-11-27): wątek lub bot, który kończy pracę albo czeka na zgodę,
odpowiedź lub ma błąd, wyskakuje z Activity notch sam, jak powiadomienie.
Wiersze mają ten sam odstęp od boków i dołu wycięcia. Wiersze botów pokazują
ich nazwy i maskotki.
Na Macach z wycięciem wskaźniki zajmują miejsce po obu stronach kamery.
[Obsługa i weryfikacja](#activity-notch)

Status (2026-11-26): kontrolki w stylu przycisku pokazują domyślną strzałkę.
Dotyczy to także odsyłaczy wyglądających jak przyciski, w tym wierszy wątków
w pasku bocznym. Kontrolki w stylu odsyłacza, także
przyciski wyglądające jak linki, pokazują dłoń.

Status (2026-11-24): w trybie zdalnym **Settings → Workers** rozróżnia lokalnego
workera i workery zarejestrowane na gatewayu. Zapisany adres gatewaya można
sprawdzić i edytować również podczas awarii połączenia.

Status (2026-11-24): desktop zapisuje lokalne zdarzenia aktualizatora i etap zamykania aplikacji.
Na Windows kolejne pobranie różnicowe korzysta z pliku odpowiadającego poprzedniej mapie bloków.

Status (2026-11-28): Windows potwierdza zakres instalacji per-user przed cichym
restartem. Stan błędu aplikacji udostępnia osobną akcję ponowienia lub ręcznej instalacji.

Status (2026-11-24): przeciągnięcie odsyłacza w oknie aplikacji nie wyświetla jego adresu.
Kliknięcie logo w nagłówku paska bocznego pozostawia bieżący widok otwarty.

Status (2026-11-24): pipeline buduje osobne instalatory macOS dla Intela (x64) i Apple Silicon (arm64).

Status (2026-11-24): ikona pokazuje licznik w Docku macOS, na pasku zadań Windows
i w obsługiwanych launcherach Linuksa. [Licznik na ikonie](notifications.md#licznik-na-ikonie)

Status (2026-11-24): **Settings → Accessibility** udostępnia preferencje fokusu
i czytelności dla tego profilu Desktop w trybie lokalnym i zdalnym.
[Ustawienia dostępności](appearance.md#dostępność-w-desktopie)

Status (2026-11-24): **Projects → projekt → Project details** obsługuje zdjęcie
projektu i kwadratowe kadrowanie we wspólnym interfejsie [web i desktopu](ui-api.md).

Aktualizacja (2026-11-24): skrót zamykania aplikacji znajduje się w zakładce **Device** ustawień General.
Pickery Typography wczytują listę zainstalowanych fontów przy otwarciu.
Desktop sprawdza, czy macOS pozwala na powiadomienia, zanim poprosi o zgodę.
W paczkach na macOS okno About wskazuje IT SOL Sp. z o.o. jako właściciela praw autorskich.

Status: opis zaimplementowanego runtime i pakowania (2026-11-24). Release buduje paczki
dystrybucyjne, sprawdza ich podpisy i testuje wydawany instalator Windows.
Ekran startu, okna, zasobnik i instalatory używają osobnych ikon dla Stable, Beta,
Nightly i lokalnego Dev. Ekran startu pokazuje pełną wersję uruchomionego pakietu
Desktop przed połączeniem z gatewayem. Ikona w nagłówku sidebara ma bok 32 px przy domyślnej
skali w każdym kanale. Dzienny ping użycia wymaga ręcznego włączenia.
Aktualizator używa
`electron-updater` 6.8.11. Build i ustawienia
udostępniają licencje dołączonych komponentów. Powłoka ładowania
korzysta z wyglądu tej instalacji także przy niedostępnym gatewayu.
Na macOS włączenie alertów o wątkach lub botach prosi o zgodę, gdy system czeka na decyzję.
Ustawienia Desktopu i konfiguracja połączenia są dostępne także przed
odebraniem pierwszego stanu z gatewaya.
Na Windows i Linuksie otwarte Ustawienia pozwalają przeciągać okno za jego górny pasek.
Na macOS Finder odczytuje nazwę aplikacji dla danego kanału z `InfoPlist.strings`.
Finder i Dock renderują ikony Stable, Beta i Nightly z katalogu zasobów skompilowanego
z projektów Icon Composer. Build Dev używa własnego ICNS z małymi reprezentacjami 1× i 2×.
Runnery `macos-26` i `macos-26-intel` kompilują ikony dla paczek wydania i testu natywnego CI.
Desktop w trybie lokalnym aktywuje relay Canopy po weryfikacji sparowanego
telefonu. Od 2026-11-23 oba tryby Desktopu pozwalają wybrać relay Canopy lub
skonfigurować własny na bieżącym gatewayu przez **Settings → Network access**.
Gateway szyfruje poświadczenie i stosuje zapis bez restartu.
[Konfiguracja relaya](deploy.md#relay-powiadomień-push).
Build przypina Electron 45.4.1,
Bun 1.4.5 i dystrybucję PostgreSQL 18.7 do importu starszej bazy. Opis obejmuje też ograniczenia
prywatnej kopii aktywnego wątku przed wysłaniem jej do procesu głównego oraz przekazywania
systemowej zmiennej `OS` do instalatora Codex Standalone na Windows,
ręcznego kopiowania pełnego zaproszenia do parowania przy odmowie dostępu do schowka oraz selektywnego CI dla powłoki Electron, ponawiania
startu lokalnego gatewaya po serii nieoczekiwanych wyjść, poprawki kodowania
obrazów w gatewayu na Windows, osobnego okna stanu zamykania i restartu do aktualizacji oraz ponawiania
pakowania macOS i Windows w CI, menu ścieżek plików z rozmowy
z postępem pobierania z innych workerów i lokalnym wskazywaniem plików w Finder/Explorer,
pomijania cache przy ręcznym sprawdzaniu aktualizacji, wykrywania pojedynczego procesu przez instalator Windows
i wykluczenia własnego PID instalatora/deinstalatora z wyszukiwania i zamykania procesów,
ręcznego odzyskiwania aktualizacji Windows
i odmowy startu źródłowego PostgreSQL z uprawnieniami administratora, sesji dostępu do lokalnego BFF,
samodzielnego okna Preview automatyzacji ze zmianą rozmiaru po powiększeniu
podglądu i odzyskiwaniem po błędzie odczytu stanu wątku,
podglądu bieżącej zajętości plików Canopy w Diagnostics oraz własnego HTML w rozmowie
w osadzonym widoku Chromium, bezpiecznego zamykania po zniszczeniu głównego okna
oraz stałego zakresu preferencji urządzenia po restarcie lokalnego gatewaya
i przeciągania okna przy widocznym przycisku „Cite”, podpowiedzi,
toaście lub komunikacie o zakończonej aktualizacji. Dyskowy cache HTTP Electron
ma budżet 64 MiB, a kontroler ustala origin formularzy osobno dla każdego żądania.
Aktualizacje Nightly mają własny feed. Updater sprawdza historię kodu każdego
kandydata przed pobraniem.
Pakowanie Desktop sprawdza, czy ikony sidebara wraz z wariantami Brotli i gzip
są identyczne z plikami z buildu web. Smoke na Windows sprawdza odpowiedzi
z BFF zainstalowanej aplikacji po aktualizacji instalacji.
Drzewo kanału uruchomionego frontendu tworzy tło górnej części sidebara.
Koronę widać za nagłówkiem i zakładkami. Przy dolnej krawędzi wyszukiwarki krycie rysunku spada do zera.
Tryb Local przypina certyfikat własnego gatewaya i sprawdza pochodzenie żądania otwarcia pliku w aplikacji systemowej. Kreator
przenoszenia gatewaya koordynuje próbę odtworzenia, blokadę lokalnego startu,
przełączenie na Remote oraz osobne dołączenie do wspólnego serwera.
Dostępność w nightly/beta/stable określają [zasady wydań](release.md) i GitHub Releases.

Implementacja: `apps/desktop`. Cele wydania na każdym kanale: **Linux x64,
macOS arm64/x64 i Windows x64**. Linux arm64 pozostaje eksperymentalny.
Produkt: **Canopy** — jedna instalacja z lokalnym wyborem kanału aktualizacji.

## Dzienny ping użycia

Dzienny ping użycia jest domyślnie włączony w nowym profilu. Aktualizacja
zachowuje zapisany wybór oraz ustawienie wyłączone w istniejącym profilu bez
zapisanego wyboru. Wpis z dawnego automatycznego pingu bez potwierdzonego
włączenia pozostaje wyłączony. Ustawienie można zmienić bez restartu podczas
pierwszej konfiguracji albo w **Settings → Desktop → Privacy** przełącznikiem
**Send daily usage ping**.
Po włączeniu Canopy Desktop wysyła do `https://analytics.itsol.tech/api/send`
sygnał `/ping` w Umami, najwyżej raz na dobę UTC na profil aplikacji. Służy do
szacowania liczby aktywnych instalacji i używanych wersji.
Przełącznik jest też w oknie wyboru trybu desktopu, dostępnym z ekranu
odzyskiwania nawet przy niedostępnym gatewayu.
Pierwsza próba następuje po zapisaniu konfiguracji. Przy kolejnych uruchomieniach
aplikacja próbuje wysłać ping na starcie, przy odzyskaniu fokusu głównego okna
lub po zgłoszeniu powrotu łączności w aktywnym oknie. Gdy Electron zgłasza brak
sieci, aplikacja pomija próbę. Dostępność sieci nie gwarantuje, że Umami odpowie.
Żądanie ma limit 10 s. Po błędzie następne zdarzenie może ponowić próbę po co
najmniej 15 minutach. Aplikacja nie odpytuje sieci cyklicznie.

Ping zachowuje identyfikator witryny i format istniejącego raportu Umami. Zawiera
wersję aplikacji, platformę, architekturę procesora, język aplikacji, rozmiar głównego
ekranu i stały nagłówek User-Agent `Mozilla/5.0 (compatible; Canopy)`, wspólny
z aplikacją mobilną. Nagłówek pomija wersje systemu i Electrona. Canopy nie dodaje
identyfikatora użytkownika ani urządzenia, ciasteczek, poświadczeń, danych projektów
ani zdarzeń interakcji. Odbiorca widzi adres IP połączenia HTTPS. Ustawienie i data pingu
są lokalne dla profilu desktopu, wspólne dla trybów Local i Remote oraz kanałów
aktualizacji. Ping działa w pakowanej aplikacji desktopowej.

## Decyzje

Menu ścieżki w rozmowie pozwala otworzyć plik i skopiować pełną lub względną ścieżkę.
Dla pliku z innego workera `Download file` uruchamia mechanizm zapisu Electrona.
Interfejs od razu pokazuje przygotowanie pobierania. Po wybraniu miejsca zapisu
pokazuje pasek, odebrane bajty i przewidywany czas do końca, gdy zmierzy tempo.
Przycisk `Cancel` przerywa wybrane pobieranie. Proces główny przyjmuje żądanie
tylko z głównej ramki okna, które rozpoczęło pobieranie, i sprawdza adres BFF.
Po zakończeniu pobierania usuwa identyfikator z listy aktywnych transferów.
Proces główny przekazuje do okna inicjującego pobranie tylko liczniki i stan
powiązane z identyfikatorem żądania. Dane pliku zapisuje Electron.
Ścieżki plików w rozmowie i menu `File actions` udostępniają `Reveal in Finder`
na macOS, `Reveal in Explorer` na Windows oraz `Reveal in file manager` na Linux.
W obu trybach akcja dotyczy tylko workera uruchomionego przez tę aplikację.
W trybie Remote kontroler udostępnia lokalnemu BFF identyfikator sesji dopiero po
potwierdzeniu jej przez `DesktopWorkerService.Confirm`. Interfejs dostaje jedynie
stan potwierdzenia obok identyfikatora workera. Po rozłączeniu kontroler usuwa
identyfikator sesji. Zmiana gatewaya tworzy osobny stan sesji.

W trybie Local gateway wymaga prywatnej tożsamości lokalnego BFF przy `RevealThreadFile`
i `OpenThreadFile`. Przy otwieraniu w aplikacji systemowej porównuje też workera
wątku z ID enrollmentu zgłoszonym przez kontroler desktopu na aktywnym kanale
`WatchAppControl`. Do czasu połączenia kontrolera akcja jest niedostępna.
Szczegóły kontraktu i kontroli dostępu opisuje [ui-api.md](ui-api.md#pliki-wątku).

1. **Runtime:** Electron main (Node) uruchamia kontroler Bun przez prywatne stdin/stdout
   z typowanymi komunikatami JSON. Kontroler przygotowuje bazę, uruchamia gateway, rejestruje lokalnego
   workera i uruchamia jego proces. Każda usługa ma osobną grupę procesów. Na Windows kontroler i worker dziedziczą systemową zmienną `OS`,
   z której korzysta [instalator Codex Standalone](provider-cli.md#przepisy).
   Web (adapter-node SvelteKit, UI i BFF) działa **w procesie kontrolera**
   (`runtime/web.ts`), nie jako osobny proces i nigdy z gatewaya: kontroler istnieje
   w obu trybach i żyje dłużej niż gateway, więc UI z dołączonego buildu działa offline,
   w trybie remote i podczas restartu lub aktualizacji lokalnego gatewaya. Przy zamykaniu
   worker kończy pracę przed gatewayem. Bezstanowy web zamyka swoje połączenia od razu. Zamknięcie stdin po śmierci Electron uruchamia sprzątanie
   kontrolera. Renderer ładuje zwykły origin HTTP i dokładnie ten sam build web, bez kopii
   komponentów. Kontroler wyłącza konfigurację `ORIGIN` i nadpisuje
   `X-Forwarded-Proto` wartością `http` po weryfikacji nagłówka `Host`. adapter-node
   wyznacza origin osobno dla każdego żądania z tego schematu i sprawdzonego
   hosta z portem (`http://127.0.0.1:<port>` okna). Dostęp do BFF wymaga sekretu
   sesji uruchomienia, sprawdzanego przed adapter-node także dla plików statycznych,
   setupu, API i SSE (szczegóły poniżej).
   Kontrola CSRF formularzy SvelteKit zostaje bez zmian. Jedyny wyjątek bez sekretu
   sesji i dla obcego origin to GET dokładnej ścieżki `/api/connectors/oauth/callback`;
   Host nadal musi się zgadzać, a obecne nagłówki Fetch Metadata muszą wskazywać
   nawigację dokumentu (`navigate`/`document`). OAuth otwiera
   przeglądarkę systemową, więc powiązanie rozpoczętej autoryzacji zostaje w procesie BFF
   (kontrolera: przetrwa restart gatewaya i zmianę trybu, nie przetrwa restartu aplikacji),
   zamiast w cookie Electrona. Gateway sprawdza jednorazowy state, właściciela,
   konto i TTL. Strona wyniku próbuje `canopy://connectors`; ten stały link
   pokazuje aplikację i otwiera Connectors bez parametrów dostawcy.
   Powrót `canopy://oauth/callback` kończy logowanie przez ten sam proces BFF;
   otwarty dialog tego konta zamyka się po sukcesie. Ponowne wklejenie kodu
   potwierdza zakończenie bez drugiej wymiany. Restart procesu nadal unieważnia
   rozpoczęte logowanie, nawet przy zachowanym porcie; trzeba rozpocząć je ponownie.
   Strony z originu setupu albo web UI mogą zapisywać do schowka
   (`clipboard-sanitized-write`, potrzebne dla `navigator.clipboard.writeText`)
   i wyświetlać powiadomienia (`notifications`). Główna ramka z originu web UI
   może także odczytać lokalne fonty (`local-fonts`). Poza stroną setupu może
   przejść na pełny ekran (`fullscreen`) po akcji użytkownika. Tylko główne okno
   ma też [dostęp do mikrofonu](#dostęp-do-mikrofonu). Pozostałe uprawnienia
   przeglądarki, w tym automatyczny pełny ekran, są zablokowane (`window-permissions.ts`).
   Wklejanie plików tego nie potrzebuje: zdarzenie `paste` po akcji użytkownika niesie pliki
   skopiowane w systemie, bez IPC do plików ([ui-api.md](ui-api.md#wklejanie-i-upuszczanie-plików)).
   Alerty wątków i botów idą przez IPC `canopy:notification` do natywnego `Notification`
   procesu main (tylko ścieżki wątku lub bota, każdy klucz raz; [notifications.md](notifications.md));
   uprawnienie `notifications` jest rezerwą dla Notification API strony. Na macOS
   osobne, autoryzowane wywołania IPC odczytują zgodę systemu i wywołują pytanie przez
   moduł natywny `notification-permission.node` dołączony do paczki aplikacji.
   Moduł prosi o zgodę tylko przy stanie `notDetermined`. Odmowę zwraca osobno
   od błędu wywołania, także gdy system zgłosi `UNErrorCodeNotificationsNotAllowed`.
   Natywne menu kontekstowe (`context-menu.ts`) daje Copy dla zaznaczenia oraz role
   Undo, Redo, Cut, Copy, Paste i Select All w polach edycji. W polu wiadomości
   Electron rysuje te pozycje w izolowanym widoku powłoki z aktywną paletą Canopy.
   Powłoka przyjmuje wybór wyłącznie z własnego menu i wykonuje natywne polecenie
   po przywróceniu fokusu oraz zaznaczenia edytora. Treść aplikacji nie ma dostępu
   do IPC wyboru pozycji. Jeśli widok menu nie jest dostępny, Electron otwiera
   menu natywne. Przy włączonym sprawdzaniu
   pisowni pokazuje propozycje poprawek. Linki mają Copy link, a zewnętrzne linki
   `http:` i `https:` także Open link in browser. Wewnętrzne adresy setupu i BFF
   nie mogą być otwierane w przeglądarce, również przez `window.open`.
   Akcja wątku Open in new tab jest ukryta na desktopie w menu i palecie poleceń.
   Własne menu renderera i chronione wartości nadal blokują menu systemowe przez
   lokalne `contextmenu.preventDefault()`.
   Przy otwarciu pickera Typography wczytuje listę rodzin bez dodatkowej akcji.
   Korzysta najpierw z `window.queryLocalFonts()`. Uprawnienie `local-fonts`
   jest dostępne wyłącznie głównej ramce web UI; setup, iframe i obce originy nie mają
   dostępu. Jeśli API nie działa, typowany `listFonts()` wywołuje `canopy:fonts`.
   Main sprawdza nadawcę tym samym mechanizmem co inne IPC, następnie główną ramkę
   i origin aplikacji. Enumeracja nie przyjmuje argumentów od renderera: Linux używa
   `fc-list`, macOS `NSFontManager` przez systemowy JXA, Windows `InstalledFontCollection`
   przez PowerShell. Polecenia mają limit 10 s i 4 MiB wyjścia, bez shella i bez sieci.
   Wynik zawiera unikalne rodziny, bez duplikatów nazw pełnych i wariantów stylu.
2. **Baza.** Lokalny gateway przechowuje dane w `userData/gateway.sqlite`. Nowy profil
   korzysta z modułu `bun:sqlite` i można go utworzyć offline. Kontroler
   uruchamia źródłowy PostgreSQL tylko dla istniejącego lokalnego klastra. Szczegóły
   importu, ponawiania i odzyskiwania opisuje [cykl życia bazy](#cykl-życia-i-katalogi).
3. **Dane i sekrety:** wszystko pod `app.getPath('userData')`. Klucz szyfrowania gatewaya,
   token usługi BFF → gateway oraz osobne hasła administratora bazy i roli aplikacji
   powstają raz. Przy pierwszym starcie po aktualizacji aplikacja dopisuje do
   zaszyfrowanego pliku hasło roli aplikacji, zachowując wcześniejsze poświadczenia.
   Sekret sesji Electron → BFF
   powstaje przy każdym uruchomieniu i pozostaje wyłącznie w pamięci main/kontrolera.
   Plik 0600 zawiera wyłącznie ciphertext
   asynchronicznego `safeStorage` (Keychain na macOS, DPAPI na Windows,
   Secret Service/KWallet na Linuxie). Backend
   `basic_text` jest odrzucany; aplikacja wymaga działającego magazynu kluczy.
   `worker.json` zachowuje istniejący format enrollment i uprawnienia 0600.
4. **Porty:** Web i domyślnie gRPC słuchają na wolnych portach `127.0.0.1`. SQLite korzysta z pliku.
   Port web jest wybierany raz i zapisywany w `web-port` w katalogu runtime, bo origin
   `http://127.0.0.1:<port>` wyznacza localStorage z preferencjami urządzenia. Zajęty
   zapisany port zastępuje nowy, również zapisany.
   Zakres preferencji lokalnego desktopu nie zależy od losowego portu gRPC gatewaya:
   ponowny start zachowuje m.in. grupowanie sidebara. Tryb zdalny nadal rozdziela
   preferencje według tożsamości sparowanego gatewaya.
   Settings → Network access otwiera jeden listener TLS dla telefonów, połączonych komputerów i workerów
   na wszystkich interfejsach, z portem wybieranym i zapisywanym w bazie. Parowanie
   przypina certyfikat komputera; zmiany sieci odświeżają ogłaszane adresy.
   Dawny wybór interfejsu w Desktop settings został usunięty; zapisane stare ustawienia
   nie otwierają listenera HTTP. BFF pozostaje na loopback.
   HTTPS over Tailscale jest niedostępne dla gatewaya z rolą `desktop`: gateway ani proxy
   nie dostają sekretu sesji BFF. Istniejący wpis Serve nie daje dostępu do aplikacji;
   automatyczne przejście w stan niedostępności nie zmienia tego wpisu.
   Network access i przypięte połączenia sparowanych klientów nadal działają,
   także przez Tailscale ([tailscale.md](tailscale.md#https-over-tailscale)).
5. **Pakowanie:** electron-builder, AppImage + deb na Linuxie, dmg + zip na macOS, NSIS
   na Windows x64.
   Osobny build zasobów dla każdej pary OS/arch; Bun i natywne zależności nie mogą
   pochodzić z innej architektury. Aktualizacje desktopu korzystają z electron-updater;
   nie zmieniają protokołu aktualizacji gatewaya/workera.

## Granice i zgodność

### Otwieranie projektów 3MF

W trybie lokalnym i zdalnym **Send to** pokazuje wykryte na komputerze z Desktopem
programy z listy Bambu Studio, OrcaSlicer, Creality Print, PrusaSlicer, UltiMaker Cura
i SuperSlicer. Na macOS Canopy sprawdza pakiety aplikacji w `/Applications` i
`~/Applications`, na Windows katalogi Program Files i `Programs` w Local AppData.
Na Linuksie sprawdza `/usr/bin`, `/usr/local/bin`, `~/.local/bin`, pliki AppImage
o ustalonych nazwach w `~/Applications` i wybrane instalacje Flatpak. Instalacja
w niestandardowej lokalizacji lub pod inną nazwą może nie pojawić się na liście.

Preload udostępnia `slicers.list()` i `slicers.open(id, filename, bytes)` wyłącznie
przez dedykowane IPC. Main sprawdza główną ramkę głównego okna, origin działającej
aplikacji i stan parowania. Renderer dostaje tylko identyfikatory i nazwy. Przy
otwarciu main ponownie sprawdza instalację, nazwę pliku z rozszerzeniem `.3mf`,
sygnaturę ZIP oraz limit 100 MiB. Zapisuje oryginalne bajty całego projektu
w prywatnym podkatalogu `userData/slicer-projects` i ponownie sprawdza nadawcę.
Program otrzymuje ścieżkę kopii bez polecenia druku. Renderer nie może podać
ścieżki programu ani dodatkowych argumentów. Canopy nie uruchamia powłoki.

Kopia jest tymczasowa. Zmiany w slicerze należy zapisać osobno. Po błędzie
uruchomienia Canopy od razu próbuje usunąć kopię. Przy starcie i co godzinę
usuwa pojedyncze kopie starsze niż doba. Pomija katalogi z dodatkowymi plikami
oraz kopie, których czas modyfikacji różni się od czasu modyfikacji katalogu.

### Dostęp do mikrofonu

W obu trybach Electron zezwala na `getUserMedia` tylko dla dźwięku z mikrofonu.
Sprawdza tożsamość głównego okna, główną ramkę, adres dokumentu i bieżący origin
lokalnego BFF. Usługi muszą być w stanie `running`, a w trybie zdalnym
parowanie musi być ważne.
Ekran konfiguracji, osobne okna ustawień i Preview oraz osadzone ramki nie mają
dostępu do mikrofonu. Electron odrzuca próby przechwycenia ekranu i żądania
dostępu do kamery, także w połączeniu z mikrofonem.

Na macOS dopiero pierwsze dozwolone żądanie uruchamia systemowe pytanie o zgodę.
Po odpowiedzi Electron ponownie sprawdza okno i dokument. Po odmowie trzeba
zezwolić Canopy na dostęp do mikrofonu w ustawieniach prywatności systemu
i ponownie uruchomić aplikację.

### Okna i sesja

**Osobne okno Preview.** Główne okno może otworzyć samodzielny Preview bieżącego
wątku w trybie lokalnym i zdalnym. Electron dopuszcza wyłącznie trasę Preview
tego wątku na aktualnym originie BFF. Natywne okno można przenieść na drugi
monitor i zmieniać jego rozmiar także po użyciu `Expand preview`, które wypełnia
wnętrze okna. Ma własny renderer w sandboxie i nie dostaje mostka preload. Nadal
korzysta z bieżącego BFF i autoryzacji sesji wątku. Zmiana trybu lub celu
gatewaya, utrata parowania oraz zatrzymanie usług zamykają okna Preview.

**Sesja lokalnego BFF.** Electron main generuje losowy 256-bitowy sekret na każde
uruchomienie i przekazuje go kontrolerowi prywatnym stdin. `web-session.ts` dodaje
`X-Canopy-Desktop-Session` wyłącznie do żądań na dokładny origin BFF, z głównego
okna, okna ustawień lub zatwierdzonego okna Preview i ich głównych ramek. Hook obejmuje wszystkie typy zasobów;
żądania niezaufanych ramek do BFF są blokowane. Nagłówek jest usuwany przed
wysłaniem do innych celów, także przy przekierowaniach.
Przy rozpoczynaniu zamykania aplikacji main unieważnia sesję przed zatrzymaniem
kontrolera. Po nieoczekiwanym wyjściu kontrolera robi to natychmiast i odmawia IPC.
Unieważnienie zatrzymuje ładowanie własnych okien; hook blokuje kolejne żądania do BFF, a bezpośredni
fetch nie otrzymuje nagłówka, dzięki czemu przejęcie zwolnionego portu nie ujawnia sekretu.

Surowy listener HTTP kontrolera (`runtime/web-auth.ts`) sprawdza Host, Origin,
Fetch Metadata i sekret, porównywany w stałym czasie przy zgodnej długości.
Działa przed adapter-node, więc obejmuje również statyczne assety i `/desktop`.
Odmowa to 403 z `Cache-Control: no-store`; nagłówek jest usuwany przed przekazaniem
żądania handlerowi. Jedynym wyjątkiem bez sekretu jest opisany wyżej callback OAuth,
który nadal wymaga prawidłowego state i powiązania z rozpoczętym logowaniem.

Sekret sesji nie trafia do renderera, URL, cookies, localStorage, plików, logów
ani gatewaya. Jest oddzielny od trwałego tokenu usługi i poświadczenia sparowanego
klienta. Przeglądarka i lokalny klient HTTP bez sekretu nie uzyskają dostępu do UI
ani API. Origin, profil Chromium i zapisany port pozostają bez zmian; preferencje,
szkice i metadane workspace zachowują dotychczasowe magazyny i zakresy.

To ochrona przed nieuprawnionymi żądaniami HTTP, nie izolacja od procesu tego samego
użytkownika zdolnego odczytać pamięć aplikacji lub podłączyć debugger. Samo gniazdo
Unix nie usuwa tego ograniczenia. Runtime używa tego samego mechanizmu loopback
z sekretem na Linuxie, macOS i Windows.

**Połączenie z lokalnym gatewayem.** Kontroler przygotowuje samopodpisany certyfikat
dla bieżącego uruchomienia trybu Local. Prywatny katalog `local-gateway-tls` pod
`userData` zawiera certyfikat i klucz potrzebne do restartu procesu. Kontroler, BFF,
sonda gotowości i lokalny worker sprawdzają przypięty certyfikat przy połączeniu
TLS z portem gRPC. Przy następnym uruchomieniu trybu Local kontroler odnawia
certyfikat i atomowo zapisuje nowy adres, certyfikat i pin w dotychczasowym
`local-worker/worker.json`, zachowując ID, poświadczenie i katalog danych workera.
Certyfikat Network access i parowania urządzeń mają własny cykl życia.

Na początku zmiany trybu kontroler synchronicznie odłącza klienta presence i BFF.
BFF anuluje strumień `WatchOverview` poprzedniej sesji i odrzuca jej dalsze aktualizacje.
Podczas konfiguracji i po nieudanym uruchomieniu powłoka może obsłużyć ekran
ustawień bez dostępu do poprzedniego gatewaya. Zdarzenia zasilania korzystają
wyłącznie z prywatnego celu utworzonego dla działającej konfiguracji Local.

Karty komponentowe (`render_visual`) używają iframe `srcdoc` w rendererze.
Dokument dziedziczy CSP okna, więc `DocumentPolicy` dopuszcza dokładnie
hash przypiętego skryptu kitu (`KIT_SCRIPT_CSP`). Dla własnego HTML
(`render_html`) Electron osadza w karcie osobny `<webview>` z prywatną sesją.
Żądania zasobów podlegają blokadom tej sesji. Osadzony widok współdzieli
proces przeglądarki aplikacji i może powodować spekulacyjne zapytania DNS.
**Open in window** uruchamia osobny proces przeglądarki z blokadą resolvera.
Otwarcie kolejnego podglądu zamyka poprzedni. [Granica izolacji](agent-visuals.md#desktop-osobna-sesja)

Tryb lokalny korzysta ze zwykłego `CreateWorkerEnrollment` i `enrollWorker`, zamiast
tworzyć poświadczenia bezpośrednio w bazie. Oba tryby ładują dołączony frontend
z lokalnego BFF na loopback. Tryb zdalny uruchamia tylko worker, bez gatewaya/bazy;
BFF w kontrolerze używa osobnego poświadczenia desktopu przez przypięty TLS Network access.

**Negocjacja w trybie Remote.** Przed wysłaniem RPC lub otwarciem strumienia BFF
sprawdza protokół i dostępność metody. Wynik udanej negocjacji zachowuje przez 60 s.
Każde RPC nadal wymaga uwierzytelnienia. Pierwsza próba `GetClientCapabilities`
ma limit 2,5 s. Jeśli zakończy się błędem `DeadlineExceeded` lub `Canceled`, BFF
ponawia ją raz z limitem 1 s. Sprawdza też, ile czasu minęło od wysłania sondy,
żeby po wybudzeniu odrzucić spóźnioną odpowiedź. Nie ponawia operacji
użytkownika. Czas oczekiwania na obie próby wlicza się do limitu danego RPC.
Anulowanie jednego żądania nie przerywa negocjacji pozostałym.

Błąd poświadczenia, niezgodność protokołu i `Unavailable` (m.in. błąd weryfikacji
certyfikatu) kończą negocjację bez dodatkowej próby. Po nieudanej negocjacji
zwykłe wywołania przez sekundę dostają jej wynik od razu. Kolejne wywołanie po
tym czasie uruchamia nową negocjację. `Unavailable`, `Unimplemented`,
`Unauthenticated` lub `Canceled` bez anulowania przez klienta podczas RPC, także
w trakcie odczytu strumienia, unieważniają udaną negocjację. Zmiana celu BFF
blokuje ponowienie sondy i wysłanie oczekujących operacji do poprzedniego gatewaya.

**Web w procesie kontrolera.** Kontroler importuje `canopy-web.js` (handler adapter-node
bez własnego listenera, `scripts/build.ts`) przy pierwszym `initialize` i obsługuje go
własnym listenerem HTTP na stałym porcie okna. Każde żądanie ma własną granicę błędu
(500 albo zamknięcie połączenia), a nieobsłużony rejection lub wyjątek z modułu web jest
logowany zamiast kończyć kontroler z nadzorowanymi usługami
(`packages/transport/src/web/faults.ts`, `requests.ts`). Stdout kontrolera to prywatny protokół
Electronu, więc `console.*` w kontrolerze trafia do logu `web` (`logs/web.log`, to samo źródło
co wcześniej w Diagnostyce). Zmiana trybu (local ↔ remote) lub sparowanego komputera nie
restartuje web: kontroler zmienia cel BFF (`@canopy/domain/bff-target`: adres gatewaya,
token usługi, poświadczenie desktopu i trasy), BFF buduje nowego klienta gRPC, a otwarte
połączenia okna są zamykane, żeby SSE połączyło się z nowym gatewayem. Web nie ma osobnej
sondy liveness; sondowany jest tylko lokalny gateway. Pomiary (linux-x64, tryb lokalny):
web nie jest już osobnym procesem Bun (ok. 74 MB), kontroler rośnie z ok. 64 do ok. 92 MB;
UI odpowiada po ok. 130–145 ms zamiast 230–300 ms od startu kontrolera.
Token usługi serwera nie opuszcza serwera. Nowe urządzenie paruje się zaproszeniem
z Settings → Devices; stara instalacja automatycznie migruje przez zapisane
uwierzytelnienie własnego desktopowego workera. Szczegóły, ograniczenia i kolejne
etapy: [desktop-remote-frontend.md](desktop-remote-frontend.md).
Poświadczenie klienta jest ciphertext `safeStorage` w `desktop-client.enc` obok
zachowanego `worker.json`. Token enrollmentu nie trafia do `desktop.json`.
Otwarcie lokalnego UI nie czeka na gateway ani worker; ustawienia desktopu i
aktualizacje są dostępne offline. Zmiana trybu zatrzymuje lokalnie wykonywane zadania.

CLI agentów są wymaganiami komputera: **Claude Code (`claude`), Codex (`codex`),
Grok (`grok`)** instaluje i aktualizuje użytkownik, także przyciskiem w ustawieniach
workera. Desktop ani dystrybucja workera nie zawierają CLI; pobranie wymaga jawnej
akcji użytkownika. Claude Agent SDK pozostaje biblioteką JS;
każde wywołanie otrzymuje `pathToClaudeCodeExecutable` z PATH lub konfiguracji instancji.
Brak Claude daje status „Claude Code is not installed on this computer” w istniejącym
sondowaniu providerów. Własne pliki wykonywalne, loginy i profile native są zachowane.

Preload udostępnia status, konfigurację trybu w zaufanym lokalnym ekranie,
otwarcie ustawień oraz typowane operacje i subskrypcję aktualizacji aplikacji.
Brak dostępu do plików, shella i dowolnego IPC.
`appUpdateHistory()` (`canopy:app-update-history`) zwraca wyłącznie własną wersję,
poprzednią wersję i jednorazową flagę powiadomienia po aktualizacji.
Zapis w `userData/app-update-history.json` używa klientowego helpera preferencji
i atomowej wymiany pliku; pozostaje wspólny dla trybu lokalnego i zdalnego.
`releaseNotes()` (`canopy:release-notes`) odczytuje w main wyłącznie stały indeks
notatek Pages i zwraca zwalidowany JSON. Obie operacje sprawdzają nadawcę i origin
jak pozostały bridge, nie przyjmują URL-a, ścieżki ani danych innego komputera.
Renderer zachowuje `connect-src 'self'`. Przepływ UI opisuje [updates.md](updates.md#whats-new-po-aktualizacji).
Menu „Settings…” (`CmdOrCtrl+,`) pokazuje główne okno i otwiera ostatnią stronę
ustawień używaną w tym oknie (domyślnie `/settings`). Main wysyła `canopy:open-route`
dla `/settings` i jego podstron, rozmów `/threads/<id>` i `/bots/<id>` oraz widoków
`/projects`, `/connectors`, `/connectors/github`, `/connectors/mcp-server`,
`/pull-requests`, `/issues` i `/skills`. Trasy `/projects/<id>` i `/pull-requests/<id>`
przyjmują UUID albo UUID z sufiksem komputera po `~` (16 znaków szesnastkowych).
Preload oraz web ponawiają walidację ścieżki.
Menu przekazuje też sposób otwarcia, aby tryb **Keyboard only** pokazywał obrys po skrócie klawiaturowym.
Root layout używa `goto`, więc nakładka Settings zachowuje stronę pod spodem bez
przeładowania dokumentu. Żądanie czeka na `canopy:routes-ready` po zamontowaniu
aplikacji; ekran startowy bez działającej aplikacji ignoruje skrót.
`canopy://connectors` i powroty OAuth otwierają `/connectors` przez tę samą nawigację SPA.
Electron zgłasza `did-start-navigation` przed `will-navigate`. Desktop wstrzymuje
wysyłkę trasy na czas nawigacji głównej ramki. Po zmianie dokumentu (`did-navigate`)
czeka na nowe `canopy:routes-ready`. Gdy przekazuje adres dostawcy OAuth do
przeglądarki systemowej i anuluje nawigację, po `did-stop-loading` może od razu
przekazać trasę do dotychczasowego dokumentu.
„Change desktop mode…” w menu i trayu nie ma skrótu; dotychczasowy bridge
`openSettings()` (`canopy:settings`) nadal otwiera osobny wybór trybu `/desktop?settings=1`.
Każde wywołanie jest sprawdzane względem nadawcy i originu; obcy web nie może
zmienić lokalnej konfiguracji ani przesłać tokenu enrollment. Renderer ma sandbox,
contextIsolation i wyłączoną integrację Node. Linki zewnętrzne otwierają systemową
przeglądarkę. `canopy://enroll` jedynie wypełnia formularz — nie zużywa tokenu bez akcji użytkownika.
Format: `canopy://enroll?gateway=<encoded-origin>&web=<encoded-origin>&token=<encoded-token>`.
Formularz potwierdza gotowość przez IPC przed dostarczeniem sekretu z linku.
Lokalny frontend ma też dostęp do wyboru kanału, sprawdzenia i restartu aktualizacji.
Main weryfikuje historię kodu przed pobraniem wydania.
Konfigurację trybu oraz odbiór tokenu
może wykonać wyłącznie lokalna strona `/desktop`.

Polityka CSP dopuszcza skrypty z wybranego originu i hashe skryptów startowych
SvelteKit, bez `unsafe-eval` i `unsafe-inline` dla skryptów. Przy przeładowaniu dokumentu
main ponownie pobiera lokalny HTML, aby policzyć hashe. `DocumentPolicy.prepare`
wykonuje fetch poza sesją Chromium, więc dodaje nagłówek sesji bezpośrednio i odrzuca
przekierowania. Okno nie ładuje zdalnego webu. Hooki CSP mają filtr
`types: ["mainFrame"]`; osobny hook `onBeforeSendHeaders` autoryzuje wszystkie typy
zasobów i usuwa prywatny nagłówek na innych originach.

Migracja 0057 dodaje rodzaj klienta i jednorazowe migracje desktopów; proto rozszerza
parowanie i handshake addytywnie. `packages/ui/desktop` jest opcjonalnym
kontraktem typów. Mobile i przeglądarka nie muszą go implementować. Root workspaces
już obejmuje `apps/*`, więc nowa aplikacja nie wymaga zmiany konfiguracji workspaces.

### Ekran startu

Ekran startu i odzyskiwania wyświetla wersję z metadanych uruchomionego pakietu
Electron, razem z sufiksem wydania Beta lub Nightly. Proces główny przekazuje
wartość do preloadu przy tworzeniu okna, więc jest dostępna przy pierwszym
renderze także offline. Przy braku wersji, w tym w uruchomieniu z kodu źródłowego,
ekran pomija cały wiersz z numerem.

### Kolory okna i paski tytułu

Pełne palety Light / Dark z Settings → Appearance obejmują też tło okna.
Main zachowuje opcjonalny `appearance-cache.json` w userData, aby dobrać tło przed
utworzeniem BrowserWindow. Plik zawiera schemat, nazwy motywów, opcjonalne akcenty
i spakowane nadpisania kolorów. Main waliduje te pola przy odczycie pliku i przy
aktualizacji przez IPC, przyjmuje też starszy format bez nadpisań. Wyczyszczenie
kolorów w Appearance usuwa je z pliku. Preload odczytuje paletę startową przez
autoryzowane synchroniczne IPC. Przed pierwszym renderem powłoka aplikacji oraz
ekrany `/desktop` i `/desktop/migration` używają preferencji z cookie profilu
Electron lub palety startowej z preloadu. Cookie przechowuje też pozostałe
ustawienia motywu. Zmiany w Appearance aktualizują profil, kolory okna i plik
startowy. Ustawienia właściciela z gatewaya służą do pierwszego importu przy
braku zapisu lokalnego. Błąd zapisu pliku nie blokuje zmiany kolorów.
Szczegóły kontraktu i pomiarów opisuje [appearance.md](appearance.md).

Linux i Windows używają `titleBarStyle: hidden` bez natywnego overlay. Minimize,
maximize/restore i close rysuje web (`features/desktop/WindowControls.svelte`)
tokenami palety, więc podążają za motywem i schematem jasny/ciemny. Bridge
`windowControl()` wysyła `canopy:window-control` (ta sama autoryzacja co
pozostałe IPC), a `DesktopWindowState.maximized` przełącza ikonę i etykietę.
Kontrolki leżą w DOM po aplikacji i mają `no-drag`, więc biorą kliknięcia nad
regionem przeciągania nagłówka. W pełnym ekranie są ukryte. Krótka pionowa linia
oddziela je od akcji aplikacji. Każdy przycisk zajmuje pełną wysokość paska,
a przycisk zamykania sięga prawego górnego rogu. Przycisk maksymalizacji zmienia
kształt po zmianie stanu okna. Przy ograniczonym ruchu zmiana jest natychmiastowa.
Kontrolki skalują się z zoomem, dlatego `--window-safe-top` i rezerwa
`--window-controls-width` (7,5 rem w Standard, 6,75 rem w Compact) nie dzielą się
przez zoom. W wątku górny odstęp odpowiada [wysokości paska zakładek](workspace.md#jeden-rząd-nagłówka-i-przepełnienie).
Rezerwę po prawej dostają paski przy prawej krawędzi:
nagłówki stron (`data-window-titlebar`), chyba że obok stoi otwarty panel
(`data-window-side-panel`), oraz górne paski paneli (`data-window-end`). W panelu
Files/Diff/Preview rezerwę uwzględnia przełącznik trybu lub jego menu, a paski narzędzi
poniżej korzystają z całej szerokości. Panel szczegółów wątku ma na każdej
platformie desktop pasek tytułu 48 px, więc jego treść zaczyna się pod
kontrolkami. Otwarty modal przykrywa kontrolki backdropem jak resztę okna; na
Windows 11 nie ma menu Snap Layouts przy maximize (Win+Z działa). Zmiana schematu
ustawia nativeTheme; System reaguje na preferencję systemu.

### Stream Deck

W domyślnym profilu na Windows i macOS **Enable Stream Deck** w menu Canopy
lub w menu ikony w zasobniku włącza integrację na tym komputerze. Ustawienie
jest domyślnie wyłączone. Profil wskazany przez `CANOPY_USER_DATA` nie publikuje
połączenia. W trybie Remote nadal tylko Desktop nawiązuje połączenie z gatewayem.
Sam web nie obsługuje wtyczki. [Instrukcja, wymagania i budowa paczki](../apps/stream-deck/README.md)

Klawisze można konfigurować niezależnie. **Open Canopy** pokazuje okno, otwiera
formularz wątku w bieżącym projekcie, paletę poleceń, Decisions, Activity
lub Automations. **Track work** liczy wątki i boty według reguł
[Activity notch](#activity-notch), przed ograniczeniem liczby wierszy i niezależnie
od włączenia nakładki. Naciśnięcie otwiera kolejną pozycję z wybranego stanu.
Przejście do prośby o zgodę pozostawia decyzję właścicielowi w aplikacji.
Przy braku dopasowań lub niedostępnej funkcji wtyczka pokazuje ostrzeżenie.

**Check workers** pokazuje stosunek liczby workerów online do wszystkich,
**Check provider limit** procent pozostałego limitu według wskaźnika w szynie,
a **Check today’s usage** sumę tokenów wejścia i wyjścia albo koszt w USD
od północy UTC. Naciśnięcie otwiera odpowiednie ustawienia lub raport
[Usage](usage.md). Brak danych, niepełny raport lub niepełny koszt oznacza kreskę
w miejscu niedostępnej wartości. Koszt może obejmować szacunki.
Widoczne klawisze współdzielą odczyt co około dwie sekundy. Tylko przy widocznym
klawiszu Usage renderer pobiera raport dobowy, najwyżej raz na minutę w obrębie
bieżącego dnia i zakresu klienta. Po utracie podglądu na żywo klawisze pokazują
**Offline**. Okno główne może być zminimalizowane.

Po włączeniu Electron nasłuchuje na losowym porcie TCP wyłącznie na `127.0.0.1`.
Plik `stream-deck-v1.json` w katalogu danych Canopy zawiera port i losowy klucz
bieżącego połączenia. Na macOS plik ma tryb `0600`, na Windows dziedziczy
uprawnienia katalogu profilu. Procesy z dostępem do tego pliku mogą korzystać
z integracji. Wyłączenie lub zamknięcie aplikacji zamyka połączenia i usuwa
plik. Ponowne uruchomienie wymienia klucz. Każde połączenie przyjmuje jedną
uwierzytelnioną komendę z zamkniętej listy, bez dowolnych argumentów i adresów.
Poza przywołaniem okna polecenie trafia przez jednorazowy port IPC do głównej
ramki aplikacji na aktywnym originie BFF. Renderer wybiera cel nawigacji.
Do wtyczki wracają wyłącznie zweryfikowane liczniki, wartości limitów i użycia
lub wynik operacji. Tytuły, identyfikatory rozmów i poświadczenia gatewaya
pozostają w Canopy.

### Activity notch

**Settings → Notch → Activity notch** to domyślnie wyłączona
preferencja bieżącego profilu Desktop, w trybie lokalnym i zdalnym. Nakładka
i przełącznik są dostępne wyłącznie w aplikacji desktopowej na macOS i Windows.
Dopóki są pozycje do pokazania, czarny obrys jest widoczny również wtedy, gdy
Canopy ma fokus.

Przy włączonej nakładce wiersz **Position** wybiera jej położenie:

- **Notch**: wycięcie u góry na środku głównego ekranu, na Macu wokół kamery.
  Tego położenia nie da się przeciągnąć.
- **Edge**: zakładka 88 × 32 px przy górnej lub dolnej krawędzi albo 32 × 88 px
  przy bocznej. Wiersz **Edge** pokazuje miniaturę ekranu z trzema punktami na
  każdej krawędzi i podpis z bieżącym miejscem, na przykład „Right edge, 25% from
  the top”. Punkty to grupa radiowa obsługiwana strzałkami. Dowolne miejsce
  ustawia się przeciąganiem nagłówka nakładki wzdłuż krawędzi. Zakładka przechodzi
  na inną krawędź, gdy ta jest bliżej o więcej niż 12 px. W odległości 12 px od
  środka krawędzi zatrzymuje się na środku.
- **Floating**: pigułka z uchwytem, cieniem i cienką obwódką, przeciągana
  w dowolne miejsce obszaru roboczego. Środek ekranu w poziomie przyciąga ją
  tak samo jak środek krawędzi.

Położenie jest ustawieniem komputera, a nie profilu: proces główny zapisuje je
w `activity-notch.json` w katalogu danych aplikacji i powiadamia o zmianie okno
Canopy, także po upuszczeniu nakładki. Miejsce przy krawędzi i pozycja pigułki są
ułamkami obszaru roboczego, więc przetrwają zmianę rozdzielczości i skalowania.
Zapis pamięta też ekran, na który upuszczono nakładkę. Po jego odłączeniu nakładka
wraca na główny ekran. Plik z nieznanym kształtem albo wartością spoza zakresu
daje położenie domyślne: Notch na Macu, a na Windows zakładkę przy prawej krawędzi
na 25% wysokości.

Przy położeniu Edge lub Floating i więcej niż jednym podłączonym ekranie wiersz
**Display** wybiera ekran nakładki. Lista zaczyna się od **Main display**, które
podąża za ekranem głównym w ustawieniach systemu. Dalej są podłączone ekrany pod
nazwą systemową albo jako „Display N”, z rozdzielczością i dopiskiem „main display”
przy głównym. Zapisany ekran, którego teraz nie ma, pojawia się jako
**Disconnected display**, a nakładka do jego powrotu korzysta z głównego. Proces
główny wysyła listę ekranów do okna Canopy przy każdym podłączeniu, odłączeniu
i zmianie rozdzielczości. Settings wysyła zawsze pełne położenie razem z ekranem.
Po powrocie z położenia Notch zakładka lub pigułka wraca na ostatnio wybrany ekran.
Przeciągnięcie na inny ekran również go zmienia.
Reset w wierszu **Position** przywraca domyślne położenie. **Restore device defaults**
w sekcji **Notch** przywraca domyślne położenie i wyłącza nakładkę.

Przeciąganie zaczyna się po przesunięciu wskaźnika o 4 px po wciśnięciu nagłówka.
Krótsze naciśnięcie pozostaje kliknięciem. Strona nakładki zgłasza tylko początek,
ruch (raz na klatkę) i koniec. Pozycję kursora proces główny czyta sam, więc
strona nie może umieścić okna w dowolnym miejscu. Rozwinięta lista przesuwa się
razem z nagłówkiem, a zwinięta zakładka jedzie w oknie swojego rozmiaru. Ruch
i zmiana położenia działają bez przejścia, bo natywne okno przesuwa się razem
z nimi.

W położeniu Edge i Floating nagłówek leży po stronie, od której obrys rośnie: na
górze, a przy dolnej krawędzi i przy pigułce otwieranej w górę na dole. Wtedy
wiersze wychodzą z nagłówka do góry, a kolejność ich pojawiania się biegnie od
ostatniego. Zakładka przy bocznej krawędzi ustawia ikonę nad liczbą. Przy
rozwijaniu obie przesuwają się do nagłówka razem z obrysem, a przy zwijaniu wracają.
Pigułka otwiera się w dół, gdy pod nią mieści się pięć wierszy, a w przeciwnym
razie w górę. W zwiniętym stanie ikona i liczba
zajmują jego boczne skrzydła.
Ikona oznacza stan o najwyższym priorytecie, a liczba obejmuje wszystkie
widoczne w nakładce pozycje. Prośby o zgodę lub odpowiedź oznacza podniesiona
dłoń, a trwającą pracę pierścień, który przy zwiniętej i rozwiniętej nakładce
płynnie obraca osobny łuk raz na sekundę na kompozytorze (bez przerysowywania
SVG na głównym wątku). Ukończoną pracę
oznacza zielone koło z czarnym znacznikiem. Ikona ma kolor stanu, a liczba kolor
tekstu. Etykieta stanu w wierszu jest pigułką w kolorze
tego stanu. W rozwiniętej nakładce przy trwającej pracy przesuwa się po niej
powolny, kompozytowany refleks światła, jak w etykietach na żywo w aplikacji. Najechanie
kursorem lub kliknięcie rozwija obrys bez odbicia poza docelowy rozmiar okna,
a jego dolne rogi zaokrąglają się mocniej. Wiersze wysuwają się spod nagłówka
z rozmyciem, jeden po drugim, gdy
obrys do nich dorasta; od piątego wiersza kolejne dołączają razem z nim, a wiersz
dodany poniżej widocznej listy czeka, aż obrys zrobi mu miejsce. Powyżej pięciu
wierszy listę można przewijać, do 24 pozycji.
Lista zachowuje szerokość i położenie rozwiniętej nakładki, więc ruch krawędzi
nie skraca tytułów. Po odsunięciu kursora lista zaczyna wygasać, a obrys rusza
z krótkim opóźnieniem i łagodnym startem, dzięki czemu tekst zdąży zniknąć przed
dotarciem krawędzi. Ponowne najechanie w trakcie zwijania odwraca ruch od bieżącego
kształtu. W rozwiniętej liście nowe i usuwane wiersze zmieniają przezroczystość,
a pozostałe przesuwają się na nowe miejsca. Przy zmianie stanu ikona wyłania się
z rozmycia, na chwilę przekracza pełny rozmiar, a od niej rozchodzi się pierścień
w kolorze nowego stanu. Przejście z pracy do ukończenia przekształca ikonę.
Łuk pierścienia gaśnie, w jego miejscu pojawia się
zielone koło, a znacznik rysuje się, zanim koło nabierze pełnego koloru. Ikona
przy tym lekko podskakuje i rośnie, na moment się rozmywając. Powrót do pracy
odwraca te warstwy krócej. Ukończenie po innym stanie pokazuje znacznik od razu,
z podmianą jak przy innych stanach. Stara etykieta stanu odpływa w górę
z rozmyciem, a nowa wchodzi od dołu; tak samo zmieniają się tytuł i gałąź
wiersza, który już jest na liście. W liczniku animują się tylko zmienione cyfry: stara odchodzi
z rozmyciem w kierunku zmiany, nowa wskakuje z lekkim sprężynowaniem, kolejno
od lewej. Pojawiające się wycięcie wyostrza skrzydła z rozmycia. Systemowe
ograniczenie ruchu wyłącza animacje. Kliknięcie wiersza zwija listę, aktywuje główne okno i otwiera
odpowiedni wątek lub rozmowę bota.

Gdy pozycja przechodzi z trwającej pracy do ukończenia, błędu lub prośby o zgodę
albo odpowiedź, nakładka sama rozwija się jak powiadomienie i pokazuje tylko ten
jeden wiersz; licznik i ikona nadal obejmują wszystkie pozycje. Kolejna taka zmiana
zastępuje pokazany wiersz. Najechanie kursorem zatrzymuje powiadomienie i dalej
pokazuje tylko ten wiersz. Powiadomienie chowa się po 6 sekundach bez kursora,
chwilę po jego odsunięciu, po kliknięciu nagłówka lub Escape, a także gdy wiersz
wraca do pracy lub znika z listy. Kliknięcie wiersza otwiera go jak w rozwiniętej
liście. Po schowaniu nakładka wraca do zwykłego trybu i następne rozwinięcie
pokazuje wszystkie pozycje. Zmiana stanu przy rozwiniętej liście nie wywołuje
powiadomienia, bo lista już ją pokazuje.
Ukończenie pracy w rozmowie otwartej w aktywnym oknie Canopy aktualizuje stan
pozycji bez automatycznego rozwijania nakładki.

Nakładka stopniowo pojawia się przy pierwszej
pozycji i wygasa po wyczerpaniu pozycji lub wyłączeniu ustawienia. Zamknięcie
głównego okna od razu usuwa nakładkę.

Nakładka pokazuje aktywność wątków uruchomionych przez użytkownika oraz rozmów
z botami. Wątki utworzone przez boty, agentów, harmonogramy lub automatyzacje
nie trafiają na listę, do licznika ani do powiadomień nakładki. Decyduje
pochodzenie wątku, niezależnie od autora ostatniej wiadomości i ustawień
[paska bocznego](threads.md#not-started-by-you). Ze starszym gatewayem bez
`started_automatically` klient nadal rozpoznaje subagentów i wątki z harmonogramu.

Pierwszeństwo mają prośby o zgodę i odpowiedź, następnie błędy, trwająca praca
i nieodczytane wyniki.
Wiersz wątku ma układ wiersza z paska bocznego. Pierwsza linia to logo projektu
lub inicjały w kolorach z listy wątków, nazwa projektu i etykieta stanu; wątek bez
znaku projektu ma przerywany kwadrat jak w pasku bocznym. Druga linia to bieżący
tytuł wątku; wątek bez tytułu ma etykietę **Untitled thread**. Trzecia linia
pokazuje workera i katalog, gałąź worktree lub checkoutu oraz znak dostawcy
agenta, z tymi samymi regułami co pasek boczny: nazwa workera znika, gdy jedynym
workerem jest wbudowany worker aplikacji desktopowej, a długa gałąź traci środek
i zachowuje końcówkę. Wątek z połączonego komputera, którego workera nie ma na
liście, pokazuje nazwę komputera. Linia bez żadnej z tych informacji znika,
a pozostałe linie zostają wyśrodkowane w pionie. Lista nie rezerwuje miejsca na
pasek przewijania, więc wiersze mają ten sam odstęp od boków i dołu. Wiersz bota pokazuje w pierwszej linii
statyczną maskotkę odpowiadającą małemu awatarowi w rozmowach botów i słowo
**Bot**, a w drugiej jego bieżącą nazwę.
Jeśli brakuje nazwy, wiersz ma etykietę **Bot**. Długie tytuły, nazwy projektów,
workerów i gałęzi mieszczą się każde w jednej linii, a pełną wersję zachowują
podpowiedź i nazwa dostępna przycisku. Okno dostaje identyfikator wiersza,
etykietę, stan, obraz maskotki lub znak projektu, jeśli wiersz go ma, a dla
wątku nazwę projektu, workera, katalog, gałąź i dostawcę. Logo trafia do nakładki jako miniatura
36 × 36 pikseli. Treść rozmów pozostaje poza nakładką. Trasy
rozmów zostają w procesie głównym. Przy utracie połączenia lub zmianie gatewaya
Canopy czyści dostępne pozycje. Powiadomienia systemowe i ich preferencje
działają niezależnie.

Na macOS nieaktywujący panel Electron sięga do górnej krawędzi ekranu. AppKit
podaje wymiary fizycznego wycięcia, dzięki czemu jego środek pozostaje pusty.
Na ekranach bez wycięcia Canopy rysuje je programowo. Jeśli moduł AppKit
jest niedostępny, nakładka przylega do górnej krawędzi obszaru roboczego.
W położeniu Notch na Windows okno przylega do górnej krawędzi obszaru roboczego,
również przy pasku zadań umieszczonym u góry. Canopy dopasowuje nagłówek do
wysokości zwiniętego okna, jaką dopuścił system. Położenia Edge i Floating
korzystają z obszaru roboczego ekranu, więc omijają pasek zadań.
Natywne okno ma szerokość rozwiniętej nakładki i rośnie tylko w dół od narożnika,
który nie zależy od liczby wierszy. Przesunięcie początku okna na chwilę
pokazywałoby obrys nie na miejscu, zanim renderer przeliczy jego położenie.
Panel otwierany w górę, czyli przy dolnej krawędzi albo z pigułki u dołu ekranu,
ma więc od razu okno na pięć wierszy. Zakładka przy bocznej krawędzi blisko dołu
ekranu dostaje okno sięgające tak wysoko, jak panel może się podnieść. Przezroczyste boki okna
przepuszczają wskaźnik do aplikacji pod spodem; okno przejmuje go tylko nad
obrysem wycięcia. Aktualizacja i rozwinięcie nakładki
zachowują fokus aktywnej aplikacji.
Testy geometrii sprawdzają, że okno zakładki i pigułki nie przesuwa początku przy
zmianie liczby wierszy oraz że przeciąganie przyciąga do środka i zmienia
krawędź dopiero przy wyraźnie bliższej. Test położenia sprawdza odrzucanie
nieznanych pól i wartości spoza zakresu od renderera oraz powrót do położenia
domyślnego przy uszkodzonym pliku. Test integracyjny Electron, w położeniu Notch,
sprawdza widoczność przy aktywnym oknie Canopy,
zwijanie po animacji, wygaszanie i powrót aktywności podczas wygaszania, IPC,
przejście po kliknięciu w rendererze i sprzątanie po zmianie połączenia lub
zamknięciu okna. Zimny start pobranego Electron do pierwszego załadowanego
okna ma osobny limit 60 s, a samo zachowanie 25 s od tego momentu. Przy
niepowodzeniu test wypisuje etapy z czasem od uruchomienia procesu, więc
odróżnia wolny start od zablokowanego kroku. Pełną obsługę
wejścia i zachowanie systemu trzeba sprawdzić w sesji graficznej na obu
platformach:

- Na macOS sprawdzić kliknięcie przy aktywnej innej aplikacji, Dock i menu
  systemowe, ekran z wycięciem i ekran bez niego oraz Spaces i pełny ekran.
- Na Windows sprawdzić kliknięcie przy aktywnej innej aplikacji, Alt+Tab,
  pasek zadań, zamykanie ostatniego okna oraz skalowanie 100% i 150%.
- Na obu platformach sprawdzić brak przejęcia fokusu przy zmianie stanu
  i rozwinięciu listy, przejście do rozmowy po kliknięciu wiersza oraz
  zmianę głównego ekranu i odłączenie monitora.
- Na obu platformach sprawdzić przeciąganie zakładki i pigułki, także między
  ekranami o różnym skalowaniu, przechwytywanie wskaźnika poza oknem, brak
  kliknięcia po upuszczeniu oraz zużycie procesora przy wysokim oknie panelu
  otwieranego w górę.

### Widgety pluginów

W Desktopie na macOS i Windows paczka może zadeklarować jedno przezroczyste okno widgetu. W **Settings → Plugin settings → nazwa pluginu** otwórz **Desktop widget** i włącz **Show on desktop**. Wybierz ekran i położenie w jego obszarze roboczym. Przy domyślnych współrzędnych widget pojawia się w prawym dolnym rogu. Pozycja jest zapisana względem obszaru roboczego wybranego ekranu. Po odłączeniu monitora Canopy używa głównego ekranu i pamięta poprzedni wybór.

Okno ma 96 × 96 punktów logicznych. Pozostaje nad innymi aplikacjami po zminimalizowaniu Canopy, a kliknięcia i fokus obsługuje aplikacja znajdująca się pod nim. Canopy zamyka widget po odłączeniu gatewaya, wyłączeniu widgetu lub paczki i zamknięciu głównego okna. [Kontrakt widgetu](plugins.md#widget-desktopu)

### Pozycja i rozmiar okna

Główne okno zapisuje `window-state.json` w userData. Plik zawiera położenie i
rozmiar okna w zwykłym stanie (`getNormalBounds`), flagi maksymalizacji i pełnego
ekranu oraz ID monitora, na którym okno jest widoczne. Zapis jest atomowy.
Następuje 500 ms po ostatnim przesunięciu, zmianie rozmiaru lub zmianie stanu
oraz natychmiast przy zamknięciu okna. Przy zwykłym wyjściu i restarcie do
aktualizacji Desktop zapisuje stan po potwierdzeniu wyjścia, przed ukryciem
okien i zatrzymaniem usług. Dla ukrytego lub zminimalizowanego okna zachowuje
ostatni stan widocznego okna. Minimalizacja nie jest przywracana.

Przy tworzeniu okna `restoredBounds` (`window-bounds.ts`) najpierw wybiera zapisany
monitor, jeśli jest dostępny, także po zmianie układu ekranów. Jeśli go brakuje,
wybiera monitor z największą widoczną częścią zapisanego prostokąta, a gdy cały
prostokąt jest poza ekranami, najbliższy monitor. Pozycja i rozmiar mieszczące się
w obszarze roboczym wybranego monitora zostają zachowane. Pozycja częściowo poza
tym obszarem jest korygowana tak, by lewy górny róg był widoczny. Jeśli okno jest
w całości poza tym obszarem, Desktop je centruje. Rozmiar może się zmniejszyć do
rozmiaru obszaru roboczego z zachowaniem minimalnego rozmiaru okna. Gdy system
nie udostępnia listy ekranów, stosuje się domyślny rozmiar i centrowanie systemu.
Maksymalizacja i pełny ekran są przywracane po pierwszym `show()` w normalnych
bounds, więc cofnięcie maksymalizacji wraca do zapisanego rozmiaru. Okno wyboru
trybu ma stały, domyślny rozmiar. Na Linux pod Waylandem kompozytor może pominąć
pozycję; rozmiar i stany nadal działają.

### Paski okna macOS

Okna używają `hiddenInset` i pozycji kontrolek `{ x: 18, y: 18 }`. Regiony przeciągania
są ograniczone do jawnych pasków `data-window-drag` / `data-window-titlebar`.
Nagłówki stron działają przy rozwiniętym i zwiniętym sidebarze; wspólna wysokość to
48 px. Tylko kontrolki wewnątrz aktywnego paska dostają `no-drag`. Nie wolno ustawiać
`app-region` na dialogach, popoverach ani ich treści, nawet na `none`: Chromium 156
dziedziczy tę właściwość, a animacja dużego poddrzewa przebudowuje mapę regionów co klatkę.

Aktywny pasek ustawia `--window-control-region`. Reguła `@container style()`
sprawdza tę wartość i przypisuje kontrolkom dosłowne `no-drag`. Przy użyciu
`var()` bezpośrednio w `app-region` kontrolka może odziedziczyć `drag` z paska.
Oddzielenie warunku `:has()` od selektora przycisków ogranicza przeliczanie
stylów poza paskiem również w webie.

Akcja `windowModal` oznacza ostatni otwarty modal przez `data-window-modal-top`.
Paski pod nim nie mają deklaracji regionu; `no-drag` na zasłoniętym pasku odejmowałby
obszar szuflady występującej wcześniej w DOM. Zamknięcie przez Escape, przycisk lub
odmontowanie przywraca poprzedni modal. Obserwowany jest wyłącznie atrybut `open`
samego dialogu. Otwarty popover zawiesza paski, bez regionów na nakładce.
Toast w prawym dolnym rogu nie zawiesza pasków i nie deklaruje regionu.
Baner braku gatewaya jest odsunięty poniżej kontrolek okna.

Typowany bridge `windowState()` / `onWindowState()` przenosi `{ zoomFactor, fullscreen }`
przez `canopy:window-state`; odczyt wymaga tego samego sprawdzenia nadawcy i originu
co pozostałe IPC. Main publikuje stan po załadowaniu dokumentu, zmianie zoomu gestem
lub z menu, fokusie oraz wejściu/wyjściu z pełnego ekranu. Zoom pozostaje dostępny.
Renderer ustawia `--window-zoom` i `data-window-fullscreen`; rezerwa pozioma
`80px / zoom` oraz minimalna wysokość `48px / zoom` chronią stałe położenie natywnych
kontrolek. Rezerwa znika w pełnym ekranie i dotyczy tylko lewej kolumny pod kontrolkami.
Zdalny web rozpoznaje nowe metody bridge, więc starszy shell nadal może go otworzyć.

Przeciąganie i trafianie w kontrolki wymagają kontroli na natywnym macOS;
emulowanie `data-canopy-platform="darwin"` w przeglądarce nie sprawdza zachowania okna.

Zmiany wspólnego kodu są addytywne:

- `packages/ui/desktop`: opcjonalne typy bridge, bez zmian protokołu gatewaya.
- Gateway: telefony, połączone komputery i zdalne workery korzystają ze wspólnego TLS
  w Settings → Network access. Bootstrap i lokalny worker pozostają na loopback.
- Worker: opcjonalny `CANOPY_WORKER_STATUS_FILE`, raportujący stan linku bez sekretów.
- Web: dotychczasowy shell wyodrębniony do `AppShell.svelte`, ekran `/desktop`
  i feature-detectowana sekcja Settings → Desktop. Normalna przeglądarka zachowuje UI.

Mobile nie musi zmieniać kontraktów ani konfiguracji. Root zmieniono tylko w `bun.lock`.

## Cykl życia i katalogi

Przed startem Local kontroler przekazuje ścieżkę `userData/gateway.sqlite` w
`CANOPY_SQLITE_PATH` do `canopy-gateway migrate --sqlite-status`. Gateway sprawdza
schemat i tożsamość bazy z osobnego pliku `gateway.sqlite.authority`. W pustym profilu
`canopy-gateway migrate` tworzy bazę w katalogu profilu. Gateway dostaje tę samą
ścieżkę przy każdym restarcie. Tryb Remote korzysta z poświadczenia sparowanego
urządzenia i pozostawia lokalną bazę zamkniętą.

Gdy w profilu istnieje `postgres/data`, kontroler uruchamia przypięty PostgreSQL 18
na losowym porcie loopback. Importer łączy się przy użyciu zapisanego hasła
administratora i zachowuje identyfikatory oraz zaszyfrowane wartości. Po weryfikacji
kopii publikuje plik SQLite w katalogu profilu. Kontroler zatrzymuje postmastera
przed uruchomieniem gatewaya. `secrets.enc` i dane workera zostają na dysku.
Rozpoczęta wcześniej relokacja PostgreSQL zachowuje swój
protokół aż do zakończenia lub wycofania operacji.

Po publikacji importu klaster jest zablokowany dla gatewaya i służy już tylko jako
ręczna kopia awaryjna. Kontroler usuwa go razem z cache binariów 14 dni po
publikacji, liczonych od ostatniego zapisu `gateway.sqlite.postgres-import`.
Sprawdza to w tle przy każdym starcie lokalnego gatewaya na SQLite. Jeśli zachowuje
klaster, zapisuje w logu liczbę pozostałych dni lub powód odroczenia. Do takich powodów
należą obecność `postmaster.pid` albo zapisu relokacji `gateway-migration.json`, brak
potwierdzenia publikacji i brak zwykłego pliku `data/PG_VERSION`. Kontroler pomija też
katalog `postgres`, jeśli jest dowiązaniem lub zawiera na pierwszym poziomie coś poza
rzeczywistymi katalogami `data` i `versions`, np. ręcznie wykonaną kopię.
Pod blokadą importu kontroler zmienia nazwę całego katalogu
`postgres` na `postgres.retired-<id>` i dopiero wtedy usuwa pliki. Przerwane usuwanie
nie zostawia więc częściowego klastra, a kolejny start je dokończy. Profil bez
zachowanego klastra nadal odmawia startu, gdy brakuje zatwierdzonej bazy SQLite.
[Kod](../apps/desktop/src/runtime/postgres-retirement.ts) · [Test](../apps/desktop/test/database-upgrade.integration.test.ts)

Po przerwaniu importu kolejne uruchomienie wznawia pracę z tym samym źródłem.
Blokada systemowa serializuje kontrolery, również gdy Electron został zamknięty w trakcie
kopiowania. Brak lub podmiana zatwierdzonej bazy zatrzymuje start. Odzyskanie danych
wymaga odtworzenia profilu z kopii zapasowej, łącznie z plikami potwierdzającymi
tożsamość bazy i oryginalnym `secrets.enc`. Pełną kopię profilu wykonuj po zamknięciu
aplikacji. Wykrycie nieobsługiwanej wersji klastra zatrzymuje import przed pobraniem binariów.

Utworzenie i odtworzenie bazy wymaga lokalnego systemu plików obsługującego blokady
SQLite i dowiązania twarde, np. APFS lub NTFS. Proces zamyka plik roboczy przed
opublikowaniem go pod docelową nazwą w tym samym katalogu. Zajęta nazwa blokuje
publikację. Na POSIX Canopy synchronizuje także katalog. Na Windows po ponownym
otwarciu porównuje tożsamość w pliku bazy z zapisem ukończonej operacji.

### Ekran uruchamiania

Kontroler odczytuje zapisany tryb z `desktop.json` przed otwarciem pierwszego okna.
Skonfigurowana aplikacja ładuje `/desktop` jako ekran startu. Ikona pochodzi
z kanału zainstalowanej aplikacji i jest dostępna przed połączeniem z gatewayem.
Ekran pokazuje krótki status połączenia ze zdalnym hostem lub startu usług lokalnych,
a przy pobieraniu binariów do aktualizacji starszej bazy także pasek postępu. Błędy udostępniają „Try again”
i „Open desktop settings”. Jeśli zapisano połączenie z gatewayem, ekran odzyskiwania
pokazuje jego adres i udostępnia „Edit gateway address”.
Jeśli PostgreSQL zgłosi odmowę pracy z uprawnieniami administratora, ekran od razu
wyjaśnia przyczynę i poleca zamknąć Canopy oraz otworzyć je bez „Run as administrator”.
Komunikat wynika z odpowiedzi procesu bazy, nie z samego braku gotowości SQL;
pozostałe przyczyny nie są przypisywane uprawnieniom administratora.
Niepoprawny plik konfiguracji również prowadzi do odzyskiwania, zamiast do pierwszego uruchomienia.
Formularz wyboru trybu pojawia się tylko bez konfiguracji albo po jawnym otwarciu
wyboru trybu (`/desktop?settings=1`). Ekran zawiera wyłącznie wybór local/remote
i pola połączenia. Aktualizacje pozostają w Settings → App updates, a skrót Quit w Settings → General → Device → Desktop app.
„Back to Settings” i Escape zamykają osobne okno wyboru, przywracając poprzedni
widok Settings bez zapisu ani przeładowania; pierwsze uruchomienie nie ma przycisku powrotu.
Zapis niezmienionych pól tylko wraca. Main i kontroler również pomijają wtedy
zapis, parowanie i restart usług. Nowe zaproszenie lub enrollment są zmianą.
Wyłącznie rzeczywista zmiana zapisanej konfiguracji pokazuje ostrzeżenie o zatrzymaniu
agentów oraz natywne potwierdzenie z domyślnym Cancel. Postęp i błąd zapisu są inline;
pierwszy start usług nadal pokazuje ekran startu.
Okno pozostaje ukryte do `ready-to-show`, a natywne tło podczas nawigacji odpowiada
zapisanemu schematowi. W trybie System podąża za wyglądem systemu.
Ekran startu ma ten sam pasek przeciągania
i `--window-safe-top` co konfiguracja; wskaźnik respektuje ograniczenie ruchu.
Zdalny web ma 3-sekundowy limit sondy dokumentu. Jeśli działa, otwiera się od razu,
a niedostępny gateway obsługuje istniejący ekran webu; jeśli sam web nie odpowiada,
lokalny ekran startu pokazuje błąd i działania naprawcze.
W trybie zdalnym **Settings → Workers** i **Settings → Desktop → Gateway**
pokazują stan połączenia lokalnego workera i zapisany adres gatewaya z lokalnego
kontrolera. Pole **Desktop gateway address** dotyczy aplikacji. Zarejestrowany
worker korzysta z własnej konfiguracji połączenia. Lista zarejestrowanych workerów
pochodzi z gatewaya. Podczas awarii
pokazuje ostatni znany stan lub informację o oczekiwaniu na pierwszą listę.
**Edit gateway address** w ustawieniach i w komunikacie o awarii połączenia
otwiera istniejący lokalny formularz z zapisanym adresem. Tę samą konfigurację
otwierają **Open desktop settings** w szczegółach połączenia i **Change desktop mode…**
w menu aplikacji, niezależnie od stanu połączenia.

Po przygotowaniu bazy kontroler uruchamia gateway, przeprowadza enrollment i uruchamia workera.
Lokalny BFF służy także jako ekran konfiguracji przed uruchomieniem bazy.
Podczas startu kontroler sprawdza stan bazy przez CLI oraz gotowość gatewaya i BFF przez gRPC i HTTP.
Kontroler wysyła status do Electron tylko przy zmianie; każde zdarzenie przebudowuje menu
aplikacji i traya w wątku UI, który dostarcza też wejście; ten sam stan nie jest powtarzany co sekundę.
Nadzorca sprawdza liveness co 5 sekund, z limitem 5 sekund na sondę. Gateway odpowiada
anonimowym `UpdateService.Check` bez tokenu, zapytań do bazy i odpytywania połączonych
komputerów. Web działa w procesie kontrolera, więc nie ma osobnej sondy ani restartu.
`GetOverview` służy danym aplikacji, nigdy kontroli procesu.
Restart wymaga co najmniej 30 sekund kolejnych nieudanych sond; sukces zeruje ten czas.
Nowy proces, również po restarcie, musi najpierw odpowiedzieć poprawnie. Nadzorca nie
zabija procesu, który nadal startuje. `suspend` zatrzymuje sondy, a `resume` i `unlock-screen`
zerują porażki i dają 30 sekund ochrony. Luka timera powyżej 15 sekund lub sonda
obejmująca taką lukę daje tę samą ochronę, także bez zdarzenia Electrona. Wynik sprzed
uśpienia, zmiany konfiguracji lub wymiany procesu jest ignorowany.
Każda porażka zapisuje timeout, kod gRPC albo status HTTP; restart zapisuje czas
nieprzerwanej awarii i ostatnią przyczynę. Przejściowy błąd nie zmienia fazy aplikacji
na startowanie. Przed restartem gatewaya kontroler próbuje ogłosić `restarting`;
SIGTERM pozwala też gatewayowi zamknąć łącza z zapowiedzią. Po 10 sekundach bez wyjścia
nadzorca kończy wyłącznie własną grupę procesu. Gdy gateway nie odpowiada ani nie
obsługuje sygnału, zapowiedź jest niemożliwa i partner widzi nieoczekiwaną utratę.
Worker raportuje stan plikiem, ale utrata połączenia z gatewayem ani nieświeży status
nie powodują jego zabicia. Worker sam ponawia połączenie. Po wyjściu procesu nadzorca
loguje kod lub sygnał, PID i czas działania, na Windows także pełny kod procesu
uzyskany z systemu. Lokalny gateway ponawia start z
opóźnieniem 0,5–30 sekund aż do zamknięcia aplikacji lub zmiany konfiguracji.
Po co najmniej 30 sekundach działania gatewaya następna próba wraca do 0,5 sekundy.
Początkowa konfiguracja nadal ma osobne limity gotowości. Pozostałe procesy
mają budżet 8 prób z opóźnieniem 0,5–30 sekund; kod 78 workera nie jest ponawiany.

Opóźnione zdarzenie statusu lub IPC podczas zamykania może trafić na okno, którego `WebContents`
został już zniszczony. Dostarczanie do okien sprawdza oba poziomy życia i ignoruje wyłącznie
ten wyścig, żeby zamykanie nie kończyło głównego procesu wyjątkiem Electrona.
Odczyt `WebContents` dla autoryzacji IPC, nagłówków sesji i unieważnienia sesji
pomija zniszczone okna, zanim dotknie natywnego gettera.
Zamknięcie ostatniego okna na Windows/Linux może więc
dokończyć Quit i zatrzymać usługi; martwe okno nie blokuje też żądań drugiego okna.
Callbacki nawigacji zachowują wcześniej przechwycony obiekt lub id, zamiast odczytywać
go ponownie ze zniszczonego okna.
Uruchomienie drugiej instancji w trakcie zamykania jest zapamiętywane i powoduje relaunch po
zakończeniu sprzątania, zamiast ginąć w blokadzie jednej instancji.

Jeśli kontroler zakończy pracę tuż przed zapisem do jego `stdin`, np. podczas
wysyłania stanu `shutting_down`, Electron obsługuje błąd strumienia (`EPIPE`).
Odrzuca żądanie, którego nie zdołał wysłać, i usuwa jego licznik czasu.
Nie ponawia operacji. Po wyjściu kontrolera kończy pozostałe oczekujące żądania.

Worker kończy pracę przed gatewayem, a web w kontrolerze od razu zamyka listener i połączenia.
POSIX używa własnych grup procesów. Windows zamyka stdin sidecarów. Jeśli trwa
import, kontroler zatrzymuje również źródłowy PostgreSQL przez SIGINT na POSIX
lub `pg_ctl stop -m fast` na Windows. Po 10 sekundach dla danej usługi następuje
wymuszone sprzątanie grupy lub `taskkill /PID <owned-pid> /T /F`. Nie ma wyszukiwania
procesów po nazwie. Kontroler otrzymuje EOF po śmierci Electron i ma 30-sekundowy
limit całego sprzątania, również podczas trwającego startu. SIGKILL całego drzewa
procesów lub awaria OS nie daje możliwości wykonania shutdown; trwałość zapewnia WAL.
Przed instalacją aktualizacji main czeka na wyjście kontrolera. Na Windows także
35-sekundowy awaryjny limit main kończy całe własne drzewo przez `taskkill /T /F`,
zamiast zabijać wyłącznie kontroler i pozostawiać procesy blokujące pliki aplikacji.

Electron trzyma blokadę jednej instancji, a lokalny gateway blokadę wyłącznego
uruchomienia przy pliku SQLite. Podczas importu źródłowy PostgreSQL sprawdza, czy
katalog danych jest zajęty przez żywy postmaster. Gdy kontroler zginie bez sprzątania
(`kill -9`, OOM), sidecary Bun kończą się same po EOF na stdin, ale postmaster nie obserwuje
rodzica i zostaje osierocony. Następny start (`stopOrphan` w `runtime/database.ts`) czyta PID
z `postmaster.pid` i — tylko gdy to postgres obsługujący dokładnie ten katalog (Linux
`/proc/<pid>/cmdline`, macOS `ps`, Windows `pg_ctl status`) — zatrzymuje go `pg_ctl stop -m fast`,
w razie potrzeby `-m immediate`, i dopiero wtedy uruchamia własny. Wcześniej taki start wisiał.
Pokrywa to test integracyjny „a postmaster orphaned by a killed guardian…”.

Pliki pod `userData`:

```text
secrets.enc                 # ciphertext OS keychain; 0600 na POSIX
desktop.json                # tryb/adresy; bez tokenu enrollment
app-updates.json            # wybrany kanał desktopu; zapis atomowy w main, bez gatewaya
remote-update.json.<hash>    # historia zdalnej aktualizacji per desktop device; bez credentiali
remote-update.json          # tryb lokalny: historia aktualizacji zleconych przez połączone komputery
app-shortcuts.json          # quitShortcut; zapis atomowy w main, bez gatewaya
app-update-checks.json      # częstotliwość i ostatnie sprawdzenie aktualizacji desktopu
web-port                    # stały port web UI, więc localStorage (preferencje urządzenia) przetrwa restart
window-state.json           # pozycja, rozmiar, maksymalizacja, pełny ekran i ekran głównego okna
gateway.sqlite              # aktywna lokalna baza gatewaya
gateway.sqlite.authority    # trwała tożsamość zatwierdzonej bazy
gateway.sqlite.postgres-import # potwierdzenie importu z PostgreSQL, jeśli go wykonano
postgres/data/              # klaster starszej instalacji; usuwany 14 dni po imporcie
postgres/versions/<pin>/    # zweryfikowany runtime; installed.json oznacza pełną instalację
postgres/versions/*.download/ # częściowe pobranie do wznowienia; nigdy nie służy do startu
postgres.retired-<id>/      # katalog postgres w trakcie usuwania; kolejny start kończy usuwanie
local-worker/worker.json    # credential; 0600 na POSIX
remote-workers/<hash>/      # osobna tożsamość dla każdego gatewaya
logs/                       # redakcja sekretów; 5 MiB + 3 rotacje na usługę
```

Nowe worktree lokalnego workera nie leżą w tym katalogu, tylko w `~/canopy/worktrees`. Starsze zostają w
`local-worker/data/worktrees` i pozostają zarządzane ([worktrees.md](worktrees.md#położenie)).

Settings → Diagnostics pokazuje bieżące rozmiary plików Canopy w kategoriach
logów, danych, cache, aplikacji i bazy. Lokalny gateway otrzymuje rooty przez
prywatne środowisko kontrolera; wspólny rejestr skanuje wyłącznie znane, zarządzane
wpisy katalogu danych, pomijając nieznane wpisy i projekty. Wyklucza też scratch,
worktree oraz robocze workspace botów. Dane workerów, również
zachowanych instancji zdalnych, należą do sumy desktopu; osobnych wierszy
workerów nie dodaje się ponownie. Pliki SQLite i zachowany katalog `postgres/data`
są mierzone na dysku. Wersje runtime PostgreSQL są aplikacją.

W trybie remote bundlowany worker raportuje rozmiary całej aplikacji przez
uwierzytelniony WorkerLink do wybranego gatewaya. Widzą je także klienci web/mobile
tego gatewaya i połączone komputery z dostępem do diagnostyki. Gdy taki raport
nie jest dostępny, lokalny BFF dodaje zapasowy snapshot `This desktop`, dostępny
przez tę samą sesję uruchomienia co pozostałe API, również przy niedostępnym zdalnym
gatewayu; błędy uwierzytelnienia nadal odrzucają żądanie. Samego fallbacku nie przesyła
dalej. Po nadejściu sumy aplikacji z workera zapasowy wiersz znika. Oba tryby używają
ograniczonego, asynchronicznego skanu najwyżej raz na minutę i zwracają cache bez
czekania na odczyt dysku; częściowy wynik oraz czas próbki pozostają jawne.
Szczegóły zakresu i limitów: [diagnostics.md](diagnostics.md#331-bieżąca-zajętość-plików-canopy).

### Diagnostyka pamięci Desktop

Zakończ Canopy i uruchom je ponownie z `--log-memory`. Na macOS użyj
`open -a Canopy --args --log-memory`. Na Windows możesz dopisać ` --log-memory`
po zamykającym cudzysłowie w polu **Target** skrótu do Canopy. Flaga działa do
końca tego uruchomienia. Kolejne uruchomienie bez flagi wyłącza próbkowanie.

Próbki trafiają do `desktop.log` (pamięć hosta i procesy Electronu) oraz `web.log`
(RSS, sterta JS i pamięć zewnętrzna kontrolera). Przy połączonych komputerach
włącz pomiar na obu maszynach. Gdy problem wystąpi, zapisz godzinę i użyj
**Settings → Diagnostics → Reports and logs → Collect logs**, wybierając oba
komputery i zakres **24 hours**. Pobierz ZIP, gdy komputery są dostępne. Menu
**Open logs folder** otwiera lokalne pliki na wypadek niedostępności gatewaya.
[Format i zakres próbek](diagnostics.md#711-próbki-pamięci-desktop)

### Settings → Linked computers

Tryb lokalny może dodatkowo sparować swój gateway z innym własnym komputerem;
to nie nowy tryb pracy. Telefony i komputery łączą się przez **Settings → Network access**
([network-access.md](network-access.md)): jeden przełącznik, listener na wszystkich interfejsach,
port wybrany raz i zapisany w bazie, adresy wykrywane przy każdej zmianie sieci. Nie trzeba niczego
wybierać w Desktop settings. „Link a computer” przy wyłączonym dostępie włącza go jednym kliknięciem.
Listener używa przypiętego TLS; firewall systemu może zapytać o zgodę na połączenia przychodzące.
Kod jednorazowy i lista adresów są w „Link a computer”; druga strona wybiera „Enter code”.
Porównanie odcisków obu certyfikatów jest dostępne na liście.

Gdy oba komputery są w tej samej podsieci, znajdują się przez mDNS i zapisują nową trasę
(źródło „Local network”) dopiero po przypiętym handshake'u; ogłoszenie zawiera wyłącznie rotowany,
nieprzezroczysty identyfikator ([etap 6](linked-computers.md#konkretny-protokół-etapu-6)).
Przełącznik „Find linked computers on this network” wyłącza to dla danego komputera. Na macOS
pierwsze ogłoszenie wywołuje systemowe pytanie o dostęp do sieci lokalnej: `Info.plist` zawiera
`NSLocalNetworkUsageDescription`. `NSBonjourServices` nie jest potrzebne, bo gateway używa gniazda
UDP, nie API Bonjour, a typy usług są losowe i rotowane. Odmowa dostępu wyłącza tylko wykrywanie;
trasy ręczne i ogłaszane działają dalej. Włączony Network access jest potrzebny, żeby
inne komputery mogły znaleźć ten; przy wyłączonym komputer tylko szuka partnerów.

Electron ogłasza sleep/resume oraz quit/update prywatnym kanałem do kontrolera,
który wywołuje lokalne API gatewaya. Sekrety i klucze pozostają w gatewayu.
`suspend` wysyła zapowiedź snu od razu, poza kolejką startu, z deadline 500 ms, bez
blokowania systemu. Jest to best effort: gdy zapowiedź nie zdąży, partner pokaże
Unreachable since …; gdy dotrze, zachowuje Asleep since … do wznowienia. `resume`
resetuje nadzór od razu, a online ogłasza po 5 sekundach; ponowny sen anuluje ten timer,
co ogranicza zmiany stanu podczas krótkich dark wake/Power Nap. `unlock-screen` ogłasza
powrót od razu. Quit anuluje oczekujące ogłoszenie online. Aktualizacja, również zdalna,
ogłasza Updating…, zwykłe wyjście Offline since …, a restart nadzorcy Restarting….
Okno powrotu aktualizacji/restartu wynosi 5 minut; potem partner pokazuje Unreachable.
Pełna tabela i zgodność starszych partnerów: [linked-computers.md](linked-computers.md#obecność-i-odwołanie).

Wake oraz zmiana sieci wymuszają nowe sesje partnerów z tymi samymi pinami; przed
zamknięciem starych sesji gateway wysyła nowe trasy. Niedostępność partnera nie blokuje
lokalnych Settings ani list. Wspólny overview zachowuje ostatnie workery, projekty i wątki;
zdalne akcje są wyłączone z powodem, a treść lustra pozostaje do czytania. BFF rozdziela
sesje lokalnych i zdalnych unary oraz lokalnych i zdalnych streamów.

Menu aplikacji otwiera ustawienia i katalog logów; tray pokazuje stan workera
i znalezione CLI. macOS używa hidden-inset z miejscem na traffic lights w sidebarze;
Linux i Windows zachowują natywną ramkę. Jedna instancja przypada na katalog danych.

Kopię zapasową katalogu danych wykonuj po zamknięciu aplikacji. `secrets.enc` jest
związany z magazynem kluczy użytkownika/OS; samo skopiowanie go na inny komputer
nie zapewnia możliwości odszyfrowania bazy sekretów gatewaya. Do przeniesienia
gatewaya na inny komputer służy relokacja opisana poniżej.

## Migracja gatewaya Local

W **Settings → Desktop** otwórz **Migrate gateway**. Operator najpierw przygotowuje
host zgodnie z [instrukcją wdrożenia](deploy.md), w tym adresy Network access
używane po przełączeniu. Podaj nazwę hosta SSH, alias z konfiguracji SSH lub
adres w formie `user@host`. Klucz hosta musi być wcześniej zaufany w OpenSSH,
a logowanie ma działać bez interakcji. Relokacja SQLite wymaga zgodnej wersji Canopy i schematu na celu.
Move tworzy podpisaną kopię przez `VACUUM INTO`, a Join wysyła dane właściciela
do zatwierdzenia na istniejącym serwerze. Starsza relokacja PostgreSQL używa
`psql` i `pg_dump` w wersji co najmniej takiej jak major źródła.

Próba odtworzenia działa na odizolowanej bazie po stronie celu. Przy właściwym
przełączeniu kontroler utrwala blokadę startu i czeka, aż gateway zakończy
przyjmowanie zadań i sam zamknie się po opróżnieniu pracy. Kontroler czeka
na wyjście lokalnego workera, sprawdza trwałą blokadę źródła, wykonuje końcowy
eksport i czeka na potwierdzenie celu. Przerwana migracja jest widoczna na
ekranie startowym. Przed zatwierdzeniem można wycofać operację po potwierdzeniu
przez cel. Po zatwierdzeniu kontroler sprawdza stan celu i kontynuuje
odzyskiwanie z zatrzymanym źródłem.

Tryb Remote używa osobnego poświadczenia klienta przechowywanego przez magazyn
kluczy systemu. Worker zachowuje ID, poświadczenie, dziennik i istniejące
katalogi sesji. Klucz szyfrowania przenoszonego gatewaya jest wysyłany
przez uwierzytelnione SSH z prywatnego kontrolera. Renderer widzi stan,
czasy i publiczne adresy.

Dołączenie kolejnego Desktopu uruchamia się osobno na tym komputerze,
również gdy wróci do sieci później. Kontroler przekazuje dane należące do
gatewaya tego komputera, a przed importem użytkownik lokalnie zatwierdza
końcowy raport, rozstrzyga konflikty i zezwala na przekazanie wybranych
sekretów. Zmiana raportu wymaga ponownej zgody. Klucz szyfrowania dołączanego
gatewaya pozostaje na źródle.

## Build i uruchomienie

Wymagania środowiska budującego: Bun **1.4.5**, Node **24 lub nowszy**, natywny host
zgodny z docelowym OS/arch. Domyślna paczka zawiera jeden Bun i deklaruje
`databaseBootstrap: "sqlite-v1"` w `target.json`. Jawne ustawienie
`CANOPY_BUILD_SQLITE_RUNTIME=0` podczas budowania służy testom zgodności
z poprzednim bootstrapem PostgreSQL. CLI agentów instaluje się osobno: ręcznie albo przyciskiem
w ustawieniach workera.
Linux potrzebuje zwykłych bibliotek Electron i odblokowanego Secret Service/KWallet;
nie stosujemy fallbacku plaintext ani `--no-sandbox`.
Narzędzie fpm do deb potrzebuje `libcrypt.so.1` (na Arch: `libxcrypt-compat`).
Do pakowania zapewnij kilka GiB wolnego miejsca w `TMPDIR`. Jeśli tmpfs `/tmp`
jest zbyt mały, ustaw `TMPDIR` na katalog na dysku.

Z katalogu repozytorium:

```sh
bun install
bun run --cwd apps/desktop build
bun run --cwd apps/desktop dev
```

Instalatory (wybierz polecenie na odpowiednim hoście):

```sh
bun run --cwd apps/desktop package:linux
bun run --cwd apps/desktop package:mac
bun run --cwd apps/desktop package:windows
```

`CANOPY_TARGET` opcjonalnie deklaruje cel i musi zgadzać się z hostem. Build odrzuca
cross-host, zamiast dołączyć niezgodne biblioteki sharp lub pin PostgreSQL. Do ponownego
pakowania już zbudowanego runtime: `bun run --cwd apps/desktop scripts/package.ts`.
`CANOPY_CHANNEL` jawnie wybiera wygląd buildu. Bez tej zmiennej powłoka rozpoznaje
Stable, Beta i Nightly po `CANOPY_VERSION`; wersja deweloperska i uruchomienie
ze źródeł bez wersji mają ikonę Dev. Wydania ustawiają obie zmienne.
Przykład: `CANOPY_CHANNEL=beta CANOPY_VERSION=0.2.0-beta.1 bun run --cwd apps/desktop package:mac`.
Wynik jest w `apps/desktop/release/<kanał>/`; katalog jest ignorowany przez git.
Skrypt pakowania w razie zmiany kanału przebudowuje powłokę i zachowuje
zbudowany runtime. Ikony klienta web trafiają do paczki razem z plikami
skompresowanymi przez adapter SvelteKit, zgodnie z manifestem tego buildu.
Do zasobów Electrona skrypt kopiuje PNG wybranego kanału.
Pakowanie wydań na macOS wymaga aktywnego Xcode 26 lub nowszego, aby skompilować ikony.

| Cel | Host / przykład runnera GitHub Actions | Pakiet PG | Instalator | Weryfikacja tutaj |
| --- | --- | --- | --- | --- |
| Linux x64 | `ubuntu-24.04` | `linux-x64` | AppImage, deb | build + run AppImage |
| Linux arm64 | `ubuntu-24.04-arm` lub natywny self-hosted ARM64 | `linux-arm64` | AppImage, deb | niewykonana |
| macOS arm64 | `macos-26` (pakowanie), `macos-15` (build runtime wydania) | `darwin-arm64` | dmg, zip | testy natywne w CI |
| macOS x64 | `macos-26-intel` (pakowanie), `macos-15-intel` (build runtime wydania) | `darwin-x64` | dmg, zip | testy natywne w CI |
| Windows x64 | `windows-2025` | `windows-x64` | NSIS `.exe` + `.blockmap`, feed kanału; Azure Trusted Signing | Release uruchamia NSIS i sprawdza sidecary |

Linux x64, macOS arm64/x64 i Windows x64 są pełnymi celami każdego kanału: nightly,
beta i stable. Linux arm64 pozostaje eksperymentalny (`continue-on-error`): beta
i stable budują go zawsze, nightly tylko z `desktop_all_targets: true`.
PR-y ze zmianami powłoki Electron lub wspólnego interfejsu web uruchamiają
[sprawdzenia dotkniętych klientów](release.md#workflowy-github-actions). Podpisany instalator
Windows buduje i weryfikuje workflow wydania (`release.yml`).
Workflow `desktop-windows.yml` uruchamiany ręcznie (`workflow_dispatch`) buduje
Windows na `windows-2025`, wymaga sekretów Azure i kontroli podpisów.
Instaluje NSIS i uruchamia zainstalowane
sidecary gateway/worker z `--version`.
Nie publikuje tagów ani wydań; artefakt Actions przechowuje przez 3 dni.

Po potwierdzeniu wyniku Push CI job `desktop-build` w Release buduje runtime dla wskazanego
SHA. Job `desktop` pakuje go akcją `.github/actions/package-desktop` z wersją i kanałem wydania,
a następnie sprawdza wymagane podpisy. Na Windows ten sam job sprawdza instalację, aktualizację
i deinstalację przed przekazaniem paczki do publikacji. Z `CANOPY_VERSION` i `CANOPY_CHANNEL` nazwy plików
to `Canopy-<wersja>-<linux|darwin|windows>-<x64|arm64>.<ext>`. macOS dostaje też `zip`.
Gotowe pliki trafiają do `apps/desktop/release/<kanał>`. Przed budową sprawdź `process.platform/process.arch`;
host musi odpowiadać wierszowi tabeli. Brak Windows arm64 jest celowy.
Runner nie potrzebuje sekretów gatewaya ani kluczy providerów. Publikowanie
wyłączono (`--publish never`). Metadata `homepage` używa identyfikatora `canopy://desktop`;
repozytorium nie deklaruje publicznej strony produktu.

W CI pakowanie macOS i Windows ma maksymalnie trzy próby z przerwami 30 i 60 sekund,
aby przetrwać przejściowe błędy podpisywania i notaryzacji Apple/Azure. Ponawiane jest
całe wywołanie `scripts/package.ts` po niezerowym kodzie wyjścia, bez analizy tekstu błędu.
Runtime buduje się raz; błąd kompilacji nie uruchamia retry. Przed ponownym pakowaniem
akcja usuwa katalog wynikowy bieżącego kanału, aby nie zachować częściowych instalatorów,
feedów ani podpisów. Cache pobrań i zbudowany runtime pozostają. Anulowanie i ostatni
błąd kończą job. Upload w Release wymaga poprawnego wyniku kontroli podpisów. Linux i lokalne
polecenia `package:*` zachowują jedną próbę. Istniejący retry staplera macOS działa
niezależnie, wewnątrz próby pakowania.

Układ zasobów jest taki sam dla każdego celu (`.exe` wyłącznie przy Bun na Windows):

```text
resources/runtime/
  canopy-controller.js
  canopy-gateway.js
  davey.<platforma>-<hash>.node  # szyfrowanie rozmów Discorda
  canopy-worker.js
  canopy-web.js             # handler web (UI + BFF) ładowany przez kontroler, bez osobnego procesu
  bun[.exe]
  postgres.json             # dokładna wersja, major, platforma i SHA-512 z bun.lock
  web/                      # assets identycznego adapter-node build
  node_modules/             # sdk.mjs Claude Agent SDK oraz natywne @img sharp/libvips
  licenses/
  THIRD_PARTY_NOTICES.md    # skąd pochodzą licencje środowiska natywnego
  THIRD_PARTY_NOTICES.txt   # wygenerowany wykaz tego buildu
  target.json
```

Źródło relokowalnych binariów: `@embedded-postgres/<platform-arch>`
**18.7.0-beta.19**, bazujące na dystrybucji Zonky. Wersja i integralność npm są
przypięte w `bun.lock`; podczas build wersja jest dodatkowo sprawdzana. Licencje
PostgreSQL, MIT opakowania, Apache-2.0 dystrybucji oraz odnośniki do bibliotek
zależnych dołączono do paczki. Ekran **Settings → Open-source licenses** korzysta
z wykazu lokalnego buildu także w trybie zdalnym. Informacja o plikach Electron
i Chromium jest w [notach desktopowych](../apps/desktop/THIRD_PARTY_NOTICES.md).

Shell main/preload wraz z electron-updater jest zbundlowany do `dist/*.cjs`.
Zależności desktopu są `devDependencies`, więc asar zawiera wyłącznie `dist` i
`package.json`. Gateway, worker, web i kontroler są minifikowanymi bundlami JS
uruchamianymi jako `bun <entry>.js`; zachowują stdin i grupy procesów.
`CANOPY_INSTALL_KIND=desktop` nadal wyłącza samodzielną podmianę workera/gatewaya.
Nie wykonujemy drugiego `bun install --production` z zależnościami całego monorepo.

### Binaria PostgreSQL do importu starszego profilu

Build zapisuje pin z `bun.lock`. Jeśli starszy profil wymaga importu i nie ma gotowego
cache, runtime pobiera tę wersję tarballa z npm,
bez rozwiązywania `latest` i ponownego zaufania do metadanych rejestru. SHA-512
jest sprawdzane przed rozpakowaniem. Ponowienie częściowego pobrania używa HTTP Range;
serwer bez Range powoduje bezpieczne pobranie od początku. Zły hash usuwa pobranie.
Rozpakowanie odbywa się w katalogu tymczasowym, a rename publikuje cały runtime
wraz z `installed.json`. Niepełny runtime nigdy nie służy do `initdb` ani startu.
Zamykanie aplikacji przerywa pobieranie, zachowując plik do wznowienia.

Ekran konfiguracji pokazuje procent pobrania, weryfikację i przygotowanie, a przy
błędzie „Try again”. Także przy przywracaniu zapisanej konfiguracji najpierw otwiera
się ekran lokalny. Tryb remote nie czyta nawet manifestu PG i nic nie pobiera.
Import do SQLite zachowuje cache binariów źródłowego klastra.
Inny major w `PG_VERSION` blokuje start **przed pobraniem i sprzątaniem cache**;
dane i stare binaria zostają. Canopy nie wykonuje `pg_upgrade` ani nie usuwa klastra.
Bez jawnej migracji i backupu użyj poprzedniej wersji aplikacji.

Przy przygotowaniu odtwarzamy symlinki z `pg-symlinks.json`, zastępując także
zduplikowane zwykłe pliki. Usuwamy wyłącznie nagłówki i statyczne archiwa `.a`;
SQL, rozszerzenia, locale, biblioteki dynamiczne i licencje zostają. Na macOS
wybieramy slice zgodny z architekturą aplikacji z plików universal bez wymagania Xcode/lipo u użytkownika,
podpisujemy Mach-O ad-hoc i sprawdzamy `codesign --verify --strict`. Przed atomowym
opublikowaniem wszystkie trzy narzędzia PG muszą wykonać `--version`.

Pierwsze uruchomienie świeżo zapisanego pliku wykonywalnego macOS sprawdza
(syspolicyd/XProtect). Pomiar na macOS 27.0.1 (Mac Studio, bez obciążenia):
pierwsze `postgres --version` trwa 3–3,6 s, kolejne ok. 20 ms; `pg_ctl` i `initdb`
0,15–0,45 s. Ocena dotyczy nowych plików, a nie treści: każda próba rozpakowuje
runtime od nowa i znów płaci ten koszt, także gdy ten sam pin jest już zainstalowany
gdzie indziej. Na świeżo zainstalowanym, zajętym Macu przekraczało to dawny limit
10 s na binarkę i kończyło się ogólnym błędem. Teraz trzy sprawdzenia mają wspólny,
twardy budżet 3 min (`postgres-check.ts`). Po 5 s ekran pokazuje „Checking PostgreSQL
with macOS security…”. Po przekroczeniu budżetu proces dostaje SIGKILL, a oczekiwanie
na jego wyjście i stdout/stderr jest dodatkowo ograniczone, więc ponowienie nie może
zawisnąć. Błąd rozróżnia przekroczenie czasu, zablokowanie przez system (sygnał),
nieudane uruchomienie i złą wersję. Do `logs/desktop.log` trafia binarka, kod wyjścia
lub sygnał, czy zadziałał limit, czas oraz przycięte stdout/stderr ze ścieżką runtime
zastąpioną `<runtime>`. Udana instalacja zapisuje czasy pierwszych uruchomień.

Ponowienie po błędzie używa zweryfikowanego `package.tgz.partial` (SHA-512 jest liczone
ponownie przed użyciem), więc nie pobiera pakietu jeszcze raz. Katalogi `extracted/`
i `install/` są usuwane po każdej nieudanej próbie i przed następną.

Adres rejestru można nadpisać tylko testowym argumentem albo
`NODE_ENV=test CANOPY_TEST_POSTGRES_REGISTRY=http://127.0.0.1:<port>/` w procesie
testowego kontrolera. Produkcyjne środowisko i konfiguracja UI nie mają takiego pola.

### Limity rozmiaru pakietu

Guard liczy długości plików bez narzutu bloków filesystemu. Limity wynoszą
550 MiB dla Linux, 600 MiB dla macOS (arm64 i x64) i 650 MiB dla Windows x64.
Plik `runtime/canopy-gateway.js` ma limit 10 MiB na wszystkich platformach.
Podczas budowy tego skryptu Bun kompresuje osobno każdy importowany plik SQL
ze schematu SQLite i migracji PostgreSQL (gzip i Base64). Przy ładowaniu modułu gateway odtwarza oryginalny tekst,
łącznie z zakończeniami wierszy. Pliki źródłowe i sposób weryfikacji bazy pozostają bez zmian.
Budowa mierzy gotowy skrypt przed pakowaniem, a po skopiowaniu plików do aplikacji
`afterPack` ponownie sprawdza jego rozmiar. Dla pozostałych sidecarów limit wynosi 8 MiB na plik.
Łączny limit czterech sidecarów wynosi 25 MiB.
`package-sizes-<target>.json` powstaje jako artefakt CI, poza źródłami.
Guard odrzuca też app node_modules, asar.unpacked, dołączoną bazę/CLI, nieoczekiwane
zależności runtime, kopie Bun, identyczne pliki ≥8 MiB i pliki Mach-O o architekturze innej niż docelowa na macOS.
Wspólny plugin kompilatora blokuje import pakietów CLI także w binarkach i Dockerze.

W plikach `+page.ts` tras `/automations` i `/settings/schedules` deklarujemy
`export const load` lokalnie. Przy bezpośrednim reeksporcie `load` z innego modułu
SvelteKit 3.4 nie potrafi statycznie ustalić odziedziczonego `ssr = false`.
Wystarczy jedna taka trasa, żeby do `canopy-web.js` trafił też wspólny układ aplikacji.

## Jedna instalacja i kanały

Wszystkie buildy mają `appId: app.canopy.desktop`, `productName: Canopy`, executable
`canopy` i jeden schemat `canopy://`. Instalatory nazywają się
`Canopy-<wersja>-<os>-<arch>.<ext>`; wersja zawiera `-beta.N` lub `-nightly.N`.
Zmiana kanału zastępuje tę samą aplikację. userData jest wspólne: macOS
`~/Library/Application Support/Canopy`, Windows `%APPDATA%/Canopy`, Linux
`${XDG_CONFIG_HOME:-~/.config}/Canopy`. `CANOPY_USER_DATA` pozostaje nadpisaniem diagnostycznym.

Nazwa widoczna i ikona pochodzą z metadanych zbudowanej powłoki. Stable ma nazwę
`Canopy` i zielone drzewo na jasnym tle. Beta (`Canopy (Beta)`) ma bursztynowe
tło i dwa opadające liście. Nightly (`Canopy (Nightly)`) ma fioletowe tło,
półksiężyc i gwiazdy. Lokalny Dev zachowuje nazwę `Canopy` i ma jasny obrys
drzewa na niebieskiej siatce. [Ikony aplikacji](../design/brand/README.md#ikony-aplikacji)

Lokalne uruchomienie Electron czyta PNG z `apps/web/static/channels/<kanał>/`
(dla Dev: `development`). Instalator umieszcza wybrany PNG w zasobach aplikacji
jako `icon.png` na potrzeby okien i zasobnika. Dla Stable, Beta i Nightly
Electron Builder kompiluje odpowiedni projekt `.icon` do `Assets.car` oraz ICNS.
macOS używa katalogu zasobów w Finderze i Docku, a na starszych systemach odczytuje ICNS.
Nazwa pliku ICNS zależy od zawartości projektu, aby po aktualizacji Finder mógł odczytać nową ikonę.
Spakowany Dev korzysta z własnego ICNS w Finderze. Electron ustawia ikonę Docka z PNG
w Dev i przy uruchomieniu ze źródeł.
Ekran startu otrzymuje ścieżkę ikony powłoki przez preload. Sidebar oznacza
wersję uruchomionego web buildu i używa tej samej skali nagłówka co [web](ui-api.md).
W **Settings → App updates** zakładka **Status** pokazuje wersję aplikacji desktopowej,
a **Update preferences** jej kanał, także w trybie Remote, gdy gateway ma inną wersję.
Nowa ikona pojawia się po instalacji wybranego wydania. Aktualizator obsługuje
Stable, Beta i Nightly; dla lokalnego Dev domyślnym wyborem jest Stable.

| Platforma | Zależne od kanału | Stałe przy zmianie kanału |
|---|---|---|
| macOS | Nazwa w Finderze i Docku z `InfoPlist.strings`, ikona aplikacji, menu, About i tytuł okna | Nazwa katalogu `canopy.app`, executable, bundle ID i identyfikatory helperów |
| Windows | Nazwy skrótów NSIS, `uninstallDisplayName`, ikona ICO i tytuł okna | `productName`, katalog instalacji, appId/GUID, executable, klucze rejestru instalatora i cache aktualizacji |
| Linux | `Name` wpisu desktop, PNG i tytuł okna | `canopy.desktop`, `StartupWMClass`, nazwa pakietu deb, katalog instalacji i wzorzec `artifactName` |

Dla 16 i 32 pt w skali 1× ICNS kanału Dev używa osobnych danych RGB i maski alfa, a w skali 2×
używa PNG. Zapobiega to zniekształceniu małych ikon, które macOS może pokazać przy
odczycie PNG zapisanych w blokach `icp4` i `icp5` z bundla aplikacji. Weryfikacja
konkretnego launchera wymaga sprawdzenia zainstalowanej aplikacji na macOS.

`desktopUserData()` jawnie przypina katalog do `Canopy`, niezależnie od nazwy
widocznej. Także `app.setName()` pozostaje `Canopy`: Electron 45 używa tej wartości
do wyboru klucza Keychain na macOS i Secret Service/KWallet na Linuxie. Zmiana
wewnętrznej nazwy odcięłaby istniejące zaszyfrowane dane. W głównym `Info.plist`
`CFBundleName` wskazuje nazwę, której Electron używa do odnajdywania helperów.
Menu i panel About otrzymują osobno nazwę widoczną. NSIS odczytuje poprzednią nazwę
skrótu z rejestru i aktualizuje ją podczas instalacji; kanały nie tworzą osobnych instalacji.

Weryfikacja kontraktu: `bun test scripts/channel-identity.test.ts` sprawdza konfigurację
electron-builder i Expo, w tym stałe ścieżki, identyfikatory oraz zasoby wszystkich kanałów.
Źródła: [macOS electron-builder](https://www.electron.build/mac/),
[NSIS](https://www.electron.build/nsis/), implementacje przypiętych wersji
`app-builder-lib@26.18.0` (`AppInfo`, `createMacApp`, `MacPackager.applyCommonInfo`,
`NsisTarget`, szablon `setLinkVars`) i `electron-updater@6.8.3` (`MacUpdater`, `NsisUpdater`).
Nazwę magazynu kluczy ustala
[Electron 45.2.1](https://github.com/electron/electron/blob/v45.2.1/shell/browser/electron_browser_main_parts.cc).

### Przejście ze starych Canopy Beta / Canopy Nightly

**Zainstaluj Canopy jeden raz ręcznie.** Dotyczy m.in. `Canopy Nightly`
`0.2.0-nightly.2` (`app.canopy.desktop.nightly`) i dawnego `app.canopy.desktop.beta`.
Ich updater na macOS nie może zmienić bundle ID: Squirrel wymaga tego samego
designated requirement. Ponawianie aktualizacji starej aplikacji tego nie naprawi.
Po instalacji Canopy wybierz Beta lub Nightly w **Settings → App updates → Update preferences**.
Stare aplikacje zamknij i usuń ich bundle/instalator, gdy nowa instalacja działa; ich dane pozostają nietknięte.

Nie ma automatycznego importu: `secrets.enc` jest związany z magazynem kluczy OS
i dawną aplikacją, a kopia działającego klastra PostgreSQL nie jest poprawnym backupem.
Stare `Canopy Beta` / `Canopy Nightly` userData nie jest odczytywane, przenoszone ani
kasowane. Zachowaj jego kopię przy zamkniętej starej aplikacji. Dla nowej instalacji
skonfiguruj tryb i enrollment; przeniesienie danych wymaga osobnego eksportu/odtworzenia
i sprawdzenia dostępu do kluczy. Nie kopiuj w ciemno samego `secrets.enc`.

## Podpisywanie Windows

electron-builder korzysta z Azure Trusted Signing (Artifact Signing), bez pliku
PFX. Maintainer dodaje repository secrets `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`
i `AZURE_CLIENT_SECRET`: tenant, identyfikator aplikacji i sekret service principal
z rolą **Trusted Signing Certificate Profile Signer** na profilu `canopy` konta
ITSOL. Wartości nie są kopiowane z innego repozytorium ani zapisywane w kodzie.

Jawna konfiguracja `build.win.azureSignOptions` w `apps/desktop/package.json`:

| Pole | Wartość |
| --- | --- |
| `publisherName` | `IT SOL SPÓŁKA Z OGRANICZONĄ ODPOWIEDZIALNOŚCIĄ` |
| `endpoint` | `https://plc.codesigning.azure.net/` |
| `certificateProfileName` | `canopy` |
| `codeSigningAccountName` | `ITSOL` |

Beta i stable wymagają pełnego kompletu trzech sekretów; brak któregokolwiek
kończy job Windows czytelnym błędem przed pakowaniem. Nightly używa podpisu przy
pełnym komplecie, a bez niego buduje niepodpisaną paczkę z notice w logu.
Przy próbie podpisania `forceCodeSigning` odrzuca niepodpisany wynik. Błąd Azure
nie powoduje przejścia na unsigned.

Builder podpisuje instalator i deinstalator NSIS, aplikację `canopy.exe`, helpery
Electron oraz pliki `.exe` z `extraResources`, w tym `resources/runtime/bun.exe`.
Gateway, worker, web i kontroler są bundlami JS uruchamianymi tym Bunem, a nie
osobnymi kompilowanymi `.exe`. Do odczytu starszego klastra kontroler używa
osobnej dystrybucji PostgreSQL.

Po pakowaniu workflow uruchamia `verify-windows.ps1`: instalator i wszystkie
`.exe` w `win-unpacked` muszą mieć `Get-AuthenticodeSignature.Status = Valid`
oraz dokładnie powyższego wydawcę. Kontrola obowiązuje przy każdej wymaganej lub
podjętej próbie podpisania i blokuje upload artefaktu. Podpis identyfikuje wydawcę;
wyświetlenie SmartScreen zależy też od polityk Windows i reputacji pliku.

Updater NSIS działa we wszystkich kanałach. Stable publikuje `latest.yml` i `beta.yml`,
beta publikuje `beta.yml`, a nightly publikuje `nightly.yml`.
Podpisany build zapisuje nazwę wydawcy do konfiguracji electron-updater, który
weryfikuje podpis pobranego instalatora; nie wyłączamy tej kontroli dla unsigned
nightly. Instalator ma wpis `desktop/windows/x64` w `manifest.json`, a sumy
instalatora, feedów i blockmap są w `checksums.txt`.

## Podpisywanie macOS i Gatekeeper

Hardened runtime jest włączony. `resources/entitlements.mac.plist` i
`entitlements.inherit.plist` nadają app/helpers/sidecarom uprawnienia JIT,
unsigned executable memory i ładowania bibliotek natywnych. Nie włączają debugowania
ani sandboxu App Store. Tylko główna aplikacja dostaje uprawnienie
`com.apple.security.device.audio-input`. `Info.plist` zawiera opis użycia
mikrofonu (`NSMicrophoneUsageDescription`). Skrypt `verify-macos.cjs` sprawdza opis
oraz uprawnienia aplikacji i środowiska Bun po podpisaniu.
`afterPack` wykrywa po nagłówku wszystkie Mach-O w
`Contents/Resources/runtime` i przekazuje je do `mac.binaries` przed podpisaniem:
Bun oraz natywne moduły sharp/libvips i DAVE. Usługi JS, PG i CLI nie dodają kolejnych
kopii runtime do aplikacji. Symlinki wskazują na podpisane pliki; rozszerzenie i bit executable
nie decydują o wykryciu. Nic nie jest zmieniane po podpisaniu.

Przed podpisaniem `afterPack` ustawia `mac.signIgnore` dla skompresowanych plików
(`.br`, `.gz`), fontów (`.woff`, `.woff2`, `.ttf`) i obrazów (`.png`, `.ico`, `.icns`)
w `Contents/Resources/runtime/web/` oraz plików `.pak` w zasobach `Electron Framework.framework`.
Filtr obejmuje też ścieżki przez dowiązania do bieżącej wersji frameworka.
Dzięki temu `@electron/osx-sign` nie zamawia osobnego znacznika czasu dla każdego zasobu.
Ich sumy chroni podpis aplikacji lub frameworka. Jeśli filtr pasuje do pliku Mach-O,
pakowanie kończy się błędem. Weryfikacja całej aplikacji przez `codesign --verify --deep --strict`
i kontrola poszczególnych binariów pozostają obowiązkowe.

Pobrany PostgreSQL jest osobnym procesem potomnym, nie biblioteką ładowaną przez
hardened Bun. Jego podpis ad-hoc nie wymaga dziedziczenia Developer ID ani uprawnień
JIT aplikacji. Fetch Bun i rozpakowanie nie dodają quarantine; pliki dostają tylko
`com.apple.provenance` przypisane do Canopy. Mimo to `preparePostgres` usuwa
`com.apple.quarantine` z rozpakowanego katalogu (`xattr -dr`), bo plik z quarantine
uruchomiony bez widocznej aplikacji czeka w syspolicyd do zabicia: w teście
`postgres --version` z quarantine wisiało 180 s, a bez niego kończyło się w 3 s.
Integralność zapewnia przypięte SHA-512 sprawdzane przed rozpakowaniem, więc nie
osłabiamy kontroli pochodzenia. Canopy nie wyłącza Gatekeepera i nie zmienia polityki
systemu. Jeśli system zablokuje wykonanie, instalacja zgłasza błąd i nie publikuje runtime.
[Apple opisuje](https://support.apple.com/guide/security/gatekeeper-and-runtime-protection-sec5599b66df/web)
także śledzenie pochodzenia plików zapisanych przez pobrane aplikacje. Dlatego Linux
ani sam terminal CI nie potwierdzają zachowania app z quarantine: konieczny jest
test na czystym Macu z [release.md](release.md#pierwszy-przebieg-ci-na-macos).

Z `MAC_CSC_LINK` workflow wymaga poprawnego Developer ID Application; brak certyfikatu
lub błąd signing zatrzymuje job. Pełny zestaw API key ma pierwszeństwo przed Apple ID.
Klucz `.p8` jest dekodowany w prywatnym pliku runnera i usuwany także po błędzie.
Wbudowane `mac.notarize` electron-builder wysyła app do Apple i stapluje bilet przed
utworzeniem zip/dmg. Bez kompletnego zestawu notaryzacji podpis pozostaje Developer ID,
ale app nie otrzymuje biletu. Bez certyfikatu konfiguracja jawnie używa `identity: "-"`
(podpis ad-hoc), zamiast pomijać signing.

Przypięty `@electron/notarize@2.5.0` ma lokalny patch Bun: przekazuje błąd staplera
do callbacku `promise-retry` (oryginał go nie wywołuje) i sprawdza bilet przez
`xcrun stapler validate` po każdym udanym `staple`. Maksymalnie pięć prób, odstępy
15, 30, 60 i 60 sekund. Ponawiany jest tylko stapling z walidacją; zgłoszenie
do Apple pozostaje jedno i musi zostać zaakceptowane. Wyczerpanie prób zatrzymuje
pakowanie przed utworzeniem instalatorów. Patch jest w `patches/` i `bun.lock`.

| Pobrana aplikacja z quarantine | Co zobaczy użytkownik | Aktualizacje |
| --- | --- | --- |
| Developer ID + notaryzacja + staple | zwykłe potwierdzenie aplikacji pobranej z Internetu; potem uruchomienie | włączone |
| Developer ID bez notaryzacji | ostrzeżenie, że Apple nie może sprawdzić aplikacji / braku notaryzacji; potrzebne świadome Open Anyway | włączone po uruchomieniu |
| ad-hoc | brak zaufanego dewelopera; Gatekeeper nadal blokuje, potrzebne Open Anyway lub usunięcie quarantine po sprawdzeniu źródła | „Updates need a signed build” w menu/trayu |
| stara, niepodpisana 0.1.0 | na arm64 może pojawić się „Canopy is damaged and can't be opened”; nie jest to dowód uszkodzenia pobrania | konieczna ręczna instalacja nowego wydania |

Dokładne komunikaty i możliwość użycia right-click → Open zależą od wersji macOS
i polityki urządzenia; ad-hoc nie zastępuje notaryzacji i nie gwarantuje innego tekstu
komunikatu Gatekeepera. Najpierw sprawdź źródło i `checksums.txt`. Dla zaufanego buildu
ad-hoc można użyć System Settings → Privacy & Security → Open Anyway; jeśli system
nadal pokazuje „damaged”, usuń quarantine z konkretnej zainstalowanej aplikacji:
`xattr -dr com.apple.quarantine '/Applications/Canopy.app'`
Nie wyłączaj Gatekeepera globalnie.
Procedura uzyskania certyfikatu i sekretów: [release.md](release.md#sekrety-podpisywania-desktop).

## Okno na macOS: pasek tytułu i przeciąganie

Okno ma `titleBarStyle: "hiddenInset"` i `trafficLightPosition: { x: 18, y: 18 }`:
światła siedzą w lewym górnym rogu, ich środek wypada na środku wiersza nagłówka (48 px).
Web oznacza `html[data-canopy-platform="darwin"]`; wszystkie reguły poniżej działają
tylko wtedy (`routes/layout.css`, wariant Tailwind `macos:`), web, Linux i Windows się
nie zmieniają.

`routes/layout.css` jest jednym źródłem wymiarów: `--window-titlebar-size` (48 px)
obejmuje dół świateł (około 34 px) z zapasem. `--window-safe-top` wynosi ten wymiar
podzielony przez `--window-zoom`: 48 px przy zoomie 1, 60 px przy 0,8. Zoom i
`data-window-fullscreen` pochodzą z `windowState()` / `onWindowState()` bridge'a
(`features/desktop/window-chrome.ts`); w pełnym ekranie i poza macOS safe top wynosi
0 px. Zarejestrowana właściwość CSS typu `<length>` udostępnia także obliczoną
wartość w pikselach dla pozycjonowania JS. `--window-safe-height` to pozostała
wysokość viewportu. Rezerwa nagłówków pod światła z lewej wynosi `80px / zoom`
i również znika w pełnym ekranie.

Poza sidebarem powierzchnie UI omijają obszar świateł. Dialogi (także zagnieżdżone),
Settings, drawer, paleta komend i lightbox mają górne wcięcie oraz wysokość ograniczoną
do bezpiecznego viewportu. Dotyczy to również pełnoekranowych arkuszy w wąskim oknie
desktopowym. Przesuwa się krawędź panelu, nie jego wnętrze; backdrop nadal pokrywa
całe okno. Toasty omijają dolny i boczne safe area, a baner niedostępnego gatewaya
pozostaje pod paskiem tytułu, którego wysokość uwzględnia tę samą rezerwę. Warstwa Quit i baner
aktualizacji ograniczają zawartość do bezpiecznego viewportu. Menu, popovery,
hover cards i tooltipy współdzielą `shared/ui/floating.ts`: safe top ogranicza
miejsce nad kotwicą, przesuwanie i dostępną wysokość; otwarte menu przelicza pozycję
także po zmianie zoomu lub pełnego ekranu. Nowa warstwa nad oknem powinna używać
tych samych zmiennych na swoim kontenerze, a nie dodawać pusty pasek wewnątrz panelu.

Electron liczy obszary przeciągania z prostokątów elementów z `-webkit-app-region`,
w kolejności dokumentu, **bez względu na z-index**. Właściwość się dziedziczy: każdy
potomek paska dokłada własny prostokąt, także wystający poza pasek albo przycięty
przez `overflow-hidden`. Element nad obszarem `drag`, który sam nie jest `no-drag`,
traci kliknięcia. Zasady:

- **Jeden pasek tytułu na stan okna**, oznaczony `data-window-drag`; przeciąga tylko
  jego własny prostokąt. Drzewo zajmuje osobną warstwę tła od góry sidebara do końca wyszukiwarki.
  - Szyna nawigacji (48 px w Standard, 40 px w Compact, od `lg`) na macOS (poza pełnym ekranem) ma u góry pas
    `data-window-drag` wysokości 48 px (`--window-titlebar-height`) pod światłami;
    na Windows, Linuksie, w pełnym ekranie, w webie i w szufladzie ten pas jest ukryty,
    a pierwsza ikona zaczyna się z odstępem 8 px w Standard lub 6 px w Compact.
    Na macOS (poza pełnym ekranem) górny pas
    nie rysuje prawej krawędzi i przyjmuje tło sąsiedniego nagłówka (przy widocznym
    sidebarze — `bg-panel` z tym samym gradientem kanału wydania co `SidebarBackdrop`;
    przy ukrytym sidebarze — `bg-chrome` dla nagłówka z kartami przestrzeni roboczej
    albo `bg-canvas`, a właściwa szyna zaczyna się poniżej `--window-titlebar-height`),
    więc pionowy podział nie przecina świateł okna przy żadnym zoomie. Elementy na prawo
    od szyny odejmują jej szerokość od wcięcia: `max(0, inset − szerokość szyny) + 8 px`.
  - Sidebar widoczny: nagłówek sidebara zawiera ikonę i nazwę Canopy z wcięciem jak wyżej.
  - Sidebar zwinięty, widok bez sidebara (Connectors) lub okno węższe niż `lg`: górny pasek strony
    (`data-window-titlebar`: `TopBar`, `ConversationHeader`) staje się paskiem tytułu
    i dostaje to samo wcięcie (poniżej `lg` szyny nie ma, więc całe). Stan niesie
    `data-sidebar` na shellu; wcięcie animuje się razem z kolumną (`motion.css`).
    W szufladzie nawigacji szyna stoi obok sidebara i nagłówek odejmuje jej szerokość.
  - Settings: wiersz breadcrumb i przycisku zamknięcia; cały dialog leży poniżej
    świateł, bez dodatkowego pustego paska nad wyszukiwarką. Ekran `/desktop`:
    stały pasek 48 px u góry.
- **Kontrolki w pasku** (`a`, `button`, pola, `label`, role `button`/`tab`/`menuitem`/…,
  elementy z `tabindex`) są `no-drag`; przeciąga tylko pusta przestrzeń i tekst.
- **Warstwy nad oknem** nie dodają własnych regionów `app-region` na swoich
  kontenerach: `dialog`, `[popover]` i `data-window-no-drag` (np. warstwa Quit).
  `windowModal` oznacza ostatnio otwarty modal przez `data-window-modal-top`;
  przeciągać mogą wyłącznie jego jawne paski, nigdy paski pod nim. Otwarcie popovera
  lub warstwy `data-window-no-drag` zawiesza wszystkie paski. Popovery oznaczone
  `data-window-keep-drag` zachowują możliwość przeciągania. Przycisk „Cite” pojawia
  się w obszarze treści, a podpowiedzi przepuszczają zdarzenia wskaźnika.
  Klik w backdrop nie łapie okna. Zamknięcie zagnieżdżonego modalu przywraca pasek poprzedniego.

Nowy pasek: daj mu `data-window-drag` (zawsze) albo `data-window-titlebar` (tylko przy
schowanym sidebarze). Nowa warstwa nad paskami poza `dialog`/`[popover]`: `data-window-no-drag`.
Toast i komunikat „Updated to …” w dolnym rogu nie zasłaniają pasków, więc nie
dostają tego znacznika i nie wyłączają przeciągania okna
([notifications.md](notifications.md#toasty-w-aplikacji)).

### Przeciąganie okna z otwartymi Ustawieniami na Windows i Linuksie

Gdy Ustawienia są wierzchnim modalem, górny pasek po lewej od przycisków okna
zachowuje obszar przeciągania. Działa też nagłówek samych Ustawień.
Tło wraz z przyciskami okna pozostaje nieaktywne, a fokus zostaje w dialogu.
Otwarcie kolejnego modalu, zwykłego popovera lub przejście na pełny ekran wyłącza
dodatkowy obszar.

## Zamykanie i skrót Quit

`⌘W` na macOS i `Ctrl+W` na Windows/Linux zamyka aktywną kartę pliku lub modułu
workspaceu, z potwierdzeniem niezapisanych zmian. Stała karta rozmowy pozostaje
otwarta. `Ctrl+Tab` / `Ctrl+Shift+Tab` przełącza wszystkie karty, także podczas
pisania w composerze lub edytorze. Skróty można zmienić w Settings → Keybindings.
Natywna pozycja zamknięcia okna na Windows/Linux nie ma akceleratora, żeby nie
przejmowała `Ctrl+W`, również po zmianie lub usunięciu skrótu karty.

Po potwierdzeniu niezapisanych zmian main od razu chowa okna aplikacji i unieważnia sesję
BFF. Jeśli kontroler jeszcze działa, pokazuje osobne, niewielkie okno `Closing Canopy…`
z komunikatem o zapisie ostatniego stanu i zatrzymywaniu usług. Restart do aktualizacji
pokazuje `Restarting Canopy…`. Okno używa bieżącej palety, respektuje ograniczenie ruchu
i znika po zakończeniu sprzątania; zwykłe zamknięcie tego okna nie przerywa wyłączania.
Tray pokazuje ten sam stan i jedyną akcję `Show closing status`, która przywraca okno;
kliknięcie ikony również je przywraca. Spóźnione statusy nie odtwarzają zwykłego menu.
Widok jest samowystarczalnym dokumentem `data:` w osobnej, nietrwałej sesji Electron,
bez preloadu, JavaScript, sieci ani dostępu do IPC aplikacji. Nie zależy od zatrzymywanego
BFF ani jego unieważnionego sekretu. Działa również po zniszczeniu ostatniego okna
na Windows/Linux. Na macOS zamknięcie ostatniego okna bez Quit nadal pozostawia aplikację
uruchomioną i nie pokazuje stanu zamykania.
Ładowanie startowe przerwane przez Quit nie wyświetla błędu uruchomienia aplikacji.
Proces Electron pozostaje aktywny do zakończenia sprzątania kontrolera; zachowane są
limity kontrolera (30 s) i main (35 s).
Bezstanowy lokalny web w kontrolerze zamyka listener i wszystkie połączenia
od razu, równolegle z usługami: otwarte połączenia HTTP/SSE przeglądarki nie wymagają
oczekiwania na drain adapter-node.
Worker kończy pracę przed gatewayem. Jeśli trwa import, PostgreSQL dostaje
fast shutdown (`SIGINT`, na Windows `pg_ctl stop -m fast`).

Przy instalacji aktualizacji kontroler wysyła workerowi `canopy:shutdown-update`
przez prywatne wejście procesu. Worker zamyka łącze i zatrzymuje zadania w tle.
Po restarcie odtwarza z dziennika zdarzenia z powodem `worker_update`.

Przy zwykłym zamknięciu worker anuluje kanał aktualizacji i przerywa oczekiwanie na reconnect. Kończy runtime
dostawców, zapisuje zatrzymanie zadań w tle, czeka do 3 s na potwierdzenie dziennika
przez gateway i dopiero potem zamyka WorkerLink. Po flush nie czeka bez końca na
odpowiedź zdalnego serwera na half-close. Niepotwierdzone zdarzenia zostają w SQLite
i są wysyłane po kolejnym starcie ([durability.md](durability.md)).

**Settings → General → Device → Desktop app → Quit shortcut**
wybiera zachowanie `⌘Q` na macOS i `Ctrl+Q` na Linux/Windows:

- **Press twice** (domyślnie): wymagane są dwa osobne naciśnięcia w oknie krótszym
  niż **500 ms**. Po pojedynczym naciśnięciu, dopiero po upływie tego okna, pojawia
  się „Press ⌘Q twice to quit” na **2,5 s**. Późniejsze naciśnięcie rozpoczyna nowe
  okno; powtórzenia przytrzymanego klawisza nigdy go nie potwierdzają ani nie odnawiają.
- **Hold**: zamyka dopiero na powtórzeniu potwierdzającym trzymanie przez co najmniej
  **1 s**; żaden timer sam nie zamyka aplikacji. Pierwsze powtórzenie musi przyjść
  przed systemowym initial delay + 100 ms, następne przed repeat interval + 100 ms.
  Brak powtórzenia anuluje próbę i opróżnia pierścień. Szybki tap nie zamyka nawet
  wtedy, gdy żaden key-up nie dociera. Otrzymany key-up Q lub puszczenie ostatniego
  Command/Control, utrata fokusu, zamknięcie okna i nawigacja także anulują próbę.
  Przy ograniczonym ruchu zostaje statyczny skrót i „Keep holding…”, bez animacji pierścienia.
  Długi initial delay wydłuża Hold do `max(1000 ms, initial delay + repeat interval)`;
  przy Repeat Off, initial delay > 5 s, interval > 500 ms lub nieprawidłowych wartościach
  działa Press twice z komunikatem „Hold needs key repeat. Press ⌘Q twice to quit”.
- **Quit immediately**: pierwsze naciśnięcie zamyka aplikację.

Preferencja jest lokalna i wspólna dla okna głównego oraz ustawień. Main zapisuje ją
atomowo w `userData/app-shortcuts.json` (0600); nie przechodzi przez gateway.
IPC sprawdza okno nadawcy, główną ramkę i zaufany origin oraz dozwoloną wartość.
Preload udostępnia wyłącznie typowane odczyt/zapis preferencji i subskrypcje.

Na macOS `⌘Q` jest natywnym **key equivalent** menu. Punktem wejścia jest
`MenuItem.click` z `triggeredByAccelerator`; renderer może w ogóle nie dostać key-down,
a key-up Q pod Command nie jest wiarygodnym sygnałem. Jeżeli `before-input-event`
dostanie zdarzenie, przekazuje `isAutoRepeat` i blokuje ponowną obsługę przez menu.
Key-up Command jest tylko dodatkową ścieżką anulowania; guard nie zależy od niego.
Menu nie ma roli `quit`, która omijałaby zabezpieczenie. Kliknięcie „Quit Canopy”
myszą, tray Quit, shutdown/logout systemu, SIGTERM/SIGINT i restart aktualizacji
omijają guard. Bez fokusu akcelerator próbuje otworzyć okno; przy braku wiarygodnego
zdarzenia pokazuje instrukcję użycia menu zamiast zamykać w trybie chronionym.
Zamknięcie aplikacji nadal samo nie instaluje aktualizacji; tylko wybrany przez użytkownika
restart aktualizacji prowadzi po sprzątaniu do `updates.install()`.

**Rozpoznawanie powtórzeń:** Electron 45.2.1 / Chromium 156.0.8078.75 zachowuje
`NSEvent.isARepeat` w natywnych flagach, ale usuwa tę flagę podczas tworzenia obiektu
JS callbacku menu. Z samych odstępów czasowych nie da się pewnie rozróżnić drugiego
naciśnięcia od pierwszego powtórzenia. Mały adapter Node-API w
`apps/desktop/native/quit-key-event.mm` odczytuje wyłącznie `isARepeat` bieżącego
`NSApp.currentEvent`, synchronicznie podczas callbacku menu, oraz efektywne czasy
`NSEvent.keyRepeatDelay/keyRepeatInterval`. Nie zakłada monitorów wejścia, nie
odczytuje treści klawiszy i nie wymaga Accessibility/Input Monitoring.
Main odczytuje też `systemPreferences.getUserDefault("InitialKeyRepeat", "integer")`
i `("KeyRepeat", "integer")`; przeliczenie ticków po 15 ms jest ścieżką rezerwową.
Preferuje efektywne czasy AppKit, także gdy wartości defaults nie zostały zapisane.
Oficjalne API Electron dokumentuje odczyt NSUserDefaults, ale nie jednostkę tych
dwóch nieudokumentowanych kluczy; poprawność Hold nie zależy od tego przeliczenia.
Przy niedostępnym adapterze nie zgaduje flagi repeat: chroniony akcelerator pokazuje
„Use Quit Canopy from the application menu to quit”; kliknięcie menu nadal zamyka.

`build:shell` na macOS kompiluje adapter przez `xcrun clang++` (Xcode Command Line
Tools, nagłówki `node-api-headers`, stabilne Node-API v8). Pakowanie kopiuje go do
`Contents/Resources/native/quit-key-event.node`, poza ASAR, i obejmuje podpisem
Developer ID oraz kontrolą architektury. Linux/Windows nie kompilują ani nie ładują adaptera.

**Dostarczenie UI:** main wysyła `canopy:quit-guard` do okna głównego i Settings.
Bundlowany preload subskrybuje od początku i zapamiętuje ostatni stan dla późnego
`QuitGuardOverlay.onMount`. Aktualny layout web montuje overlay także na `/desktop`.
Gdy strona nie subskrybuje `onQuitGuard` z wersją overlay `1` (np. podczas błędu ładowania UI),
preload pokazuje własną wskazówkę w izolowanym Shadow DOM. Nie wymaga aktualizacji
gatewaya, sieci, zgody na powiadomienia ani poluzowania CSP; style są constructed
stylesheet. Stary, niewersjonowany overlay dostaje `cancel`, aby nie pokazywał
mylącego „press again” ani drugiej wskazówki. Po wersjonowanej subskrypcji web
fallback znika. Starszy shell ignoruje opcjonalny argument wersji. Fallback pokazuje statyczną wskazówkę
lub obracający się wskaźnik Hold i respektuje reduced motion; pełny pierścień
postępu/opróżniania jest w aktualnym web UI.

**Diagnostyka:** `userData/logs/desktop.log` zapisuje `quit-guard press`, `repeat`,
`release`, `cancel reason=…`, `timeout`, `quit`, efektywne czasy repeat oraz potwierdzenia
`feedback phase=… surface=web|shell window=main|settings`. Nie zapisuje treści
klawiszy, adresów gatewaya ani poświadczeń. Menu → Open logs folder otwiera katalog.

Źródła sprawdzone dla wersji z repozytorium:

1. [Apple: Handling Key Events](https://developer.apple.com/library/archive/documentation/Cocoa/Conceptual/EventOverview/HandlingKeyEvents/HandlingKeyEvents.html)
   opisuje specjalną ścieżkę key equivalents i `flagsChanged:`;
   [Event Objects and Types](https://developer.apple.com/library/archive/documentation/Cocoa/Conceptual/EventOverview/EventObjectsTypes/EventObjectsTypes.html)
   definiuje `keyRepeatDelay` i `keyRepeatInterval`.
2. [Electron 45.2.1: menu Cocoa](https://github.com/electron/electron/blob/v45.2.1/shell/browser/ui/cocoa/electron_menu_controller.mm)
   tworzy `NSMenuItem.keyEquivalent`, a `itemSelected:` przekazuje bieżące zdarzenie
   do modelu bez filtrowania powtórzeń;
   [konwerter JS](https://github.com/electron/electron/blob/v45.2.1/shell/browser/api/ui_event.cc)
   pomija repeat w obiekcie callbacku. Źródła potwierdzają ścieżkę obsługi powtórzeń;
   ich rzeczywisty strumień z klawiatury Maca wymaga próby na macOS.
3. [Chromium 156.0.8078.75: Cocoa flags](https://github.com/chromium/chromium/blob/156.0.8078.75/ui/events/cocoa/cocoa_event_utils.mm)
   mapuje `NSEvent.isARepeat` na `EF_IS_REPEAT` oraz Command `flagsChanged` na key-up;
   [widok renderera](https://github.com/chromium/chromium/blob/156.0.8078.75/content/app_shim_remote_cocoa/render_widget_host_view_cocoa.mm)
   rozdziela `performKeyEquivalent:` od zwykłego `keyDown:`. Nie traktujemy tych
   źródeł jako gwarancji dostarczenia key-up Q do `before-input-event`.
4. [Electron: before-input-event](https://github.com/electron/electron/blob/v45.2.1/docs/api/web-contents.md#event-before-input-event),
   [KeyboardEvent menu](https://github.com/electron/electron/blob/v45.2.1/docs/api/structures/keyboard-event.md)
   i [systemPreferences](https://github.com/electron/electron/blob/v45.2.1/docs/api/system-preferences.md)
   dokumentują dostępne pola i odczyt NSUserDefaults;
   [DEPS](https://github.com/electron/electron/blob/v45.2.1/DEPS) przypina Chromium.

Przed wydaniem na prawdziwym Macu, w podpisanym buildzie:

1. Hold: krótki tap ⌘Q, osobno puszczenie Q przy nadal wciśniętym Command,
   puszczenie Command, utrata fokusu i nawigacja. Każda próba ma zostać anulowana;
   ciągłe trzymanie ma zamknąć po ok. 1 s, a długi initial delay odpowiednio później.
2. Press twice: pojedyncze naciśnięcie pokazuje wskazówkę po 500 ms na 2,5 s;
   dwa naciśnięcia < 500 ms zamykają, odstęp > 500 ms tylko ponownie uzbraja.
   Trzymanie przy najszybszym repeat nigdy nie liczy się jako drugie naciśnięcie.
3. Sprawdź Repeat Off i długi delay; Hold ma wyjaśnić fallback do Press twice
   lub wymagać trzymania przez wydłużone okno. Sprawdź także domyślne ustawienia
   systemu bez ręcznie zapisanych wartości `defaults`.
4. Powtórz w oknie głównym i Settings, w local oraz remote, także z gatewayem o starszym protokole;
   sprawdź brak podwójnej wskazówki i oba rodzaje `feedback` w `desktop.log`.
5. Sprawdź Immediate, kliknięcie Quit w menu, tray Quit i restart aktualizacji;
   nie powinny wymagać potwierdzenia. Zweryfikuj ładowanie podpisanego adaptera
   (brak `native-repeat-adapter-unavailable`) i brak nowych próśb o uprawnienia OS.

Testy logiki: `bun test apps/desktop/test/quit-guard.test.ts` (wstrzykiwany zegar,
bez Electron). Opcjonalny smoke prawdziwego Electron na Linuxie, bez gatewaya,
workera i bazy: po buildzie web `bun run --filter @canopy/desktop smoke:quit`.
Używa własnego katalogu danych, BFF na losowym porcie i headless Ozone; obejmuje
`sendInputEvent` Ctrl+Q, repeat, oba okna, późną subskrypcję, fallback pod ścisłym
CSP oraz produkcyjny `QuitGuardOverlay`. `CANOPY_QUIT_SMOKE_ARTIFACTS=/ścieżka`
zachowuje zrzuty. Smoke Linux nie potwierdza natywnego menu ani adaptera macOS.

## Automatyczne aktualizacje desktopu

Najechanie na wskaźnik aktualizacji w szynie nawigacji otwiera popover obok szyny. **Check now** sprawdza aktualizacje Canopy, a stopka udostępnia **Update Canopy**, **Retry failed** albo **Restart to update** zależnie od stanu. Podczas pobierania wiersz uruchomionej aplikacji pokazuje wersję i postęp. Kliknięcie wskaźnika lub odnośnika **View details** otwiera **App updates → Status**.

Sekcja **Agent CLIs** pokazuje nazwę profilu, workera, metodę instalacji i dostępne wersje. **Update all CLIs** dotyczy dostępnych aktualizacji CLI z tej listy. Każde żądanie ACP jest przypisane do źródła zgłoszonego przez konkretny profil na jednym workerze. Szczegóły instalatora i harmonogram są dostępne w **Settings → Workers → Agent CLIs**.
Animacja sprawdzania uwzględnia systemową preferencję ograniczonego ruchu.

W **Update preferences** użytkownik wybiera kanał desktopu (Stable, Beta lub Nightly)
i częstotliwość sprawdzania. Canopy czyta indeks GitHub Pages przy starcie i domyślnie
co 6 godzin, także po pobraniu gotowej paczki. **Never** wyłącza automatyczne
sprawdzanie i pobieranie. Proces main zapisuje kanał atomowo w `userData/app-updates.json`.
Domyślnie używa kanału zainstalowanego buildu. W zakładce **Releases** notatki
do pobieranej aktualizacji obejmują wydania z wybranego kanału od wersji docelowej
do pierwszej nowszej od zainstalowanej.

**Check now** i **Check for updates** działają również przy stanie Ready. Najpierw sprawdzamy metadane
bez automatycznego pobierania (`autoDownload=false`), potem pobieramy tylko cel nowszy od gotowej paczki.
Brak nowszego wydania zachowuje poprzedni cel. Zmiana kanału unieważnia poprzednią
gotowość w UI i od razu sprawdza aktualizacje w wybranym kanale.

Wersję gotową do instalacji (`stagedVersion`) przechowujemy osobno od wersji aktualnie
pobieranej (`updateVersion`). Ready publikujemy dopiero po zdarzeniu `update-downloaded`
**i zakończeniu całego promise pobierania**, łącznie z zapisem cache. Podczas pobierania
wiersz pokazuje nowy cel i procent, a przycisk restartu zachowuje miejsce. Restart wybrany
w tym czasie czeka na zakończenie próby i blokuje następne sprawdzenia. Sukces instaluje
nowszą paczkę; błąd zachowuje starszą, z krótkim komunikatem i możliwością ponowienia.
Zdalny restart po idle także blokuje kolejne próby i raportuje dokładnie wybraną wersję.

Zachowanie platform wynika ze źródeł przypiętej biblioteki:

- **macOS:** `MacUpdater.updateDownloaded` zastępuje lokalny serwer proxy i feed ZIP.
  Przy naszym `autoInstallOnAppQuit=false` nie wywołuje jeszcze natywnego Squirrel.
  Kolejny ZIP może zastąpić poprzedni; dopiero `quitAndInstall` uruchamia natywne
  pobranie z aktualnego proxy, walidację podpisu i instalację. Ready oznacza plik
  w cache electron-updater, nie zakończoną walidację/staging Squirrel. Nie włączamy
  automatycznej instalacji przy zamknięciu ani nie zmieniamy flag Squirrel.
- **Windows / NSIS:** `BaseUpdater.install` i `NsisUpdater.doInstall` używają pliku
  aktualnego `DownloadedUpdateHelper`. Canopy korzysta z tego samego zaakceptowanego
  pliku, uruchamiając go bezpośrednio z `--updated /S --force-run /currentuser`
  po potwierdzeniu instalacji per-user. Aktualizacja nie otwiera kreatora, a po
  instalacji automatycznie uruchamia Canopy. Lokalny Restart to update i żądania
  z gatewaya lub połączonego komputera mają tę samą ścieżkę.
- **Linux / AppImage:** ten sam helper wskazuje gotowy AppImage; `doInstall` przenosi
  go na miejsce uruchomionego obrazu. Kolejny udany download może zastąpić poprzedni.
- **Linux / deb:** biblioteka ma `DebUpdater`, ale Canopy wyłącza updater bez `APPIMAGE`.
  Instalację aktualizuje menedżer pakietów. Zakładka **Status** pokazuje stan Disabled.

Samo ponowne wywołanie biblioteki nie wystarcza do bezpiecznej podmiany:
`DownloadedUpdateHelper` usuwa wspólny `pending` przy innym SHA-512, a `executeDownload`
czyści go po błędzie/anulowaniu. Adaptery zachowują poprzedni gotowy plik do zakończenia kolejnego pobrania.
Na macOS i Linuksie przełączają się między katalogiem głównym a `replacement`.
Na Windows pierwsza paczka trafia do katalogu głównego. Kolejne paczki trafiają
naprzemiennie do `replacement` i `replacement-2`. Pobieranie różnicowe używa
gotowej paczki z jej mapą bloków. Jeśli mapa jest niedostępna, updater próbuje
użyć `installer.exe` z cache instalacji i mapy dla zainstalowanej wersji.
Jeśli nie uda się pobrać różnic, biblioteka nadal może pobrać i zweryfikować cały instalator.
Błąd przywraca helper i pozostawia poprzedni plik. Na macOS finalizacja cache poprzedza
podmianę proxy/feedu. Zwykłe zamknięcie i osłona Quit pozostają bez automatycznej instalacji.
Warstwa podmiany przekazuje do biblioteki obiekt `DownloadExecutorResult` z plikiem
aktualizacji i ewentualną paczką. Publiczna metoda `downloadUpdate()` zwraca listę ścieżek.

Dokumentacja aktualizacji oraz źródła **electron-updater 6.8.11**.
[Instrukcja](https://www.electron.build/docs/features/auto-update/),
[AppUpdater](https://github.com/electron-userland/electron-builder/blob/electron-updater%406.8.11/packages/electron-updater/src/AppUpdater.ts),
[DownloadedUpdateHelper](https://github.com/electron-userland/electron-builder/blob/electron-updater%406.8.11/packages/electron-updater/src/DownloadedUpdateHelper.ts),
[MacUpdater](https://github.com/electron-userland/electron-builder/blob/electron-updater%406.8.11/packages/electron-updater/src/MacUpdater.ts),
[BaseUpdater](https://github.com/electron-userland/electron-builder/blob/electron-updater%406.8.11/packages/electron-updater/src/BaseUpdater.ts),
[NSIS](https://github.com/electron-userland/electron-builder/blob/electron-updater%406.8.11/packages/electron-updater/src/NsisUpdater.ts),
[AppImage](https://github.com/electron-userland/electron-builder/blob/electron-updater%406.8.11/packages/electron-updater/src/AppImageUpdater.ts),
[deb](https://github.com/electron-userland/electron-builder/blob/electron-updater%406.8.11/packages/electron-updater/src/DebUpdater.ts).

**Diagnostyka aktualizatora.** W `logs/desktop.log` rekordy `app update` obejmują
rozpoczęcie pobierania, przejście na pełny plik, gotowość paczki oraz fazę i rozpoznany
kod błędu. Przed zatrzymaniem usług desktop zapisuje rodzaj zamknięcia (`quit` lub
`install`), fazę aktualizatora, wersję bieżącą i docelową oraz dostępny procent
pobrania. Osobny wpis wskazuje żądanie z menu, zasobnika, zamknięcia ostatniego
okna, sygnału SIGINT/SIGTERM lub aktualizatora. Skrót klawiaturowy ma istniejące
wpisy `quit-guard`. Wymuszone zakończenie procesu może uprzedzić zapis. Do logu
trafiają wybrane zdarzenia i kody błędów; adresy pobrań, nagłówki HTTP, treść
odpowiedzi i stosy wywołań aktualizatora są pomijane.

Plik roboczy `temp-…` i gotowa paczka znajdują się w podkatalogu `pending` cache
aktualizatora. Domyślna baza cache to `LOCALAPPDATA` (Windows, zwykle `AppData/Local`),
`~/Library/Caches` (macOS) albo `XDG_CACHE_HOME` lub `~/.cache` (Linux). Gdy kontroler
wycofuje poprzednią instancję po przekroczeniu czasu próby, nowa instancja pobiera
do osobnego katalogu pod `userData/updates`.

**Porządki po aktualizacji na macOS i Windows.** Zainstalowana aplikacja w domyślnym
profilu wykonuje jeden asynchroniczny przegląd cache przy starcie, także przy ustawieniu
**Never**. Pierwsze pobranie czeka na zakończenie przeglądu. Dzięki temu sprzątanie
nie konkuruje z pobieraniem, zastępowaniem gotowej paczki ani przywracaniem poprzedniej
po błędzie. Próba anulowana po przekroczeniu czasu może nadal zapisywać pliki do końca
sesji. Kolejny przegląd odbywa się dopiero po ponownym uruchomieniu aplikacji.

- W `canopy-updater`, `replacement` i na Windows także `replacement-2` Desktop
  obecność `pending/update-info.json` chroni cały katalog pobrania. Profile współdzielą
  cache aktualizacji, a każdy ma własną blokadę instancji. Nawet zainstalowana lub
  starsza wersja może być celem aktualizacji w innym profilu.
- Po 24 godzinach usuwa też osierocone paczki i pliki tymczasowe o nazwach wydań
  Canopy oraz zbędne pliki z katalogów prób ponawianych w `userData/updates/<UUID>`.
  Po restarcie aktualizator nie korzysta już z tych prywatnych katalogów. Może w nich
  dokończyć sprzątanie przerwane po usunięciu paczki, także gdy został tylko jej manifest. Świeży plik
  `temp-…` wstrzymuje sprzątanie całego `pending`.
- Główny `update.zip` na macOS lub `installer.exe` na Windows wraz z mapą bloków
  pozostaje bazą do pobierania różnicowego. Dodatkowe kopie ZIP i mapy poza katalogiem
  głównym można usunąć po 24 godzinach, gdy w danym miejscu nie ma katalogu `pending`.
  Desktop pomija dowiązania, pliki z wieloma nazwami i nierozpoznane nazwy.
  Nie usuwa katalogów z zawartością. Log podaje sumę rozmiarów usuniętych plików,
  która może różnić się od zmiany wolnego miejsca na dysku.

[Kod](../apps/desktop/src/update-retention.ts) · [Test ochrony plików](../apps/desktop/test/update-retention.test.ts)

Sam wpis o przejściu z pobierania różnicowego na pełną paczkę opisuje błąd części
różnicowej. Komunikat o braku miejsca pojawia się, gdy cała próba pobrania zwróci
kod systemowy `ENOSPC`. Przy ponownym błędzie sprawdź dostępną przestrzeń i ewentualny
limit konta na woluminie katalogu zapisu w chwili błędu. W zgłoszeniu wystarczy wynik
pomiaru, wersja i kod błędu bez prywatnej ścieżki.

**Windows — zakres i ograniczenia.** `oneClick: false`,
`allowToChangeInstallationDirectory: true` i `perMachine: false` pozostają bez zmian:
pierwsza instalacja nadal ma kreator i wybór katalogu. Cichy update nie wybiera
nowego katalogu: `assistedInstaller.nsh/initMultiUser` oraz
`multiUser.nsh/setInstallModePerUser` odczytują poprzedni `InstallLocation` z HKCU.
Instalacja dla bieżącego użytkownika nie wymaga UAC. Po wymianie plików
`installSection.nsh` uruchamia aplikację także dla instalatora assisted, gdy otrzyma
`/S --force-run`; aplikacja odtwarza usługi i połączenia.

Przed restartem Canopy porównuje katalog uruchomionej aplikacji z wpisami NSIS
`InstallLocation` w HKCU i HKLM w 64-bitowym widoku rejestru oraz sprawdza zapis
w tym katalogu. Potwierdzony wpis HKCU pozwala na cichą instalację per-user,
także gdy wpis HKLM wskazuje inny katalog. Parametr NSIS `/currentuser` jawnie
wybiera wtedy właściwą instalację. Wpis HKLM dla bieżącego katalogu, brak zapisu,
`isAdminRightsRequired` lub brak potwierdzonego wpisu użytkownika blokują
automatyczny restart. Aplikacja ponawia kontrolę bezpośrednio przed startem
instalatora i kończy pracę po potwierdzeniu utworzenia jego procesu. Błąd startu
powoduje powrót do bieżącej wersji, bez próby uruchomienia przez `elevate.exe`.

Lokalnie **Update manually** otwiera natywny dialog z instrukcją i akcją
**Show installer**. Przycisk zaznacza w Eksploratorze pobrany, zaakceptowany plik
wybrany przez main. Instrukcja wskazuje **Run as administrator** przy potwierdzonej
potrzebie podniesienia uprawnień. Po odmowie przez preflight usługi nadal działają,
a żądanie zdalne zgłasza `failed` bez dialogu. Po nieudanym lokalnym starcie
instalatora dialog jest dostępny przed ponownym uruchomieniem bieżącej wersji.
Szczegóły błędu w **App updates** udostępniają **Retry app update**, gdy instalator
nie jest gotowy. Akcja sprawdza wydanie i pobiera brakujący plik. **Dismiss**
potwierdza komunikat o nieudanym żądaniu.

NSIS `CHECK_APP_RUNNING` daje procesom czas na wyjście przy `--updated`, potem
próbuje je zamknąć; w silent ewentualne pytania mają domyślne odpowiedzi.
Gdy nie może zamknąć aplikacji, domyślnie anuluje instalację. Nie zastępuje to
zamykania kontrolera. Worker i gateway zamykają stdin,
a źródłowy Postgres, jeśli jest uruchomiony, dostaje `pg_ctl stop -m fast`, a nadzorca czeka na zamknięcie procesów i używa
`taskkill /PID <owned-pid> /T /F` po limicie. Dopiero wyjście kontrolera uruchamia NSIS.
Przypięte `app-builder-lib` 26.18.0 ma patch w `patches/`, zarejestrowany
w `package.json` i `bun.lock`: `FIND_PROCESS` opakowuje wynik `Get-CimInstance`
w `@(...)`. Windows PowerShell 5.1 bez tego zwraca pusty `.Count` dla pojedynczego
`CimInstance`, przez co instalator przeocza ostatni proces, a deinstalator może
zakończyć wymianę zablokowanych plików kodem 2. Wyszukiwanie i zamykanie pomijają
własny PID NSIS, aby deinstalator uruchomiony z katalogu instalacji nie wykrywał
i nie kończył sam siebie. Patch obejmuje nowe instalatory
i deinstalatory; stary zainstalowany deinstalator nie jest przepisywany.
Windows smoke ponownie instaluje paczkę z jednym pozostawionym procesem Bun
z jej katalogu i sprawdza jego zakończenie oraz uruchomienie sidecarów z `--version`.
Preflight porównuje politykę PowerShell z nazwą `Restricted`; sprzątanie uruchamia
deinstalator w miejscu i zachowuje pierwotny błąd testu, jeśli deinstalacja też zawiedzie.
Przyczynę błędu konkretnej instalacji nadal trzeba potwierdzić stanem procesów
lub logiem instalatora; sam kod 2 nie identyfikuje blokującego procesu.
Zgłoszenie upstream: [electron-builder #10454](https://github.com/electron-userland/electron-builder/issues/10454).
Źródła **electron-builder 26.18.0**:
[konfiguracja NSIS](https://github.com/electron-userland/electron-builder/blob/electron-builder%4026.18.0/website/docs/nsis.md),
[tryb i poprzedni katalog](https://github.com/electron-userland/electron-builder/blob/electron-builder%4026.18.0/packages/app-builder-lib/templates/nsis/assistedInstaller.nsh),
[katalog użytkownika](https://github.com/electron-userland/electron-builder/blob/electron-builder%4026.18.0/packages/app-builder-lib/templates/nsis/multiUser.nsh),
[elevacja](https://github.com/electron-userland/electron-builder/blob/electron-builder%4026.18.0/packages/app-builder-lib/templates/nsis/installer.nsi),
[relaunch](https://github.com/electron-userland/electron-builder/blob/electron-builder%4026.18.0/packages/app-builder-lib/templates/nsis/installSection.nsh),
[kontrola procesów](https://github.com/electron-userland/electron-builder/blob/electron-builder%4026.18.0/packages/app-builder-lib/templates/nsis/include/allowOnlyOneInstallerInstance.nsh).

Na Windows sprawdź lokalny Restart to update i osobno aktualizację z gatewaya
oraz połączonego komputera podczas nieobecności użytkownika. W każdym przypadku
niestandardowy katalog ma pozostać bez zmian, bez kreatora i UAC dla instalacji
per-user, również przy osobnym wpisie HKLM. Canopy ma samoczynnie wrócić z nową
wersją oraz działającymi usługami. Po zablokowaniu startu instalatora sprawdź powrót
do bieżącej wersji i lokalną akcję **Show installer**.
Zdalny journal ma zgłosić `succeeded` i nową wersję po reconnect. Osobno sprawdź
instalację per-machine: czytelny błąd lokalnie/zdalnie, brak UAC i restartu usług.
Testy na Linuxie sprawdzają decyzję o zakresie i obsługę wyniku uruchomienia procesu.
Workflow pakowania Windows sprawdza podpis i instalację paczki. Przejście z podpisanej
starszej wersji przez aktualizator, UAC i restart wymagają osobnej weryfikacji na Windows.
Poprawka działa od wersji, która ją zawiera: starszy desktop nadal uruchamia
instalator według poprzednich reguł podczas pierwszego przejścia na tę wersję.

Na podpisanym Macu pobierz nightly A, bez restartu udostępnij nowszy B,
wybierz **Check for updates** w zakładce **Status** i poczekaj na Ready → B. Powtórz
z timerem ustawionym na Every hour. Podczas pobierania B wybierz Restart to update:
aplikacja ma poczekać, zamknąć usługi, przejść walidację Squirrel i uruchomić B.
Osobno przerwij pobieranie B: Ready ma wrócić do A z błędem, a restart zainstalować A.
Sprawdź też przejście z Nightly do Beta z kodem starszym, identycznym i nowszym,
zwykłe Quit bez instalacji i zdalną aktualizację po idle/force. Testy na Linuxie nie
potwierdzają podpisu, rzeczywistego staging Squirrel ani restartu macOS.

W trybie zdalnym **Update Canopy app** w **Settings → App updates → Status** wysyła
żądanie przez uwierzytelniony kanał desktopu. Main używa bieżącego kanału oraz wymaga wyższego
SemVer do zdalnej instalacji. Przed restartem czeka na koniec tur, generacji, poleceń
powłoki użytkownika i operacji w toku przyjmowania. Zadania w tle nie blokują restartu. Właściciel może
jawnie wymusić restart oczekującego żądania; desktop pokazuje powiadomienie.
Postęp i wynik są widoczne zdalnie i audytowane. Szczegóły:
[updates.md](updates.md#zdalna-aktualizacja-aplikacji-desktopowej).
Tryb lokalny obsługuje żądania połączonego komputera przez kanał własnego gatewaya;
obie ścieżki używają tego samego `RemoteAppUpdate` i journalu.
Ten kanał obsługuje także potwierdzone `ManageUpdates.app` od telefonu sparowanego
z tym gatewayem lub jego web/BFF. Nie wymaga nowego instalatora ani zmiany kontraktu
`canopy.update.v1`: zachowuje cichy NSIS, odmowę przy potrzebie administratora,
barierę idle, trwałe id i wynik po restarcie. Telefon nie otwiera kanału kontrolera.

Na macOS aktualizacje są włączone, gdy aplikację podpisał Developer ID (odczyt podpisującego przez
`codesign --display`). Pieczęć zasobów nie jest warunkiem: buildy do 0.2.0-nightly.7 nie ustawiały
`CANOPY_INSTALL_KIND=desktop`, więc ich worker podmieniał się wewnątrz bundla na wersję gatewaya
(`runtime/canopy-worker` + `.bak`), co łamie pieczęć. Aktualizacja i tak zastępuje cały bundle, a
Squirrel weryfikuje nowy. Od tej wersji binarka z `resources/runtime/` zawsze ma rodzaj instalacji
`desktop`, także bez zmiennej, i nigdy nie aktualizuje się sama. Buildy z wcześniejszym, błędnym
sprawdzeniem wymagania (`--test-requirement` bez `=`) nie aktualizują się wcale: trzeba raz
zainstalować nowy DMG ręcznie.

Resolver wybiera najwyższą wersję SemVer ze statycznego indeksu
`https://itsoltech.github.io/canopy/releases/v1.json`, bez draftów, z feedem platformy
i końcowym `manifest.json`. Wspólny klient metadanych ma cache 15 min, ETag i deduplikację;
sprawdzenie z połączonego komputera korzysta z tego samego klienta co lokalne.
**Check now** w popoverze i przy połączonym komputerze, **Check for updates** w zakładce **Status**,
zmiana kanału i zdalne zlecenie sprawdzenia omijają TTL cache oraz przerwę po awarii
indeksu. Wymagają walidacji przez sieć (`Cache-Control: no-cache`, z zachowaniem ETag
i obsługi `304`), a wynik uaktualnia wspólny cache. Timer nadal korzysta z cache.
Ręczna akcja dołącza do już trwającego sprawdzania lub pobierania.
Tylko awaria indeksu uruchamia fallback do REST API, z backoffem według nagłówków
limitu. UI pokazuje „Checks paused” i czas następnej próby, bez „Failed”.
Gotowy instalator zachowuje możliwość restartu. Szczegóły: [updates.md](updates.md#release-i-mirror).
Przekazuje niezmienny URL konkretnego release do generic providera electron-updater.
Nie używa zmiennego GitHub `/latest`, który nie obsługuje poprawnie nightly.

| Wybrany kanał | Dopuszczone wydania | Feed bazowy | `allowPrerelease` |
| --- | --- | --- | --- |
| Stable | stable | `latest` | false |
| Beta | stable, beta | `beta` | true |
| Nightly | nightly | `nightly` | true |

Alias `beta` w wydaniu stable wskazuje na te same instalatory co `latest`.
Beta wybiera najwyższą wersję SemVer spośród beta i stable. Nightly ignoruje
wydania stable i beta, także gdy starsze wydanie zawiera alias feedu `nightly`.
Tę samą regułę stosują notatki aktualizacji i stan publikacji.

Zmiana kanału zapisuje preferencję. Desktop może zaczekać w uruchomionym buildzie,
aż wybrany kanał opublikuje zgodne wydanie. Resolver porównuje przez GitHub commit
uruchomionego buildu z tagiem kandydata. Dopuszcza identyczny commit lub jego potomka.
Wydanie oficjalne zawiera SHA buildu do porównania po usunięciu starego tagu nightly.
Pozostałe buildy używają tagu wersji. Brak potwierdzenia historii wstrzymuje pobieranie.
Przejście z zainstalowanego Nightly do Beta może mieć niższy SemVer. W takim przypadku
electron-updater przyjmuje numer wyłącznie dla zweryfikowanego wydania beta, którego
wersja zgadza się z feedem. Pozostałe przejścia wymagają wyższego SemVer.
Podczas operacji wybór jest zablokowany. Zmiana kanału unieważnia poprzednią gotowość w UI.

Feed to `latest-mac.yml` / `beta-mac.yml` / `nightly-mac.yml` na macOS,
odpowiednio `*-linux.yml` (ARM: `*-linux-arm64.yml`) i `latest.yml` / `beta.yml` /
`nightly.yml` na Windows. ZIP jest wymagany przez updater macOS. Workflow scala listy
plików obu architektur macOS, sprawdza SHA-512 i publikuje feedy oraz blockmapy obok
instalatorów. Alias ma ten sam hash/ZIP; manifest zachowuje `app: desktop`,
a `checksums.txt` obejmuje również feedy i blockmapy.

Pobieranie odbywa się w tle; menu/tray pokazują postęp i „Restart to update”.
Powiadomienie systemowe sygnalizuje gotowość, jeśli system je obsługuje. Restart wymaga
akcji lokalnego użytkownika albo zaakceptowanego zdalnego żądania i idle/force;
najpierw zamyka kontroler oraz usługi. Zwykłe zamknięcie nie instaluje
automatycznie aktualizacji. Trwające lokalne zadania zostaną przerwane po wybraniu restartu.
Na macOS podpis jest sprawdzany lokalnie przez codesign i wymaganie Developer ID;
build ad-hoc/unsigned nie kontaktuje się z feedem i nie publikuje własnego feedu,
więc podpisany klient nie wybierze go jako aktualizacji. Linux aktualizuje AppImage;
instalacje deb używają menedżera pakietów. Build deweloperski nie sprawdza aktualizacji.
Status błędu pozwala ponowić sprawdzenie z menu. Feed nie zawiera tokena GitHub.
Jeśli końcowa walidacja/instalacja po zatrzymaniu usług zawiedzie, aplikacja pokazuje
błąd i uruchamia ponownie bieżącą wersję zamiast zostawiać zatrzymany runtime.

Wycofanie wadliwego wydania wymaga nowszego wydania naprawczego tego samego kanału.
Updater zachowuje historię kodu i używa istniejącej bazy danych.

## Dyskowy cache HTTP

Desktop ustawia przed startem Electron budżet 64 MiB dla dyskowego cache HTTP
Chromium. Zwalnianiem starszych wpisów zajmuje się Chromium podczas pracy.
Prywatna kopia historii, dane profilu i pobrane aktualizacje mają osobne zasady.

## Prywatna kopia historii

Powłoka Electron utrwala ostatnie snapshoty wątków, rozmów botów i wymian
w `userData/history-v1`. Dostęp prowadzi przez wąski, typowany preload i IPC,
sprawdzający zaufane okno oraz aktywne połączenie. Katalog ma uprawnienia 0700,
pliki 0600. To dane profilu aplikacji bieżącego użytkownika systemu; nie jest
to ochrona przed innym procesem działającym jako ten sam użytkownik.

Wspólny LRU mieści 32 widoki / 96 MiB, najwyżej 16 MiB na wpis. Zapis używa
pliku tymczasowego i atomowego rename. Odczyt odrzuca uszkodzone i nieznane
pola protobuf. Przechowujemy publiczne projekcje, bez wartości sekretów,
tokenów, poświadczeń konektorów i konfiguracji providerów. Zwykła treść rozmowy
pozostaje prywatnymi danymi użytkownika.

Przed pierwszym watchem renderer odczytuje kopię i wysyła jej trwały kursor.
Zmiana trybu lub unpair/revocation usuwa katalog i pamięć; fence generacji
odrzuca spóźnione zapisy poprzedniej sesji. Zmiana wersji aplikacji sama nie
czyści historii. Zwykły web pozostaje wyłącznie w pamięci SPA: bez preloadu
nie zapisuje treści w IndexedDB, localStorage ani na serwerze BFF.
Podczas pracy w wątku renderer zapisuje jego ostatnie wpisy i kursor synchronizacji
najwyżej raz na dwie sekundy. Dopiero w chwili zapisu wybiera ogon historii
przez `threadCacheTail` (do 128 wpisów osi, z budżetem 384 KiB na wpisy i powiązane
steery), koduje go i wysyła przez IPC. Doczytane strony pozostają w pamięci widoku.
Po restarcie starsze strony są dostępne z gatewaya. W rozmowach botów starsze strony
powiększają zapisane okno razem z jego checkpointem. Odświeżenie listy botów usuwa
z dysku także nieotwarte wpisy botów usuniętych, zarchiwizowanych lub przeniesionych.

## Sprawdzanie runtime i paczek

`apps/desktop/test/runtime.integration.test.ts` kopiuje finalny runtime poza repo,
uruchamia lokalny gateway i workera na losowych portach (web w procesie testu
albo kontrolera) i sprawdza enrollment, trwałość po restarcie, WAL recovery, redakcję
sekretów, odpowiedzi UI podczas restartu gatewaya, to, że logi BFF trafiają do `web.log`,
a nie na stdout kontrolera, oraz sprzątanie grup procesów po zamknięciu i utracie stdin
kontrolera. Wymaga wcześniejszego
desktop builda. Podczas domyślnego buildu na natywnym runnerze dołączony Bun
i gateway tworzą tymczasową bazę, a drugi proces sprawdza jej tożsamość.
`database-upgrade.integration.test.ts` sprawdza import klastra PostgreSQL 18,
odszyfrowanie oryginalnego sekretu, ponowienie po przerwaniu i ochronę przed utratą
zatwierdzonej bazy. Osobne integracje sprawdzają SHA-512 binariów importera,
wznowienie HTTP, cache offline oraz odmowę importu niezgodnego majora.

`shutdown.integration.test.ts` i `worker-shutdown.test.ts` chronią ścieżkę
zamykania. Fizyczny gest Hold ⌘Q, Keychain, Gatekeeper i instalacja aktualizacji
wymagają natywnego macOS. Test paczki uruchamiaj z aktywnym sandboxem i magazynem
kluczy OS. Wykrycie CLI i worker online nie potwierdzają loginu providera.
Windows smoke uruchamia test kodowania obrazów Bunem z zainstalowanej paczki.
Sprawdza poprawny obraz oraz systemowy limit zapisu pliku wyjściowego kodera.

Jedna tożsamość aplikacji i cache aktualizatora obowiązuje wszystkie kanały;
feed oraz manifest muszą zachowywać oba ZIP-y macOS i ich SHA-512. Zmiana kanału
nie może zmieniać bundle ID ani designated requirement. Starsze osobne instalacje
Canopy Beta / Canopy Nightly wymagają ręcznej instalacji zgodnie z sekcją migracji.
Podpisywanie i kontrolę wydania opisuje [release.md](release.md#pierwszy-przebieg-ci-na-macos).
