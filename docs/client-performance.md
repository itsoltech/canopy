# Pomiar wydajności klientów

Status (2026-12-28, kod źródłowy). Web i Desktop ograniczają koszt obsługi klawiatury,
aktualizacji listy wątków i przeliczania stylów podczas nawigacji. Paleta poleceń
przeszukuje duże listy wątków w Web Workerze i renderuje fragment długiego podmenu.
Przy powrocie do rozmowy klient sprawdza zapamiętane wysokości wierszy i montuje
mniej wiadomości poza widokiem. Wielkość kolejnej partii zależy od czasu
dostępnego w przeglądarce. Zwinięty pasek boczny wstrzymuje uzupełnianie
listy w tle. Sonda nawigacji rozdziela widoczność rozmowy i gotowość edytora.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-21, kod źródłowy). Telefon uzupełnia historię na liście oraz
[podczas czytania rozmowy](mobile.md#synchronizacja-historii-wątków).
W otwartej rozmowie ogranicza tę pracę do dwóch innych wątków i przerywa ją
przy interakcji. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). W webie i Desktopie wskaźniki pracy i maskotki
pozostają animowane w widocznym oknie także po przeniesieniu fokusu na drugi monitor.
Ukrycie karty lub okna nadal wstrzymuje animacje. Bezczynne maskotki czekają na następny gest.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-17, kod źródłowy). BFF czeka na zwolnienie miejsca w buforze SSE
podczas odtwarzania migawki i wyników odczytów. Dostępność zależy od [wydania](release.md).

Status (2026-12-12, kod źródłowy). BFF odtwarza pamięć podręczną odczytów
w tempie odbiorcy SSE i przerywa trwające RPC przy zamykaniu sesji.

Status gałęzi rozwojowej (2026-12-12). Web i Desktop zwalniają zamknięte widoki
niezależnie od czasu życia szkicu. BFF usuwa oczekujące odczyty po upływie ich
terminu również podczas dłuższej awarii gatewaya.

Web i Desktop pomijają budowanie zwiniętej
historii źródłowej i ograniczają odczyty BFF przy zmianie wątku oraz edycji szkicu.
Klienci stosują limity pamięci również po zakończeniu odczytu w tle i po resecie kursora.

Web/desktop doczytuje starszą pracę w pobliżu widocznego obszaru
i ogranicza pamięć podręczną rozwiniętych treści osi czasu. Klienci ponownie
wykorzystują znany rozmiar historii przy opuszczaniu wątku.
Web/desktop ma współdzielony model odczytu w pamięci BFF,
reaktywne projekcje panelu i list PR oraz dogrzewanie historii po stronie BFF.
SSE overview karty pozostaje otwarty przy zmianie wątku i zestawu dogrzewania.
Opis dotyczy implementacji; dostępność w kanałach według [release.md](release.md).

Aktualizacja (2026-11-28). W web/desktop kompozytor nadąża za małymi krokami
przewijania, których czas przejścia mieści się w jednej klatce przy 120 Hz.
Wysokość widocznej krawędzi stopki odczytują jej gradienty i akcje. Zmienna CSS
pozostaje poza poddrzewem wiadomości, co ogranicza przeliczanie stylów podczas zwijania.

Szkice kompozytora są lokalne: zapis dyskowy jest ograniczony do 100 wpisów/4 MiB
i opóźniony o 250 ms. Synchronizacja publikuje po 1,5 s bez edycji, przy utracie
fokusu, opuszczeniu kompozytora i przejściu w tło. Seria znaków daje jeden zapis,
niezmieniona treść nie ponawia zapisu. Lista Drafts pobiera strony
20 rekordów (serwer maksymalnie 50), a powiadomienia przenoszą rewizję i opcjonalny identyfikator urządzenia.
Web pomija odczyt dla znanej rewizji i pojedynczego własnego zapisu bez luki.
Po zmianie listy sprawdza członkostwo w zbiorze ID przed aktualizacją znaczników.
Web współdzieli jeden EventSource między zakładką kompozytora i znacznikami; mobile ma jedną
subskrypcję na sesję. Oba zatrzymują strumień w tle. Nie dołączamy treści szkiców do
overview, luster, diagnostyki ani snapshotów historii. Lista ma jeden współdzielony
odczyt na klienta, domykający strony do limitu 100 szkiców, oraz do 100 ID wątków bez tekstu
do znaczników sidebaru. Kolejne zamontowane zakładki używają tego samego cache;
rozwinięcie panelu nie pobiera danych. Panel nie zmienia geometrii kompozytora.
Zapis lokalny serializuje zmieniony wpis raz
i przepisuje tylko jego klucz/plik. Markery subskrybują własny cel, a sygnał listy
celów zmienia się wyłącznie przy dodaniu/usunięciu szkicu. Wysyłka to jedno RPC
bez poprzedzającego zapisu szkicu i bez czekania na zapis już w toku. Spóźniona
odpowiedź zapisu nie odtwarza wyczyszczonego ani odnowionego kompozytora.
Powiadomienia gatewaya budzi zatwierdzona zmiana,
bez okresowych zapytań DB dla każdej subskrypcji.

Narzędzia służą do porównywania zmian renderera web/desktop i kodu JS aplikacji
mobilnej. Nie są zestawem testów UI. Używają deterministycznych danych syntetycznych;
nie wymagają kont dostawców ani dostępu do istniejących rozmów. Wyniki liczbowe
trafiają do opisu PR, nigdy do plików w repozytorium.

`GetComputers` korzysta ze wspólnego cache sesji web/desktop i mobile. Powtórzony
komunikat `computer` po zapisie mirrora lub zmianie samego `lastSeenMs` nie
unieważnia odczytu. Komunikat zawiera też bieżące trasy partnera, więc dodanie,
usunięcie lub odkrycie trasy nadal unieważnia cache. Zmiana nazwy, obecności, uprawnień lub konfiguracji oraz luka
w strumieniu nadal wymuszają odczyt. Listy powiadomień konfiguracji nie mają
zegara odpytywania: feed właściciela porównuje zegar konfiguracji i zbiór otwartych
powiadomień, a po zmianie wysyła `linkedReadCompleted(GetComputers)`.

## Środowisko

Ustaw `TMPDIR` na prywatny katalog na dysku, poza `/tmp` (tmpfs). Zainstaluj
zależności przez `bun install`. Zapisz commit, wersje Bun/przeglądarki, CPU,
rozmiar viewportu i liczbę tur; przed i po zmianie używaj tych samych parametrów.
Nie uruchamiaj równolegle kilku przeglądarek ani kilku eksportów Metro.

`bun scripts/bench/client-stack.ts` uruchamia osobny PostgreSQL w Dockerze,
gateway i developerski BFF. Porty można wskazać przez `CANOPY_BENCH_WEB_PORT`,
`CANOPY_BENCH_GATEWAY_PORT`, `CANOPY_BENCH_PG_PORT`. Skrypt odrzuca porty
zarezerwowane dla innych stosów. Zatrzymaj **proces skryptu** przez SIGINT/SIGTERM:
sprząta wyłącznie uruchomione przez siebie procesy i kontener. Usuń swój katalog
tymczasowy po zakończeniu pomiarów. Syntetyczny worker nie uruchamia CLI ani
inferencji: na wiadomość odpowiada 200 deltami po 25/s przez prawdziwe łącze.
W nowej, prywatnej bazie tworzy 500 wątków projektu i 1000 tur z 7099 itemami
w jednym z nich; wypisuje adres tego wątku. Do sprawdzania otwierania tworzy też wątek
z jedną turą (nie wypełnia viewportu) i wątek, którego ostatnia tura ma więcej itemów
niż pierwsza strona historii; wypisuje ich adresy. Zwykła strona wątku pobiera początkowo
ostatnią stronę historii, a nie wszystkie 1000 tur. Otwieranie tej strony mierzy
rzeczywisty snapshot gateway → BFF → SSE; fixture poniżej mierzy cały załadowany feed.
Tworzy też jednego bota do sprawdzenia otwierania ustawień, bez wysyłania mu wiadomości.
`CANOPY_BENCH_SEED=0` wyłącza zasiew i syntetycznego workera na potrzeby pomiaru
samego renderera bez ruchu i animacji paska bocznego; użyj tej samej opcji przed i po.
Po buildzie web ustaw `CANOPY_BENCH_PRODUCTION=1`, aby zamiast Vite uruchomić
produkcyjny serwer BFF. Ta opcja służy do cold FCP na zwykłej stronie wątku;
trasy i importy developerskich sond wymagają Vite.

Ostatnia odpowiedź zasianego wątku powtarza Markdown 64 razy. Fixture przyjmuje
analogiczny parametr `answerRepeat=64` (1–100), aby sprawdzić pojedynczą bardzo
długą odpowiedź poza standardowym pomiarem wielu tur.

Na developerskim BFF zaimportuj w konsoli moduł
`/src/lib/features/threads/dev/navigation.ts`. `probeThreadSnapshot(id, 20)`
otwiera i zamyka prawdziwe EventSource i mierzy `JSON.parse` + dekoder protobuf +
`ThreadState.apply` pierwszego snapshotu.

`probeThreadNavigation('/threads/' + id)` uruchamia nawigację SPA przez `goto`.
Drugi argument `'sidebar'` uruchamia pomiar od programowego kliknięcia odnośnika
na otwartym pasku bocznym. Zacznij z innej trasy i wybierz rozmowę z wiadomościami.

- `firstFeedFrameMs` i `paintMs` wskazują dwie kolejne klatki, w których widać
  artykuł w ustawionym widoku docelowej rozmowy nad rezerwą kompozytora.
- `focusReadyMs` mierzy czas do przejęcia fokusu przez edytor tej rozmowy.
  Sonda ustawia fokus bez przewijania. Jeśli po sekundzie od drugiej klatki
  edytor nadal nie przyjmuje fokusu, np. w archiwum, wynik pozostaje pusty.
- `frameIntervalsMs` zawiera odstępy między wywołaniami `requestAnimationFrame`
  w czasie pomiaru. Zestawiaj je z okresem odświeżania ekranu. Czasy klatek
  przybliżają gotowość interfejsu. Nie mierzą chwili wyświetlenia pikseli przez
  kompozytor systemu ani TTI przeglądarki.

Aby powtórzyć cold FCP,
przeładuj stronę i odczytaj `performance.getEntriesByType('paint')`; zapisz,
czy build był developerski czy produkcyjny i czy cache przeglądarki był ciepły.

Moduł `/src/lib/features/threads/dev/network.ts` udostępnia `probeThreadStream(id)`.
**Wysyła wiadomość**: używaj wyłącznie wydrukowanego id syntetycznego wątku.
Mierzy synchroniczny handler rzeczywistych delt SSE w oddzielnym `ThreadState`,
bez renderowania; liczba wiadomości może być mniejsza niż 200 przez koalescencję BFF.
Podczas pomiaru można pozostawić zwykłą stronę wątku, by oglądać ten sam streaming.

## Web i renderer desktopu

Po zakończeniu lub przerwaniu wysyłania obrazu kompozytor zwalnia lokalny URL
i plik do dekodowania HEIC. Cofnięcie usunięcia znacznika nadal korzysta z danych
przesłanego załącznika. W edytorze zwolnienie treści dokumentu usuwa też zapamiętany
stan CodeMirror, nawet gdy zakładka pozostaje otwarta. Zmienione dokumenty pozostają
chronione. Współdzielony cache odczytów stosuje limit 48 bezczynnych wpisów także
po zakończeniu żądań, których obserwatorzy zdążyli opuścić ekran.

Przy pracy w tle główny wątek ma pozostawać wolny dla wejścia użytkownika:

- Ciągłe animacje używają wyłącznie `transform`/`opacity`. Shimmer to nieruchomy
  raster tekstu i przesuwana miękka maska z przeciwruchem kopii, bez animowania
  `background-position`. Nie promuj całych paneli przez `will-change`.
- Jedna współdzielona kolejka zegara obsługuje czas pracy i etykiety względne.
  Sekundy aktualizują mały komponent tekstu, nigdy fold, panel ani listę tur.
  Zakończona praca nie subskrybuje sekund; etykiety względne zachowują wolniejszy rytm.
- Jeden `IntersectionObserver` zatrzymuje zegary i dekoracje poza widokiem,
  również w overscanie i zwiniętych panelach. Ukryta karta nie utrzymuje timerów;
  powrót odczytuje bieżący czas. `prefers-reduced-motion` wyłącza pętle ruchu.
- Odczyty geometrii i dopasowania tekstu grupuj przed zapisami. Zmiana delty nie
  może wymuszać kolejnych pomiarów tej samej osi w jednym przebiegu aktualizacji.
  Tokeny ruchu buforuj do zmiany stylu korzenia, nie tylko do kolejnej klatki.
  Niezależny, zakończony prefiks feedu zachowuj między deltami. Zmiana historii,
  wyników, foldów lub zależność przez granicę prefiksu wymaga ponownego obliczenia.
  Indeksy i animacje wejścia aktualizuj dopiero po zmianie kluczy lub grup wierszy.
  Wzrost treści obsługuje `ResizeObserver`; delta o stałej wysokości nie wymaga
  odczytu `scrollHeight`. Izoluj layout wierszy i przewijanych bloków kodu.
- Rezerwa pod osią wątku obejmuje całą zmierzoną stopkę: pole, toolbar, dolny wiersz,
  zawinięte cytaty, pliki, chipy i safe area. Web/desktop aktualizuje końcowy spacer raz
  po zmianie naturalnego rozmiaru, nie po klatkach animacji nakładki. Czytelnik na końcu
  otrzymuje zsynchronizowane przesunięcie `transform`; podczas czytania historii widok
  pozostaje nieruchomy. Ślad powinien wykazać najwyżej jeden layout osi przy przełączeniu,
  bez pętli ResizeObserver → spacer → scroll. Gdy duże zmniejszenie stopki ograniczyłoby
  offset czytelnika w historii, kolumna zachowuje minimalny zasięg do powrotu na koniec;
  jego zwolnienie animuje się razem z treścią, bez zmiany zmierzonej rezerwy kompozytora.
  Na mobile pomiar całego stosu i natywny
  inset działają na wątku UI, bez pomiarów i korekt scrolla przez JS na każdej klatce.
- Renderer desktopu łączy się z lokalnym BFF przez HTTP/1.1, bez priorytetów. Żądania
  niższe niż MEDIUM (obrazki, media) Chromium uznaje wtedy za odraczalne. Przy ECT 3G i
  gorszym każde żądanie wysokiego priorytetu w locie, w tym otwarty EventSource, liczy się
  potrójnie przy limicie 8. Trzy strumienie (overview, wątek, szkice) blokują więc obrazki
  aż do limitu kolejki Chromium (co najmniej 15 s). Obrazek ukryty do załadowania nie
  dostaje podbicia priorytetu widocznych obrazków, dlatego `AttachmentImage` ustawia
  `fetchpriority="high"`. Sprawdzaj to w DevTools: kolumna Priority i „Queueing” w Timing.
- W mobile pętle działają na UI/native thread, korzystają ze wspólnej kolejki
  widoczności listy, zatrzymują się w tle, a dekoracyjne
  `Animated.loop` mają `isInteraction: false`, aby nie blokować batchy listy.

Porównanie animacji wymaga przynajmniej dwóch minut tych samych danych: 1000 tur,
2–4 pracujących subagentów, otwartego foldu ze strumieniem i kilku aktywnych wątków
w sidebarze. Zapisz ślady CDP oraz inwentarz `document.getAnimations()` (w tym
właściwości keyframes) i `will-change`. Podaj busy % głównego wątku, long tasks/min,
odsetek utraconych klatek, odstęp klatek, style/layout ms/s i próbki heap.
Znaczniki trace mają częstotliwość ekranu (np. 120 Hz); rAF nie jest pomiarem
prezentacji kompozytora. Liczby aktywnych elementów i `will-change` nie dają się
wiarygodnie odtworzyć z samej liczby zdarzeń `Animation` w cudzym śladzie.

### Strumieniowanie osi czasu

Dla zwiniętej historii źródłowej odgałęzienia renderer zbiera identyfikatory
wątków. Buduje ich wiersze dopiero po rozwinięciu. Przy zmianie stanu pracy
mierzy położenie czytanych wierszy tylko wtedy, gdy coś się zwija.
W kompozytorze zwykły tekst bez znaczników formatowania pomija tworzenie masek
Markdown. Usuwanie formatowania nadal wymaga sprawdzenia istniejących elementów.

W bezczynnym wątku gateway co około 5 s przesyła stan sekretów i harmonogramów
oraz partię potwierdzającą kursor. Po pierwszym wczytaniu web/desktop aktualizuje
z takiego stanu tylko sekrety i harmonogramy. Jeśli ich treść i kolejność są takie
same, zachowuje poprzedni snapshot. Pusta lub powtórzona partia z już zastosowanym
kursorem nadal przechodzi walidację, a wiersze i indeks pozycji zachowują tożsamość.

Gdy nowa partia aktualizuje wyłącznie nagłówek wątku (np. tytuł lub zużycie
kontekstu), klient przesuwa kursor i podmienia nagłówek bez sortowania historii.
Web/desktop zachowuje wtedy wiersze osi czasu oraz lokalne zmiany oczekujące
na potwierdzenie. Partia zawierająca również zmianę lub usunięcie wpisu przechodzi
zwykłe scalanie okna.

Web/desktop pokazuje dostępne wiadomości od razu po odtworzeniu pozycji czytania.
Jeśli początek załadowanej historii lub wiersz brakującej pracy znajdzie się
w widoku albo do 240 px od jego krawędzi, klient pobiera jedną starszą stronę.
Po dołączeniu strony sprawdza aktualny zakres. Kolejne odczyty ustają, gdy obszar
jest już pełny lub odczyt się nie powiedzie. „Show earlier work” doczytuje wybraną turę.
Miernik `Earlier work rendered` obejmuje żądanie starszej strony, scalenie,
aktualizację Svelte i pierwszy rAF po niej; to proxy gotowości
renderera, nie potwierdzenie klatki kompozytora. `Timeline recoveries` zlicza
odtworzenie niepełnego okna, awaryjne pokazanie wierszy przy niezgodności
derywacji, timeout pozycjonowania oraz wznowienie zatrzymanego watcha (`stalled_watch`).
Ten ostatni porównuje head overview z kursorem widoku, a status wątku z overview
z turami widoku; 10 s rozbieżności uruchamia najpierw dwa wznowienia inkrementalne,
potem przeładowanie okna jak po odświeżeniu strony. Odstęp rośnie od 30 s do 5 min;
naprawy nie ustają, dopóki rozbieżność trwa.
Log zawiera wyłącznie stały powód, liczbę, czas opóźnienia i numer próby,
bez treści, identyfikatorów i kotwic. Przy otwarciu dużego wątku sprawdź liczbę
żądań starszych stron z dala od luki, po zbliżeniu się z obu stron i po zatrzymaniu przy luce.
Podczas dołączania strony tekst już czytany ma zachować pozycję. Pozycjonowanie web ma limit 2 s;
po nim odsłania aktualną treść nawet bez kompletu pomiarów.

Ostatnio otwarte wątki (LRU 12 wątków / 12 MiB zakodowanego protobuf; heap to około
czterokrotność) zachowują w pamięci stan klienta: itemy razem z wczytanymi stronami
historii, foldy, budowniczy feedu i zmierzone wysokości wierszy. Przełączenie wątku
niczego z tego nie czyści i nie pobiera wątku od początku. Powrót pokazuje ten stan
w pierwszej klatce: feed mierzy viewport i stopkę synchronicznie przy montowaniu,
więc ustawia wiersze przed pierwszym malowaniem. Potem watch dosyła tylko przyrost od
kursora i łata wiersze w miejscu. Web/desktop zachowuje stan poza ekranem bez
pobierania historii w tle do renderera. BFF dogrzewa oddzielny, ograniczony ogon.
Otwarcie z zachowaną historią zawsze wznawia własny kursor i dosyła brakujące rekordy;
nie zastępuje wczytanych stron ogonem BFF. Zimne otwarcie może dostać ogon BFF
jako pierwszy snapshot, po którym watch kontynuuje od jego kursora.
Widoczny wątek nie jest usuwany z LRU.
Historia pozostawiona po resecie kursora wlicza się do budżetu, ale trafia do
pamięci podręcznej do wznowienia dopiero z prawidłowym kursorem.
Po opuszczeniu wątku web, desktop i mobile sprawdzają rozmiar konkretnej
wersji historii w pamięci podręcznej. Dołączenie starszych wiadomości tworzy
nową wersję nawet przy tym samym kursorze. Jeśli trzeba ją zakodować, mobile
wykorzystuje te same bajty do zapisu na dysk.
Zachowany stan żyje dłużej niż ekran, który go utworzył, więc nie może zawierać `$derived`:
pochodna należy do efektu aktywnego przy jej utworzeniu i po jego zniszczeniu (np. wyjście
z ekranu wątku) zwraca już tylko ostatnią wartość (`derived_inert`). Widok pokazywałby wtedy
stare tury i stan pracy mimo działającego watcha. Takie pola to gettery nad `$state`
z `lastResult` (`lib/shared/last-result.ts`).

Szkic odczytuje limity załączników ze wspólnych ustawień bez zachowywania funkcji
utworzonej w komponencie. Oczekującą wiadomość odczytuje przez getter. Po odłączeniu
widoku historia przerywa odczyt strony i zwalnia kontroler oraz funkcję wznowienia.
W ten sposób stan wątku może pozostać w LRU bez odwołań do zamkniętego edytora.

Także callbacki gestów i operacje asynchroniczne mogą przeżyć swój widok.
Nasłuchy na `window` usuwamy przy odmontowaniu oraz wymianie obsługiwanego stanu;
anulowanie gestu nie zatwierdza akcji. Otwieranie cytatu sprawdza aktualność widoku
po każdym oczekiwaniu na historię lub render, zanim ponownie odczyta pochodne.
Wysyłka może dokończyć się po nawigacji, ale odbiorca i szkic muszą być przechwycone
przed pierwszym `await`; późniejszy wynik nie zmienia stanu nowo otwartej rozmowy.
Nie zastępujemy wszystkich `$derived` getterami: pochodne o cyklu życia komponentu
pozostają poprawne, gdy żaden callback nie odczytuje ich po jego zamknięciu.

Skoki sprawdzaj próbką po malowaniu (rAF, potem zadanie): wpisy `layout-shift` nie
obejmują przesunięć wywołanych zmianą `scrollTop`, a odczyt w samym rAF widzi layout
sprzed korekt ResizeObservera tej klatki. Porównuj pozycje wspólnych wierszy między
kolejnymi klatkami tego samego scrollera oraz pozycje przy wyjściu i po powrocie.
Klatka bez żadnego wspólnego wiersza to też skok (np. powrót na koniec), nie brak danych.
Wpisy `layout-shift` liczą również korekty skompensowane `scrollTop` w tej samej klatce,
zwłaszcza w trakcie płynnego scrolla. Sprawdzaj kółko, gładzik i Page Up z płynnym
scrollem: animacja wyprzedza swoje zdarzenia `scroll`. Przewinięcie przyjęte w `settle`
przed zdarzeniem przesuwa kotwicę o dystans czytelnika, bez ponownego odczytu wierszy z
niepoprawionym layoutem. Zakres skrócony przez nowe szacunki wierszy powyżej przycina
pozycję do końca; to layout, nie gest czytelnika, więc nie włącza podążania.

Powrót do wątku odtwarza lokalną kotwicę (klucz elementu i offset wewnątrz),
bez rozszerzania okna historii. Web czeka na zmierzenie początkowego okna przed
odsłonięciem scrollera; mobile ma ograniczoną liczbę prób pomiaru komórki i
wiadomości. Weryfikacja obejmuje także korektę wysokości wiersza, która najpierw
ogranicza scrollTop, a potem odbudowuje zasięg przed zdarzeniem scroll: taki
layout nie może wyłączyć podążania. Zapis pozycji jest ograniczony do LRU 100
wątków w stanie urządzenia, poza snapshotami i dogrzewaniem cache.

- Wyszukiwanie itemu po id w reducerze i `ThreadState` korzysta z indeksu pozycji,
  nie z liniowego `findIndex` przy każdej delcie. Dopisanie aktualizuje jeden wpis;
  snapshot, prepend historii, usunięcie lub zmiana kolejności odbudowują indeks.
  Item odziedziczony nie zajmuje klucza itemu własnego o tym samym id. Indeks jest
  pomocniczy i nie trafia do snapshotu ani protokołu. Przy rozgałęzieniu redukcji
  ze starszego snapshotu nie wolno użyć mapy rozszerzonej przez nowszą gałąź.
  Kopiowanie tablicy i dalsze projekcje nadal mają koszt liniowy — sam lookup O(1)
  nie oznacza stałego kosztu całego handlera.
- Wyjście tekstowe dziel na niezmienne fragmenty zakończone pełną linią.
  `CodeBlock` utrzymuje grupy po 32 linie; dopisanie zmienia tylko ostatnią grupę
  lub dodaje nową. Fragmenty zachowują dokładną konkatenację tekstu, tabulatory,
  puste linie, zaznaczenie i pełny zakres przewijania. Nie zastępuj tego ucinaniem
  danych ani szacowaniem szerokości znaków Unicode. Przy zamianie lub skróceniu
  tekstu odbuduj fragmenty. Bez trybu końcówki nie rozbijaj ponownie całego wyjścia
  na linie w `OutputBlock`.
- Markdown może ponownie parsować tylko ostatni blok wraz z końcowymi odstępami,
  kiedy wcześniejsze bloki są niezależne. Lista, tabela, cytat, nagłówek setext
  i otwarty blok kodu nadal mogą zmienić postać. Składnia odnośników referencyjnych,
  normalizacja CR, edycja i zmiana opcji wymagają pełnego parsera. Późna definicja
  odnośnika może zmienić tokeny wcześniejszego bloku mimo niezmienionego `raw`.
  Testuj zgodność ze zwykłym lexerem na każdej granicy dopisywanego tekstu.
- Zachowuj tożsamość niezmienionych wierszy. Projekcje `key`/`group` są czystymi
  funkcjami niezmiennych danych; zmiana funkcji wymaga ponownego sprawdzenia.
  Mapa kluczy służy do uzgadniania zmienionej kolejności, nie do ponownej alokacji
  całej historii po każdej delcie. W Svelte sprawdzaj aktualizacje propsów wierszy
  licznikami w osobnej próbie diagnostycznej, poza nagraniem porównawczym.
- Kontener scrolla o ustalonej wysokości i istniejącym przycinaniu może izolować
  rozmiar, layout i paint przez `contain: strict`. Nie stosuj tej reguły do elementu,
  którego rodzic potrzebuje wysokości treści. Zachowaj obserwator wzrostu i semantykę
  intencji czytelnika: każde porównanie obejmuje odstęp od końca i dryf kotwicy.
  `content-visibility` z przybliżoną wysokością nie zastępuje tych sprawdzeń.
- `Paint` korzenia `#document` z clipem viewportu nie wskazuje źródła invalidacji
  ani nie dowodzi odmalowania każdego piksela. Nie sumuj zagnieżdżonych czasów
  węzłów z czasem korzenia. Analizuj też `PrePaint`, `Layerize` i `Commit` oraz
  inne panele na tej samej stronie, zanim dodasz warstwy lub kolejne ograniczenia
  paint w osi czasu. Koszt obserwacji widoczności też należy do budżetu klatki.
- Porównuj co najmniej trzy naprzemienne pary przed/po, po dwie minuty każda,
  z identycznym fixture i przypisaniem CPU. Na współdzielonym hoście rejestruj
  `/proc/loadavg` i `vmstat` przed próbą oraz przez całe nagranie. Odrzuć i powtórz
  próbę z przeciążeniem lub intensywnym swapem; `taskset` ogranicza powinowactwo,
  ale nie rezerwuje rdzeni przed innymi procesami. Nie uruchamiaj wtedy buildów,
  testów ani analizatora śladów. Raportuj również paint ms/s, dostarczone ticki
  i pamięć; wynik eksploracyjny przy obciążonym hoście nie potwierdza celu wydajności.

Otwórz `/dev/long-thread?turns=1000&inherited=0` w jednej przeglądarce na swoim
BFF. Trasa używa produkcyjnych komponentów osi czasu, ale dane dostarcza fixture,
bez pobierania historii z gatewaya. Nie mierzy więc czasu bazy ani sieci.

1. Poczekaj na `window.__benchReady`, następnie wykonaj
   `await window.__benchRun()` w konsoli lub przez CDP/Playwright jako narzędzie.
2. Odczytaj `JSON.stringify(window.__bench)`. `mountMs` obejmuje ponowny montaż
   gotowej osi czasu do drugiej klatki (proxy paint, nie cold navigation/TTI).
   `delta*` mierzy reducer, aktualizację Svelte i wymuszony layout. Scroll obejmuje
   80 kroków po 90% viewportu. `nodes` liczy elementy wewnątrz scrollera.
3. Uruchom `window.__benchSession.run(30, 1000)` i zachowaj wynik poza repo.
   To rzeczywiste 30 minut: otwieranie różnych syntetycznych historii, 200 delt
   tekstowych po 25/s, zakończenie tury i przewijanie. `status()` pokazuje postęp,
   `stop()` kończy po bieżącym kroku. Nie przeładowuj strony podczas sesji.
4. Porównaj próbki heap i DOM w kolejnych cyklach oraz long tasks. Brak
   `performance.memory` oznacza brak pomiaru heap. To licznik Chromium, nie
   retained heap po GC; do potwierdzenia wycieku użyj snapshotów Memory w DevTools.
5. Sprawdź jasny/ciemny schemat, desktop/telefon, streaming, rozwijanie foldu,
   stabilność pozycji przy czytaniu historii i `prefers-reduced-motion`.

Koszt handlera sesji obejmuje dekodowanie JSON protobuf i `ThreadState.apply`.
Nie obejmuje transportu EventSource ani renderowania (które mierzy `delta*`).
Cold navigation, pierwszy paint i interaktywność wymagają osobnego nagrania
Performance/Navigation Timing na produkcyjnym buildzie z zasianymi danymi;
nie należy nazywać pomiaru remountu czasem otwarcia pełnego wątku.

Po `bun run --filter @canopy/web build` uruchom
`bun scripts/bench/bundle-sizes.ts`. Wynik dla każdego węzła SvelteKit obejmuje
statyczną sumę importów strony, powłoki i jej layoutów, z deduplikacją plików.
Podaje nazwę trasy oraz surowe i gzip JS/CSS. Trasy i węzły czyta z manifestu SvelteKit.
Dynamiczne importy, gramatyki highlightera i żądania sieciowe nie należą do tej sumy.

## Mobile: pomiary bez natywnego runtime

Listę kontrolną przeglądu zmian w kodzie `apps/mobile` (kaskady renderowania, strumienie RPC,
synchroniczne I/O, animacje Reanimated, scroll/pasek stanu iOS i moduły natywne) opisuje
[przegląd zmian mobilnych](mobile-review.md).

`bun scripts/bench/client-js.ts` raportuje medianę i p95 po rozgrzewce:
dekodowanie i reducer 200 delt, przygotowanie web feedu, mobilne `visibleTurns`,
`turnBody` dla zwykłej tury i 5000 zagnieżdżonych itemów, tokenizację długiego
Markdown oraz zapis tej samej i nowej rewizji cache i zimny odczyt z dekodowaniem.
Dane mają domyślnie 1000 tur;
`CANOPY_BENCH_TURNS` zmienia rozmiar. Cache używa adaptera bez dysku: wynik nie
obejmuje kosztu `expo-file-system`. Bun/JSC nie przewiduje czasów Hermes ani UI.

Jeśli zmiana może wpłynąć na zgodność z istniejącym runtime OTA, porównaj
fingerprint bazowej i zmienionej rewizji dla platform objętych zmianą. Hash
powinien pozostać ten sam, gdy zmiana ma działać z istniejącą binarką.
W `apps/mobile` wybierz odpowiednie polecenie:

```bash
bunx eas-cli@27.4.1 fingerprint:generate --platform ios --build-profile production --json --non-interactive
bunx eas-cli@27.4.1 fingerprint:generate --platform android --build-profile production --json --non-interactive
```

Gdy badasz wpływ zmiany na rozmiar bundla, porównaj rozmiar `.hbc` i assetów
przed i po zmianie na badanej platformie. Użyj `bunx expo export --platform ios
--output-dir "$TMPDIR/export-ios"` lub odpowiednika dla Androida. Sprawdź obie
platformy, jeśli zmiana może wpłynąć na ich bundle w różny sposób. Eksport tworzy
bundle JS i assety lokalnie, bez APK/IPA i publikacji OTA.

## Profilowanie na urządzeniu

Przy zgłoszeniu temperatury lub zużycia baterii najpierw nagraj osobno iOS i Android:
listę z co najmniej dwoma pracującymi wątkami, streaming otwartego wątku, bezczynny
wątek, panel PR oraz dwie minuty bezczynnej listy. Zapisz rewizję JS, runtime natywny,
tryb deweloperski i stan aplikacji. Zbierz CPU procesu i wątków, FPS JS/UI, rendery/s,
aktywne timery, wybudzenia i żądania/wiadomości na minutę. `adb top -H`, `dumpsys cpuinfo`
i `dumpsys gfxinfo` oraz Instruments Time Profiler rozdzielają koszty platformy;
React Profiler i Hermes wskazują JS. Nie loguj payloadów ani identyfikatorów rozmów.
Odróżniaj brak prezentowanych klatek w spokojnym UI od utraconych klatek.

Samo uruchomienie development launchera nie jest scenariuszem Canopy. Gdy sterowanie
urządzeniem lub zgodny development build jest niedostępny, raportuj brak pomiaru CPU/FPS
i termiki. Lokalna instrumentacja hooków może policzyć timery, odczyty i wywołania
workletów przy zadanym zegarze, ale nie mierzy natywnych wybudzeń, kosztu GPU ani renderów
React. Nie przeliczaj takich liczników na oszczędność baterii. Instrumentację i ślady
zachowuj poza repozytorium; do PR trafiają liczby z opisem metody i ograniczeń.

`TMPDIR` na dysku, następnie `bun scripts/bench/image-cache.ts`, mierzy liczbę żądań
i bajty odpowiedzi HTTP dla 20 miniatur po 16 KiB: dwa przejścia i ponowne otwarcie,
a osobno restart cache w tym samym parowaniu. Porównuje poprzedni odczyt przy każdym
montowaniu z rzeczywistym stanem cache i filesystemem Node. Nie mierzy RPC ani renderera:
widoczność jest symulowana. Na urządzeniu powtórz scenariusz, rejestrując `GetAttachment`
i `GetThreadBlob` w profilerze sieci, bez zapisywania treści lub identyfikatorów użytkownika.
Sprawdź także anulowanie przy szybkim scrollu, pełny viewer, restart, unpair i revocation;
po unpair katalog obrazów ma być pusty. Pamięć bitmap sprawdź narzędziami platformy.

W prywatnym stosie web wyślij 20 deterministycznych PNG (np. canvas 256 × 256 z szumem),
po 10 załączników na wiadomość. Worker pomiarowy zgłasza katalog załączników,
ale nie odczytuje plików i nie uruchamia modelu. W przeglądarce wyczyść Resource Timing
przed pierwszym przejściem. Przewijaj ostatnie dwie tury w krokach 400 px, czekając
na render, następnie powtórz i ponownie otwórz wątek. Dla `/api/attachments/` zsumuj
`encodedBodySize` tylko przy `transferSize > 0`, osobno policz żądania sieciowe i cache hits.
Przy walidacji nagłówków użyj osobnej próby, aby wymuszony `If-None-Match` lub pełny
wariant obrazu nie zmienił wyniku. Nie wyłączaj cache w DevTools. Istniejące private/immutable
już oszczędzało ponowne transfery web; ETag nie jest dodatkowym spadkiem bajtów przy świeżym cache.

Na zgodnym kliencie z modułami natywnymi otwórz te same dane: 1000 tur, jedną turę
z 5000 itemów i odpowiedź zawierającą kod, tabelę oraz diff. Użyj React Native
DevTools Profiler do nagrania 200 delt po 25/s: policz commity i renderowane
zakończone tury, osobno koszt JS oraz layout/native. Sprawdź powrót do początku,
otwieranie foldu, klawiaturę i anchor po dopisaniu historii.

FlatList wirtualizuje **tury**, więc jedna bardzo długa odpowiedź nadal tworzy
cały widok natywny. Nie podawaj fikcyjnego `getItemLayout`: wysokości Markdown
i rozwijanych foldów są zmienne. Dobieranie `windowSize`, batch size i clippingu
wymaga pomiarów na słabszym Androidzie i iPhonie; agresywne zmniejszenie okna może
powodować puste obszary przy szybkim scrollu. Zapisz konfigurację i liczbę
zamontowanych tur w nagraniu.

Przy zmianach rozwijania pracy wykonaj osobną próbę Profilerem lub tymczasowymi
licznikami renderów, poza pomiarem klatek. Po ustaleniu listy przełącz dziesięć razy
fold zakończonej tury, potem grupę narzędzi; wyklucz początkowy montaż i osobno
policz montowane dzieci. Zapisz liczbę renderowanych komórek tur na przełączenie
przed i po zmianie oraz rozmiar zamontowanego okna. Ręczna zmiana grupy ma pozostać
w tej grupie; nie wymaga renderu tury ani innych komórek. Przy foldzie zmienia się
jedna tura. Nie traktuj odczytu kodu ani liczb web jako pomiaru React Native.
Nagraj też pozycję nagłówka klatka po klatce podczas otwierania, zamykania i szybkiej
zmiany kierunku: najnowsza tura przy końcu, środek historii, klawiatura otwarta/zamknięta,
ograniczenie ruchu i doczytanie starszych tur. Porównaj przewijanie 1000 tur przed i po;
po rozwinięciu wielu foldów uwzględnij pamięć zachowanych dzieci w oknie FlatList.

Korekta ręcznego rozwinięcia mobile musi być idempotentna: ponowny odczyt tej samej
geometrii ma dawać ten sam docelowy offset. `measure().pageY` uwzględnia checkpoint
przewinięcia z drzewa Fabric, który może pozostawać w tyle za natywnym `scrollTo`.
Nie odejmuj tego samego błędu od optymistycznie aktualizowanego offsetu w kolejnych
klatkach. Pomiar nagłówka względem jego komórki usuwa wspólny checkpoint; test
`mobile-disclosure-anchor.test.ts` sprawdza tę matematykę, nie płynność urządzenia.

W narzędziach pamięci platformy nagraj 30 minut przełączania wątków, przechodzenia
w tło i otwierania/zamykania dużych obrazów. Porównaj heap Hermes, pamięć bitmap
i pamięć procesu po zamknięciu viewerów. Osobno zmierz odczyt/zapis cache na
prawdziwym filesystemie. Wnioski o pamięci obrazów, płynności UI i energii wymagają
tych pomiarów; harness Bun ich nie zastępuje.

## Pasek boczny i indeks wątków na żywo

Pasek korzysta z wątku obecnego w indeksie. Dodatkowy odczyt jest potrzebny,
gdy go brakuje, np. przy bezpośrednim wejściu do archiwum. Lokalne filtrowanie
działa od razu. Wyszukiwanie archiwum czeka 250 ms po zmianie tekstu, a usunięcie
filtra działa natychmiast. Zmiana zapytania przerywa poprzedni odczyt aż do gRPC.
Przy pierwszym otwarciu wątku panel czeka do 250 ms na historię, która i tak
unieważnia indeks artefaktów. Jeśli strumień się opóźnia, panel pobiera indeks
niezależnie. Powrót do zapamiętanej historii nadal odświeża indeks.

Odczyt czekający na pierwsze dane overview ma własny limit 10 s. Ponowienie
połączenia w tym czasie zachowuje pierwotny termin. Po jego upływie BFF usuwa
oczekujący odczyt, nawet jeśli gateway nadal jest niedostępny.

Po pierwszej migawce SSE BFF odtwarza wyniki wprost z pamięci podręcznej.
Lista oczekujących wyników przechowuje słabe referencje. Pomija wyniki
wycofane lub zastąpione podczas odtwarzania. W ten sposób migawka i wyniki
odczytów mają niezależne limity 8 MiB. Bieżące zdarzenia czekają w ograniczonej
kolejce. Zamknięcie sesji anuluje również odświeżenia i odczyty poza cache.
Cofnięcie dostępu przerywa odczyty prywatne w danym zakresie. Odłączenie jednej
karty pozostawia współdzielone RPC dostępne dla pozostałych kart.

Próg kolejki SSE wynosi domyślnie 1 MiB zakodowanych danych. Pojedyncza ramka
może przekroczyć próg. BFF czeka wtedy do 3 s na zwolnienie miejsca przez
odbiorcę (`pull`). W tym czasie nie pobiera kolejnej ramki i pomija heartbeat.
Po przekroczeniu czasu zamyka strumień i anuluje jego subskrypcję. Anulowanie
żądania lub odczytu przerywa oczekiwanie od razu. Przy diagnozie powtórnych
połączeń sprawdź w logach BFF `Event stream stalled` oraz [limity buforów
overview](ui-api.md#współdzielone-odczyty).

BFF współdzieli jeden `WatchOverview(includeSnapshot: true)` między oknami i kartami
danego procesu oraz celu gatewaya. Materializuje overview, indeks wątków i ustawienia;
frontend dostaje gotowy snapshot i zmiany przez SSE. Do 32 headów steruje jedną
kolejką skończonych odczytów historii, bez stałego watcha każdego wątku. BFF trzyma
LRU 32 ogonów / 16 MiB zakodowanego protobuf; budżet nie jest pomiarem heapu ani RSS.
Cache renderera i retencja wczytanych stron pozostają oddzielne; Electron zapisuje
na dysku ograniczony ogon. Zestaw obejmuje
12 ostatnich widocznych korzeni paska, wątki pracujące, nieobejrzane wyniki i przypięcia,
z twardym limitem 32. Archiwum jest wykluczone. Widoczne ostatnie wątki mają pierwszeństwo.
„Widoczne” oznacza korzenie po filtrach projektu i wyszukiwania, a nie pozycję
w viewport. Ostatnie 12 wybieramy zawsze według `Last activity`: `last_reply_at`,
z datą utworzenia jako fallbackiem, niezależnie od wybranego `Created` lub `Custom`.
Ręczne przeciągnięcie i pozycja przypięcia nie zmieniają tej kolejności;
przypięte wątki dołączają osobno w ramach wspólnego limitu.
BFF zapisuje ograniczony checkpoint bez starszych stron wczytanych przez renderer.

Karta trzyma jeden SSE overview przez całą nawigację. Przełączenie wątku i zmiana zestawu
dogrzewania wysyłają nowy wybór na otwarty strumień (`PUT api/overview/events/{id}`,
[ui-api.md](ui-api.md)); BFF zmienia dzierżawę, dogrzewanie i head'y w miejscu. Head'y
idą osobnym `WatchThreadHeads`, więc nowa suma zestawów otwiera tylko ten lekki strumień,
a współdzielony `WatchOverview` nie restartuje się i nie wysyła ponownie snapshotu.
Wcześniej każde przełączenie zamykało SSE: nowe połączenie odtwarzało snapshot i `feeds`,
a restart `WatchOverview` dosyłał drugi snapshot (0,5–1 MB na desktopie). Samo `feeds`
odświeżało listę botów i centrum aktualizacji, a na desktopie po HTTP/1.1 kolejne żądania
opóźniały te o niskim priorytecie. Rzeczywista przerwa nadal zamyka SSE: ponowne połączenie
otwiera się z bieżącym wyborem, dostaje snapshot z nową rewizją i wywołuje resync.

Renderer web/desktop pobiera pełną treść dużego wpisu na żądanie. Zamontowany wiersz
i akcje odpowiedzi współdzielą wynik dla konkretnego wątku i SHA-256. Po odmontowaniu
ostatniego odbiorcy cache zachowuje do 32 ostatnio używanych wyników o łącznym
rozmiarze do 8 MiB według rozmiarów zakodowanych treści. Większy wynik jest dostępny
do końca wyświetlania. Po usunięciu z cache ponowne rozwinięcie pobiera go ponownie.
Reset historii wątku usuwa jego wyniki i anuluje odczyty w toku. Wyczyszczenie sesji
obejmuje wszystkie wątki.

Na ekranie głównym telefon wybiera 4 ostatnie korzenie, ogranicza cały zestaw
do 6 wątków i rozdziela starty o 10 s (do 6 odczytów na minutę).
Po 5 s bezczynności w widocznej, zsynchronizowanej rozmowie ta sama kolejka
może pobrać zmiany w dwóch innych wątkach. Starty dzieli co najmniej 30 s
(do 2 odczytów na minutę). Wybór wątków, przetwarzanie kolejnych partii i
kodowanie wyniku korzystają z `requestIdleCallback`. W tym trybie telefon
pomija lokalne kopie powyżej 128 KiB i przerywa kodowanie po przekroczeniu
tego limitu. Rozmiar odpowiedzi sieciowej mierz osobno.

Przy profilowaniu porównaj pierwsze otwarcie, powrót z dysku, spokojne czytanie
i ciągły napływ wiadomości. Wywołaj zmianę w innym wątku i sprawdź, czy
`WatchOverview` i `WatchThread` otwartej rozmowy pozostają połączone.
Sprawdź anulowanie odczytu po dotyku oraz brak dodatkowych odczytów historii
podczas pisania i trwającej odpowiedzi. Porównaj liczbę wybudzeń, transfer
i zużycie energii na urządzeniu z pomiarem bez zmian w innych wątkach.
W trakcie strumienia sprawdź opóźnienie obsługi dotyku również podczas
okresowego zapisu historii. Koder może przechować do 4 MiB bloków ostatniej
wersji poza LRU. Po restarcie telefon korzysta z istniejącego cache na dysku.
Retencja mobilnych widoków korzysta z tego samego `RetainedThreads`: 12 wątków /
12 MiB protobuf oprócz cache, z ochroną zamontowanego ekranu. Zachowuje strony,
kursor i ręczne wybory foldów/grup; dalekie okno dogrzewania trafia do osobnej kopii,
a powrót wznawia kursor widoku przez partie rekordów. Wysokości komórek `FlatList`
nie są zachowywane między ekranami; wymagają weryfikacji na urządzeniu.
Warunki działania i wykrywanie Low Power Mode opisuje
[synchronizacja historii wątków](mobile.md#synchronizacja-historii-wątków).

Jedno zadanie dogrzewania może działać naraz; starty w BFF są oddalone
o co najmniej 2 s (najwyżej 30 dodatkowych odczytów gRPC na minutę, łącznie dla wszystkich
wątków i okien tego procesu). Renderer nie wysyła żądań HTTP dogrzewania ani nie
pobiera tych ogonów poza otwarciem wątku. Ten limit dotyczy wyłącznie cache poza ekranem: widoczny wątek zachowuje
swój strumień, a otwarcie od razu wznawia jego kursor. Przy wielu pracujących wątkach
cache w tle może pozostawać starszy dłużej; kolejne otwarcie nadrabia brakujące partie.
Bez zmian headów nie ma odczytów danych.
Scalenie powtarzających się headów nie tworzy kolejki. Nieudany odczyt czeka 30 s;
każde zadanie ma timeout 8 s. Rotacja zapobiega zagłodzeniu przez stale rosnący head.
Nawigacja anuluje zadanie i daje widocznemu widokowi
co najmniej 500 ms pierwszeństwa. Brak subskrybentów zatrzymuje dogrzewanie;
połączenie overview utrzymuje model BFF, dopóki proces obsługuje ten sam cel gatewaya.
Polling headów pozostaje wewnątrz strumienia: najwyżej 30 ograniczonych odczytów SQL
na minutę i proces BFF, bez dodatkowych żądań HTTP renderera ani odczytów sieciowych domu.

Settings → Diagnostics rozdziela stare proxy drugiej klatki od czasu
`Thread current state visible`: nawigacja → pierwsze rAF po zastosowaniu danych
aktualnych względem ostatniego headu. `Warm cache hit` to średnia z 0/100 dla otwarć
z aktualnym checkpointem w pamięci; stary cache nie jest trafieniem. Rejestr obejmuje
też licznik `Background thread requests` renderera (po przeniesieniu do BFF równy zero)
oraz `Thread cache payload` renderera w bajtach. Nie obejmują pamięci ani odczytów BFF.
Otwarcia czasowe zachowują dotychczasowe próbkowanie 10%; hit rate i żądania obejmują
wszystkie otwarcia i odczyty. Żadne identyfikatory ani treść nie trafiają do metryk.
Rzeczywisty heap należy mierzyć osobno. rAF jest proxy gotowości renderera, nie
potwierdzeniem prezentacji klatki przez kompozytor.

Porównuj zimny cache i ciepły cache z już załadowanym kodem trasy; kompilacja Vite
nie należy do kosztu dogrzewania. W osobnej próbie sprawdź pełne zimne otwarcie.
Po pobycie na liście sprawdź, że pierwszy render zawiera najnowszy ogon, a watch
otrzymuje checkpoint z cache. Zapisz liczbę dodatkowych odczytów na minutę,
payload LRU i heap. `CANOPY_BENCH_CONTAINER` pozwala nadać prywatnemu kontenerowi
pomiarowemu nazwę z prefiksem `canopy-`; istniejący kontener o tej nazwie nie jest
usuwany, jeżeli uruchomienie nowego się nie powiodło.
Sonda `probeThreadNavigation` rozróżnia zachowany widok z historią (`retained`)
i potwierdzoną zgodność kursora z overview (`cacheCurrent`). Rejestruje też rozmiar
cache i licznik żądań przed otwarciem. Przy serii powrotów porównaj medianę i p95
z osobnymi wynikami pierwszych otwarć. Co kilka cykli wróć do tej samej rozmowy
i porównaj po odśmiecaniu wielkość sterty JS, liczbę węzłów DOM i nasłuchów.
`threadWarmingUsage` z tego samego modułu pozwala porównać licznik po 60 s;
różnica to żądania/min bez kasowania agregatów Diagnostics.

Przy pomiarze nawigacji rozróżnij liczbę wierszy w DOM i rozmiar indeksu.
Pojedynczy widoczny wątek może mieć tysiące archiwalnych agentów. Sprawdź osobno
pisanie w edytorze, przełączanie już odwiedzonych rozmów i aktualizacje innego
wątku w tle. Czas synchronicznej obsługi `keydown` nie obejmuje rysowania znaku.

- Zwykłe pisanie w edytorze pomija przegląd poleceń po sprawdzeniu skrótu palety.
  Przy obsłudze pozostałych klawiszy lista celów nawigacji po wątkach i projektach
  powstaje tylko dla pasującego skrótu użytkownika. Paleta i ustawienia skrótów nadal
  korzystają z pełnej listy. Zmiana tekstu wyszukiwania w palecie filtruje bieżący poziom.
- Przy co najmniej 512 wątkach na bieżącym poziomie palety dopasowania wątków liczy
  Web Worker. Pierwsze zapytanie przekazuje tytuły i słowa kluczowe, kolejne tylko
  zmienione pozycje i nowy rozmiar indeksu. Zmiana kolejności może zmienić wiele pozycji.
  Zamknięcie palety zwalnia worker. Mierz osobno start, czas zajęcia głównego wątku
  przez `postMessage`, czas do odpowiedzi i czas do wyświetlenia wyników.
  Sprawdź też liczbę opcji w DOM po wejściu do projektu i skoku na koniec listy.
- Zwinięta karta Thread details montuje zawartość dopiero przy pierwszym otwarciu
  w danej rozmowie. Zachowuje ją podczas zamykania i ponownego otwarcia. Porównuj
  przełączenia wątków osobno ze zwiniętą i rozwiniętą kartą.
- Przy śledzeniu końca `VirtualFeed` utrzymuje zapas wierszy tylko nad widokiem.
  Początkowy zapas wynosi 240 px. Gdy przeglądarka zgłasza co najmniej 4 ms
  wolnego czasu, zapas nad końcem rośnie o 360 px na wywołanie. Przy krótszej
  przerwie, po upływie terminu, bez `requestIdleCallback` i przy dopełnianiu
  obu stron widoku krok wynosi 120 px. Docelowy zapas pozostaje taki sam.
  Porównaj liczbę zamontowanych artykułów po otwarciu i po uzupełnieniu zapasu
  w bezczynności. Przy ruchu w górę sprawdź też pierwszy gest kółka, powrót do
  wpisu z zachowaniem przesunięcia i płynny skok do najnowszej wiadomości.
  Zmiany szerokości paska przewijania trafiają bezpośrednio do nakładek,
  a wysokość widoku wątku ustawia zmienną CSS tylko na odtwarzaczu wideo.
- Ukryta karta przeglądarki wstrzymuje uzupełnianie zapasu, montowanie
  kolejnych partii listy wątków i pobieranie pierwszej strony archiwum na zapas.
  Dwa ostatnie zadania czekają też na otwarcie paska bocznego. Na wąskim
  ekranie decyduje widoczność szuflady. Zapis historii przy opuszczaniu
  wątku działa także w tle.
- Podczas zmiany szerokości paska bocznego tylko jego kolumna i kolumny
  rozmowy odczytują docelową szerokość i czas przejścia. Te właściwości CSS
  nie są dziedziczone. `ResizeObserver` odczytuje pozycję listy i szerokość
  paska przewijania przed korektą przewinięcia. Do następnej klatki trafia
  ostatni pomiar. W śladzie sprawdź wymuszone przeliczenia układu podczas
  zwijania, rozwijania i przeciągania paska.
- Zmiana liczby subagentów może zmienić szerokość przycisku szczegółów. Miejsce
  na przycisk wyliczają tylko kolumny wiadomości, kompozytora i jego akcji.
  Wysokość zarezerwowaną na kompozytor odczytują bezpośrednio kontener przewijania
  i otwarty podgląd 3D. Dzięki temu zmiany obu wymiarów nie wymuszają dziedziczenia
  nowych zmiennych CSS przez wszystkie wiadomości.
- Przywracanie panelu plików wyłącza przejścia bezpośrednio na wybranych elementach.
  Zmiana dziedziczonego czasu przejścia wymuszała przeliczenie stylów całej rozmowy.
  Przy analizie CSS w Chromium sprawdź też reguły z `:has()` i ogólnym selektorem
  potomka, np. `button`. Stan przeciągania okna i obsługi wskaźnika w odtwarzaczu
  dziedziczą teraz kontrolki wewnątrz odpowiedniego paska.

Zdarzenie zmiany wątku w overview zastępuje indeks wątków (`OverviewState.threads`), więc wszystko,
co czyta cały indeks, przelicza się przy każdym zdarzeniu. Koszt ma rosnąć z liczbą
zmienionych wierszy, nie z liczbą wątków:

- Lista i dobór wątków do dogrzania korzystają z mapy overview do odczytu rodziców.
  Osobna mapa powstaje przy izolacji wątków Autoresearch. Tylko aktywne wątki objęte
  filtrami wymagają sprawdzenia uśpienia. Wyszukiwanie po tytule archiwalnego agenta
  nadal odnajduje jego wątek główny.
- Wiersz długiej listy nie czyta indeksu, mapy wpisów ani wspólnych tablic. Lista trzyma
  stabilną tablicę kluczy (zmienia się tylko przy zmianie kolejności), a każdy wiersz czyta
  własny slot `Keyed` (`#lib/shared/keyed.svelte.ts`), synchronizowany w `$effect.pre` przed
  listą. Slot dostaje nową wartość tylko wtedy, gdy zmieniło się to, co wiersz pokazuje
  (`sidebarRows` + `sameSidebarRow`: wątek, dzieci, projekt, worker, otwarte drzewo).
  Puste listy dzieci to jedna stała, nie nowa tablica przy każdym przeliczeniu.
- `{#each}` z `animate:` mierzy wszystkie elementy przy każdej zmianie tablicy. `reorder`
  nie animuje wierszy, które przed i po przestawieniu są poza ekranem.
- Gałąź wątków bocznych animuje tor siatki od `0fr` do `1fr`. Rozmiar treści
  wylicza CSS, więc montowanie gałęzi nie wymusza dodatkowego layoutu przez
  odczyt `offsetHeight`. Przy analizie przełączenia między dwiema otwartymi
  wcześniej rozmowami z wątkami bocznymi sprawdź pierwszą klatkę i dalszy ruch.
  Wpisy Long Task i Long Animation Frame obejmują dopiero pracę rzędu 50 ms.
  Odstępy rAF ujawniają także krótsze przerwy w pracy renderera.
- Wiersze poza ekranem mają `content-visibility: auto` z `contain-intrinsic-size: auto`
  równym wysokości wiersza dla danego breakpointu i `overflow-clip-margin` na pierścień
  fokusu. Chromium obserwuje każdy taki element wewnętrznym IntersectionObserverem
  przy każdej klatce: 500 wierszy kosztowało ok. 0,5–0,8 ms na klatkę, ale pre-paint,
  paint i layerize całego paska spadły bardziej (także przy streamingu w innym widoku).
  Stosuj to tylko na długich listach i mierz oba składniki
  (`IntersectionObserverController::computeIntersections` i etapy paint).
  Nie zastępuj tego wirtualizacją: lista zostaje w DOM dla wyszukiwania w stronie,
  kolejności Tab i drzewa dostępności.
- Dane pochodne strony wątku (drzewo, subagenci w trayu) zachowują poprzednią wartość,
  gdy przebudowa daje te same elementy (`retain` z `@canopy/domain/same-items`). Szukanie
  wątku po id używa mapy indeksu, nie `find` po liście projektu.
- Odświeżenia wyzwalane zdarzeniami filtruj tym, czego naprawdę dotyczą: status
  i aktywność aktywnego wątku nie pobierają stron archiwum (`changesArchived`,
  `indexChangesArchived` dla klientów trzymających całą listę).
- `Intl.DateTimeFormat` twórz raz na zestaw opcji; listy formatują daty w każdym wierszu.
- Komponent powtarzany w wierszach nie rejestruje nasłuchów na `document`, jeśli nie są
  potrzebne (tooltip nasłuchuje stuknięć poza sobą tylko dla `touch: "tap"`).
- Ciągłe animacje wskaźników pracy (`Spinner`, `StatusDot`, `ProgressRing`, `TaskMark`,
  `SyncStatus`, obracane ikony akcji i pierścień w **Activity notch**) obracają lub
  skalują osobny kontener HTML (`<span>`), a nie bezpośrednio `<svg>` ani element `<path>`:
  w Chromium transformacje na elementach SVG wracają do głównego wątku i wymuszają
  przeliczanie stylów (a przy `transform-box: view-box` także layout) przy każdym
  odświeżeniu ekranu (do 120 Hz). Ciągłe pętle tła używają `runningAnimation` do
  wstrzymywania poza widokiem, a shimmer etykiet (`LiveText`, `BotStatusLine`,
  rozwinięty Activity notch) przesuwa warstwy wyłącznie przez `transform`, bez
  animowania `mask-position` ani `background-position`. Przy wstrzymaniu animacji
  `LiveText` i `BotStatusLine` ukrywają warstwę z maską. Obserwowany kontener
  zachowuje rozmiar, dzięki czemu powrót do widoku wznawia animację.
- Maskotki w webie i Desktopie współdzielą jeden zegar. Po ustaleniu pozy i kierunku
  wzroku zegar czeka do następnego mrugnięcia, spojrzenia lub końca reakcji na kursor.
  Ruch kursora, zmiana stanu i ponowne pokazanie karty budzą go od razu. Podczas pisania,
  oczekiwania, gestów i w podglądzie wyglądu klatki nadal wyznacza przeglądarka.
  Aktywna postać nie wymusza obliczania macierzy SVG dla uśpionych sąsiadów.
  W stanie pracy po zakończeniu sprężystego przejścia `MascotWave` porusza
  trzema kontenerami HTML przez `transform` i `opacity`. Po zmianie stanu
  wspólny zegar wznawia rysowanie SVG od bieżącej fazy fali.
  Przy pisaniu i oczekiwaniu `MascotLayers` rozdziela postać, powieki i źrenice.
  Te same macierze sterują ruchem warstw, więc przeglądarka może wykorzystać
  gotowy obraz cieniowanej postaci przy zmianie spojrzenia. Wskazówka
  `will-change: transform` dotyczy tylko tych trzech małych warstw. Znikają
  po zakończeniu animacji, ukryciu karty lub wyjściu postaci poza widok.
- Mobile: wiersze FlatList są w `memo` z komparatorem obejmującym dane wiersza.
  Status i wiek subskrybują jeden zegar przez `useTimeLabel`; snapshotem jest gotowy
  tekst, więc tyknięcie bez zmiany etykiety nie renderuje nawet komponentu statusu.
  Lista i cały wiersz nie subskrybują zegara. Zegar zatrzymuje się poza aktywną aplikacją,
  a pierścień pracy obraca Reanimated na wątku UI, bez pętli klatek JS; ustawienie
  ograniczenia ruchu pozostawia statyczny pierścień. Listy pochodne overview
  (`workers`, `projectChoices`) są w `useMemo`.

Ręczne porządkowanie nie pobiera ponownie listy. Każde przeniesienie zapisuje jeden
klucz w gatewayu i stosuje pojedynczą deltę metadanych. Web podczas przeciągania
przesuwa tylko kopię wiersza i wskaźnik celu przez `transform`; trafienie celu jest
walidowane dopiero po zmianie kandydata. Stabilne sloty wierszy oraz tablica kluczy
pozostają podstawą renderowania; FLIP uruchamia się po zatwierdzeniu nowej kolejności.
Mobile przechowuje geometrię zamontowanych komórek w shared values i przesuwa
nakładkę oraz wskaźnik na wątku UI. FlatList zachowuje okno wirtualizacji przy
przeciąganiu; nie powiększa go do liczby wszystkich wątków. Zdarzenia palca nie
zmieniają stanu listy w React ani nie wywołują RPC przed upuszczeniem.

Scenariusz pomiaru paska: 500 zasianych wątków, otwarty inny, bezczynny wątek, 10 wątków
pracuje. Co 50 ms jeden z nich zmienia status, tytuł, liczbę zadań w tle lub ostatnią
wiadomość, przez tę samą ścieżkę co handler SSE (JSON → protobuf → `OverviewState.apply`).
Jak w gatewayu, `lastActivityAt` (a więc miejsce na liście) zmienia się tylko przy starcie
lub końcu tury. Aktualizacje wstrzykuje się przez tymczasowe wystawienie `OverviewState`
na `window` w lokalnej kopii, nigdy w repozytorium. Zgodność zachowania sprawdza
deterministyczna sekwencja zdarzeń: kolejność wierszy, `data-calm`, `data-result`,
`data-unread`, `aria-current` i tekst wszystkich wierszy muszą być identyczne przed i po
zmianie. Pętla rAF harnessu wymusza klatkę główną przy każdym odświeżeniu ekranu; podaj
też przebieg bez aktualizacji jako tło.
