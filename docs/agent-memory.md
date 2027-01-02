# Pamięć agentów i botów

Status (2027-01-02, kod źródłowy). Przy odświeżaniu sugestii Habits i ich
zatwierdzaniu gateway sprawdza dostępność wiadomości wskazanych jako
[dowody](#przebieg-i-dowody). Dostępność zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). W webie, Desktopie i aplikacji mobilnej
Habits obsługuje [przegląd wszystkich notatek](#przegląd-wszystkich-notatek)
na gatewayu z SQLite. Właściciel osobno włącza analizę notatek i korzystanie
z [historii wątków](#historia-wątków-i-subagentów). Decyduje o każdej zmianie.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-06, kod źródłowy). Prywatna rutyna, wyzwalacz, pobudka i kontynuacja pracy właściciela mogą odczytywać i zapisywać notatki w zakresie **Bot** po potwierdzeniu pochodzenia tury. [Trwałe notatki bota](bots.md#trwałe-notatki-bota)

Status (2026-12-01). Wspólna rozmowa bota obejmuje wiadomości z Canopy,
Slacka, Telegrama i Discorda. Gateway osobno ustala zakres odczytu i zapisu
trwałych notatek dla bieżącej tury. [Trwałe notatki bota](bots.md#trwałe-notatki-bota)

Status (2026-11-23): zaimplementowana pamięć gatewaya dla wątków i botów oraz
Settings → Memory w webie, desktopie i aplikacji mobilnej. Wszystkie trzy aplikacje obsługują
wyszukiwanie, filtry projektu i workera oraz daty utworzenia notatek. Dostępność
zależy od [promocji wydania](release.md).

Status (2026-11-26): kanał Slack ze wspólnym kontekstem korzysta z osi
wiadomości i przypisanych do źródeł tematów. Opis i instrukcja włączenia są
w [dokumentacji botów](bots.md#wspólny-kontekst-kanału-slack).

Status (2026-11-29). Wynik lokalnej delegacji potwierdzonej jako część
prywatnej rozmowy właściciela może odczytywać notatki bota.

Okresową analizę wiadomości opisuje [Refleksja](#refleksja).

## Zakres

Gateway przechowuje pojedyncze notatki w SQLite. Identyfikatory zakresu
wyprowadza z aktywnej tury i danych właściciela.

| Zakres | Dostęp |
| --- | --- |
| Project | Wątki jednego projektu Canopy na jego workerach i w worktree. |
| Worker | Wątki projektu na przypisanym workerze. Notatka jest przechowywana w tej samej bazie gatewaya. |
| Bot | Prywatna rozmowa właściciela z botem, potwierdzone wyniki lokalnych delegacji z tej rozmowy oraz uprawnione automatyzacje. Po włączeniu `trustedRunPermissions` także dopuszczone tury z komunikatorów i wymian między botami. Pamięć jest przypisana do bota i dostępna po zmianie modelu, dostawcy lub workera. |
| Conversation | Jedna rozmowa zewnętrzna danego bota, identyfikowana przez jej UUID. |

Wątki **No project** mają niezależne katalogi scratch. Wspólne systemowe ID
projektu nie daje im dostępu do pamięci. Na połączonych komputerach pamięć
pozostaje przy gatewayu przechowującym projekt. Scalenie projektów w pickerze
po git origin dotyczy widoku ([linked-computers.md](linked-computers.md#tożsamość-projektu-według-git-origin)).

## Użycie przez agenta

Wątki z włączoną pamięcią mogą wywołać `memory_search` z maksymalnie trzema krótkimi
zapytaniami. Wynik zawiera pełną notatkę, zakres, ID i rewizję. Wagi tytułu
i aliasów są większe od wagi treści. Warto użyć dokładnego symbolu, nazwy
narzędzia lub błędu i dodać osobny wariant w drugim języku, gdy jest potrzebny.

`memory_save` dodaje wpis w najwęższym pasującym zakresie. Agent przekazuje
ID i oczekiwaną rewizję przy poprawianiu istniejącego wpisu. Instrukcja wątku
zaleca zapisywać sprawdzone ustalenia, zachować warunki zastosowania i zmieniać
wpis po korekcie użytkownika. Treść pamięci podlega aktualnym uprawnieniom
oraz instrukcjom użytkownika. Tryb Read only pozwala odczytywać notatki.

Bot dostaje ograniczony blok przypiętych oraz trafnych notatek jako dane
wejściowe bieżącej tury. Ten blok odświeża się przy kolejnej turze w tej samej
sesji. Handoff zachowuje osobną funkcję przekazania stanu pracy przy zmianie
modelu. Uprawnienia zapisu zależą także od pochodzenia wejścia. Bot może zapisywać prywatne notatki również po otrzymaniu wyniku wątku,
jeśli gateway potwierdzi delegację z prywatnego zadania właściciela.
Wiadomość z komunikatora może aktualizować pamięć swojej rozmowy. Właściciel może przyznać
dopuszczonym rozmówcom z komunikatorów i innych botów dostęp do odczytu i zapisu notatek
**Bot** w konfiguracji danego bota. [Uprawnienia bota w różnych turach](bots.md#uprawnienia-bota-w-różnych-turach)
W kanałach Slack, dla których włączono wspólny kontekst, oddzielna oś kanału
zastępuje notatki Conversation, aby odświeżona tura korzystała z aktualnych
źródeł. Wyłączenie funkcji przywraca notatki Conversation w nowym
zakresie dla kolejnych tur. Wcześniejsze notatki pozostają dostępne
właścicielowi w Settings → Memory. Przychodzące
wymiany bot–bot używają odrębnego kontekstu wykonania. Jeżeli taka wymiana
zaczyna się w turze z ograniczonym dostępem i przekracza granicę gatewaya,
dom odbiorcy musi obsługiwać izolowane przyjęcie wiadomości.

Delegowane wątki używają zakresu odbiorców ustalonego przez gateway. Węższa
delegacja dziedziczy ten zakres w kolejnych wątkach i korzysta z odpowiednio
ograniczonej historii. Wersje gatewayów obsługujących połączone komputery
muszą umieć przekazać i egzekwować uprawnienia delegowanej pracy. Bardzo stare
gatewaye używały zwykłych tras UI właściciela do części automatycznych odczytów.
Pełne rozróżnienie tych odczytów wymaga aktualizacji gatewaya źródłowego.

## Przeglądanie, edycja i usuwanie

W **Settings → Memory** można filtrować według zakresu, otworzyć pełną treść,
zmienić tytuł, treść, aliasy i przypięcie oraz trwale usunąć notatkę po
potwierdzeniu. Operacje sprawdzają rewizję otwartej wersji. Konflikt wymaga
odczytania aktualnego wpisu przed ponownym zapisem.

Wyszukiwarka znajduje fragmenty tytułów, treści i aliasów bez rozróżniania
wielkości liter. Wyszukiwanie i filtry działają razem na wszystkich notatkach
właściciela. Filtr projektu obejmuje jego notatki wspólne oraz przypisane do
workerów. Filtr workera wybiera notatki z jego zakresu. Lista pokazuje podgląd
treści i datę utworzenia, po 20 wpisów na stronę, w grupach według dnia
ostatniej zmiany. W szczegółach edytowanej notatki widać obie daty, jeśli
data utworzenia jest dostępna. Data historycznych wpisów pochodzi z czasu
zapisu pierwszej rewizji lub znacznika czasu w identyfikatorze UUIDv7.

Nowe odczyty uwzględniają edycję i usunięcie. Treść zacytowana wcześniej
w odpowiedzi jest częścią historii rozmowy. Pliki pamięci CLI dostawców mają
własny cykl zapisu i odczytu.

## Trwałość i indeks

SQLite przechowuje notatki, rewizje dostępnych zakresów i potwierdzenia
mutacji narzędzia. Ponowienie wywołania nie tworzy drugiego wpisu. Trwałe
usunięcie usuwa treść wpisu. Klucz już wykonanej operacji pozwala rozpoznać
późniejsze ponowienie także po usunięciu wpisu.

MiniSearch działa w procesie gatewaya. Zbiór wejściowy jest ograniczony do
zakresów właściciela uprawnionych w danej turze. Gateway sprawdza rewizję
w bazie i odbudowuje indeks po zmianie. Krótkie zapytania narzędzia mogą
korzystać z dopasowania prefiksów i literówek. Automatyczny odczyt bota ma
ostrzejsze kryteria i może zwrócić pusty wynik.

Przy zmianie domowego gatewaya notatki są dostępne w domu pierwotnym. Pełna
[konsolidacja gatewayów](linked-computers.md#konsolidacja-dodatkowego-komputera)
przenosi notatki, ich zakresy oraz potwierdzenia operacji.

## Refleksja

Status (2026-11-24): Habits w Settings → Memory, okresowa analiza wiadomości,
przegląd sugestii i dostarczanie zatwierdzonych nawyków do Claude, Codexa i Groka
są zaimplementowane. Harmonogram obejmuje sprawdzanie co godzinę.
Dostępne sugestie są sygnalizowane w nawigacji i powiadomieniem w aplikacji.
Dostępność zależy od [promocji wydania](release.md).
Ustawienia Habits w webie, desktopie i aplikacji mobilnej pozwalają wybrać
model z profilu dostawcy oraz poziom rozumowania. Gateway dobiera workera
przy każdym przebiegu analizy.
Konsolidacja przenosi zatwierdzone reguły jako notatki. Ustawienia analizy,
sugestie, dowody i stan dostarczania pozostają w źródłowym gatewayu.

**Habits** to krótkie reguły projektu. Refleksja wykrywa powtarzane prośby,
przypomnienia i korekty właściciela dotyczące formy odpowiedzi lub prezentacji
wyniku. Właściciel sprawdza przykłady i zatwierdza, zmienia albo odrzuca
sugestię. Zatwierdzony nawyk jest zwykłą notatką projektu. Szablony używają
prostego języka inspirowanego ASD-STE100. Przykład:

> After UI changes, capture a screenshot. Show it with `show_images`.

### Przegląd wszystkich notatek

W **Settings → Memory → Habits** włącz **Review all memory notes**, wybierz
model i częstotliwość, a następnie zapisz ustawienia. Przegląd jest domyślnie
wyłączony, również po aktualizacji z włączonym uczeniem nawyków. Wybór
projektów dotyczy tylko nauki nawyków. Oba zadania korzystają z tego
samego modelu, poziomu rozumowania i interwału. Możesz włączyć sam przegląd
notatek bez wybierania projektów.

Gateway przechodzi przez wszystkie notatki właściciela z tego komputera.
Każda partia obejmuje jeden dokładny zakres (projekt, projekt na workerze,
bot albo rozmowa bota z uwzględnieniem epoki kontekstu). Gateway dobiera
powiązane notatki z tego samego zakresu przez lokalny indeks. Dzięki temu model
może porównać wpisy z różnych partii. Do wybranego modelu trafiają tytuły,
treści, aliasy, daty aktualizacji i tymczasowe oznaczenia wpisów. Gateway
pomija wyłączone moduły, wpisy z rozpoznanymi sekretami i dane, których nie
mieści w całości w poleceniu. Izolowany model nie czyta plików projektu
ani źródeł zewnętrznych. Liczba przejrzanych notatek informuje
o zakresie analizy. Nie oznacza potwierdzenia wszystkich faktów.

W **Suggestions** można sprawdzić uzasadnienie, treść bieżącą, proponowaną
i ewentualny wpis źródłowy. Model może zaproponować skrócenie lub doprecyzowanie
treści. Aktualizacja faktu wymaga wskazania nowszej notatki lub cytatu
z powiązanego wątku przy włączonej analizie historii. Propozycja
usunięcia wymaga wskazania drugiego wpisu z tą samą informacją lub minionego
terminu w formacie `RRRR-MM-DD` zapisanego w notatce. Sam wiek wpisu nie
wystarcza. Przed zatwierdzeniem możesz poprawić proponowaną treść. Zapis
zachowuje zakres, tytuł, aliasy i przypięcie. Trwałe usunięcie wymaga osobnego
potwierdzenia. Odrzucenie pozostawia notatkę bez zmian i wycisza taką samą
akcję na podstawie tych samych wpisów do czasu zmiany ich rewizji.

Pierwszy przebieg zwykle zaczyna się w ciągu 30 sekund od zapisania ustawień.
Co około 30 sekund gateway rezerwuje kolejną partię do sześciu notatek.
Pełny przegląd może wymagać wielu płatnych wywołań modelu. Liczniki za
ostatnie 30 dni obejmują obie analizy. Przy niedostępnym workerze gateway
odkłada próbę o 15 minut. Po restarcie wznawia przebieg z zapisanego miejsca.
Po utracie odpowiedzi nie wysyła ponownie tej samej partii w danym przebiegu.
Następny pełny przegląd zaczyna się po wybranym interwale od zakończenia
poprzedniego. Obejmuje także nowe, zmienione i wcześniej pominięte wpisy.

Przed wysłaniem i zapisem wyniku gateway sprawdza właściciela, ustawienia,
zakres, rewizje i dzierżawę. Zmiana notatki lub cytowanego źródła unieważnia
oczekującą sugestię. Gdy kolejny przegląd wskaże nowsze źródło, nowa propozycja
zastępuje poprzednią. Zatwierdzenie ponownie sprawdza obie wersje w tej samej
transakcji co zmiana pamięci. Wyłączenie przeglądu zatrzymuje dalszą analizę.
Wcześniejsze sugestie oparte wyłącznie na notatkach pozostają do decyzji właściciela.

#### Historia wątków i subagentów

Po włączeniu przeglądu można zaznaczyć **Use related thread history**.
Ta zgoda jest domyślnie wyłączona. Dotyczy wszystkich projektów na tym gatewayu.
Wyłączenie tej opcji lub całego przeglądu usuwa oczekujące propozycje oparte na historii.

Gateway odszukuje turę, w której agent zapisał notatkę projektu lub workera.
Sprawdza również bezpośrednio powiązane delegacje do subagentów, a dla wpisu
subagenta także turę rodzica, który go uruchomił. Uwzględnia też powrót
wyniku delegacji do rodzica w kolejnej turze. Dla każdej takiej tury
uwzględnia do pięciu ostatnich późniejszych zakończonych tur tego wątku.
[Archiwizacja](threads.md#filtr-menu-i-archiwum) zachowuje oś czasu.
Nie trzeba przywracać wątku. Gateway pomija wątki usunięte, importowane,
przeniesione na inny komputer, o ograniczonej grupie odbiorców i cofnięte tury.
Przed użyciem delegacji sprawdza dostęp do obu powiązanych tur, zgodność
projektu i właściciela, a dla notatek workera także zgodność workera.
Wpisy bez dostępnego źródła, notatki botów i ich rozmów nadal podlegają
porównaniu z innymi notatkami w swoim zakresie.

Do modelu trafiają wybrane fragmenty wiadomości właściciela, w tym dostarczonych
dopowiedzeń, oraz końcowych odpowiedzi agentów i subagentów. Gateway pomija
wyniki narzędzi, załączniki, wewnętrzne rozumowanie i wiadomości, w których
wykryje sekrety. Wybiera do ośmiu fragmentów na notatkę w ramach limitu partii.
Model może wskazać nowszą informację lub poprawić pierwszą wersję wpisu
na podstawie jego pierwotnej tury lub powiązanej delegacji. Sama wiadomość
nie wystarcza do usunięcia notatki.

Sugestia zawiera dosłowny cytat, autora, datę i tytuł wątku. **Open message**
otwiera wiadomość na osi czasu. Gateway sprawdza, czy cytat jest częścią
przekazanego fragmentu przypisanego do tej notatki. Przy rozpatrywaniu sugestii
ponownie sprawdza dostęp do wiadomości i zgodność jej treści. Trafność interpretacji
cytatu ocenia właściciel.

### Ustawienia i źródła

- Refleksja jest domyślnie wyłączona. Właściciel wybiera projekty, których
  wiadomości chce analizować, oraz częstotliwość. Dostępne interwały to
  1, 6, 12 i 24 godziny oraz 3 i 7 dni. Domyślne są 24 godziny.
- Opcja All projects zaznacza wszystkie dostępne projekty
  niezależnie od wyszukiwania. Ponowne kliknięcie przy pełnym wyborze czyści
  zaznaczenie. Zapis obejmuje bieżący wybór. Aby uwzględnić nowo dodane
  projekty, zaktualizuj wybór i zapisz go ponownie.
- Wybór modelu obejmuje profile dostawców na workerach właściciela.
  Ten sam model z tego samego profilu pojawia się raz, nawet gdy działa
  na kilku komputerach. Można wybrać konkretny model i obsługiwany poziom
  rozumowania albo Auto dla danego profilu. Ustawienia modelu Habits są
  niezależne od ustawień generowania tytułów i nazw gałęzi.
- Pierwszy przebieg może objąć ostatnie 30 dni. Wątek kwalifikuje się po
  archiwizacji albo po 7 dniach bez wiadomości właściciela, po zakończeniu
  tur i zadań w tle. Gateway czyta oryginalną treść dostarczonych tur i
  steeringu oznaczoną przy przyjęciu bezpośredniej wypowiedzi właściciela.
  Starsze wiadomości bez tego oznaczenia są pomijane.
- Zakres obejmuje prywatne wątki wybranych projektów na domowym gatewayu.
  Gateway pomija odziedziczony prefiks forka, importy, wątki o węższym
  audytorium, wejścia automatyczne, odpowiedzi sugerowane przez agenta i
  komendy powłoki. Ekstraktor pomija cytaty, załączniki, bloki kodu, logi
  oraz fragmenty z rozpoznanymi sekretami.

### Przebieg i dowody

Gateway rezerwuje partię wiadomości jednego projektu w SQLite. Partia
mieści do 8 KiB wraz z poleceniem. Przy braku kwalifikujących się wiadomości
gateway pomija wywołanie modelu. Inferencję wykonuje izolowany
[GenerateText](thread-titles.md#izolacja-sdk). Gateway wybiera połączony worker
właściciela z dostępnym profilem, modelem i poziomem rozumowania. Worker dostaje
wybrane fragmenty wiadomości w prompcie i może wykonać analizę bez katalogu
roboczego projektu. Wcześniej zapisane ustawienia zachowują wybór profilu
i modelu. Model Auto wybiera
Haiku dla Claude, Luna lub Mini dla Codexa i Mini dla Groka oraz niski
obsługiwany effort. Brak małego modelu odkłada analizę. Jawny wybór modelu
i effort ma pierwszeństwo.

Model zwraca do trzech wyników ze słownika warunków, czynności i rodzajów
sygnału. Odsyła do wiadomości przez tymczasowe identyfikatory. Gateway
sprawdza wynik i liczy niezależne przypadki. Do przeglądu potrzeba dowodów
z trzech różnych wątków należących do co najmniej dwóch rodzin w ciągu
60 dni. Wątki boczne i forki liczą się w rodzinie swojego źródła.
„Znowu brakuje zrzutu” jest sygnałem pominięcia. Sama prośba o zrzut jest
dowodem prośby.

Źródła przechowuje się jako identyfikatory bez kopii wypowiedzi. Cofnięcie,
ukrycie albo purge źródła aktualizuje podstawę oczekującej sugestii.
Zapytanie wychodzi od dowodów danej sugestii lub sugestii oczekujących
i wstrzymanych. Dla każdej wskazanej wiadomości sprawdza przez `EXISTS`,
czy nadal należy do właściciela i tego samego wątku w `memory_reflection_inputs`.
Właściciel widzi przykłady z nadal dostępnych rozmów. Rozstrzygnięcie
sprawdza rewizje.
Licznik w nawigacji obejmuje sugestie dostępne do przeglądu. Gdy w trakcie pracy
pojawi się nowa, powiadomienie w aplikacji prowadzi do Settings → Memory akcją
`Review suggestions`. W web/desktop otwiera zakładkę Habits. Po ponownym połączeniu licznik odzwierciedla aktualny stan.
[Powiadomienia](notifications.md#sugestie-habits)

Ponowna analiza dowodów nie odtwarza odrzuconej lub usuniętej reguły.
Nowsza sprzeczna korekta może wstrzymać automatyczne podawanie nawyku do
decyzji właściciela.

Gateway zwalnia transakcję przed inferencją. Zapis wyniku sprawdza
dzierżawę, rewizję ustawień i dostępność źródeł. Wyłączenie analizy
unieważnia spóźniony wynik i anuluje zadanie na zgodnym workerze.
Utrata odpowiedzi po wysłaniu może oznaczać naliczenie kosztu. Taka
próba zachowuje rezerwację na interwał i dowody wysyłki, więc restart
jej nie ponowi. Brak workera przed wysłaniem pozwala odroczyć próbę.
Settings → Memory pokazuje poprzedni i następny przebieg oraz próby,
zgłoszone tokeny i dostępny koszt z ostatnich 30 dni. Raporty dostawcy
liczą się również w kategorii Other generation w [Usage](usage.md).

### Kontekst agenta

Gateway wybiera reguły lokalnie według tematu zadania i przypięcia
w projekcie. Na przykład „Popraw ten przycisk” może dobrać regułę o
zrzucie. Pierwszeństwo mają bieżące polecenie właściciela i uprawnienia
tury. Nawyki pozostają w zakresie projektu. Zakres obejmujący wiele
projektów jest osobnym rozszerzeniem.

Automatyczny blok zawiera do 8 reguł. Całość z nagłówkiem ma limit
500 szacowanych tokenów i 1500 bajtów UTF-8. Przy braku dopasowania
gateway pomija blok. Pozostałe notatki są dostępne przez `memory_search`.

Worker z capability `memory_habits_v1` dostaje opcjonalny blok
`StartTurn.habit_context`. Oś czasu Canopy pokazuje oryginalną wiadomość
właściciela. Gateway zapisuje rezerwację raz na wątek przed dostarczeniem.
Kolejna tura, ponowienie komendy i zimne wznowienie nie dopisują kopii.
Przerwanie po zapisie rezerwacji może pominąć blok. Fork tej samej rodziny
może odziedziczyć wcześniej wysłaną wiadomość. Gateway pomija nowe
automatyczne bloki w forkach, delegacjach, scratch i rozmowach botów.

Edycja lub usunięcie zmienia wybór dla kolejnych wątków. Reguła wysłana
wcześniej może pozostać w historii dostawcy i dalej zajmować miejsce w
kontekście. Następna tura właściciela w oznaczonym wątku dostaje jedno
krótkie odwołanie, jeśli blok utracił ważność. W odziedziczonej historii
forka obowiązuje cykl życia jego transkryptu.
[Kontrakt workera](protocol.md#szyna-agentów)
