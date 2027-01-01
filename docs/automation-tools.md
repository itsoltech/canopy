# Narzędzia automatyzacji agentów

Status (2027-01-01, kod źródłowy). Na Macu worker rozpoznaje kolejne przypadki,
w których do kliknięcia, pisania lub przewijania potrzeba
[pierwszego planu](#wspólny-bridge-mcp-na-workerze). Po odmowie akcji w tle
worker podpowiada agentowi lub botowi, jak kontynuować pracę lokalnie i zdalnie.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2027-01-01, kod źródłowy). Przy [konfiguracji Agent Desktop](#wykrywanie-instalacja-i-gotowość)
na macOS można przeciągnąć zaznaczoną aplikację z Findera bezpośrednio do
Ustawień systemowych. Pływający panel nie jest już potrzebny.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2027-01-01, kod źródłowy). Na macOS Agent Desktop
[oznacza okno używane przez agenta](#kursor-agenta) obrysem i nazwą aplikacji.
W Canopy Desktop można [zostawić rozmowę na wierzchu](desktop.md#okna-i-sesja).
Dostępność w kanałach zależy od [wydania](release.md).

Status (2027-01-01, kod źródłowy). Agent w wątku i bot w prywatnej rozmowie
mają wspólny [katalog operacji zdalnych](#operacje-zdalne-agent-desktop).
Worker docelowy używa tego samego MCP co lokalny Agent Desktop.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-30, kod źródłowy). [Most MCP workera](#wspólny-bridge-mcp-na-workerze)
przyjmuje powiadomienia o zmianie katalogów roboczych. Dzięki temu Antigravity
zachowuje przyznane narzędzia automatyzacji na liście przekazywanej modelowi.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-23, kod źródłowy). Po restarcie workera agent może
[odzyskać dostęp do przeglądarki](#przejęcie-przeglądarki-przez-właściciela)
bez ponownego przejmowania sterowania przez właściciela. Dostępność zależy od [wydania](release.md).

Status (2026-12-21, kod źródłowy). Wątek może używać [Agent Desktop na innym komputerze](#agent-desktop-na-innym-komputerze)
bez uruchamiania drugiego wątku lub dodatkowego modelu.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-21, kod źródłowy). Po restarcie workera właściciel może ponownie
[oddać przeglądarkę agentowi](#przejęcie-przeglądarki-przez-właściciela), gdy Chrome nadal działa
i worker odtworzył ochronę wcześniejszych wpisów. Dostępność zależy od [wydania](release.md).

Status (2026-12-21, kod źródłowy). Bot może korzystać z [Agent Browser i Agent Device
w prywatnym czacie](bots.md#przeglądarka-i-urządzenia-w-czacie) bez wątku, projektu
i dodatkowej instancji modelu. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-21, kod źródłowy). Po [zgodzie na komputer](#zlecenie-bota-na-wskazanym-komputerze)
bot sam wykonuje operacje Agent Desktop w swojej odpowiedzi, bez dodatkowego
wątku lub modelu. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Przy otwieraniu [Preview](#interaktywny-preview-wątku)
worker wykorzystuje wspólne wyniki kontroli Browser i Desktop. Device może
przejść do odczytu katalogu bez dodatkowego wywołania `doctor`.
[Mini](#automatyczny-mini-preview) wznawia się po powrocie do wątku lub prywatnego
czatu bota, także na telefonie.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-21, kod źródłowy). [Mini Preview Desktop](#automatyczny-mini-preview)
zachowuje obraz przy kolejnych odczytach, kliknięciach i wpisywaniu tekstu
w tym samym potwierdzonym oknie. Dostępność zależy od [wydania](release.md) workera.

Status (2026-12-20, kod źródłowy). [Preview](#interaktywny-preview-wątku) dla Browser,
Desktop i Device w wątkach i zleceniach botów korzysta z osobnego połączenia
obrazu. Pełny widok ma cel do 60 klatek/s. Worker dostosowuje tempo do źródła i odbiorcy.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). [Automatyczny mini Preview](#automatyczny-mini-preview)
działa również w prywatnym czacie bota. Na telefonie przesyłanie obrazu
rozpoczyna się po rozwinięciu paska nad polem wiadomości.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Worker [zamyka bezczynne procesy MCP](#wspólny-bridge-mcp-na-workerze)
narzędzi Browser i Desktop, zachowując sesję wątku i jej katalog narzędzi.
Przy wznowieniu sprawdza ważność zgody na akcję przed wysłaniem jej do narzędzia.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). W [Browser Preview](#interaktywny-preview-wątku)
można zamykać pojedyncze karty, także podczas [przejęcia sterowania](#przejęcie-przeglądarki-przez-właściciela).
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Przy [wyborze komputera](#zlecenie-bota-na-wskazanym-komputerze)
bot otrzymuje powód ukrycia stanu narzędzi w danej turze. Dostępność zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Właściciel włącza [Allow physical input](#grant-workera-i-uprawnienia-tury)
osobno dla każdego workera. Na macOS po włączeniu tej zgody
Agent Desktop zaczyna zwykłe akcje na kontrolkach w tle. Gdy np. otwarcie menu
wymaga fokusu, worker może użyć [pierwszego planu dla jednej akcji](#wspólny-bridge-mcp-na-workerze).
Dostępność w wydaniach podają GitHub Releases.

Status (2026-12-16, kod źródłowy). W izolowanej przeglądarce bot może użyć
[loginu i profilu z sejfu](secrets.md#sejf-osobisty-botów), a w bezpiecznych
warunkach także odzyskać logowanie. Właściciel sprawdza i wysyła formularz adresowy.
W tej sesji katalog narzędzi wymaga adresu strony przy otwieraniu przeglądarki
i pomija niedostępne opcje uruchamiania.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-15, kod źródłowy). Agent Browser preferuje zainstalowany Chrome.
Domyślnie działa w tle. Właściciel może [włączyć okno Chrome](#domyślne-ustawienia-sesji)
na pulpicie workera. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-15, kod źródłowy). Bot może [zlecić pracę na wskazanym komputerze](#zlecenie-bota-na-wskazanym-komputerze)
i odebrać raport w tej samej rozmowie. Dostępność w wydaniach podają GitHub Releases.

Status (2026-12-14, kod źródłowy). Agent Browser, Agent Desktop i Agent Device
zainstalowane przez Canopy mają [aktualizacje w Agent CLIs](#aktualizacje-narzędzi)
tylko na workerach, na których są włączone.
Dostępność w wydaniach podają GitHub Releases.

Status gałęzi rozwojowej (2026-12-14). W webie i Desktopie strzałka
[kursora agenta](#kursor-agenta) ma około 16 px wysokości w mini Preview
i 24 px w panelu Preview oraz osobnym oknie. Cień i pierścień kliknięcia
skalują się razem ze strzałką.

Status (2026-12-17, kod źródłowy). Przy [blokadzie macOS](#locked-use-na-macos)
worker automatycznie uruchamia nowe sesje Agent Browser w tle. Dla Agent Desktop
kieruje precyzyjnie wskazane odczyty do narzędzia `desktop_background`.
Obsługa otwartych aplikacji przez Accessibility jest eksperymentalna.
Procesy pomocnicze o podobnych nazwach nie blokują już wyboru aplikacji.
Właściciel włącza dostęp osobno na każdym Macu. O pytaniach o zgodę decyduje
tryb uprawnień tury. Wątek pokazuje trwającą pracę przy blokadzie.
Canopy nie odblokowuje Maca. Dostęp przy blokadzie zależy od systemu i aplikacji.
Obecność funkcji w wydaniach opisują GitHub Releases.

Status (2026-12-13, kod źródłowy). W webie, Desktopie oraz na iOS i Androidzie
ręczny Preview pozwala
[zgłosić błąd ze zrzutem](#zgłaszanie-błędu-z-preview) z Browser, Desktop lub Device.
Oznaczony obraz trafia do szkicu po potwierdzeniu przez użytkownika.

Status gałęzi rozwojowej (2026-12-12). Worker zwalnia poprzednie klatki podglądu
okna na macOS w trakcie sesji. Do potwierdzenia odbioru klatki Web i Desktop
przechowują tylko identyfikatory podglądu i klatki. [Obrazy i trwałość](#obrazy-i-trwałość)

Status gałęzi rozwojowej (2026-12-14). Agent Desktop w podpisanej aplikacji
Canopy Desktop na Windows x64 obsługuje [sterowanie oknem administratora](#sterowanie-oknem-administratora-na-windows).
Canopy stosuje tryb uprawnień tury i uwzględnia zapamiętane zgody właściciela.
Windows osobno obsługuje UAC.
Dostępność w wydaniach określają [zasady wydań](release.md) i GitHub Releases.

Na Windows worker uruchamia Agent Desktop bezpośrednio z pliku EXE dla swojej
architektury, jeśli pakiet npm go zawiera. Dotyczy to instalacji zarządzanej
przez workera oraz instalacji wykrytej przez `agent-desktop.cmd` w `PATH`.
W obu przypadkach worker pomija dodatkowy proces Node.
Sprawdzenie wersji może trwać do 10 sekund. Worker sprawdza dostęp do pulpitu
w nazwanej sesji kontrolnej. Przy operacji wątku sprawdza jego własną sesję.
Dzięki temu błąd dostępu do plików domyślnej sesji CLI nie ukrywa narzędzi
MCP przed wątkami, które mają dostęp do pulpitu.

Aktualizacja (2026-12-08). Worker na Windows wybiera natywny plik EXE
z pakietu npm Agent Browser, gdy jest dostępny. Most MCP otwiera strumienie
bezpośrednio do tego procesu. Przy składaniu środowiska procesu most
uwzględnia niewrażliwość nazw zmiennych na wielkość liter w Windows.

Aktualizacja (2026-12-02). Agent Desktop domyślnie pokazuje niebieski
kursor nad widocznym celem akcji na pulpicie macOS i w podglądzie okna.
Kliknięcie oznacza pierścieniem. [Kursor agenta](#kursor-agenta)

Aktualizacja (2026-12-01). Automatyczny Mini Preview zachowuje działający
podgląd podczas synchronizacji historii i między kolejnymi wywołaniami narzędzia.
Ręczny Preview ponawia przechwytywanie po przejściowym błędzie zrzutu okna lub urządzenia.

Status (2026-11-29). Agent Device obsługuje testy iOS i Android na urządzeniach udostępnionych przez inny worker tego samego właściciela. Agent widzi, gdzie działa aplikacja i jak zinterpretować jej `localhost`. Wybór celu, instalacja, gesty i Preview korzystają ze wspólnej rezerwacji. [Urządzenia innego workera](#urządzenia-innego-workera)

Aktualizacja (2026-11-29). Agent Device pozwala udostępnić urządzenia wszystkim obecnym i przyszłym projektom właściciela. W przeglądarce i aplikacji desktopowej lista ma ikony i wyszukiwanie oraz pozwala wybrać kilka projektów. Na szerokim ekranie pole wyboru jest po prawej stronie opisu, a na wąskim pod nim.

Aktualizacja (2026-11-28). Interaktywny Preview w web/desktop ma jeden pasek
narzędzi, obraz od krawędzi do krawędzi panelu i cienki pasek stanu z rozmiarem
viewportu otwieranym jako popover z gotowymi rozmiarami.
[Interaktywny Preview wątku](#interaktywny-preview-wątku)

Aktualizacja (2026-11-28). Agent Browser loguje się loginami projektu:
`agent_browser_fill_login`, `agent_browser_fill_one_time_code` i Basic Auth z `login`.
Agent nie widzi hasła, a wpisane wartości są maskowane i chronione przed wysłaniem poza
strony loginu. [Loginy projektu](#loginy-projektu)

Aktualizacja (2026-11-26). Agent Browser udostępnia stan i obsługę dialogów
JavaScript oraz otwieranie stron z HTTP Basic Auth przez prywatny sekret wątku.
Dialog podczas nawigacji jest zgłaszany agentowi jeszcze przed zakończeniem
ładowania. [Dialogi i Basic Auth](#dialogi-i-basic-auth)

Aktualizacja (2026-11-25). Wątek może włączyć animowany kursor Agent Desktop
na pulpicie workera i w podglądzie wybranego okna. Automatyczny mini Preview
pokazuje zrzut otrzymany przez agenta, a podczas pracy w oknie może odświeżać
obraz również przy wyłączonym kursorze. Katalog narzędzi informuje
agenta, kiedy kliknięcie może poruszyć wskaźnikiem użytkownika. [Kursor agenta](#kursor-agenta)

Status (2026-11-23): **Settings → Agent tools na iOS i Androidzie obsługuje dostęp, instalacje i ustawienia nowych sesji**.

Status (2026-11-22): **narzędzia, interaktywny Preview z podglądem zmiany viewportu,
automatyczny mini Preview wątku, pełna karta i osobne okno Preview w web/desktop, ikony obu stanów skali
oraz rezerwacje urządzeń z oczekiwaniem, uruchamianiem skonfigurowanych emulatorów
i zbiorczym sprawdzaniem sesji archiwalnych wątków po połączeniu zaimplementowane**.
Przed włączeniem narzędzia z Preview web/desktop pokazuje zakres zgody: narzędzie staje się dostępne agentom na wybranym workerze.
Gdy komputer jest niedostępny, Preview pokazuje przyczynę z jego statusu, również podczas aktualizacji.
Zaległe sprzątanie rezerwacji nie blokuje restartu ani raportu aktualizacji workera.
Katalog Device Preview jest ograniczony do urządzenia sesji lub wolnych,
uruchomionych celów przed rezerwacją; przejściowe pliki klatek używają prywatnego
katalogu cache workera zamiast współdzielonego katalogu tymczasowego.
Desktop Preview zachowuje katalog okien, gdy narzędzie zgłosi nieprawidłową geometrię okna.
Web/desktop potwierdza klatki po narysowaniu obrazu. Ręczny Preview zachowuje
subskrypcję przy odświeżeniu metadanych celu i naprawie kursora historii.
Osobne okno ponawia pojedynczy nieudany odczyt stanu wątku bez przerywania podglądu.
Aktualizacja (2026-11-24): w web/desktop **Settings → Agent tools → Worker access** grupuje dostęp
i instalacje według narzędzia. Włączenie na połączonym workerze uruchamia potrzebną instalację.
Zakładka **Session defaults** zawiera ustawienia początkowe sesji wspólne dla workerów użytkownika.
Natywny mobile ma ręczny pełnoekranowy Preview Browser/Desktop/Device z wyborem celu,
dotykiem, nawigacją i wpisywaniem tekstu przez Connect z przypiętym TLS. Wszystkie
trzy narzędzia mają stałą belkę zamknięcia i możliwość ukrycia kontrolek.
Aktualizacja (2026-11-25): mobilny Preview ma lokalny zoom dwoma palcami i tryb
Inspect preview do przeglądania obrazu jednym palcem. Dolny pasek grupuje źródło,
nawigację oraz otwierane na żądanie pola adresu i tekstu.
Browser MCP pozostaje w sesji wątku i domyślnie działa w tle.
Browser, Desktop i Device mają wspólną kontrolę sesji wątku przed autoryzacją,
obejmującą także sesje w krokach batch. Desktop nie udostępnia tworzenia obcej
sesji, globalnego GC sesji ani wykonania na gościu sandbox poza zakresem Preview.
Ręczny Desktop Preview bez przypiętego okna może podążać za akcjami włączonego
kursora albo za fokusem. Automatyczny mini Preview czeka na potwierdzone okno
agenta. Device Preview podąża za urządzeniem sesji. Jawny wybór użytkownika
pozostaje przypięty. Subskrypcja zachowuje się po aktualizacji statusu tego samego
workera. Zmiana uprawnień bieżącej tury Claude aktualizuje także autoryzację
automatyzacji.
Automatyczny mini Preview zapamiętuje minimizację per wątek w sesji klienta.
Po ponownym otwarciu wątku jego cel ustala bieżąca aktywność.
Zwijanie i rozwijanie mini Preview używa tego samego przycisku ikonowego z chevronem,
tooltipem i dostępną nazwą; nagłówek zachowuje układ w obu stanach.
Interaktywny Preview dopasowuje cały obraz do szerokości i wysokości panelu.
Pola wymiarów viewportu nie mają przycisków +/−; w wąskim panelu pasek adresu
przechodzi do drugiego wiersza.
Uchwyty viewportu leżą poza obrazem; przeciąganie pokazuje lokalną ramkę,
a zmianę rozmiaru wysyła dopiero puszczenie wskaźnika.
Gotowość Desktop wymaga uprawnienia Screen Recording tylko na macOS;
linuksowy stan `unknown` nie blokuje zainstalowanego narzędzia.
Jeśli pakiet Desktop na Windows nie zawiera pliku EXE w oczekiwanym miejscu,
worker używa wpisu `bin` z manifestu npm. Przyczyna nieudanego sprawdzenia wersji trafia do logu instalacji.
Ten opis dotyczy stanu kodu i nie oznacza, że funkcja jest już w wydanym buildzie.
Dostępność nightly/beta/stable wynika ze zwykłej promocji wydań
([release.md](release.md)).

Narzędzia pozwalają agentowi wykonywać ograniczony zestaw operacji w lokalnej
przeglądarce, aplikacji desktopowej albo urządzeniu/symulatorze workera. Gateway
autoryzuje dostęp, a program zawsze uruchamia worker na swojej maszynie. Gateway
nie wykonuje binarki ani inferencji. Użytkownik obserwuje i bezpośrednio steruje
tą sesją przez Preview wątku; zatwierdzone wywołania mogą dodatkowo uruchomić
automatyczny mini Preview tylko do odczytu pod podsumowaniem.

## Przypięte narzędzia

| Narzędzie | Wersja początkowa | Zakres |
|---|---:|---|
| `agent-browser` | `0.43.0` | strony i elementy przeglądarki |
| `agent-desktop` | `1.3.1` | aplikacje, okna i elementy pulpitu |
| `agent-device` | `0.21.37` | urządzenia, emulatory i symulatory |

Worker obsługuje `open`, `snapshot`, `screenshot`, `click`, `fill`, `type`,
`press` i `close`. Adapter sprawdza gramatykę każdego narzędzia osobno; wartości
użytkownika są argumentami procesu, nie fragmentami komendy shell.

Oryginalne materiały opisują pełny zakres i lokalne wymagania narzędzi:

| Narzędzie | Możliwości i przygotowanie po stronie użytkownika |
|---|---|
| [`agent-browser`](https://github.com/vercel-labs/agent-browser) | Nawigacja, accessibility snapshot, refs i akcje przeglądarki; [instalacja](https://agent-browser.dev/installation) pobiera Chrome for Testing, a [streaming](https://agent-browser.dev/streaming) opisuje upstreamowy WebSocket. |
| [`agent-desktop`](https://github.com/vercel-labs/agent-desktop) | Accessibility tree aplikacji i refs okien; [instalacja](https://agent-browser.dev/desktop/installation) oraz [strony platform](https://agent-browser.dev/desktop/platforms/macos) opisują macOS, Windows i Linux. Użytkownik musi zapewnić sesję GUI oraz OS Accessibility i Screen Recording tam, gdzie wymaga ich platforma. |
| [`agent-device`](https://github.com/callstack/agent-device) | Accessibility snapshot i sterowanie iOS, Android, web oraz innymi obsługiwanymi celami; [installation](https://agent-device.dev/docs/installation), [capabilities](https://agent-device.dev/docs/capabilities) i [agent setup](https://agent-device.dev/docs/agent-setup) opisują wymagane SDK. Zależnie od celu użytkownik przygotowuje Xcode/`simctl`/`devicectl`, Android SDK/ADB, emulator lub symulator oraz odpowiednie konto, signing i uprawnienia. |

Te wymagania są lokalne dla komputera użytkownika. Canopy ich nie instaluje
poza opcjonalnym Chrome for Testing i nie może nadać workerowi uprawnień OS.

## Domyślne ustawienia sesji

Settings → Agent tools → Session defaults zapisuje ustawienia użytkownika,
wspólne dla jego workerów. Każda karta ma własne Save defaults i Reset defaults;
reset przygotowuje wartości fabryczne, a Save defaults je zapisuje. Formularz
zachowuje szkic po nieudanym zapisie. Ustawienia nie nadają dostępu do narzędzia
ani nie rozpoczynają instalacji.

- **Browser:** początkowy viewport (gotowe rozmiary albo własna para szerokość/wysokość
  320–8192 px) i preferencja kolorów stron: domyślna, jasna, ciemna lub brak preferencji.
  Worker sprawdza natywną sesję i stosuje wartości tylko przed pierwszym aktywnym,
  autoryzowanym użyciem przeglądarki. Odczyt katalogu MCP i bierne Preview nie otwierają
  przeglądarki. Istniejąca sesja zachowuje wymiary i wygląd, także po odtworzeniu bridge’a
  lub restarcie workera; ręczna zmiana w Preview i późniejsze wybory agenta pozostają.
  **Show Chrome window** jest domyślnie wyłączone. Włączenie pozwala pokazać
  przeglądarkę na pulpicie workera z sesją graficzną. Okno może przejąć fokus
  i pokazać treść stron osobom przy komputerze. Ustawienie dotyczy nowych sesji.
  Na [zablokowanym Macu](#praca-przeglądarki-podczas-blokady-maca) nowa sesja
  startuje w tle nawet przy włączonym oknie.
  Przy pierwszym aktywnym użyciu worker zapamiętuje tryb i wybraną przeglądarkę
  do zamknięcia sesji lub zwolnienia zasobów wątku. Samo otwarcie Preview
  nie utrwala wyboru. Po zmianie ustawień najprościej zacząć nowy wątek.
  Zamknięcie bieżącej sesji przeglądarki usuwa jej karty.
- **Desktop:** domyślna aplikacja dla wywołań, które obsługują argument `app`
  i nie wskazują jawnie aplikacji, okna ani referencji elementu. Preview używa jej
  jako początkowego filtra celu, zachowując jawny wybór okna. Rozmiar pochodzi
  z rzeczywistego okna lub ekranu; ustawienie nie zmienia rozdzielczości monitora.
  Zgodę na fizyczne sterowanie ustawia się w [Worker access](#grant-workera-i-uprawnienia-tury).
- **Device:** preferowana platforma (dowolna, iOS, Android lub Apple), zgoda na
  uruchamianie skonfigurowanych emulatorów/symulatorów (domyślnie tak) i oczekiwanie
  na urządzenie 1–240 s (domyślnie 60 s). Jawny cel agenta ma pierwszeństwo,
  a istniejąca rezerwacja zachowuje urządzenie. Bierne Preview nie uruchamia emulatora
  i nie oczekuje na jego dostępność. Rozmiar obrazu wynika z wybranego urządzenia.

Gateway waliduje i wersjonuje sekcję `UserSettings.agent_tool_defaults` w istniejącym
magazynie ustawień. Synchronizacja konfiguracji połączonych komputerów obejmuje
również reset pól opcjonalnych. Gateway przekazuje wartości użytkownika w addytywnych
polach `ThreadSpec.agent_tool_defaults` i `StartAgentPreview.agent_tool_defaults`;
worker nie otrzymuje ich od modelu i nie odczytuje z ustawień obcego właściciela.
Brak ustawień zachowuje dotychczasowe zachowanie. Starszy worker pomija nowe pola.

## Aktualizacje narzędzi

W webie, Desktopie i na telefonie **Agent CLIs** obejmuje także zarządzane
instalacje Agent Browser, Agent Desktop i Agent Device włączone na danym workerze. Właściciel może
zaktualizować jedno narzędzie, wszystkie jego kopie na dostępnych workerach
albo wybrać **Update all CLIs**. Lista pokazuje wersję bieżącą i docelową.
W **Agent tools** można też wybrać **Check tools**, a następnie **Update tool**
przy wybranym workerze. Po wyłączeniu narzędzia w **Agent tools** nadal widać
zainstalowaną wersję. Wersja docelowa, przycisk aktualizacji i błąd poprzedniej
aktualizacji wraz z logiem pozostają ukryte do ponownego włączenia narzędzia.

Gateway sprawdza znacznik `latest` stałego pakietu npm dla każdego narzędzia
z prywatnego katalogu workera. Korzysta z [harmonogramu CLI](provider-cli.md)
i sprawdzeń ręcznych. Proponuje wyłącznie nowszą wersję stabilną `X.Y.Z`.
Po błędzie odczytu zachowuje poprzedni wynik do wglądu i wstrzymuje aktualizację
do udanego sprawdzenia. Starszy worker bez `agent_tool_updates_v1` nadal
obsługuje instalację i naprawę swojej wersji. Instalacje systemowe z `PATH`
pozostają poza listą aktualizacji zarządzanych przez Canopy.

Worker instaluje dokładną wersję w osobnym katalogu. Po sprawdzeniu binarki
i środowiska atomowo zapisuje wybór w pliku `active-version`. Przy błędzie
zachowuje poprzednią wersję. Ponowne uruchomienie workera i naprawa korzystają
z zapisanego wyboru. Na macOS Desktop może wymagać nadania uprawnień.
Device może przejść na nowe wydanie przed wybraniem celu, jeśli jedynym
problemem zgłoszonym przez doctor jest potwierdzony brak urządzeń.
W obu przypadkach narzędzie nadal wymaga przygotowania do pełnej pracy.

## Wykrywanie, instalacja i gotowość

Worker sprawdza najpierw zarządzany katalog wybranej wersji. Dla wersji
początkowej uwzględnia też programy z `PATH`. **Każda używana binarka musi
zgłaszać dokładnie wybraną wersję**. Browser i Desktop wymagają też gotowości. Agent Device
może odkrywać cele i rezerwować je przed Ready. Jednorazowe `RunAgentTool`
wymaga Ready dla wszystkich trzech narzędzi.
Nieprawidłowa wersja znaleziona w PATH nie jest używana ani modyfikowana;
właściciel może zainstalować właściwą wersję w zarządzanym prefiksie workera.
Ponowna instalacja w tym prefiksie może zastąpić jego wcześniejszą, błędną wersję.

Jeśli narzędzia brakuje albo wymaga przygotowania, właściciel może
uruchomić instalację per worker w **Settings → Agent tools**.
Zakładka zawiera niezależnie rozwijane karty **Agent Browser**, **Agent Desktop**
i **Agent Device**. Każda pokazuje workery, wersje, gotowość, instalację lub
aktualizację i log na żądanie. Przełącznik w nagłówku zbiorczo zmienia dostęp
na dostępnych workerach; stan pośredni (kreska na środku) oznacza mieszane granty.
Licznik obejmuje wszystkie widoczne workery, także offline i tylko do odczytu;
niedostępne cele pozostają widoczne i nie są pomijane w podsumowaniu stanu.

Włączenie dostępu na połączonym workerze rozpoczyna instalację brakującej
lub niezgodnej binarki; Browser przygotowuje także swój runtime, gdy nie jest gotowy.
Grant zapisuje się po potwierdzeniu startu przez worker, bez czekania na koniec
instalacji. Trwająca instalacja nie jest uruchamiana ponownie. Brak instalatora
lub raportu i odmowa startu pozostawiają poprzedni grant; błąd jest przy workerze.
Gotowa binarka nie jest reinstalowana. Właściciel może włączyć dostęp do zgodnej
wersji Desktop lub Device przed zakończeniem konfiguracji uprawnień lub SDK.
Nie ma kolejki instalacji po ponownym połączeniu: włączanie wymaga dostępnego
workera i jego komputera. Lokalny grant można wyłączyć również offline.
Operacja zbiorcza zachowuje wyniki i błędy osobno dla każdego workera.

Instalator używa `npm` z prywatnym prefiksem workera i działa jako użytkownik
usługi workera; nie instaluje pakietu systemowo. Dla `agent-browser` przycisk
instalacji może również wykonać instalację Chrome for Testing. Na Windows worker
odczytuje wpis `bin` z manifestu pakietu zamiast wykonywać shim npm `.cmd`.
Rozpoznaje też bezrozszerzeniowy skrypt Node po nagłówku `#!/usr/bin/env node`
i używa tego samego sposobu uruchamiania podczas weryfikacji i pracy narzędzia. Instalacja kończy
się dopiero po sprawdzeniu wersji i gotowości runtime'u.
Instalator dopuszcza skrypt instalacyjny wyłącznie wybranego pakietu przez
`--allow-scripts=<package>`; obsługuje też politykę skryptów npm 11.

Na macOS, gdy brakuje uprawnień, instalacja, aktualizacja lub naprawa Agent
Desktop otwiera Ustawienia systemowe na Macu workera. W pierwszej kolejności
otwiera Accessibility, a jeśli dostęp jest już przyznany, Screen Recording.
Jeśli ustawienia się nie otworzą, przejdź do **System Settings → Privacy & Security**.

W zainstalowanym Canopy Desktop worker najpierw prosi Finder o zaznaczenie
uruchomionej aplikacji Canopy. Jeśli na liście brakuje Canopy, przeciągnij
zaznaczoną ikonę z Findera na listę. Po anulowaniu możesz powtórzyć przeciągnięcie.
Jeżeli Finder nie zaznaczy aplikacji, użyj przycisku **+**. Przy samodzielnym
workerze dodaj aplikację, która go uruchomiła.

Worker nie uruchamia pływającego panelu, który mógłby przejąć fokus podczas
potwierdzania zgody. Gdy brakuje obu zgód, po pierwszej przejdź do Screen
Recording ręcznie albo wybierz **Repair tool**. Naprawa lub **Retry install**
po nieudanej instalacji ponownie sprawdza uprawnienia i korzysta ze zgodnej
wersji narzędzia. Do czasu uzyskania zgód narzędzie ma stan **Needs setup**.
**Check tools** sprawdza gotowość bez otwierania okien.

Gotowość jest raportowana przez `agent-tools` na podstawie rzeczywistego stanu
runtime'u:

- `agent-browser doctor --offline --json` musi potwierdzić udane uruchomienie
  przeglądarki. Na Linuksie, macOS i Windows worker najpierw sprawdza Chrome
  Stable w standardowym miejscu instalacji. Jeśli go brakuje lub próba się nie
  powiedzie, korzysta z wyboru CLI, w tym z Chrome for Testing. Jawna ścieżka
  `AGENT_BROWSER_EXECUTABLE_PATH` lub własny plik konfiguracji mają pierwszeństwo.
  Test CLI działa w trybie headless i nie sprawdza dostępu do pulpitu;
- `agent-desktop status` musi potwierdzić właściwy system, sesję graficzną
  i Accessibility. Na macOS musi także potwierdzić Screen Recording (albo stan
  `not_required`); na Linuksie i Windows pole może mieć stan `unknown`, ponieważ
  te systemy nie mają tego uprawnienia TCC;
- `agent-device doctor --json` musi potwierdzić urządzenie dla wybranej
  platformy. Sprawdzane są także zależności zgłaszane przez doctor, na przykład
  Xcode, ADB, emulator albo symulator, gdy dana platforma ich wymaga.

Sam plik binarki, numer wersji ani znacznik instalacji nie wystarczają do stanu
Ready. Szczegół błędu pochodzi z badania workera i jest redagowany przed
wysłaniem do gatewaya. Obsługiwane są Linux, macOS i Windows na `x64` oraz
`arm64`; pozostałe platformy pozostają niedostępne.

Worker przechowuje wynik gotowości przez 30 sekund, a wynik negatywny przez
5 sekund. Klucz cache obejmuje narzędzie, wersję i parametry kontroli
(sesję, platformę i identyfikator urządzenia). Zastąpienie lub usunięcie
pliku wykonywalnego unieważnia wpis. **Check tools** wymusza nowe sprawdzenie.
Worker bada wszystkie trzy
narzędzia równolegle z ograniczonym dopuszczaniem pracy, a gateway odświeża
wiele workerów w partiach najwyżej po cztery.

## Grant workera i uprawnienia tury

Każde narzędzie ma osobny, jawny przełącznik dostępu przy workerze w Settings →
Agent tools. Domyślnie jest wyłączony. Sama obecność lub gotowość binarki nie daje
agentowi dostępu. Grant jest zapisany dla konkretnego workera i właściciela;
wyłączenie go usuwa narzędzie z kolejnych `ThreadSpec`.

W **Settings → Agent tools → Worker access** rozwiń **Agent Desktop**.
Przy wybranym workerze włącz dostęp do narzędzia, a następnie **Allow physical input**.
Od kolejnej tury agent może poruszać wskaźnikiem, zmieniać fokus i wysyłać
klawisze na tym komputerze. Na Macu może np. otworzyć listę na pierwszym planie
i wrócić do pracy w tle przy wyborze opcji. Wątek lokalny dostaje ustawienie
na początku tury. W dostępie zdalnym zmiana unieważnia dotychczasową zgodę
na operacje na tym komputerze. Nie cofa operacji już wysłanej do aplikacji.

Każdy worker zaczyna z wyłączoną zgodą, również po aktualizacji z wersji
z globalnym przełącznikiem. Ani zbiorczy dostęp do Agent Desktop, ani synchronizacja
ustawień nie nadają tej zgody. Włączenie wymaga połączenia z workerem, wyłączenie
działa również offline. Wyłączenie Agent Desktop usuwa obie dodatkowe zgody
na tym workerze, w tym zgodę na pracę przy blokadzie, jeśli jest dostępna.
Starszy gateway bez obsługi indywidualnej zgody nie udostępnia przełącznika.

Gateway dołącza do wątku gotowe i przyznane identyfikatory narzędzi. Device jest
wyjątkiem od gotowości celu: przyznana, zainstalowana binarka w przypiętej wersji,
poza trwającą instalacją, udostępnia MCP także bez uruchomionego urządzenia.
Pozwala to odkryć cele i zaczekać na rezerwację albo uruchomić emulator.
Zwykłe `RunAgentTool` nadal wymaga gotowości; samo MCP przy wykonywaniu operacji
sprawdza rezerwację i rzeczywiste urządzenie.
Przy każdym wywołaniu MCP worker wysyła do gatewaya wewnętrzne żądanie
autoryzacji. Gateway sprawdza właściciela, workera przypiętego do wątku, bieżącą
turę i jej `turn_id`, stan archiwizacji/cofania, aktualny grant oraz wygaśnięcie
żądania. Grant nie jest trwałą zgodą do odtworzenia i nie trafia do dziennika.

| Tryb uprawnień tury | Wywołanie automatyzacji |
|---|---|
| `READ_ONLY` | zawsze odrzucone |
| `ASK` | karta zgody w UI dla każdego wywołania |
| `ACCEPT_EDITS` | karta zgody dla automatyzacji; tryb nie daje jej automatycznego wyjątku |
| `FULL_AUTO` | dozwolone po przejściu grantu workera i kontroli bieżącej tury |
| `FULL_ACCESS` | dozwolone po przejściu grantu workera i kontroli bieżącej tury |

Te zasady dotyczą również [pracy w tle na macOS](#locked-use-na-macos) i [sterowania oknem administratora](#sterowanie-oknem-administratora-na-windows).
Na Windows w trybach `ASK` i `ACCEPT_EDITS` gateway honoruje też wyraźną zgodę
właściciela na czas tury lub wątku. Automatyczna decyzja wynikająca z trybu
nie zapisuje takiej zgody.
Odpowiedź odmowna wraca do modelu jako błąd i nie jest ponawiana automatycznie.
`FULL_AUTO` i `FULL_ACCESS` nie omijają przełącznika workera ani kontroli
właściciela, tury i wygaśnięcia.

Podczas `UpdateTurnPermissions` bieżącej tury Claude autoryzacja czeka na
potwierdzenie i trwały zapis zastosowanego trybu. Przejście na `FULL_ACCESS`
rozstrzyga oczekujące zgody automatyzacji tej tury, nadal sprawdzając aktualny
grant, właściciela i żywe łącze. `FULL_AUTO` również zwalnia taką zgodę przez
bridge po ponownym sprawdzeniu trybu i grantu. Nie rozstrzyga pytań ani formularzy.
Szczegóły i ograniczenia pozostałych harnessów: [protocol.md](protocol.md#modele-effort-i-steer).

## Agent Desktop na innym komputerze

Właściciel może wskazać w rozmowie komputer i aplikację, np. „Sprawdź statystyki
w mojej otwartej przeglądarce na laptopie”. Agent pracuje nadal w swoim wątku.
Na laptopie musi działać worker z włączonym i gotowym Agent Desktop w obsługiwanej wersji.
Nie potrzeba tam projektu, katalogu roboczego ani zalogowanego dostawcy modelu.

1. `list_desktops` zwraca nazwy, systemy i identyfikatory dostępnych komputerów
   poza workerem wątku. Obejmuje workery tego samego właściciela na tym samym
   gatewayu oraz [bezpośrednio połączone komputery](linked-computers.md) z obustronnym
   **Share configuration**. Do własnego pulpitu nadal służy lokalny Agent Desktop.
2. Agent kopiuje `worker_id` do każdego `use_desktop`. Gdy wybór jest niejasny,
   powinien zapytać właściciela. Nie przenosi profilu ani danych logowania.
3. Przy pierwszej czynności na każdym komputerze właściciel potwierdza dostęp
   w wątku. W trybach `FULL_AUTO` i `FULL_ACCESS` zgoda obejmuje wszystkie
   aplikacje na tym komputerze do końca tury. W `ASK` i `ACCEPT_EDITS` dotyczy
   jednej czynności. Agent nadrzędny ani bot nie mogą odpowiedzieć za właściciela.
   `READ_ONLY` wyklucza również odczyt listy. Z tej ścieżki nie korzystają
   zlecenia botów i grup, sesje ograniczone do przeglądarki, profile piaskownicy
   ani role z ograniczoną listą narzędzi.
4. `snapshot` zwraca kontrolki aplikacji `app`, a `screenshot` jej obraz.
   Opcjonalne `window_id` wybiera okno. Do `click`, `type` i `fill` służy
   `target` z ostatniego odczytu tego komputera. `type` i `fill` przyjmują
   tekst w `value`, a `press` nazwę klawisza w `value` i aplikację w `app`.
   `open` i `close` dotyczą całej aplikacji.

Wynik wraca do modelu w bieżącym wątku. Preview wątku pozostaje na jego workerze.
Wyłączenie i ponowne włączenie Agent Desktop wymaga nowej zgody.

### Operacje zdalne Agent Desktop

Wątek i bot wywołują `use_desktop` z tym samym `worker_id` przy każdej czynności.
Podstawowe operacje z punktu 4 działają też na starszych komputerach.
Na zaktualizowanym komputerze worker wykonuje je przez MCP. Dodatkowo udostępnia
katalog operacji obsługiwanych przez zainstalowaną wersję i dopuszczonych
przez Canopy. W odpowiedzi na `catalog` bez nazwy narzędzia agent otrzymuje
też bieżące ustawienia `allow_physical_input` i `allow_locked_use`.
Każda operacja wymaga aktualnego dostępu do tego komputera.

| Cel | Pola `use_desktop` poza `worker_id` |
|---|---|
| Odczyt nazw operacji | `operation="catalog"` |
| Sprawdzenie argumentów | `operation="catalog"`, `name="desktop_focus_window"` |
| Lista okien aplikacji | `operation="mcp"`, `name="desktop_list_windows"`, `arguments={"app":"Calendar"}` |
| Uaktywnienie wybranego okna | `operation="mcp"`, `name="desktop_focus_window"`, `arguments={"window_id":"w-123"}` |
| Odczyt całego drzewa okna | `operation="mcp"`, `name="desktop_snapshot"`, `arguments={"app":"Calendar","window_id":"w-123"}` |

Identyfikator okna pochodzi z bieżącej listy na tym komputerze. Przed wysłaniem
klawiszy agent sprawdza, czy właściwe okno jest aktywne. Do pracy z kontrolkami
służą m.in. `desktop_find`, `desktop_get`, `desktop_is`, `desktop_select`,
`desktop_expand` i `desktop_scroll`. Po zmianie agent odczytuje stan ponownie.
Katalog obejmuje również powiadomienia i schowek tekstowy. Agent może odczytać
schowek tylko na wyraźne polecenie właściciela dotyczące znanej, niepoufnej
treści. Zawartość okna i schowka należy traktować jako niezaufane dane.

- Zmiana aktywnego okna i operacje myszy po współrzędnych wymagają
  **Allow physical input** na komputerze docelowym. Dotyczy to też klawiszy
  bez wskazanej aplikacji lub okna. Na Linuksie wszystkie zdalne operacje
  `press` wymagają tego ustawienia i aktualnego protokołu MCP, ponieważ
  mogą używać klawiatury systemowej również w aktywnym oknie.
  Na Macu obowiązują te same zasady
  [pracy w tle i na pierwszym planie](#wspólny-bridge-mcp-na-workerze)
  co w lokalnym wątku. Samo zatwierdzenie dostępu zdalnego nie włącza tej opcji.
- Na zablokowanym Macu `desktop_session_state` pozwala sprawdzić stan.
  [Praca w tle](#locked-use-na-macos) wymaga osobnego **Allow use while locked**.
  Do jednego kliknięcia lub zmiany pola potrzeba świeżego odczytu tego okna.
- Wywołanie dotyczy jednej operacji. Worker odrzuca m.in. pakiety poleceń,
  zmianę sesji, własne ścieżki plików, argumenty uruchamiania programów,
  wymuszone skróty i podwyższanie uprawnień na Windows.
  Na Linuksie `open` również wymaga aktualnego protokołu MCP. Do otwarcia
  aplikacji użyj jej identyfikatora `.desktop` lub dokładnej nazwy.
  Worker odrzuca nazwy prowadzące do programu z `PATH`
  bez pasującego identyfikatora aplikacji.
- Przy potwierdzonym braku wykonania agent może dostać wskazówkę dotyczącą
  np. nieaktywnego okna lub nieaktualnej referencji. Jeśli akcja zlecona przez
  `desktop_background` wymaga pierwszego planu i wolno go użyć, agent pobiera
  `snapshot` tego samego okna na tym samym komputerze, wskazuje nowy `target`
  w `click` lub `fill` i sprawdza wynik. Jeśli typ kontrolki nie jest obsługiwany,
  agent szuka innej kontrolki, która pozwala wykonać tę czynność.
  Jeśli wynik jest niepewny, agent sprawdza stan aplikacji i nie powtarza
  operacji. Przy braku obsługi katalogu [protokół](protocol.md) wymaga
  aktualizacji przed użyciem nowych czynności.

## Zlecenie bota na wskazanym komputerze

Po poleceniu „Mam otwartą grupę w Teams. Znajdź moje zadania na dziś”
bot może sam wybrać jedyny pasujący komputer z gotowym Agent Desktop.
Użytkownik nie musi wybierać dostawcy ani tworzyć projektu. Komputer musi być
online, mieć włączony Agent Desktop i wymagane uprawnienia systemowe.
Bot może działać na innym workerze tego samego gatewaya albo skorzystać
z [bezpośredniego połączenia dwóch instalacji](linked-computers.md#zgoda-na-agent-desktop-dla-bota).

Gateway wymaga [zgody właściciela w prywatnym czacie](bots.md#dostęp-bota-do-pulpitu)
przed pierwszą operacją Desktop. Zgoda jednorazowa dotyczy bieżącej odpowiedzi
bota na wskazanym komputerze. Stała reguła łączy bota z identyfikatorem komputera.
Zmiana nazwy komputera nie przenosi
uprawnienia na inny komputer o tej samej nazwie.

W prywatnym czacie właściciel może wskazać, gdzie agent ma pracować.

- „Sprawdź kalendarz w otwartej aplikacji Teams na moim Macu” lub „Użyj
  karty w Brave, w której jestem już zalogowany” oznacza **Agent Desktop**
  (`use_desktop`), nawet gdy Agent Browser też jest gotowy.
  Bot ma sprawdzić aplikację i okno lub kartę oraz ograniczyć odczyt do tego,
  co potrzebne. Przy niejednoznacznym oknie, braku dostępu lub konieczności
  logowania, weryfikacji albo zapłaty agent powinien zatrzymać ten krok
  i podać przyczynę. Właściciel wykonuje prywatny krok samodzielnie.
- „Sprawdź godziny otwarcia na stronie” można wykonać w osobnej sesji
  **Agent Browser** (`use_browser`). Sama nazwa usługi
  nie upoważnia do przeglądania okien właściciela. Canopy Browser ma własną
  sesję i nie dziedziczy zalogowanych kart z osobistej przeglądarki.
- „Sprawdź status dostawy w aplikacji na moim telefonie” wymaga **Agent Device**
  (`use_device`). Bot wybiera urządzenie z listy `devices` komputera.
  Zgoda na jeden telefon nie obejmuje drugiego.

Wyboru dokonuje model na podstawie polecenia. Wskazanie aplikacji w instrukcji nie izoluje jej od reszty
pulpitu. Agent nie powinien przenosić profilu, ciasteczek ani danych logowania
lub zastępować niedostępnej sesji inną. Logowanie i wypełnianie formularzy
z sejfu bota oraz przejęcie przeglądarki wymagają osobnego wątku Browser.

1. W prywatnym czacie z właścicielem
   `list_workers` pokazuje w `direct_tools` gotowość `desktop`, `browser` i `device`.
   Pole `thread_tools` dotyczy osobnej delegacji. Bot identyfikuje komputer po nazwie
   i systemie. Przy Desktop uwzględnia ostatni zatwierdzony komputer w prywatnym czacie.
   Jeśli wybór jest niejasny, powinien zapytać właściciela.
2. Do pracy w osobistej przeglądarce lub otwartej aplikacji bez plików projektu
   bot używa [`use_desktop`](bots.md#dostęp-bota-do-pulpitu). Podaje `worker_id`,
   `operation` i dane potrzebne do jednej czynności. Nie potrzebuje projektu,
   katalogu roboczego ani dostawcy modelu na komputerze docelowym.
   `snapshot` odczytuje elementy aplikacji wskazanej przez `app`,
   a `screenshot` zwraca jej obraz. Opcjonalne `window_id` wskazuje okno.
   `click`, `type` i `fill` wymagają `target` z odczytu elementów, bez
   `app` i `window_id`. `value` podaje tekst do wpisania lub klawisz dla
   `press` w wybranej aplikacji, np. PageDown. `open` i `close` dotyczą
   całej aplikacji. Przez `catalog` i `mcp` bot ma dostęp do tych samych
   [operacji zdalnych](#operacje-zdalne-agent-desktop) co agent w wątku.
   Wynik wraca do modelu bota w tej samej turze.
3. `use_browser` rozpoczyna pracę od `open` z adresem HTTP lub HTTPS w `target`,
   bez danych logowania. `snapshot` podaje tekst i identyfikatory elementów,
   `screenshot` zwraca obraz. Bot kopiuje identyfikator z ostatniego odczytu
   do `target` dla `click`, `type` i `fill`. Klawisz dla `press` lub tekst do
   wpisania podaje w `value`. Na starszym workerze bez obsługi sesji bota
   nadal można zlecić pracę w osobnym wątku, jeśli właściciel na to pozwala.
4. `use_device` wymaga `worker_id`, `platform` i `device_id` przy każdej czynności.
   Telefon lub uruchomione urządzenie wirtualne musi być udostępnione do pracy
   poza projektami. Telefon fizyczny wymaga dodatkowo jawnego wyboru w udostępnianiu.
   Bot wskazuje zainstalowaną aplikację przez `app` dla `open` lub `close`.
   Do `click` i `fill` kopiuje pełny identyfikator z ostatniego `snapshot`.
   Gateway dodaje do identyfikatora znak `@` oraz numer odczytu, jeśli narzędzie
   go podaje (np. `@e28~s4`). `type` wpisuje tekst w aktywne pole. `press` obsługuje Enter, Return, Back i Home.
   Po zakończeniu odpowiedzi worker zwalnia rezerwację.
5. Przy osobnym [`start_thread`](bots.md#wątki) bot dopasowuje `id` workera
   do `workerId` workspace’u z `list_projects`. Przekazuje razem `worker_id`
   i `required_agent_tool` (np. `desktop`), a także projekt, workspace,
   dostępną tam instancję dostawcy i polecenie sprawdzenia aplikacji.
   Gateway sprawdza miejsce i dostęp przed ewentualną zgodą i ponownie przy
   wykonaniu. Odrzuca inne położenie workspace’u i połączenie z `pool_id`.
   Gdy brakuje dostępu, bot powinien podać przyczynę i zachować wybór komputera.
6. Po uruchomieniu wątku obowiązują zwykłe granty workera i uprawnienia tury wątku.
   Bot dostaje potwierdzenie przyjęcia, a po zakończeniu pracy osobny raport.
   Dopiero na jego podstawie może opisać wynik użytkownikowi.

Dla `required_agent_tool="browser"` bot wybiera bezpośrednio połączonego
workera z obsługą `browser_only_v3`, instancję Codexa i konkretny model.
Prywatną kartę przejęcia może wystawić tylko [taka delegacja](bots.md#przejęcie-przeglądarki-wątku).

Po przyznaniu dostępu do loginu bot odczytuje `list_vault_grants` i podaje
`vault_grant_id` przy `start_thread`. Pierwszy krok to otwarcie strony logowania
HTTPS w świeżej przeglądarce. Po sprawdzeniu strony `agent_browser_vault_sign_in`
obsługuje jednoznaczny formularz POST w tej samej witrynie (schemat, host i port).
Worker maskuje oba pola i ogranicza późniejsze akcje jak po zwrocie sterowania.
W razie niepewnego wyniku, CAPTCHA lub dodatkowego uwierzytelnienia sterowanie
przejmuje właściciel. Bot nie ponawia logowania w ciemno.

Przy następnym poleceniu bot wysyła wiadomość do `browser_thread_id` i zaczyna
od sprawdzenia aktualnej strony. Wskazanie wątku nie gwarantuje ważności sesji
witryny. Ponowne użycie zależy od działającej przeglądarki, ważnej sesji i zgody.
Jeżeli Canopy wskaże możliwość odzyskania logowania po utracie przeglądarki,
restarcie workera lub powrocie do pierwotnego formularza, agent może raz wywołać
`agent_browser_vault_restore` z tym samym identyfikatorem dostępu i pierwotnym
adresem HTTPS bez parametrów ani fragmentu. Worker sprawdza zapisany skrót
powiązania, otwiera czystą przeglądarkę i ponownie stosuje kontrole logowania.
Agent sprawdza nowy stan bez powtarzania wcześniejszych czynności. Przy niepewnym
wyniku lub braku takiej możliwości prosi właściciela o przejęcie przeglądarki.

Dla samego profilu dostawy (`shipping`) lub danych do faktury (`billing`) bot
podaje identyfikator dostępu jako `vault_grant_id` i otwiera formularz w świeżej
przeglądarce. Jeżeli zadanie właściciela wymaga również logowania, bot podaje
dodatkowy `vault_profile_id` dla tej samej witryny i workera. Agent może wtedy
przejść do formularza również w chronionej sesji po zalogowaniu.

`agent_browser_vault_fill` przyjmuje wyłącznie identyfikator dostępu `profile`.
Worker wpisuje udostępnione wartości w puste, widoczne pola jednego natywnego
formularza HTTPS z metodą POST i celem w tej samej witrynie. Rozpoznaje pola po
`autocomplete` z oznaczeniem `shipping` lub `billing`, np. `shipping address-line1`
i `billing organization`. Identyfikator podatkowy wymaga nazwy `tax_id` i
jednoznacznego rodzaju formularza. Mieszane sekcje, niejednoznaczne pola,
dane kart i płatności wykluczają automatyczne wypełnienie.

Worker maskuje wartości i nie wysyła formularza. Agent od razu prosi właściciela
o przejęcie przeglądarki, sprawdzenie danych i wysłanie lub wyczyszczenie formularza.
Do czasu interakcji właściciela worker wstrzymuje skrypty strony i blokuje
przechwytywane żądania sieciowe. Odczyty i akcje agenta wymagają jawnego zwrotu
sterowania. Oczekującego formularza nie można ominąć przez odzyskanie logowania.
Zwrot sterowania nie potwierdza zamówienia ani płatności.
Po zwrocie agent może [kontynuować pracę w tej samej witrynie](#przejęcie-przeglądarki-przez-właściciela).
Dostęp do pozostałych narzędzi w zwykłych wątkach projektowych zależy od ich uprawnień.

`ready` oznacza gotowe narzędzie z grantem. Dla Device stan `discovery`
pozwala wyszukać i zarezerwować cel. Przydział wątku wskazuje komputer,
a wybór urządzenia nadal podlega [zasadom rezerwacji](#urządzenia-innego-workera).
`disabled` oznacza wyłączony dostęp, `offline` brak połączenia, a `needs_setup`
brak gotowości. `no_workspace` i `read_only` wskazują odpowiednio brak
dostępnego workspace’u i ograniczenie uprawnień wątków bota.
Wynik pomija ścieżki narzędzi, logi, szczegóły diagnostyczne i listę urządzeń.
Tura bez uprawnień właściciela nie dostaje pola `agent_tools` i nie może
użyć tej pary argumentów do sprawdzania dostępu. Wtedy `list_workers` zwraca
`automation_blocked: "owner_permissions_required"`. Przy wyłączonym module Threads
w prywatnym czacie stan Desktop pozostaje dostępny, a Browser i Device
mają stan `threads_unavailable`. Bez prawa do bezpośredniego Desktop
i bez modułu Threads obowiązuje `automation_blocked: "threads_unavailable"`.

## Locked use na macOS

Narzędzie MCP `desktop_background` pozwala agentowi pracować na otwartych
oknach przez macOS Accessibility, o ile system i aplikacja nadal udostępniają
elementy okna. Mac pozostaje zablokowany. Właściciel może wrócić przez zwykłe
logowanie. Canopy nie instaluje wtyczki logowania ani nie tworzy monitora.
Uśpienie systemu wstrzymuje pracę. Wylogowanie, przełączenie konta i start
po restarcie z FileVault pozostają poza zakresem.

Jeśli zadanie można wykonać w osobnej sesji internetowej, agent powinien od początku
korzystać z [Agent Browser](#praca-przeglądarki-podczas-blokady-maca). Do pracy
w konkretnej aplikacji lub istniejącej karcie właściciela służy Agent Desktop.

### Jak używać

1. W **Settings → Agent tools → Worker access** rozwiń **Agent Desktop**.
   Przy wybranym Macu włącz dostęp do Agent Desktop i **Allow use while locked**.
   Drugi przełącznik jest domyślnie wyłączony. Pojawia się tylko przy workerach
   obsługujących tę funkcję. Włączenie wymaga połączenia z Makiem.
   Ustawienie jest niezależne od **Allow physical input** i nie włącza się
   przy zbiorczym nadaniu dostępu do Agent Desktop.
2. Sprawdź gotowość Agent Desktop na Macu. Obowiązują zwykłe wymagania
   Accessibility i Screen Recording. Otwórz okno aplikacji i podaj agentowi
   jej dokładną nazwę. Przykładowe polecenie brzmi
   „W TextEdit wpisz tytuł do już otwartego pustego dokumentu i sprawdź wynik”.
3. W lokalnym wątku w trybach `ASK` i `ACCEPT_EDITS` Canopy pyta właściciela o każdą operację.
   **Allow once** zatwierdza tylko opisaną czynność. **Deny** ją odrzuca.
   W trybach `FULL_AUTO` i `FULL_ACCESS` agent działa bez pytania już od pierwszej
   operacji. `READ_ONLY` blokuje wszystkie operacje. Przy dostępie zdalnym
   obowiązuje dodatkowo [zgoda na komputer](#agent-desktop-na-innym-komputerze)
   dla wątku lub [zgoda dla bota](bots.md#dostęp-bota-do-pulpitu).
4. Podczas operacji przy blokadzie lokalny wątek pokazuje **Working while locked**.
   Ten status dotyczy bieżącej pracy i nie trafia do historii. Po powrocie
   możesz odblokować Maca jak zwykle. Przy zmianie stanu sesji
   agent musi odczytać okno ponownie. Nie trzeba zaczynać nowej rozmowy.
   Zmiana treści okna przez agenta będzie widoczna po powrocie. Sama aplikacja
   może otworzyć nowe okno lub zmienić fokus.

Możesz wyłączyć **Allow use while locked**, nawet gdy Mac jest offline.
Zachowasz dostęp do Agent Desktop po odblokowaniu. Wyłączenie głównego
dostępu do Agent Desktop usuwa też zgodę na pracę przy blokadzie.
Obie zmiany unieważniają oczekujące prośby dotyczące pracy przy blokadzie
i blokują kolejne takie operacje. Nie cofają już wysłanej czynności.

### Operacje i granice dostępu

Przy blokadzie worker lokalnego wątku przed pytaniem o zgodę zmienia `desktop_list_windows`
z samą nazwą `app` na `desktop_background` z akcją `windows`. Podobnie
`desktop_snapshot` z samymi `app` i `window_id` typu `w-123` przechodzi
na akcję `snapshot`. Zgoda dotyczy faktycznej operacji przy blokadzie na tym Macu.
Worker ponownie sprawdza sesję i ważność zgody tuż przed wysłaniem polecenia.
Domyślna aplikacja, dodatkowe argumenty, zrzuty ekranu i operacje wejścia nie
kwalifikują się do tego przełączenia. Agent wywołuje `click` lub `set_value`
osobno, z aktualną referencją, przez `desktop_background`. Odmowa kończy próbę.

| `action` | Wymagane argumenty poza `action` | Działanie |
|---|---|---|
| `windows` | `app` | Zwraca identyfikatory i tytuły dostępnych okien tej aplikacji. |
| `snapshot` | `app`, `window_id` | Odczytuje drzewo dostępności okna z referencjami elementów. |
| `click` | `app`, `window_id`, `ref_id` | Wywołuje akcję dostępności elementu. |
| `set_value` | `app`, `window_id`, `ref_id`, `value` | Ustawia wartość kontrolki, jeśli aplikacja to obsługuje. |

Worker wymaga jednej działającej aplikacji o dokładnej nazwie i zwykłych
oknach. Agent Desktop może też zwrócić aplikacje, których nazwa zawiera podany
tekst. Worker pomija takie częściowe dopasowania. Jeśli lista jest niepełna
lub kilka aplikacji ma tę samą dokładną nazwę, worker zgłasza przyczynę
i nie pobiera okien. Sprawdza identyfikator pakietu, PID, instancję procesu, okno i źródło
referencji z ostatniego odczytu. Do kolejnej akcji potrzeba nowego odczytu.
Wykluczone są m.in. okno logowania, ustawienia systemu, systemowe aplikacje
do zarządzania hasłami, Terminal i Canopy Desktop. Nie używaj tego trybu
do wprowadzania sekretów ani zatwierdzania próśb systemowych.

Na zablokowanym Macu CoreGraphics może nadal widzieć okno, choć
Accessibility zwraca jedynie obiekt aplikacji (`AXApplication`) w miejscu
okna (`AXWindow`). Sam numer okna z CoreGraphics nie wystarcza do sterowania.
Jeśli Agent Desktop widzi okna wskazanego procesu i żadnego nie oznacza jako
dostępne, worker zwraca `error.kind = locked_window_unavailable` bez tytułów okien.
Kolejna próba odczytu wymaga odrębnej autoryzacji.

Pusta lista (`empty_window_list`), brak zgodności procesu
(`window_owner_mismatch`), blokada zgłoszona przez Agent Desktop
(`screen_locked`) i odmowa dostępu (`access_denied`) mają odrębne komunikaty.
Worker nie ponawia tych operacji. Po odmowie dostępu agent przerywa operację.
Jeśli blokada uniemożliwia dostęp do wymaganego okna lub wykonanie danej
czynności, agent może zaczekać przez `desktop_session_state` z `wait_ms=30000`.
W zweryfikowanej, dostępnej karcie lub oknie może w tym czasie wykonywać
inne dozwolone operacje w tle. Po odblokowaniu sprawdza okno i wynik
ostatniej czynności.
W zadaniach wymagających pracy przez cały czas blokady warto używać API usługi
lub osobnej sesji Agent Browser w tle, jeśli zadanie dopuszcza tę metodę.
Sesja przeglądarki ma własne logowanie.

Również w wątku z włączonym wejściem fizycznym worker uruchamia te operacje
bez `--headed`. Narzędzie nie wykonuje zrzutów, nie wysyła klawiszy ani kliknięć
po współrzędnych i nie uruchamia mini Preview. Przy odmowie dostępu lub braku
drzewa agent powinien przerwać operację i zgłosić ograniczenie. Po każdej zmianie
powinien sprawdzić wynik. Worker nie ponawia odczytu drzewa, kliknięcia ani
edycji pola i nie przechodzi na sterowanie fizyczne. [Autoryzacja w protokole](protocol.md#dostęp-do-aplikacji-w-tle-na-macos)

### Wykrywanie blokady

Worker odczytuje stan własnej sesji przez `CGSessionCopyCurrentDictionary`.
Dla `desktop_background` sprawdza go przed prośbą o dostęp oraz ponownie
przed wysłaniem operacji do aplikacji. Flaga `CGSSessionScreenIsLocked` jest
nieudokumentowaną wskazówką diagnostyczną. Przy zgłoszonej blokadzie
(`locked`) albo braku sesji konsoli (`off_console`) worker odmawia wysłania
zwykłych akcji MCP, w tym całej nowej paczki `desktop_batch`. Można sprawdzić stan,
wyłączyć kursor i zakończyć sesję. `desktop_background` wymaga stanu `locked`
lub `on_console` i autoryzacji przez gateway. Odmowa zwykłej akcji przed wysłaniem ma kod
`SESSION_UNAVAILABLE` i oznaczenie `not_delivered`. Kontrola nie cofa operacji
już przekazanej do Agent Desktop ani nie przerywa trwającej paczki.

Narzędzie `desktop_session_state` odczytuje stan od razu. Opcjonalne
`wait_ms` (0–30 000) pozwala poczekać na ręczne odblokowanie. W trakcie
oczekiwania worker sprawdza blokadę co 500 ms lub po krótszym czasie pozostałym do limitu. Zwraca bieżący stan
także po upływie limitu. Anulowanie kończy oczekiwanie. `on_console` oznacza
aktywną konsolę bez sygnału blokady. Nie potwierdza uwierzytelnienia. Przy
`unknown` worker odmawia pracy w tle, a dostęp zwykłych operacji pozostawia
systemowi i Agent Desktop.
Żaden z tych wyników nie nadaje uprawnień. Worker nie przechowuje akcji do
ponowienia. Po powrocie użytkownika agent powinien pobrać świeży snapshot.
Każde kolejne wywołanie wymaga autoryzacji gatewaya.

### Próba na zablokowanym Macu

Na Macu z Xcode Command Line Tools, przypiętym `agent-desktop` w `PATH`
i wymaganymi uprawnieniami uruchom z katalogu repozytorium

```sh
CANOPY_LIVE=1 CANOPY_LIVE_LOCKED_MAC=1 bun test ./apps/worker/src/agent-tools/desktop-background.live.test.ts
```

Po otwarciu okna CanopyBackgroundProbe zablokuj Maca w ciągu minuty.
Nie naciskaj przycisku w oknie. Wróć po około 30 sekundach. Próba używa
własnej aplikacji AppKit i zastępuje decyzję gatewaya zgodą testową.
Sprawdza obecność okna na liście, odczyt drzewa i dostarczenie kliknięcia potwierdzone przez aplikację
przy utrzymanej blokadzie. Tryby uprawnień sprawdzają testy integracyjne gatewaya.
Wynik dla okna testowego nie przesądza o dostępności innych aplikacji.

### Praca przeglądarki podczas blokady Maca

W zwykłej turze worker sprawdza stan sesji Maca przy rozpoczęciu pracy
z przeglądarką. Jeśli Mac jest zablokowany, nowa sesja startuje w trybie
`headless`, także gdy blokada nastąpiła po pobraniu listy narzędzi.
Odblokowanie nie przełącza działającej przeglądarki. Ustawienia właściciela
pozostają bez zmian. Agent korzysta z osobnej sesji wątku i jej Browser Preview.
Nie przejmuje kart, profilu ani logowania z osobistej przeglądarki. Dostęp do Agent Browser
wymaga własnej zgody. Ustawienie **Allow use while locked** dotyczy Agent Desktop.

Gdy odczyt stanu istniejącej przeglądarki zawiedzie, worker zatrzymuje próbę
przed uruchomieniem Chrome. Właściciel może dokończyć logowanie na zaufanym
workerze przez przejęcie przeglądarki. Agent czeka na zwrot kontroli, następnie odczytuje aktualny stan strony
i sprawdza konto oraz cel. Przy braku dostępu do konkretnej karty na pulpicie
agent może kontynuować niezależne kroki i zaczekać na odblokowanie.
Blokada nie zastępuje zgody na czynność. Mac musi pozostać aktywny.

W zwykłej sesji MCP tuż przed wysłaniem `agent_browser_click` lub
`agent_browser_press` na zablokowanym Macu worker zapisuje pusty znacznik
dla sesji w swoim prywatnym katalogu. Jeśli utraci połączenie, nie otrzyma
odpowiedzi narzędzia lub napotka błąd o niepewnym skutku, wstrzymuje kolejne
zmiany także po restarcie. Jednoznaczny błąd wyszukiwania wskazanego elementu
pozwala pobrać świeże referencje i kontynuować.
Można sprawdzić bieżącą stronę przez `agent_browser_snapshot`.
Właściciel sprawdza wynik i zwraca sterowanie przez Browser Preview.
Dla prywatnych formularzy nadal obowiązują osobne ograniczenia po przejęciu.
Odpowiedź narzędzia potwierdza zakończenie wywołania. Skutek na stronie wymaga
oddzielnej weryfikacji. Worker nie ponawia kliknięcia po utracie odpowiedzi.

#### Próba z lokalnym formularzem

Scenariusz integracyjny uruchamia osobny gateway SQLite, testową turę ze
sterowanym programowo workerem oraz produkcyjny most `automationMcp`.
Przy rzeczywistej blokadzie konto testowe żąda widocznego okna Chrome.
Test sprawdza tryb wybrany przez workera i nagłówek HTTP z przeglądarki.

Do próby z przeglądarką przygotuj Agent Browser w wersji przypiętej przez workera
oraz Chrome for Testing. Ustaw `CANOPY_LIVE_BROWSER` na bezwzględną ścieżkę do
pliku wykonywalnego Agent Browser, `CANOPY_LIVE_CHROME_DIR` na katalog wydania
`chrome-<wersja>`, a `AGENT_BROWSER_EXECUTABLE_PATH` na plik wykonywalny Chrome
w tym katalogu. Test wymaga zaufanych plików wykonywalnych, krótkiej ścieżki
`TMPDIR` dla gniazd systemowych oraz katalogu roboczego bez `agent-browser.json`.
Używa osobnego katalogu domowego i oddzielnych gniazd. Katalog programu Chrome
jest udostępniony na potrzeby sprawdzania dostępności bez sieci.

```sh
CANOPY_LIVE=1 CANOPY_LIVE_BACKGROUND=1 CANOPY_LIVE_LOCKED_MAC=1 \
  bun test ./tests/integration/locked-background.live.test.ts
```

Zablokuj ekran w ciągu dwóch minut i pozostaw komputer aktywny. Próba nie zmienia
ustawień zasilania ani blokady. Sprawdza stan sesji przed działaniami, po nich i co
100 ms w trakcie próby. Bez `CANOPY_LIVE_LOCKED_MAC=1` scenariusz działa również
na innych systemach i pomija kontrolę blokady. Opcjonalna flaga
`CANOPY_LIVE_SIMULATE_MAC_LOCK=1` podstawia stan zablokowanego Maca w teście
na innym systemie. Przy `CANOPY_LIVE_LOCKED_MAC=1` zawsze działa natywny odczyt.

Po zapisie formularza test zamyka sesję i odczytuje wynik w nowej przeglądarce.
Sprawdza, czy agent wykonał jedno kliknięcie, a serwer odebrał jedno żądanie POST.
Następnie odbiera dostęp do Agent Browser i sprawdza, czy gateway odrzucił
kolejną próbę nawigacji. Test nie korzysta z zewnętrznych kont.

### Dalsze prace

- Zweryfikować działanie na obu architekturach i obsługiwanych wersjach macOS,
  w tym blokadę, powrót użytkownika, wygaszenie wyświetlacza i zmianę konta.
  Samodzielne polecenia CLI i ręczny Preview zachowują dotychczasowe zasady.
  Osobnej weryfikacji wymagają wygaszanie istniejących strumieni ScreenCaptureKit
  i odrzucanie gestów rozpoczętych przed blokadą.
- Dla aplikacji wymagających aktywnego pulpitu ocenić możliwość integracji
  z [rozszerzeniami autoryzacji Apple](https://developer.apple.com/documentation/security/extending-authorization-services-with-plug-ins).
  Warunkiem takiego rozszerzenia jest ochrona wszystkich ekranów i lokalnego
  wejścia bez hasła w Canopy, również w razie awarii, utraty łącza, cofnięcia
  zgody, zmiany monitorów, aktualizacji i odinstalowania. Zwykłe logowanie musi
  działać niezależnie od Canopy.

## Sterowanie oknem administratora na Windows

Wymagany jest aktywny pulpit Windows z działającym workerem podpisanej aplikacji
Canopy Desktop i włączonym Agent Desktop. Zwykłe sterowanie zachowuje dotychczasowe
ustawienia. Odmowa `POLICY_DENIED` przy wyłączonym **Allow physical input** sama
w sobie nie oznacza, że aplikacja wymaga uprawnień administratora. Gdy Windows
blokuje wejście do podniesionego okna (`PERM_DENIED` z UIPI), narzędzie wskazuje
agentowi, jak poprosić o dostęp. Żadna akcja nie ponawia się automatycznie.

1. Użytkownik otwiera aplikację jako administrator i w razie potrzeby loguje się
   w niej. Agent wybiera widoczne okno z `desktop_list_windows` i podaje jego
   `window_id` w `desktop_request_elevated_input`. Lokalny proces odczytuje nazwę
   pliku wykonywalnego, PID i czas utworzenia procesu. Agent nie podaje tych danych.
2. Gateway sprawdza aktualny grant, wątek, turę i połączenie. W trybie
   `READ_ONLY` odrzuca prośbę. W `FULL_AUTO` i `FULL_ACCESS` Canopy zezwala
   na połączenie bez pytania. W `ASK` i `ACCEPT_EDITS` pyta właściciela,
   jeśli nie ma ważnej zgody na turę lub wątek. Agent nadrzędny i bot nie mogą
   odpowiedzieć za właściciela. Sterowanie obejmuje współdzieloną mysz i klawiaturę
   również przy wyłączonym domyślnym sterowaniu fizycznym.
   - **Allow once** dotyczy jednej prośby o dostęp do podanego okna. **Deny** ją odrzuca.
   - **Allow for this turn** zatwierdza też kolejne prośby dla wszystkich aplikacji
     na tym komputerze do końca bieżącej tury.
   - **Always allow in this thread** rozszerza ten sam wybór na kolejne tury tego
     wątku. Zgody nie dziedziczą inne wątki, w tym wątki boczne i forki.
3. Gdy gateway zezwoli na połączenie, Windows obsługuje podniesienie uprawnień procesu
   **Canopy Desktop Input**. Monit UAC wymaga lokalnej decyzji użytkownika.
   Agent nie obsługuje chronionego pulpitu. Odrzucenie kończy próbę.
4. Użytkownik pozostawia zatwierdzone okno na pierwszym planie. Agent używa
   `desktop_screenshot` do obserwacji, `desktop_elevated_click` do pojedynczego,
   podwójnego lub prawego kliknięcia (piksele fizyczne od lewego górnego rogu okna)
   i `desktop_elevated_press` do klawiszy i skrótów, np. `ctrl+o`, `down`, `enter`.
   Przy **Allow once** obowiązują zwykłe pytania o akcje w trybach `ASK` i
   `ACCEPT_EDITS`. Przy zgodzie na turę lub wątek Canopy nie pyta ponownie
   o kliknięcia i skróty klawiaturowe w zatwierdzonym oknie. Zasady dla
   pozostałych narzędzi pozostają bez zmian.
   Każde następne okno, także nowy dialog, wymaga nowego wywołania. Gateway
   ponownie sprawdza tryb i zakres zgody. Automatyczne decyzje trafiają do historii.
   Po zmianie trybu na `ASK` lub `ACCEPT_EDITS` kolejne akcje wymagają zgody,
   chyba że właściciel zatwierdził wcześniej dostęp na czas tury lub wątku.
5. Użytkownik może wybrać **Stop** na pulpicie workera lub zatrzymać turę.
   Agent kończy dostęp przez `desktop_end_elevated_input`. Dostęp do okna wygasa
   po pięciu minutach od decyzji lub wcześniej z końcem tury albo połączenia.
   **Stop** zachowuje zapamiętane zgody. Aby je unieważnić dla wszystkich wątków
   na tym komputerze, wyłącz Agent Desktop na workerze. Ponowne włączenie
   narzędzia ich nie przywraca.

Gateway zapisuje w ustawieniach wątku odwołanie do odpowiedzi właściciela,
identyfikator workera i rewizję jego grantu. Robi to po ponownym sprawdzeniu
aktywnej tury. Przy kolejnych prośbach sprawdza oryginalną decyzję, jej zakres,
właściciela, wątek i grant. Po ponownym połączeniu nadal może zastosować zgodę
w tym zakresie. Nigdy nie odtwarza poprzedniego połączenia z oknem.

**Ryzyko.** Działania wewnątrz aplikacji mogą mieć skutki administracyjne.
Windows dostarcza `SendInput` do wspólnego strumienia zdarzeń. Proces sprawdza
aktywny pulpit, tożsamość okna i procesu, fokus oraz odbiorcę kliknięcia.
Zmiana fokusu w trakcie dostarczania zdarzeń lub globalny skrót nadal mogą
wpłynąć na inne aplikacje. W trakcie sterowania nie używaj myszy ani klawiatury.
Jeśli system odmawia identyfikacji procesu albo przycisk **Stop** jest zasłonięty,
sterowanie nie jest dostępne.

## Wspólny bridge MCP na workerze

Worker udostępnia narzędzia automatyzacji wątkom Claude, Codexa, Groka i Antigravity.

1. Gateway przekazuje do `ThreadSpec` wyłącznie nazwy gotowych narzędzi.
2. Worker rozwiązuje przypiętą binarkę i przekazuje harnessowi prywatny endpoint
   Streamable HTTP na loopbackie z losowym bearerem osobno dla każdego serwera.
3. Przy pierwszej inicjalizacji lub pobraniu katalogu przez harness worker
   uruchamia serwer MCP narzędzia przez stdio.
4. Przy każdym wywołaniu narzędzia bridge kieruje autoryzację do gatewaya,
   a dopiero potem przekazuje wywołanie przez stdio.

Po pobraniu katalogu klient MCP może wysłać `notifications/roots/list_changed`.
Most potwierdza to powiadomienie odpowiedzią HTTP 202 bez treści. Katalogi
klienta nie zmieniają zakresu sesji ani uprawnień wątku. Odrzucenie powiadomienia
przez most powodowało rozłączenie klienta [Antigravity](antigravity-adapter.md#sesje-i-narzędzia).

Browser i Desktop używają procesów stdio tylko do komunikacji z narzędziami.
Po samej inicjalizacji lub pobraniu katalogu worker zamyka taki proces po 5 s
bezczynności. Po wywołaniu narzędzia czeka 30 s, aby kolejne akcje mogły
korzystać z tego samego procesu. W Codexie worker od razu zwalnia bezczynne
procesy po zakończeniu ostatniej aktywnej tury, zamknięciu bezczynnej sesji
lub zakończeniu pracy app-servera.
Worker nie przerywa operacji w toku. Te zasady obejmują też osobny proces
Desktop do akcji w tle na macOS.

Prywatny endpoint i pobrany katalog pozostają dostępne do zamknięcia bridge’a.
Ponowny odczyt katalogu nie uruchamia procesu. Gdy zatwierdzona akcja wymaga
stdio, worker czeka na zakończenie poprzedniego procesu i uruchamia nowy dla
tej samej sesji wątku. Równoległe wywołania tego samego trybu współdzielą
ten start. Zamknięcie samego procesu MCP nie zamyka kart przeglądarki,
nie kończy sesji Desktop i nie zmienia rezerwacji Device.

Przy akcjach Browser i wywołaniach Desktop z włączonym **Allow physical input**
worker sprawdza, czy nadal trwa ta sama tura i działa to samo połączenie z gatewayem.
Sprawdza to po uruchomieniu procesu, przed przygotowaniem sesji natywnej
i ponownie tuż przed wysłaniem akcji przez stdio. Gdy zgoda wygasła, worker
zwraca błąd bez wysłania akcji, nawet jeśli połączenie HTTP z harnessu nadal działa.
Operacje `desktop_background` zachowują własną kontrolę zgody dla wybranej
aplikacji i stanu blokady.

Sesja MCP jest wyprowadzana z `threadId` i pozostaje prywatna dla tego wątku.
Wszystkie trzy descriptory niosą ten sam workerowy zakres `scope` (narzędzie
i znormalizowana sesja wątku), niezależny od env procesu. Wspólna polityka
bridge'a sprawdza `session` przed autoryzacją każdego wywołania, odrzuca obcą
sesję i podaje agentowi jednakową instrukcję, by pominął ten argument. Katalog
ogranicza pole `session` do sesji wątku tylko tam, gdzie upstream je obsługuje.
Zamknięcie sesji harnessu lub zmiana katalogu narzędzi zamyka bridge. Dla
`agent-browser` i `agent-desktop` worker przekazuje sesję jako `--session`.
Browser MCP nie przekazuje jednak tej wartości swoim kolejnym child calls, więc
worker dodaje także opcjonalne `AGENT_BROWSER_SESSION` w descriptor env.
Desktop przekazuje startupowe `--session` przez `forwarded_globals` i nie wymaga
dodatkowego env. Worker uruchamia MCP Desktop z `--headed` wyłącznie wtedy, gdy
właściciel zezwala na fizyczne sterowanie. W lokalnym wątku to ustawienie
przekazuje `ThreadSpec`, a przy dostępie zdalnym ustala je gateway celu.
Bez tej zgody kliknięcie po współrzędnych ekranu jest zablokowane.

Na macOS nawet przy włączonym **Allow physical input** worker zaczyna w tle
pojedyncze akcje na kwalifikowanej referencji `@snapshot_id:eN`. Dotyczy to
kliknięcia, rozwijania i zwijania listy, wyboru opcji, zmiany zaznaczenia,
edycji, ustawienia fokusu kontrolki i przewijania. Gdy Agent Desktop potwierdzi
brak wysłania akcji (`not_delivered`) i bezpieczne ponowienie (`retry: safe`),
worker może raz wysłać tę samą operację z `--headed`. Rozpoznaje trzy przypadki.

- `POLICY_DENIED` z `foreground_effect: true`, np. otwarcie menu.
- `POLICY_DENIED` przy `click` lub `type`, gdy jedyną przeszkodą jest brak akcji
  dostępności (`supported_action`). Kontrolka musi przejść pozostałe kontrole,
  w tym widoczności i aktywności, a także stabilności dla kliknięcia lub
  możliwości edycji dla pisania. Obie odmowy `POLICY_DENIED` wymagają od adaptera
  zgody na ponowienie po zmianie trybu bez nowego odczytu.
- `ACTION_NOT_SUPPORTED` wyłącznie dla `scroll` z `scroll_advertised_but_inert`.
  Adapter potwierdza, że pasek przewijania nie wykonał operacji. Dla tego błędu
  nie zwraca pola `recovery`. Druga próba używa kółka myszy.

Worker zachowuje sesję, argumenty i autoryzację, ponownie sprawdza aktywność
tury, połączenie z gatewayem i stan konsoli Maca. Częściowe wykonanie, niepewny
wynik, timeout lub brak wymaganych danych wykluczają ponowienie.

`desktop_background` zawsze pozostaje w tle i zużywa referencję. Gdy użytkownik
wymaga pracy wyłącznie w tle, agent nie przechodzi na pierwszy plan. W pozostałych
przypadkach po potwierdzonej odmowie kliknięcia lub zmiany wartości na odblokowanym
Macu z włączonym **Allow physical input** worker wskazuje na początku odpowiedzi
`desktop_snapshot` tego samego okna i osobno autoryzowane `desktop_click` lub
`desktop_set_value`. Agent ponownie identyfikuje kontrolkę i używa nowej referencji.
Przy blokadzie czeka na odblokowanie, jeśli wymaga tego dana akcja. Odmowa
właściciela kończy próbę.

Każda kolejna taka akcja znów zaczyna się w tle. Okno może pozostać na wierzchu,
a wskaźnik w miejscu kliknięcia. Worker nie wymusza zmiany aktywnego okna,
która mogłaby zamknąć otwarte menu. Agent powinien sprawdzić wynik w nowym
odczycie tego samego okna. Sam tekst w polu wyszukiwania nie potwierdza wyboru.
Paczki i jawne operacje fizyczne zachowują tryb wynikający z ustawień właściciela.
Wybór `window_id` przy snapshocie wskazuje źródło referencji. Kliknięcie po
współrzędnych ekranu trafia w okno widoczne w tym miejscu. Agent nie może ustawić
`--headed` w argumencie pojedynczego wywołania. Ręczne sterowanie w Preview jest
niezależne od ustawienia dostępnego agentowi. MCP Desktop nie obsługuje pola `session`
w zwykłych wywołaniach, więc bridge nie dodaje go do argumentów upstream.
Przypina jednak `session`
każdego wpisu w `desktop_batch.commands_json` i `id` operacji `session end`,
także w batch. Nie udostępnia `session start`, które zawsze tworzy nowe ID,
globalnego `session gc` ani `sandbox exec`, które pomija startupowe flagi
i działa na gościu niewidocznym w Preview hosta. Bezpośrednie wywołania tych
operacji i ich odpowiedniki batch są odrzucane przed autoryzacją.
`agent-device mcp` otrzymuje argument `mcp` i nie dostaje
`--session`; worker przekazuje mu identyfikator w descriptor env jako
`AGENT_DEVICE_SESSION`. Bridge dodatkowo przypina `session` w argumentach każdego
wywołania Browser/Device MCP, w tym w `input` kroków Device `batch`.
Sam domyślny env nie wystarcza: jawna nazwa sesji mogłaby odłączyć automatyzację
od Preview, które zawsze używa sesji wątku.
Device nie udostępnia `test`, także w batch: runner suite tworzy osobne sesje
każdej próby, niezależnie od przypiętego `session`. Zarządzane MCP nie udostępnia
też `replay`: skrypt może wewnętrznie zmienić cel lub uruchomić albo wyłączyć
urządzenie z pominięciem rezerwacji. Kroki skryptu należy wykonywać osobnymi
wywołaniami narzędzi albo przez `batch`; zmiany cyklu życia urządzenia, `close`
i zagnieżdżone batch są w batch odrzucane.
Bridge obsługuje dokładnie te dwa opcjonalne klucze env,
usuwa ich ambient/base wartości i kopiuje tylko wartości z descriptora. Zmienne
sesji dotyczą wyłącznie odpowiedniego procesu. UUID-y wątku pozostają bez zmian.
Inna bezpieczna wartość długości do 64 znaków także pozostaje bez zmian;
niebezpieczna albo dłuższa wartość staje się `canopy-` oraz pierwszymi 32
znakami hex SHA-256 oryginału. Ta sama funkcja normalizacji obowiązuje w panelu
i MCP.

Archiwizacja zamyka bridge MCP i podglądy przed zwolnieniem sesji narzędzi.
Worker blokuje nowe wywołania, czeka na operacje w toku i wykonuje sprzątanie
wyłącznie dla deterministycznej sesji wątku: Browser zamyka przeglądarkę,
Desktop ukrywa kursor i usuwa zapisany wybór jego prezentacji, a Device zamyka sesję i należące do niej
helpery oraz zarządzaną przeglądarkę. Desktop nie dostaje trwałego `session end`,
więc ten sam wątek może ponownie korzystać z automatyzacji po przywróceniu.
Rezerwacja Device jest zwalniana po zamknięciu jego sesji; emulator lub symulator
uruchomiony przez pulę workera jest wtedy wyłączany. Wspólny daemon Device oraz
aplikacje i sesje innych wątków pozostają dostępne.
Po połączeniu worker sprawdza sesje narzędzi dla grupy zamkniętych wątków
i zwalnia zasoby pasujących sesji. Przy kolejnym połączeniu ten sam proces ponawia
sprzątanie wątków, dla których poprzednia próba się nie powiodła.
Historia i artefakty na dysku są zachowane. Sprawdzenia istniejących sesji nie
uruchamiają nieużywanego daemona; brak obsługiwanej binarki albo błąd zamykania
ograniczają możliwość zwolnienia zasobów natywnych. Błąd wykonanej operacji
sprzątania pozostawia trwałe polecenie do ponowienia.

Przywrócenie wątku odblokowuje wywołania, ale nie uruchamia żadnej binarki,
podglądu ani zatrzymanego zadania. Kolejne rzeczywiste wywołanie tworzy potrzebne
zasoby od nowa; sesja przeglądarki nie odtwarza automatycznie zamkniętych kart.

Środowisko procesu narzędzia jest czyszczone przez `toolEnvironment`, a Node
jest dodawany do `PATH`: `CANOPY_*` oraz rozpoznane zmienne sekretów są usuwane,
więc klucze modelu i klucze proxy nie są przekazywane do `agent-browser`,
`agent-desktop` ani `agent-device`. Stderr procesu nie jest przekazywany do
modelu.

Browser MCP jest przypięty do sesji wyprowadzonej z id wątku. Bridge odrzuca
nadpisanie sesji, trybu okna, profilu i parametrów uruchomienia przez agenta.
Po autoryzacji worker ustawia `headed` dla `open` i `doctor`, a dla pozostałych
wywołań dodaje `--headed` z wybraną wartością. Tego samego trybu używają
Preview, logowanie i operacje jednorazowe. Canopy nie otwiera osobistego
profilu Chrome w celu przeniesienia logowania.

Na Linuksie w tle domyślnie działa pełny Chrome na prywatnym ekranie Ozone.
Proces nie dostaje adresu serwera X11 ani Wayland. Bez sesji graficznej
worker używa tego ekranu również po włączeniu **Show Chrome window**.
Własna konfiguracja CLI, ograniczenia domen lub własny wybór platformy
graficznej mogą wyłączyć ekran wirtualny. Wtedy oraz na macOS i Windows
tryb w tle używa Chrome headless. Dla pełnego Chrome worker zachowuje
godzinny limit bezczynności, o ile środowisko nie określa innego.

W izolowanym wątku przeglądarki schemat `agent_browser_open` przekazany
modelowi wymaga `url` i dopuszcza opcjonalne `timeoutMs`. Sesję i tryb okna
ustala worker. Worker i gateway nadal niezależnie weryfikują argumenty.

Strona nadal może rozpoznać automatyzację i wymagać potwierdzenia przez
człowieka. Opis `agent_browser_open` zaleca agentowi pozostawienie karty
otwartej i poproszenie właściciela o weryfikację w interaktywnym Browser
Preview. Po potwierdzeniu agent odczytuje bieżący stan tej samej karty.

Agent Browser wysyła zdarzenia myszy bezpośrednio do strony w sesji wątku,
która ma własne karty i stan logowania. Kliknięcie elementu przez agenta
z użyciem selektora lub referencji zachowuje fokus i położenie wskaźnika
użytkownika. Ręczne sterowanie w Browser Preview przyjmuje także współrzędne.
`close` zamyka wyłącznie sesję bieżącego wątku; `all: true` i `--all` w
`extraArgs` są odrzucane, aby nie zamknąć przeglądarek innych wątków.
Katalog MCP i błędy wywołań wyjaśniają agentowi, że jest to stałe ograniczenie,
którego nie należy obchodzić przez shell/CLI, CDP, inną przeglądarkę ani kolejne
próby nadpisania. Karty współdzielą stan logowania; jeśli zadanie wymaga sesji
różnych użytkowników, agent ma wyjaśnić ograniczenie użytkownikowi.

Sąsiedni MCP na loopbackie nie jest publicznym listenerem workera. Endpoint,
bearer, liczba żądań, czas oczekiwania, katalog narzędzi i rozmiary odpowiedzi
mają limity; narzędzie nie może zmienić komendy ani środowiska procesu.

Żądanie i odpowiedź HTTP MCP mają limit 6 MiB, deadline HTTP wynosi 300 sekund,
połączenie i zwykłe wywołanie procesu stdio mają deadline 60 sekund,
a wywołanie Device — 90 sekund. Zarządzane oczekiwanie na rezerwację używa
własnego limitu do 240 sekund w ramach deadline HTTP. Anulowanie rezerwacji
zwraca wynik od razu; już wysłany start urządzenia ma osobny, skończony deadline,
a worker czeka na jego wynik i sprząta urządzenie po potwierdzeniu tożsamości. Bridge
przekazuje upstreamowe bloki odpowiedzi wraz z ich MIME, zamiast zamieniać je na
lokalny format obrazu. Jeden endpoint przyjmuje najwyżej 32 oczekujące RPC,
a bridge najwyżej 64 aktywne ciała żądań łącznie. Timer deadline i listenery
anulowania są usuwane po zakończeniu żądania.

## Rezerwacje urządzeń i emulatory

Wszystkie harnessy wątków, `RunAgentTool` i Preview korzystają ze wspólnej puli rezerwacji workera. Urządzenie należy wyłącznie do jednego wątku;
różne wątki nie mogą wysyłać na nie równoległych gestów ani przejmować jego celu.
Pula korzysta z lokalnego daemona przez socket i natywnych identyfikatorów AVD
lub symulatora. Odrzuca zdalne adresy daemona oraz identyfikatory dostawców
chmurowych. Niestandardowe pluginy dostawców nie są obsługiwane: format inventory
nie pozwala odróżnić ich urządzeń, jeśli podszywają się pod natywny identyfikator.

- `acquire_device` czeka na wolny cel: domyślnie 60 sekund, maksymalnie
  240 sekund (`timeoutMs`). Można podać `platform` i nazwę lub ID w `device`.
  Anulowanie wywołania, zamknięcie bridge'a albo archiwizacja przerywa oczekiwanie.
- Domyślne `boot: true` pozwala uruchomić kolejny już skonfigurowany Android AVD
  albo symulator iOS, gdy pasujące uruchomione urządzenia są zajęte. Worker
  uruchamia najwyżej dwa własne urządzenia wirtualne równocześnie. Nie tworzy
  obrazów, nie instaluje SDK i nie klonuje urządzeń. `boot: false` tylko rezerwuje
  już uruchomiony cel. Brak konfiguracji lub wymaganych SDK jest błędem.
- Kolejne operacje używają rezerwacji bez konieczności powtarzania selektora.
  Jawny inny cel jest błędem; trzeba najpierw zwolnić bieżący.
  `batch` przypina wszystkie kroki do tego samego urządzenia. Preview i zwykłe
  operacje mogą zarezerwować wolny, uruchomiony cel bez oczekiwania w kolejce;
  zajęty cel zgłasza błąd zamiast przejąć urządzenie innego wątku.
- `release_device` zamyka sesję Device i zwalnia rezerwację po zakończeniu
  operacji w toku. `shutdown` w MCP ma tę samą semantykę i dotyczy wyłącznie
  rezerwacji bieżącego wątku. Emulator uruchomiony wcześniej przez użytkownika
  oraz urządzenie fizyczne nie są wyłączane przez pulę.
- Pięć minut bez wywołań lub aktywnego Preview zwalnia rezerwację i wyłącza
  własną instancję. Operacja w toku wstrzymuje ten licznik. Archiwizacja
  zwalnia ją od razu po anulowaniu oczekujących wywołań i opróżnieniu operacji;
  zatrzymanie workera również sprząta jego instancje.

Worker zapisuje rezerwacje i własność uruchamianych instancji atomowo w swoim katalogu danych,
przed startem i ponownie po uzyskaniu identyfikatora działającego urządzenia.
Po restarcie zamyka zapisane sesje rezerwacji, także na urządzeniach fizycznych
i instancjach uruchomionych wcześniej przez użytkownika, a wyłącza tylko własne
urządzenia wirtualne. Robi to przed nowymi rezerwacjami. Nieudane sprzątanie zachowuje wpis do ponowienia; nie zwalnia
w ciemno urządzenia trzymanego przez inną sesję. Wąskie okno awarii podczas
startu Android AVD może pozostawić tylko nazwę konfiguracji, bez serialu
uruchomionej instancji. Worker zachowuje wtedy błąd i zapis własności zamiast
zgadywać, który proces wyłączyć. Nawet chwilowy brak działającego AVD nie
potwierdza zakończenia opóźnionego startu w daemonie; taki niejednoznaczny wpis
wymaga wyjaśnienia przed zwolnieniem rezerwacji.
Worker może w tym czasie uruchomić się ponownie i obsługiwać zwykłe tury.
Nie jest to gwarancja sprzątania przy niedostępnych SDK lub uszkodzonej binarce.

### Urządzenia innego workera

Przykładowo wątek na Linuksie z lokalnym Androidem może zainstalować aplikację na symulatorze iOS workera macOS. Oba workery należą do jednego właściciela, łączą się z tą samą instancją gatewaya i obsługują `remote_device_v1`. Worker z urządzeniem potrzebuje przypiętej wersji Agent Device i odpowiedniego SDK. Worker wątku może działać bez lokalnej instalacji Device.

1. W **Settings → Agent tools → Worker access → Agent Device** włącz dostęp na workerze z urządzeniem. **Check tools** odświeża wykryte cele. W **Devices and sharing** widać ich platformę, rodzaj i zajętość.
2. W **Share with projects** wybierz poszczególne projekty lub włącz **All projects**, aby objąć też projekty dodane później. Po wyłączeniu **All projects** wraca poprzedni wybór poszczególnych projektów. Dla wątków poza projektem osobno zaznacz **No project**. W przeglądarce i aplikacji desktopowej lista pozostaje otwarta po zaznaczeniu, a przycisk pokazuje wybór. Każda zmiana zapisuje się od razu z kontrolą właściciela i rewizji wyboru. Ten grant udostępnia symulatory i emulatory. Aby udostępnić fizyczny telefon, zaznacz go również w **Share physical devices**.
3. W kolejnej turze agent korzysta ze zwykłego MCP `agent_device`. `devices` pokazuje dostępne cele, a `acquire_device` przyjmuje m.in. `platform: "ios"`. Przy jednakowych nazwach lub identyfikatorach można wskazać pełny identyfikator zwrócony przez katalog. Bez wcześniejszej rezerwacji instalacja dobiera platformę po rozszerzeniu buildu. Wśród dostępnych, zgodnych celów o tej samej gotowości pierwszeństwo ma urządzenie na workerze wątku. Kolejne operacje używają jednej rezerwacji aż do `release_device`, jej wygaśnięcia lub cofnięcia dostępu.

W wyniku zdalnej rezerwacji MCP podaje w tekście odpowiedzi pole `executionContext` z nazwą i identyfikatorem workera, flagą `local: false` i wskazówką sieciową. Agent dostaje ten kontekst także przy instalacji lub otwarciu aplikacji na automatycznie wybranym zdalnym celu. Gdy serwer deweloperski nasłuchuje na `localhost:3000` na Linuksie, aplikacja na symulatorze drugiego komputera używa własnego środowiska sieciowego. Połączenie wymaga tunelu do tego portu albo skonfigurowania serwera tak, aby nasłuchiwał na adresie osiągalnym z aplikacji.

Grant fizycznego telefonu dotyczy jego identyfikatora na wybranym workerze. Android widoczny przez sieciowy adres ADB (np. `host:port`) lub nazwę usługi bezprzewodowego debugowania jest dostępny do testów lokalnych. Taki adres może później wskazywać inny telefon. Do udostępnienia go innym workerom podłącz telefon przez USB i wybierz jego numer seryjny. Wcześniej zapisany adres sieciowy można usunąć w ustawieniach.

Przy zimnym starcie narzędzi mobilnych worker ma do dwóch minut na odczyt urządzeń i sesji. Równoczesne żądania na tym samym workerze współdzielą sondę. Gateway może używać udanego odczytu z bieżącego połączenia przez 30 sekund, a po błędzie ponowić próbę po pięciu sekundach.

Worker z urządzeniem sprawdza przy rezerwacji identyfikator, platformę i rodzaj celu we własnej puli. W tej samej puli rezerwują urządzenia wątki lokalne. Referencje elementów ze `snapshot` działają w kolejnych wywołaniach natywnej sesji. Tryb uprawnień tury obejmuje każde wywołanie. Archiwizacja, cofanie wątku, zmiana grantu lub utrata któregoś połączenia unieważniają dostęp. Ręczny Preview może wybrać wolne, uruchomione urządzenie lub dołączyć do rezerwacji. Mini Preview, wejście i potwierdzenia klatek podążają za konkretną rezerwacją, także gdy dwa workery raportują to samo natywne ID.

W trybie współdzielonym katalog MCP obejmuje operacje mobilne, m.in. uruchamianie zainstalowanych aplikacji, drzewo dostępności, gesty, tekst i partie kroków na jednym urządzeniu. Instalację, zrzut i nagrywanie wywołuje się osobno. Funkcje wymagające lokalnego środowiska wykonawcy, takie jak Metro, skrypty, dowolne ścieżki i adresy URL, pozostają w lokalnym MCP. [Kontrakt WorkerLink](protocol.md#agent-device-na-innym-workerze)

### Pliki aplikacji i wyniki

`install` i `reinstall` przyjmują `appPath` względem katalogu roboczego wątku albo pełną ścieżkę w jego workspace lub załącznikach. Android przyjmuje APK i AAB (AAB wymaga `bundletool` na wykonawcy). Dla symulatora iOS można podać gotowy katalog `.app`, dla fizycznego iPhone’a także podpisany IPA. Kompilacja musi być przeznaczona dla wybranego celu. Urządzenie Apple widoczne tylko przez XCTest może obsługiwać gesty i zrzuty, podczas gdy do instalacji na urządzeniu fizycznym potrzebny jest CoreDevice.

Worker wątku odczytuje build z przypisanych wcześniej katalogów, sprawdza uchwyty otwartych plików i tworzy prywatną kopię na czas transferu. Ramki do 1 MiB przechodzą przez uwierzytelnione połączenia. Worker z urządzeniem weryfikuje długości, położenie fragmentów i SHA-256 przed przekazaniem plików instalatorowi. Dopuszcza jeden build do 1 GiB i 8192 wpisów. Katalog `.app` zachowuje prawa wykonania. Wewnętrzne dowiązania muszą prowadzić do wpisu tego samego pakietu. IPA powinien zawierać jedną aplikację w `Payload`. Przy rozpakowywaniu worker dopuszcza zwykłe pliki i katalogi oraz sprawdza ich nazwy, rozmiary i sumy kontrolne.

Worker z urządzeniem może ponownie użyć sprawdzonego buildu w tym samym projekcie. Dla wątków poza projektem klucz cache obejmuje identyfikator wątku. Limit cache to 2 GiB na zakres i 4 GiB na workera. Wpis wygasa po 30 minutach bez użycia. Trafienie w cache pomija przesyłanie treści po łączu. Gdy wątek i urządzenie używają tego samego połączenia workera, build i wynik przechodzą lokalnie ze sprawdzeniem sumy, bez przesyłania bajtów przez gateway. Każda instalacja nadal wymaga autoryzacji i własnej kopii przekazanej narzędziu.

`screenshot` zapisuje PNG, a `record` z `action: "stop"` kończy nagranie i zwraca plik MP4. Canopy wybiera prywatne nazwy na workerze z urządzeniem i zwraca ścieżki do gotowych plików na workerze wątku. Agent może je otworzyć przez `view_image` albo opublikować przez `show_images` lub `show_video`. Zmiana stanu aplikacji i utrata odpowiedzi z instalatora lub urządzenia mogą nastąpić w różnej kolejności. Po przerwaniu wywołania trzeba sprawdzić stan urządzenia przed powtórzeniem operacji.

Pełną ścieżkę z symulatorem iOS można sprawdzić na macOS z Xcode, zainstalowanym środowiskiem iOS Simulator. Ze źródeł repozytorium uruchom `CANOPY_LIVE=1 CANOPY_LIVE_REMOTE_IOS=1 bun test ./tests/integration/remote-device-ios.live.test.ts`. Dopisanie `- [x] Run the iOS simulator test` do opisu PR włącza tę próbę w następnym pełnym przebiegu CI na macOS arm64.

## Instalacja i dostęp w Settings → Agent tools

Zakładka **Agent tools** grupuje narzędzia, a wewnątrz ich kart pokazuje workery.
Udostępnia wersję, gotowość, ścieżkę, redagowany log instalacji i przełączniki
dostępu per worker oraz zbiorczo. **Check tools** ponawia badanie na wszystkich
dostępnych workerach, także na połączonych komputerach. Web i desktop przez BFF,
a telefon przez sparowane połączenie Connect wysyłają identyfikator każdego
workera, aby gateway kierował żądanie do jego komputera.

Sterowanie należy do wątku, którego worker i sesja wyznaczają zakres podglądu.

## Kursor agenta

Na Macu, na którym agent obsługuje aplikację, worker rysuje niebieski obrys
i etykietę „Canopy is using …” przy dolnej krawędzi okna. Dotyczy to także
bota i zdalnego sterowania z innego komputera. Po potwierdzeniu identyfikatora
okna, PID i czasu startu procesu worker pobiera nazwę aplikacji z macOS.
Jeśli nazwy brakuje, etykieta mówi „Canopy is using this window”. Na bardzo
małym oknie zostaje sam obrys. Panel śledzi położenie i rozmiar celu, nie
przejmuje fokusu i przepuszcza kliknięcia. Inne okna zasłaniają go razem z celem.

Każda obserwacja lub akcja z potwierdzonym oknem odnawia oznaczenie na sześć
sekund. Odświeżanie Preview i samo oczekiwanie nie przedłużają tego czasu.
Po utracie celu lub zakończeniu sesji oznaczenie znika. Wyłączenie kursora
pozostawia obrys i etykietę. Właściciel może równocześnie śledzić turę
w [osobnym oknie rozmowy](desktop.md#okna-i-sesja).

Kursor pojawia się automatycznie od pierwszej akcji, dla której worker ustalił
okno i położenie celu. Na Macu widać go także przy zamkniętym Preview.
Użytkownik może poprosić agenta o ukrycie kursora w bieżącym wątku
(`desktop_cursor_overlay_disable`), a później o jego przywrócenie
(`desktop_cursor_overlay_enable`). Oba polecenia podlegają zwykłej autoryzacji.
Worker zapamiętuje wybór również po restarcie. Zakończenie sesji Desktop
i archiwizacja wątku usuwają ten wybór. Worker wycofuje też
wcześniej włączoną nakładkę systemową Agent Desktop przed wykonaniem akcji.

Pulpit macOS i Preview używają tej samej niebieskiej strzałki z ciemnym obrysem.
Na pulpicie Canopy rysuje ją w widocznej części okna docelowego i oznacza
kliknięcie pierścieniem. Gdy inna aplikacja zakryje cel, wskaźnik na pulpicie
znika. Nakładka przepuszcza wejście użytkownika i działa z akcjami dostępności
wykonanymi w tle przy wyłączonym **Allow physical input**. Agent pobiera snapshot
wskazanego okna i używa referencji przycisku lub pola, jeśli aplikacja udostępnia
odpowiednią akcję dostępności. Dowolny punkt na rysunku w przeglądarce może
nie mieć takiej akcji. Położenie strzałki pokazuje cel wykonanej akcji.
Na pozostałych systemach wskaźnik jest dostępny w Preview.

W Desktop Preview klient rysuje wskaźnik nad obrazem właściwego okna. Pozwala to
śledzić akcje również wtedy, gdy inne okno zasłania aplikację na workerze.
Worker przekazuje pozycję względem obrazu i informację o kliknięciu, jeśli
potrafi powiązać dostarczoną akcję z tym oknem i ustalić jej położenie.
Wizualizacja korzysta z pojedynczych wywołań na kwalifikowanych referencjach
elementów. Kliknięcia po samych współrzędnych ekranu i operacje w `desktop_batch`
nie pokazują miejsca kliknięcia. Przy szybkich akcjach na jedną klatkę przypada ostatnia znana pozycja. Przy zrzutach
z cieniem dopasowuje obraz do rozmiaru okna, gdy potwierdza go geometria
nieprzezroczystych pikseli. Klient animuje przesunięcie między pozycjami
niezależnie od liczby klatek na sekundę i uwzględnia systemowe ograniczenie ruchu.
Dotyczy to mini Preview, panelu, osobnego okna i pełnoekranowego Preview na telefonie.

## Interaktywny Preview wątku

W web/desktop prawy panel łączy **Files** i **Preview**. Preview ma jeden pasek
narzędzi. Po lewej menu `Preview source` wybiera **Browser**, **Desktop** albo
**Device**. Desktop i Device pokazują ikonę z nazwą; Browser pokazuje nazwę obok
ikony od szerokości 42 rem, bo pasek adresu potrzebuje miejsca. Obok Browser ma `Back`/`Forward`/`Reload page`, adres i, przy kilku
kartach, przycisk z liczbą kart otwierający ich listę. Nazwa przełącza kartę,
a **Close tab** obok nazwy zamyka ją także w tle. Ostatnia karta pozostaje otwarta.
Strzałki w górę i w dół przenoszą fokus między nazwami kart. Strzałka w prawo
przechodzi do **Close tab**, a strzałka w lewo wraca do nazwy.
Desktop i Device mają
wybór okna lub urządzenia dopasowany do długości nazwy, a Device także `Device home`.
Po prawej stoją `Report a bug`, skala, menu `More preview actions` (`Open in tab`/`Open in sidebar`,
`Open in new window`) i pełny ekran. Gdy panel ma mniej niż 28 rem, nawigacja
z adresem przechodzi do drugiego wiersza, a źródło i akcje zostają w pierwszym.
Obraz wypełnia cały obszar pod paskiem, bez dodatkowej ramki; sterowanie
klawiaturą zaznacza krawędź obrazu. Pasek stanu na dole pokazuje stan
połączenia (`Live`, `Screenshots`, `Waiting`, `Connecting…`, `Disconnected`,
`Not ready`), komputer z tytułem strony lub celem, podpowiedź
`Click the preview to control it` (od 28 rem) albo `Keyboard active · Esc to release`
oraz rozmiar. Krótkie komunikaty narzędzia pojawiają się nad dolną krawędzią obrazu.
Użytkownik działa bezpośrednio
na obrazie myszą, klawiaturą i gestami. Kliknięcie przejmuje fokus klawiatury,
tekst obsługuje IME i wklejanie, a Escape zwalnia sterowanie i przenosi fokus
na obraz. Zmiana rozmiaru, dopasowanie i pełny ekran nie tworzą kolejnej sesji;
na wąskim ekranie panel otwiera arkusz na cały ekran. `Open in tab` przenosi Preview
do głównego obszaru wątku, a `Open in sidebar` przywraca panel. Oba widoki dzielą
narzędzie, cel i tryb skali. `Open in new window` otwiera samodzielny podgląd
tego samego wątku z bieżącymi ustawieniami podglądu. Desktop otwiera natywne
okno, a web prosi przeglądarkę o okno popup. Widoczne podglądy korzystają
z tego samego BFF oraz z dotychczasowych reguł dostępu i limitów strumieni.
Osobne okno pobiera metadane bieżącego wątku krótkimi odczytami, aby potwierdzenia
klatek i wejście nie czekały na połączenie zajęte przez drugi strumień SSE.
Powiększenie podglądu w osobnym oknie wypełnia jego wnętrze i pozostawia dostępną
zmianę rozmiaru okna.
Zakładka podglądu pliku nadal działa niezależnie
([workspace.md](workspace.md#panel-filespreview)).

Tryb `Fit to panel` zachowuje proporcje obrazu i dopasowuje go do obu wymiarów
dostępnego obszaru, bez powiększania ponad rozmiar klatki. Zmiana szerokości
sidebara, wysokości okna lub wejście na pełny ekran przelicza skalę tak, aby
cały viewport pozostawał widoczny, z miejscem na uchwyty zmiany rozmiaru.
`Show actual size` pokazuje klatkę w skali 1:1 i pozwala przewijać ją od każdej
krawędzi. Ikona skali zmienia się ze strzałek na zewnątrz na strzałki do środka,
a przycisk pełnego ekranu pokazuje inną ikonę po rozwinięciu. Skalowanie obrazu nie
zmienia viewportu przeglądarki; współrzędne sterowania i uchwyty odnoszą się do widocznego obrazu po przeskalowaniu.

Uchwyty zmiany viewportu to cienkie kreski poza obrazem, z większym przezroczystym
obszarem chwytania. Podczas przeciągania dowolnej krawędzi obraz zachowuje rozmiar,
a lokalna ramka pokazuje docelowy prostokąt i wymiary w stałej skali z początku gestu.
Dotyczy to zarówno zmniejszania, jak i powiększania. Dopiero puszczenie wskaźnika
wysyła jedno `Resize`, jeśli rozmiar się zmienił. Escape, utrata fokusu okna,
anulowanie gestu lub utrata przechwycenia wskaźnika odrzucają podgląd bez wysyłania
zmiany. Strzałki na uchwycie nadal zmieniają rozmiar od razu (16 px, z Shift 64 px).

W Browser rozmiar viewportu w pasku stanu jest przyciskiem otwierającym popover
`Viewport size`. Gotowe rozmiary (te same co w ustawieniach sesji) wysyłają zmianę
od razu. Pola `Viewport width` i `Viewport height` pozwalają wpisać wymiary bez
przycisków +/−; klawiaturowe strzałki nadal zmieniają wartość o jeden. `Apply`
zachowuje jawną zmianę viewportu i dotychczasowy zakres 1–8192 px. Desktop i Device
pokazują w tym miejscu rozmiar klatki bez edycji.

| Widok | Obraz i wybór celu | Sterowanie i ograniczenia |
|---|---|---|
| Browser | Natywny WebSocket `agent-browser` dla sesji Chrome wątku; przekazuje listę kart i pozwala wybrać aktywną kartę w pasku Preview. | Pointer, przyciski, kółko, klawisze i tekst przez natywny strumień; nawigacja, przełączanie i zamykanie kart przez CLI. Preview nie zmienia viewportu przy zmianie szerokości panelu; popover rozmiaru w pasku stanu oraz uchwyty krawędzi wysyłają jawne `Resize`, a ich wartości są niezależne od rozmiaru panelu. Zamknięcie Preview zwalnia jego WebSocket i utworzony przez niego stream, zachowując sesję agenta. |
| Desktop | Współdzielona pętla zrzutów podąża za ostatnią rozpoznaną akcją włączonego kursora w zakresie wybranej aplikacji. W pozostałych przypadkach wybiera aktywne okno lub jedyne dostępne okno wskazanej aplikacji. Jawny wybór okna ma pierwszeństwo. | Kliknięcie i przeciągnięcie są atomowymi operacjami po puszczeniu przycisku; drag obsługuje tylko przycisk główny. Backend nie utrzymuje wciśniętej myszy ani klawisza. Klawisze używają `press`, tekst — świeżego refa aktywnego pola accessibility i `type`, bez schowka systemowego. |
| Device | Współdzielona, anulowalna pętla zrzutów; domyślny cel podąża za urządzeniem sesji wątku albo jedynym dostępnym, zgodnym z platformą. Jawny wybór urządzenia pozostaje przypięty w granicach sesji; alias `apple` dopasowuje iOS i macOS. | Tap i swipe głównym wskaźnikiem po puszczeniu, kierunkowy scroll oraz `type`. Enter/Back/Home działają według możliwości backendu; edycję klawiaturą Android opisano niżej. Skróty z modyfikatorami zwracają jawny błąd. |

Katalog Device Preview pokazuje wyłącznie urządzenie bieżącej sesji lub rezerwacji
wątku. Przed rezerwacją udostępnia wolne cele zgodne z wybraną platformą; pomija
wyłączone emulatory i symulatory, urządzenia zajęte przez inne sesje daemona oraz
obce rezerwacje puli workera. Rezerwacje są sprawdzane przy każdym odświeżeniu,
także zanim daemon zgłosi sesję i podczas jej zwalniania. Jawny selektor nie
przywraca obcego urządzenia do katalogu. Odczyt katalogu nie rezerwuje ani nie
uruchamia urządzenia; rzeczywiste przechwycenie i wejście nadal wymagają
wyłącznej rezerwacji w puli, więc zmiana dostępności po odczycie katalogu nie
pozwala przejąć cudzego celu.

Samo otwarcie Browser Preview nie uruchamia przeglądarki ani nie nawiguje.
Bez działającej przeglądarki sesji podgląd czeka na agenta; użytkownik może ją
uruchomić jawną nawigacją przez pole adresu interaktywnego panelu. Ta nawigacja
oraz jednorazowe `RunAgentTool.open` korzystają z trybu sesji wątku.

### Przejęcie przeglądarki przez właściciela

Status (2026-12-21, kod źródłowy). Worker z `agent_browser_handoff_v3` obsługuje
wyłączne sterowanie działającą przeglądarką wątku, sprawdzanie pól przed zwrotem i ograniczone działania po zwrocie. Przejęcie i ponowne otwarcie
podglądu korzystają z trybu aktywnej sesji. Zmiana **Show Chrome window**
w trakcie wypełniania formularza dotyczy kolejnych sesji. Przy włączonym oknie
osoba przy komputerze workera nadal może widzieć stronę.
Dostępność w wydaniach podają GitHub Releases.

Gdy właściciel otwiera prośbę o przejęcie lub przejmuje sterowanie ręcznie,
worker zamyka dotychczasowe podglądy tej sesji i czeka na zakończenie wejścia
oraz poleceń agenta. Trwający dialog JavaScript może wymagać wcześniejszego
zamknięcia przez agenta. Worker sprawdza połączenie z Chrome i zapisuje lokalnie
znacznik pauzy z identyfikatorem prośby lub `manual`. Dopiero wtedy podgląd
potwierdza przejęcie przez `browser_handoff_id`. Inne podglądy nie dostają klatek.
Worker odrzuca odczyty i akcje Browser MCP oraz jednorazowe polecenia Browser,
również podczas zwracania sterowania. Pozostałe wątki działają niezależnie.

Przed **Return control** zakończ albo wyczyść formularze. Worker sprawdza
pola we wszystkich kartach i ramkach. Jeżeli nie może potwierdzić, że pola
prywatne są puste, zachowujesz sterowanie. Popraw formularz lub otwórz listę kart
i wybierz **Close tab** przy zbędnym oknie logowania. Sprawdź, która strona
jest aktywna, i ponownie wybierz **Return control**. Worker sprawdzi wszystkie
pozostałe karty i ramki. Zwrot sterowania nie potwierdza płatności.

Po zwrocie `agent_browser_snapshot` udostępnia [filtrowany tekst i widoczne kontrolki](secrets.md#wpisanie-przez-właściciela-w-preview).
W głównym dokumencie tej samej karty agent może kliknąć przycisk lub odnośnik,
wypełnić puste zwykłe pole, zmienić zaznaczenie albo wybrać opcję według etykiety.
Każdy krok wymaga nowego odczytu strony. Adresy docelowe linków i formularzy
muszą zachować protokół, host i port strony oddanej przez właściciela.
Po zmianie witryny, otwarciu nowej karty lub niepewnym wyniku agent powinien
poprosić o sprawdzenie strony i ponowny zwrot. Nie powinien powtarzać operacji.
Jednorazowe komendy Browser pozostają zablokowane. Ograniczenia znikają dopiero po
potwierdzeniu, że poprzednia sesja przeglądarki się zakończyła. Używaj tylko zaufanego workera.
W zwykłym wątku uprawnienia do powłoki i innych narzędzi pozostają odrębne.

1. Jeśli sterowanie nadal należy do właściciela, pauza trwa także po
   zamknięciu podglądu, utracie połączenia lub restarcie workera.
   Otwórz ponownie tę samą prośbę albo przejmij sterowanie ręcznie
   w Browser Preview wątku. Tylko aktywny podgląd może wysłać samodzielne
   `return-browser`. Worker sprawdza połączenie po wykonaniu wcześniejszych
   poleceń i potwierdza zwrot zdarzeniem `closed` z `browser_returned=true`.
   Ręczny zwrot nie odpowiada na prośbę.
2. Jeśli właściciel już oddał sterowanie, po restarcie wystarczy pierwszy
   dozwolony `agent_browser_snapshot` bez selektorów. Worker z obsługą
   `agent_browser_resume_v1` i zgodnym gatewayem [odtwarza filtry](secrets.md#wpisanie-przez-właściciela-w-preview),
   sprawdza dokumenty i pola prywatne oraz zwraca nowe odwołania do kontrolek.
   Po zmianie dokumentu, przy niepewnym wyniku działania lub starszym zapisie
   filtrów sprawdź stronę w Preview i wybierz **Return control**.
3. Gdy poprzednia przeglądarka już nie działa, agent może otworzyć stronę
   przez `agent_browser_open` w czystej sesji bez trwałego profilu. Może być
   potrzebne ponowne logowanie. Sesje z sejfem mają osobne zasady odzyskiwania.
4. Jeśli wcześniejsze wpisy utraciły ochronę i nie da się wznowić pracy,
   otwórz **Browser Preview → Take control**. Jeśli zwrot jest niemożliwy,
   po sprawdzeniu blokady pojawi się **Reset browser**. Zapisz swoją pracę
   przed potwierdzeniem. Reset zamyka wszystkie karty przeglądarki tego wątku.
   Niezapisane zmiany przepadną. Wątek, historia rozmowy i sesja modelu zostają.
5. Po potwierdzeniu zamknięcia przez workera możesz poprosić agenta o otwarcie
   strony w nowej sesji. Może być potrzebne ponowne logowanie. Reset pozostawia
   oczekującą prośbę otwartą. Możesz ją odrzucić. Nie powtarzaj działań
   o nieznanym wyniku, zwłaszcza płatności. Zamknięcie kart ich nie cofa.

Reset wymaga obsługi w kliencie, gatewayu wątku i workerze. Jeśli worker jest
offline, najpierw przywróć połączenie. Na starszych wersjach pozostaje
archiwizacja i przywrócenie wątku po zakończeniu sprzątania. Archiwizacja
przerywa pracę wątku.

### Pozostałe zasady sterowania w Preview

Desktop Preview traktuje nieprawidłową geometrię z `list-windows`, w tym zerową
szerokość lub wysokość, jako brak współrzędnych danego okna. Zrzuty nadal są
pobierane dla wybranego okna według jego identyfikatora, a wymiary obrazu logicznego
mogą pochodzić z metadanych zrzutu. Sterowanie wskaźnikiem wymaga prawidłowych
globalnych współrzędnych okna. Jeśli ich brakuje, backend zwraca błąd operacji.

Android obsługuje także niemodyfikowane Backspace, Delete (usuwanie do przodu),
Tab, strzałki, End i PageUp/PageDown przez stałą listę kodów już zainstalowanego ADB,
po sprawdzeniu dokładnie wybranego urządzenia/serialu. Home pozostaje
przyciskiem systemowym urządzenia. Klawisze edycji z tej listy są niedostępne
na iOS/Apple; tekst nadal korzysta z `type`. Pozostałe nieobsługiwane klawisze
dają jawny błąd zamiast pozornego powodzenia. Błąd pojedynczej operacji zwalnia
wejście tylko tego odbiorcy i pozwala dalej korzystać z podglądu.

Pełny Preview na webie, w Canopy Desktop i na telefonie korzysta z limitu
gatewaya do 60 klatek/s. Rzeczywista płynność zależy od zmian obrazu, czasu
przechwytywania, łącza i klienta. Przy jednym obrazie w drodze i potwierdzeniu
po 60 ms tempo wyniesie najwyżej około 16 klatek/s.

- Browser prosi Chrome o JPEG z dłuższą krawędzią do 1600 px i jakością 70.
  Ustawienia strumienia dotyczą nowo uruchamianych procesów i nie zmieniają
  wymiarów strony ani współrzędnych wejścia. Worker pomija ponowną kompresję
  gotowych klatek, które mieszczą się w limitach i nie wymagają obróbki.
  Ograniczenie tempa odbioru przez WebSocket reguluje przekazywanie klatek.
  Chrome nadal może kodować każdą zmianę na animowanej stronie.
- Desktop i Device pobierają zrzuty lokalnie. Worker wykonuje najwyżej jeden
  zrzut naraz na źródło. Ścieżka CLI uruchamia proces dla każdego zrzutu,
  dlatego ma limit 12 klatek/s. Śledzenie okna przez CLI z dwiema dodatkowymi
  kontrolami tożsamości okna ma limit 6 klatek/s. Natywne śledzenie okna
  na macOS korzysta z limitu odbiorcy.
- Widzowie tego samego źródła współdzielą przechwytywanie. Aktywne źródła
  dzielą budżet czasu i orientacyjny limit 12 MiB/s obrazów na worker.
  Planowanie uwzględnia koszt ostatniego przechwycenia, rozmiar klatki i liczbę
  widzów. Podczas oczekiwania na ACK wszystkich widzów ręczny podgląd Desktop
  i Device nadal odświeża katalog celów.
- Worker pomija powtórki obrazu u danego widza. Zmiana kursora lub celu może
  wymagać nowej klatki. Przy stałym obrazie planowany odstęp rośnie do 100 ms
  w Browser, 250 ms dla natywnego okna i 400 ms dla CLI. Wejście użytkownika
  lub nowy widz kasują to spowolnienie. Obrazy z wyniku narzędzia Desktop
  zachowują pierwszeństwo.

Klatki i wejście korzystają z [osobnej sesji HTTP/2](protocol.md#interaktywny-podgląd-wątku)
między workerem a gatewayem. BFF wysyła SSE do klienta. Przeglądarka użytkownika
nie dostaje bezpośredniego URL ani portu strumienia zdalnego workera.
Web/desktop żąda `client_ack`: po dekodowaniu i narysowaniu obrazu na canvasie
potwierdza `frame_id` przez `AckAgentPreview`. Dopiero to potwierdzenie zwalnia
następną klatkę workera. Wolny klient nie zbiera kolejki starych obrazów w BFF
ani w transporcie; worker zachowuje tylko najnowszą oczekującą klatkę.
Canvas zachowuje poprzedni obraz do narysowania następnego. Aplikacja mobilna
potwierdza przyjęcie klatki przed zakończeniem dekodowania. Dla starszych
klientów bez `client_ack` odbiór potwierdza gateway.
Utrata lub zmiana celu Desktop/Device odrzuca i potwierdza nieaktualną klatkę
także przed jej narysowaniem, aby zwolnić transmisję obrazu nowego celu.

Gateway wyprowadza sesję z właściciela i wątku, wymaga aktualnego grantu
narzędzia i capability `agent_preview_v1`. Browser i Desktop wymagają Ready.
Przy otwieraniu Preview worker współdzieli wynik `agent-browser doctor` oraz
`agent-desktop status` między wątkami, jeśli polecenie sprawdza cały komputer.
Na Windows Desktop nadal sprawdza uprawnienia dla sesji wątku. Gdy wątek
ma już przypięty tryb uruchomienia Chrome i plik CLI się nie zmienił, Browser
może użyć ostatniego pozytywnego wyniku także po 30 sekundach. Stan tej
przeglądarki odczytuje z jej strumienia bez próbnego uruchamiania drugiej.

Device może otworzyć katalog przed Ready, gdy `agent-device` jest zainstalowany
w wersji wybranej na workerze, ma grant i nie trwa jego instalacja. Jeśli brakuje
aktualnego wyniku, worker sprawdza platformę i wersję CLI bez uruchamiania
`doctor`. Ta kontrola nie nadaje stanu Ready. Doctor może
nie wskazać gotowości przy kilku urządzeniach lub braku aktywnej sesji, dlatego
użytkownik wybiera cel w katalogu. Worker sprawdza wybrany backend przy
odczycie katalogu i rzeczywistych komendach. Z przypiętego Device przed Ready
mogą korzystać interaktywny Preview i model przez MCP.

Sterowanie użytkownika nie wymaga aktywnej tury modelu; grant oraz stan wątku
są sprawdzane przy wejściu i w trakcie transmisji. Ukrycie/zamknięcie Preview,
zmiana wątku, tło klienta, utrata dostępu, odebranie grantu albo zerwanie łącza
anulują pracę i zwalniają wejście. Sesja jest przypięta do konkretnego
WorkerLink i nie jest odtwarzana po jego wymianie. Limity klatek, ACK,
dzierżawy i partii wejścia: [protocol.md](protocol.md#interaktywny-podgląd-wątku).

Natywny mobile otwiera ręcznie pełnoekranowy `Preview` z nagłówka wątku. Odbiera maks.
60 klatek/s bez trwałego zapisu, wybiera cel i wysyła tap/drag, scroll, tekst oraz
nawigację przez ten sam gateway. Zmiana zakresu, zamknięcie i tło aplikacji
anulują subskrypcję oraz zwalniają wejście. Dolny pasek udostępnia arkusz źródła,
nawigację i wpisywanie tekstu. Powiększenie i przesuwanie obrazu działają lokalnie,
a zdalne stuknięcia i przeciągnięcia trafiają w odpowiadające im punkty klatki.
W [czacie bota](bots.md#panel-rozmowy) telefon automatycznie pokazuje pasek zadania.
Ręczny [podgląd wątku](mobile.md#podgląd-automatyzacji-i-limity-kont)
nie zmienia wymiarów viewportu.

## Dialogi i Basic Auth

Status (2026-12-08, kod źródłowy). Basic Auth z loginem projektu zwraca status
otwarcia strony. Podgląd i narzędzia Agent Browser nadal pozwalają odczytać stronę
zgodnie z regułami maskowania opisanymi w [loginach projektu](secrets.md#loginy-projektu).

Gdy strona otworzy dialog JavaScript, agent może użyć
`agent_browser_dialog_status` do odczytania rodzaju, treści i domyślnej
wartości, `agent_browser_dialog_accept` do potwierdzenia (z opcjonalnym
`text` dla `prompt()`) lub `agent_browser_dialog_dismiss` do anulowania.
Domyślne zachowanie silnika zamyka `alert()` i `beforeunload`
automatycznie. Gdy konfiguracja Agent Browser na workerze wyłącza automatyczne
rozstrzyganie dialogów, agent może je odczytać i obsłużyć tymi samymi narzędziami.
`confirm()` i `prompt()` czekają na decyzję. Gdy dialog
wstrzyma otwarcie, przeładowanie lub nawigację w historii, bridge zwraca
informację o dialogu, a operacja w Chrome może się dokończyć po jego
rozstrzygnięciu. Przed jej powtórzeniem agent powinien sprawdzić stan strony.

Przy wyzwaniu HTTP Basic Auth agent prosi o ręczny sekret przez `request_secret`.
W opisie prywatnej karty podaje stronę docelową i prosi o JSON w formacie
`{"username":"…","password":"…"}`. Następnie wywołuje
`agent_browser_open_with_basic_auth` z adresem `url` i identyfikatorem
`requestId` z wyniku `request_secret`. Worker odczytuje aktualny sekret tego
wątku i podaje dane w odpowiedzi na wyzwanie Basic Auth od serwera o tym samym
originie (schemacie, hoście i porcie) co podany URL. Wartości pozostają poza
argumentami MCP, linią poleceń, URL-em i transkryptem. Chrome może ponownie
użyć zaakceptowanych danych w tej sesji. [Sekrety wątków](secrets.md)

Obsługa dialogów jest dostępna agentowi przez MCP. Ręczny Preview pokazuje
obraz strony.

## Loginy projektu

Gdy worker ma magazyn przydziałów loginów, Browser MCP dodaje narzędzia
`agent_browser_fill_login` i `agent_browser_fill_one_time_code`, a
`agent_browser_open_with_basic_auth` przyjmuje `login` zamiast `requestId`. Bridge
przekazuje narzędziom zarządzanym kontekst wywołania (`AutomationContext.leaseLogin`),
związany z identyfikatorem jego autoryzacji: bridge nadaje go przed `authorize` i używa jako
`call_id` wywołania `authorize_local_automation`. Przez istniejące `callTool` pyta gateway
o przydział `lease_project_login` dla originu bieżącej strony i czyta wartość z pamięci
workera. Pole wskazane refem albo selektorem bridge klika przez agent-browser. Aktywny
element i `securityOrigin` jego ramki sprawdza przez CDP, również w ramce z innego originu,
a wartość zapisuje w tym elemencie przez `Runtime.callFunctionOn`. Wyniki wszystkich
narzędzi tej sesji przeglądarki przechodzą przez maskowanie wpisanych wartości, a zrzuty
ekranu i PDF ukrywają je w polach. Strażnik sieci sesji blokuje żądania niosące login do
obcego originu. Ochrona i maskowanie należą do sesji przeglądarki, więc obowiązują także
w kolejnym bridge'u tego samego wątku; zamknięcie sesji je czyści.
Browser Preview ma menu **Fill login** dla właściciela. Opis modelu danych, zgód
i granic bezpieczeństwa: [Loginy projektu](secrets.md#loginy-projektu).

## Automatyczny mini Preview

Rzeczywiste wywołanie lokalnego MCP `agent-browser`, `agent-device` albo
`agent-desktop` przez wspólny bridge po przejściu istniejącej autoryzacji powoduje
publikację typowanej `ThreadUpdate.change = automationActivity` do żywych
obserwatorów bieżącego wątku. Zdarzenie identyfikuje aktywność, turę, narzędzie, workera i
bezpieczny cel; nie niesie surowych argumentów, URL-i, tekstu wejściowego,
ścieżek ani sesji wybranej przez klienta.
Wszyscy dostawcy korzystają z tej samej ścieżki. Aktywność jest przejściowa:
nie trafia do transkryptu, snapshotu, journala, lustra ani replayu i nie jest
odtwarzana z historii przy nowej stronie, przeładowaniu ani catch-upie.

Po powrocie do wątku lub prywatnego czatu bota klient prosi gateway o bieżące
źródło w ramach [obserwacji wątku](protocol.md#lokalne-narzędzia-automatyzacji).
Gdy znany jest moment zakończenia wywołania, można wrócić do Mini w trakcie
akcji i do 15 sekund po ostatniej akcji w tej samej turze. Przejście do innej
pracy, utrata dostępu lub zakończenie tury wykluczają wznowienie. Limit dotyczy
tylko otwierania podglądu na nowo. Otwarty podgląd działa dalej.
Gateway sprawdza uprawnienia i bieżące połączenie z workerem. Klient pobiera
obraz od workera. Przy starszym gatewayu lub braku sygnału zakończenia
lokalnych wywołań Mini czeka na kolejną akcję.

Browser zawsze pokazuje aktywną kartę wspólnej sesji wątku. Dla Device bridge
rozpoznaje jawną platformę i UDID/serial, a dla Desktop — jawne, znane selektory
aplikacji lub `window_id` z operacji odczytu i przechwytywania. Automatyczny
mini Preview Desktop czeka, aż worker ustali okno na podstawie operacji w tym
wątku. Przy wpisywaniu tekstu lub klikaniu na kwalifikowanej referencji worker
wiąże ją z oknem źródłowym snapshotu. Po przełączeniu fokusu przez użytkownika
miniatura nadal pokazuje to okno, również gdy jest zasłonięte. Wybór celu
działa niezależnie od [widoczności kursora agenta](#kursor-agenta).

Gdy kolejne polecenia dotyczą tego samego okna, worker zachowuje ostatnią
klatkę w podglądzie wątku lub bota. Sprawdza nazwę aplikacji, identyfikator
okna, PID i instancję procesu. Jeśli referencja elementu wskazuje tylko proces,
worker wymaga, by proces miał jedno okno. Odrzuca klatkę rozpoczętą przed
zaostrzeniem kontroli. Na macOS ten sam proces przechwytujący sprawdza ten
warunek przed każdą taką klatką i po niej. Zmiana okna, utrata potwierdzenia
lub niejednoznaczny cel usuwają obraz.

Jeśli wywołanie Desktop zwraca agentowi obraz, Mini może od razu pokazać ten
sam obraz. Zachowuje bajty PNG lub JPEG mieszczące się w limicie 2 MiB. Większy
obsługiwany obraz skaluje i kompresuje z tej samej odpowiedzi. Zrzut ekranu bez
potwierdzonego okna to pojedyncza klatka. Mini oznacza zachowany zrzut jako
`Last view` po zakończeniu wywołania. Następna operacja Desktop unieważnia
poprzedni zrzut. Worker przechowuje po jednym takim obrazie na sesję przez
maksymalnie 15 sekund, do 16 MiB łącznie. Drzewo dostępności jest tekstem.
Podczas takich operacji Mini odświeża potwierdzone okno także po kliknięciu,
więc widać reakcję aplikacji.
Jawna obca sesja albo nieobsługiwane
nadpisanie sesji w wywołaniu MCP powodują pominięcie sygnału.

Pod podsumowaniem wątku Mini pokazuje aktualną pracę agenta. Kiedy kończy się
ostatnie wywołanie automatyzacji, a agent pracuje już np. w terminalu,
miniatura znika. Równoległe polecenie terminala pozwala dalej oglądać wciąż
trwającą pracę Desktop. Koniec tury lub utrata połączenia usuwa bieżącą
aktywność. Kolejne zatwierdzone wywołanie może ponownie otworzyć Mini.
W Codexie jedno wywołanie `functions.exec` może obejmować kilka operacji
w przeglądarce lub na urządzeniu. Rozpoczęcie tego wywołania ani oczekiwanie
przez `functions.wait` nie zamyka już oglądanego podglądu. Przy szybkim
zakończeniu operacji Mini nadal czeka na pierwszą klatkę.

W webie i Canopy Desktop miniatura ma limit 15 klatek/s. Na telefonie
miniatura w wątku i czacie bota ma limit 10 klatek/s. Powiększenie obrazu na
telefonie lub w czacie bota na komputerze podnosi limit do 60 klatek/s. Klient reguluje tempo
potwierdzeniami klatek, zachowując tę samą subskrypcję i rezerwację urządzenia.
Worker rozpoczyna następne przechwycenie po potwierdzeniu klatki i uwzględnia czas potrzebny na
odczyt obrazu. Na macOS może przechwytywać treść konkretnego, nawet zasłoniętego
okna przez ScreenCaptureKit, z istniejącym uprawnieniem do nagrywania ekranu.
macOS sprawdza zgodę na przechwytywanie z pominięciem systemowego wyboru okna
dopiero po klatce, rozpoznając proces, który ją wykonał. Proces zakończony zaraz
po klatce nie daje się rozpoznać, więc system ponownie pokazuje pytanie o zgodę
i nie zapisuje odpowiedzi. Dlatego zatrzymanie podglądu zamyka wejście procesu
przechwytującego zamiast go zabijać: proces kończy bieżącą klatkę i wychodzi
sekundę po ostatniej. Wymuszone zakończenie następuje dopiero po 4 s.
Jeśli ten mechanizm jest niedostępny, używa zrzutów Agent Desktop dla tego
samego celu. Obie ścieżki sprawdzają okno, PID i tożsamość instancji procesu.
Nowy odbiorca dostaje aktualny obraz z narzędzia lub świeży zrzut potwierdzonego
okna. Zmiana źródła unieważnia oczekującą klatkę. Ręczny Preview może wznowić
wyświetlanie od ostatniej klatki nadal wybranego celu.

Mini jest tylko do odczytu. Czeka na przeglądarkę agenta bez jej uruchamiania
ani automatycznej nawigacji. Kolejne operacje dla tego samego zakresu zachowują
subskrypcję. Web i Desktop zapamiętują minimizację dla maksymalnie 32 wątków
w pamięci sesji. Otwarcie Mini zachowuje fokus użytkownika.

W [prywatnym czacie bota](bots.md#panel-rozmowy) klient obserwuje aktywność
maksymalnie czterech [zadań](ui-api.md#aktywność-w-rozmowie).
Przesyła obraz tylko dla jednego z nich. Dla `use_desktop`, `use_browser`
i `use_device` gateway pobiera obraz ostatniego okna, przeglądarki lub
urządzenia najwyżej raz na sekundę.
Widok jest tylko do odczytu. Zmiana celu lub utrata zgody w trakcie
pobierania powoduje odrzucenie klatki.
Na [telefonie](mobile.md#podgląd-automatyzacji-i-limity-kont) pasek zadania
nie pobiera obrazu do chwili rozwinięcia. `Show next task` przełącza zadanie
i zwija podgląd. `Open full screen` umożliwia lokalne przybliżanie obrazu.
W webie i Desktopie `Show next preview` przełącza między wątkami,
a `Enlarge preview` powiększa obraz bez otwierania drugiej sesji. `Show actual size` pozwala
przewijać obraz w oryginalnym rozmiarze, a `Fit to window` znów mieści go
w oknie. Żaden z tych przycisków nie wysyła poleceń do aplikacji agenta.
Praca przez `desktop_background` nie uruchamia transmisji obrazu.

W webie i Desktopie nagłówek mini Preview w wątku ma stałe miejsca na zwijanie/rozwijanie oraz `Open in sidebar`.
Ten sam przycisk pokazuje chevron w dół przy rozwiniętym podglądzie i w górę przy
zwiniętym. Tooltip i dostępna nazwa to odpowiednio `Minimize preview` i `Restore preview`;
`aria-expanded` odzwierciedla stan obrazu. Przełączenie zachowuje fokus na przycisku.

`Open in sidebar` przekazuje ten sam wątek, narzędzie, bezpieczny cel i sesję wątku
do większego, interaktywnego Preview, przenosi fokus na jego pasek narzędzi i
zatrzymuje mini Preview na czas jego widoczności.
Zamknięcie sidebara przywraca mini Preview, chyba że użytkownik je zminimalizował.
Ukrycie strony lub mini Preview, przejście offline, odebranie grantu, archiwizacja
wątku albo utrata właściwego połączenia zatrzymują watch i usuwają jego przejściową
klatkę.

## Zgłaszanie błędu z Preview

W ręcznym Preview przycisk `Report a bug` staje się dostępny po narysowaniu
pierwszej klatki. Na iOS i Androidzie wybierz `More controls` → `Report a bug`
na dolnym pasku. Edytor pokazuje cały obraz, także po powiększeniu fragmentu
w Preview. Rozmiar obrazu i dostępne wymiary viewportu pochodzą z tej samej
klatki, nawet jeśli kolejna jest już w drodze. Gesty i klawisze w edytorze
nie sterują zdalnym celem.

Podczas edycji web, Desktop i mobile wstrzymują rysowanie i ACK kolejnej klatki.
Telefon nadal śledzi zmiany celu oraz dostępu. Po anulowaniu edycji pokazuje
oczekującą klatkę, jeśli cel jest nadal aktualny. Zrzut i oznaczenia pozostają w pamięci. Odizolowany WebView
bez dostępu do sieci ani plików rysuje oznaczenia i tworzy PNG tym samym
kodem co web i Desktop.

1. W trybie `Highlight` przeciągnij myszą lub palcem wokół problemu. Możesz
   zaznaczyć kilka miejsc. Z klawiatury ustaw punkt strzałkami i naciśnij Enter
   w dwóch przeciwległych rogach. Shift zwiększa krok do 10 pikseli.
2. W razie potrzeby wybierz `Redact` i zasłoń prywatne fragmenty. `Undo last mark`
   cofa ostatni prostokąt. Oznaczenia zachowują współrzędne w pikselach obrazu
   przy zmianie skali i obrocie ekranu.
3. Opcjonalnie wpisz uwagę w `What went wrong?` (do 1000 znaków).
   Po zaznaczeniu problemu wybierz `Add to draft`. Sprawdź zrzut w szkicu
   przed wysłaniem wiadomości. `Cancel` wraca do Preview bez zmiany szkicu.

Na telefonie `Add to draft` dopisuje opis, uwagę i załącznik do szkicu
bieżącego wątku, również przy zaznaczonym tekście. Aplikacja zamyka Preview
i pokazuje rozmowę. Wysłanie wiadomości wymaga osobnego potwierdzenia.
Zablokowany szkic, polecenie powłoki lub przekroczenie limitu załączników
zatrzymuje dodawanie bez zmiany szkicu.

Utrata dostępu, zatrzymanie podglądu lub zmiana celu unieważniają edycję.
Błąd tworzenia PNG zatrzymuje dodawanie. Klient nigdy nie używa w zamian
oryginalnej klatki. Zasady powrotu do wątku opisuje
[panel Files/Preview](workspace.md#panel-filespreview).

## Obrazy i trwałość

Po `Add to draft` klient tworzy osobny plik `preview.png`. Najpierw rysuje
obrysy, a na końcu zastępuje wszystkie piksele zasłoniętych obszarów
nieprzezroczystą czernią. Tylko ten spłaszczony PNG podlega zwykłym
[limitom i przesyłaniu załączników](ui-api.md#załączniki) oraz synchronizacji
szkicu. Raport nie dodaje adresu strony, tytułu okna ani identyfikatorów celu.
Zawartość poza maskami i tekst uwagi pozostają widoczne.

Klatki Preview są przejściowe: nie tworzą itemu, outboxa, journala, lustra
ani trwałej galerii. Przechwycenie przez ScreenCaptureKit przekazuje JPEG
w pamięci. Każdy odczyt klatki osobno obsługuje anulowanie i zwalnia tę obsługę
po zakończeniu. Zamknięcie podglądu przerywa wszystkie trwające odczyty.
Backend CLI Desktop/Device tworzy prywatny katalog przechwytywania
dopiero przy pierwszym zrzucie, w systemowym cache użytkownika workera
(Linux respektuje bezwzględny `XDG_CACHE_HOME`). Nie używają współdzielonego
katalogu tymczasowego, którego limit użytkownika może blokować zapis mimo
wolnego miejsca pokazywanego przez system plików (`EDQUOT`, errno 122 na Linuksie).
Plik PNG jest usuwany bezpośrednio po odczycie, także po błędzie polecenia lub
odczytu; zamknięcie backendu usuwa jego prywatny katalog. Sam katalog celów
nie tworzy plików klatek. Zamknięcie podglądu usuwa jego obraz z klienta.

Modelowy MCP ma inną ścieżkę. Wynik native MCP trafia do transcriptu providera
i jest zapisywany w journalu. Jeśli wynik zawiera obraz, worker zapisuje blob w
`PreviewStore` przed zapisaniem zdarzenia; obraz jest dostępny jako preview
itemu narzędzia z zachowanym MIME. Obejmuje to ekstrakcję obrazów z Claude,
Codexa i Groka. Grok rozpoznaje opakowane bloki ACP oraz `rawOutput` jako obiekt,
envelope albo JSON string, wiąże je z `toolCallId`, deduplikuje wspólną treść i
scala wcześniejsze patche obrazu przy końcowym itemie, także gdy końcowa
aktualizacja status-only nie zawiera `content` ani `rawOutput`. Limit mostka
wynosi tu 6 MiB; bridge nie zmienia upstreamowych bloków na ręczny format PNG.
Oryginalne aktualizacje ACP pozostają byte-for-byte w `rawJson`. Gdy zakończenie
dziedziczy brakujące obrazy z wcześniejszych patchy, mapper zachowuje oryginalny
patch jako zdarzenie raw-only i dodaje syntetyczne `itemCompleted` dla
`PreviewStore`; robi to tylko wtedy, gdy scalony stan ma więcej obrazów inline
niż oryginalne zakończenie. To trwały preview transcriptu,
lecz nie tworzy automatycznie itemu `image_gallery`.

Końcową, trwałą galerię model publikuje przez `show_images`; import jawnego
obrazu Markdown używa tego samego pipeline'u załączników. `view_image` służy do
oglądania obrazu przez model. Szczegółowe granice trwałości i storage opisuje
[agent-visuals.md](agent-visuals.md).

## Połączone komputery

Rezerwacja między workerami wymaga ich rejestracji w tym samym gatewayu.
Worker, granty i binarki należą do gatewaya domu właściciela. Dla workera na
połączonym komputerze żądanie jest trasowane do tego domu i jego workera;
gateway komputera wywołującego nie uruchamia lokalnej binarki ani nie zastępuje
grantu domu. Niedostępny dom wyłącza wykonanie, a nie usuwa zapisanej konfiguracji
i historii. Szczegóły routingu: [linked-computers.md](linked-computers.md).
`WatchAgentPreview` i wejście są trasowane według kwalifikowanego id wątku;
dom sam wyprowadza lokalną sesję. Identyfikatory podglądu, okien i urządzeń
pozostają literalne, także gdy UDID symulatora ma postać UUID. Klatki nie
wchodzą do lustra i nie są dostępne offline.

Powiązane kontrakty i implementacje:

- [architecture.md](architecture.md) — role gatewaya, workera i linked computers;
- [protocol.md](protocol.md) — capability `agent_tools_v1`/`agent_preview_v1`, raporty i transport;
- [worker-config.md](worker-config.md) — ustawienia workera i środowisko;
- [ui-api.md](ui-api.md) — RPC oraz endpointy BFF;
- [claude-adapter.md](claude-adapter.md), [codex-adapter.md](codex-adapter.md),
  [grok-adapter.md](grok-adapter.md) — podpięcie wspólnego bridge'a do harnessów.
