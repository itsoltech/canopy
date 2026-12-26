# Aktualizacje Canopy

Status (2026-12-25, kod źródłowy). W webie i Desktopie [What's new](#whats-new-po-aktualizacji)
prowadzi z wpisów o nowych funkcjach do odpowiedniego widoku lub przykładu
w Explore Canopy. Dostępność w nightly, beta i stable zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Zadania w tle nie blokują już [zdalnie zleconej aktualizacji Desktopu](#zdalna-aktualizacja-aplikacji-desktopowej).
Worker zatrzymuje je przy restarcie aplikacji. Dostępność zależy od [wydania](release.md).

Status (2026-12-14, kod źródłowy). Przy aktualizacji serwera i lokalnego gatewaya Desktopu
z bazy SQLite sprzed wersji schematu 22 [migracja kolumn kompresji](migracja-sqlite.md)
pomija pełne skany zdarzeń i danych replikacji. Kompresja historii nadal działa partiami
po starcie. Limit 90 sekund na potwierdzenie gotowości binarki pozostaje bez zmian.

Status (2026-12-14, kod źródłowy). W webie, Desktopie i na telefonie licznik aktualizacji CLI
oraz **Update all CLIs** obejmują [Agent Browser, Agent Desktop i Agent Device](automation-tools.md#aktualizacje-narzędzi)
zainstalowane przez Canopy i włączone na danym workerze. Po wyłączeniu narzędzia
z listy znika też błąd poprzedniej aktualizacji. Automatyczna aktualizacja samego Canopy
pozostawia te narzędzia bez zmian.

Status (2026-12-13, kod źródłowy). W webie, Desktopie i na telefonie podsumowanie i wskaźniki [aktualizacji CLI](provider-cli.md) pomijają zapisane raporty workerów offline. W popoverze **Updates** odnośnik **View CLIs by worker** prowadzi do listy workerów z ich systemami i stanem połączenia.

Status (2026-12-12, kod źródłowy). Administrator może przerwać aktywne tury przy oczekującej aktualizacji binarnego workera. [Update now](#update-now) działa w webie, Desktopie i na telefonie.

Status (2026-12-12, kod źródłowy). Gateway zatrzymuje sprawdzanie poświadczeń
po zamknięciu strumienia aktualizacji i ogranicza kolejkę wolnego odbiorcy.

Status (2026-12-12, kod źródłowy). Gdy GitHub pomija harmonogram, [Release fallback](release.md#opóźnienia-w-release-fallback) sprawdza dostępność zmian do wydania po Push CI i gotowość kanałów do promocji po publikacji.

Status (2026-12-04, kod źródłowy). Worker binarny aktualizuje się po zakończeniu bieżących tur, operacji w toku przyjmowania i generacji. Po weryfikacji binarki daje pozostałym zadaniom w tle 30 s na zakończenie. Wątek dostaje informację o zatrzymaniu po restarcie. [App updates](#app-updates) pokazuje bieżący powód oczekiwania.

Status (2026-12-03, kod źródłowy). Etap 1 dodaje opcjonalną weryfikację podpisu Ed25519 przy pobieraniu manifestu przez `ReleaseSource`. Uruchomienie jej w wydanych binarkach wymaga przypięcia klucza wydawcy. [Podpis manifestu](#podpis-manifestu)

Status (2026-12-03, kod źródłowy). Gateway usuwa nieaktualne błędy zbiorczej aktualizacji binarek po potwierdzeniu nowszej wersji. [Historia przebiegu](#wskaźnik-w-pasku-bocznym)

Status (2026-12-03, kod źródłowy). Samodzielny gateway i worker na Linux i macOS mogą ponowić pobieranie po nagłym zakończeniu procesu aktualizacji. [Wymiana, restart i rollback](#wymiana-restart-i-rollback)

Aktualizacja na gałęzi rozwojowej (2026-12-01). Przy zdalnie zleconym pobieraniu aplikacja desktopowa wysyła sam postęp najwyżej raz na sekundę. Zmianę etapu wysyła od razu. Okna web i Electron korzystające z tego samego BFF współdzielą odczyt postępu wykonany w ostatniej sekundzie. [Wskaźnik w pasku bocznym](#wskaźnik-w-pasku-bocznym)

Aktualizacja na gałęzi rozwojowej (2026-12-01). Web i Electron pozwalają anulować
przebieg **Update all**, gdy jego gateway czeka na zakończenie pracy.
[Anulowanie aktualizacji](#anulowanie-aktualizacji)

Status (2026-12-01). Na gałęzi migracji pierwsza samoczynna aktualizacja binarki gatewaya z PostgreSQL do SQLite ma osobną fazę importu. Po udanym imporcie właściciel potwierdza w aplikacji zmianę bazy. Wydanie tej zmiany czeka na publikację. [Migracja serwera i wolumen Docker](deploy.md#zabezpieczenie-bazy-po-migracji-serwera)

Aktualizacja na gałęzi rozwojowej (2026-12-01). Panel Updates nadal otrzymuje każdy przyjęty raport postępu workera. Gateway z SQLite zapisuje go bez budzenia luster wątków. [Schemat gatewaya](migracja-sqlite.md)

Status (2026-12-01). W popoverze Updates przewija się tylko lista aktualizacji. Nagłówek i dolne akcje pozostają widoczne.

Aktualizacja (2026-11-29). W web i Electronie ikona Updates sygnalizuje również wykryte aktualizacje skilli. Popover i zakładka Status w App updates pokazują nazwę skilla i bieżącą wersję w bibliotece. Każdy wiersz ma stałe miejsce na małą ikonę akcji po prawej. Po uruchomieniu aktualizacji CLI strzałka przechodzi we wskaźnik postępu w tym samym miejscu. Wiersz skilla otwiera porównanie plików. Podpowiedź pojawia się po najechaniu lub uzyskaniu fokusu z klawiatury. Po zatwierdzeniu aktualizacji skilla lista płynnie się skraca. Przy ograniczonym ruchu od razu przyjmuje nową wysokość. [Aktualizacje skilli](agent-environment.md)

W popoverze Updates w web i Electronie oraz w App updates na telefonie właściciel może sprawdzić aktualizacje agentów i wybrać wydanie zgłoszone przez konkretnego workera. Wiersz pokazuje nazwę agenta oraz wersję CLI. Przycisk **Update all CLIs** uruchamia dostępne aktualizacje narzędzi. Harmonogram automatycznej aktualizacji Canopy dotyczy aplikacji, gatewaya i workerów. [Aktualizacje agentów](provider-cli.md)

Aktualizacja (2026-11-29): panel „What's new” w web i Electronie ma nagłówek aktualizacji w kolorze kanału, filtry rodzaju zmian, listę pogrupowaną po obszarach i oś czasu ostatnich wydań ([What's new po aktualizacji](#whats-new-po-aktualizacji)).

Aktualizacja (2026-11-28): zakładka Releases pokazuje notatki do każdej wersji Canopy tylko raz.

Aktualizacja (2026-11-27): opcjonalne automatyczne Update all, gdy praca właściciela jest wolna
([Automatyczne aktualizacje](#automatyczne-aktualizacje)).

Aktualizacja (2026-11-24): instalator workera obsługuje macOS Intel. Feed Desktop dla macOS obejmuje ZIP-y x64 i arm64.

Status: opis zaimplementowanego kodu (2026-11-28), w tym potwierdzania zakresu
aktualizacji Windows i jawnych akcji odzyskania aplikacji, ponownego wiązania
kanału aktualizacji desktopu po parowaniu oraz przerywania okresowego skanu
worktree przy zamykaniu gatewaya oraz postępu pobierania binarek
workerów i samodzielnego gatewaya w web, Electronie i na telefonie, animacji cyfr procentu
pobierania w mobilnym App updates i przy aktualizacji aplikacji desktopowej, dwuwierszowej prezentacji instalacji i szybkich akcji w popoverze
web i Electron oraz wspólnej sekcji App updates w web, Electronie i na telefonie,
kolejkowania tur od przyjęcia aktualizacji
gatewaya, przekazania nadzoru gatewaya przed obsługą klientów i workerów oraz diagnostyki przerwanych aktualizacji
desktopu, kompaktowego powiadomienia po aktualizacji, raportowania startu i zamykania gatewaya oraz etapów przygotowania,
pobierania i ponownego łączenia workera,
przekazania nadzoru workera
przed obsługą wątków po aktualizacji, zbiorczego sprawdzania sesji zamkniętych wątków
po powrocie workera, ograniczenia kanału Nightly
do wydań nightly, sprawdzania historii commitów aktualizacji desktopu i zmiany kanału binarek,
osobnych aktualizacji Canopy i CLI dostawców, wspólnego planu dla licznika i przycisku
Update all na telefonie, wygaszania mobilnego komunikatu o restarcie po potwierdzeniu
wersji docelowej lub gotowości binarnego gatewaya po zapowiedzi bez wersji docelowej,
statusu aplikacji desktopowej w mobilnym wierszu jej workera,
pomijania komputerów offline w Update all,
wspólnej obsługi paneli Usage, Workers, Updates i Provider usage w stopce, równoległej aktualizacji
zdalnych desktopów i workerów binarnych, ponawiania raportu o błędzie workera,
aktualizacji CLI przez mise, restartu workera mimo błędu sprzątania urządzeń,
pomijania cache metadanych przy ręcznym sprawdzaniu aktualizacji, wykrywania
pojedynczego procesu przez instalator Windows, retencji dyskowego mirrora workerów
gatewaya, automatycznego pobierania OTA przez działającą aplikację mobilną
oraz powiązania adresu manifestu z oficjalnym repozytorium i tagiem wydania.
Dostępność zmian w nightly, beta i stable wynika z promocji
opisanych w [release.md](release.md), a konkretne wersje podają GitHub Releases.

Nazwa widoczna i ikona desktopu oznaczają kanał **zainstalowanego buildu**:
`Canopy (Nightly)`, `Canopy (Beta)` albo `Canopy`. Wybór kanału aktualizacji sam
ich nie zmienia; nowa tożsamość pojawia się po instalacji i restarcie. Wszystkie
kanały zachowują tę samą instalację, `app.canopy.desktop`, `canopy://`, userData,
wewnętrzną nazwę magazynu kluczy i cache updatera. Szczegóły pól OS:
[desktop.md](desktop.md#jedna-instalacja-i-kanały). Web oznacza wersję aktualnie
podłączonego gatewaya. Na telefonie nazwa i ikona wymagają nowego IPA/APK;
aktualizacja OTA ich nie zastępuje ([mobile.md](mobile.md)).

Aktualizacja lub restart obu połączonych komputerów zachowuje zapisane piny, certyfikaty
i klucze. Reinstalacja zachowująca katalog danych też nie wymaga parowania. Przejściowa
odmowa autoryzacji jest ponawiana jak niedostępność; nie dowodzi zmiany tożsamości.
Potwierdzony inny certyfikat wymaga jawnego parowania, a powrót starej przypiętej
tożsamości sam usuwa nieaktualne ostrzeżenie. Szczegóły: [tożsamość i certyfikaty](linked-computers.md#tożsamość-i-certyfikaty).

## Zapowiedziana przerwa gatewaya

`WatchOverview` wysyła `gateway_departure` przed aktualizacją i restartem, także
telefonowi, który sam nie zlecił operacji. Sygnał zawiera id próby, `updating` lub
`restarting`, wersję początkową i docelową (jeżeli jest znana), czas rozpoczęcia
oraz pięciominutowe okno. Połączone komputery dostają ten sam rekord w `Presence`;
stan `restarting` zachowuje fallback `updating` dla starszych partnerów.

Checkpoint w prywatnym `user_settings.settings.gatewayDeparture` nie zmienia
wersji edytowalnych ustawień. Po starcie gateway potwierdza uruchomioną wersję,
odczytuje istniejący journal updatera i zapisuje `succeeded`, `failed` albo
`rolled_back` z przyczyną. `GetUpdates.departure` i pierwsza wiadomość kolejnego
overview odtwarzają wynik; raport lokalnej aplikacji desktopowej korzysta z tego
samego checkpointu. Stan partnera jest kwalifikowany jego `node_id`.
Po zapowiedzi restartu bez wersji docelowej telefon może usunąć ją również na podstawie
bieżącego stanu `idle` lub `succeeded` samodzielnego binarnego gatewaya. Zapowiedź
pozostaje aktywna podczas startu i zamykania, dopóki gateway nie zgłosi wyniku.

Lokalny kontroler desktopu przekazuje docelową wersję również przy zwykłym
„Restart to update”. Restart zdrowia ogłasza `restarting`, o ile gateway nadal
obsługuje RPC. Gateway całkowicie nieodpowiadający nie może rozesłać sygnału;
klienci stosują wtedy zwykłe odzyskiwanie połączenia. Nie zmieniamy
`canopy.update.v1` ani `WORKER_LINK_PROTOCOL`.

Telefon zapisuje ogłoszenie w istniejącym SecureStore parowania. Przez ogłoszone
okno (maksymalnie pięć minut) próbuje ostatniej działającej trasy z zachowaniem
pinu, bez równoległego wyboru innych adresów. Strumienie na pierwszym planie
ponawiają subskrypcję co 2,5 s zamiast narastającego backoffu; tło i brak sieci
nadal zatrzymują próby. Po wygaśnięciu wracają zwykła selekcja tras i komunikaty
o niedostępności. Ogłoszenie partnera nie zmienia trasy telefonu. Raz wysłane RPC
nie jest automatycznie odtwarzane. Jeśli `GetUpdates` potwierdzi uruchomienie
docelowej wersji przed rozliczeniem checkpointu, telefon zamyka próbę na podstawie
wersji. Po powrocie telefon pokazuje wynik przez 15 s od jego odebrania, wraz
z wersją i dostępem do szczegółów. Odczyt ani zmiana ekranu nie wznawiają tego
czasu. Starszy gateway bez sygnału działa jak wcześniej.

### Gotowość aktualizatora gatewaya

Odczyt `GetUpdates` może działać wcześniej niż sterowanie aktualizacjami. Pole
`gateway_state` podaje wtedy `starting` aż do zakończenia kontroli po uruchomieniu
i odzyskania stanu aktualizatora. Od rozpoczęcia zamykania, także podczas restartu,
podaje `shutting_down` do zamknięcia połączeń. Te stany mają pierwszeństwo przed wynikiem
zapisanego przebiegu. Centrum odświeża odczyt automatycznie i w tym czasie wstrzymuje akcje
aktualizacji. Żądanie odrzucone w chwili zmiany stanu powoduje odświeżenie bez ponowienia
instalacji. Poza tym oknem wiersz pokazuje rzeczywisty etap wybranej aktualizacji.
`gateway_target_version` to wybrany cel instalacji, a `available_version` to wynik
sprawdzenia wydań. W spoczynku strzałka wersji wymaga nowszego dostępnego wydania.

## Wskaźnik w pasku bocznym

Na iOS i Androidzie trzecia ikona stopki paska bocznego otwiera Settings → App updates.
Sygnalizuje dostępne aktualizacje, trwającą operację lub błąd. W ustawieniach widać
gateway albo aplikację komputera, połączone komputery, przypisane do nich workery
oraz stan OTA telefonu. `Update all` aktualizuje Canopy na dostępnych komputerach.
W sekcji Agent CLI updates właściciel może sprawdzić wydania i uruchomić aktualizację wybranego CLI. Indywidualne akcje korzystają
z istniejących API sprawdzających właściciela. Gateway ogłasza zmiany centrum przez
`OverviewUpdate.updates_changed` (829): stan i sprawdzenia aktualizatora oraz raporty aktualizacji
workerów, zebrane w paczki po 250 ms; zmiana połączonego komputera odświeża od razu jego
snapshot tutaj, a zakończony odczyt (`linked_read_completed` GetComputerUpdates) informuje klientów.
Klient czyta GetUpdates po takim zdarzeniu, `desktop_update`, `gateway_departure`, zmianie obecności
komputera lub wersji/CLI workera; co 2–2,5 s tylko w trakcie aktualizacji. Gateway bez `updates`
w `feeds` (starszy) dostaje jeden odczyt na minutę na pierwszym planie; ukryta karta nic nie czyta.
Przy automatycznym odpytywaniu BFF może zwrócić aktualny wynik z ostatniej sekundy, również gdy właśnie
odświeżył go po zdarzeniu. Po unieważnieniu wyniku pobiera nowy stan niezależnie od jego wieku.
Ręczne odświeżenie i sprawdzenie stanu po błędzie sterowania wymuszają odczyt z gatewaya.
Ostatni wynik pozostaje widoczny w czasie restartu. Błędy mają szczegóły z kopiowaniem.
Niepowodzenie zdalnego żądania przestaje być bieżącym błędem, gdy aplikacja zgłosi
wersję SemVer co najmniej równą celowi albo zakończone sprawdzenie „Up to date”.
Nie dotyczy to początkowego `idle`, trwającego sprawdzenia, wstrzymania z powodu
limitu ani nieukończonej publikacji. Taki wynik aktualizuje journal aplikacji,
rekord `desktop_updates`, checkpoint przerwy i zapisany `updateRun`; nie pozostawia
czerwonego nagłówka ani odznaki. Restart do wersji docelowej lub nowszej jest
sukcesem również wtedy, gdy ostatni zapis poprzedzał fazę `restarting`.
Powrót na starszej wersji zachowuje błąd; brak powrotu nadal podlega limitowi kroku.

Aktualny błąd ma akcje ponowienia i **Dismiss**, a pozostałe pozycje pozostają
dostępne. Odrzucenie wymaga id bieżącego żądania albo przebiegu i jest ograniczone
do właściciela. Klienci przekazują id otrzymane w snapshotach bez zmian. Dla aplikacji
bezpośrednio połączonego komputera gateway przyjmuje także UUID bez sufiksu:
wiąże go z jawnie wybranym komputerem tego właściciela. Id z sufiksem innego
komputera jest odrzucane; cel nadal wymaga zgodności z bieżącym błędem.
Dla własnej aplikacji potwierdzenie jest zapisane w prywatnym
`user_settings.settings.appUpdateDismissal` przed przekazaniem do journala;
dla sparowanego zdalnego desktopu przechowuje je `desktop_updates.command`.
Zatrzymany przebieg ponownie porównuje cele ze snapshotem, także po restarcie
gatewaya i bezpośrednio przed ponowieniem. Wersja gatewaya albo podłączonego
workera ze zgodnym protokołem potwierdza cel binarny, jeśli jest mu równa lub
nowsza. Jeśli gateway przeszedł na nowszą wersję, krok workera zablokowany przed
uruchomieniem przez ten gateway znika z listy ponowień. Aktualizację do nowej
wersji można zlecić z aktualnego planu. Błąd rozpoczętej instalacji workera
pozostaje widoczny, dopóki worker nie potwierdzi swojego celu lub właściciel
nie odrzuci błędu. Po usunięciu nieaktualnego błędu przebieg ma `succeeded`, jeśli
wszystkie kroki są wykonane, albo `superseded`, jeśli późniejsze kroki nadal czekają. Odrzucony
przebieg ma `dismissed`; jego akcja odrzuca także błąd tego samego żądania aplikacji,
jeśli nadal jest bieżący. Żadna z tych zmian nie uruchamia kolejnych instalacji.
Klienci ignorują odczyt rozpoczęty przed nowszą akcją, aby stary cache nie
przywracał odrzuconego błędu.
Zmiana telefonu dotyczy wyłącznie JS/TS i nie wymaga nowego runtime ani builda EAS.

W web i Electronie ikona Updates na dole szyny nawigacji wskazuje dostępność, postęp pobierania,
gotowość do restartu lub błąd. Kliknięcie otwiera Status w **App updates**, a najechanie
myszą w szerszym oknie otwiera popover. W nagłówku **Check now** sprawdza te same instalacje co przycisk
w ustawieniach, także samą aplikację przy niezgodnym gatewayu. Przewijana lista
pokazuje nazwę, status i akcję instalacji w pierwszej linii, a wersje w drugiej.
Paski postępu mieszczą się w odstępie pod wierszem. **View details** w stopce otwiera
pełny panel z opisami etapów, przyczynami niedostępności i błędami. W tym panelu
pasek postępu zbiorczej aktualizacji zajmuje dolną krawędź nagłówka, a wyniki
można rozwinąć pod listą instalacji. Stopka popovera udostępnia
**Update all**, **Retry failed** albo **Restart to update** dla pobranej lokalnej
aplikacji. Akcje korzystają z tych samych warunków i potwierdzeń co ustawienia.
**What's new** pokazuje nieobejrzane notatki.
Pozostałe panele narzędzi szyny (Usage, Workers i Provider limits) współdzielą z popoverem
obsługę najechania i zamknięcia. Przy otwartym podglądzie Usage lub App updates
ikona w szynie ukrywa własny tooltip.

Telefon, web i zdalny tryb Electron pokazują nazwę podłączonego komputera oraz te same
akcje i stany aplikacji co dla partnerów. `UpdatesSnapshot.app_update_supported`
potwierdza obsługę żądań przez gateway i capability `DesktopHello.remote_update`
ostatnio podłączonego desktopu; brak pola ze starszego gatewaya wyłącza akcję. Starszy desktop
pokazuje „Update this computer from its own window once to enable remote updates.”.
Stan własnego updatera, powody odmowy i wynik journalu pozostają w `app`.

Akcja `ManageUpdates.app` wymaga `confirm_restart=true`, roli `desktop` i istniejącego,
aktywnego kanału aplikacji. Uwierzytelniony właściciel telefonu albo BFF zleca ją
przez ten sam `LocalAppControl` i `RemoteAppUpdate` co połączony komputer; nie uzyskuje
dostępu do `WatchAppControl` ani `ReportAppControl`. Gateway odrzuca force, downgrade
i wybór innego celu. Audyt zachowuje id żądania oraz id urządzenia, jeśli ono zleca akcję.
Oba interfejsy pytają przed instalacją: komputer restartuje się po zakończeniu pracy,
a klient automatycznie odzyskuje połączenie. Potwierdzenie pokazuje znane aktywne tury
workera desktopu. Niewysłany tekst, pliki, cytaty, edycja kolejki lub sekret w tym kliencie
blokują żądanie; sprawdzenie powtarza się bezpośrednio przed wysłaniem.
Raporty, otwarcie i zamknięcie kanału aplikacji ogłaszają `updates_changed`.
`Update all` obejmuje własną aplikację, jeśli ma aktualizację. Przed zapisaniem
przebiegu wymaga `confirm_restart=true` i tego samego potwierdzenia oraz ochrony
szkiców co pojedyncza akcja. Po restarcie domu gateway wznawia zapisany przebieg
i potwierdza wynik aktualizacji. Dołączony gateway i worker aktualizują się razem z aplikacją.
Serwerowy gateway zachowuje własny updater.
Na telefonie potwierdzenie otwiera się nad ustawieniami aktualizacji. Po zatwierdzeniu
widok pokazuje przyjęcie żądania, postęp, wynik lub błąd.

### Update now

W widoku Updates i w Settings → App updates akcja **Update now** pojawia się przy
binarnym workerze tego gatewaya, gdy czeka na zakończenie aktywnych wątków.
Dotyczy też oczekiwania w ramach **Update all**. Domyślnie Canopy nadal czeka.
Administrator potwierdza przerwanie tur i ich subagentów, także na innych workerach
tego gatewaya. Niedokończone zmiany mogą pozostać na dysku. Worker nadal sprawdza,
czy zakończyły się operacje w toku przyjmowania, generacje i pozostałe aktywne zadania.
Zasady zatrzymywania zadań w tle pozostają bez zmian.

Po udanej aktualizacji Canopy wysyła do kwalifikujących się wątków użytkownika
[wiadomość o przerwaniu](durability.md#wznowienie-po-aktualizacji-workera).
Jeśli aktualizacja się nie powiedzie, wątek pozostaje przerwany. Przed ręcznym
wznowieniem sprawdź stan pracy. Polecenia powłoki, automatyzacje i zlecenia
subagentów nie są automatycznie powtarzane.

### App updates

W web i Electronie pełny panel ma adres `/settings/app-updates#topic-status`.
**Check for updates** sprawdza instalacje dostępne przez gateway oraz aplikację na
tym komputerze, jeżeli działa tu Electron. Przy niezgodności gatewaya lokalny
updater nadal korzysta z mostka Electron. Serwer wymaga `GetUpdates` do odczytu
i `ManageUpdates` do akcji. Aktualizacja binarnego gatewaya i zmiana jego kanału
wymagają ponadto uprawnień administratora. Po utracie połączenia ostatnie dane
pozostają widoczne.

Nagłówek Status i podsumowanie w stopce pokazują ten sam wynik. Przyjęcie operacji
daje „Starting update…”, a rozpoczęty przebieg ma licznik „Updating · N of M done”
z liczbą błędów, jeśli wystąpiły. Po przebiegu widoczny jest wynik, a w spoczynku
liczba dostępnych aktualizacji lub czas ostatniego sprawdzenia. Licznik i słownictwo
pochodzą z `@canopy/domain/release/update-status`, wspólnego dla web i telefonu.

Każda instalacja ma jeden wiersz z wersją, stanem, dostępną akcją i szczegółami.
Wersja zainstalowana i znana wersja docelowa są widoczne również przy pobieraniu lub błędzie.
W trybie zdalnym desktop łączy własną aplikację z wierszem workera na podstawie
identyfikatora rejestracji z lokalnego mostka `DesktopStatus.workerId`. Starszy
mostek bez identyfikatora pokazuje obie pozycje. Wiersz zachowuje lokalny postęp
pobierania i restart gotowej paczki oraz stan żądania z gatewaya, błąd
i wymuszony restart po potwierdzeniu. Pozostałe workery są pogrupowane według domu.
Wersję i dostępność zdalnej aktualizacji aplikacji zgłasza osobny kanał
desktopu, powiązany z rejestracją workera po jej identyfikatorze. Po ponownym
parowaniu nowa sesja aktualizacji może zastąpić powiązanie z nieaktywną sesją
tego samego workera po potwierdzeniu jego poświadczeniem.
Przy błędzie pojedynczej instalacji można ją ponowić. Po zatrzymaniu Update all
można ponowić wszystkie błędne kroki lub wybrać jeden w rozwijanych wynikach.
Odrzucenie błędu pojedynczej instalacji i odrzucenie przebiegu mają osobny zakres.

**Natychmiastowa odpowiedź.** Klient pokazuje stan od razu, zanim gateway odpowie:
Update all oznacza wszystkie kroki planu jako Queued (`plannedUpdateRun`, ten sam plan
co gatewaya), akcja wiersza pokazuje Starting, a Retry failed oznacza ponawiane kroki.
Odpowiedź gatewaya zastępuje ten stan, a błąd go cofa. W trakcie przebiegu wiersz
pokazuje dalszy z dwóch stanów: kroku przebiegu i własnego raportu celu, więc późny
odczyt nie cofa go z Updating do Queued. Odczyty nie zatrzymują się podczas akcji;
odrzucany jest tylko odczyt rozpoczęty przed odpowiedzią.

**Zapowiedziany restart.** Komputer, który ogłosił restart dla własnej aktualizacji,
ma odznakę Restarting, a w pełnym panelu również linię „Restarting to update…”. Gateway nie dodaje wtedy
„…is unavailable. Trying again automatically.”. Dopiero po 3 minutach linia zmienia
się na „Still restarting after N min. Check that computer.”.

Galeria `/dev/updates` pokazuje podsumowanie i przykładowe stany komputerów.
`?view=settings` pokazuje panel Status i osobne CLI workerów na danych testowych.
`?run=failed` dodaje zatrzymany przebieg z ponowieniem i odrzuceniem.
`?auto=1` pokazuje włączone automatyczne aktualizacje; przełącznik w galerii niczego nie zapisuje.
Długie nazwy i wersje mają pełną treść w podpowiedzi.

Aktualizacja binarnego workera przechodzi przez Queued, Preparing (sprawdzenie
wydania), opcjonalnie Waiting (kończenie aktywnych tur i generacji), Downloading
(pobieranie i weryfikacja), Restarting i Reconnecting. Restarting jest widoczne
również w trakcie przerwy w połączeniu. Reconnecting oznacza, że worker zgłosił
wersję docelową, a gateway czeka jeszcze na potwierdzenie gotowości workera.
Przy Waiting pełny panel i telefon pokazują bieżący powód, a popover udostępnia
go pod ikoną informacji. Wiersz informuje też, ile zadań w tle worker zatrzyma
przed restartem.
Poza oczekiwanym restartem rozłączenie kanału aktualizacji pokazuje Offline.
Cel workera pochodzi z aktualnego polecenia, także gdy zmieniła się wersja gatewaya.
Podczas Downloading pasek w popoverze i ustawieniach wypełnia się proporcjonalnie
do bajtów otrzymanych z mirrora lub źródła wydania. Rozmiar pochodzi z manifestu.
Samodzielny gateway pokazuje postęp pobierania własnej binarki po przygotowaniu
mirrora. Przed otrzymaniem pierwszych bajtów i przy starszym workerze bez pomiaru
pasek sygnalizuje aktywność bez wskazania ilości. Pasek zbiorczy nadal liczy
zakończone kroki Update all.

Przy pobieraniu bieżącej aplikacji desktopowej popover pokazuje procent obok statusu,
a ustawienia w opisie pobierania. Zmieniające się cyfry procentu
wysuwają się do góry, a nowe sprężyście wskakują od dołu. Etykieta i znak
procentu pozostają na miejscu. Na iOS i Androidzie wiersz w App updates pokazuje
animowany procent po otrzymaniu pomiaru dla telefonu, komputera, binarnego workera
lub samodzielnego gatewaya. Przy ograniczonym ruchu procent odświeża się od razu.

Zamrożony `canopy.update.v1` przenosi procent jako `N%` w istniejącym polu `reason`
raportu `downloading`. Gateway przyjmuje rosnący postęp bieżącego polecenia
i przekazuje go w opcjonalnym polu `download_progress` wiersza workera.

Wiersz partnera w Status pokazuje wersję, cel, kanał, ostatnie sprawdzenie i stan.
Check now (`computer_check`) pyta wybrany komputer o jego feed.
Komputer offline, bez kanału aplikacji lub bez obsługi zdalnej aktualizacji pokazuje
powód ograniczenia. Kanał i częstotliwość sprawdzania zmienia się na tamtym komputerze.
Przejścia z Workers oraz dawny adres `/settings/workers#topic-updates` prowadzą
do Status. Agent CLI instaluje się w szczegółach jego workera. Aktualizację można też uruchomić z wiersza narzędzia w popoverze Updates.
[CLI dostawców](provider-cli.md)

**Update preferences** grupuje lokalny kanał i częstotliwość sprawdzania aplikacji
oraz, dla osobnego gatewaya, jego kanał i pin wersji. Zmiana na starszy kanał
lub starszą przypiętą wersję gatewaya wymaga potwierdzenia. **Releases** zawiera
historię zmian zainstalowanej wersji. Poniżej widać od razu notatki do dostępnej
aktualizacji desktopu. Dla osobnego gatewaya zakładka pokazuje również notatki
do tych wersji, których nie wyświetliła już przy aktualizacji desktopu.

Proces main, gateway i web BFF czytają statyczny indeks wydań z CDN GitHub Pages,
bez tokena i bez limitu REST API. Każdy proces współdzieli cache 15 min oraz trwające
żądania między oknami, kartami i sprawdzeniami z połączonych komputerów.
Ręczne **Check for updates** i **Check now** przy połączonym komputerze
w Settings → App updates pomijają ten cache i odświeżają metadane w sieci;
dotyczy to także sprawdzeń aplikacji zleconych z innego komputera i zmiany kanału.
Timery nadal korzystają z cache, a trwające żądania i pobierania pozostają współdzielone.
Notatki obejmują `(wersja zainstalowana, wersja pobierana]`, zgodnie
z wybranym kanałem, w malejącej kolejności SemVer. Istniejący renderer Markdown
nie wstrzykuje HTML, ogranicza schematy linków i nie ładuje obrazów. Retencja
nightly może usunąć starsze notatki; panel jawnie wskazuje to ograniczenie.

Release bez feedu platformy lub manifestu nie jest aktualizacją desktopu.
Jeśli nowsza wersja jest już w GitHub Releases, ale nie ma paczki platformy,
updater wyjaśnia, że publikacja może jeszcze trwać lub wymagać ponowienia;
nie twierdzi, że aplikacja jest aktualna.

Po pobraniu paczki **Check for updates** w Settings → App updates oraz timer
nadal szukają nowszych wydań.
Timer zachowuje wybraną częstotliwość; Never wyłącza tylko automatyczne sprawdzanie
i pobieranie. Ten sam lub starszy cel z feedu nie zastępuje gotowej paczki.
Podczas pobierania nowszego buildu wiersz pokazuje jego wersję i procent zamiast Ready;
kolumna akcji pozostaje na miejscu. Restart pozostaje dostępny i czeka na wynik pobierania.
Po sukcesie Ready wskazuje dokładnie nową paczkę, a po błędzie wraca poprzednia wersja
z krótkim „Update failed. Check again to retry.”. Restart instaluje wtedy zachowaną paczkę.
Szczegóły cache i przekazania ZIP do Squirrel: [desktop.md](desktop.md#automatyczne-aktualizacje-desktopu).

Ręczne i zdalne sprawdzenia dołączają do bieżącego sprawdzania lub pobierania:
czekają na tę samą próbę, a raport aplikacji nadal pokazuje jej faktyczny etap
i postęp. Zajętość updatera nie jest błędem aktualizacji. Zmiany kanału czekają
na bieżącą próbę i wykonują się kolejno. Zmiana preferencji czeka na wydanie zawierające
kod zainstalowanego buildu.
Przygotowanie feedu i sprawdzenie metadanych mają po 60 s limitu. Pobieranie ma
limit 30 min oraz 90 s bez przyrostu liczby pobranych bajtów. Timeout anuluje
żądanie, zwalnia blokadę i pokazuje powód z możliwością ponowienia.
Przerwany updater jest zastępowany nowym, z osobnym katalogiem pobierania:
spóźnione odpowiedzi, zdarzenia i sprzątanie plików nie zmieniają kolejnej próby.
Poprzednia gotowa paczka zachowuje własny updater do instalacji.
Na macOS zatwierdzanie feedu Squirrel jest szeregowane między próbami. Zwykły restart
od razu wywołuje instalator; ponownie ustawia feed gotowej paczki tylko wtedy, gdy
późniejsza próba mogła go zastąpić. To lokalne przygotowanie ZIP nie ma deadline'u
kontrolera; błędy Squirrel i dysku trafiają do obsługi błędu instalacji.
Stary zapis błędu wynikającego wyłącznie
z zajętości pozostaje w journalu, ale raport partnera pokazuje bieżący stan updatera;
rzeczywiste błędy instalacji nadal są raportowane jako Failed.

`suspend` zatrzymuje timer automatycznych sprawdzeń. `resume` i `unlock-screen`
scalają odzyskiwanie w jedno wywołanie po 5 s; kolejny sen je anuluje.
Próba bez postępu dłużej niż jej limit jest anulowana i ponawiana w ramach
tej samej obietnicy, więc zdalny instalator czeka na rzeczywisty wynik.
Jeśli timeout zdążył zakończyć próbę przed obsługą wznowienia, automatyczne
sprawdzanie ponawia ją raz. Never wyłącza to ponowienie. Zdrowa próba nie jest
przerywana; po obsłudze wznowienia wraca zwykły harmonogram.

Wersja serwerowa UI pokazuje w App updates instalacje Canopy zarządzane przez
podłączony gateway. Notatki wydań są w temacie Releases.

**Update all** zapisuje przebieg w prywatnym `user_settings.settings.updateRun`.
Orchestrator gatewaya utrzymuje maksymalnie **4 aktywne pozycje**, łącznie dla
lokalnych i połączonych komputerów. Każdy krok jest zapisany przed wysłaniem komendy;
wolne potwierdzenie nie zatrzymuje planowania ani odczytu postępu. Slot pozostaje
zajęty podczas oczekiwania na wynik dostępnego celu. Pominięcie celu offline zwalnia
slot dla kolejnych aktualizacji.

Workery binarne i sparowane desktopy czekają na aktualizację swojego serwerowego gatewaya.
Niezależne workery i zdalne aplikacje mogą aktualizować się równolegle.
Aplikacja na komputerze koordynującym restartuje się po pozostałych aktualizacjach Canopy.
Gateway sprawdza kanał sterowania aplikacją dla desktopu i kanał aktualizacji dla binarki
workera. Gdy cel jest offline, gateway pomija krok i zapisuje powód.
Kolejny Update all po powrocie komputera uwzględnia nadal dostępne aktualizacje.
Jeśli kanał rozłączył się podczas aktualizacji Canopy, gateway daje mu minutę na powrót,
a przy zapowiedzianym restarcie do pięciu minut. Po potwierdzeniu wersji pozostałe
kanały mają do minuty na powrót. Zgłoszone uśpienie lub wyłączenie komputera pomija
jego kroki od razu.

Web, Electron i telefon pokazują jeden wspólny licznik „Updating · N of M done”
(`updateRunSummary`); postęp obejmuje sukcesy oraz zakończone błędy/blokady, pomija
kroki `skipped`. `begin()` planuje, zapisuje i uruchamia pierwsze kroki przed odpowiedzią,
więc pierwsza odpowiedź na Update all ma już kroki `running`; odpowiedź wykorzystuje
snapshot, z którego powstał plan, zamiast czytać wszystkie komputery drugi raz.
**Retry failed** (z id bieżącego przebiegu) ponawia jednym trwałym zapisem
dostępne kroki `failed` i `blocked`, pomija cele offline i zachowuje dotychczasowe
sukcesy. Ponowienie aktualizacji własnej aplikacji wymaga `confirm_restart`.
Zmiana mobilna pozostaje w JS/TS i korzysta z istniejącej ścieżki OTA.

Dołączony gateway i worker aktualizują się razem z aplikacją desktopową.
Plan uwzględnia gotową paczkę aplikacji także bez `available_version`. Wtedy
celem jest nowsze `updater_version`, a `ready` pozwala zlecić instalację aplikacji.

Gateway odpytywany co 2 sekundy wznawia zapisany przebieg po restarcie. Potwierdzenie
przyjęcia komendy nie kończy kroku: wymagany jest raport wyniku, nowa wersja i
zgodny protokół workera. Każda akcja ponownie sprawdza dotychczasowe uprawnienia.
Po błędzie gateway kontynuuje niezależne aktualizacje Canopy.
Każdy błąd i blokada mają powód oraz `Retry update`; ponowienie jednego kroku wymaga id bieżącego
przebiegu i indeksu kroku, zachowuje sukcesy i ponawia także zablokowane zależności.
`Update all` po zakończeniu tworzy aktualny plan; podczas pracy zwraca istniejący
przebieg bez drugiej kolejki. Odczyt postępu nie czeka na odpowiedź instalatora.
Automatyczna aktualizacja po Hello workera i równoległe Update all współdzielą
jedno trwałe polecenie; jego wynik nie ginie przez zastąpienie identyfikatora.
Zmiany przebiegu ogłaszają `updates_changed`. App updates pokazuje postęp,
pominięcia oraz wynik każdego kroku. Wskaźnik w stopce korzysta z tego samego stanu. Dla dostępnego celu limit
oczekiwania na potwierdzenie wyniku wynosi 35 minut.
Web i telefon wysyłają akcje `canopy_update_all`, `canopy_retry_failed` i `canopy_retry_step`.
Starszy gateway odrzuca te akcje. Pojedynczą aktualizację Canopy można nadal zlecić osobno.
Na nowym gatewayu także żądania zbiorcze ze starszych klientów obejmują wyłącznie Canopy.
Po odczycie starszego przebiegu gateway pomija kroki CLI. Zmiana identyfikatora przebiegu
chroni przed ponowieniem innej pozycji pod starym indeksem.

Kolejka obejmuje gateway binarny, workery binarne i obsługiwane aplikacje Canopy.
Gateway Docker/source i zewnętrzne workery mają krok `skipped` z powodem i wskazaniem instalatora.
Zajętość i odmowa uprawnień pozostają błędami lub blokadami z ponowieniem.
Worker przechodzi na wersję działającego gatewaya,
nawet gdy dla zewnętrznego gatewaya istnieje nowsze wydanie.
Pusty plan jest odrzucany bez zapisu przebiegu. UI ukrywa wtedy Update all;
zewnętrzne aktualizacje zachowują wersje i instrukcję pod ikoną informacji,
ze stanem „Managed externally” i podsumowaniem „Updates available outside Canopy”.
Na telefonie nowsza wersja wymagająca osobnej instalacji ma stan „Manual update”.
Na telefonie odrzucenie pustego planu uruchamia ponowny odczyt.
Jeśli odczyt potwierdza pusty plan, App updates pokazuje aktualny stan bez błędu połączenia.
Stary błąd spowodowany wyłącznie zewnętrznym gatewayem nie jest pokazywany,
gdy bieżący snapshot nie zawiera aktualizacji obsługiwanych przez Canopy.

Publiczne notatki serwerowego centrum pobiera BFF z ustalonej listy repozytoriów,
bez tokenów, z cache 60 sekund. Błąd pobierania ma przycisk Retry i nie blokuje
samej aktualizacji. Rozpoczęty krok zachowuje wersję początkową i docelową,
żeby zmiana najnowszego wydania nie zmieniła historii wybranej aktualizacji.

Settings → App updates oferuje **Update Canopy app** dla `installKind=desktop`.
Aktualizuje całą aplikację: Electron, dołączony runtime i worker. Desktop w trybie
zdalnym musi być sparowany z gatewayem i obsługiwać kanał sterowania z
[etapu 2 lokalnego frontendu](desktop-remote-frontend.md#wynik-etapu-2).
Workery binarne zachowują niezależny mechanizm opisany poniżej.

### Anulowanie aktualizacji

W popoverze **App updates** i w **Settings → App updates** administrator może
użyć **Cancel updates**, gdy binarny gateway ma stan **Waiting** w bieżącym
przebiegu **Update all**. Przycisk znika w chwili rozpoczęcia pobierania. Gateway
odrzuca także spóźnione żądanie wysłane ze starszego widoku.

Gateway zapisuje anulowanie własnego kroku i wszystkich kroków w stanie **Queued**
razem z wycofaniem zapowiedzi restartu. Od razu odblokowuje przyjmowanie nowych
tur i wznawia tury, które czekały na uruchomienie. Już rozpoczęte aktualizacje
na innych komputerach mogą się zakończyć. W szczegółach anulowane kroki mają
stan **Cancelled**. Aktualizację można ponownie zlecić ręcznie. Harmonogram
automatyczny wstrzymuje ponowną próbę tego wydania gatewaya do nowszego wydania
lub ręcznego uruchomienia.

Klient pokazuje akcję, gdy `GetUpdates` zwróci `can_cancel_update_run`. Wysyła
`canopy_cancel_update_run` przez `ManageUpdates` z id przebiegu w `desktop_request_id`.
Starszy gateway nie udostępnia tej akcji.

### Automatyczne aktualizacje

**Update preferences → Update all → Automatic updates** (web i Electron) to opcja właściciela,
domyślnie wyłączona. Telefon pokazuje ją w Settings → App updates → **Update preferences**
z nazwą podłączonego komputera: przełącznik zmienia ustawienie gatewaya tego komputera,
a nie aktualizacje OTA telefonu. Zmiana telefonu dotyczy wyłącznie JS/TS i nie wymaga nowego
runtime ani builda EAS. Zapis trafia do `UserSettings.app_updates.auto_update` gatewaya, który ją przyjął.
Config sync połączonych komputerów jej nie przenosi: każdy gateway decyduje o własnym Update all,
więc dwa komputery nie zlecają sobie nawzajem aktualizacji. Przełącznik widać, gdy
`UpdatesSnapshot.auto_update_supported` potwierdza obsługę; starszy gateway go nie pokazuje.

Po włączeniu gateway co minutę (`AutoUpdates` w `updates/auto.ts`) sprawdza, czy praca właściciela
jest wolna (`AutoUpdateStore.due`):

- żadna tura nie działa ani nie czeka w kolejce na podłączonym workerze,
- żadne zadanie w tle nie trwa na podłączonym workerze,
- żadna tura bota nie czeka ani nie działa,
- żadna tura nie zaczęła się ani nie skończyła w ostatnich 5 minutach.

Praca na workerze offline nie wstrzymuje aktualizacji, bo nie ruszy przed jego powrotem.
Gdy warunki są spełnione i sterowanie aktualizatorem jest gotowe, gateway wywołuje tę samą
ścieżkę co przycisk: `UpdateCenter.begin` z potwierdzonym restartem. Plan, kolejność, limity,
oczekiwanie workerów na koniec tur i wznawianie po restarcie są identyczne. Przebieg ma
`UpdateRun.automatic=true`. Automat nie sprawdza niewysłanych szkiców w otwartych klientach;
opis opcji mówi, że komputery restartują się bez pytania.

Automat nie startuje, gdy zapisany przebieg trwa albo pokazuje błąd (`failed`, `blocked`):
właściciel wybiera Retry lub Dismiss. Nie ponawia też celów, które poprzedni automatyczny
przebieg już próbował (rodzaj, komputer, worker i wersja). Błąd tej samej wersji czeka więc
na nowsze wydanie albo ręczne Update all. Kroki pominięte jako offline pozostają do zrobienia.
Ręczne Retry przejmuje przebieg i zdejmuje z niego znacznik automatyczny.
Wykrywanie wydań nie zmienia się: gateway, aplikacja i połączone komputery sprawdzają je
według swoich ustawień. Częstotliwość Never w aplikacji wyłącza automatyczne pobieranie,
więc automat widzi wtedy tylko wydania znalezione ręcznie.

## Dołączony gateway i worker

W trybie lokalnym aplikacja desktopowa zawiera własny gateway (`CANOPY_GATEWAY_ROLE=desktop`)
i własny worker. Oba aktualizuje bundle aplikacji, więc nie są osobnymi pozycjami. Snapshot
oznacza je addytywnymi polami `UpdatesSnapshot.gateway_bundled` i `WorkerUpdate.bundled`.
O tym decyduje gateway: rola `desktop` oraz capability `desktop_bundled` z WorkerLink Hello
(zapisana w `workers.capabilities`). UI nie zgaduje po nazwie ani `installKind`.

App updates reprezentuje oba elementy jednym wierszem aplikacji. Informacja pod
wersją wyjaśnia, że aktualizacja obejmuje jej gateway i worker. Update all obejmuje
także zewnętrzne workery podłączone do gatewaya desktopu. CLI agentów tego workera
mają osobne akcje w ustawieniach workera.

Dołączony gateway nie ma własnego kanału: zgłasza kanał swojego buildu (`releaseChannel`
wersji, np. nightly), ignoruje zapisany `updateChannel` i odrzuca akcję `channel`. Wcześniej
bez `CANOPY_UPDATE_CHANNEL` zgłaszał domyślne `stable`, choć aplikacja była na nightly.
Dołączony worker nie otwiera strumienia sterowania desktopu, więc nie dostaje zastępczego
stanu „Pair this desktop app…”, który dawał etykietę „Unavailable”.

Tryb zdalny i gateway serwerowy się nie zmieniają: rola `server` nie oznacza niczego jako
dołączonego, nawet gdy worker zgłasza `desktop_bundled`.

Wiersze (`UpdateItem`) mają stałą kolumnę akcji, także bez akcji, więc odznaki tworzą jedną
kolumnę, a pojawiająca się akcja ich nie przesuwa. Ikona, odznaka i akcja są wyrównane do linii
nazwy. Długa nazwa skraca się przed odznaką. „Up to date” ma postać wyciszonego tekstu,
a zielone „Updated” oznacza pomyślnie zakończony krok z ostatniej godziny.

## Zdalna aktualizacja aplikacji desktopowej

Właściciel gatewaya wysyła żądanie z App updates; nie wymaga ono administracyjnej
roli potrzebnej do aktualizacji samego gatewaya. Gateway przekazuje wyłącznie id
żądania i ewentualne force. `DesktopControlService` korzysta z tego samego pinned
TLS Network access i odwoływalnego poświadczenia desktopu co jego UI.
Osobne `DesktopWorkerService.Confirm` dowodzi posiadania credentialu własnego
workera tego samego właściciela. Samo `worker_id` ani `installKind` nie wystarcza.

Controller przekazuje żądanie przez prywatne IPC do Electron main. Tylko main
wywołuje `DesktopUpdates`; desktop sam pobiera wydanie swoim normalnym updaterem,
z własnego kanału. Gateway nie dostarcza binariów desktopu ani adresów feedu.
Lokalna próba przełączenia kanału musi się zakończyć przed zdalną
aktualizacją. Docelowy SemVer musi być ściśle nowszy, także gdy lokalnie pobrano
starszą paczkę. Zasady Developer ID/codesign i walidacja Squirrel na macOS pozostają
obowiązujące; brak podpisanego buildu wyłącza funkcję.

Desktop pokazuje powiadomienie o żądaniu. Po pobraniu ustawia barierę przyjmowania
pracy przez własnego workera. Blokuje też nowe tury inicjowane przez dostawcę.
Czeka na zakończenie bieżących tur, generacji tekstu, poleceń powłoki użytkownika
i operacji w toku przyjmowania. Zadania w tle mogą nadal działać. Jeśli przygotowanie
restartu się nie powiedzie, worker znów przyjmuje pracę i zachowuje te zadania.
App updates pokazuje „Restarts after its current turns end.”; **Restart now…** otwiera
potwierdzenie przerwania pracy. Force wymaga id tego samego oczekującego żądania.
Dopiero przy zamykaniu aplikacji do instalacji worker zapisuje w dzienniku powód
`worker_update` i zamyka łącze. Tak jak przy [aktualizacji binarnej](#wymiana-restart-i-rollback)
prosi o zakończenie zadań i wysyła `SIGTERM` do zweryfikowanych procesów.
Po 3 s wysyła `SIGKILL` do tych, które nadal działają. Krótszy czas zostawia
miejsce na zamknięcie dostawców w limicie 10 s kontrolera.
Restart instaluje cały bundle, uruchamia aplikację i odtwarza połączenie.
Nowy worker wysyła zapisane zdarzenia zakończenia zadań.
Na Windows aktualizacja lokalna oraz zlecona przez gateway lub połączony komputer
korzystają z tego samego cichego instalatora NSIS: bez kreatora i kliknięć użytkownika,
z automatycznym ponownym uruchomieniem Canopy oraz usług. Instalacja dla bieżącego
użytkownika zachowuje wybrany wcześniej katalog i nie wymaga UAC. Pierwsza instalacja
nadal używa kreatora z wyborem katalogu.
Nowe instalatory mają poprawione zliczanie procesów w Windows PowerShell 5.1:
wykrywają również dokładnie jeden proces pozostały w katalogu aplikacji. To usuwa
błąd sprawdzania, który mógł prowadzić do nieudanej wymiany starych plików z kodem 2;
sam kod nie potwierdza przyczyny konkretnej awarii. Szczegóły patcha i Windows smoke:
[desktop.md](desktop.md#automatyczne-aktualizacje-desktopu).

Desktop porównuje katalog aplikacji z wpisami NSIS dla bieżącego użytkownika
i dla wszystkich użytkowników. Osobny wpis maszynowy nie blokuje potwierdzonej
instalacji per-user. Instalator otrzymuje `/currentuser`, a desktop czeka na
potwierdzenie startu procesu. Wpis maszynowy dla tego samego katalogu,
`isAdminRightsRequired`, brak zapisu lub niemożność potwierdzenia instalacji
per-user blokują automatyczny restart. Zdalne żądanie raportuje `failed`, a
lokalnie **Update manually** pozwala wskazać zaakceptowany plik w Eksploratorze.
Gdy instalator jest niedostępny, **Retry app update** pozwala sprawdzić i pobrać
aktualizację z panelu błędu bez potwierdzania błędu przez **Dismiss**.

Jeżeli podczas oczekiwania na idle pobrano nowszą paczkę, desktop przed restartem
kończy bieżące sprawdzanie/pobieranie, blokuje następne i raportuje faktyczny cel instalacji.
Poświadczenie workera pozostaje osobne; worker nigdy nie wymienia sidecarów.

Overview przekazuje wersję dostępną, procent pobierania, waiting/restarting oraz
failed z przyczyną. Offline, brak parowania, starsza aplikacja bez funkcji lub
wyłączony updater blokują akcję z widocznym powodem. Nowych żądań nie kolejkujemy
dla offline; zaakceptowane wcześniej mają trwałe id i są deduplikowane przy reconnect.
Gateway zapisuje stan i komendę w `desktop_updates` (migracja `0058`) oraz audyt
żądania, force i wyniku: aktor, wersja, id i przyczyna. Lokalny journal jest osobny
dla poświadczenia desktopu; przerwana próba po restarcie kończy się błędem,
a start docelowej wersji po restarting — sukcesem. Nieczytelna historia blokuje
zdalne odtwarzanie, zachowując plik i możliwość uruchomienia aplikacji.

Po przerwaniu żądania i powrocie na starszej wersji komunikat podaje ostatni
zapisany etap (sprawdzanie, pobieranie, oczekiwanie na koniec pracy lub restart).
Jeśli aplikacja zdążyła zapisać końcowy błąd, po restarcie zachowuje jego powód.
Ustalenie, co wywołało zamknięcie aplikacji, wymaga
dodatkowych zdarzeń z [lokalnego logu desktopu](desktop.md#automatyczne-aktualizacje-desktopu).

**Check for updates** na gatewayu wysyła też `DesktopUpdateCommand.check` do każdej sparowanej,
podłączonej aplikacji (bez trwającego żądania, z włączonym updaterem; najwyżej raz na 10 s
na aplikację) i nie czeka na wynik: raporty przychodzą jako `desktop_update`. Wcześniej
sprawdzał tylko feed gatewaya, więc pozostałe aplikacje pokazywały „Up to date” do
własnego timera.

**Wspólne wykrycie wydania.** Gdy gateway albo jedna aplikacja zgłosi nowszą wersję
(`available_version`/`updater_version` powyżej uruchomionej), gateway prosi pozostałe
aplikacje na tym samym kanale, które jej jeszcze nie znają, o sprawdzenie własnego feedu,
raz na wydanie i aplikację; samodzielny gateway na tym samym kanale sprawdza się raz.
Te sprawdzenia pomijają cache metadanych. Gateway przekazuje wyłącznie sygnał,
nie listę wydań ani wersję: każda aplikacja nadal sama weryfikuje podpisany feed swojej
platformy, a paczka platformy może pojawić się później niż release. Po tym jednym
sprawdzeniu Update all obejmuje wszystkie aplikacje naraz.

Wiersz aplikacji wśród workerów (web, telefon, Settings) pokazuje jako cel tylko wersję
nowszą od uruchomionej (`appRowTarget`). `target_version` zakończonego żądania to historia:
po aktualizacji tej aplikacji inną drogą wyglądałby jak downgrade.

Tryb lokalny nie otwiera tego strumienia; połączone komputery używają osobnego kanału
aplikacji z dołączonym gatewayem ([niżej](#połączone-komputery)).

W Settings → App updates zdalny desktop pokazuje akcję
„Update Canopy app”, gdy własny updater zgłosi nowszą wersję. Dostępność zależy
od potwierdzonego kanału desktopu, nie od osobnego strumienia UpdateService workera
ani wersji gatewaya. Aktualny worker ma krótką informację, że aktualizuje się z aplikacją
i następne wydanie można zainstalować stąd. Brak połączenia pokazuje widoczne zalecenie
otwarcia aplikacji i ponownego połączenia; brak powiązania wskazuje parowanie lub
jednorazową aktualizację w App updates. Update all pomija niedostępny desktop z powodem,
a po przyjęciu żądania czeka na raport wyniku po restarcie.
`canopy.update.v1` nie zmienia się. Integracja gateway ↔ desktop zastępuje updater
na jego granicy; rzeczywisty podpis, instalację i restart trzeba sprawdzić na macOS
oraz Windows. Po ponownym uruchomieniu Windows ten sam journal zgłasza nową wersję
i `succeeded`, jeżeli odpowiada zapisanemu celowi.

Gateway i worker używają jednej wersji aplikacji z `CANOPY_VERSION` (wstrzykiwanej
podczas kompilacji; bez niej `0.0.0-dev`). `--version` wypisuje tę wersję bez
uruchamiania usług. Wersja aplikacji nie jest numerem protokołu.

## Połączone komputery

Lokalny status nigdy nie czeka na partnera. Jego ostatni snapshot pozostaje widoczny,
a zwykłe odświeżenie w tle ma limit 10 s. Loading/Waiting i „Waiting for {name}.
Local updates are ready.” nie oznaczają awarii łącza. Dopiero utrata liveness daje
Unavailable i „{name} is unavailable. Trying again automatically.”. Check for updates
sprawdza lokalnie i osobno planuje idempotentne sprawdzenia partnerów (120 s),
bez czekania na nie. Jawna instalacja u partnera ma limit 15 min; nie jest ponawiana
automatycznie. Czasy, limity współbieżności i circuit breaker opisuje
[zsumowany widok](linked-computers.md#zsumowany-widok).

Check for updates z telefonu i przeglądarki wysyła również `DesktopUpdateCommand.check`
do aplikacji tego komputera przez istniejący kanał `WatchAppControl`. Nie instaluje
ani nie restartuje aplikacji. Gateway scala równoległe żądania i wysyła najwyżej
jedno na 10 s; aktywne sprawdzanie, pobieranie lub żądanie aktualizacji ma pierwszeństwo.
Nowy desktop ogłasza `DesktopHello.update_checks` i raportuje `last_checked_at_ms`
z własnego harmonogramu, także przy sprawdzeniu ręcznym. Odpowiedź czeka do 30 s
na zakończony raport z nowszym czasem. Timeout lub starsza aplikacja zachowuje
ostatni wynik; sprawdzenia nie są odtwarzane po reconnect. Żądania partnerów
trafiają tą samą drogą do ich domów, z dotychczasowym sprawdzeniem właściciela.
Każdy wiersz Canopy pokazuje „Checked {time}”; brak czasu ze starszej aplikacji
oznacza „Check time unavailable”. Czas odświeżenia gatewaya nie zastępuje czasu aplikacji.
Telefon pokazuje czas sprawdzenia OTA od ostatniego uruchomienia aplikacji.
Podczas używania aplikacji i po powrocie do niej telefon sprawdza OTA co 15 minut,
pobiera zgodną aktualizację i ładuje ją przy następnym zimnym starcie
([mobile.md](mobile.md#wydania-mobilne-testflight-i-ota)).

Dotyczy wyłącznie aplikacji desktopowych w trybie lokalnym połączonych jako
[połączone komputery](linked-computers.md). Gatewaye serwerowe (Docker, binarka)
nie mają łącza, więc ta funkcja ich nie dotyczy. Update all na gatewayu Docker
aktualizuje obsługiwane workery, pomijając sam kontener.

**Kanał aplikacji.** Proces kontrolera desktopu w trybie lokalnym otwiera
`GatewayService.WatchAppControl` do własnego dołączonego gatewaya (loopback, token serwisowy)
i raportuje stan przez `ReportAppControl`. Gateway odrzuca te RPC dla ról innych niż `desktop`
oraz dla każdego tokenu urządzenia (telefon, sparowany desktop). Ten sam `RemoteAppUpdate` co
w trybie zdalnym wykonuje żądanie: własny updater, własny kanał i ustawienia, ściśle nowszy
podpisany SemVer i [te same warunki restartu](#zdalna-aktualizacja-aplikacji-desktopowej).
Zadania w tle kończy worker przy zamykaniu aplikacji.
Nie ma force ani downgrade'u z zewnątrz; **Restart now…** istnieje tylko lokalnie. Gateway trzyma
ostatni raport w pamięci (restartuje się razem z aplikacją); źródłem prawdy jest lokalny journal
aplikacji, który po restarcie zgłasza `succeeded` albo `failed` dla tego samego id żądania.
`DesktopUpdateState.ready` mówi, że aplikacja pobrała aktualizację i zainstaluje ją przy restarcie.
Pola `updater_phase`, `updater_version`, `updater_progress` i `updater_error` niosą stan własnego
updatera aplikacji (sprawdzanie, pobieranie z postępem, pobrana wersja, błąd) niezależnie od żądania,
więc wiersz połączonego komputera pokazuje to samo co „This Canopy app”. Journal ich nie zapisuje,
a sam postęp aplikacja raportuje najwyżej raz na sekundę (ostatnią wartość zawsze). Gateway w trybie
zdalnym zeruje je przed zapisem do `desktop_updates`. Starsza aplikacja ich nie wysyła: wiersz wygląda
wtedy jak wcześniej (wersja docelowa z `available_version`). `target_version` zakończonego żądania nie
jest już celem wiersza; liczy się tylko wersja nowsza od bieżącej. Centrum aktualizacji web to jeden
współdzielony stan na kartę (wskaźnik w pasku bocznym i App updates); czyta co 2 s tylko,
gdy któryś komputer pobiera aktualizację, poza tym po zdarzeniach opisanych wyżej.
Nowe pola `DesktopUpdateCommand`: `requested_by` (nazwa komputera w powiadomieniu „MacBook
requested an app update…”) i `check` (samo sprawdzenie feedu, bez instalacji).

**Łącze.** Gateway z kanałem aplikacji ogłasza capability **`remote_app_update`** w `NodeHello`.
`canopy.link.v1.ComputerUpdateService` ma dwie metody przenoszone istniejącym
`remote_request`: `GetComputerUpdates` (snapshot domu: jego aplikacja w `UpdatesSnapshot.app`,
workery i CLI, bez jego partnerów i bez przebiegu Update all) oraz `RequestComputerUpdate`
(`app`, `check`, `worker`). `ManageUpdates` wywołuje je akcjami `computer` i `computer_check`
z `node_id` albo `worker` z kwalifikowanym id workera. Dom obsługuje je tylko na bezpośrednim łączu, gdy obie strony
ogłosiły capability; relay ich nie przenosi (`RELAY_METHODS`). `COMPUTER_LINK_PROTOCOL` zostaje 1.

**Weryfikacja u domu.** Wołający musi być bezpośrednio sparowanym komputerem tego właściciela
(`store.peer`); inaczej `PermissionDenied`. Dom nie ufa wersjom z widoku wołającego: aplikacja
sama sprawdza feed swojego kanału, a wyłączony updater, brak kanału aplikacji albo trwający
Update all na domu odrzucają żądanie z czytelnym powodem. `worker` dotyczy wyłącznie binarnego,
niedołączonego workera domu i przechodzi przez zwykłe, administracyjne `ManageUpdates`. Łączem
nie przechodzą adresy feedów, binaria, sekrety ani zgody na downgrade.

**Audyt.** A zapisuje `computer.update.sent` (węzeł, akcja, worker). B zapisuje
`computer.update.received`, a dla aplikacji także `desktop.update.request` (węzeł wołającego,
id żądania) i jednokrotnie `desktop.update.outcome` (wynik po restarcie).

**Widok na A.** `UpdatesSnapshot.computers` (`ComputerUpdate`) zawiera każdy połączony komputer:
nazwę, wersję aplikacji z ostatniego handshake'u, obecność łącza i powód, gdy nie da się go
aktualizować stąd („Update Laptop on that computer.” dla partnera bez capability albo
pośredniego). Dla bezpośrednich partnerów z capability A dołącza ich snapshot (limit 3 s; partner,
który nie odpowie, jest pokazywany bez niego). Id workerów są kwalifikowane węzłem domu, więc
akcje na workerach i CLI B trasują się jak inne wywołania. CLI partnera aktualizuje istniejące
trasowane `InstallCli` (wymaga wspólnej konfiguracji). Check for updates na A prosi aplikacje partnerów
o sprawdzenie ich feedów. Podczas restartu B jego obecność to `updating` (ogłoszona przed
zamknięciem), więc UI pokazuje „Restarting”, a nie błąd; po powrocie snapshot ma nową wersję.

**Update all.** Plan dodaje krok `computer` dla każdego połączonego, bezpośredniego partnera
z capability, który jest online, ma aktywny kanał aplikacji i nowszą dostępną wersję. Te kroki
mogą działać równolegle, po zakończeniu aktualizacji workerów danego partnera.
Własna aplikacja A restartuje się dopiero po tych krokach, więc łącze A
przetrwa restart B i A widzi powrót B. Krok zapisuje id żądania u B; kończy się, gdy B wróci
na łącze z wersją co najmniej planowaną albo zgłosi `succeeded` dla tego id.
Przy błędzie B gateway zapisuje powód i kontynuuje niezależne aktualizacje Canopy.
Jeśli B pozostaje online i czeka na zakończenie tur przez 35 minut, krok kończy się błędem
z możliwością ponowienia.
Workery partnera wchodzą do Update all A z kwalifikowanymi id domu przez `RequestComputerUpdate.worker`.
Po restarcie A wznawia zapisany krok aplikacji i sprawdza wersję.

**Jednorazowo.** Oba komputery muszą mieć wersję z tą funkcją, zanim zdalna aktualizacja zadziała;
starszy partner jest pokazywany z wersją i „Update on that computer”, bez akcji.

## Niezależny kanał ratunkowy

`proto/canopy/update/v1/update.proto` definiuje zamrożony
`canopy.update.v1.UpdateService`. Gateway wystawia go na tym samym porcie
HTTP/2 co WorkerLink, pod osobną ścieżką usługi. Zdalne workery korzystają ze wspólnego
listenera Network access i pinu zapisanego przy enrollment. Osobny port nie
zwiększyłby odporności na niezgodne kontrakty, a wymagałby dodatkowych reguł proxy
i firewalla. Worker inicjuje oba niezależne połączenia, również za NAT-em.

| RPC / endpoint | Dostęp i odpowiedź |
|---|---|
| `Check` bez Authorization | Tylko zdrowie gatewaya, jego wersja i zakresy protokołów. Nie ujawnia workerów, poleceń ani assetów. |
| `Check` z credentialem | Dodatkowo werdykt zgodności dla podanego workera. |
| `Watch` | Credential workera w `Authorization: Bearer …`; natychmiastowy werdykt, następnie polecenia i heartbeat. Rozwiązanie release nie blokuje pierwszego werdyktu. |
| `Report` | Uwierzytelniony postęp/wynik przypisany do identyfikatora polecenia. Stary raport nie nadpisze nowego polecenia. |
| `FetchArtifact` | Uwierzytelniony strumień zweryfikowanej binarki workera wyłącznie dla wersji działającego gatewaya i wskazanej platformy. |
| `GET /healthz` | Anonimowe `{healthy, version}`, HTTP 200/503, bez cache. Przy h2c wymaga HTTP/2; listener TLS obsługuje także HTTP/1.1. |

`worker_id` musi odpowiadać credentialowi. Unieważnienie/rotacja credentialu lub
archiwizacja workera zamyka kanał; heartbeat ponownie sprawdza uprawnienia.
Gateway ponawia kontrolę także wtedy, gdy worker nie odbiera danych. Jeżeli
w kolejce czeka już werdykt, kolejny heartbeat nie dodaje zdarzenia. Kolejka
mieści osiem zdarzeń. Przy przepełnieniu strumień kończy się błędem
`Unavailable`, a worker po ponownym połączeniu może odebrać trwałe polecenie.
Anulowanie, zastąpienie połączenia i cofnięcie dostępu usuwają kolejkę
i zatrzymują zegar także podczas oczekiwania na odbiorcę.
Poświadczenia nie trafiają do manifestów, adresów pobierania ani plików usługi.

`WORKER_LINK_PROTOCOL`, `MIN_WORKER_LINK_PROTOCOL` i `UPDATE_PROTOCOL` są w
`packages/domain/src/release/protocol.ts`. Obecnie wszystkie wynoszą 1. Worker
wysyła zakres `[min_worker_link_protocol, worker_link_protocol]` także w
WorkerLink `Hello` (nowe pola 760 i 761). Gateway dopuszcza połączenie, gdy oba
dodatnie zakresy mają wspólny numer. Brak negocjacji (0) jest niezgodny;
WorkerLink zwraca `FailedPrecondition` z zakresem i wskazaniem UpdateService.
Aktualizator działa niezależnie od tego handshake i konfiguracji dostawców.

Reguły utrzymania v1: wyłącznie nowe opcjonalne pola i RPC, bez zmiany znaczeń,
typów ani numerów istniejących pól. Nie usuwać v1 przy kolejnej wersji WorkerLink.
Nie importować do niego wiadomości WorkerLink ani UI. `UPDATE_PROTOCOL` pozostaje
1; zmiana łamiąca WorkerLink zwiększa jego własny numer. Nowe stany postępu są
tekstowe; stary serwer je przyjmuje, stary klient pokazuje bezpieczny stan
zastępczy. Nieznana zgodność nie może otworzyć WorkerLink. Nieznany rodzaj
instalacji jest zarządzany zewnętrznie.

Worker sprzed wprowadzenia UpdateService wymaga **jednej ręcznej aktualizacji**.
Nie ma możliwości zdalnego dodania kanału do procesu, który go jeszcze nie zna.

## Release i mirror

### What's new po aktualizacji

Przy starcie klient zapamiętuje wersję uruchomionej aplikacji i ostatni zakres
aktualizacji. Po przejściu na wyższą wersję SemVer w dolnym rogu pojawia się
„Updated to …” z numerem wersji, akcją „View changes” i przyciskiem zamknięcia.
Na wąskim ekranie aplikacja rezerwuje pod treścią miejsce na powiadomienie,
żeby przyciski kompozytora pozostały dostępne.
„View changes” otwiera notatki. Ostatni zakres From … to … pozostaje dostępny
po zamknięciu powiadomienia i po restarcie.
Pierwsza instalacja, nieznana poprzednia wersja i downgrade tylko ustawiają
nową bazę, bez pokazywania historii. Buildy development nie zmieniają bazy.

Zapis korzysta z `DeviceViewPreferences` z #583 w oddzielnym zakresie
aktualizacji, bez synchronizacji konta: web ma localStorage per gateway,
desktop `app-update-history.json` we własnym profilu Electron, telefon plik
preferencji per instalacja, niezależny od parowania. Desktop używa wersji
z `app.getVersion()`, web wersji swojego buildu, mobile wersji bundla JS
(`CANOPY_VERSION`), więc OTA i aktualizacja sklepowa trafiają w ten sam przepływ.
Aktualizacja połączonego komputera nie wywołuje własnego powiadomienia.

Settings → App updates udostępnia „What's new” także później. W web i Electronie
podsumowanie w stopce prowadzi do nieobejrzanych notatek.
Widok zawiera zgrupowany ostatni zakres albo bieżące i 9 wcześniejszych wydań
tego samego kanału; nie podaje wersji nowszych niż uruchomiony build.
Puste dane, brak bieżącego wydania, ucięta historia oraz błąd sieci mają jawne
komunikaty, Retry i odnośnik do GitHub Releases.
Awaria notatek nie blokuje aplikacji ani aktualizacji.

W web i Electronie przełącznik „Since update” / „Recent releases” wybiera widok.
„Since update” zaczyna się nagłówkiem aktualizacji: poprzednia i zainstalowana
wersja, ścieżka z kropką dla każdego wydania w zakresie (przy ponad 10 wydaniach
środek zwija się do „+N”), kanał, liczba wydań i zakres dat. Nagłówek ma kolor
ikony kanału: Nightly fioletowy, Beta bursztynowy, Stable neutralny.
Pod nim filtry All, New, Improved i Fixed z licznikami zawężają listę;
filtr wraca do All po zamknięciu panelu. Lista ma sekcje rodzaju zmian ze znakiem
(plus, strzałka w górę, ptaszek) i licznikiem. W sekcji wpisy są zgrupowane
po scope w kolejności pierwszego wystąpienia; wpisy bez scope trafiają do „Other”.
Jeżeli wpis ma numer PR-a, kliknięcie opisu lub numeru otwiera PR.
Na wąskim kontenerze nazwa obszaru stoi nad wierszami.
„Recent releases” to oś czasu: wydanie ma datę, podsumowanie liczby zmian
i oznaczenia Installed oraz Previous. Odcinek osi z ostatniej aktualizacji jest
wyróżniony, a zainstalowane wydanie jest rozwinięte.

W obu widokach wpisy **New** mogą mieć osobny odnośnik **Try it** do funkcji
albo **Try example** do przykładu w [Explore Canopy](onboarding.md).
Na przykład wpis o edytorze przepływów prowadzi do przykładu codziennego
przeglądu zmian. Otwarcie przykładu nie uruchamia przepływu.
Cele określa klient w `apps/web/src/lib/features/updates/feature-links.ts`
według numeru PR-a, a dla rozpoznanych obszarów także według dokładnej nazwy
obszaru. Opis ani adres z notatek nie wyznaczają celu wewnątrz aplikacji.
Wpis bez znanego celu, poprawka lub zmiana wydajności zachowuje samą notatkę
i ewentualny link do PR-a. Bezpośredni odnośnik do widoku znika, gdy właściciel
wyłączył jego moduł albo gateway nie obsługuje tego widoku.

### Strukturalne notatki wydań

`https://itsoltech.github.io/canopy/releases/notes-v1.json` zawiera do 200 wersji
na kanał z datami i wpisami New (`feat`), Improved (`perf`) oraz Fixed (`fix`).
Klient notatek czyta wyłącznie Pages, z istniejącym cache 15 min i ETag;
awaria nie uruchamia fallbacku do API GitHuba. Dekoder sprawdza schemat,
daty, wersje, limity, duplikaty i URL-e PR-ów w repozytorium Canopy.
Pełne treści nadal żyją w GitHub Releases, bez commitowanego CHANGELOG-a.

Web pobiera publiczny, stały zasób przez `GET /api/updates/whats-new` w BFF,
bez parametrów ani odczytu poświadczeń gatewaya. Desktop używa typowanego
IPC `canopy:release-notes` z kontrolą nadawcy i originu, telefon czyta Pages
bezpośrednio. Nie rozszerzamy CSP renderera. Starsze wersje bridge'a mogą
korzystać z BFF; własny numer desktopu nadal pochodzi z jego statusu.

Zakres aktualizacji to `(poprzednia wersja, bieżąca wersja]` na kanale
uruchomionego buildu. Agregacja porządkuje grupy New, Improved, Fixed,
a wewnątrz nich najnowsze zmiany. Deduplikuje po numerze PR-a lub scope
i podsumowaniu, gdy brak numeru. Promocje powtarzają skumulowane notatki;
wpisy znane z poprzedniego kanału są odejmowane. Notatki innych kanałów
nie zapowiadają zmian nieobecnych w uruchomionym buildzie. Ucięta historia
oraz brak bieżącego wydania w snapshotcie mają jawny stan niekompletności.

### Indeks pobrań

Źródło domyślne: `https://itsoltech.github.io/canopy/releases/v1.json`.
Wersjonowany indeks (`schema: 1`, `releases`) zawiera tag, flagę prerelease,
czas publikacji, notatki i nazwy oraz URL-e assetów, w tym `manifest.json`.
Feed `nightly` widnieje w indeksie wyłącznie przy wydaniach nightly.
Nie zastępuje manifestu, hashy ani weryfikacji podpisów instalatora i przypiętego TLS.
Klient odrzuca drafty, duplikaty tagów, nieznany schemat, błędne daty i niebezpieczne URL-e.
Manifest musi wystąpić dokładnie raz w metadanych każdego wydania w indeksie.
Dla domyślnego źródła jedynym dozwolonym adresem manifestu jest
`https://github.com/itsoltech/canopy/releases/download/<tag>/manifest.json`.
Ta sama reguła obowiązuje resolver binarek po fallbacku do REST API. Resolver
sprawdza zgodność wersji manifestu z tagiem; mirror i klienci weryfikują SHA-256 binarki.

Tylko niedostępny lub błędny indeks uruchamia fallback do publicznego REST API.
Brak kanału lub dokładnego tagu w poprawnym indeksie nie wywołuje API.
Jawny mirror `baseUrl` zachowuje układ API; może wskazać własne `indexUrl` i lokalizację
manifestu. Konfiguracja mirrora jest decyzją o zaufaniu do jego metadanych.
Cache metadanych trwa 15 min; po jego wygaśnięciu klient wysyła `If-None-Match`,
a `304` zachowuje poprzednią treść. Równoległe żądania tego samego URL-a są scalane.
Ręczne sprawdzenia i sygnał wykrycia nowego wydania omijają TTL udanych odpowiedzi,
cache błędów oraz przerwę po awarii indeksu. Wysyłają `Cache-Control: no-cache`,
zachowując `If-None-Match`: serwer może potwierdzić aktualność odpowiedzi przez `304`.
Jeśli indeks nadal nie działa, odświeżane są wszystkie odczytywane strony API.
Udana próba aktualizuje wspólny cache dla kolejnych automatycznych sprawdzeń.
Manifest konkretnego, niezmiennego wydania ma cache w resolverze; błędy nie zostają w nim.

`403` z `x-ratelimit-remaining: 0` lub `retry-after`, a także `429`, zatrzymuje
żądania całego hosta API do późniejszego z resetu i Retry-After (minimum 60 s).
UI pokazuje neutralne „Checks paused” oraz „GitHub is limiting update checks from this network.
Next check at ….” z czasem i strefą. Ręczne/zdalne ponowienia nie omijają blokady;
automatyczne sprawdzanie wraca po resecie. Never nadal wyłącza automatyczne próby desktopu.
Gotowy instalator pozostaje dostępny. Raport partnera przekazuje komunikat istniejącym
`updater_error` bez zmiany faz ani protokołów; nowy klient mapuje go na stan neutralny.
Cache i backoff są procesowe, restart procesu je zeruje. Stare klienty nadal używają API.
Notatki Claude/Codex nadal pochodzą z API dostawcy, ale współdzielą ten sam cache,
ETag i backoff hosta w BFF. Telefon czyta notatki konkretnej wersji z indeksu.

Kanały: `stable` wybiera najwyższe stable, `beta` najwyższe ze stable/beta,
`nightly` najwyższe nightly. Resolver porównuje SemVer i uwzględnia kolejne strony katalogu.
`vX` / `vX.Y` wybierają najwyższe stable z prefiksem, `vX.Y.Z` wskazuje dokładny stabilny tag
(mirror może zachować również tagi `X.Y.Z`). Drafty i release bez `manifest.json` są pomijane.
Pipeline przygotowuje `manifest.json` na ukrytym drafcie, najpierw z binariami gatewaya/workera,
potem z instalatorami desktopu. Release staje się publiczny dopiero po wgraniu i weryfikacji
wszystkich wymaganych assetów oraz feedów kanału dla macOS, Linux i Windows
([release.md](release.md)). Wpisy binariów pozostają takie same.
Gateway pobiera manifest swojej konkretnej wersji również dla prerelease; nie zastępuje go
manifestem nowszego nightly. Protokół UpdateService pozostaje bez zmian.

Numer SemVer wyznacza kolejność binarek w obrębie jednego kanału. Przy przejściu między
stable, beta i nightly kandydat musi zawierać commit uruchomionej wersji lub wskazywać
ten sam commit. Dotyczy to również stabilnego wydania wybranego z kanału `beta`.
Gateway pomija taki cel, gdy porównanie go odrzuci, i stosuje tę samą regułę dla poleceń
automatycznych, zapisanych i ręcznych. Worker sprawdza polecenie samodzielnie, również
od starszego gatewaya. Aktualizator weryfikuje regułę ponownie przed wymianą binarki.
`force` i `allow_downgrade` nie pozwalają zainstalować starszego lub rozbieżnego kodu.
Jawna zgoda na niższy SemVer przy zmianie kanału nadal obowiązuje, nawet gdy commit
docelowy przechodzi porównanie. Supervisor nadal może przywrócić `.bak` po nieudanym starcie.

Porównanie używa endpointu `/compare` tego samego źródła wydań i współdzieli z nim
cache oraz limity REST API. Bieżącą wersję identyfikuje niezmienny tag `v<wersja>`.
Kandydat jest identyfikowany pełnym SHA z manifestu, jeśli jest dostępny, albo swoim
tagiem. Brak potwierdzenia historii wstrzymuje zmianę kanału także wtedy, gdy gateway
ma binarkę w cache. W obrębie kanału worker nadal może pobrać aktualizację wyłącznie
z mirrora gatewaya, bez dostępu do REST API. Przy `CANOPY_RELEASE_BASE_URL` sprawdzenie
zmiany kanału wymaga obsługi `/compare` przez mirror; ustaw adres osobno na workerze,
jeżeli ma korzystać z tego samego źródła zamiast domyślnego API GitHuba.

**`latest` oznacza teraz stable**, a stare zapisane `updateChannel: "latest"` gateway przy
starcie zapisuje jako `stable`. Zmienna środowiskowa `latest` i żądania starszych klientów
także są normalizowane do stable. Nie publikujemy już rolling GitHub release/tagu `latest`
ani buildów `X.Y.Z-main.<sha7>`. Settings → App updates → Update preferences pozwala wybrać trzy kanały
lub wpisać stabilny pin. Nightly z dev, beta z next i stable z main opisuje [release.md](release.md).
Harmonogram nightly przypada na minutę 40 każdej godziny UTC. Pierwszy udany Push CI na `dev`
uruchamia dodatkowe odliczanie 30 minut. Kolejne zmiany nie przesuwają terminu.
Po tym czasie automat sprawdza, czy trzeba wydać najnowszy commit z udanym Push CI. Możliwy jest też
ręczny dispatch. Wydanie wymaga zmian wpływających na wersję. Kolejka i buildy mogą
opóźnić dostępność aktualizacji. Nightly, beta i stable wydają SHA zapisane na początku przebiegu
(lub `expected_sha` dispatchu), także gdy gałąź otrzyma kolejne commity podczas checków.
Tag, buildy i manifest wskazują ten sam commit; późniejsze zmiany zbiera kolejny przebieg.
SHA usunięty z historii gałęzi przez force push jest odrzucany przed wydaniem.

Resolver pobiera asset `manifest.json`, schemat 1:

```json
{
  "schema": 1, "version": "2.1.0", "channel": "stable",
  "commit": "abcdef0", "published_at": "2026-11-03T00:00:00Z",
  "protocol": { "worker_link": 1, "update": 1 },
  "assets": [{
    "app": "worker", "os": "linux", "arch": "x64",
    "name": "canopy-worker-linux-x64",
    "url": "https://github.com/itsoltech/canopy/releases/download/v2.1.0/canopy-worker-linux-x64",
    "sha256": "<64 znaki hex>", "size": 123456
  }]
}
```

Nazwy niekompresowanych binarek: `canopy-{gateway|worker}-{os}-{arch}`
(`linux|darwin|windows`, `x64|arm64`, `.exe` na Windows). Pipeline publikuje także
`checksums.txt`; runtime weryfikuje rozmiar i SHA-256 bezpośrednio z manifestu.
Manifest może zawierać także instalatory desktop z własnymi nazwami; aktualizator
gatewaya/workera nie wybiera tych assetów.
Desktop ma osobną politykę: Settings → App updates zapisuje kanał w lokalnym
`userData/app-updates.json` Electrona, bez wywołania gatewaya i bez zmiany kanału
gatewaya ani workera. Jedna aplikacja Canopy ma wspólne dane dla wszystkich kanałów.
Stable dopuszcza stable, Beta dopuszcza stable i beta, a Nightly wyłącznie nightly.
Resolver porównuje SemVer oraz historię commitów. Wydanie musi zawierać kod z uruchomionego
buildu. Nightly może przejść do bety o niższym SemVer po potwierdzeniu tego samego lub nowszego kodu.
W lokalnym desktopie nowy instalator zawiera też nowy
runtime gatewaya/workera — ich jawne polityki aktualizacji pozostają niezależne.
Semantyka feedów i migracja starych instalacji: [desktop.md](desktop.md#automatyczne-aktualizacje-desktopu).

Wszystkie adresy upstream i przekierowania muszą używać HTTPS. Jawny wyjątek HTTP
jest dostępny tylko w opcjach testowych, nie przez zmienną środowiskową.

Gateway przechowuje manifest własnej wersji oraz binarki workerów w cache
adresowanym SHA-256. Równoległe żądania współdzielą pobieranie; każde ponowne
użycie pliku sprawdza jego hash. Przed własną aktualizacją zapisuje wybrany
manifest oraz pobiera assety platform znanych workerów binarnych, aby przesunięcie
retencji starszych nightly nie odebrało im aktualizacji. Cache zachowaj między restartami.
Workery preferują `FetchArtifact`, więc nie potrzebują dostępu do internetu.
Przy zimnym cache gateway musi mieć dostęp do release; awaria mirrora kończy
próbę czytelnym błędem i pozostawia bieżącą binarkę.

Gateway sprząta ten cache przy starcie i po operacjach mirrora. Zachowuje do trzech
wydań według czasu zapisu manifestu, zawsze chroniąc uruchomioną wersję oraz obie
wersje z trwałego rekordu `.update.json` (poprzednią do rollbacku i cel aktualizacji).
Wybrany cel jest dodatkowo chroniony od rozpoczęcia próby aktualizacji; po udanej
wymianie binarki ochrona trwa do zamknięcia procesu. Nieudana próba zwalnia tę
ochronę dopiero po wykluczeniu oczekującej wymiany w trwałym rekordzie; nieczytelny
rekord zachowuje ochronę. Chronione wydania mogą przekroczyć limit trzech.

Usuwane są wyłącznie stare, kompletne `manifest-<wersja>.json` i zwykłe pliki
SHA-256 nieużywane przez manifesty zachowanych workerów. Współdzielone hashe zostają.
Sprzątanie i operacje mirrora wzajemnie się wykluczają, więc nie kasuje plików
w trakcie pobierania lub weryfikacji. Strumienie `FetchArtifact` i instalatora
czytają chronioną wersję uruchomionego gatewaya, także po zakończeniu operacji mirrora.
Pliki częściowe `.part`, tymczasowe, symlinki, katalogi i inne nazwy pozostają nietknięte.

Brak pliku manifestu oznacza brak kompletnego wpisu danej wersji w cache, więc
nie blokuje sprzątania pozostałych wydań i nie zajmuje miejsca w limicie. Dotyczy
to także nieopublikowanych buildów development i wersji rollbacku nigdy wcześniej
niezapisanych w tym mirrorze. Mirror zapisuje manifest przed artefaktami; brak wpisu
nie zapewniał obsługi tej wersji offline. Sprzątanie nie pobiera brakujących manifestów
z sieci. Istniejący, lecz błędny manifest cache wstrzymuje sprzątanie przed usuwaniem;
błąd odczytu/usunięcia daje ostrzeżenie, bez przerwania aktualizacji. Limit dotyczy
liczby wydań, nie bajtów; liczba platform i chronione wydania mogą zwiększyć zajętość.
Nie obejmuje pozostałości częściowych pobrań po awarii. Koordynacja działa w jednym
procesie gatewaya: osobne procesy muszą mieć osobne katalogi cache. Nie sprząta
executable ani jego `.bak`, `.next` lub rekordu aktualizacji obok binarki.

### Podpis manifestu

W Etapie 1 `ReleaseSource` przyjmuje starsze wydania bez podpisu. Jeśli katalog wymienia
`manifest.json.sig` i updater ma przypięte klucze, pobiera podpis i weryfikuje dokładne bajty
manifestu przed odczytem adresów i SHA-256 binariów. Błędny format, nieznany identyfikator klucza,
niezgodny podpis lub błąd pobrania podpisu przerywa aktualizację. Dla oficjalnego źródła oba pliki
muszą pochodzić spod tego samego tagu. Rejestr produkcyjny jest początkowo pusty. W tej konfiguracji
domyślny resolver pomija podpis, także gdy katalog go wymienia. [Format pliku i konfiguracja kluczy](release.md#podpis-wydawcy)

Gateway stosuje tę samą weryfikację przy pobieraniu manifestu dla mirrora workerów.
Prywatny cache dyskowy zachowuje dotychczasowy format i pozwala domyślnie obsłużyć
zachowane wydanie offline. Przy trafieniu w ten cache mirror ufa zapisanej kopii i pomija odczyt
katalogu wydań. Worker nadal sprawdza rozmiar i SHA-256 pobranej binarki.

Opcja biblioteki `requireSignature: true` wymaga obecności podpisu i co najmniej jednego
zaufanego klucza. W tym trybie mirror po restarcie wymaga ponownego pobrania i weryfikacji,
ponieważ lokalny plik zawiera tylko przetworzony manifest. Planowany Etap 2 włączy wymaganie podpisu
po wdrożeniu kluczy i podpisanych wydań. Do tego czasu usunięcie wpisu podpisu z katalogu
pozwala przedstawić wydanie jako niepodpisane.

## Wymiana, restart i rollback

1. Administrator aktualizuje gateway w **Settings → App updates**.
   Gateway sprawdza kanał co 15 minut; akcje zarządzania wymagają roli `admin`.
   Kanał zapisuje się w istniejącym `user_settings.settings.updateChannel`.
2. Od przyjęcia aktualizacji gateway zapisuje nowe tury i polecenia rozpoczęcia
   pracy w trwałych kolejkach. Czeka na bieżące tury workerów i botów, pobiera
   wydanie i weryfikuje je. Kolejki ruszają po restarcie albo po niepowodzeniu
   aktualizacji. Gateway wymienia własną binarkę przed wysłaniem workerom
   poleceń przejścia na tę wersję. Przy zamykaniu zarówno serwerowy gateway, jak i lokalny
   gateway Desktopu przestają czekać na odczyt statusu worktree w okresowym przeglądzie.
   Rozpoczęte usunięcie worktree lub gałęzi jest rozliczane jak dotychczas. Po starcie
   gateway ponownie sprawdza stan worktree. Gdy zamykanie zadania trwa dłużej niż
   5 sekund, log gatewaya podaje nazwę zadania, a po jego zakończeniu także czas oczekiwania.
3. Po restarcie worker otwiera Watch. Gateway zapisuje trwałe polecenie przejścia
   na **swoją uruchomioną wersję**; zastępuje polecenie do poprzedniej wersji.
   Offline worker odbierze je przy następnym połączeniu. Ręczne **Update worker**
   i **Update all** pozwalają ponowić próbę. Nie ponawia automatycznie błędu lub
   rollbacku i nie wykonuje automatycznego downgrade.
4. Worker zamyka przyjmowanie nowych tur i czeka na zakończenie rozpoczętych
   tur, generacji i operacji w toku przyjmowania. Przy zmianie stanu odświeża
   opis `waiting_idle` w istniejącym polu `reason`, łącznie z liczbą zadań w tle,
   które zatrzyma przed restartem. Raport nie zawiera treści poleceń.
   Opóźniony raport oczekiwania nie cofa zapisanego etapu pobierania lub restartu.
   Limit domyślny to 30 minut. Przekroczenie limitu
   odracza aktualizację, odblokowuje pracę i wymaga ponowienia. Akcja [Update now](#update-now)
   przerywa tury, zachowując kontrolę bezczynności przed instalacją. Po błędzie
   worker odtwarza niepotwierdzone polecenia przez ponowne połączenie WorkerLink.
   Jeśli gateway był niedostępny podczas wysyłania raportu o błędzie aktualizacji,
   worker ponawia sam raport na kanale aktualizacji, z identyfikatorem tej samej próby.
   Użytkownik może potem ponowić aktualizację z centrum aktualizacji.
5. Zweryfikowane bajty trafiają do pliku `.next` obok executable (ten sam system
   plików), są synchronizowane, otrzymują prawa wykonania, poprzedni plik zostaje
   jako `.bak`, a atomowy rename podmienia executable. Manifest, rozmiar i SHA
   muszą być poprawne **przed** dopuszczeniem wykonania. Niższy SemVer wymaga jawnego
   `allow_downgrade` administratora oraz dozwolonego przejścia między wydaniami opisanego
   powyżej. Stan i identyfikator polecenia zapisuje
   prywatny plik `.update.json` obok binarki.
6. Po zweryfikowaniu binarki i ponownym sprawdzeniu bezczynności worker utrwala powód
   `worker_update` w dzienniku i zamyka stare łącze. Wysyła `SIGTERM` do zweryfikowanych
   procesów należących do harnessów z zadaniami w tle. Zadania wykonywane wewnątrz
   harnessu dostają jego polecenie zatrzymania. Po 30 s worker wysyła `SIGKILL`
   do nadal działających procesów z tego zakresu i zamyka harnessy. Jeśli praca
   skończy się wcześniej, restart może nastąpić od razu. Nowy worker odtwarza
   zdarzenia końca z dziennika, a gateway zapisuje informację w każdym dotkniętym
   wątku i wznawia kolejkę. Dotyczy samodzielnych workerów aktualizowanych przez
   kanał aktualizacji.

Zatrzymywanie procesów z weryfikacją tożsamości działa na Linuksie z `pidfd`
i macOS 14.2 lub nowszym. Na Linuksie worker korzysta z delegowanej grupy cgroup,
jeśli jest dostępna, a poza nią z własnej sesji procesów i potwierdzonych potomków.
Gdy worker nie może przypisać konkretnego procesu do harnessu, prosi harness
o zakończenie zadania. Dotyczy to też procesów, które przed sprawdzeniem odłączyły
się od drzewa i sesji.

Przed odczytem `.update.json` aktualizator zakłada wyłączną blokadę `flock` na
katalogu `.update.lock` obok binarki. Trzyma otwarty deskryptor aż do zakończenia
wymiany i sprzątania. Po `SIGKILL`, awarii procesu lub restarcie hosta jądro
zwalnia blokadę. Kolejna próba może zająć pozostawiony katalog. Jeżeli rekord
oczekuje na start, aktualizator pozostawia pliki kandydata i rollbacku.
W przeciwnym razie usuwa pozostałe po przerwanym pobieraniu lub kopiowaniu zwykłe
pliki `<binarka>.<UUID>.next` i `<binarka>.<UUID>.backup`.

W starszej wersji `.update.lock` jest pustym plikiem utworzonym na wyłączność.
Przy pierwszym napotkaniu takiego pliku aktualizator tworzy do niego dowiązanie
twarde z identyfikatorem bieżącego uruchomienia systemu w nazwie i odmawia
wymiany. Jeśli starszy proces wciąż pracuje, usunie plik po zakończeniu.
Jeśli zginął, należy ponownie uruchomić host po pierwszej odmowie. Następna
próba sprawdzi dowiązanie i rozpozna, że ten sam plik istniał przed restartem.
Identyfikator uruchomienia pozostaje wiarygodny również po korekcie zegara.

Zapis rekordu używa osobnego pliku tymczasowego z prawami `0600`, `fsync`
i atomowego `rename` w tym samym katalogu. Czytelnik widzi poprzedni albo cały
nowy rekord, także podczas potwierdzania startupu. Fixture'y testowe muszą używać
tego samego zapisu; bezpośrednie przekierowanie do `.update.json` odsłania pusty
lub częściowy JSON przed zakończeniem zapisu. Brak pliku oznacza brak rekordu,
ale uszkodzony JSON pozostaje błędem odczytu, a nie potwierdzeniem aktualizacji.

Binarka uruchamia proces nadzorujący i właściwy proces usługi. Kod wyjścia **75**
żąda ponownego uruchomienia executable. Ten sam mechanizm działa na pierwszym
planie i pod systemd/launchd. Stary supervisor pozostaje w pamięci do potwierdzenia
nowej wersji, dzięki czemu potrafi przywrócić `.bak`, nawet gdy nowa binarka w ogóle
się nie uruchamia.
Zwykłe zakończenie nie wywołuje restartu supervisora; politykę awarii ustala
menedżer usług. Drukowane unit/plist mają `Restart=always` / `KeepAlive=true`.
Gateway `service` drukuje unit z `EnvironmentFile=%h/.config/canopy/gateway.env`;
przygotuj ten prywatny plik samodzielnie z istniejącą konfiguracją gatewaya.

Jeśli sprzątanie urządzeń workera się nie powiedzie, worker zapisuje ostrzeżenie,
próbuje dosłać dziennik i przekazuje sterowanie supervisorowi. Dotyczy to również
przekazania nadzoru po potwierdzeniu nowej wersji. Trwałe rezerwacje czekają na
ponowienie sprzątania po starcie. Zasady własności opisuje sekcja
[Rezerwacje urządzeń i emulatory](automation-tools.md#rezerwacje-urządzeń-i-emulatory).

Przy aktualizacji samej binarki nowy gateway potwierdza start po uruchomieniu DB, listenerów i aktualizatora,
a binarka z wbudowanym web także po odpowiedzi web (w tym samym procesie, przez jego listener)
na `/api/health` tą samą wersją; web jest częścią tej samej binarki, więc
jedna wymiana i jeden rollback obejmują oba. Kandydat, którego web nie wstaje, sam przywraca `.bak`
z powodem web (np. zajęty port) w `.update.json` i kończy się kodem 75, więc supervisor uruchamia
poprzednią wersję ([deploy.md](deploy.md#gateway-z-wbudowanym-web-jedna-binarka));
worker po otrzymaniu WorkerLink Welcome. Jeśli proces wcześniej wyjdzie albo
nie potwierdzi startu w **90 sekund**, supervisor przywraca `.bak` i uruchamia
poprzednią wersję. Potwierdzenie trafia też przez lokalne IPC do supervisora;
raportowanie i usunięcie `.update.json` nie mogą zgubić tego sygnału.

Gdy aktualizacja gatewaya obejmuje również pierwsze przejście z PostgreSQL do SQLite, nowa binarka przed importem utrwala fazę `migrating_database`. Kopiowanie i weryfikacja mogą zająć ponad 90 s. Przerwany proces startuje ponownie z wersji zdolnej dokończyć import. Po zatwierdzeniu blokady źródła wcześniejsza binarka PostgreSQL nie może już go obsługiwać. Sukces aktualizacji wymaga uruchomienia gatewaya z docelową bazą i przejścia zwykłej kontroli gotowości web, jeśli jest włączony. W instalacji z `CANOPY_MIGRATE=0` migrację wykonuje skonfigurowany krok przed startem usługi z poświadczeniami właściciela. [Konfiguracja serwera](deploy.md#sqlite-w-compose-i-systemd)

Jeżeli wersja potwierdzonego dziecka różni się od wersji supervisora, supervisor
prosi je przez IPC o przekazanie nadzoru. Pierwszy proces zaktualizowanego gatewaya
otwiera listenery na potrzeby potwierdzenia zdrowia. Do rozstrzygnięcia przekazania
odracza RPC klientów i workerów oraz start kolejek. Jeśli supervisor odpowie
w ciągu sekundy, proces zamyka zasoby i wychodzi z wewnętrznym kodem **76**.
Kolejki uruchamia dopiero proces pod właściwym supervisorem. Jeżeli żądanie nie
nadejdzie w tym czasie, gateway zaczyna obsługę. Późniejsze żądanie korzysta ze
zwykłej blokady aktualizacji i czeka na bieżące tury workerów i botów.
Dopiero wtedy supervisor wykonuje `process.execve` na potwierdzonej binarce:
zachowuje PID, argumenty i środowisko usługi oraz standardowe strumienie,
a nowy supervisor uruchamia właściwy proces usługi. Zdrowe dziecko uruchamia się
zatem drugi raz.
Kod 76 jest obsługiwany wewnętrznie, nie wymaga restartu przez menedżera usług.

Pierwszy proces docelowej wersji workera potwierdza zgodność łącza po `Welcome`
i daje supervisorowi do sekundy na wysłanie żądania przekazania. Dotyczy to też
starszego supervisora, gdy rekord aktualizacji wskazuje zmianę wersji. Jeśli
żądanie dotrze podczas startu, worker kończy pracę przed odtworzeniem journala
na łączu i obsługą `Welcome.thread_lifecycle`. Po przekazaniu nowy proces
odbiera konfigurację i zaczyna obsługiwać wiadomości z gatewaya. Podczas obsługi
listy archiwalnych wątków współdzieli sprawdzenie ich natywnych sesji narzędzi.
Ponowne połączenie tego samego procesu ponawia niedokończone sprzątanie
([narzędzia automatyzacji](automation-tools.md)).
Lokalny rekord potwierdza start binarki dla watchdoga. Do UpdateService
`succeeded` raportuje proces, który zaczyna obsługiwać łącze. Gdy supervisor
nie obsługuje przekazania lub nie zażąda go w tym czasie, pierwszy proces
przejmuje tę rolę. Błędy i rollback nadal można raportować niezależnie od WorkerLink.

Obsługę `process.execve` obejmują testy skompilowanych binariów uruchamiane
z Bun przypiętym w `mise.toml`. Mechanizm działa również na pierwszym planie bez
systemd/launchd. Brak API lub błąd `execve` pozostawia dotychczasowy supervisor
aktywny (po błędzie uruchamia on ponownie potwierdzone dziecko), wyłącza dalsze
próby przekazania w tym procesie i zapisuje komunikat o potrzebie restartu usługi.
Nie uruchamia niepotwierdzonego executable przez `execve`; kolejna aktualizacja
zachowuje własny watchdog i rollback. Sprawdza też, czy plik nie został ponownie
podmieniony od startu potwierdzonego dziecka.

Potwierdzenie startupu jest wysyłane także wtedy, gdy wynik aktualizacji został już
zgłoszony albo binarka na dysku była potwierdzona przed startem dziecka. Starszy
supervisor z tym mechanizmem przechodzi wówczas na wersję dziecka jeden raz;
zgodne wersje nie wywołują kolejnego przekazania. **Supervisor sprzed dodania tego
mechanizmu wymaga jednego ręcznego restartu usługi**, żeby załadować jego obsługę.
Nie da się zmienić kodu procesu, który nie zna protokołu przekazania.

Worker raportuje utrwalony sukces/błąd przed następnym Watch.
Jeśli raport sukcesu zaginie, zgodny handshake WorkerLink na dokładnej wersji
zapisanego polecenia i celu kończy utrwalone `restarting` jako `succeeded`.
Sam reconnect UpdateService nie dowodzi zdrowego startu; inna wersja,
niezgodny protokół i zapisany błąd/rollback nie są w ten sposób kasowane.
Gateway przechowuje stan aktualizacji i polecenie w polach `update` i `updateCommand` w `workers.capabilities`. W SQLite zmiana samych tych pól nie zwiększa rewizji wątków. Zmiana wersji binarki lub możliwości workera widocznych w lustrze nadal zwiększa rewizję.

## Instalacja i konfiguracja

Ten sam mirror zasila nową instalację: uwierzytelniony BFF wywołuje dodany
`GatewayService.FetchWorkerInstall`, a publiczne `/install/worker/<os>/<arch>` przekazuje
strumień binarki. `?sha256=1` zwraca hash z manifestu dokładnej wersji gatewaya. Nie zmienia
to zamrożonego `UpdateService` ani nie wymaga credentialu jeszcze nieutworzonego workera.
Dozwolone platformy instalatora: Linux x64/arm64 i macOS x64/arm64. Brak wydania/mirrora
kończy pobieranie błędem HTTP; kreator i SSH preferują manifest dokładnej wersji gatewaya,
także prerelease `vX.Y.Z-nightly.N` i `vX.Y.Z-beta.N`. Brak publikacji uruchamia wybór
najnowszego wydania kanału zgodnego z WorkerLink i UpdateService oraz z binarką docelowej platformy.
Kreator i output SSH podają wersję zastępczą. SSH przesyła adres HTTPS GitHub i SHA-256
przez uwierzytelnione stdin, bez zdalnego dostępu do lokalnego BFF desktopu.
Skrypt zawsze weryfikuje checksum przed wykonaniem binarki; przekierowania GitHub wymagają HTTPS.

| Ustawienie | Znaczenie |
|---|---|
| `CANOPY_VERSION` | Wspólna wersja, wstrzykiwana przez pipeline. |
| `CANOPY_UPDATE_CHANNEL` | Kanał początkowy, domyślnie `stable`; `beta`, `nightly` lub stabilny pin. Zapisany wybór administratora ma pierwszeństwo. |
| `CANOPY_RELEASE_BASE_URL` | Alternatywny HTTPS endpoint o układzie API GitHub (mirror/testy). Worker używa go do porównania historii wydań przy zmianie kanału. |
| `CANOPY_UPDATE_CACHE_DIR` | Katalog cache gatewaya; ma pierwszeństwo przed `$XDG_CACHE_HOME/canopy/releases` i `~/.cache/canopy/releases`. Brak zapisu powoduje jedno ostrzeżenie i przejście na prywatny, nietrwały katalog pod `os.tmpdir()`. Jeśli on też jest niedostępny, UI dostaje konkretny błąd zamiast informacji o braku połączenia. |
| `CANOPY_INSTALL_KIND=docker` | Jawnie oznacza kontener; runtime rozpoznaje też `/.dockerenv` i `/run/.containerenv`, a poza kontenerem standalone Bun albo checkout źródeł. |

Samoczynna wymiana obsługuje binarki **Linux/macOS** z zapisywalnym katalogiem
instalacji i zwykłym executable (bez symlinków). Gateway w Canopy Compose podaje polecenie `./canopy-server update`. Przy samodzielnym kontenerze przypomina o sprawdzeniu trwałego montowania bazy przed odtworzeniem kontenera z nowym obrazem. Instalacja ze źródeł wymaga aktualizacji checkoutu, `bun install` i restartu.
**Windows wymaga na razie zewnętrznego instalatora/usługi** ze względu na blokadę
uruchomionego `.exe`; worker zgłasza `managed_externally`.

## CLI dostawców

Wydania Canopy nie zawierają CLI dostawców (`claude`, `codex`, `grok`). Ich osobne
instalacje i aktualizacje na kliknięcie, źródła najnowszych wersji i przepisy opisuje [provider-cli.md](provider-cli.md).

## Granice i dalsze prace

- SHA-256 zabezpiecza integralność względem manifestu dostarczonego z zaufanego
  HTTPS/gatewaya. Opcjonalny podpis wydawcy wymaga przypięcia zaufanego klucza. [Podpis manifestu](#podpis-manifestu)
- Samoczynna wymiana Windows wymaga osobnego instalatora, który przeżywa zatrzymanie
  procesu i potrafi uruchomić usługę oraz rollback.
- Rollback obejmuje executable, nie migracje bazy. Release wymagający nieodwracalnej
  migracji musi mieć osobny plan wdrożenia; migracje muszą tolerować powrót binarki.
- Testy obejmują lokalny fixture release, realny gRPC i PostgreSQL oraz skompilowane
  binaria: A → B → C z niezmiennym PID supervisora, oczekiwanie na pracę w toku,
  rollback przed potwierdzeniem, start ze starszym supervisorem i brak pętli
  restartów. Rzeczywiste publikacje GHCR/GitHub Releases należą do pipeline.
