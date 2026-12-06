# Plugins. Poradnik dla użytkowników i autorów

Status (2026-12-06, kod źródłowy). Bot może przygotować zleconą propozycję pluginu także w prywatnym zadaniu właściciela w tle. [Plugin na prośbę użytkownika](#plugin-na-prośbę-użytkownika)

Status (2026-12-02, kod źródłowy). Plugins API v1 w Canopy Web i Desktop udostępnia zatwierdzonym pluginom migawki pracy agentów i botów oraz opcjonalny tekst ostatnich odpowiedzi. Widget systemowy jest dostępny w Desktopie na macOS i Windows. Na telefonie karta propozycji odsyła do przeglądu w Web lub Desktop. Dostępność w wydaniach opisuje [proces wydań](release.md).

- [Pierwszy plugin](#pierwszy-plugin) prowadzi od dwóch plików do polecenia w Canopy.
- [Referencja API](plugins-api.md) opisuje manifest, katalog komponentów, modele, akcje, polecenia i typy widoków.
- [Warstwy, Canvas, ustawienia i widgety](plugins-surfaces.md) opisują rysowanie, animację, statyczne zasoby, obsługę wskaźnika i subskrypcję statusu.
- [Migawki pracy agentów i botów](plugins-surfaces.md#migawki-pracy-agentów-i-botów) opisują pola do zasilania statusów, maskotek i wizualizacji oraz zawierają przykład panelu.
- [Kompletne przykłady](plugins-examples.md) zawierają pliki do skopiowania i kroki sprawdzenia efektu.
- [Zlecenie agentowi lub botowi](#plugin-na-prośbę-użytkownika) opisuje prośbę, format propozycji i ścieżkę zatwierdzenia.

## Pierwszy plugin

Utwórz pusty katalog i dodaj plik `canopy.plugin.json`.

```json
{
  "id": "example.hello",
  "name": "Hello Canopy",
  "version": "1.0.0",
  "apiVersion": 1,
  "entry": "plugin.js",
  "contributions": {
    "commands": [
      { "id": "hello", "title": "Say hello", "run": "hello", "presentation": "panel" }
    ]
  }
}
```

Obok zapisz `plugin.js`. Canopy wywoła funkcję o nazwie podanej w `run` i wyrenderuje zwrócony opis.

```js
exports.hello = function () {
  return { type: "Text", text: "Hello from a Canopy plugin." };
};
```

Utwórz ZIP z obu plików na poziomie głównym archiwum. W terminalu z `zip` uruchom polecenie w katalogu zawierającym te pliki.

```sh
zip hello.canopy-plugin.zip canopy.plugin.json plugin.js
```

W PowerShell użyj polecenia.

```powershell
Compress-Archive -Path 'canopy.plugin.json', 'plugin.js' -DestinationPath 'hello.canopy-plugin.zip'
```

1. W **Settings → Plugins** kliknij **Add plugin**. Wybierz **ZIP file** i kliknij **Continue**.
2. Upuść paczkę w polu albo kliknij **Choose ZIP**. Kliknij **Review plugin**.
3. W ostatnim kroku sprawdź nazwę, ID, deklaracje i SHA-256. Kliknij **Activate plugin**.
4. Po zamknięciu ustawień otwórz paletę poleceń. Domyślny skrót to **⌘K** na Macu i **Ctrl+K** na pozostałych systemach. Wyszukaj **Say hello**. Polecenie otworzy panel z tekstem z pliku JS.

Własny projekt może mieć dowolny układ plików roboczych. W ZIP-ie umieść manifest, plik `entry` (jeśli został zadeklarowany) i wszystkie unikalne ścieżki z `assets`. Listę i wielkość liter w ścieżkach dopasuj do manifestu. Archiwum przyjmuje zwykły ZIP z metodą store albo Deflate. [Format plików i limity](plugins-api.md#paczka-i-zasoby)

## Co można zbudować

| Cel | Kontrakt |
| --- | --- |
| Podmienić lub uzupełnić fragment aplikacji | `contributions.components` kieruje wynik handlera do konkretnego punktu montowania. Wiersze wątków i projektów mogą użyć standardowej akcji otwarcia. Punkty dodatków przy composerze zachowują natywny edytor. [Katalog komponentów](plugins-api.md#punkty-komponentów) |
| Otworzyć własny ekran lub narzędzie | `contributions.commands` dodaje polecenia do palety, z panelem, osobną stroną lub aktywacją interaktywnej warstwy. `Stack`, `Row`, `Text`, `Button`, `Input`, `Toggle`, `Image` i `Canvas` składają widok z kontrolkami Canopy. [Polecenia](plugins-api.md#polecenia) · [Drzewo widoku](plugins-api.md#drzewo-widoku) |
| Narysować motyw, dekorację lub efekt kursora | `contributions.layers` umieszcza `Canvas` w oknie, obszarze treści albo sidebarze. Scena obsługuje kształty, ścieżki, PNG i animacje. Interaktywna nakładka okna wymaga potwierdzenia użytkownika i może odtworzyć WAV po kliknięciu. [Warstwy](plugins-surfaces.md#warstwy) · [Canvas](plugins-surfaces.md#canvas) |
| Pokazać status pracy, np. jako maskotkę | Warstwa lub widget deklaruje `events: ["activity.changed"]` i używa `model.activity`. Osobne okno systemowe deklaruje `contributions.desktopWidget`. [Status](#zdarzenia-warstwy) · [Widget Desktopu](#widget-desktopu) |
| Dodać ustawienia pluginu | `contributions.settings.fields` opisuje przełączniki, pola tekstowe i listy wyboru. Handler czyta ich wartości z `model.settings`. [Ustawienia pluginu](#ustawienia-pluginu) |

Kod JS działa synchronicznie w izolowanym interpreterze. Jego wejściem jest model i zdarzenie przekazane przez Canopy, a wyjściem jest opis widoku albo sceny. Dostępne operacje hosta wynikają z kontraktu punktu montowania. Dane pluginu w pamięci interpretera mogą zniknąć po ponownym zamontowaniu. Wartości zadeklarowanych ustawień zapisuje Canopy. Szersze pokrycie interfejsu i funkcje współdzielone opisuje [plan rozwoju](plugins-roadmap.md).

## Plugin na prośbę użytkownika

Napisz bezpośrednio do agenta w obsługiwanym prywatnym wątku lub do bota w prywatnym czacie Canopy. Opisz miejsce, efekt, zachowanie po kliknięciu i ustawienia, które użytkownik ma móc zmienić. Jeśli agent ma dostęp do repozytorium z dokumentacją, wskaż mu [referencję API](plugins-api.md), [referencję warstw](plugins-surfaces.md) i [kompletne przykłady](plugins-examples.md).

> Przygotuj plugin Canopy API v1. Dodaj jasny i ciemny wariant dekoracji tła w widoku otwartego wątku. Użyj pasywnej warstwy `app.content` pod treścią i przełącznika `Show decoration` w ustawieniach pluginu. Sprawdź manifest i przygotuj paczkę do przeglądu przez `propose_plugin`.

> Przygotuj maskotkę, która reaguje na `activity.changed`. Chcę wersję jako warstwę okna Canopy oraz widget na macOS i Windows. Dodaj wybór koloru w ustawieniach. Podaj instrukcję włączenia widgetu i przygotuj paczkę do przeglądu.

> Przygotuj maskotkę Canvas, która pokazuje stan agentów i subagentów otwartego wątku. Użyj `activity: { scope: "current", fields: ["tools"] }`. Gdy aktor używa narzędzia `Read`, pokaż książkę. Gdy wykonuje polecenie, pokaż młotek. W pozostałych przypadkach wybierz animację według stanu aktora. Przygotuj paczkę do przeglądu.

> Przygotuj maskotkę, która pokazuje w dymku tekst ostatniej odpowiedzi agenta, subagenta lub bota. Użyj `activity: { scope: "current", fields: ["messageText"] }`. Powiąż dymek z postacią przez ID aktora i pokaż każdą odpowiedź raz według ID wiadomości.

> Przygotuj plugin z własnym poleceniem w palecie i stroną z polem tekstowym oraz przyciskiem. Naciśnięcie przycisku ma zmienić widok strony. Dodaj komplet plików do mojego repozytorium w układzie gotowym do importu z Git.

Gdy narzędzie `propose_plugin` jest dostępne, agent lub bot może opublikować propozycję ZIP w rozmowie. W wątku znajdziesz ją też w **Thread details → Artifacts**. **Review plugin** sprawdza pakiet i otwiera przegląd. **Activate plugin** zatwierdza tę konkretną paczkę w lokalnym profilu klienta. Anulowanie pozostawia pakiet dostępny w **Settings → Plugins**. Jeśli narzędzie jest niedostępne, poproś o manifest, JS i zasoby lub o gotowy ZIP do dodania przez **Add plugin**. [Propozycje w wątkach](agent-bus.md) · [Propozycje botów](bots.md)

Gateway udostępnia narzędzie wątkowi z obsługą tej funkcji na SQLite. W wątku zapis propozycji wymaga wyraźnej prośby w aktywnej turze po bezpośredniej wiadomości właściciela. Bot z włączonym **Files** może wykonać to polecenie w turze z uprawnieniami prywatnego czatu. [Uprawnienia bota w różnych turach](bots.md#uprawnienia-bota-w-różnych-turach) · [Protokół](protocol.md)

### Kontrakt narzędzia `propose_plugin`

| Argument | Zawartość |
| --- | --- |
| `manifest_json` | Tekst JSON pliku `canopy.plugin.json`. Limit manifestu to 64 KiB w UTF-8. Dla paczki z kodem ustaw `entry: "plugin.js"`. |
| `source` | Zawartość samodzielnego pliku `plugin.js`. Dla paczki zawierającej tylko ustawienia pomiń `entry` w manifeście i podaj w tym polu pusty ciąg. |
| `assets` | Opcjonalna lista do 62 obiektów `{path, data_base64}`, po jednym dla każdej unikalnej ścieżki mediów z manifestu. `data_base64` to standardowy Base64 z paddingiem, bez prefiksu Data URL. |

Limit całości argumentów to 256 KiB. Pole kodu i każda wartość Base64 mają dodatkowy limit 100 000 jednostek UTF-16. Propozycja podlega też limitom załączników gatewaya. Dla większych paczek użyj ZIP-a albo repozytorium. Gateway składa archiwum do przeglądu. Funkcje JS uruchamia klient po aktywacji. [Schemat narzędzia](../packages/domain/src/plugin-proposal.ts)

## Instalacja i aktualizacje z Git

Umieść `canopy.plugin.json` w katalogu głównym domyślnej gałęzi publicznego repozytorium GitHub lub GitLab.com. Opublikuj zadeklarowane zasoby i gotowy plik JS, jeśli manifest wskazuje `entry`. Canopy pobiera te pliki z jednego commitu. Budowanie pliku JS należy do autora.

1. W **Settings → Plugins** kliknij **Add plugin**, wybierz **Git repository** i kliknij **Continue**. Wpisz adres HTTPS repozytorium w polu **Repository URL**, np. `https://github.com/owner/repository` albo `https://gitlab.com/group/subgroup/repository`. Możesz wkleić adres kończący się na `.git`. Kliknij **Review plugin**.
2. W ostatnim kroku sprawdź repozytorium, commit, zgłaszane rozszerzenia i SHA-256. **Activate plugin** zatwierdza tę paczkę. **Back** wraca do adresu bez aktywacji.
3. Kliknij **Check for updates** przy paczce z Git, aby sprawdzić domyślną gałąź. Zmiana zawartości otwiera przegląd nowej paczki. Aktywna wersja działa do zatwierdzenia podmiany. Jeśli sprawdzenie starszej paczki prowadzi do już zatwierdzonej wersji, Canopy zachowuje zgodę i kieruje do sprawdzenia aktualizacji z jej pozycji. Commit zmieniający tylko pliki poza paczką zachowuje wcześniejszą zgodę.

Canopy wiąże paczkę z tożsamością repozytorium nadaną przez serwis oraz z identyfikatorem pluginu. Sprawdzanie jest ręczne. Wcześniejszą paczkę możesz ponownie zatwierdzić na liście zainstalowanych. Publiczne repozytorium jest źródłem plików do dystrybucji. Klient przechowuje ZIP, adres i commit lokalnie.

## Cykl życia i rozwiązywanie problemów

- Aktywacja dotyczy SHA-256 paczki, profilu klienta i połączenia z gatewayem. Zmiana paczki wymaga przeglądu także wtedy, gdy `version` pozostało takie samo. Poszczególne paczki zachowują własne ustawienia i zgodę na pokazanie widgetu.
- Jeżeli przy imporcie pojawia się błąd ścieżki, sprawdź położenie `canopy.plugin.json` w katalogu głównym, nazwy plików, dopasowanie `entry` i `assets` oraz limity. Przy imporcie z Git sprawdź, czy potrzebne pliki trafiły na domyślną gałąź.
- Jeżeli przegląd pokazuje nieobsługiwany cel, wybierz dokładne ID z [katalogu komponentów](plugins-api.md#punkty-komponentów) lub [listy warstw](plugins-surfaces.md#warstwy). Jeżeli handler nie renderuje widoku, sprawdź nazwę eksportu, model i typ zwracanego wyniku ze wzorcem w [przykładach](plugins-examples.md).
- Gdy chcesz odzyskać wbudowany interfejs, otwórz bezpośrednio `/settings/plugins?safe=1`. Tryb awaryjny wstrzymuje pluginy w tej karcie do normalnego przeładowania. **Disable all plugins** zapisuje wyłączenie wszystkich paczek. Możesz także użyć **Disable** dla jednej paczki.

### Zdarzenia warstwy

Subskrypcja `activity.changed` podaje bieżący zbiorczy status wątków i botów oraz jego zmiany. Handler warstwy lub widgetu odczytuje status z `event.state` przy tym zdarzeniu i z `model.activity` podczas renderowania. [Pełny kontrakt zdarzenia](plugins-surfaces.md#zdarzenia-warstwy) · [Przykłady](plugins-examples.md)

### Ustawienia pluginu

Aktywny plugin z deklaracją ustawień lub widgetu otrzymuje własną pozycję pod **Settings → Plugin settings**. Canopy renderuje kontrolki i przekazuje aktualne wartości do JS jako `model.settings`. [Typy pól i wartości](plugins-surfaces.md#ustawienia-pluginu)

### Widget Desktopu

Na macOS i Windows użytkownik włącza zadeklarowane okno widgetu przez **Settings → Plugin settings → nazwa pluginu → Desktop widget → Show on desktop**. Może wybrać monitor i ustawić położenie na obu osiach w jego obszarze roboczym. [Model widgetu](plugins-surfaces.md#widget-desktopu) · [Zachowanie okna](desktop.md#widgety-pluginów)
