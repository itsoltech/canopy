# Powiadomienia

Aktualizacja (2026-12-26, kod źródłowy). [Autoresearch](#autoresearch) wysyła
jeden alert o zakończeniu badania. Pytania i zgody nadal trafiają do właściciela,
również przez push. Otwieranie badania z powiadomienia wymaga aktualizacji gatewaya
i klienta. Dostępność zależy od [wydania](release.md).

Aktualizacja (2026-12-21, kod źródłowy). Gateway wysyła [push na telefon](#push-na-ios-i-androidzie)
tylko dla tur, w których właściciel wysłał wiadomość do wątku lub bota. Zmiana
wymaga aktualizacji gatewaya. Dostępność zależy od [wydania](release.md).

Aktualizacja (2026-12-20, kod źródłowy). [Sugestie Habits](#sugestie-habits)
obejmują też propozycje zmian w notatkach. Dostępność zależy od [wydania](release.md).

Aktualizacja (2026-12-06, kod źródłowy). Gdy bot uruchamia turę w wątku, jej wynik,
błąd, zatrzymanie, pytania i prośby o zgodę są wyciszone w aplikacji.
Dotyczy to również alertu o karcie zgody widocznej w czacie bota.
Kartę może rozstrzygnąć właściciel lub bot, który uruchomił obserwowaną turę.
Bot dostaje do rozpatrzenia prośbę o jednorazowe uprawnienie, a po zakończeniu tury
otrzymuje zamówiony raport. [Zgody botów](bots.md#stałe-reguły-zgody)
Tura uruchomiona przez użytkownika w tym samym wątku powiadamia na zwykłych zasadach.
Wyciszenie alertów z połączonego komputera wymaga obsługi tej reguły przez jego gateway i klienta.

Aktualizacja (2026-12-02, kod źródłowy). Na macOS i Windows nakładka aktywności ma własną sekcję **Settings → Notch**. [Activity notch](desktop.md#activity-notch)

Aktualizacja (2026-12-02). Toasty w webie i na desktopie zachowują pozycję
względem okna aplikacji po otwarciu lub zamknięciu Settings.

Aktualizacja (2026-11-29): web/desktop pokazuje toasty, postęp pobierania i pływające
banery wersji pod nagłówkiem przy każdej szerokości okna.

Aktualizacja (2026-11-28): web/desktop obsługuje alerty o potwierdzonym
odnowieniu limitu Codexa. Wiersz Groka informuje o braku odczytu, który można
bezpiecznie powiązać z odnowieniem limitu konta.

Aktualizacja (2026-11-27): odczyt wyniku lub rozstrzygnięcie prośby na komputerze
wysyła na telefon cichy push. Telefon usuwa wtedy dostarczone powiadomienie także
w tle, a iOS aktualizuje licznik na ikonie. Wymaga nowego buildu natywnego
i relaya z trasą `/v1/dismiss`.

Aktualizacja (2026-11-25): ustawienia alertów użytkownika w webie, na desktopie
i w aplikacji mobilnej są w Settings → Notifications.

Aktualizacja (2026-11-25): licznik na pasku zadań Windows wyświetla niższe cyfry
o wygładzonych krawędziach i zostawia więcej miejsca między znakami.

Aktualizacja (2026-11-24): krótkie potwierdzenia web/desktop dopasowują szerokość do treści
i pokazują akcję obok komunikatu.

Aktualizacja (2026-11-24): web/desktop ma przełącznik powiadomień o odnowieniu
wyczerpanego limitu Claude, z odczytów bezpośrednich i CLIProxyAPI.

Aktualizacja (2026-11-24): ikona Canopy pokazuje licznik w Docku macOS,
na pasku zadań Windows, w obsługiwanych launcherach Linuksa i na iOS.
Launcher Androida oznacza ikonę zgodnie ze swoimi ustawieniami. Telefon usuwa
także dostarczone powiadomienia o odczytanych wiadomościach botów oraz o
rozstrzygniętych lub wygasłych kartach.

Aktualizacja (2026-11-24): aplikacja iOS i Android usuwa z systemu powiadomienia
o przeczytanych wynikach wątków i zamkniętych prośbach.

Aktualizacja (2026-11-24): nowe sugestie Habits mają powiadomienie w aplikacji
i licznik oczekujących sugestii w ustawieniach. Gdy macOS blokuje powiadomienia,
Canopy wskazuje, gdzie włączyć je w ustawieniach systemu.

Status (2026-11-23): kod iOS/Android obsługuje push z podglądem szyfrowanym od
gatewaya do telefonu. Funkcja wymaga nowego buildu natywnego i konfiguracji relaya.
Lokalny Desktop domyślnie używa relaya Canopy. W webie serwerowym i w obu
trybach Desktopu można wybrać relay Canopy albo skonfigurować własny w Network access.
Relay Canopy obsługuje też automatyczną ponowną atestację i odwołanie poświadczeń.
Alerty w aplikacji pomijają uśpione wątki w web/desktop i mobile. Na iOS i Androidzie
baner powiadomienia można zamknąć przesunięciem w górę.
Web/desktop wysyła powiadomienia tylko z włączonych modułów. Na macOS wybór alertów
systemowych wywołuje natywne pytanie, gdy system nadal czeka na decyzję.
Powiadomienia wątków obejmują
tylko wątki główne i wątki boczne użytkownika. Powiadomienia z opisem mają
osobny nagłówek zdarzenia, nazwę i akcję pod treścią. Opis dotyczy kodu; dostępność
nightly/beta/stable określają [wydania](release.md).

Web i desktop pokazują alerty systemowe o wątkach, badaniach, botach i limitach Claude i Codexa,
gdy otwarte jest okno Canopy. Na telefonie push działa także poza otwartą aplikacją.
Kod: `apps/web/src/lib/features/notifications`, `apps/desktop/src/notifications.ts`,
`apps/gateway/src/store/thread-notice.ts`, `packages/domain/src/notice-preview.ts`.

## Zdarzenia i teksty

| Źródło | Zdarzenie | Tytuł | Treść | Toast w aplikacji |
|---|---|---|---|---|
| Wątek | koniec tury | tytuł wątku (`Untitled thread`) | `Finished · ‹projekt›` + podgląd odpowiedzi | `Thread completed` |
| Wątek | błąd tury | jw. | `Failed · ‹projekt›` + podgląd błędu | `Thread failed` |
| Wątek | tura zatrzymana przez system | jw. | `Stopped · ‹projekt›` + podgląd | `Thread stopped` |
| Wątek | zgoda | jw. | `Needs your approval · ‹projekt›` + powód, opis albo komenda | `Thread needs your approval` |
| Wątek | pytanie lub formularz | jw. | `Needs your answer · ‹projekt›` + pierwsze pytanie | `Thread needs your answer` |
| Autoresearch | koniec badania | `Research completed`, `Research failed` lub `Research stopped` | podgląd pytania badawczego | taki sam jak tytuł |
| Bot | wiadomość do użytkownika | nazwa bota | podgląd wiadomości | `New bot message` |
| Bot | karta zgody | nazwa bota | `Needs your approval` (+ `· From routine “‹rutyna›”`) + akcja z karty | `Bot needs your approval` |
| Bot | pytanie `ask_user` | nazwa bota | `Needs your answer` (+ rutyna) + pytanie | `Bot needs your answer` |

Miejsce wątku to nazwa projektu (bez systemowego No project), a dla wątku połączonego
komputera `‹projekt› on ‹komputer›`. Toast ma akcję `Open thread` albo `Open chat`.
Pod nagłówkiem toastu widnieje tytuł wątku albo nazwa bota, bez cudzysłowu.
W aplikacji oraz w alertach systemowych webu i desktopu wiadomość bota obejmuje
odpowiedź, `message_user` rutyny, przypomnienie i odpowiedź z wymiany bot–bot
skierowaną do użytkownika. Wiadomości między botami i błędy odpowiedzi
nie powiadamiają. Tury zatrzymanej przez użytkownika (`Thread.interrupted_by_user`) też nie.

Kliknięcie otwiera `/threads/<id>` albo `/bots/<id>`. Wątek otwiera się na końcu osi
czasu z odpowiedzią, a oczekujące zgody i pytania są zadokowane nad kompozytorem.
Rozmowa bota otwiera się przy pierwszej nieprzeczytanej wiadomości, a karty są na końcu.

### Autoresearch

Wątki wykonujące badanie (`Thread.autoresearch_id`) nie zgłaszają wyniku, błędu
ani zatrzymania poszczególnych tur. Gateway pomija podgląd wyniku, a desktop
i iOS pomijają go w liczniku. Prośby o zgodę i pytania do właściciela nadal
powiadamiają, zwiększają licznik i prowadzą do odpowiedniego wątku. Ręczne
planowanie (`planner`) zachowuje zwykłe powiadomienia wątku.

Po zapisie końcowego stanu badania gateway wysyła na żywo
`OverviewUpdate.autoresearch_finished`. Web, desktop i aplikacja mobilna
rozpoznają zdarzenie po identyfikatorze badania. Ponowne połączenie ani odczyt
historii nie odtwarzają alertów. Pauza nie kończy badania. Powiadomienie o
zakończeniu otwiera konkretny wynik w `/autoresearch?run=<id>` (`Open run`).
Jeśli użytkownik już ogląda to badanie, aplikacja pomija baner i toast.
W webie i na desktopie obowiązują ustawienia **Thread notifications**,
**In-app notifications** oraz zwykłe zasady fokusu i dźwięku.

## Podglądy i prywatność

`noticePreview` robi z tekstu jedną linię, najwyżej **140 znaków**, ucinaną na słowie.
Usuwa bloki kodu, HTML i znaczniki markdown. Link zostawia tekst, a goły URL tylko host.
Kończy linie kropką i maskuje dane logowania tak jak szczegóły błędów
(`redactCredentials`: Bearer, `key=value` dla kluczy/tokenów/haseł, `sk-…`, `xai-…`).
Błąd tury przechodzi najpierw przez `safeFailureDetail`. Karta zgody bota daje tylko
pierwszą linię (akcję), bez argumentów. Aplikacja nie ma opcji ukrywania treści, a systemy
same ukrywają podgląd zgodnie z ustawieniem ekranu blokady (np. macOS „Show previews”).

Gateway liczy podgląd wątku w `threadSelect` (pola `Thread` 1000–1005) tylko dla wątku
z czymś do pokazania: najnowsze żądanie do człowieka albo nieobejrzana tura. Po
`MarkThreadSeen` podgląd znika, więc overview nie rośnie o stare odpowiedzi. Wątek
z połączonego komputera dostaje pola z gatewaya domu. Starszy dom daje pusty podgląd
i ogólny tekst zdarzenia. `ListBots` niesie `Bot.pending_approval`: najnowszą
oczekującą kartę bez pól i propozycji, tylko właściciela. Offline lustro bierze ją
z zapisanej rozmowy.

## Kiedy powiadamiamy

- **Wątki** idą na żywo z `WatchOverview`. Snapshot, reconnect i `computer_snapshot`
  ustalają stan bazowy. Alarmuje tylko przejście już widocznego wątku: nowe żądanie
  do człowieka (także drugie z kolei) albo nowy wynik tury.
  Powiadamiają wątki główne oraz wątki boczne utworzone przez użytkownika.
  Subagenci (`Thread.spawned_by_agent = true`) nie generują toastów, alertów
  systemowych ani dźwięku — także przy błędzie, zatrzymaniu lub pytaniu skierowanym
  do człowieka. Ich wyniki i oczekujące interakcje pozostają widoczne w wątku rodzica.
  Uśpiony wątek i jego wątki boczne nie pokazują alertów ani toastów i nie odtwarzają
  dźwięku. Wybudzenie nie odtwarza zdarzeń z okresu uśpienia. Zachowany stan odczytu
  i oczekujące interakcje są widoczne po otwarciu wątku. [Usypianie](threads.md#usypianie)
- **Boty** idą ze wspólnej listy botów (odświeżanej co 5 s i po `bots-changed`).
  Pierwsza lista jest bazą. Alarmuje nowa karta (późniejsza niż znana) albo wiadomość
  o wyższym `seq` od bota do użytkownika. Zdarzenia starsze niż 10 min to historia,
  np. po nadrobieniu lustra lub wybudzeniu komputera. Odpowiedź `GetBot` bez ostatniej
  wiadomości nie cofa znanego stanu.
- Wiadomość bota już przeczytana na innym urządzeniu (`unread_count = 0`) nie
  pokazuje alertu. Okno, które ją wyświetla, nadal gra dźwięk.
- **Claude** powiadamia po świeżym odczycie, który potwierdza odnowienie
  wcześniej wyczerpanego okna. Canopy musi widzieć wyczerpanie przed zgłoszonym
  terminem resetu. Po terminie oczekuje późniejszego okna z dostępnym limitem
  albo jawnego zera bez daty dla pustego okna. Start i ponowne połączenie
  ustalają stan bazowy. Odczyty historyczne, sam upływ terminu i brak okna
  nie wywołują alertu. Potwierdzenie przyjęte w ciągu 10 min od terminu wyświetla
  `Claude usage limit reset` i nazwę okna. Kliknięcie systemowego alertu lub
  `Open provider settings` w toaście otwiera Providers.
  Bezpośrednie logowanie otrzymuje dane przy kolejnej obserwacji SDK,
  CLIProxyAPI korzysta również z istniejących okresowych odczytów.
  [Źródła odczytów](provider-accounts.md#limity-planu-i-dodatkowe-użycie)
- **Codex** używa tej samej ścieżki dostawy. Po włączeniu alertów albo po
  ponownym połączeniu Canopy czeka na świeży odczyt wyczerpania przed terminem
  odnowienia. Powiadamia w ciągu 10 min po terminie, gdy odczyt tego samego konta
  i okna pokazuje mniej niż 100% wykorzystania oraz nowy, późniejszy koniec okna.
  Bezpośredni odczyt musi też potwierdzać dostępność zwykłego użycia. W CLIProxyAPI
  pierwszy odczyt danego poświadczenia stanowi bazę, a kolejne pochodzą z odpowiedzi
  upstream z bezwzględnym terminem resetu. Cache, zmiana loginu albo łącza i niepełne odczyty nie potwierdzają
  odnowienia. Każde konto, okno i termin odnowienia mają jeden wspólny klucz
  alertu dla kart lub okien na tym urządzeniu.

## Toasty w aplikacji

W webie i na desktopie `shared/ui/Toaster.svelte` pokazuje krótkie potwierdzenia
i powiadomienia po prawej pod nagłówkiem albo pod paskiem tytułu, z bocznym odstępem
16 px lub wcięciem systemowego safe area. Gdy Settings jest otwarte, toast pozostaje
w tym samym miejscu nad dialogiem, a jego akcje są dostępne. Ekran migracji
pokazuje toasty pod swoim nagłówkiem. Widok wątku zostawia
miejsce na przycisk szczegółów. Po zmianie rozmiaru okna pozycja podąża za układem.
Postęp pobierania i pływające banery wersji pojawiają się w tym samym stosie.
Długa nazwa zajmuje najwyżej trzy wiersze. Gdy dostępny obszar między nagłówkiem
a kompozytorem jest za mały na wszystkie karty, stos można przewinąć.

Potwierdzenie bez opisu dopasowuje szerokość do treści. Ikona statusu (16 px), tekst,
opcjonalna akcja tekstowa i zamknięcie mieszczą się w jednym wierszu przy krótkiej treści.
Dłuższy tekst zawija się, a przy braku miejsca akcja z zamknięciem przechodzą pod tekst. Na telefonie karty mieszczą się między bocznymi wcięciami,
a na desktopie mają maksymalnie 24 rem szerokości.

W powiadomieniu z opisem nagłówek zdarzenia i zamknięcie zajmują pierwszy wiersz, a
opis zawija się pod nim. Akcja ma własny wiersz pod treścią, wyrównany do prawej,
więc nie zwęża tekstu. Karta z opisem ma padding 12 px w obu osiach przy domyślnej skali i ikony statusu 20 px.
Koniec tury pokazuje zielone kółko z haczykiem, błąd — czerwony wykrzyknik,
a pozostałe zdarzenia — niebieską ikonę informacji. Nagłówek zawsze nazywa zdarzenie.
Jasny i ciemny motyw mają własne tło, obrys i kolory ikon.

Toast ma opcjonalną akcję (`Undo`, `Open thread`, `Open run`, `Open chat`) i przycisk
`Dismiss notification`. Nowy zastępuje poprzedni w tym samym miejscu, bez
przesuwania zawartości strony. Potwierdzenie znika po 2 s, z akcją po 6 s;
wybranie akcji albo zamknięcia rozpoczyna wcześniejsze znikanie.
Animacja korzysta ze wspólnych tokenów i respektuje `prefers-reduced-motion`.

Kontener przepuszcza kliknięcia poza kartą. Toast nie ma `data-window-no-drag`,
bo leży poza paskami tytułu i nie powinien zawieszać przeciągania całego okna.

### Sugestie Habits

Gdy pojawi się nowa propozycja nawyku lub zmiany w notatce,
web, desktop i mobile pokazują powiadomienie z akcją `Review suggestions`.
Sam postęp przeglądu nie powoduje powiadomienia.
Akcja otwiera Settings → Memory, w web/desktop bezpośrednio zakładkę Habits. Powiadomienie respektuje `In-app notifications`
i jest pomijane, gdy użytkownik już ogląda Memory. Przy pierwszym odczycie
i po ponownym połączeniu aplikacja odtwarza licznik bieżących sugestii.
Rozstrzygnięcie lub utrata podstawy sugestii zmniejsza licznik.
Zdarzenie pozostaje w aplikacji. [Refleksja](agent-memory.md#refleksja)

## Fokus i dźwięk

Użytkownik „patrzy” na wątek lub rozmowę, gdy okno ma fokus, jest widoczne i pokazuje
tę ścieżkę. Dotyczy to tej karty albo innej karty lub okna tego originu: okno
z fokusem zapisuje swoją ścieżkę w `localStorage` (`canopy:notifications:viewing`,
odświeżane co 5 s, ważne 15 s). Wtedy nie ma alertu ani toastu, ale przy wyborze
**Notifications with sound** gra jeden dźwięk. Opiekun często trzyma wątek otwarty
i patrzy w telefon, więc słyszy koniec tury lub prośbę o zgodę. Osobna opcja nie
jest potrzebna: dźwięk wynika z tego samego wyboru dla wątków albo botów.

Okno z fokusem na innym widoku dostaje toast (gdy **In-app notifications** = On) i alert
systemowy. Dźwięk w przeglądarce wymaga gestu po każdym przeładowaniu (kliknięcie
lub klawisz). Desktop gra dźwięk alertu przez system, a dźwięk bez alertu przez
Web Audio okna.

## Bez duplikatów

Każde zdarzenie ma klucz wspólny dla kart, okien i komputerów, z identyfikatorem bez
kwalifikatora komputera (`~node`). Dla wątku klucz `thread:<id>:<zdarzenie>:<rewizja>`
zawiera numer sekwencji wyniku albo identyfikator prośby. Gdy brakuje tych danych,
klient używa `<last_seq>:<pending>`. Bot używa `bot:<id>:message:<seq>` dla wiadomości
i `bot:<id>:<approval|answer>:<id karty>` dla karty. Badanie ma klucz `autoresearch:<id>`.
Alert Claude używa klucza `claude:<okno>:<poprzedni reset>`, wspólnego dla
odczytów bezpośrednich i z proxy. Równoczesny reset tego samego typu okna daje
jeden alert. Toast i alert systemowy rezerwują klucze osobno, żeby karta w tle
mogła wysłać alert systemowy, gdy karta z fokusem pokazuje toast.

- Pierwsza karta bierze Web Lock `canopy:notice:<klucz>` z `ifAvailable` i trzyma
  go 15 s. To pokrywa niezsynchronizowane odpytywanie botów w innych kartach. Blokady
  koordynuje przeglądarka; `localStorage` synchronizuje się między procesami z opóźnieniem.
- Klucz trafia też do `canopy:notifications:sent` na 30 min, dla kart, które dostaną
  to samo zdarzenie później (przeładowanie, reconnect).
- Toast pokazuje tylko okno z fokusem. Dźwięk przy oglądaniu też bierze klucz, więc
  gra raz.
- Web `Notification` ma `tag` z kluczem, więc system zastępuje powtórkę zamiast dodać drugą.
- Desktop: proces main pamięta klucze 30 min, więc okna o różnych originach i
  przeładowane okno nie pokażą zdarzenia drugi raz.

Ten sam wątek widziany na dwóch komputerach (dom i połączony) może dać alert na każdym
z nich. To osobne urządzenia; na jednym komputerze zdarzenie pokazuje się raz.

## Licznik na ikonie

Desktop i iOS liczą po jednym na aktywny wątek z nieprzeczytanym wynikiem albo
prośbą do użytkownika, każdą nieprzeczytaną wiadomość bota i po jednej otwartej
karcie na aktywnego bota. Licznik uwzględnia włączone moduły oraz pomija subagentów,
uśpione wątki, tury uruchomione przez bota i tury zatrzymane przez użytkownika. Znika przy zerze.

Desktop uwzględnia połączone komputery z bieżącego widoku. Odczyt wyniku lub wiadomości
i rozstrzygnięcie prośby aktualizują licznik na podstawie stanu z gatewaya,
gdy Canopy ma otwarte okno aplikacji. Licznik działa także przy wyłączonych banerach
i dźwiękach. Pasek zadań Windows wyświetla białe cyfry na czerwonej nakładce
16 × 16 pikseli i pokazuje `99+` dla wartości powyżej 99.

Na iOS licznik wymaga włączonych **System notifications** i zgody **Badges** w
ustawieniach systemu. Obejmuje stan sparowanego gatewaya. Dostarczony push
przekazuje w szyfrowanym podglądzie wartość z chwili wysyłki, także przy zamkniętej
aplikacji. Po powrocie do Canopy licznik synchronizuje się z aktualnym odczytem i
stanem próśb. Aktualizacja z push wymaga nowej wersji natywnego rozszerzenia iOS.

Android wiąże oznaczenie ikony z dostarczonymi powiadomieniami w kanale **Canopy updates**.
Launcher może wyświetlić liczbę albo kropkę. Po zsynchronizowaniu dostarczonego alertu
z odczytem lub odpowiedzią telefon usuwa go, a launcher aktualizuje oznaczenie.

## Desktop

Renderer wywołuje `canopyDesktop.showNotification({ key, title, body, path, sound })`
(IPC `canopy:notification`) wyłącznie z autoryzowanej ramki aplikacji. Main sprawdza
schemat: klucz, tytuł do 200 i treść do 600 znaków. Przyjmuje tylko ścieżkę
`/threads/<id>`, `/bots/<id>`, `/autoresearch?run=<uuid>` lub `/settings/providers`. Pokazuje natywny `Notification` z nazwą aplikacji
(`app.setName`), na Linuksie z ikoną aplikacji, a na macOS z ikoną paczki. Kliknięcie
przywraca i fokusuje okno nadawcy, potem wysyła ścieżkę (`canopy:notification-click`),
a renderer nawiguje. Uprawnienie `notifications` w `window-permissions.ts` zostaje
rezerwą dla Notification API strony.

Na macOS proces main odczytuje zgodę i prosi o nią przez `UNUserNotificationCenter`
z paczki bieżącego kanału. Alerty o wątkach, botach, limitach dostawców i aktualizacjach wymagają zgody,
więc zdarzenie w tle nie wywołuje okna systemowego.

## Ustawienia

W webie i na desktopie **Settings → Notifications** zapisuje wybór na urządzeniu
(`localStorage`). Włączone moduły mają osobne pola **Thread notifications** i **Bot notifications**
z wyborem Off, Notifications lub Notifications with sound. Strona zawiera też
**Claude usage limit resets** i **Codex usage limit resets** (domyślnie Off) oraz
**In-app notifications**. **Grok usage limit resets** jest niedostępne bez
wiarygodnego odczytu limitu konta. Natywne iOS i Android nie oferują alertów o odnowieniu limitu.
**Restore device defaults** przywraca domyślne ustawienia alertów na tym urządzeniu.
Ustawienie **Notify agent about pull requests** w Threads → Conversation i w ustawieniach
projektu wysyła do agenta powiązanego wątku informacje o konfliktach i wynikach sprawdzeń.
[Mapa ustawień](settings-map.md)

Alerty o limitach są ciche i respektują zgodę na
powiadomienia systemowe oraz **In-app notifications** dla toastów. Włączenie
alertów o wątkach lub botach wymaga zgody przeglądarki w webie albo systemu na macOS.
Canopy zapisuje nowy wybór po uzyskaniu zgody. Gdy macOS nadal czeka na decyzję,
wybór alertów wywołuje pytanie systemowe. Przy wcześniej zapisanym wyborze można
je wywołać przyciskiem `Enable notifications`. Gdy macOS blokuje alerty, Canopy
wskazuje **System Settings → Notifications → Canopy → Allow notifications** także
przy wyłączonych alertach w Canopy. Po powrocie do okna ponownie sprawdza zgodę.
Każdy wybór obejmuje wszystkie zdarzenia danego modułu. Preferencje „powiedz mi
tylko gdy…” bot trzyma w instrukcjach
([bots.md](bots.md)).

## Push na iOS i Androidzie

**Settings → Notifications → System notifications** jest ustawieniem
sparowanego telefonu, domyślnie wyłączonym. Włączenie prosi o zgodę systemu.
Powiadomienie pokazuje tytuł wątku, wynik badania lub nazwę bota i krótką, oczyszczoną treść.
System decyduje o widoczności podglądu na ekranie blokady. Podczas pracy w Canopy
pozostają alerty w aplikacji. Dotknięcie powiadomienia otwiera rozmowę lub badanie przez
sparowany gateway, jeśli telefon ma do niego trasę.

Gateway sprawdza każdą turę osobno. Wiadomość właściciela rozpoczynająca turę
lub dostarczona w trakcie jej trwania pozwala wysyłać push od tego momentu.
Jeśli wiadomość trafiła do kolejki na następną turę, dotyczy tylko tej następnej.
Sama wcześniejsza rozmowa z wątkiem lub botem nie wystarcza. Przy ręcznym
planowaniu w Autoresearch gateway wiąże wiadomość właściciela z konkretną
turą przez identyfikator żądania w zapisanym planie.

Zasada obejmuje wyniki, błędy, zatrzymania, wiadomości botów, pytania i prośby
o zgodę. Bez wiadomości właściciela w danej turze telefon nie dostaje alertu
o pracy zleconej przez inny wątek lub bota, raporcie subagenta, przypomnieniu
ani wyniku rutyny. W czacie nadal widać te zdarzenia. Licznik nieprzeczytanych
i alerty w aplikacji zachowują własne zasady.

Wyjątkiem są wątki wykonujące badanie. Telefon dostaje pytania i prośby
skierowane do właściciela nawet w turze rozpoczętej automatycznie.
Wyniki tur pozostają wyciszone również po wiadomości właściciela.
Przejście całego badania ze stanu `running` lub `paused` do `completed`,
`failed` albo `stopped` zapisuje w tej samej transakcji jedno zdarzenie
`autoresearch` na aktywną rejestrację telefonu właściciela z włączonym modułem
Threads. Gateway sprawdza właściciela, moduł i dostępność wyniku ponownie
przy wysyłce i otwarciu. Usunięcie badania unieważnia odnośnik, blokuje wysyłkę
z kolejki i uruchamia wycofanie dostarczonych alertów. Samo otwarcie badania
nie zmienia licznika. Starsza aplikacja może odebrać podgląd bez obsługi odnośnika.

Po powrocie do aplikacji i przy zmianach wątków na pierwszym planie telefon
porównuje identyfikatory dostarczonych powiadomień ze stanem odczytu na gatewayu.
Usuwa z ekranu blokady i centrum powiadomień przeczytane wyniki wątków i wiadomości
botów, także odczytane na innym urządzeniu, oraz prośby o zgodę i pytania po
rozstrzygnięciu lub wygaśnięciu.
Nowsze nieprzeczytane wyniki i nadal otwarte prośby pozostają widoczne. Porównanie
wymaga połączenia i obejmuje powiadomienia z ostatniej doby. Bez połączenia telefon
sprawdza je po odzyskaniu trasy.

Żeby powiadomienie znikało także przy aplikacji w tle lub zamkniętej, gateway wysyła
cichy push. Trigger w transakcji
odczytu (`thread_reads`, `bots.last_read_seq`) albo rozstrzygnięcia prośby
(`interaction_requests`, `bot_approvals`) oznacza dostarczone wiersze
`mobile_push_outbox` jako do schowania (`dismiss_at`). Pętla wysyłki push sprawdza co 2 s
częściowy indeks tych oznaczeń. Przed wysyłką ponownie sprawdza stan odczytu.
Wiersz wątku znów oznaczonego jako nieprzeczytany wypada z kolejki. Każdy telefon dostaje jeden push
z listą do 32 identyfikatorów, najwyżej raz na 10 s. Lista zawiera też identyfikatory
schowane w ciągu ostatnich 6 godzin, na wypadek gdyby system pominął wcześniejszy
cichy push. Push nie zawiera tytułu ani treści, tylko losowe identyfikatory powiadomień.
Na iOS dołącza licznik zaszyfrowany kluczem podglądu z etykietą
`canopy-push-badge-v1:<dismissId>`.

Android usuwa powiadomienia w natywnej usłudze FCM także przy zamkniętej aplikacji.
Wiadomość ma zwykły priorytet, więc w trybie Doze może dotrzeć z opóźnieniem.
iOS budzi aplikację w tle (`remote-notification`). Aplikacja usuwa pasujące
powiadomienia i ustawia licznik. System dławi ciche pushe i nie dostarcza ich
aplikacji zamkniętej przez użytkownika w przełączniku aplikacji. Wtedy powiadomienie
zniknie przy następnym otwarciu Canopy. Relay bez trasy `/v1/dismiss` odpowiada 404,
a gateway kończy próbę. Po błędach sieci ponawia do 5 razy co 30 s.

Relay Canopy wydaje poświadczenie automatycznie po weryfikacji aplikacji przez
Apple App Attest lub Google Play Integrity. Użytkownik włącza powiadomienia
na sparowanym telefonie i zatwierdza zgodę systemu. Weryfikacja używa jednorazowego
wyzwania powiązanego z platformą i tokenem Expo uzyskanym przez ten telefon.
Wydane poświadczenie może wysyłać powiadomienia tylko do zweryfikowanego celu.
Gateway zapisuje je zaszyfrowane i odnawia przed wygaśnięciem. Poświadczenie
można odnawiać na okresy do 35 dni przez maksymalnie 90 dni od ostatniej atestacji.
Przed końcem tego okresu aplikacja ponawia atestację automatycznie przy zwykłym
otwarciu Canopy. Dotychczasowe poświadczenie działa do wygaśnięcia także wtedy,
gdy dostawca atestacji jest chwilowo niedostępny. Aplikacja zachowuje wybór
użytkownika i zgody systemu. Przy własnym relayu gateway używa poświadczenia
skonfigurowanego przez operatora.

Push powstaje na sparowanym gatewayu po zakończeniu, błędzie lub systemowym
przerwaniu tury, prośbie o zgodę lub pytaniu z wątku oraz po wiadomości, prośbie
o zgodę lub pytaniu bota. Lokalna transakcja zapisuje identyfikatory zdarzenia
i urządzeń w kolejce. Gateway ponownie sprawdza pochodzenie tury przed wysyłką,
także dla zdarzeń sprzed aktualizacji. Filtry uwzględniają włączone moduły,
archiwum, subagentów, odczytane wyniki i rozstrzygnięte interakcje. Kolejka przeżywa restart.
Wyciszenie wątku wstrzymuje wysyłkę oczekujących alertów z tego wątku i jego
ręcznych wątków bocznych. Zdarzenia z okresu wyciszenia nie trafiają do kolejki.
Lustra połączonych komputerów nie tworzą nowych powiadomień. Próby wysłania
trwają do 5 min, a dostawca może dostarczyć push przez kolejne 10 min.
Identyfikator można odczytać przez dobę i tylko z tego samego parowania.
Przy utracie odpowiedzi dostawcy ponowienie może spowodować powtórne doręczenie.

### Prywatność transportu i podglądu

Telefon tworzy 256-bitowy klucz podglądu dla bieżącego parowania i przekazuje go
gatewayowi po przypiętym TLS wraz z tokenem Expo. Gateway szyfruje oba w bazie
kluczem `CANOPY_SECRETS_KEY`. Podgląd powstaje dopiero przy wysyłce.
Gateway szyfruje go przez AES-256-GCM z losowym nonce i uwierzytelnia razem
z losowym identyfikatorem powiadomienia. Żądanie do relaya używa TLS 1.3
z weryfikacją certyfikatu i osobnego poświadczenia instalacji.
Relay przekazuje zaszyfrowany podgląd do Expo Push Service, który dostarcza go
przez APNs albo FCM. Usługi pośredniczące obsługują dane dostawy, np. token urządzenia,
rozmiar i czas wysyłki. Tytuł i treść są dostępne gatewayowi oraz sparowanemu
telefonowi. Identyfikator rozmowy lub badania pozostaje na gatewayu do chwili
otwarcia powiadomienia przez sparowany telefon.

Odszyfrowanie wykonuje rozszerzenie iOS albo natywna usługa Androida. Jeśli
odszyfrowanie jest niemożliwe, odebrany alert pokazuje „You have a new update.”.
Android po restarcie może wstrzymać doręczenia do pierwszego odblokowania.
Wyłączenie push usuwa klucz podglądu z telefonu i zapisuje wyrejestrowanie do
ponowienia, jeśli gateway jest niedostępny. Wyrejestrowanie i odwołanie parowania
unieważniają rejestrację na gatewayu. Gateway zapisuje również odwołanie
poświadczenia na relayu Canopy i ponawia je po odzyskaniu połączenia, również po
restarcie gatewaya. Wiadomości przyjęte już przez dostawcę mogą jeszcze dotrzeć.
Aplikacja odnawia 30-dniową ważność rejestracji, gdy użytkownik do niej wraca.

[Budowanie aplikacji](mobile.md#powiadomienia-push) · [Uruchomienie relaya](deploy.md#relay-powiadomień-push)

## Weryfikacja

- `packages/domain/src/provider-usage-resets.test.ts`: nowe okno Codexa, brak
  alertu po odczycie z cache, przy zmianie konta lub łącza i po wygaśnięciu
  czasu na potwierdzenie; deduplikacja odczytów i odnowienie pustego okna Claude.

- `tests/integration/thread-reads.test.ts`: podgląd pytania, oczyszczona i zamaskowana
  odpowiedź, `interrupted_by_user`, czyszczenie po `MarkThreadSeen`.
- `tests/integration/bots.test.ts`: `pending_approval` w `ListBots`, pusta lista innego
  właściciela, brak karty po odpowiedzi.
- `apps/gateway/src/push/sqlite-outbox.test.ts` sprawdza źródło wiadomości w turze,
  dostarczenie wiadomości w trakcie pracy, kolejkę sprzed aktualizacji, zgody
  i pytania w badaniu, liczniki, osobny alert o wyniku i jego wycofanie po usunięciu.
- `tests/integration/mobile-push.test.ts`: trwałe zdarzenie wątku, zaszyfrowany podgląd
  i licznik iOS przez HTTPS, weryfikacja powiązania podglądu z identyfikatorem,
  izolacja urządzeń, czyszczenie alertów botów oraz aktywacja relaya z testowym
  weryfikatorem atestacji.
- `tests/integration/mobile-push-dismissal.test.ts`: cichy push po odczycie na
  komputerze, zaszyfrowany licznik iOS, limit 10 s z dołączonymi wcześniejszymi
  identyfikatorami, ponowne oznaczenie jako nieprzeczytane i relay bez trasy.
- `apps/push-relay/src`: testy relaya przez TLS, walidacja przykładów App Attest
  i weryfikacja werdyktów Play Integrity z symulowaną odpowiedzią Google.
- Ręcznie w Chromium: dwie karty, ta sama origin, alerty wątku i bota, oglądanie,
  przeładowanie. Linux: natywny alert przez D-Bus z nazwą i ikoną, kliknięcie.
  Koniec tury wątku głównego i bocznego użytkownika powiadamia; koniec tury,
  błąd, zatrzymanie i pytanie subagenta nie dają toastu, alertu systemowego ani dźwięku.
