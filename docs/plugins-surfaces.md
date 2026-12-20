# Canopy Plugins SDK — warstwy, grafika, ustawienia i widget

Status (2026-12-20, kod źródłowy). [Zbiorczy status aktywności](#zdarzenia-warstwy) pomija wątki uruchomione automatycznie. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-03, kod źródłowy). Długie nazwy w pasku bocznym ustawień kończą się wielokropkiem. Pełna nazwa pojawia się po najechaniu na etykietę.

Status (2026-12-02, kod źródłowy). Referencja API v1 uwzględnia wyższe częstotliwości odświeżania Canvas w oknach Web i Desktop oraz migawki pracy agentów i botów z opcjonalnym tekstem odpowiedzi. Dostępność w konkretnym wydaniu podają [informacje o wydaniach](https://github.com/itsoltech/canopy/releases). Natywne zachowanie widgetu i zakres jego weryfikacji opisuje sekcja [Widget Desktopu](#widget-desktopu).

[Instalacja i aktywacja](plugins.md) · [Manifest, komponenty, polecenia i widoki](plugins-api.md) · [Przykłady kompletnych paczek](plugins-examples.md)

## Warstwy

`contributions.layers` przyjmuje do 32 wpisów. Każdy ma unikalne w paczce `id`, `target`, `position` i nazwę eksportu `render`. Opcjonalne `input` przyjmuje `passthrough` (zachowanie domyślne) lub `interactive`. Opcjonalne `events` deklaruje [subskrypcję stanu aktywności](#zdarzenia-warstwy), a `activity` udostępnia [migawki pracy](#migawki-pracy-agentów-i-botów). [Schemat manifestu](../packages/domain/src/plugin-package/manifest.ts)

| `target` | Obszar | Etykieta katalogu |
| --- | --- | --- |
| `app.window` | Powłoka aplikacji obejmująca treść i pasek boczny | Application window |
| `app.content` | Panel treści, poza paskiem bocznym | Application content |
| `navigation.sidebar` | Pasek boczny, na wąskim ekranie także jego wersja w szufladzie nawigacji | Sidebar |

Każdy z tych obszarów ma pozycje `belowContent` i `aboveContent`. Host rozciąga warstwę do granic obszaru i przycina scenę do jego prostokąta. Przy nieprzezroczystej treści fragmenty sceny pod nią mogą być zasłonięte. Panel treści usuwa tło tylko z własnych elementów oznaczonych do tego celu, kiedy pod spodem ma Canvas warstwy. Na każde zamontowanie obszaru i każdą pozycję przypadają najwyżej dwie warstwy pasywne, w kolejności paczek w lokalnym rejestrze i deklaracji w paczce. Aktywna warstwa interaktywna jest montowana po warstwach pasywnych swojej pozycji. Host montuje warstwy tylko dla obszarów z tabeli, nawet jeżeli inny identyfikator przejdzie walidację składni manifestu. [Katalog](../apps/web/src/lib/features/plugins/host/catalog.ts) · [Powłoka](../apps/web/src/lib/features/navigation/AppShell.svelte) · [Pasek boczny](../apps/web/src/lib/features/navigation/ViewSidebar.svelte) · [Montaż warstw](../apps/web/src/lib/features/plugins/host/PluginLayers.svelte)

Handler jest wywoływany synchronicznie jako `render({ model, event })` i ma zwrócić dokładnie węzeł `{ type: "Canvas", scene: { items, audio?, frameRate? } }` opisany w sekcji [Canvas](#canvas). Pusta, poprawna scena ma `items: []`. Host korzysta z widocznego dokumentu i dodatnich wymiarów warstwy. W systemowym trybie wymuszonych kolorów wyłącza warstwy pasywne. Ukrycie karty, odmontowanie lub dezaktywacja zwalniają jej sesję wykonania. Wadliwy lub niezgodny wynik usuwa scenę. W interaktywnej warstwie błąd podczas obsługi `render` lub zdarzenia aktywności kończy również tryb interaktywny. Host odrzuca spóźnione odpowiedzi, jeżeli zaczął już obsługiwać nowszą rewizję. [Host warstwy](../apps/web/src/lib/features/plugins/host/PluginLayerView.svelte)

| Pole `model` warstwy | Wartość |
| --- | --- |
| `target` | Identyfikator powierzchni z deklaracji. |
| `route` | Identyfikator trasy SvelteKit, np. `/threads/[threadId]`. Pusty ciąg, jeśli brak identyfikatora. Pole przekazuje wzorzec trasy, bez parametrów, zapytania i fragmentu URL. |
| `width`, `height` | Wymiary obszaru treści warstwy, zaokrąglone do pełnych pikseli CSS. |
| `colorScheme` | `"light"` lub `"dark"` według aktualnego schematu aplikacji, z uwzględnieniem podglądu motywu oraz preferencji systemowej dla ustawienia systemowego. |
| `reducedMotion` | Boolean zgodny z preferencją ograniczenia ruchu. Wyłączenie animacji w aplikacji również daje `true`. |
| `narrowViewport` | Boolean z zapytania `(width < 64rem)`. |
| `maxCanvasFrameRate` | Opcjonalne `120`. Obecność pola sygnalizuje obsługę `scene.frameRate` przez hosta. [Częstotliwość odświeżania](#częstotliwość-odświeżania) |
| `calendar` | `{ year: number, month: number, day: number }` w lokalnej strefie klienta. Miesiąc od 1 do 12. Host sprawdza zmianę dnia co minutę i przy powrocie do widocznego dokumentu. |
| `active` | Boolean informujący, czy ta warstwa ma włączony tryb interaktywny. Pasywna warstwa otrzymuje `false`. |
| `activity` | Bieżący stan zbiorczy, dostępny przy deklaracji `events: ["activity.changed"]`. |
| `workActivity` | [Migawka pracy](#migawki-pracy-agentów-i-botów) przy deklaracji `activity`. |
| `settings` | Obiekt wartości podany tylko wtedy, gdy paczka deklaruje `contributions.settings`. |

### Tryb interaktywny

Warstwa `interactive` działa wyłącznie na `app.window` w pozycji `aboveContent`. Uruchamia ją polecenie z tej samej paczki poprzez `activateLayer: "<id warstwy>"`. Manifest zabrania łączenia `activateLayer` z `presentation` i wymaga, by wskazana warstwa miała `input: "interactive"`. Host filtruje także polecenia wskazujące warstwę o innej pozycji lub powierzchni. [Manifest](../packages/domain/src/plugin-package/manifest.ts) · [Rejestracja poleceń](../apps/web/src/lib/features/plugins/host/input.svelte.ts)

```json
{
  "layers": [
    { "id": "sketch", "target": "app.window", "position": "aboveContent", "input": "interactive", "render": "draw" }
  ],
  "commands": [
    { "id": "start-sketch", "title": "Start sketch", "run": "start", "shortcut": "S K", "activateLayer": "sketch" }
  ]
}
```

Wybór polecenia w **Command palette** lub użycie skrótu otwiera okno hosta **Start interactive plugin?**. Użytkownik potwierdza każde przechwytywanie przez **Start**. Host ustawia aktywną warstwę i wywołuje `run` z `event: { type: "command" }` oraz opcjonalnym `model: { settings: … }`. Wynik `run` jest pomijany, a błąd kończy przechwytywanie. Do rysowania służy eksport `render` warstwy. W danym oknie działa jedna aktywna warstwa interaktywna. Powłoka hosta pokazuje nazwę pluginu oraz przyciski **Mute** / **Unmute** i **Stop**. Przechwytywanie kończy się przez Escape, **Stop**, utratę fokusu, ukrycie dokumentu, nawigację (w tym otwarcie nakładki Settings) lub dezaktywację paczki. **Cancel** zamyka potwierdzenie. [Potwierdzenie i kontrolki](../apps/web/src/lib/features/plugins/host/PluginInputHost.svelte) · [Obsługa polecenia](../apps/web/src/lib/features/plugins/host/execution.ts)

| `event` | Kiedy host wywołuje warstwę |
| --- | --- |
| `{ type: "render" }` | Przy montażu lub zmianie modelu, np. rozmiaru, trasy, schematu, preferencji ruchu, daty albo ustawienia. Przy subskrypcji pierwszeństwo ma `activity.changed`, jeżeli stan jest nowy. |
| `{ type: "move", x, y }` | Ruch wskaźnika nad aktywną warstwą. Host przyjmuje najwyżej jeden ruch na 50 ms i pomija następne ruchy, dopóki trwa obsługa poprzedniego. |
| `{ type: "click", x, y }` | Kliknięcie obszaru aktywnej warstwy, również aktywacja przycisku hosta klawiaturą. Host pomija kolejne kliknięcia i ruchy podczas obsługi kliknięcia. |
| `{ type: "activity.changed", state }` | Pierwszy dostępny lub zmieniony stan, przy zadeklarowanej subskrypcji. |
| `{ type: "activity.snapshot" }` | Zmiana migawki pracy przy deklaracji `activity`. Bieżące dane są w `model.workActivity`. |

`x` i `y` to liczby z zakresu 0–1, liczone od lewego górnego rogu prostokąta warstwy. Host ogranicza wartości do tego przedziału. Kliknięcie bez pozycji wskaźnika (np. z klawiatury) daje `x: 0.5, y: 0.5`. Aktywna warstwa korzysta z przycisku hosta pokrywającego jej obszar. Może odebrać tylko opisane fakty o wskaźniku. Skróty, klawisze, element pod wskaźnikiem i surowe zdarzenia DOM pozostają po stronie Canopy. Warstwa `passthrough` przepuszcza wejście do zwykłego interfejsu. [Obsługa wskaźnika](../apps/web/src/lib/features/plugins/host/PluginLayerView.svelte)

### Skróty uruchamiające

- Pojedynczy skrót, np. `Mod+Shift+P`, `Alt+J` lub `F8`, działa przez rejestr poleceń Canopy i otwiera to samo potwierdzenie co wybór polecenia w palecie. [Składnia, blokady i konflikty skrótów](plugins-api.md#skróty)
- Sekwencja działa tylko z `activateLayer`. Ma dwie lub trzy litery ASCII oddzielone pojedynczymi spacjami, np. `S K` lub `P P P`. Host rozpoznaje fizyczne klawisze `KeyA`–`KeyZ`, bez modyfikatorów. Akceptuje do 600 ms między klawiszami. Pomija autorepeat, składanie znaków, obsłużone zdarzenia oraz zdarzenia podczas aktywnego trybu lub oczekiwania na zgodę. Czyści bufor przy modyfikatorze, innym fizycznym klawiszu lub fokusie w edytowalnym elemencie, polu formularza albo oknie dialogowym. Przy dopasowaniu wybiera pierwsze polecenie w kolejności aktywnych paczek i deklaracji. Krótsza sekwencja może przejąć prefiks dłuższej. Sekwencję obsługuje host trybu interaktywnego, poza edytorem pojedynczych skrótów. [Parser](../packages/domain/src/plugin-package/manifest.ts) · [Obsługa sekwencji](../apps/web/src/lib/features/plugins/host/input.svelte.ts)

## Canvas

`Canvas` to węzeł deklaratywny. W warstwie i widgecie musi być korzeniem wyniku. W drzewie widoku komponentu lub polecenia zajmuje prostokąt o proporcjach 16:9 i szerokości rodzica. Canvas służy do grafiki i jest pomijany przez technologie asystujące. Host czyści powierzchnię przed rysowaniem, a elementy nakłada kolejno zgodnie z kolejnością w `items`. [Walidacja](../apps/web/src/lib/features/plugins/contract.ts) · [Widok](../apps/web/src/lib/features/plugins/render/PluginView.svelte) · [Rysowanie](../apps/web/src/lib/features/plugins/render/draw-scene.ts)

| `type` elementu `items` | Wymagane pola | Geometria |
| --- | --- | --- |
| `rect` | `x`, `y`, `width`, `height`, `color` | Wypełniony prostokąt. `x` i `y` wskazują jego lewy górny róg, a `width` i `height` są ułamkami odpowiednich osi. |
| `circle` | `x`, `y`, `radius`, `color` | Wypełnione koło o środku `(x, y)`. Promień jest ułamkiem krótszego boku. |
| `path` | `points: [x, y][]`, `width`, `color` | Linia łamana o zaokrąglonych końcach i złączeniach. `width` jest ułamkiem krótszego boku. Aby zamknąć linię, powtórz pierwszy punkt na końcu. |
| `image` | `x`, `y`, `width`, `height`, `asset` | PNG rozciągnięty do prostokąta. `asset` jest kluczem z `manifest.assets`. |

Liczby muszą być skończone. Układ współrzędnych biegnie od lewego górnego rogu w prawo i w dół. Pozycje `x`, `y` i współrzędne punktów mieszczą się w `[-4, 4]`, gdzie `1` oznacza długość danej osi. `width` i `height` prostokąta lub obrazu oraz `radius` koła mają zakres `(0, 4]`. Szerokość linii ma zakres `(0, 0.25]`. `color` przyjmuje token motywu `foreground`, `muted`, `accent`, `success`, `warning` lub `danger`, albo kolor HEX w zapisie `#RGB`, `#RGBA`, `#RRGGBB` lub `#RRGGBBAA`. Każda scena przyjmuje od 0 do 256 elementów. Jedna linia ma od 2 do 256 punktów, a suma punktów w scenie wynosi najwyżej 4096. Odrzucane są nieznane pola. Nadal obowiązują wspólne limity wyniku JSON. [Schemat sceny](../apps/web/src/lib/features/plugins/contract.ts)

### Animacja

Każdy kształt może mieć `animation: { dx, dy, duration, repeat?, opacity? }`. `dx` i `dy` są wymagane i należą do `[-4, 4]`. Oznaczają przesunięcie końcowe jako ułamek szerokości i wysokości. `duration` jest liczbą z zakresu 1–120 000 ms. Przesunięcie narasta liniowo od zera, a mnożnik własnego krycia kształtu zmienia się liniowo od 1 do opcjonalnego `opacity` z zakresu `[0, 1]`. Pominięcie `opacity` zachowuje mnożnik 1. Bez `repeat: true` element pozostaje w stanie końcowym. Powtórzenie zaczyna następny cykl od pozycji i krycia początkowego. Nowa scena zaczyna animację od początku. Z ograniczeniem ruchu host maluje klatkę z czasu 0. [Walidacja](../apps/web/src/lib/features/plugins/contract.ts) · [Interpolacja](../apps/web/src/lib/features/plugins/render/draw-scene.ts)

Renderer w oknie aplikacji maluje, gdy powierzchnia ma dodatnie wymiary, przecina widoczny obszar dokumentu i nie trafia pod `inert`. Po utracie widoczności zwalnia bitmapy i zmniejsza bufor do 1 × 1. Bufor ma limity DPR 2, 2048 pikseli na oś i 2 073 600 pikseli łącznie. Renderer przerywa ciągłe odświeżanie, gdy Canvas jest ukryty, scena jest statyczna lub animacja dobiegła końca. Przy ograniczeniu ruchu maluje tylko w odpowiedzi na zmiany, np. nową scenę lub zmianę rozmiaru. [Renderer Canvas](../apps/web/src/lib/features/plugins/render/canvas.ts) · [Obserwacja widoczności](../apps/web/src/lib/shared/activity.ts)

### Częstotliwość odświeżania

Opcjonalne `scene.frameRate` przyjmuje wyłącznie liczby `30`, `60` lub `120`. Pole określa górny limit odświeżania animacji w klatkach na sekundę. Rzeczywista częstotliwość zależy od ekranu, przeglądarki i obciążenia. Po pominięciu pola limit wynosi 30 klatek/s dla warstw pasywnych, komponentów oraz paneli i stron poleceń, a dla aktywnej warstwy interaktywnej wynosi 120 klatek/s. Ustaw `30`, aby ograniczyć także aktywną warstwę interaktywną do 30 klatek/s.

W jednym oknie Web lub Desktop najwyżej jeden widoczny Canvas, w którym trwa animacja, może przekroczyć 30 klatek/s. Jeśli kilka scen kwalifikuje się do wyższego limitu, pierwszeństwo ma aktywna warstwa interaktywna. Pozostałe sceny odświeżają się z limitem 30 klatek/s. Klatki rysuje host bez dodatkowych wywołań QuickJS. Limit zdarzeń `move` nadal wynosi jedno zdarzenie na 50 ms. [Renderer Canvas](../apps/web/src/lib/features/plugins/render/canvas.ts) · [Zdarzenia wskaźnika](#tryb-interaktywny)

Host obsługujący pole przekazuje `model.maxCanvasFrameRate: 120` w wywołaniach warstwy, komponentu, panelu i strony polecenia. Gdy pole modelu jest nieobecne, pomiń `scene.frameRate` w wyniku. Starszy klient v1 odrzuci scenę zawierającą nieznane pole. W manifeście użyj `"render": "mark"` dla warstwy lub `"run": "mark"` dla polecenia otwierającego panel lub stronę. [Dane wywołania](plugins-api.md#eksporty-i-dane-wywołania)

```js
exports.mark = function ({ model }) {
  const scene = {
    items: [
      {
        type: "circle", x: 0.5, y: 0.5, radius: 0.08, color: "accent",
        animation: { dx: 0, dy: -0.15, duration: 600, opacity: 0.25 },
      },
    ],
  };
  if (model?.maxCanvasFrameRate === 120) scene.frameRate = 60;
  return { type: "Canvas", scene };
};
```

### Zasoby PNG i WAV

`manifest.assets` mapuje klucze na względne ścieżki w paczce, np. `{ "mark": "assets/mark.png", "click": "assets/click.wav" }`. Podawaj klucz w `image.asset`, `Image.asset` lub `scene.audio`. Maksimum to 128 kluczy w manifeście, do 4 MiB na rozpakowany plik multimedialny i do 8 000 000 pikseli PNG łącznie, licząc różne ścieżki. Obowiązuje także limit 64 wpisów ZIP (wliczając manifest i plik JS) i 12 MiB po dekompresji. Renderer odczytuje media z zatwierdzonej paczki. Brakujący lub nierozpoznany obraz jest pomijany w scenie. [Manifest](../packages/domain/src/plugin-package/manifest.ts) · [Import](../apps/web/src/lib/features/plugins/installation/package.ts) · [ZIP](../apps/web/src/lib/features/plugins/installation/zip.ts) · [Dekodowanie](../apps/web/src/lib/features/plugins/render/raster-assets.ts)

- `.png` to statyczny PNG z poprawnymi sumami CRC i dodatnimi wymiarami do 2048 × 2048. Obsługiwane głębie bitowe dla skali szarości to 1, 2, 4, 8 lub 16, dla palety 1, 2, 4 lub 8, a dla RGB, RGBA i skali szarości z alfą 8 lub 16. Walidator przyjmuje do 1024 bloków, z `IHDR` na początku, co najmniej jednym bajtem `IDAT` i końcowym `IEND`. Przed danymi obrazu dopuszcza `PLTE`, `tRNS`, `gAMA`, `cHRM`, `sRGB` i `pHYs` zgodnie z typem obrazu i długością bloku. Eksportuj bez metadanych tekstowych, profili ICC i bloków APNG. Animację obrazu deklaruj w scenie. [Walidator PNG](../packages/domain/src/plugin-package/media.ts)
- `.wav` to RIFF/WAVE PCM z 16-bajtowym `fmt ` i następującym po nim `data`, bez dodatkowych bloków. Obsługiwane są 1 lub 2 kanały, próbki 8- lub 16-bitowe, 8000–48 000 Hz i maksymalnie 10 sekund dźwięku. Dane mają zawierać co najmniej jedną pełną ramkę próbek i wyrównanie RIFF. [Walidator WAV](../packages/domain/src/plugin-package/media.ts)

Opcjonalne `scene.audio` jest interpretowane wyłącznie w odpowiedzi na `click` w aktywnej warstwie. Host przyjmuje klucz poprawnego WAV, otwiera kontekst audio podczas kliknięcia i odtwarza dźwięk przy działającym kontekście i wyłączonym wyciszeniu. Między uruchomieniami dźwięku obowiązuje minimalny odstęp 150 ms, a wzmocnienie wynosi 0,35. **Mute** i zakończenie przechwytywania zamykają kontekst audio. Canvas w komponentach i widget renderują obraz, więc zaakceptowane przez schemat pole `audio` pozostaje tam bez efektu. [Host warstwy](../apps/web/src/lib/features/plugins/host/PluginLayerView.svelte) · [Audio](../apps/web/src/lib/features/plugins/host/audio.ts)

## Zdarzenia warstwy

Pole `events: ["activity.changed"]` w warstwie lub `desktopWidget` subskrybuje zbiorczy status. Podana lista musi mieć dokładnie jeden element. **Review plugin** ujawnia ten dostęp. Aktywacja danej paczki zatwierdza dostęp do zbiorczego statusu, a uruchomienie interaktywnej warstwy i pokazanie widgetu wymagają osobnych działań użytkownika. [Manifest](../packages/domain/src/plugin-package/manifest.ts) · [Przegląd paczki](../apps/web/src/lib/features/plugins/installation/PluginContributions.svelte)

Jeżeli subskrypcja jest zadeklarowana, host czeka na dostępny stan. Pierwsze wywołanie i każda zmiana stanu mają postać `{ event: { type: "activity.changed", state }, model: { …, activity: state } }`. Kolejne wywołania z innych przyczyn niosą tę samą wartość w `model.activity`. Przy braku deklaracji host pomija pole i zdarzenie. Brak aktualnego źródła wstrzymuje wywołania subskrybującej sceny. Po wznowieniu host dostarcza bieżący stan bez odtwarzania historii. Status powstaje dopiero po synchronizacji przeglądu, przy połączeniu na żywo, dostępnych i zgodnych możliwościach gatewaya i załadowanych ustawieniach. Warstwa w ukrytym dokumencie przestaje subskrybować. Włączony widget może subskrybować także po zminimalizowaniu okna. [Źródło statusu](../apps/web/src/lib/features/desktop/activity-sources.ts) · [Subskrypcje](../apps/web/src/lib/features/plugins/host/activity.svelte.ts) · [Host widgetu](../apps/web/src/lib/features/plugins/host/DesktopPluginWidget.svelte)

| `state` | Znaczenie |
| --- | --- |
| `approval` | Wątek lub bot czeka na zgodę. |
| `answer` | Wątek lub bot czeka na odpowiedź. |
| `failed` | Nieodczytany błąd wątku lub niedawny nieprzeczytany błąd bota skierowany do użytkownika. |
| `working` | Wątek zaczyna pracę, pracuje lub prowadzi zadanie w tle. Dla bota jest to informacja o wykonywaniu pracy z listy botów. |
| `completed` | Wątek ma nieodczytany wynik zakończenia lub bot ma nieprzeczytane wiadomości i nie kwalifikuje się do wyższego stanu. |
| `idle` | Źródło jest gotowe i nie ma kwalifikującej się aktywności. |

Priorytet jest wspólny z Activity notch. `approval` i `answer` mają równy, najwyższy priorytet, następnie są `failed`, `working` i `completed`. Remis rozstrzyga czas aktywności (nowsza wygrywa), a potem ścieżka w porządku leksykograficznym stosowanym przez klienta. Źródło uwzględnia włączone moduły i obsługiwane metody gatewaya. Pomija wątki utworzone przez boty, agentów, harmonogramy i automatyzacje, a także wątki usunięte, odłożone lub zarchiwizowane oraz zarchiwizowane boty. Aktywność z innego komputera wymaga dostępnego połączenia i współdzielenia odpowiednich danych. Bot z innego komputera wypada podczas niedostępności albo odświeżania jego danych. Oczekująca karta bota powiązana z wątkiem podlega regułom wątku. Host przelicza stan także po wygaśnięciu prośby bota lub po upływie 10 minut od błędu bota. Publiczny model przekazuje wyłącznie wybrany stan, bez identyfikatorów, nazw, liczników, czasów i treści rozmów. [Reguły wyboru](../apps/web/src/lib/features/desktop/activity-notch.ts) · [Activity notch](desktop.md#activity-notch)

## Migawki pracy agentów i botów

Deklaracja [`activity`](plugins-api.md#subskrypcja-aktywności) działa w warstwach Canvas, widgetach Desktopu, komponentach, panelach i stronach poleceń. Dodaje do `model` pole `workActivity` z obiektem `{ actors, truncated }`. Każda powierzchnia dostaje zakres i pola podane w jej deklaracji. Host pomija `workActivity` na powierzchniach bez deklaracji. Wartość `null` sygnalizuje oczekiwanie na dane lub ich chwilową niedostępność.

- `current` śledzi lokalny wątek główny wraz z jego wątkami bocznymi i subagentami dostawcy albo prywatną rozmowę z bieżącym botem. `project` śledzi lokalne wątki bieżącego projektu. Boty nie należą do projektów. `gateway` obejmuje lokalne wątki i boty właściciela gatewaya.
- Panel dziedziczy kontekst otwartej trasy. Strona polecenia otwarta z palety przejmuje kontekst, w którym ją uruchomiono, dla tego samego profilu gatewaya. Bez kontekstu dla `current` lub `project` host przekazuje pustą migawkę.
- Host pobiera pełną migawkę dla danego kontekstu, wykonując kolejne zapytanie sekundę po zakończeniu poprzedniego. Wywołuje handler zdarzeniem `{ type: "activity.snapshot" }` po zmianie danych. Pierwsze wywołanie zachowuje zwykłe zdarzenie powierzchni. Jeżeli zmienia się też zbiorczy status, `activity.changed` ma pierwszeństwo, a najnowsza migawka i tak trafia do modelu. Żądania ustają, gdy znika ostatni odbiorca. Zminimalizowany Desktop może nadal odświeżać włączony widget.
- Migawka jest stanem do animacji i prezentacji. Szybkie wywołanie narzędzia może pojawić się od razu jako zakończone. Po wznowieniu host dostarcza bieżący stan.

Migawka zawiera do 16 aktorów, z pierwszeństwem dla pracujących i oczekujących na odpowiedź lub zgodę. `truncated` jest prawdziwe, gdy więcej aktorów spełniło kryteria. Pola aktora:

| Pole | Wartość |
| --- | --- |
| `id`, `kind` | Identyfikator aktora i rodzaj `agent`, `subagent` albo `bot`. |
| `parentId?`, `name?` | Identyfikator aktora nadrzędnego i dostępna nazwa bota lub typ subagenta dostawcy. Tytuły wątków pozostają w Canopy. |
| `state` | `idle`, `working`, `approval`, `answer`, `completed` albo `failed`. |
| `tools?` | Do 4 ostatnich wpisów. Każdy ma `id`, `name`, `status` (`running`, `completed`, `failed`, `cancelled`), opcjonalnie `startedAt` i `finishedAt`. Dostępne przy polu `tools`. |
| `usage?` | `inputTokens`, `outputTokens` i `cachedInputTokens` jako ciągi cyfr. Są to dane ostatniej tury z raportem zużycia w odczytywanym zakresie. Jeśli nie da się przypisać licznika aktorowi, host pomija pole. Dostępne przy polu `usage`. |
| `messages?` | Do 2 ostatnich wpisów na aktora. Wpis zawiera `id`, `role` (`user`, `agent` albo `bot`) i opcjonalnie `createdAt`. Przy `messageText` lista zawiera odpowiedzi agentów lub botów z opcjonalnymi polami `text` i `textTruncated`. |

Czasy mają format daty i czasu ISO 8601. Tekst dostępny przy `messageText` pochodzi z zakończonych odpowiedzi agentów i subagentów lub z prywatnych odpowiedzi botów. Gateway przekazuje do 1024 znaków Unicode na wiadomość. Host przeznacza do 24 KiB na pola tekstowe, uwzględniając rozmiar całego wywołania. Flaga `textTruncated` oznacza skróconą odpowiedź lub tekst pominięty po wyczerpaniu budżetu. Jeżeli metadane także się nie mieszczą, host pomija aktorów z końca listy i ustawia `truncated`. Argumenty i wyniki narzędzi, treść wiadomości użytkownika, rozmowy współdzielone botów i dane z połączonych komputerów pozostają poza projekcją. [Kontrakt gatewaya](../proto/canopy/ui/v1/gateway.proto)

Do dymku przypisz odpowiedź do postaci przez `actor.id` i użyj `message.id`, żeby pokazać ją raz. Tekst jest danymi do wyświetlenia. Przy `textTruncated` możesz dopisać wielokropek. Odczyt działa w migawkach, więc szybkie serie wiadomości mogą wyjść poza widoczny zakres dwóch odpowiedzi pomiędzy odczytami.

W handlerze powierzchni z deklaracją `"fields": ["messageText"]` wywołuj tę funkcję przy każdej migawce. Funkcja `showBubble` aktualizuje stan rysowania pluginu dla wskazanej postaci:

```js
const shownReplies = new Set();

function showNewReplies(model, showBubble) {
  for (const actor of model.workActivity?.actors ?? []) {
    for (const message of [...(actor.messages ?? [])].reverse()) {
      const key = JSON.stringify([actor.id, message.id]);
      if (!message.text || shownReplies.has(key)) continue;

      shownReplies.add(key);
      if (shownReplies.size > 128) shownReplies.delete(shownReplies.values().next().value);
      showBubble(actor.id, message.text + (message.textTruncated ? "…" : ""));
    }
  }
}
```

### Przykład panelu z listą pracy

Zapisz w paczce plik `canopy.plugin.json`:

```json
{
  "id": "workboard",
  "name": "Workboard",
  "version": "1.0.0",
  "apiVersion": 1,
  "entry": "plugin.js",
  "contributions": {
    "commands": [{
      "id": "open",
      "title": "Open Workboard",
      "run": "workboard",
      "activity": { "scope": "gateway", "fields": ["tools"] }
    }]
  }
}
```

W pliku `plugin.js` odczytaj migawkę przy każdym wywołaniu:

```js
exports.workboard = function ({ model }) {
  const snapshot = model.workActivity;
  if (!snapshot) return { type: "Text", text: "Work status is unavailable." };
  if (!snapshot.actors.length) return { type: "Text", text: "No activity in this scope." };

  return {
    type: "Stack",
    children: snapshot.actors.map((actor) => {
      const tool = actor.tools?.find((entry) => entry.status === "running");
      const status = tool ? " · " + tool.name : "";
      return { type: "Text", text: (actor.name || actor.kind) + " · " + actor.state + status };
    }),
  };
};
```

Po aktywacji uruchom **Open Workboard** z palety poleceń. Tę samą deklarację `activity` można przenieść do Canvas lub widgetu i wybrać animację na podstawie `actor.state` oraz nazwy bieżącego narzędzia.

## Ustawienia pluginu

`contributions.settings` ma postać `{ fields: […] }`. Lista zawiera do 24 pól, każde z unikalnym `id`, wymaganym `label` (jedna linia, do 120 jednostek UTF-16), opcjonalnym `description` (do 400 jednostek, może być wielowierszowe), `type` i `default`. Kontrolki renderuje Canopy. Sekcja **Settings → Plugin settings → nazwa pluginu** pojawia się po aktywacji paczki deklarującej co najmniej jedno pole lub widget. Paczka z samymi ustawieniami może nie mieć `entry`. [Schemat ustawień](../packages/domain/src/plugin-package/settings.ts) · [Pola tekstowe](../packages/domain/src/plugin-package/fields.ts) · [Nawigacja ustawień](../apps/web/src/lib/features/plugins/settings/navigation.ts)

| `type` | `default` i dodatkowe pola |
| --- | --- |
| `toggle` | `true` lub `false`. |
| `text` | Jednowierszowy ciąg do 200 jednostek UTF-16, także pusty. Walidator odrzuca tabulatory, znaki nowej linii, niedozwolone znaki sterujące i znaki sterujące kierunkiem tekstu. |
| `select` | `options` zawiera od 1 do 24 obiektów `{ value, label }`. Wartości są unikalne. `value` i `label` są niepustymi podpisami jednowierszowymi, do 100 i 120 jednostek UTF-16. `default` musi być równy jednej z wartości `value`. |

```json
{
  "settings": {
    "fields": [
      { "id": "showMark", "type": "toggle", "label": "Show mark", "default": true }
    ]
  }
}
```

`model.settings` jest obiektem `{ [id]: string | boolean }` dostępnym przy deklaracji `settings`, także jako `{}` przy pustej liście. Host składa go z wartości zgodnych ze schematem. Brakująca lub niepoprawna wartość na odczycie ustępuje domyślnej. Użytkownik zmienia wartości w interfejsie hosta, a kod pluginu odczytuje aktualny model. Dane są przypisane do profilu klienta, połączenia z gatewayem i SHA-256 paczki oraz odświeżane między kartami tego samego zakresu. Nowy digest ma własne wartości i własne ustawienie widgetu. Ponowna aktywacja zachowanej paczki przywraca jej zapis. Pole tekstowe jest zwykłą preferencją przechowywaną w lokalnym IndexedDB i przekazywaną kodowi tej paczki. [Preferencje](../apps/web/src/lib/features/plugins/settings/preferences.ts) · [Zapis i odczyt](../apps/web/src/lib/features/plugins/installation/state.svelte.ts) · [Model](../apps/web/src/lib/features/plugins/host/execution.ts)

## Widget Desktopu

`contributions.desktopWidget` to jeden obiekt `{ render: string, events?: ["activity.changed"], activity? }` na paczkę. `render` wskazuje eksport JS z wymaganego `entry`. Handler otrzymuje `{ model, event }` i zwraca `{ type: "Canvas", scene: … }`. Host wysyła `{ type: "render" }` lub zdarzenia aktywności według tych samych zasad co dla warstw. Kliknięcia przechodzą do aplikacji pod widgetem. Canvas widgetu nie generuje zdarzeń wskaźnika ani dźwięku. [Deklaracja](../packages/domain/src/plugin-package/manifest.ts) · [Host widgetu](../apps/web/src/lib/features/plugins/host/DesktopPluginWidget.svelte) · [Okno natywne](../apps/desktop/src/plugin-widget-window.ts)

| Pole `model` widgetu | Wartość |
| --- | --- |
| `target` | Zawsze `"desktop.widget"`. |
| `width`, `height` | Zawsze `96`, jednostki logiczne. |
| `colorScheme` | `"light"` albo `"dark"` z tego samego źródła co w warstwie. |
| `reducedMotion` | Boolean z preferencji klienta lub systemu, jak w warstwie. |
| `activity` | Bieżący stan przy deklaracji `events`. |
| `workActivity` | [Migawka pracy](#migawki-pracy-agentów-i-botów) przy deklaracji `activity`. |
| `settings` | Bieżący obiekt preferencji tej paczki przy deklaracji `settings`. |

Host pomija `maxCanvasFrameRate` w modelu widgetu. Położenie na monitorze ustala host. [Model widgetu](../apps/web/src/lib/features/plugins/host/DesktopPluginWidget.svelte)

### Włączenie i położenie

Widget ma obsługę natywną na **macOS i Windows** w trybach Desktop Local i Remote. Na webie i w Desktopie na Linuksie sekcja pokazuje informację o dostępności. Warunki uruchomienia obejmują zatwierdzoną paczkę, włączone **Desktop widget → Show on desktop** w sekcji ustawień pluginu i działające główne okno Canopy z aktywnym połączeniem. Proces główny przyjmuje klatki po zatwierdzeniu nawigacji głównej ramki aplikacji, w fazie `running` i po sparowaniu, jeśli było wymagane. Obowiązuje limit czterech widgetów, w kolejności zatwierdzonych paczek w lokalnym rejestrze. [Most platformowy](../apps/desktop/src/plugin-widget-channels.ts) · [Host aplikacji](../apps/web/src/lib/features/plugins/host/DesktopPluginWidgets.svelte) · [Kontrola źródła klatek](../apps/desktop/src/plugin-widgets.ts)

Lokalna konfiguracja hosta ma postać `{ enabled: boolean, display?: number, x: number, y: number }`. Domyślnie to `{ enabled: false, x: 1, y: 1 }`. `display` jest całkowitym ID monitora w Electronie. **Display** pozwala wybrać monitor lub **Main display**. Gdy wybrany monitor znika, Canopy używa głównego i zapamiętuje poprzedni wybór. Po powrocie monitora o tym samym ID widget znów trafia na jego obszar roboczy. **Horizontal position** i **Vertical position** zapisują położenie od 0% do 100% z krokiem 0,1%, wewnętrznie jako ułamek `[0, 1]`. [Ustawienia widgetu](../apps/web/src/lib/features/plugins/settings/PluginWidgetSettings.svelte) · [Pozycja](../apps/web/src/lib/features/plugins/settings/WidgetPositionRow.svelte) · [Preferencje domyślne](../apps/web/src/lib/features/plugins/settings/preferences.ts)

Początek prostokąta wynika z obszaru roboczego `workArea` monitora, czyli jego użytecznej powierzchni po uwzględnieniu paneli systemowych. Dla obszaru `{ x: left, y: top, width: w, height: h }` bok kwadratu `size = min(96, w, h)`, a początek to `left + round(x * (w - size))` i `top + round(y * (h - size))`. Domyślna pozycja to prawy dolny róg obszaru roboczego. Rozmiar fizyczny zależy od skalowania ekranu. Host przelicza prostokąt po zmianie metryk lub składu ekranów. [Geometria okna](../apps/desktop/src/plugin-widget-window.ts) · [Zmiany ekranów](../apps/desktop/src/plugin-widgets.ts)

### Klatki, izolacja i cykl życia

Renderer Canopy maluje widget na ukrytym Canvas 192 × 192 px, w siatce logicznej 96 × 96, i przekazuje klatki PNG przez IPC w odstępach co najmniej 125 ms (do 8 klatek/s). W scenie widgetu pomiń `frameRate`. Przy animacji renderer używa timera, dzięki czemu renderowanie nie zależy od klatek animacji głównego okna. Po zakończeniu animacji wystarczy ostatnia klatka. Limit klatki wynosi 200 000 znaków dla całego `data:image/png;base64,…`. Bez poprawnej sceny lub przy przekroczeniu limitu host wycofuje klatkę. [Rasteryzacja](../apps/web/src/lib/features/plugins/render/widget-canvas.ts)

Wewnętrzny most hosta przekazuje listę klatek `{ id, png, placement }`. `id` to 64 małe znaki szesnastkowe SHA-256 paczki. `png` to URL danych obrazu wygenerowanego przez hosta. `placement` ma kształt konfiguracji położenia opisanej wyżej. Proces główny odrzuca m.in. duplikaty kluczy, nadmiarowe pola, niepoprawne współrzędne i zły podpis PNG lub rozmiar z nagłówka. Odizolowany renderer dekoduje obraz i potwierdza wymiary przed pokazaniem. Okno jest przezroczyste, zawsze na wierzchu, bez ramki, fokusu i interakcji. Używa osobnej sesji Electron z blokadą uprawnień, nawigacji, nowych okien i połączeń do zasobów spoza dokumentu widgetu i PNG danych. Plugin zwraca scenę. Uprawnienie do wysyłania danych przez ten most, lista ekranów i dekodowanie klatki należą do hosta. [Format klatek](../apps/desktop/src/plugin-widget-frames.ts) · [Okno i sesja](../apps/desktop/src/plugin-widget-window.ts) · [Dekodowanie](../apps/desktop/src/plugin-widget-preload.ts)

Minimalizacja głównego okna pozwala utrzymać widget nad innymi aplikacjami. Zmiana zwykłej trasy SPA pozostawia widget związany z tą samą powłoką. Wyłączenie **Show on desktop**, dezaktywacja lub usunięcie paczki, tryb awaryjny i utrata połączenia wycofują klatkę. Ukrycie dokumentu przez `pagehide`, pełna nawigacja, zmiana celu gatewaya lub trybu Desktopu, wymagane ponowne parowanie, zamknięcie głównego okna i awaria jego renderera również zamykają widoczne widgety. Po ponownym spełnieniu warunków oraz otrzymaniu klatki host tworzy okno od nowa. [Cykl życia w powłoce](../apps/web/src/lib/features/plugins/host/DesktopPluginWidgets.svelte) · [Cykl życia w Electronie](../apps/desktop/src/plugin-widgets.ts)

### Weryfikacja platformowa

Powyższe parametry i warunki wynikają z implementacji. Test opt-in uruchamia fixture Electron i sprawdza autoryzację głównego dokumentu, odrzucanie niepoprawnych klatek, dekodowanie, granice i zmianę pozycji okna, usunięcie widgetu oraz unieważnienie po nawigacji, zmianie celu i awarii renderera. Na obsługiwanych systemach fixture sprawdza flagę `alwaysOnTop` i brak początkowego fokusu oraz wykonuje minimalizację głównego okna. Tryb headless na Linuksie sprawdza kontrakt IPC w fixture z własnym mostem. Zachowanie wobec innych okien i przekazywanie kliknięć, minimalizacja z widoczną animacją oraz zmiana monitora przy różnym skalowaniu wymagają osobnej próby natywnej na macOS i Windows. [Test Electron](../apps/desktop/test/plugin-widgets.integration.test.ts) · [Scenariusz testowy](../apps/desktop/test/plugin-widgets.fixture.ts)

## Wspólne granice wykonania

Warstwy tej samej aktywowanej paczki współdzielą w oknie sesję z handlerami poleceń, które je uruchamiają. Widget korzysta z osobnej sesji, podobnie jak grupa widoków. Ustawienia są odczytywane od hosta w każdej grupie. Zmienne na poziomie pliku JS należą tylko do jednej sesji i znikają, gdy host zwolni jej ostatni uchwyt. [Sesje hosta](../apps/web/src/lib/features/plugins/host/execution.ts)

Granica między interpreterem QuickJS a hostem przyjmuje wyłącznie ograniczone dane JSON. Rysowanie, dźwięk, wejście, zapis ustawień i obsługa okna odbywają się po stronie hosta. Limit 4096 wartości JSON może ograniczyć złożoną scenę wcześniej niż limit punktów, ponieważ jedna para `[x, y]` zajmuje trzy wartości. Przekroczenie budżetu czasu lub naruszenie protokołu może zakończyć całą sesję, także współdzieloną przez kilka warstw. [Interpreter i limity wykonania](plugins-api.md#interpreter-i-limity-wykonania) · [Walidacja JSON](../packages/domain/src/plugin-package/contract-json.ts)
