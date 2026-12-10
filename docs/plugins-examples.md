# Przykładowe pluginy Canopy

Status (2026-12-02, kod źródłowy). Przykłady korzystają z API Plugins v1 w Canopy Web i Desktop. Osobny widget jest dostępny w Canopy Desktop na macOS i Windows. [Dostępność wydań](release.md)

1. Dla wybranego przykładu zapisz oba pliki (`canopy.plugin.json` i `plugin.js`) w osobnym katalogu. Kod JS jest gotowy do użycia.
2. Spakuj pliki tak, aby `canopy.plugin.json` i `plugin.js` znalazły się w katalogu głównym ZIP-a. W **Settings → Plugins** kliknij **Add plugin** i wybierz **ZIP file**. Dodaj paczkę, sprawdź deklaracje w kroku przeglądu i wybierz **Activate plugin**. Te same pliki możesz umieścić w głównym katalogu publicznego repozytorium i wybrać **Git repository**. [Pakowanie ZIP-a](plugins.md#pierwszy-plugin) · [Import z Git](plugins.md#instalacja-i-aktualizacje-z-git)
3. Wykonaj kroki pod kodem. Testuj po jednej paczce, wyłączając poprzednią w **Settings → Plugins**. Profil obsługuje maksymalnie cztery aktywne paczki.

[Kontrakt manifestu i widoków](plugins-api.md) · [Punkty komponentów i ich modele](plugins-api.md#punkty-komponentów) · [Warstwy i widget](plugins-surfaces.md)

## Własny wiersz wątku i dodatek pod kompozytorem

`canopy.plugin.json`

```json
{
  "id": "example.thread-cues",
  "name": "Thread cues",
  "version": "1.0.0",
  "apiVersion": 1,
  "entry": "plugin.js",
  "contributions": {
    "components": [
      { "target": "threads.listRow", "mode": "replace", "render": "threadRow" },
      { "target": "threads.composerBody", "mode": "decorate", "render": "composerNote" }
    ]
  }
}
```

`plugin.js`

```js
exports.threadRow = function ({ model }) {
  const title = model.title
    .replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu, " ")
    .trim()
    .slice(0, 120)
    .replace(/[\uD800-\uDBFF]$/u, "");

  return {
    type: "Button",
    label: title || "Open thread",
    variant: model.current ? "secondary" : "ghost",
    action: "thread.open",
  };
};

exports.composerNote = function ({ model }) {
  return {
    type: "Text",
    text: model.running ? "A turn is running in this thread." : "No turn is running in this thread.",
    tone: "muted",
  };
};
```

1. Otwórz listę wątków w pasku bocznym. Każdy podmieniony wiersz jest przyciskiem z tytułem wątku. Kliknij inny wiersz. `thread.open` otwiera wątek przypisany przez Canopy do tego wiersza.
2. W otwartym wątku sprawdź komunikat pod wbudowanym edytorem i zacznij pisać. `threads.composerBody` przyjmuje dodatki obok edytora. `decorate` montuje ten widok za edytorem, a wysyłanie wiadomości obsługuje wbudowany kompozytor.

## Panel polecenia z formularzem i ustawieniami

`canopy.plugin.json`

```json
{
  "id": "example.greeting-preview",
  "name": "Greeting preview",
  "version": "1.0.0",
  "apiVersion": 1,
  "entry": "plugin.js",
  "contributions": {
    "commands": [
      { "id": "preview", "title": "Preview greeting", "run": "openPreview" }
    ],
    "settings": {
      "fields": [
        { "id": "name", "type": "text", "label": "Default name", "default": "Canopy" },
        { "id": "enthusiastic", "type": "toggle", "label": "Use an exclamation mark", "default": false },
        {
          "id": "greeting",
          "type": "select",
          "label": "Salutation",
          "default": "Hello",
          "options": [
            { "value": "Hello", "label": "Hello" },
            { "value": "Welcome", "label": "Welcome" }
          ]
        }
      ]
    }
  }
}
```

`plugin.js`

```js
let name = "";
let enthusiastic = false;
let greeting = "Hello";

function render() {
  const punctuation = enthusiastic ? "!" : ".";

  return {
    type: "Stack",
    gap: "md",
    children: [
      { type: "Input", label: "Name", value: name, action: "changeName" },
      { type: "Toggle", label: "Use an exclamation mark", checked: enthusiastic, action: "changeTone" },
      { type: "Button", label: "Reset preview", action: "openPreview", variant: "secondary" },
      { type: "Text", text: `${greeting}, ${name.trim() || "friend"}${punctuation}` },
    ],
  };
}

exports.openPreview = function ({ model }) {
  name = model.settings.name;
  enthusiastic = model.settings.enthusiastic;
  greeting = model.settings.greeting;
  return render();
};

exports.changeName = function ({ event }) {
  name = event.value.replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu, " ");
  return render();
};

exports.changeTone = function ({ event }) {
  enthusiastic = event.value;
  return render();
};
```

1. Otwórz paletę przez `⌘K` na macOS albo `Ctrl+K` na pozostałych systemach. Wyszukaj **Preview greeting**. Polecenie domyślnie otwiera panel. Podgląd zaczyna się od `Hello, Canopy.`.
2. Zmień **Name** i wyjdź z pola, np. klawiszem `Tab`. Przełącz **Use an exclamation mark**. Obie kontrolki przekazują `event.value` do własnego eksportu JS, który zwraca cały widok. **Reset preview** ponownie odczytuje bieżące `model.settings`.
3. Zamknij panel. W **Settings → Plugin settings → Greeting preview** wpisz `Ada` w **Default name** i wybierz **Welcome** w **Salutation**. Uruchom polecenie ponownie. Podgląd pokaże `Welcome, Ada.`. Canopy zapamiętuje wartości z ustawień. Wartości wpisywane w samym podglądzie obowiązują do resetu lub ponownego otwarcia panelu.
4. Aby wypróbować ten sam widok jako stronę, dopisz `"presentation": "page"` do wpisu `preview` w `contributions.commands`. Zbuduj nowy ZIP z tym samym `plugin.js`, zaimportuj i zatwierdź paczkę. Polecenie **Preview greeting** otworzy `/plugins/example.greeting-preview/preview`. Nowa paczka zacznie od własnych ustawień domyślnych.

## Pasywna dekoracja okna i paska bocznego

`canopy.plugin.json`

```json
{
  "id": "example.corner-tint",
  "name": "Corner tint",
  "version": "1.0.0",
  "apiVersion": 1,
  "entry": "plugin.js",
  "contributions": {
    "layers": [
      { "id": "corner", "target": "app.window", "position": "aboveContent", "render": "corner" },
      { "id": "edge", "target": "navigation.sidebar", "position": "aboveContent", "render": "sidebarEdge" }
    ]
  }
}
```

`plugin.js`

```js
function canvas(item) {
  return { type: "Canvas", scene: { items: [item] } };
}

exports.corner = function ({ model }) {
  return canvas({
    type: "circle",
    x: 1,
    y: 0,
    radius: Math.min(96 / Math.min(model.width, model.height), 0.4),
    color: model.colorScheme === "dark" ? "#60A5FA30" : "#2563EB22",
  });
};

exports.sidebarEdge = function ({ model }) {
  const width = Math.min(3 / model.width, 1);

  return canvas({
    type: "rect",
    x: 1 - width,
    y: 0,
    width,
    height: 1,
    color: model.colorScheme === "dark" ? "#60A5FA80" : "#2563EB66",
  });
};
```

1. Zamknij ustawienia. W prawym górnym rogu okna pojawi się półprzezroczysty fragment koła, a przy prawej krawędzi otwartego paska bocznego pojawi się linia. Przełącz jasny i ciemny motyw oraz otwórz inną stronę Canopy.
2. Zmniejsz szerokość okna i otwórz szufladę nawigacji. `width` i `height` opisują obszar danej warstwy w pikselach CSS. `x` i `y` skalują się względem szerokości i wysokości, a `radius` względem krótszego boku. Stąd `3 / model.width` daje linię szeroką na 3 piksele, jeśli obszar jest dostatecznie szeroki.
3. Kliknij i przewiń zawartość pod obydwoma efektami. Domyślne `input` to `passthrough`. Canopy ukrywa pasywne warstwy w trybie wymuszonych kolorów.

## Światło pod wskaźnikiem po potwierdzeniu

`canopy.plugin.json`

```json
{
  "id": "example.pointer-light",
  "name": "Pointer light",
  "version": "1.0.0",
  "apiVersion": 1,
  "entry": "plugin.js",
  "contributions": {
    "commands": [
      { "id": "start", "title": "Start pointer light", "run": "start", "activateLayer": "light", "shortcut": "P P" }
    ],
    "layers": [
      { "id": "light", "target": "app.window", "position": "aboveContent", "input": "interactive", "render": "light" }
    ]
  }
}
```

`plugin.js`

```js
exports.start = function () {};

exports.light = function ({ model, event }) {
  const scene = { items: [] };

  if (event.type === "move" || event.type === "click") {
    const clicked = event.type === "click";
    const shorterEdge = Math.min(model.width, model.height);

    scene.items.push({
      type: "circle",
      x: event.x,
      y: event.y,
      radius: Math.min((clicked ? 32 : 12) / shorterEdge, 0.25),
      color: clicked ? "success" : "accent",
      ...(clicked && !model.reducedMotion && {
        animation: { dx: 0, dy: 0, duration: 550, opacity: 0 },
      }),
    });
  }

  return { type: "Canvas", scene };
};
```

1. Uruchom **Start pointer light** z palety poleceń lub naciśnij fizyczny klawisz `P` dwa razy bez modyfikatorów w odstępie najwyżej 600 ms, gdy fokus jest poza polem edycji i dialogiem. `shortcut` możesz pominąć, aby uruchamiać polecenie z palety.
2. W **Start interactive plugin?** wybierz **Start**. Host prosi o zgodę za każdym razem. `activateLayer` wskazuje zadeklarowaną warstwę nad treścią `app.window`. Eksport `start` jest wywoływany po potwierdzeniu, a dla tego przykładu wystarcza pusta funkcja.
3. Porusz wskaźnikiem. Małe koło podąża za nim, a kliknięcie rysuje większe. `event.x` i `event.y` mają zakres od 0 do 1 w obrębie okna. Przy ograniczonym ruchu efekt kliknięcia jest statyczny do następnego zdarzenia. W tym trybie warstwa odbiera kliknięcia w obszarze okna.
4. Naciśnij `Escape` lub kliknij **Stop** na pasku Canopy. Zmiana strony, ukrycie karty lub utrata fokusu również kończą sesję.

### Opcjonalny dźwięk kliknięcia

1. Zapisz krótki plik w `sounds/tap.wav`. Użyj prostego RIFF/WAVE PCM z 16-bajtowym blokiem `fmt `, po którym jest `data`, np. mono 16-bit, 16 000 Hz i długość poniżej sekundy.
2. W `canopy.plugin.json` dodaj na głównym poziomie `"assets": { "tap": "sounds/tap.wav" }`. W `plugin.js` przed `scene.items.push(...)` dodaj `if (clicked) scene.audio = "tap";`. Scena wskazuje klucz `tap`, a manifest przypisuje mu ścieżkę w paczce.
3. Dołącz do nowego ZIP-a trzy pliki z zachowaniem ścieżki `sounds/tap.wav`. Importuj i zatwierdź paczkę ponownie. Uruchom efekt i kliknij w warstwę. Host odtwarza dźwięk przy aktywnym, niewyciszonym kliknięciu. **Mute** na pasku Canopy wycisza dźwięk podczas zabawy.

## Maskotka pokazująca stan pracy

`canopy.plugin.json`

```json
{
  "id": "example.work-mascot",
  "name": "Work mascot",
  "version": "1.0.0",
  "apiVersion": 1,
  "entry": "plugin.js",
  "contributions": {
    "layers": [
      {
        "id": "mascot",
        "target": "app.window",
        "position": "aboveContent",
        "input": "passthrough",
        "events": ["activity.changed"],
        "render": "mascot"
      }
    ],
    "desktopWidget": { "render": "mascot", "events": ["activity.changed"] }
  }
}
```

`plugin.js`

```js
const colors = {
  idle: "#475569",
  working: "#2563EB",
  approval: "#92400E",
  answer: "#6D28D9",
  completed: "#047857",
  failed: "#BE123C",
};

exports.mascot = function ({ model, event }) {
  const state = event.type === "activity.changed" ? event.state : model.activity;
  const { width, height } = model;
  const edge = Math.min(width, height);
  const radius = Math.min(18, edge / 4);
  const margin = Math.min(20, edge / 8);
  const widget = model.target === "desktop.widget";
  const x = widget ? 0.5 : 1 - (radius + margin) / width;
  const y = widget ? 0.5 : 1 - (radius + margin) / height;
  const eyeOffset = (radius * 0.35) / width;
  const eyeHeight = y - (radius * 0.15) / height;
  const eyeRadius = (radius * 0.13) / edge;

  return {
    type: "Canvas",
    scene: {
      items: [
        { type: "circle", x, y, radius: radius / edge, color: colors[state] ?? colors.idle },
        { type: "circle", x: x - eyeOffset, y: eyeHeight, radius: eyeRadius, color: "#FFFFFF" },
        { type: "circle", x: x + eyeOffset, y: eyeHeight, radius: eyeRadius, color: "#FFFFFF" },
      ],
    },
  };
};
```

1. Zamknij ustawienia. W prawym dolnym rogu okna pojawi się maskotka. Przy braku aktywności jest szara. Uruchom turę w widocznym wątku lub czacie bota i obserwuj zmianę koloru. `activity.changed` przekazuje stan zbiorczy, a `model.activity` podaje ten stan również podczas przerysowania wynikającego np. ze zmiany rozmiaru.
2. W Canopy Desktop na macOS lub Windows otwórz **Settings → Plugin settings → Work mascot**. W sekcji **Desktop widget** włącz **Show on desktop**. Domyślnie jest wyłączony. Po włączeniu pojawi się w prawym dolnym rogu głównego ekranu, jeśli wcześniej nie zmieniono położenia. Ustaw monitor przez **Display**, a położenie przez **Horizontal position** i **Vertical position**.
3. Zminimalizuj główne okno Canopy i sprawdź, czy widget pozostaje widoczny oraz czy kliknięcie w jego obszar trafia do aplikacji pod nim. Canopy przekazuje temu samemu eksportowi `target: "desktop.widget"` oraz obszar 96 × 96 punktów logicznych. Kod centruje maskotkę w tym obszarze. Wyłącz **Show on desktop**, aby zamknąć widget.
