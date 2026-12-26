# Tworzenie bota i edycja wyglądu

Status (2026-12-26, kod źródłowy). W webie, Desktopie i [na telefonie](mobile.md#pierwsze-zadanie-i-odkrywanie-funkcji) kreator zaczyna się od
[wyboru roli](#wybór-roli). Właściciel może też rozpocząć od
[jednego lub kilku poleceń z wątku](#bot-na-podstawie-polecenia-z-wątku), zmienić instrukcje
i wybrać przykład pierwszej wiadomości. Dostępność w nightly, beta i stable zależy
od [wydania](release.md).

Status (2026-12-13, kod źródłowy). W webie, Desktopie, na iOS i Androidzie kreator i edycja wyglądu przyjmują obraz referencyjny do generowania kształtu. Podgląd używa tych samych kolorów, oczu i animacji co gotowy awatar.

Status (2026-12-07, kod źródłowy). Maskotki mają kierunkowe światło z góry po lewej i głębszy cień po przeciwnej stronie. W kreatorze i edycji kontur nadal płynnie przechodzi w wybrany kształt. Gdy dostępny jest model dla automatycznego wyboru workera, nowy bot może użyć go bez otwierania ustawień modelu.

Komponenty w `apps/web/src/lib/features/bots/wizard` są prezentacyjne. Integracja z backendem należy do wywołującego. Pickery pochodzą z `features/models` i korzystają z kontekstu powłoki aplikacji (m.in. ulubione modele).

Produkcyjna sekcja `/bots` podłącza `CreateBotWizard` do `CreateBot` przez BFF.
Adapter instancji i modeli jest w `features/bots/live.ts`. Wykonanie tur opisuje
[dokumentacja botów](bots.md). Adapter zachowuje ID modeli i aliasy harnessu (`default`, `opus`…),
oferuje native i proxy dla Claude, Codex i Groka. Wykonanie tury wymaga workera
z włączoną instancją; bez przypięcia pierwsza tura stosuje regułę domyślnego wyboru.

## Wybór roli

**Create bot** i `/bots?create=1` otwierają pytanie **What should your bot do?**
Link z nazwą roli od razu pokazuje jej formularz. Na przykład
`/bots?create=personal` prowadzi z Explore Canopy do ustawień bota do codziennej pracy.

| Parametr `create` | Rola | Przykładowe zadanie |
|---|---|---|
| `personal` | Personal assistant | Plan dnia na podstawie notatek |
| `email` | Email assistant | Szkic odpowiedzi z prośbą o nowy termin dostawy |
| `project` | Project coordinator | Lista działań po spotkaniu |
| `code` | Code reviewer | Przegląd zmian pod kątem brakujących testów |
| `research` | Research assistant | Porównanie tez z dwóch artykułów |
| `custom` | Custom assistant | Własna nazwa i instrukcje od zera |

Każda rola ma edytowalną nazwę, wygląd i pole **Standing instructions**.
Przy gotowych propozycjach kreator dopisuje numer, jeśli nazwę zajmuje już
inny bot, także zarchiwizowany. **Change role** pozwala przejrzeć inne role.
Po powrocie do tej samej roli kreator przywraca wpisaną nazwę, instrukcje,
kształt i kolor. **Custom assistant** zaczyna z pustą nazwą i instrukcjami.

**Create bot** zapisuje bieżącą treść instrukcji w `BotConfiguration.instructions`.
Można ją potem zmienić w **Edit bot → Instructions**. Kreator zachowuje
politykę zgód `safe`. Propozycje kont nie nadają uprawnień. Obowiązują
wcześniejsze decyzje właściciela, także dostęp dla wszystkich botów.
Właściciel może zmienić dostęp przy koncie w [Connectors](connectors.md).

Po zapisie kreator otwiera pustą rozmowę. Parametr `starter` w jej adresie
wskazuje zestaw przykładów i cel odnośnika **Manage access**. Do adresu trafia
tylko identyfikator roli. Wybór przykładu wstawia treść do edytora. Dopiero
właściciel wysyła wiadomość. Przykłady znikają, gdy rozmowa ma wpisy lub
właściciel ma już szkic, załącznik albo cytat.

## Bot na podstawie polecenia z wątku

Pod ukończoną odpowiedzią agenta **Use again → Create a bot** otwiera
**Custom assistant**. Pole **Standing instructions** zawiera tekst polecenia
właściciela. Po zaznaczeniu [Include earlier messages](threads.md#ponowne-użycie-polecenia)
można najpierw przejrzeć i poprawić połączone instrukcje z kilku tur.
Odpowiedzi agenta pozostają w wątku. Przed zapisem
usuń jednorazowe i prywatne szczegóły. Dodaj nazwę i wybierz **Create bot**,
aby zapisać ustawienia. Bot nie wysyła wiadomości po utworzeniu.

Opcja wymaga włączonego modułu Bots i obsługi tworzenia botów przez gateway.
Nadają się do niej samodzielne wiadomości tekstowe bez załączników, cytatów,
wzmianek ani korekt dostarczonych w trakcie tury. Obowiązuje limit 32 000 znaków.
Kreator nie przenosi ustawień agenta ani uprawnień z wątku.

Klient przekazuje polecenie jednokrotnie w pamięci okna w obrębie tego samego
gatewaya. Adres `/bots?create=custom` nie zawiera treści wiadomości. Po zamknięciu
kreatora, ponownym otwarciu linku lub odświeżeniu strony instrukcje są puste.
Szkic wiadomości w wątku pozostaje bez zmian.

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

Opcjonalny `initialStarter` otwiera formularz wybranej roli. `initialInstructions`
wypełnia początkowe instrukcje roli `custom`, a `needsWorker` wskazuje brak workera.
Opcjonalne `loading`, `loadError` i `onreload` obsługują
ładowanie oraz ponowienie pobrania.
Podczas ładowania i błędu pobrania wybór providerów jest zastąpiony odpowiednim stanem,
a zapis zablokowany również przy Enter. Strona pobiera definicje i katalog modeli przy
otwarciu oraz po zdarzeniu `provider_instances_changed`, zmianie wersji konfiguracji
workera i resynchronizacji strumienia. Dopiero zakończone pobranie może pokazać pustą listę.

`CreateBotDraft`:

```ts
{
  name: string;                  // trim + Unicode NFC
  starter: "personal" | "email" | "project" | "code" | "research" | "custom";
  instructions: string;          // do 32 000 znaków, opcjonalna treść
  shape: string;                 // id z mascotShapes albo zweryfikowany kontur z GenerateBotMascot
  color: string;                 // nieprzezroczysty #rrggbb
  providerInstanceId: string;
  workerId: string;              // "" = automatyczny wybór przy pierwszej turze
  model: string;                 // ModelOption.model, także "" = domyślny model
  effort: string | undefined;    // undefined = domyślny effort modelu
  serviceTier?: string | undefined; // prędkość wybrana dla modelu
}
```

`open` obsługuje wiązanie dwukierunkowe, a `class` trafia do `Dialog`. Każde
ponowne otwarcie zaczyna nowy szkic. Linki do ustawień otwierają je nad
kreatorem. Zamknięcie ustawień lub Back przywraca rolę, instrukcje, nazwę,
wygląd i wybór modelu. Szkic jest w pamięci widoku do jego zamknięcia lub
przeładowania. Błąd zapisu zachowuje wybory. W trakcie zapisu kreator blokuje
zmiany i zamykanie, a po udanym zapisie zamyka się sam.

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

Picker modelu ma zakładki instancji dostawców, ulubione i wyszukiwanie. Kliknięcie zakładki zmienia widok listy. Wybranie modelu ustawia też jego instancję. Poziom rozumowania i prędkość mają własne kontrolki, gdy model je obsługuje. Wybór „Runs on” zawęża katalog do wybranego workera. Przy pustym katalogu formularz blokuje utworzenie bota. W zależności od braków prowadzi do dodania workera w **Settings → Workers** albo konfiguracji dostawcy w **Settings → Providers**.

Podgląd maskotki znajduje się przy nazwie. W kreatorze **Edit appearance** rozwija wybór kształtu i koloru. W ustawieniach bota obie palety widać od razu. Opcja własnego koloru otwiera picker HSV/HEX. Siatka kształtów ma pięć kolumn na telefonie i siedem od `sm`. Na telefonie formularz otwiera się w dolnym panelu ze stopką z akcjami.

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
