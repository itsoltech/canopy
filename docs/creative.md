# Creative w Canopy

Status (2026-12-29, kod źródłowy). Web, Desktop i aplikacja na iOS i Androida
wyświetlają podgląd projektu Remotion z workera. Można zmieniać proporcje paneli,
zwijać grupy warstw, odsłuchać miks, wybrać warstwę lub klatki, porównać
wersje i dodać uwagę do szkicu wątku. W webie i Desktopie można też
[edytować warstwy](#edycja-warstw) bez wysyłania wiadomości do agenta.
Dostępność w kanałach zależy od [wydania](release.md).

## Pierwszy podgląd

Otwórz wątek w katalogu projektu. Przykładowa prośba do agenta brzmi
„Pokaż w Creative pierwsze 10 sekund kompozycji Main z dźwiękiem i warstwami.
Zaznacz moment wejścia tytułu”.

1. Agent rozpoznaje plik wejściowy, kompozycję, liczbę klatek na sekundę
   i potrzebne dane wejściowe. Uruchamia [polecenie workera](../apps/worker/src/creative/cli.ts)
   w powłoce wątku. Obowiązują bieżące uprawnienia do uruchamiania kodu projektu.
2. Po zakończeniu agent sprawdza wynik i wywołuje
   [`show_timeline`](agent-bus.md#oś-czasu-show_timeline).
   Wybierz **Creative** na pasku wątku lub **Open timeline** przy wywołaniu.
   Możesz też otworzyć plik `*.creative.json` w **Files** lub z odnośnika agenta.
   Ta droga działa również w sesji bez narzędzia `show_timeline`.
3. Przeciągnij po osi, aby zaznaczyć fragment. Kliknięcie warstwy zaznacza
   jej część obecną w renderze. **Cite selection** lub **Cite frame** wstawia
   do szkicu cytat z wersją, kompozycją, klatkami, fps i nazwą wybranej
   warstwy. Wpisz uwagę i zapisz ją. Wiadomość wyślesz samodzielnie.
   **Jump to source** otwiera plik cytowanej wersji, także po następnym renderze.
4. Po zmianie kodu użyj **Render** lub poproś agenta o render
   tej samej kompozycji do tego samego pliku.
   W panelu **Load latest version** wczytuje bieżącą wersję. Strzałki obok
   identyfikatora wersji przełączają poprzedni i nowszy montaż w tym samym
   odtwarzaczu. Po zmianie fps klient przelicza czas. Przy różnej długości
   wycinków ogranicza pozycję do wspólnego materiału lub najbliższej klatki.
   Zachowuje wspólny fragment zaznaczenia. Warstwę wybierz ponownie, bo
   w kolejnej wersji ta sama nazwa może dotyczyć innego elementu.

## Telefon

W aplikacji Expo wybierz **Open timeline** w menu wątku po wywołaniu
`show_timeline`, przy samym wywołaniu albo nad treścią pliku `*.creative.json`.
Podgląd zajmuje osobny ekran. Dotknięcie podziałki lub wykresu **Mix** przesuwa
głowicę. Przeciągnięcie w poziomie zaznacza zakres. Aby ustawić go dokładnie,
użyj **Mark start**, przejdź strzałkami odtwarzacza do ostatniej klatki
i wybierz **Mark end**. Obie klatki należą do zaznaczenia.

Przeciągnij uchwyt między filmem i osią. Po puszczeniu uchwytu panele
zmienią rozmiar. Stuknij dwukrotnie, aby przywrócić domyślny podział.
W szerokim układzie przeciągaj w lewo i w prawo. Telefon pamięta proporcje
osobno dla obu układów w trakcie pracy nad otwartym podglądem.

Stuknij strzałkę przy nazwie warstwy, aby ukryć lub pokazać jej zawartość.
Na długiej liście przy widoku całego renderu **Go to layer** pozwala przejść
do numeru wśród wczytanych warstw, do początku lub na koniec listy.
Numeracja obejmuje też ukryte warstwy. Skok rozwija grupy prowadzące
do wybranej warstwy. Przy powiększeniu wróć do całego renderu przez **Fit timeline**.
Po wybraniu **Cite selection** albo **Cite frame** wpisz uwagę i wybierz **Add quote**.
[Obsługa plików na telefonie](mobile.md#oś-czasu-creative) opisuje odczyt i powrót do źródła.

## Web i Desktop

W karcie pliku **Source** pokazuje manifest. **Open timeline in side panel**
otwiera wersję obok wątku. **Follow agent** jest domyślnie wyłączone.
Po włączeniu panel przechodzi do ostatniego widocznego żądania i śledzi
następne. Otwieranie historii wątku nie uruchamia renderu ani odtwarzania.

Przeciągnij poziomy uchwyt w górę, aby zobaczyć więcej warstw. Przeciągnij
granicę kolumny nazw w prawo, aby zrobić miejsce na dłuższe nazwy.
Canopy zapamiętuje proporcję wysokości i szerokość kolumny na urządzeniu.
Podwójne kliknięcie uchwytu przywraca domyślny rozmiar. Po przejściu
do uchwytu klawiszem Tab użyj strzałek, Shift ze strzałką do większego
kroku lub Enter do przywrócenia rozmiaru.

Kliknij strzałkę obok nazwy, aby zwinąć lub rozwinąć warstwę. Kliknięcie
nazwy lub klipu zaznacza zakres. Zwinięcie zachowuje zaznaczenie i stan
podgrup, także podczas doczytywania warstw. Nowa wersja ma własne drzewo.

Skróty działają w aktywnym podglądzie Creative. Po pisaniu w rozmowie
kliknij podziałkę lub warstwę, aby wrócić do sterowania filmem. Przycisk
**Show timeline shortcuts** przy powiększeniu otwiera listę skrótów.
Przyciski wybrane klawiszem Tab zachowują obsługę spacji.

| Klawisze | Działanie |
|---|---|
| Spacja | Odtwarzanie lub pauza, również po wybraniu warstwy. |
| J / K / L | Wstecz, pauza, do przodu. Kolejne naciśnięcia J lub L przyspieszają odtwarzanie od 1× do 2×, 4× i 8×. Zmiana kierunku wraca do 1×. |
| ← / → | Pauza i krok o jedną klatkę. Przytrzymaj Shift, aby zaznaczyć zakres. |
| Home / End | Pierwsza lub ostatnia klatka renderu. |
| I / O | Ustaw początek lub koniec zaznaczenia w bieżącej klatce. Obie klatki należą do zakresu. |
| Shift+I / Shift+O | Przejdź do początku lub końca zaznaczenia. |
| X / Shift+L | X usuwa zaznaczenie. Shift+L włącza lub wyłącza jego zapętlenie. |
| M / F | Wyciszenie lub pełny ekran. |
| + lub = / − / 0 | Powiększ, pomniejsz lub pokaż cały render. Działa też Ctrl albo Cmd z kółkiem myszy. Po powiększeniu użyj suwaka albo Shift z kółkiem. |

Na liście warstw ↑ i ↓ zmieniają wiersz, Home i End wybierają skrajny wiersz,
a Enter zaznacza klip. Strzałka w lewo zwija grupę lub przechodzi do rodzica.
Strzałka w prawo rozwija grupę lub przechodzi do pierwszej warstwy w środku.
Na suwakach i uchwytach strzałki sterują wybraną kontrolką.

Odtwarzanie wstecz jest bez dźwięku. Odtwarzacz czeka na zakończenie
poprzedniego skoku przed pobraniem kolejnej klatki. Przy wolnym połączeniu
lub dekodowaniu może pomijać klatki.

## Edycja warstw

W webie i Desktopie otwórz bieżący plik podglądu, np. `main.creative.json`.
Archiwalne pliki wersji służą do porównania. Jeżeli podgląd powstał przed
aktualizacją workera, wybierz **Render** i podaj plik wejściowy
Remotion oraz ewentualny plik JSON z danymi. Kolejny render korzysta
z tego samego odcinka kompozycji. W aplikacji Expo można oglądać nowe
wersje i wskazywać napisy, a zapis zmian jest dostępny w webie i Desktopie.

1. Kliknij nazwę lub pasek warstwy na osi. Pod osią pojawią się pola dostępne
   dla tego elementu. Dla napisów można zmieniać treść, rozmiar czcionki
   oraz położenie w pikselach kompozycji. **Left** i **Top** odpowiadają
   właściwościom CSS względem kontenera. Przy braku pozycjonowania edytor
   może dodać `position: "relative"`. Jeśli tekst pochodzi z wywołania
   komponentu, wybierz **Text** albo **Style** i zapisz każdą zmianę osobno.
2. Napis dziedziczy czas po scenie. **Select parent layer** przechodzi
   do rodzica. Przeciągnij zaznaczoną sekwencję, żeby ją przesunąć.
   Prawa krawędź zmienia koniec, lewa zmienia początek przy zachowaniu końca.
   Shift z przeciągnięciem nadal zaznacza zakres. Escape przerywa gest.
   **Local start** liczy klatki względem początku rodzica, **Duration**
   to liczba klatek. Zmiana czasu sekwencji obejmuje jej zawartość.
   W `Series.Sequence` można zmienić długość, co przesuwa kolejne sceny.
3. **Reset** przywraca wartości z pliku. **Apply changes** pokazuje
   zmiany i pliki, których użyje worker. Sprawdź liczbę wystąpień.
   Zmiana wspólnego fragmentu JSX wpływa na wszystkie jego użycia.
   Szkice dotyczą otwartej wersji. Zapis obejmuje jeden wybrany element.
   Załadowanie nowej wersji usuwa pozostałe szkice.
4. Wybierz **Save and render** tylko w zaufanym projekcie. Worker zapisze
   zmianę w kodzie i uruchomi projekt z uprawnieniami swojego konta.
   W czasie renderu możesz oglądać poprzedni film. Po zakończeniu Canopy
   otworzy nową wersję. **Stop render** zatrzymuje renderowanie.
   Anulowanie lub błąd pozostawia zapisaną zmianę w źródle. Użyj
   **Render**, żeby ponowić render bez kolejnego zapisu kodu.

Uprawnienia sprawdza [gateway wątku i worker](protocol.md). Edycja wymaga
połączenia właściciela z tym gatewayem. Może on korzystać ze zdalnego
workera. Połączenie przez inny gateway pozwala oglądać podgląd.
Uruchamianie kodu wymaga `full_access` na workerze i zwykłego wątku
bez profilu sandboxa. Otwarcie pliku i wybór warstwy nie wykonują kodu.

## Przygotowanie na workerze

W projekcie muszą być zainstalowane zgodne wersje `remotion` i `@remotion/cli`.
Polecenie działa bez uruchamiania nowej usługi workera. W instalacji ze źródeł
zastąp `canopy-worker` przez `bun apps/worker/src/main.ts` z właściwą ścieżką
do repozytorium Canopy. Agent otrzymuje polecenie właściwe dla swojego workera.

```sh
canopy-worker creative-preview --entry src/index.ts --composition Main \
  --out ./previews/main.creative.json --caption "First cut"

canopy-worker creative-preview --entry src/index.ts --composition Main \
  --out ./previews/main.creative.json --caption "Earlier title" \
  --from 72 --to 144 --props props.json --scale 0.5
```

- Klatki liczymy od zera w całej kompozycji. Drugi przykład renderuje
  klatki 72–143. Koniec w CLI, manifeście i narzędziu jest wyłączny.
  Etykieta i cytat pokazują ostatnią włączoną klatkę. Bez zakresu polecenie
  korzysta z ustawień renderu projektu.
- `--props` przyjmuje plik z obiektem JSON. Domyślna skala wynosi 0,5.
  Dla wymiarów, których nie da się przeskalować do pełnych pikseli, sterownik
  może użyć pełnego rozmiaru. Poprawność skali sprawdza Remotion.
- Remotion może pobrać przeglądarkę przy pierwszym uruchomieniu. Opcja
  `--browser` wskazuje lokalny plik wykonywalny. Do wykrycia warstw potrzebny
  jest też lokalny dostęp do pętli zwrotnej. Projekt i konfiguracja wykonują
  kod z uprawnieniami powłoki. Używaj zaufanego projektu i odpowiednio
  odizolowanego workera. Przeglądarka do odczytu warstw działa bez własnej
  piaskownicy. Klient Canopy nie uruchamia JavaScriptu z projektu.
- Wybierz katalog wynikowy w obrębie wątku, poza katalogiem publicznych
  zasobów Remotion. Warto wykluczyć wyniki z Git. Polecenie nie zmienia
  `.gitignore`. Przy przenoszeniu podglądu zachowaj sąsiednie pliki wersji.
- Canopy korzysta z instalacji Remotion projektu. Przed dystrybucją sprawdź
  [warunki Remotion 4](https://www.remotion.dev/docs/terms-4-0) lub warunki
  właściwe dla używanej wersji i sposobu świadczenia usługi.

## Przepływ danych i duże projekty

[Kontrakt](../packages/domain/src/creative-preview.ts) ma wersję 1.
Manifest zawiera parametry kompozycji, zakres, identyfikator wersji,
opcjonalną poprzednią wersję, opis, stan warstw i obwiednię miksu. Identyfikator
to 32 małe znaki szesnastkowe. Klient sam wyznacza nazwy plików obok manifestu.

| Plik | Rola |
|---|---|
| `main.creative.json` | Wybrany przez użytkownika plik bieżącej wersji. |
| `creative-<id>.creative.json` | Kopia manifestu wersji używana przy powrocie do wcześniejszego montażu i w cytatach. |
| `creative-<id>.mp4` | H.264 z dźwiękiem kompozycji, o ile zawiera ona dźwięk. |
| `creative-<id>.layers.jsonl` | Po jednym rekordzie na wykrytą warstwę. Przy stanie `unavailable` plik jest zbędny. |
| `creative-<id>.sources.jsonl` | Opcjonalne powiązania z JSX. Nagłówek zawiera katalog, wejście, opcjonalne dane, skalę i skróty plików. Kolejne wiersze odpowiadają pełnej liście warstw. |

[Publikacja](../apps/worker/src/creative/publish.ts) przenosi ukończone pliki
z katalogu roboczego na tym samym dysku. Podmienia bieżący manifest na końcu.
Krótka blokada publikacji chroni historię równoległych renderów w katalogu.
Błąd renderu pozostawia poprzednią wersję. Przerwanie procesu bez możliwości
sprzątania może pozostawić pliki tymczasowe. Poprzednie wersje pozostają na
dysku do ręcznego usunięcia. Usunięcie wersji może przerwać historię i odnośniki.

Canopy nie ustala pułapu wielkości materiału, czasu trwania, liczby warstw
ani liczby wersji w Creative. Koszt zależy od zasobów workera i klienta,
przepustowości, możliwości kodeka, systemu plików i narzędzi projektu.

- Odtwarzacz pobiera [zakresy bajtów](ui-api.md) przez gateway. Rewizja
  transferu zabezpiecza przed połączeniem bajtów z różnych plików po zmianie
  na dysku. Wymagane są dokładne ścieżki `./` oraz dostęp do plików wątku.
  Obowiązują istniejące zasady bezpieczeństwa odczytu, w tym odrzucanie dowiązań.
- [Web i Desktop](../apps/web/src/lib/features/files/creative/resources.ts)
  oraz [aplikacja mobilna](../apps/mobile/src/features/creative/resources.ts)
  dekodują warstwy partiami. Klient zachowuje w pamięci rekordy przecinające
  render. Zużycie pamięci rośnie wraz z ich liczbą. Do widoku trafiają
  widoczne wiersze z małym zapasem. Po zmianie wersji klient
  przerywa poprzedni odczyt. Wskazanie innej klatki tej samej wersji pozwala
  ponownie użyć już wczytanych warstw.
- [Drzewo warstw](../packages/domain/src/creative-layer-tree.ts) korzysta
  z kolejności i głębokości `depth` w strumieniu. Indeks rozróżnia numer warstwy
  w renderze i numer widocznego wiersza. Zwinięcie zmienia widoczność zakresu
  potomków bez kopiowania całej listy. W płaskim spisie nie ma grup do zwinięcia.
- [Obwiednia Mix](../apps/worker/src/creative/waveform.ts) powstaje
  strumieniowo w FFmpeg. Łączenie sąsiednich przedziałów zachowuje szczyty
  z całego nagrania przy stałym koszcie pamięci. Przy dużym powiększeniu
  rozdzielczość jest przybliżona. Bez FFmpeg znika wykres. Bez FFprobe
  może zabraknąć końcowej ciszy po zakończeniu ścieżki. Odtwarzanie korzysta
  z dźwięku w MP4. Dokładność zapętlenia zależy od dekodera przeglądarki lub telefonu.

## Jak interpretować warstwy

[Adapter](../apps/worker/src/creative/layers.ts) od Remotion 4.0.552 otwiera
lokalnie statyczną paczkę kompozycji podczas renderu. W kopii podawanej
czytnikowi rozwija zagnieżdżone sceny i korzysta z
[WebMCP](https://www.remotion.dev/docs/agents/webmcp). Render korzysta
z oryginału. API i organizacja paczki mogą się zmienić między wersjami.

Oś pokazuje wykryte sekwencje, media i napisy. Inne elementy React, zawartość
ukryta przez `showInTimeline`, elementy montowane warunkowo według
`useCurrentFrame()` lub dane doczytane zbyt późno mogą występować tylko
w filmie. Błąd czytnika pozwala nadal opublikować wideo i wybrać klatki.

Czytnik wiąże elementy JSX z pozycjami w źródłach kompilacji. Przy niejednoznacznym
dopasowaniu wiersz pozostaje bez powiązania. [Inspektor](../apps/worker/src/creative/edit-sources.ts)
korzysta z numeru wiersza sprzed filtrowania materiału i zwijania grup. Czyta
indeks porcjami. Edytuje literały i wybrane właściwości stylu zapisanego
bezpośrednio w JSX. Wyrażenia obliczane przez kod, tekst w zewnętrznym JSON
i część niestandardowych komponentów wymagają zmiany w projekcie.

Przed zapisem worker ponownie sprawdza katalog, wersję, element JSX, skrót
SHA-256 pliku i dozwolone pola. Zmiana pliku od czasu renderu wymaga nowego
podglądu. Przed uruchomieniem Remotion i przy publikacji ponownie sprawdza
wejścia, zapisane źródło i katalogi. Film odpowiada zakończonemu renderowi.
Podczas przeciągania od razu zmienia się pasek wybranej sekwencji.

## Plan kolejnych etapów

Poniższe etapy opisują plan rozwoju. Nie są częścią obecnego podglądu.

1. **Dalsza edycja na osi.** Dodać cofanie zapisanych zmian i regulację głośności.
2. **Szybkie iteracje.** Indeksować warstwy według czasu na workerze, pobierać
   dla bieżącego okna także wielopoziomową obwiednię audio. Nadać pierwszeństwo
   klatkom przy głowicy, anulować zbędne zadania i zachować spójną wersję
   obrazu, miksu i adnotacji. Ocenić opóźnienie po zapisie na projektach
   z dużymi zasobami oraz pamięć potrzebną klientowi przy głębokim powiększeniu.
3. **Praca z dźwiękiem.** Dodać odsłuch pojedynczych ścieżek, wyciszanie,
   pomiar głośności i operacje na wybranym zakresie. Zachować oryginały
   i porównywać wynik z wyjściowym miksem. Sprawdzić synchronizację w długich
   nagraniach i przy zmianach liczby klatek na sekundę.
4. **Podgląd na żywo i render rozproszony.** Najpierw odizolować kod projektu
   od sesji Canopy i sekretów. Osobno sprawdzić podział pracy między workery
   z tym samym zestawem zasobów, wznawianie części i spójność dźwięku na
   granicach fragmentów. Porównać wynik z renderem na jednym workerze.
