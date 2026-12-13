# Tworzenie bota i edycja wyglądu

Status (2026-12-13, kod źródłowy). W webie, Desktopie, na iOS i Androidzie kreator i edycja wyglądu przyjmują obraz referencyjny do generowania kształtu. Podgląd używa tych samych kolorów, oczu i animacji co gotowy awatar.

Status (2026-12-07, kod źródłowy). Maskotki mają kierunkowe światło z góry po lewej i głębszy cień po przeciwnej stronie. W kreatorze i edycji kontur nadal płynnie przechodzi w wybrany kształt. Gdy dostępny jest model dla automatycznego wyboru workera, nowy bot może użyć go bez otwierania ustawień modelu.

Komponenty w `apps/web/src/lib/features/bots/wizard` są prezentacyjne. Integracja z backendem należy do wywołującego. Pickery pochodzą z `features/models` i korzystają z kontekstu powłoki aplikacji (m.in. ulubione modele).

Produkcyjna sekcja `/bots` podłącza `CreateBotWizard` do `CreateBot` przez BFF.
Adapter instancji i modeli jest w `features/bots/live.ts`. Wykonanie tur opisuje
[dokumentacja botów](bots.md). Adapter zachowuje ID modeli i aliasy harnessu (`default`, `opus`…),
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

`BotProviderInstance` przekazuje modele instancji, katalogi poszczególnych workerów i listę dla opcji **Automatic**.
`id` to klucz dostawcy i profilu z opcji modelu, np. `CODEX:native`.
Kreator zwraca go wraz z modelem w szkicu. Device login i proxy są równoprawne.
`modelsByWorker` zawęża katalog po wyborze workera, a `automaticModels` dla opcji Automatic.
Przy tworzeniu `botCreationInstances` uzupełnia katalog o `readyModelsByWorker` i `readyAutomaticModels`. Formularz preferuje model obsługiwany przez wszystkie dostępne lokalne workery danej instancji. Przy rozłącznych katalogach dobiera konkretną parę worker–model. W **Advanced options** można sprawdzić i zmienić ten wybór. Jeśli model jest znany, ale worker jest offline, formularz informuje, że na odpowiedź trzeba poczekać.

Opcjonalne `loading`, `loadError` i `onreload` obsługują ładowanie oraz ponowienie pobrania.
Podczas ładowania i błędu pobrania wybór providerów jest zastąpiony odpowiednim stanem,
a zapis zablokowany również przy Enter. Strona pobiera definicje i katalog modeli przy
otwarciu oraz po zdarzeniu `provider_instances_changed`, zmianie wersji konfiguracji
workera i resynchronizacji strumienia. Dopiero zakończone pobranie może pokazać pustą listę.

`CreateBotDraft`:

```ts
{
  name: string;                  // trim + Unicode NFC
  shape: string;                  // id z mascotShapes albo zweryfikowany kontur z GenerateBotMascot
  color: string;                 // nieprzezroczysty #rrggbb
  providerInstanceId: string;
  workerId: string;              // "" = automatyczny wybór przy pierwszej turze
  model: string;                 // ModelOption.model, także "" = domyślny model
  effort: string | undefined;    // undefined = domyślny effort modelu
  serviceTier?: string | undefined; // prędkość wybrana dla modelu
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

Podczas tworzenia większy podgląd maskotki znajduje się nad polem nazwy. Edycja wyglądu ma mniejszy podgląd przy nazwie. W obu widokach kształty i kolory są widoczne od razu. Opcja własnego koloru otwiera picker HSV/HEX. Siatka kształtów ma pięć kolumn na telefonie i siedem od `sm`. Na telefonie formularz otwiera się w dolnym panelu ze stopką z akcjami.

W webie i Desktopie **Shape** przełącza między **Presets** i **Generate**. **Add reference image** dołącza jeden obraz PNG, JPEG lub WebP do 5 MiB. Formularz pokazuje miniaturę i nazwę pliku oraz pozwala wymienić lub usunąć obraz. **Generate shape** przyjmuje opis, sam obraz albo oba naraz i pokazuje wynik w podglądzie. Można go wygenerować ponownie, wybrać kształt z palety lub zmienić kolor. **Cancel** zatrzymuje oczekiwanie, a zapis używa aktualnego podglądu.

Na iOS i Androidzie **Generate mascot** otwiera osobny podgląd. **Add reference image**
pozwala wybrać jeden obraz ze zdjęć lub plików. Aplikacja sprawdza rozmiar (do 5 MiB)
i format (PNG, JPEG lub WebP) na podstawie zawartości. Przy miniaturze i nazwie pliku
można wymienić lub usunąć obraz. **Generate** używa opisu, obrazu lub obu naraz.
Zmiana opisu lub obrazu czyści poprzedni podgląd. **Use mascot** przenosi wybrany
kształt do formularza. Zmiana trafia do konfiguracji dopiero przy utworzeniu bota
lub zapisie ustawień.

Tworzenie używa dostawcy, instancji, modelu i workera z bieżącego szkicu. Edycja używa zapisanej konfiguracji bota. W webie i Desktopie przed generowaniem trzeba zapisać zmiany modelu lub workera. Niedostępny worker nie blokuje wyboru kształtu z palety. [Wykonanie generowania](bots.md#generowanie-kształtu-maskotki)

`AppearanceFields`, `ChoiceGrid`, `CustomColorPicker` i `MascotPreview` są współdzielone przez tworzenie i edycję. Wspólne gradienty z `packages/ui/src/mascot-glass.ts` rozświetlają górną lewą część maskotki i cieniują dolną prawą. Web, Desktop, wzmianki i Activity Notch rysują refleks i cień wewnątrz konturu SVG. W aplikacjach mobilnych krawędź wykorzystuje gradient kierunkowy, dzięki czemu animowane awatary mogą ją rysować bez filtra bitmapowego.

Po wybraniu innego kształtu kontur maskotki i położenie oczu zmieniają się płynnie. Przy domyślnej prędkości trwa to 400 ms. Kolejny wybór w trakcie animacji rozpoczyna przejście od widocznej sylwetki. W spoczynku maskotka delikatnie się kołysze, oddycha i mruga. Animuje się też miniatura wybranego kształtu. Ograniczenie ruchu lub wyłączenie animacji maskotek daje statyczny podgląd. Oczy są białe lub ciemne zależnie od kontrastu z kolorem maskotki.

Każda siatka radiowa ma jeden tab stop. Lewo/prawo przechodzi po opcjach, góra/dół odpowiada liczbie widocznych kolumn, Home/End przechodzi do krańców. Enter w nazwie, HEX lub siatce zatwierdza formularz; wewnątrz pickerów zachowuje ich własną obsługę. Suwaki HSV obsługują strzałki, Shift+strzałka, PageUp/PageDown, Home/End oraz przeciąganie. Nie ma natywnych `select`, `color`, `range` ani `radio`.

## Weryfikacja i galeria

`/dev/bots` zawiera tworzenie, edycję, przykładowy wynik generowania, scenariusz błędu zapisu, instancję bez modeli i pustą listę providerów. Dane pozostają w pamięci galerii. Trasa jest dostępna wyłącznie w development.

Testy UI nie są utrzymywane w repozytorium (zasada: testy tylko dla integracji gateway↔worker i krytycznej logiki); widok sprawdza się w przeglądarce podczas pracy nad nim.
