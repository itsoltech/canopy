# Tworzenie bota i edycja wyglądu

Status (2026-12-02, kod źródłowy). Web i desktop używają `ModelControls` z kompozytora wątku przy tworzeniu bota, w ustawieniach i przy zmianie modelu po błędzie odpowiedzi.

Komponenty w `apps/web/src/lib/features/bots/wizard` są prezentacyjne. Integracja z backendem należy do wywołującego. Pickery pochodzą z `features/models` i korzystają z kontekstu powłoki aplikacji (m.in. ulubione modele).

Produkcyjna sekcja `/bots` podłącza `CreateBotWizard` do `CreateBot` przez BFF.
Adapter instancji i modeli jest w `features/bots/live.ts`; szczegóły runtime'u i API:
[bots.md](bots.md). Adapter zachowuje ID modeli i aliasy harnessu (`default`, `opus`…),
oferuje native i proxy dla Claude, Codex i Groka. Wykonanie tury wymaga workera
z włączoną instancją; bez przypięcia pierwsza tura stosuje regułę domyślnego wyboru.

## API

```svelte
<script lang="ts">
  import CreateBotWizard, {
    type BotProviderInstance,
    type CreateBotDraft,
  } from "#lib/features/bots/wizard/CreateBotWizard.svelte";

  let open = $state(false);
  // Z adaptera backendu: instancje z własnymi ModelOption[] i katalogami workerów.
  let instances: readonly BotProviderInstance[] = [];
  let existingNames: readonly string[] = [];

  async function create(draft: CreateBotDraft): Promise<void> {
    // Zapisz przez API botów. Odrzuć Promise z Error, aby pokazać błąd w dialogu.
  }
</script>

<CreateBotWizard bind:open {instances} {existingNames} oncreate={create} />
```

`BotProviderInstance` ma pola `{ id, models, modelsByWorker?, automaticModels? }`.
`id` to klucz dostawcy i profilu z opcji modelu, np. `CODEX:native`.
Kreator zwraca go wraz z modelem w szkicu. Device login i proxy są równoprawne.
`modelsByWorker` zawęża katalog po wyborze workera, a `automaticModels` dla opcji Automatic.
Picker pokazuje instancje z dostępnymi modelami.

Opcjonalne `loading`, `loadError` i `onreload` obsługują ładowanie oraz ponowienie pobrania.
Podczas ładowania i błędu pobrania wybór providerów jest zastąpiony odpowiednim stanem,
a zapis zablokowany również przy Enter. Strona pobiera definicje i katalog modeli przy
otwarciu oraz po zdarzeniu `provider_instances_changed`, zmianie wersji konfiguracji
workera i resynchronizacji strumienia. Dopiero zakończone pobranie może pokazać pustą listę.

`CreateBotDraft`:

```ts
{
  name: string;                  // trim + Unicode NFC
  shape: MascotShapeId;           // stabilny id z mascotShapes
  color: string;                 // nieprzezroczysty #rrggbb
  providerInstanceId: string;
  workerId: string;              // "" = automatyczny wybór przy pierwszej turze
  model: string;                 // ModelOption.model, także "" = domyślny model
  effort: string | undefined;    // undefined = domyślny effort modelu
}
```

`open` jest bindable; dodatkowy opcjonalny prop `class` trafia do istniejącego `Dialog`. Każde ponowne otwarcie zaczyna nowy szkic. Linki konfiguracji otwierają istniejący overlay ustawień nad nadal zamontowanym kreatorem: zamknięcie ustawień lub Back przywraca nazwę, wygląd, model i effort. To szkic w pamięci bieżącego widoku, nie zapis po przeładowaniu strony. Zapis zamyka dialog dopiero po rozwiązaniu Promise; błąd zachowuje wybory. W trakcie zapisu kontrolki, zamykanie przez Escape, backdrop, uchwyt i przyciski są zablokowane. Wywołujący nadal może jawnie zmienić `open`.

```svelte
<EditBotAppearance
  bind:open={editOpen}
  value={{ name: bot.name, shape: bot.shape, color: bot.color }}
  {existingNames}
  onsave={saveAppearance}
/>
```

`EditBotAppearance.svelte` eksportuje `BotAppearanceDraft` (`{ name, shape, color }`). `onsave` zwraca `Promise<void>` z tym samym zachowaniem busy/błędu. `existingNames` może zawierać bieżącą nazwę tego bota raz; walidacja pomija dokładnie jeden taki wpis. Porównanie nazw ignoruje wielkość liter, brzegowe białe znaki i różnice reprezentacji Unicode. Backend powinien ponownie sprawdzić unikalność przy zapisie.

## Wygląd i interakcje

Picker modelu ma zakładki instancji dostawców, ulubione i wyszukiwanie. Kliknięcie zakładki zmienia widok listy. Wybranie modelu ustawia też jego instancję. Poziom rozumowania i prędkość mają własne kontrolki, gdy model je obsługuje. Wybór „Runs on” zawęża katalog do wybranego workera. Przy pustym katalogu formularz pokazuje link do Settings → Providers i blokuje utworzenie bota.

Podgląd 64 px sąsiaduje z nazwą. Tworzenie ukrywa 14 kształtów, 11 kolorów i picker HSV/HEX za „Customise appearance”; edycja samego wyglądu pokazuje je od razu, bez pól modelu. Niepoprawny kolor przy zatwierdzeniu rozwija sekcję i kieruje fokus do pola HEX. Siatka kształtów ma pięć kolumn na telefonie i siedem od `sm`. Stopka z akcjami pozostaje przy dolnej krawędzi. Telefon używa istniejącego bottom sheet `Dialog`; własne wrappery kontrolują odstępy bez nadpisywania pozycjonowania/paddingu pickerów.

`AppearanceFields`, `ChoiceGrid`, `CustomColorPicker` i `MascotPreview` są współdzielone przez tworzenie i edycję. Sekcje korzystają z kitowego `Disclosure`, jego tokenów ruchu i obsługi reduced motion. `MascotFace` renderuje te same ścieżki SVG w podglądzie i `BotAvatar` (opcjonalny prop `appearance`). Stary hash oraz siedem dotychczasowych kształtów pozostają niezmienione, więc istniejące generowane awatary zachowują tożsamość.

Podgląd używa crossfade ze skalą według przepisu icon swap z `transitions-dev` i istniejących tokenów ruchu. Kolor przechodzi płynnie; wpisanie nazwy powoduje małe podbicie; oczy mrugają co 5,5 s. `prefers-reduced-motion` wyłącza te animacje. Oczy wybierają biały lub ciemny kolor według kontrastu luminancji sRGB, niezależnie od motywu.

Każda siatka radiowa ma jeden tab stop. Lewo/prawo przechodzi po opcjach, góra/dół odpowiada liczbie widocznych kolumn, Home/End przechodzi do krańców. Enter w nazwie, HEX lub siatce zatwierdza formularz; wewnątrz pickerów zachowuje ich własną obsługę. Suwaki HSV obsługują strzałki, Shift+strzałka, PageUp/PageDown, Home/End oraz przeciąganie. Nie ma natywnych `select`, `color`, `range` ani `radio`.

## Weryfikacja i galeria

`/dev/bots` zawiera tworzenie, edycję, scenariusz błędu zapisu, instancję bez modeli i pustą listę providerów. Mocki zapisują dane tylko w pamięci galerii. Trasa jest nadal dostępna wyłącznie w development.

Testy UI nie są utrzymywane w repozytorium (zasada: testy tylko dla integracji gateway↔worker i krytycznej logiki); widok sprawdza się w przeglądarce podczas pracy nad nim.
