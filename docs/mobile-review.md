# Przegląd zmian w aplikacji mobilnej

Status (2026-12-06, kod źródłowy). Lista kontrolna przeglądu kodu dla zmian w `apps/mobile`
oraz współdzielonych modułów (`@canopy/client-state`, `@canopy/domain`, `@canopy/syntax`)
wykorzystywanych przez klienta iOS i Android. Obejmuje klasy regresji wydajnościowych,
animacyjnych i platformowych naprawionych m.in. w PR-ach `#1732`–`#1736`, `#1741` i `#1742`.

Powiązane dokumenty: [architektura i funkcje mobile](mobile.md) ·
[pomiar wydajności i profilowanie na urządzeniu](client-performance.md#profilowanie-na-urządzeniu) ·
[przegląd czytelności UI](ui-review.md) ·
[lokalna kontrola](contributing.md#lokalna-kontrola).

---

## Szybki skan diffu — czerwone flagi

Zanim wejdziesz w szczegóły implementacji, przejrzyj diff pod kątem poniższych wzorców.
Każdy z nich powodował w Canopy mierzalny spadek płynności, burzę RPC albo regresję na iOS/Android:

| Co widzisz w diffie | Ryzyko | Czego wymagać w zamian |
| --- | --- | --- |
| Nowe pole stanu wysokiej częstotliwości lub `usePathname()` w providerze korzenia (`_layout.tsx`, `SessionProvider`, `DevicePreferencesProvider`, `UpdatesProvider`) | Przerenderowanie całego drzewa aplikacji przy każdym scrollu, nawigacji lub wpisaniu znaku | Wydzielony ref/subskrypcja bez kontekstu korzenia (np. `DeviceViewPreferences.saveThreadScroll`) lub boczny komponent-obserwator (`CurrentRouteTracker`, `UpdateRouteObserver`) |
| Stan tekstu/kursora kompozytora trzymany w ekranie wątku lub czatu (`ThreadScreen`, `BotChatScreen`) | Przerenderowanie całej listy wiadomości przy każdym naciśnięciu klawisza | Izolacja tekstu i kursora w docku (`ThreadComposerDock`, `BotComposerDock`) lub refach; do ekranu przekazywać tylko zgrubny klucz stanu (`screenStateKey()`) |
| Nowy obiekt/tablica/funkcja inline przekazana do komórki `memo(...)` w `FlatList` | Złamanie memoizacji wszystkich widocznych i zbuforowanych tur przy każdej delcie | Stabilne callbacki (`useCallback`), prymitywne lub zachowujące referencję propsy, odczyt danych osi przez ref-backed lookup (`TimelineLookup`) |
| Strumień RPC bez natychmiastowej odpowiedzi początkowej lub bez filtrowania własnych zmian | Pętla 40-sekundowych timeoutów w bezczynności albo echo własnych zapisów odświeżające całą listę | Natychmiastowy flush nagłówków/stanu początkowego, przekazywanie `device_id`, wykładniczy backoff przy błędzie |
| Zrywanie sesji lub strumieni przy `AppState === "inactive"` albo chwilowym `isInternetReachable === false` | Niepotrzebne restarty strumieni i snapshotów na iOS (Centrum sterowania, Face ID, przełącznik aplikacji) | Zawieszanie dopiero przy przejściu w `background` (`session-lifecycle.ts`) i ochrona przed wahaniami zasięgu przy zdrowej trasie |
| Synchroniczne skanowanie katalogu, `JSON.stringify` całego store’u albo pełne sortowanie `O(N log N)` w handlerze delty/scrolla/klawisza | Blokada wątku JS na Hermesie, gubienie klatek przy pisaniu i przewijaniu | Indeks w pamięci (`NativeImageStorage`, `NativeThreadStorage`), opóźniony zapis asynchroniczny, ścieżka `O(1)` dla dopisywania na koniec (`thread-batch.ts`) |
| `useFrameCallback` wywołujący `measure()` w każdej klatce | Ciągłe obciążenie wątku UI i GPU nawet w spoczynku | Pomiary wyłącznie zdarzeniowe: na layout, zmianę klawiatury albo przejście (`AnchoredSurface`, `ComposerCoverage`) |
| Odczyt `.value` / `.get()` z Reanimated podczas renderu React albo `exiting` i `opacity` z `useAnimatedStyle` na tym samym `Animated.View` | Ostrzeżenia Reanimated w runtime i konflikty animacji na Fabric | Odczyt shared values wyłącznie w workletach/efektach; rozdzielenie węzła `exiting` od węzła `opacity` (`SkeletonPulse`) |
| `useAnimatedReaction` lub `useKeyboardHandler` wywołujący niememoizowaną funkcję lub bez jawnej tablicy zależności | Restart reakcji przy każdym przerenderowaniu Reacta i nadpisanie żywego `UIScrollView.contentOffset` na iOS | `useCallback` dla workletów + jawne stabilne zależności + pomijanie zapisu `contentOffset` przy niezmienionym insecie (`IOSChatScrollView.tsx`, `ios-chat-scroll.ts`) |
| Nowy gest przeciągania napisany na `PanResponder` | Przeciąganie przez wątek JS zamiast UI thread | RNGH (`usePanGesture`) + Reanimated (`useAnimatedScrollHandler`) |
| `ChatBlurTarget` (lub kontener blur na Androidzie) obejmujący kompozytor, pole tekstowe albo arkusz | Unieważnianie całego przejścia blur przy każdym znaku i mrugnięciu kursora | Objęcie blurem wyłącznie przewijanej zawartości rozmowy |
| Nowy `<Stack>` bez jawnego `statusBarStyle` w `screenOptions` | Na iOS `react-native-screens` wraca do `RNSStatusBarStyleAuto` i rysuje czarne ikony na ciemnym tle | Jawny `statusBarStyle: c.dark ? "light" : "dark"` w `screenOptions` każdego stosu |
| Globalny listener natywny bez odpinania, `synchronized` wokół emisji mostka lub synchroniczne `close()` / alokacja bajt-po-bajcie w Kotlinie/Swifcie | Kontencja na wątku UI/JS i narzut GC przy strumieniowaniu | Odpinanie listenera po podpięciu widoku (`CanopyPasteView.kt`), `ReentrantReadWriteLock` (`CanopyPinnedFetchModule.kt`), asynchroniczne zamykanie i bufor `ByteArray` (`CanopyMediaStreamModule.kt`) |

---

## 1. Konteksty korzenia i izolacja renderowania

W React Native koszt nadmiarowego przerenderowania obejmuje nie tylko JS, ale też uzgadnianie drzewa
Fabric i komunikację z widokami natywnymi. Przeglądając zmiany stanu i komponentów, sprawdź:

1. **Provider korzenia musi mieć stabilne `value` i rzadkie aktualizacje.**
   - `SessionProvider`, `DevicePreferencesProvider`, `UpdatesProvider`, `AppearanceProvider`,
     `LayoutProvider` i `OverviewProvider` (w `apps/mobile/src/app/_layout.tsx` oraz `src/state/`)
     memoizują obiekt kontekstu i buforują wyliczony obiekt motywu (`src/ui/theme.ts`).
   - Nie dokładaj do kontekstu korzenia danych zmieniających się przy scrollu, pisaniu ani tykaniu zegara.
     Zapis pozycji przewijania (`threadScroll`) omija stan React w `DevicePreferencesProvider` przez
     cichy, opóźniony zapis `DeviceViewPreferences.saveThreadScroll`.
2. **Obserwacja trasy nigdy nie żyje w providerze korzenia.**
   - Wywołanie `usePathname()` lub `useSegments()` wewnątrz providera owijającego całą aplikację
     przerenderowuje wszystkie ekrany w stosie przy każdej nawigacji.
   - Zamykaj obserwację trasy w liściowych/bocznych komponentach bez dzieci (`CurrentRouteTracker`
     w `src/state/current-route.ts`, `UpdateRouteObserver` w `src/features/updates/state.tsx`).
3. **Pisanie w kompozytorze nie może przerenderowywać osi czasu.**
   - Tekst szkicu, pozycja kursora i zaznaczenie należą do izolowanego docka (`ThreadComposerDock`,
     `BotComposerDock`) oraz refów, nie do ekranu z listą wiadomości (`ThreadScreen`, `BotChatScreen`).
   - Ekran nadrzędny może zależeć wyłącznie od zgrubnego klucza stanu (np. `screenStateKey()`),
     który zmienia się przy przejściu pusty/niepusty lub zmianie trybu, a nie na każdy znak.
4. **Komórki `FlatList` muszą zachowywać działające `memo(...)` podczas streamingu.**
   - W `ThreadTimeline`, `RoomTimeline`, `BotChatFeed` oraz listach paska bocznego (`SidebarThread`,
     `BotListItem`, `RoomListItem`) nie przerywaj memoizacji przez:
     - przekazywanie świeżych obiektów/tablic/funkcji inline do komórek,
     - przekazywanie całej tablicy tur lub mapy stanu bezpośrednio do każdego wiersza.
   - Jeśli akcja w wierszu potrzebuje danych innych elementów osi, użyj stabilnego lookupu opartego o ref
     (`TimelineLookup` w `src/features/threads/timeline-lookup.ts`) i oddziel chrome nad/pod listą
     (`ThreadTimelineChrome`) od samej komórki tury (`TimelineTurn`).
   - Funkcje pochodne filtrujące listy z `Overview` (`useVisibleOverviewThreads`, `ThreadFinishFindings`,
     `RoomHistoryStore`) muszą porównywać wyniki i zachowywać poprzednią referencję, gdy dane wierszy
     się nie zmieniły.
5. **Zamknięte modale, arkusze i kontrolki nie utrzymują subskrypcji ani timerów.**
   - Arkusze i nakładki (`ThreadSheets`, `MarkedOverlay`, `ThreadSearchSheet`) montują właściwą treść
     dopiero po otwarciu.
   - Liczniki czasu (np. `RequestCountdown`) subskrybują zegar wyłącznie wtedy, gdy element jest aktywny
     i widoczny; tyknięcie bez zmiany etykiety nie może przerenderowywać wiersza ani listy.

---

## 2. Sieć, strumienie RPC, cykl życia aplikacji i most natywny

Każde zbędne RPC na telefonie kosztuje energię, otwarcie TLS/HTTP, serializację protobuf i pracę
mostka natywnego. Podczas review sprawdź:

1. **Długowieczne strumienie nie mogą wpadać w pętle timeoutów ani własnych ech.**
   - Nowy lub zmieniany strumień serwerowy (wzór: `WatchComposerDrafts`) musi natychmiast wysłać
     nagłówki lub ramkę stanu początkowego (`include_initial`), aby nie zrywał go timeout bezczynności
     klienta/proxy.
   - Jeśli klient zapisuje dane obserwowane tym samym strumieniem, przekaż identyfikator źródła
     (`device_id`) i pomijaj własne echa oraz powtórzone rewizje bez ponownego wywoływania `List*`.
   - Każda pętla wznawiania strumienia lub pollingu (`usePullRequestWatch`, watchery sesji) wymaga
     wykładniczego backoffu z limitem i zatrzymywania w tle.
2. **Cykl życia iOS `inactive` oraz wahania zasięgu nie restartują sesji.**
   - Na iOS wysunięcie Centrum sterowania, powiadomień, dialog Face ID czy przełącznik aplikacji
     przełącza `AppState` w `inactive`, a po chwili z powrotem w `active`. `session-lifecycle.ts`
     utrzymuje aktywną sesję przez `inactive` i zawiesza strumienie dopiero w `background`.
   - Chwilowe przełączenie `isInternetReachable` na `false`, gdy aktywna trasa działa poprawnie,
     nie może zrywać połączenia i wymuszać pełnego ponownego startu.
3. **Brak burzy zapytań przy starcie, powrocie fokusu i cichych heartbeatach.**
   - Wspólne metadane sesji (`GetClientCapabilities`) dziel przez `QueryCache`; nie dubluj zapytań
     startowych między montażem ekranu a zdarzeniem fokusu (`GetUpdates`, `ListBots`, `GetMemoryHabits`).
   - Odrocz niekrytyczne fallbacki (`GetSettings`), grupuj odczyt katalogu modeli z backoffem per worker,
     a hooki zależne od modułów bramkuj odpowiednią flagą (np. `botsEnabled` dla `finish-findings`).
   - Filtruj zdarzenia niewpływające na widok (np. `computer` zmieniające wyłącznie `lastSeenMs`),
     odraczaj unieważnienia ukrytych kart (np. karta PR w tle) i grupuj/debounce’uj akcje masowe
     (`DismissReadPushes`).
4. **Każde zapytanie wyzwalane przez użytkownika ma `AbortSignal`, a cache ma górny limit.**
   - Wyszukiwanie, podpowiedzi wzmianek, panele plików i paginacja archiwum (`ArchivedThreadsPager`)
     muszą anulować poprzednie żądanie w locie przy zmianie zapytania lub odmontowaniu.
   - Cache metadanych mediów/wideo musi być jawnie ograniczony rozmiarem/liczbą wpisów.
5. **Brak per-request listenerów na moście natywnym.**
   - W `apps/mobile/src/api/pinned-fetch.ts` nie wolno podpinać osobnego listenera natywnego na każde
     aktywne żądanie (skaluje się jak `O(N)` zdarzeń na każdy chunk strumienia).
   - Nowe zdarzenia z modułu natywnego rozdzielaj przez jeden współdzielony dispatcher mapowany
     po identyfikatorze (`PinnedEventDispatcher`) i ograniczaj częstotliwość zapisów pomocniczych
     (np. księgowanie sukcesu trasy co 1 s).

---

## 3. Synchroniczne I/O dyskowe, serializacja i parsowanie na wątku JS

Na Hermesie synchroniczne wywołania JSI i ciężkie alokacje blokują bezpośrednio responsywność dotyku
i klatki animacji. Sprawdź w diffie:

1. **Zero synchronicznych skanów katalogu na gorącej ścieżce.**
   - Moduły cache (`NativeImageStorage` w `src/storage/image-cache-native.ts`, `NativeThreadStorage`
     w `src/storage/thread-cache-native.ts`) utrzymują indeks plików w pamięci — nie wywołuj listowania
     katalogu ani synchronicznego `stat`/`read` przy każdym odczycie elementu podczas scrollowania.
   - Aktualizacje LRU (`touch`) grupuj z opóźnieniem; przy większych paczkach stosuj uzgadnianie zbiorcze
     (`reconcileMany` w `archived-cache.ts`).
   - Cache metadanych list (`PersistentBotCache` w `bot-cache.ts`) nie może utrwalać ciężkich treści
     wiadomości obok indeksu listy.
   - Przygotowanie niezależnych cache’y przy zimnym starcie uruchamiaj równolegle, nie szeregowo.
2. **Odroczona, asynchroniczna serializacja bez kosztów `O(N²)` i zbędnych buforów.**
   - Zapis stanu na dysk (`workspace/store.ts`, `visual-state`, szkice) wykonuj asynchronicznie z debounce,
     a samo `JSON.stringify` odraczaj do momentu faktycznego zapisu (`flush`), nie na każdy znak.
   - Nie serializuj ponownie wszystkich poprzednich wpisów przy dopisaniu jednego elementu.
   - Nie koduj całego protobufa wyłącznie po to, aby policzyć jego rozmiar bajtowy (`highlight-cache`).
3. **Ścieżka gorąca delt pozostaje `O(1)` dla typowego dopisywania.**
   - Zmiany w `packages/domain/src/thread-batch.ts` i `packages/domain/src/items.ts` muszą zachowywać
     szybką ścieżkę dopisywania na koniec i płytką kopię tablicy zamiast pełnego sortowania `O(N log N)`
     przy każdej delcie streamingu.
4. **Parsowanie Markdown, podświetlanie składni i leniwe rozwijanie.**
   - Długie strumieniowane odpowiedzi parsuj przyrostowo z prefiksowym cache LRU (`Markdown.tsx`,
     `Blocks.tsx`), nie tokenizując całej wiadomości od zera przy każdym chunku.
   - Zwinięte narzędzia, diffy i długie wyjścia nie mogą budować drzewa komponentów przed rozwinięciem:
     przekazuj leniwy `renderBody` w `ItemFrame.tsx` i odmontowuj zwinięte ciało w `TimelineDisclosure.tsx`.
   - Zachowaj wczesne wyjście `isPlainByDefault` w `packages/syntax/src/layout.ts` dla zwykłego tekstu.
   - Duże statyczne dane (wzór: `LicenseList.tsx`) ładuj leniwie dopiero po otwarciu odpowiedniego ekranu,
     żeby nie wydłużać zimnego startu bundla.
5. **Zgodność z Hermesem.**
   - Unikaj metod JS nieobsługiwanych przez Hermesa (np. `Array.prototype.toSorted`, już blokowane przez
     oxlint w `apps/mobile/src/` oraz pakietach współdzielonych z Expo).

---

## 4. Animacje Reanimated, gesty RNGH i wirtualizacja list

1. **Żadnego odpytywania układu co klatkę (`useFrameCallback` + `measure()`).**
   - Pomiary geometrii (`AnchoredSurface.tsx`, `AnchoredMorphSurface.tsx`, `ComposerCoverage.tsx`)
     uruchamiaj wyłącznie w odpowiedzi na zdarzenia: `onLayout`, zmianę wysokości klawiatury,
     animację przejścia albo zmianę rozmiaru treści. W spoczynku licznik pomiarów musi wynosić zero.
2. **Zero ostrzeżeń Reanimated i ścisła kontrola pętli animacji.**
   - Nie odczytuj `.value` ani `.get()` w ciele komponentu podczas renderu Reacta.
   - Nie łącz layoutowej animacji `exiting` z `useAnimatedStyle` modyfikującym `opacity` na tym samym
     `Animated.View` (rozdziel je na kontener zewnętrzny i wewnętrzny, jak w `SkeletonPulse` w `Skeleton.tsx`).
   - Każda ciągła animacja (`LiveText`, `WorkingSpinner`, `AnimatedMascot`) musi:
     - zatrzymywać się poza viewportem (np. przekazanie widoczności rodzica z `WorkFold` do `LiveText`),
     - zatrzymywać się w tle aplikacji,
     - wyłączać ruch przy `prefers-reduced-motion` (w tym szybka, statyczna ścieżka `Skeleton`).
3. **Budżet węzłów w efektach wizualnych i animacjach SVG.**
   - Nie buduj efektów tekstowych ani połysku z dziesiątek nakładających się widoków (w `LiveText.tsx`
     wystarczą 3 współśrodkowe pasma zamiast 24 wycinków).
   - W animowanym SVG (`AnimatedMascot.tsx`) rozdziel stan na osobne `SharedValue` per grupa, pomijaj
     zapisy przy niezmienionej wartości lub zerowym `opacity` i ograniczaj częstotliwość spokojnych
     animacji bezczynności (np. co 100 ms zamiast 60 Hz dla ledwo widocznego oddechu), zachowując
     60 fps wyłącznie dla aktywnych ekspresji.
4. **Gesty przeciągania i przewijania na wątku UI.**
   - Dla gestów ciągłych (przesuwanie arkuszy, swipe do archiwizacji, gesty nakładek) używaj
     React Native Gesture Handler (`usePanGesture`) i `useAnimatedScrollHandler` zamiast JS-owego
     `PanResponder` (`ThreadArchiveSwipe.tsx`, `SheetDragArea.tsx`, `useSheetGesture.ts`, `useOverlaySwipe.ts`).
5. **Zakres żywego rozmycia na Androidzie.**
   - `ChatBlurTarget` (w `ChatScreenFrame.tsx`) obejmuje wyłącznie przewijaną rozmowę, nigdy kompozytora,
     pola `TextInput` ani arkuszy. Objęcie pola edycji unieważnia efekt blur przy każdym wpisaniu znaku
     i mrugnięciu kursora.
6. **Dyscyplina wirtualizacji list.**
   - Twórz `Animated.createAnimatedComponent(...)` na poziomie modułu (jak `AnimatedTimelineList`
     w `TimelineList.tsx`), nigdy wewnątrz komponentu.
   - Nie podawaj fikcyjnego `getItemLayout` dla list o zmiennej wysokości treści (Markdown, foldy).
   - Kontroluj jawne budżety okna (`windowSize`, `maxToRenderPerBatch`, `initialNumToRender`) i nie
     zwiększaj okna do całej listy podczas gestów (np. przeciągania).
   - Ograniczaj częstotliwość odświeżania pomiarów widoczności (`Viewport.refresh` w `src/ui/viewport.tsx`).

---

## 5. Synchronizacja scrolla i kompozytora na iOS

Zmiany w `IOSChatScrollView.tsx`, `ios-chat-scroll.ts`, `ComposerCoverage.tsx`, `TimelineList.tsx`
oraz hookach śledzenia końca listy należą do najbardziej wrażliwych ścieżek na iOS:

1. **Memoizuj worklety i podawaj jawne tablice zależności.**
   - Każdy callback workletowy (`resize`, `move`) używany wewnątrz `useAnimatedReaction` lub
     `useKeyboardHandler` musi być stabilny (`useCallback`), a sam hook musi mieć jawną, stabilną
     tablicę zależności.
   - Bez jawnej tablicy zależności każde przerenderowanie Reacta (np. zmiana `atBottom` w pobliżu
     końca rozmowy) odtwarza reakcję na wątku UI i potrafi wstrzyknąć nieaktualny offset w trakcie
     płynnego rozpędu.
2. **Niezmieniony inset nigdy nie zapisuje `contentOffset`.**
   - Jeśli docelowy inset nie zmienił się względem poprzedniego żądania, nie emituj `contentOffset`
     do Fabric. Nadpisanie żywego `UIScrollView.contentOffset` opóźnioną wartością `y` powoduje widoczne
     cofnięcie listy przy końcu oraz ucina sprężyste odbicie (bounce) UIKit.
   - Śledź ostatni żądany inset (nie tylko ostatni zastosowany), aby nie pominąć zmiany A → B → A
     w obrębie tej samej klatki.
3. **Rozdziel początkowy montaż, czytanie historii i jawne komendy.**
   - Jednorazowy offset początkowy (respektujący `props.contentOffset`) nie może mieszać się z późniejszymi
     komendami przewinięcia; rozdzielaj je monotonicznym identyfikatorem komendy (`ios-chat-scroll.ts`).
   - Podczas czytania historii wzrost insetu oraz jego zmniejszenie nieprzekraczające bieżącej pozycji
     aktualizują wyłącznie `contentInset` (bez zapisu `contentOffset`); przycięcie do `-next` jest
     dozwolone tylko wtedy, gdy zmniejszenie insetu zostawiłoby viewport za nowym minimum.
   - Jeśli jawna komenda wraca na tę samą współrzędną, którą Fabric już wcześniej otrzymał
     (`oldProps.contentOffset == newProps.contentOffset`), diff propsów Fabric może ją pominąć —
     zastosuj zabezpieczony fallback `scrollTo` w kolejnej klatce.
4. **Wydzielaj logikę decyzji do czystych workletów z testami regresji.**
   - Nietrywialną matematykę insetów i komend trzymaj w czystym module workletowym (jak `ios-chat-scroll.ts`,
     `iosChatResizeDecision`, `iosChatCommit`) i pokrywaj testem w `tests/integration/mobile-ios-chat-scroll.test.ts`.
   - Po zmianach w workletach upewnij się, że kompilator Babel dla Expo iOS poprawnie przekształca
     każdą funkcję z dyrektywą `"worklet"`.

---

## 6. Natywny wygląd, pasek stanu i zgodność OTA

1. **Każdy stos `<Stack>` jawnie ustawia `statusBarStyle`.**
   - `react-native-screens` przejmuje na iOS `UIViewController.childViewControllerForStatusBarStyle`
     i deleguje wybór stylu paska stanu do aktywnego `RNSScreen`, omijając sam komponent `<StatusBar>`.
   - Każdy natywny `<Stack>` (`src/app/_layout.tsx`, `src/features/navigation/MainNavigation.tsx`,
     `src/app/settings/_layout.tsx` oraz każdy nowy zagnieżdżony stos) musi przekazywać jawny
     `statusBarStyle: c.dark ? "light" : "dark"` w `screenOptions`.
2. **Bezwarunkowy `<StatusBar>` i bezpieczna synchronizacja `Appearance.setColorScheme` na iOS.**
   - Renderuj `<StatusBar style={statusBarStyle} />` również podczas stanów ładowania (`ListSkeleton`),
     aby `RCTStatusBarAppearance` miał poprawny styl przed otwarciem pierwszego modalu.
   - Na iOS (`Platform.OS === "ios"`) synchronizuj `Appearance.setColorScheme(...)` w `src/state/appearance.tsx`
     wyłącznie na podstawie **wczytanej, zapisanej preferencji użytkownika** (`"dark" | "light" | "unspecified"`),
     nigdy na podstawie `useColorScheme()` ani wyliczonego `dark` (tworzy pętlę zwrotną w trybie systemowym).
     Nie wywołuj tej synchronizacji na Androidzie, gdzie `AppCompatDelegate` potrafi przeładowywać aktywność.
3. **Ochrona natywnego fingerprintu (OTA).**
   - Zanim zmienisz `app.config.ts`, `Info.plist`, pluginy Expo lub kod w `apps/mobile/modules/`, sprawdź,
     czy poprawkę da się zrealizować w czystym JS/TS.
   - Każda zmiana natywna zmienia fingerprint EAS i wymaga nowego buildu binarnego zamiast aktualizacji
     nightly OTA. Przy wątpliwościach porównaj fingerprint zgodnie z
     [instrukcją w `client-performance.md`](client-performance.md#mobile-pomiary-bez-natywnego-runtime).

---

## 7. Moduły natywne Kotlin / Swift

Zmiany w `apps/mobile/modules/*` nie są chronione przez lintery JS/TS i wpływają na każdą klatkę
oraz transfer sieciowy. W review modułów natywnych sprawdź:

1. **Cykl życia globalnych obserwatorów widoków.**
   - Obserwatory globalne takie jak `ViewTreeObserver.OnGlobalLayoutListener` (`CanopyPasteView.kt`)
     muszą zostać odpięte natychmiast po podpięciu docelowego widoku wewnętrznego i ponownie rejestrowane
     wyłącznie po jego odłączeniu (nigdy nie zostawiaj ich aktywnych na cały czas życia ekranu).
2. **Brak wyłącznej blokady na gorącej ścieżce emisji mostka.**
   - Nie używaj jednego bloku `synchronized` wokół współbieżnej emisji zdarzeń strumienia/RPC oraz
     zamykania modułu (`CanopyPinnedFetchModule.kt`). Stosuj `ReentrantReadWriteLock`: współdzielony
     `readLock` dla `emit`/`start`/`probe` oraz wyłączny `writeLock` wyłącznie dla `destroy`/`reset`.
3. **Brak blokowania wątku JS i alokacji bajt-po-bajcie.**
   - Zamykanie lokalnych serwerów, gniazd i strumieni deleguj asynchronicznie poza wątek JS.
   - Nagłówki i dane ze strumieni czytaj w stałym buforze (np. `ByteArray(8192)` w `CanopyMediaStreamModule.kt`),
     nie przez `ArrayList<Byte>` i wycinanie ogona na każdym bajcie.

---

## 8. Procedura weryfikacji podczas przeglądu PR-a

Dobór kontroli zależy od zakresu zmiany ([zasady lokalnej kontroli](contributing.md#lokalna-kontrola));
pełna bramka działa w GitHub CI.

### Kontrole statyczne i testy jednostkowe/integracyjne
- Typowanie i lintery dla zmienionych plików: `cd apps/mobile && bun run typecheck`, `oxlint`
  (zwykły i typed), `eslint` w `apps/mobile` oraz `bun run format -- <pliki>` na edytowanych plikach
  kodu.
- Przy zmianach czystej logiki transportu, scrolla lub gestów uruchom tylko dotknięte testy przez
  `bun run check:tmp ./tests/integration/<plik>.test.ts` (np. `mobile-ios-chat-scroll.test.ts`,
  `mobile-sheet-gesture.test.ts`, `mobile-disclosure-anchor.test.ts`, `thread-scroll.test.ts`,
  `mobile-pinned-*.test.ts`).
- Przy zmianach workletów Reanimated sprawdź kompilację transformera Babel z `babel-preset-expo`.
- Przy zmianach w `packages/domain` / `packages/client-state` / `packages/syntax` rzutujących na
  ścieżkę gorącą można porównać medianę i p95 przez `bun scripts/bench/client-js.ts`.

### Kiedy wymagać sprawdzenia na emulatorze / symulatorze / urządzeniu
Wymagaj weryfikacji w realnym runtime, gdy PR dotyka któregokolwiek z poniższych obszarów:
- konteksty korzenia, oś czasu, kompozytor, wirtualizacja lub blur (`ChatBlurTarget`) — sprawdź
  przynajmniej na jednej platformie (Android `dumpsys gfxinfo` / `adb` albo iOS Simulator / Instruments);
- `IOSChatScrollView`, `ComposerCoverage`, klawiatura iOS, `statusBarStyle` lub cykl życia `AppState` —
  wymaga sprawdzenia bezpośrednio na iOS (symulator lub fizyczny iPhone);
- moduły natywne w `apps/mobile/modules/` — wymaga kompilacji natywnej dla dotkniętej platformy
  (np. `./gradlew assembleDebug` dla Androida lub build Xcode dla iOS) i ręcznej próby zmienionej ścieżki.

### Lista sygnałów do potwierdzenia przy próbie na żywo
- **Logi:** 0 ostrzeżeń Reanimated i 0 błędów `RNSScreenWindowTraits`.
- **Sieć w spoczynku:** brak powtarzanych timeoutów i brak ech po wysłaniu szkicu (60 s bezczynności
  powinno generować minimalny ruch).
- **Płynność:** brak wzrostu janku i p99 przy szybkim przewijaniu listy, przewijaniu długiego wątku,
  pisaniu z otwartą klawiaturą, strumieniowaniu odpowiedzi i bezczynnym ekranie botów.
- **Izolacja tła:** aktualizacje overview w tle nie powodują renderowania klatek wewnątrz otwartego
  bezczynnego wątku.
- **Scroll na iOS:** powrót na koniec wątku i czatu bota bez cofania offsetu i bez ucinania sprężystego
  odbicia (bounce) oraz utrzymanie pozycji przy czytaniu historii podczas zmiany wysokości kompozytora.
- **Pasek stanu:** czytelne białe ikony w trybie ciemnym i czarne w jasnym dla wszystkich kombinacji
  (jasny/ciemny motyw systemu × jasny/ciemny motyw aplikacji), w tym na ekranie ładowania i w stosie
  ustawień.

Wyniki pomiarów oraz informację o tym, czego nie udało się zweryfikować lokalnie (np. fizyczny iPhone
lub druga platforma), zapisuj w opisie PR-a — nigdy nie commituj raportów, logów ani zrzutów pomiarowych
do repozytorium.
