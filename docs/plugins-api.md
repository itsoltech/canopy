# Plugins v1. Manifest, komponenty, polecenia i widoki

Status gałęzi rozwojowej (2026-12-07). W webie i Desktopie `projects.listRow` obejmuje listę projektów w sidebarze widoku Projects i na wąskiej stronie `/projects`, a `projects.headerMark` stronę projektu `/projects/<id>`. [Punkty komponentów](#punkty-komponentów)

Status (2026-12-02, kod źródłowy). Referencja API v1 dla Canopy Web i Desktop uwzględnia subskrypcje aktywności z opcjonalnym tekstem odpowiedzi oraz obsługę `scene.frameRate` w oknach aplikacji. Dostępność w konkretnym wydaniu podają [informacje o wydaniach](https://github.com/itsoltech/canopy/releases).

[Przewodnik po pluginach](plugins.md) · [Kompletne przykłady](plugins-examples.md) · [Warstwy, Canvas, widget Desktopu i ustawienia](plugins-surfaces.md)

## Manifest

Plik `canopy.plugin.json` w katalogu głównym paczki zawiera obiekt JSON w UTF-8. Schemat odrzuca nadmiarowe pola na każdym poziomie. Klucze, wartości wyliczeniowe i nazwy plików są rozróżniane według wielkości liter. Zapis `?` poniżej oznacza pole opcjonalne. Limity długości pól tekstowych liczą jednostki UTF-16. [Schemat manifestu](../packages/domain/src/plugin-package/manifest.ts) · [Walidacja tekstu i identyfikatorów](../packages/domain/src/plugin-package/fields.ts)

| Pole | Wartość |
| --- | --- |
| `id` | Identyfikator pluginu. To samo ID grupuje wersje w lokalnym profilu. W danym momencie profil zatwierdza jedną paczkę na ID. |
| `name` | Jednowierszowa etykieta, do 100 jednostek. |
| `version` | Do 64 jednostek. Postać `major.minor.patch`, bez zer wiodących w trzech liczbach. Opcjonalne części `-prerelease` i `+build` składają się z niepustych segmentów rozdzielonych kropkami, z liter ASCII, cyfr i łączników. Walidator dopuszcza zera wiodące w segmentach prerelease. |
| `apiVersion` | Liczba `1`. |
| `entry?` | Względna [ścieżka pliku JS](#paczka-i-zasoby) w UTF-8. Pole jest wymagane, gdy `components`, `layers` lub `commands` mają co najmniej jeden wpis albo istnieje `desktopWidget`. |
| `assets?` | Mapa identyfikatorów zasobów na względne ścieżki PNG lub WAV. Do 128 kluczy w manifeście. Kilka kluczy może wskazywać ten sam plik. Limit plików dotyczy różnych ścieżek. |
| `contributions` | Obiekt deklaracji. Może być pusty. |

**Identyfikator** ma do 100 jednostek i pasuje do `^[A-Za-z0-9_][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_][A-Za-z0-9_-]*)*$`. **Nazwa eksportu** ma do 100 jednostek i pasuje do `^[A-Za-z_$][A-Za-z0-9_$]*$`. Zastrzeżone wartości to `__proto__`, `constructor` i `prototype`. **Etykieta** wymaga przynajmniej jednej jednostki innej niż biały znak i wyklucza tabulator, znaki nowego wiersza i separatory Unicode U+2028 i U+2029. Zarówno etykieta, jak i zwykły tekst wyświetlany wykluczają znaki sterujące U+0000–0008, U+000B–000C, U+000E–001F i U+007F–009F oraz sterowanie kierunkiem U+202A–202E i U+2066–2069. Zwykły tekst wyświetlany dopuszcza pusty ciąg. [Schematy pól](../packages/domain/src/plugin-package/fields.ts) · [Zastrzeżone klucze](../packages/domain/src/plugin-package/contract-json.ts)

### Deklaracje w `contributions`

| Pole | Postać i limity |
| --- | --- |
| `components?` | Do 128 obiektów `{ target, mode, render, activity? }`. `target` to identyfikator, `mode` to `"replace"`, `"wrap"` lub `"decorate"`, `render` to nazwa eksportu. Trójka `target`, `mode`, `render` musi być unikatowa w paczce. [Katalog i rozstrzyganie](#punkty-komponentów) |
| `commands?` | Do 32 obiektów `{ id, title, run, shortcut?, activateLayer?, presentation?, activity? }`. `id` musi być unikatowy wśród poleceń. `title` to etykieta do 120 jednostek, `run` to nazwa eksportu. `shortcut` to etykieta do 80 jednostek w [obsługiwanej składni](#skróty). `activateLayer` wskazuje ID zadeklarowanej warstwy o `input: "interactive"` i wyklucza pola `presentation` i `activity`. Dopuszczalne prezentacje to `"panel"` i `"page"`. [Wywołania](#polecenia) |
| `layers?` | Do 32 obiektów `{ id, target, position, render, input?, events?, activity? }`. `id` i `target` to identyfikatory, `id` jest unikatowy wśród warstw, a `render` to nazwa eksportu. `position` przyjmuje `"belowContent"` lub `"aboveContent"`. `input` przyjmuje `"passthrough"` (również po pominięciu pola) lub `"interactive"`. Cele z montowaniem to `app.window`, `app.content` i `navigation.sidebar`. Jeśli podano `events`, jedyną akceptowaną wartością jest `["activity.changed"]`. [Warstwy](plugins-surfaces.md#warstwy) |
| `desktopWidget?` | Jeden obiekt `{ render, events?, activity? }`. `render` to nazwa eksportu. Jeśli podano `events`, jedyną akceptowaną wartością jest `["activity.changed"]`. [Widget Desktopu](plugins-surfaces.md#widget-desktopu) |
| `settings?` | Obiekt `{ fields }` z tablicą do 24 pól. Każde ma unikatowy wśród ustawień identyfikator `id`, etykietę `label` do 120 jednostek, opcjonalny tekst `description` do 400 jednostek, `type` i wymagane `default`. Typ `"toggle"` ma domyślną wartość logiczną, `"text"` jednowierszowy tekst do 200 jednostek (także pusty), a `"select"` wymaga 1–24 opcji `{ value, label }` i domyślnej wartości zgodnej z jedną z nich. `value` to unikatowa w polu etykieta do 100 jednostek, a `label` to etykieta do 120. [Ustawienia pluginu](plugins-surfaces.md#ustawienia-pluginu) |

Walidator manifestu sprawdza składnię `target`. Montowanie zależy od katalogu hosta i faktycznie wyświetlanego komponentu. Nieznany cel pojawia się w przeglądzie paczki jako **Unavailable in this version of Canopy**. Zawartość `entry` i nazwy dostępnych eksportów mają znaczenie podczas uruchomienia danego handlera. [Katalog hosta](../apps/web/src/lib/features/plugins/host/catalog.ts) · [Przegląd deklaracji](../apps/web/src/lib/features/plugins/installation/PluginContributions.svelte)

```json
{
  "id": "example.thread-label",
  "name": "Thread label",
  "version": "1.0.0",
  "apiVersion": 1,
  "entry": "plugin.js",
  "contributions": {
    "components": [{ "target": "threads.listRow", "mode": "wrap", "render": "threadLabel" }],
    "commands": [{ "id": "open", "title": "Open thread tools", "run": "openPanel" }]
  }
}
```

### Subskrypcja aktywności

Opcjonalne `activity` deklaruje odczyt dla jednej powierzchni. Polecenie może je zadeklarować dla panelu (również gdy pomija `presentation`) albo strony. Przy `activateLayer` wpisz `activity` w deklaracji wskazanej warstwy.

Obiekt `activity` wymaga pola `scope`. Opcjonalne `fields` przyjmuje unikatowe wartości spośród `"tools"`, `"usage"`, `"messages"` i `"messageText"`. Pominięcie `fields` i pusta tablica udostępniają podstawowy stan pracy. `"messages"` daje metadane wiadomości. `"messageText"` wybiera ostatnie opublikowane odpowiedzi agentów, subagentów i botów wraz z ich tekstem i metadanymi. Gdy manifest zawiera oba pola, zakres wiadomości wyznacza `"messageText"`. Przykład do dymków w aktualnym wątku lub czacie bota to `"activity": { "scope": "current", "fields": ["messageText"] }`.

| `scope` | Zakres danych |
| --- | --- |
| `"current"` | Aktualna lokalna rodzina wątku (wątek główny i powiązane wątki boczne) lub aktualna lokalna rozmowa bota. |
| `"project"` | Bieżący projekt na tym gatewayu. |
| `"gateway"` | Własne wątki i boty właściciela na tym gatewayu. Dane połączonych komputerów są poza zakresem. |

**Review plugin** pokazuje zakres i dodatkowe pola przy deklaracji powierzchni. **Activate plugin** zatwierdza odczyt zadeklarowany w paczce o tym SHA-256. Host stosuje deklarację osobno przy każdym montowaniu powierzchni.

Manifest z `activity` wymaga klienta v1 obsługującego to pole. Starszy klient v1 odrzuci taki manifest podczas importu.

Przy aktywnej subskrypcji kod pluginu odczytuje migawkę `{ actors, truncated }` z `model.workActivity`. Gdy dane są niedostępne, `model.workActivity` ma wartość `null`. Jeśli gateway jest gotowy, a dla `current` lub `project` brakuje lokalnego kontekstu, host przekazuje `{ actors: [], truncated: false }`. Aktualizację sygnalizuje zdarzenie `activity.snapshot`. Dotychczasowy zbiorczy sygnał warstw i widgetu nadal korzysta z osobnej deklaracji `events: ["activity.changed"]`. [Zdarzenia i model powierzchni](plugins-surfaces.md)

## Eksporty i dane wywołania

Punkt wejścia to samodzielny skrypt JS. Eksporty ustaw przez `exports.nazwa = function (...) { ... }` lub przypisz obiekt eksportów do `module.exports`. Jeśli budujesz skrypt z kilku modułów, umieść całą logikę w wynikowym pliku. Interpreter rejestruje funkcje z własnych właściwości nazwanych na `module.exports`, w tym wyniki getterów obliczonych raz przy starcie. Handler dostaje jeden argument JSON, zwykle `{ model, event }`, i zwraca wynik synchronicznie. Wynik widoku to jeden obiekt; handler aktywacji warstwy może zwrócić `undefined`. Host przekazuje kopię danych przy każdym wywołaniu. Przy deklaracji `settings` dodaje do modelu `settings` z wartościami pod kluczami `field.id`. Szczegóły zdarzeń zależą od powierzchni. [Rejestr eksportów](../apps/web/src/lib/features/plugins/runtime/guest.ts) · [Dane i uruchamianie handlerów](../apps/web/src/lib/features/plugins/host/execution.ts)

Host Web lub Desktop obsługujący wyższe częstotliwości Canvas dodaje `model.maxCanvasFrameRate: 120` przy wywołaniu handlera warstwy, komponentu, panelu lub strony polecenia, również przy obsłudze zdarzeń tych powierzchni. Gdy pole jest nieobecne, pomiń `scene.frameRate` w wyniku. Starszy klient v1 odrzuca dodatkowe pola sceny, a model widgetu Desktopu także pomija `maxCanvasFrameRate`. [Limity Canvas i przykład zgodny ze starszymi klientami](plugins-surfaces.md#częstotliwość-odświeżania)

## Punkty komponentów

Eksport z `render` dostaje `{ model, event: { type: "render" } }`. Tabela podaje pola właściwe dla danego punktu, do których host dodaje opcjonalne `settings`, `maxCanvasFrameRate` i, przy subskrypcji, [`workActivity`](#subskrypcja-aktywności). Host wewnętrznie wiąże widok z montowaniem i, w punktach z instancją, z odpowiednim elementem. ID instancji nie jest polem argumentu JS. [Host punktu](../apps/web/src/lib/features/plugins/host/PluginPoint.svelte) · [Host widoku](../apps/web/src/lib/features/plugins/host/PluginSurface.svelte)

| `target` | Model | Zakres i zachowanie wbudowanego widoku |
| --- | --- | --- |
| `app.content` | `route: string`, wzorzec trasy SvelteKit (np. `"/threads/[threadId]"`), bez wartości parametrów, zapytania i fragmentu. Przy braku ID trasy pusty ciąg. | Główna część powłoki z treścią trasy poza ekranami Settings, przy żywym połączeniu i dostępnej powłoce aplikacji. Treść trasy pozostaje zamontowana. [AppShell](../apps/web/src/lib/features/navigation/AppShell.svelte) |
| `navigation.sidebar` | `section: "threads" \| "bots"`. | Wnętrze sekcji z listą w sidebarze, po załadowaniu ustawień. `replace` może zastąpić listę. Nagłówek, wyszukiwarka i tło należą do otaczającego sidebara widoku; szyna nawigacji z widokami i skrótami narzędzi leży poza tym punktem. [ViewSidebar](../apps/web/src/lib/features/navigation/ViewSidebar.svelte) |
| `navigation.sidebarMark` | `channel: "development" \| "nightly" \| "beta" \| "stable"`, kanał tego buildu. | Ilustracja na tle nagłówka sidebara, niezależna od punktu z listą. Kontener ma `aria-hidden`, `pointer-events: none` i jest ukrywany w trybie wymuszonych kolorów. [SidebarBackdrop](../apps/web/src/lib/features/navigation/SidebarBackdrop.svelte) · [Kanał buildu](../packages/domain/src/release/version.ts) |
| `threads.listRow` | `title: string`, `current: boolean`, `activity: "needs" \| "asks" \| "starting" \| "running" \| "background" \| "idle"`. | Wiersze korzystające z `SidebarThread`, w tym główne wiersze skrzynki Threads i Snoozed. Osobne wiersze podwątków i archiwum mają własne komponenty. `activity` używa pierwszego podwątku wymagającego decyzji, jeśli wiersz otrzymał taki podwątek. Akcja `thread.open`. [SidebarThread](../apps/web/src/lib/features/navigation/SidebarThread.svelte) · [Stany wątku](../packages/domain/src/thread-activity.ts) |
| `threads.composerBody` | `running: boolean`, `compact: boolean`, `disabled: boolean`. `compact` ma wartość `true`, gdy kompozytor ma włączone zwinięcie, użytkownik nie edytuje wiadomości i aktywne pytanie nie jest blokujące. | Dodatki przy edytorze wiadomości wątku. Edytor pozostaje zamontowany także przy zmianie drzewa pluginu. Host może ukryć i dezaktywować cały obszar pisania na czas decyzji. [Composer](../apps/web/src/lib/features/threads/components/Composer.svelte) |
| `bots.listRow` | `title: string`, `kind: "direct" \| "group" \| "watch"`, `current: boolean`, `working: boolean`, `unread: boolean`. `working` dotyczy wykonywanej pracy dostępnego, niezarchiwizowanego czatu bezpośredniego. `unread` oznacza dodatnią liczbę nieprzeczytanych. | Dodatki za wierszem rozmowy z listy Bots. Wiersz hosta pozostaje zamontowany. Akcja `bot.open`. [ConversationRow](../apps/web/src/lib/features/bots/components/ConversationRow.svelte) |
| `bots.conversationSubtitle` | `title: string`, `kind: "direct" \| "group" \| "watch"`, `subtitle: string` (pusty ciąg, gdy brak podtytułu). | Wiersz pod tytułem rozmowy i jego opcjonalna wbudowana treść. Tytuł i pozostałe elementy nagłówka są poza punktem. [ConversationHeader](../apps/web/src/lib/features/bots/components/ConversationHeader.svelte) |
| `bots.composerBody` | `disabled: boolean`, `running: boolean`, `sending: boolean`. | Dodatki nad polem pisania w czacie bota. Natywny edytor jest montowany osobno. [BotComposer](../apps/web/src/lib/features/bots/components/BotComposer.svelte) |
| `projects.listRow` | `title: string`, `canOpen: boolean`, `offline: boolean`. `canOpen` oznacza obecność lokalnej trasy projektu, `offline` oznacza, że model produktu sygnalizuje niedostępność projektu. | Wiersz listy projektów w sidebarze widoku **Projects** i na wąskiej stronie `/projects`. Wbudowany wiersz jest zachowywany, gdy `canOpen` ma wartość `true`. Przy pozostałych wierszach można go zastąpić. Akcja `project.open`. [Lista Projects](../apps/web/src/lib/features/projects/ProjectList.svelte) |
| `projects.headerMark` | `title: string`, nazwa projektu, z domyślną wartością `"Project"`. | Ikona w nagłówku strony projektu w widoku Projects. [Szczegóły projektu](../apps/web/src/lib/features/projects/ProjectDetail.svelte) |

### Kolejność, potomkowie i powrót do widoku hosta

Host zbiera deklaracje pasujące do celu w kolejności paczek w lokalnym profilu, a w obrębie paczki według kolejności tablicy `components`. Wybiera pierwszy wpis `replace` lub `wrap` i do czterech pierwszych wpisów `decorate`. Kolejność obejmuje wyłącznie zatwierdzone, aktywne paczki. Dekoracje są renderowane pod treścią punktu w osobnych przewijanych blokach do 8 rem wysokości. Ten sam limit ma dodatkowy blok implementacji w punkcie zachowującym treść hosta. [Rozstrzyganie deklaracji](../apps/web/src/lib/features/plugins/host/PluginPoint.svelte) · [Kolejność paczek w profilu](../apps/web/src/lib/features/plugins/installation/package-records.ts) · [Kolejność aktywacji w hoście](../apps/web/src/lib/features/plugins/installation/inventory.ts)

- W zwykłym punkcie `replace` pozwala zwrócić własne drzewo, opcjonalnie zawierające `Original`. `wrap` wymaga `Original` w drzewie. W obu trybach element `Original` montuje całą standardową zawartość w wybranym miejscu. Jeśli jej zabraknie w wyniku `replace`, znikają również zagnieżdżone punkty, np. `threads.listRow` i `bots.listRow` pod `navigation.sidebar`. Dodatki sidebara montowane obok listy nadal zależą od swoich punktów.
- W punktach zachowujących widok hosta `replace` i `wrap` oznaczają dodatkowy blok przed natywną zawartością punktu. `Original` jest tam opcjonalny i nie wstawia dodatkowej kopii. W `bots.listRow` i `bots.composerBody` dodatek zaczepiony jest w punkcie, którego natywna zawartość jest pusta, a obsługiwany wiersz lub edytor jest montowany osobno. Dla `projects.listRow` reguła zachowania jest rozstrzygana dla każdego wiersza.
- `decorate` dokłada widok po treści punktu. Zwrócenie `Original` w dekoracji odrzuca jej widok. W projekcie użyj różnych nazw eksportów dla dekoracji tego samego celu w jednej paczce, ponieważ host kluczuje je digestem paczki i nazwą eksportu.
- W trakcie pierwszego renderowania zwykły punkt pokazuje zawartość hosta. Przy zmianie modelu w tej samej instancji poprzedni poprawny wynik może pozostać widoczny do czasu nadejścia nowego. Host odrzuca wynik nieaktualnego wywołania lub innej instancji. Przy błędzie handlera, niepoprawnym drzewie, brakującym `Original` w zwykłym `wrap` albo braku aktywnej implementacji używa wbudowanej treści, jeśli punkt ją udostępnia. Błędne dodatki i dekoracje znikają. Resolver nie próbuje następnej implementacji `replace` lub `wrap`. [Montaż i fallback](../apps/web/src/lib/features/plugins/host/PluginSurface.svelte)

```js
exports.threadLabel = function ({ model }) {
  return {
    type: "Stack",
    gap: "xs",
    children: [
      { type: "Original" },
      { type: "Text", text: model.activity === "running" ? "Working" : "Thread", tone: "muted" },
    ],
  };
};
```

### Wbudowane akcje

`Button.action` w punkcie komponentu jest najpierw sprawdzane przez hosta. Trzy nazwy mają znaczenie w tabeli poniżej, także w dekoracji danego punktu. Host sam wybiera zasób z instancji i korzysta z istniejącej ścieżki nawigacji. Kod pluginu nie przekazuje ID, adresu ani innego argumentu akcji. Przechwycona akcja nie wywołuje eksportu JS. `Input` i `Toggle` wysyłają wartość do handlera pluginu. [Przekazywanie akcji](../apps/web/src/lib/features/plugins/host/PluginSurface.svelte)

| Punkt | `Button.action` | Działanie |
| --- | --- | --- |
| `threads.listRow` | `"thread.open"` | Otwiera `/threads/<id>` dla wiersza. |
| `bots.listRow` | `"bot.open"` | Otwiera adres rozmowy przypisany do wiersza. |
| `projects.listRow` | `"project.open"` | Otwiera szczegóły lokalnego projektu. Przy `canOpen: false` host przyjmuje akcję bez nawigacji. |

```js
exports.compactThread = function () {
  return { type: "Button", label: "Open thread", action: "thread.open" };
};
```

## Polecenia

Host dodaje polecenia aktywnej paczki do grupy **Actions** w palecie poleceń. ID w rejestrze ma postać `plugin.<id pluginu>:<id polecenia>`, z tytułem polecenia i nazwą pluginu jako opisem. Powłoka udostępnia je przy żywym połączeniu, zgodnym gatewayu i dostępnej aplikacji poza skupionym ekranem wprowadzającym lub konfiguracją i poza stronami błędów. [Rejestracja i wywołania poleceń](../apps/web/src/lib/features/plugins/host/input.svelte.ts) · [Warunki w powłoce](../apps/web/src/lib/features/navigation/AppShell.svelte)

| Deklaracja | Wywołanie `run` |
| --- | --- |
| Brak `presentation` lub `presentation: "panel"` | Otwiera panel z nagłówkiem `<nazwa pluginu> · <tytuł polecenia>`. Host wywołuje `run({ model, event: { type: "command" } })`. Handler zwraca [widok](#drzewo-widoku). |
| `presentation: "page"` | Przechodzi do `/plugins/<id pluginu>/<id polecenia>`. Tę trasę można otworzyć bezpośrednio, gdy paczka jest aktywna i deklaruje dane polecenie jako `"page"`. Argument i wynik jak w panelu. |
| `activateLayer: "<id warstwy>"` | Otwiera **Start interactive plugin?**. Dopiero **Start** włącza tryb i wywołuje `run` z `event: { type: "command" }`. Gdy zadeklarowano ustawienia, wywołanie zawiera `model: { settings: … }`. W pozostałych przypadkach argument zawiera tylko `event`. Host ignoruje wynik spełniający limity protokołu, więc wystarczy `undefined`. Błąd zatrzymuje tryb, jeśli to nadal ta sama aktywacja. Host rejestruje polecenie tylko dla warstwy `app.window` o `position: "aboveContent"` i `input: "interactive"`. |

Panel i strona używają tego samego hosta widoku co komponenty. `model` może zawierać `settings`, `maxCanvasFrameRate` i, przy subskrypcji, [`workActivity`](#subskrypcja-aktywności). Host odrzuca drzewo zawierające `Original`. Eksporty tej samej paczki obsługują zdarzenia kontrolek. Panel zamyka się przy nawigacji lub dezaktywacji paczki. Strona pokazuje **This plugin page is unavailable.**, jeśli po wczytaniu instalacji brakuje aktywnego polecenia z `presentation: "page"`. Błąd renderowania panelu lub strony pokazuje **Could not open this plugin view.** i **Open Plugins**. [Panel i potwierdzenie](../apps/web/src/lib/features/plugins/host/PluginInputHost.svelte) · [Trasa strony](../apps/web/src/routes/plugins/%5BpluginId%5D/%5BcommandId%5D/+page.svelte) · [Wywołanie aktywujące](../apps/web/src/lib/features/plugins/host/execution.ts)

```js
exports.openPanel = function ({ model }) {
  return { type: "Text", text: model.settings?.message || "Thread tools" };
};
```

W manifeście powyżej wpis z `run: "openPanel"` otwiera panel. Dodaj do tego wpisu `"presentation": "page"`, aby ten sam eksport generował stronę. Przykład manifestu z `activateLayer` i sekwencją klawiszy znajduje się w [opisie trybu interaktywnego](plugins-surfaces.md#tryb-interaktywny).

### Skróty

- Pojedynczy skrót ma jeden klawisz i dowolny podzbiór modyfikatorów `Mod`, `Ctrl`, `Meta`, `Alt`, `Shift` rozdzielonych `+`. Przykłady to `Mod+Shift+P`, `Alt+J` i `F8`. Klawisze to `A`–`Z`, `0`–`9`, `F1`–`F12`, `Enter`, `Tab`, `Escape`, `Space`, `Backspace`, `Delete`, `Home`, `End`, `PageUp`, `PageDown`, `ArrowUp`, `ArrowDown`, `ArrowLeft` i `ArrowRight`. Normalizacja ignoruje wielkość liter, obcina białe znaki na końcach całego zapisu i odrzuca powtórzone modyfikatory. `Mod` oznacza `Meta` na platformach Apple, a gdzie indziej `Ctrl`. [Składnia](../packages/domain/src/design/keybindings.ts) · [Dopasowanie platformy](../apps/web/src/lib/shared/ui/hotkeys.ts)
- Rejestr sprawdza także skróty zastrzeżone przez system, przeglądarkę oraz proste klawisze nawigacji i pisania. Poprawny składniowo, lecz zastrzeżony skrót pozostawia polecenie w palecie bez tego przypisania. Przykładowo sam `Escape`, `Tab` lub `Enter` oraz `Mod+Q` nie są przypisywane. Pojedyncze skróty korzystają ze zwykłych ustawień Canopy. Obsługa pomija zdarzenia przejęte, powtórzone, w trakcie IME lub nagrywania skrótu. Poza skrótem samej palety obowiązuje blokada podczas otwartej palety lub dialogu modalnego. W polu edycji skrót wymaga `Mod`, `Ctrl`, `Meta` lub `Alt`. Przy kolizji pierwszeństwo ma skrót palety, a dla pozostałych dopasowań host bierze pierwszy wynik z rejestru. [Zastrzeżenia](../apps/web/src/lib/features/commands/binding-keys.ts) · [Wiązania rejestru](../apps/web/src/lib/features/commands/command-bindings.ts) · [Obsługa klawiatury](../apps/web/src/lib/features/commands/CommandPalette.svelte)
- Sekwencja dwóch lub trzech pojedynczych liter ASCII rozdzielonych jedną spacją, np. `P P P`, jest dopuszczona wyłącznie z `activateLayer`. Host korzysta z fizycznych kodów `KeyA`–`KeyZ`, bez modyfikatorów, z maksymalnie 600 ms między kolejnymi zdarzeniami. Pomija zdarzenia przejęte, powtórzone i w trakcie IME oraz sekwencje w `input`, `textarea`, `select`, `dialog` i treści edytowalnej. Sekwencja nie działa przy oczekującej lub aktywnej interakcji. Pierwsze dopasowanie według kolejności paczek i poleceń otwiera potwierdzenie. Dopiero zaakceptowanie go uruchamia warstwę. [Sekwencje](../apps/web/src/lib/features/plugins/host/input.svelte.ts)

## Drzewo widoku

Wynik renderowania komponentu, strony lub panelu jest jednym węzłem JSON z polem `type`. Pole `children` występuje w `Stack` i `Row`. Każdy element tej tablicy jest osobnym węzłem. Schemat odrzuca dodatkowe pola i wartości spoza wyliczeń. Tabela pokazuje domyślne zachowanie renderera, które można uzyskać przez pominięcie pól oznaczonych `?`. [Schemat widoku](../apps/web/src/lib/features/plugins/contract.ts) · [Renderer](../apps/web/src/lib/features/plugins/render/PluginView.svelte)

| `type` | Pola i zachowanie |
| --- | --- |
| `Stack` | `children` (tablica), `gap?` z `"none" \| "xs" \| "sm" \| "md" \| "lg"` (domyślnie `"sm"`), `align?` z `"start" \| "center" \| "end" \| "stretch"` (domyślnie `"stretch"`), `justify?` z `"start" \| "center" \| "end" \| "between"` (domyślnie `"start"`). Układ pionowy. `align` działa w osi poprzecznej, a `justify` w osi głównej. |
| `Row` | Te same pola i wartości co `Stack`, z domyślnym `align: "center"`. Układ poziomy z zawijaniem dzieci. |
| `Text` | `text` (zwykły tekst do 4096 jednostek), `tone?` z `"default" \| "muted" \| "accent" \| "success" \| "warning" \| "danger"` (domyślnie `"default"`), `weight?` z `"normal" \| "medium" \| "semibold"` (domyślnie `"normal"`). Renderer zachowuje białe znaki w tekście i zawija długie fragmenty. |
| `Button` | `label` (etykieta do 120 jednostek), `action` (identyfikator), `variant?` z `"primary" \| "secondary" \| "ghost" \| "danger"` (domyślnie `"secondary"`). Kliknięcie przekazuje akcję bez wartości. [Domyślny wariant](../apps/web/src/lib/shared/ui/Button.svelte) |
| `Input` | `label` (etykieta do 120 jednostek), `action` (identyfikator), `value?` (zwykły tekst do 1024 jednostek, domyślnie `""`), `placeholder?` (zwykły tekst do 120 jednostek, domyślnie pominięty). To jednoliniowe pole z limitem wpisu 1024 i bez autouzupełniania. Zdarzenie `change` przekazuje aktualny tekst. Enter w tym polu jest przechwytywany, aby nie wysłać otaczającego formularza Canopy. |
| `Toggle` | `label` (etykieta do 120 jednostek), `action` (identyfikator), `checked` (wymagana wartość logiczna). Zmiana przekazuje nową wartość logiczną. |
| `Original` | Samo `type`. Wstawia standardową zawartość w zwykłym punkcie komponentu. W pozostałych kontekstach obowiązują [reguły montowania punktu](#kolejność-potomkowie-i-powrót-do-widoku-hosta). |
| `Canvas` | `scene` w postaci `{ items, audio?, frameRate? }`. Opcjonalne `frameRate` przyjmuje `30`, `60` lub `120`. Dopuszczalne kształty to `rect`, `circle`, `path` i `image`. W drzewie widoku renderer umieszcza Canvas w obszarze 16:9, bez obsługi zdarzeń wskaźnika i odtwarzania dźwięku. W warstwie i widgecie `Canvas` jest wymaganym typem korzenia. [Pola sceny i animacja](plugins-surfaces.md#canvas) · [Częstotliwość odświeżania](plugins-surfaces.md#częstotliwość-odświeżania) |
| `Image` | `asset` (identyfikator klucza PNG z `assets`), `alt` (wymagany zwykły tekst do 250 jednostek, może być pusty), `fit?` z `"cover" \| "contain"` (domyślnie `"contain"`). Obraz jest ładowany w razie potrzeby, z limitem wysokości 20 rem. Jeśli klucz jest nieznany, plik ma inny typ lub dekodowanie obrazu się nie powiedzie, host wyświetla niepusty `alt` jako tekst. [Renderer obrazu](../apps/web/src/lib/features/plugins/render/PluginImage.svelte) |

### Zdarzenia kontrolek i aktualizacje widoku

Pole `action` przyjmuje identyfikator eksportu JS albo [wbudowaną akcję przycisku](#wbudowane-akcje). Nazwa eksportu użyta w `action` musi pasować do obu reguł. Może zawierać litery ASCII, cyfry i podkreślenia, a zaczynać się może od litery lub podkreślenia. Przykład to `saveLabel`. Kropka i łącznik są dopuszczalne w identyfikatorze, a przy wywołaniu eksportu powodują odrzucenie nazwy. [Walidacja identyfikatora](../packages/domain/src/plugin-package/fields.ts) · [Walidacja handlera](../apps/web/src/lib/features/plugins/runtime/protocol.ts) · [Host zdarzeń](../apps/web/src/lib/features/plugins/host/PluginSurface.svelte)

| Kontrolka | Wywołanie eksportu |
| --- | --- |
| `Button` | `action({ model, event: { type: "action" } })`, jeśli host nie obsłuży jej jako własnej akcji. |
| `Input` | `action({ model, event: { type: "action", value: string } })` po `change`. Host nie wysyła zdarzenia po każdym znaku. |
| `Toggle` | `action({ model, event: { type: "action", value: boolean } })` po zmianie. |

`model` jest bieżącym modelem danej powierzchni. `event` zawiera typ i ewentualnie `value`. Wybrana nazwa `action` jest nazwą wywoływanej funkcji. Handler zwraca całe następne drzewo, które podlega walidacji tak samo jak pierwsze. Zwróć ponownie kontrolki i ich wartości, które mają pozostać w widoku. `undefined` nie zachowuje poprzedniego widoku. [Obsługa wyniku](../apps/web/src/lib/features/plugins/host/PluginSurface.svelte)

```js
let label = "";
let showLabel = true;

function view() {
  return {
    type: "Stack",
    gap: "md",
    children: [
      {
        type: "Row",
        justify: "between",
        children: [
          { type: "Text", text: showLabel && label ? label : "Appearance", weight: "semibold" },
          { type: "Button", label: "Reset", action: "reset", variant: "ghost" },
        ],
      },
      { type: "Input", label: "Label", placeholder: "Type a label", value: label, action: "setLabel" },
      { type: "Toggle", label: "Show label", checked: showLabel, action: "setVisible" },
    ],
  };
}

exports.openPanel = view;
exports.setLabel = function ({ event }) {
  label = event.value;
  return view();
};
exports.setVisible = function ({ event }) {
  showLabel = event.value;
  return view();
};
exports.reset = function () {
  label = "";
  showLabel = true;
  return view();
};
```

Dwa przykładowe węzły do umieszczenia w `children`. W pierwszym `icon` wskazuje plik PNG zadeklarowany w `assets`.

```js
const children = [
  { type: "Image", asset: "icon", alt: "Canopy badge", fit: "contain" },
  {
    type: "Canvas",
    scene: { items: [{ type: "circle", x: 0.5, y: 0.5, radius: 0.2, color: "accent" }] },
  },
];
```

### Budżet drzewa i sceny

- Maksymalnie 64 bezpośrednich dzieci w jednym `Stack` lub `Row` i 256 węzłów łącznie, licząc korzeń oraz każde dziecko jako węzeł. Maksymalnie jeden `Original`, dwa węzły `Canvas` i 16 węzłów `Image` w całym drzewie. Kształty wewnątrz sceny, w tym `image`, liczą się do osobnego limitu sceny.
- Każda scena przyjmuje do 256 elementów. Jedna ścieżka `path` przyjmuje 2–256 par współrzędnych. Suma punktów wszystkich ścieżek w scenie może wynosić najwyżej 4096. Limity serializacji mogą ograniczyć scenę wcześniej, ponieważ każda para i obie jej współrzędne zajmują oddzielne wartości JSON.
- Walidacja manifestu i drzewa sprawdza dodatkowo cały obiekt JSON. Maksymalna głębokość wynosi 28 przy korzeniu liczonym od 1, tablica lub obiekt może mieć najwyżej 512 elementów lub właściwości, a całość najwyżej 32 768 wartości, w tym korzeń i kontenery. Łączna długość ciągów znaków i nazw właściwości wynosi do 128 Ki jednostek UTF-16. Wliczane są indeksy tablic zapisane cyframi, z pominięciem właściwości `length`. Klucze `__proto__`, `constructor` i `prototype` są odrzucane na każdym poziomie.
- Wejście i wynik interpretera podlegają własnym, ciaśniejszym [limitom JSON](#interpreter-i-limity-wykonania). W drzewie zagłębianie się przez kolejne układy przechodzi przez pola `children` i ich tablice, które również zwiększają głębokość JSON. [Sprawdzanie drzewa i sceny](../apps/web/src/lib/features/plugins/contract.ts) · [Walidacja strukturalna](../packages/domain/src/plugin-package/contract-json.ts)

## Interpreter i limity wykonania

Web i Desktop uruchamiają kod we frontendzie, w QuickJS skompilowanym do WebAssembly w dedykowanym workerze przeglądarki. Gość ma własne globalne obiekty JS i argument w postaci JSON. Canopy nie wystawia w nim `Date`, `Proxy`, DOM, dostępu do plików, sieci, API Node ani IPC Electronu. Renderowanie, nawigacja i zarządzanie lokalnymi ustawieniami wykonuje host. [Inicjalizacja QuickJS](../apps/web/src/lib/features/plugins/runtime/interpreter.ts) · [Worker pluginu](../apps/web/src/lib/features/plugins/runtime/plugin.worker.ts)

| Zakres | Limit i sposób liczenia |
| --- | --- |
| Skrypt | 512 KiB w UTF-8, bez znaków NUL. Limit rejestracji wynosi 128 własnych właściwości tekstowych `module.exports`, w tym właściwości, których wartości nie są funkcjami. |
| Wielkość wejścia i wyniku | Odpowiednio 64 KiB i 128 KiB w UTF-8 na cały zserializowany JSON, łącznie ze składnią, kluczami i sekwencjami ucieczki. Te same liczby obowiązują jako wstępny limit jednostek UTF-16. |
| Struktura JSON | Do 4096 wartości, licząc korzeń, obiekty, tablice i każdą wartość pola lub element, bez osobnego liczenia nazw kluczy. Głębokość do 24 przy korzeniu na poziomie 0. Dane obejmują skończone liczby, wartości logiczne, tekst, `null`, zwykłe obiekty i gęste tablice. Eksporty widoków zwracają zwykłe obiekty z polami danych. |
| Pamięć | Pamięć liniowa Wasm od 16 do 24 MiB. QuickJS limituje stertę do 8 MiB i stos do 192 KiB. |
| Czas startu | 250 ms budżetu wykonania dla bootstrapu, ewaluacji skryptu i rejestracji eksportów. Zewnętrzny watchdog workera ma 8 s, z uwzględnieniem jego uruchomienia i inicjalizacji Wasm. |
| Czas wywołania | Do 40 ms w interpreterze, dodatkowo ograniczone dostępnym budżetem wykonania. Pula zaczyna z 100 ms i uzupełnia się do tej wartości w tempie 180 ms na sekundę. Zewnętrzny watchdog ma 750 ms od wysłania wywołania do workera. Limity interpretera mierzone są przez zegar monotoniczny. |
| Współbieżność i tempo | Do 8 otwartych workerów interpretera w jednym kontekście JS hosta. Na worker przypada jedno wywołanie wykonywane naraz i 16 oczekujących łącznie z wykonywanym. Limit tempa uzupełnia pulę 60 wywołaniami na sekundę, z pulą początkową i maksymalną 16. Osobna kolejka hosta ma do 256 wywołań na sesję, łącznie z wykonywanym, i co najmniej 20 ms między próbami wysłania kolejnych wywołań do runtime. |

[Protokół i licznik wywołań](../apps/web/src/lib/features/plugins/runtime/protocol.ts) · [Serializacja wejścia](../apps/web/src/lib/features/plugins/runtime/input.ts) · [Klient workera](../apps/web/src/lib/features/plugins/runtime/client.ts) · [Kolejka sesji](../apps/web/src/lib/features/plugins/host/execution.ts)

Komponenty, panele i strony danej aktywacji paczki współdzielą interpreter w obrębie okna. Warstwy i polecenia aktywujące warstwę używają drugiej grupy sesji, a widget osobnej. Zmienne na poziomie pliku mogą być wspólne dla kilku zamontowanych widoków tej samej grupy, w tym dla różnych wierszy listy. Gdy ostatni uchwyt sesji zostanie zwolniony, host zamyka interpreter i jego stan znika. Wartości ustawień deklarowanych w manifeście są obsługiwane niezależnie przez hosta. [Grupy sesji i zasady wykonania](../apps/web/src/lib/features/plugins/host/execution.ts)

Przekroczenie budżetu czasu, wyjątek w skrypcie, oczekujące zadania asynchroniczne lub naruszenie protokołu przy kończeniu wywołania mogą zamknąć całą sesję, również dla pozostałych widoków korzystających z tego interpretera. Brak handlera i odrzucenie wywołania z powodu tempa to błędy pojedynczego wywołania. Wynik poprawnie przesłany przez worker, ale odrzucony przez schemat widoku, obsługuje odpowiednia powierzchnia. [Odpowiedzi workera](../apps/web/src/lib/features/plugins/runtime/plugin.worker.ts) · [Obsługa błędów w kliencie](../apps/web/src/lib/features/plugins/runtime/client.ts)

## Paczka i zasoby

ZIP zawiera plik główny `canopy.plugin.json`, opcjonalny `entry` oraz po jednym pliku dla każdej różnej ścieżki z `assets`. Pliki muszą dokładnie odpowiadać deklaracji. Manifest, skrypt i zasoby mają odrębne ścieżki. Wpisy katalogów są dozwolone i liczą się do limitu wpisów ZIP. Ścieżki plików i katalogów muszą być względne, z separatorem `/`, o długości do 240 jednostek UTF-16. Każdy segment musi być niepusty, bez białych znaków na początku lub końcu i bez kropki na końcu. Zakazane znaki to `\`, `:`, `%`, `?`, `#`, `<`, `>`, `"`, `|`, `*` oraz znaki wykluczone z etykiet. Archiwum wymaga unikatowych ścieżek po normalizacji NFC i zamianie na małe litery. Plik nie może jednocześnie być katalogiem nadrzędnym dla innego wpisu. [Walidacja ścieżek](../packages/domain/src/plugin-package/manifest.ts) · [Normalizacja ścieżek](../packages/domain/src/plugin-package/index.ts)

| Zakres | Granica |
| --- | --- |
| Archiwum | 8 MiB łącznie. Klasyczny ZIP z metodą Store lub Deflate. Czytnik sprawdza zgodność katalogu centralnego, nagłówków lokalnych, CRC-32 odczytywanych plików i deklarowanego rozmiaru po rozpakowaniu. Wpisy plików i katalogów mieszczą się w tej samej części archiwum, bez nakładających się zakresów. Szyfrowanie, wieloczęściowe ZIP i dowiązania symboliczne są odrzucane. Nazwy spoza ASCII wymagają flagi UTF-8. |
| Rozpakowanie | 64 wpisy wraz z katalogami i 12 MiB łącznie według rozmiarów po rozpakowaniu. Ogólny limit pojedynczego wpisu wynosi 8 MiB. Dla manifestu, skryptu i mediów obowiązują ciaśniejsze limity poniżej. |
| Manifest i skrypt | `canopy.plugin.json` do 64 KiB, `entry` do 512 KiB, oba w UTF-8. Repozytorium jest sprawdzane pod kątem NUL w skrypcie podczas importu, w ZIP lokalnym runtime sprawdza skrypt przy starcie. |
| Pojedynczy zasób | Do 4 MiB po rozpakowaniu. Rozszerzenia `.png` i `.wav` są rozróżniane według wielkości liter. Zgodność faktycznej zawartości pliku jest sprawdzana. |
| Obrazy | Statyczny PNG do 2048 × 2048 pikseli i 8 000 000 pikseli łącznie dla różnych plików w paczce. Akceptowane segmenty to `IHDR`, `IDAT`, `IEND` oraz dopuszczalne w danym formacie `PLTE`, `tRNS`, `gAMA`, `cHRM`, `sRGB`, `pHYs`. Limit to 1024 segmenty wraz z `IEND`. |
| Dźwięk | RIFF WAVE PCM z `fmt ` o długości 16 bajtów i następującą po nim sekcją `data`. Mono lub stereo, 8 lub 16 bitów, od 8 do 48 kHz, do 10 s. |
| Lokalny magazyn | Do 12 przechowywanych paczek i 32 MiB zapisanych ZIP-ów na profil i połączenie. Do czterech zatwierdzonych paczek jednocześnie, po jednej na `id`. Zatwierdzenie identyfikuje SHA-256 całego ZIP-u. |

[Odczyt ZIP](../apps/web/src/lib/features/plugins/installation/zip.ts) · [Import i SHA-256](../apps/web/src/lib/features/plugins/installation/package.ts) · [Walidacja PNG i WAV](../packages/domain/src/plugin-package/media.ts) · [Budżet magazynu](../apps/web/src/lib/features/plugins/installation/storage.ts)

Przy imporcie z publicznego repozytorium BFF pobiera manifest i pliki wskazane w nim z jednej rewizji, tworzy ZIP metodą Store i wlicza nagłówki ZIP do limitu 8 MiB. Końcowy ZIP przechodzi przez ten sam walidator klienta. [Import z repozytorium](../apps/web/src/lib/server/plugin-repositories.ts)

Paczki proponowane przez `propose_plugin` mają osobny budżet wejścia. Argumenty narzędzia to `manifest_json`, `source` i opcjonalne `assets: [{ path, data_base64 }]`. Łączny zserializowany JSON ma do 256 KiB w UTF-8, w tym składnię JSON i base64. Deklarowany punkt wejścia ma ścieżkę `plugin.js`. Manifest z `settings` może pominąć `entry` i użyć pustego `source`. `source` i każda wartość `data_base64` mają limit 100 000 jednostek UTF-16, a `assets` mieści do 62 wpisów. Każda różna ścieżka mediów z manifestu odpowiada jednemu wpisowi ze standardowym base64 z dopełnieniem. [Propozycje i przegląd paczki](plugins.md) · [Schemat narzędzia](../packages/domain/src/plugin-proposal.ts) · [Budowa ZIP propozycji](../apps/gateway/src/plugin-proposal-archive.ts)
