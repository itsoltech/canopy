# Zakładki wątku i panel Files/Diff/Preview

Status (2026-12-29, kod źródłowy). W webie i Desktopie **Thread details** pokazuje
[odłączenie od wątku źródłowego](threads.md#odłączanie-wątku).
Dostępność zależy od [wydania](release.md).

Status (2026-12-29, kod źródłowy). W webie i Desktopie pliki `*.creative.json`
otwierają [oś czasu Creative](creative.md) w karcie z przełącznikiem **Source**.
**Open timeline in side panel** pokazuje podgląd obok wątku. W obu widokach
można [sterować filmem z klawiatury](creative.md#web-i-desktop), regulować
wysokość osi, zmieniać szerokość nazw i zwijać grupy warstw. Po wybraniu
warstwy można [zmienić napis, styl lub czas sekwencji](creative.md#edycja-warstw)
i zatwierdzić zapis w projekcie oraz ponowny render. W wąskim oknie
panel zajmuje cały ekran. Na [telefonie](mobile.md#oś-czasu-creative) wybierz
**Open timeline** nad treścią zapisanego manifestu. Dostępność zależy od [wydania](release.md).

Status (2026-12-28, kod źródłowy). Web i Desktop montują zawartość zwiniętej karty
Thread details po jej otwarciu. Zmiana szerokości przycisku szczegółów aktualizuje
rezerwę miejsca bezpośrednio na kolumnach rozmowy. Gdy inna zakładka zasłania
rozmowę, klient wstrzymuje uzupełnianie zapasu wierszy i automatyczne
doczytywanie starszej pracy. Nadal odbiera nowe wiadomości i zachowuje
pozycję czytania. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-22, kod źródłowy). Na telefonie [pasek pliku](#pasek-pliku)
zawiera menu **File** i przycisk **Save** dla niezapisanych zmian.
Można [pobrać cały plik i otworzyć dokument na telefonie](#binaria-obrazy-i-duże-pliki),
również gdy plik przekracza 2 MiB.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). W webie i Desktopie [pasek zakładek](#jeden-rząd-nagłówka-i-przepełnienie)
zajmuje mniej miejsca i dopasowuje liczbę kart do długości nazw. Widoki panelu
mają podpisy **Files**, **Diff** i **Preview**. W wąskim oknie wybór widoku mieści
się w menu **Side panel**. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). W trybie Remote Desktop może [wskazać plik
z rozmowy](#pliki-w-wiadomości) na komputerze, na którym działa aplikacja.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). W webie i Desktopie [podsumowanie wątku](#podsumowanie-wątku)
pokazuje samodzielne wątki uruchomione w innych projektach i na innych workerach
oraz wyjaśnia, które trafią do archiwum razem ze źródłem.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). [Podgląd 3MF](#tacki-i-profil-druku-3mf)
pokazuje tacki i zapisane ustawienia druku. W Desktopie **Send to** otwiera projekt
w lokalnym slicerze. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-15, kod źródłowy). W webie i Desktopie **Thread details** pokazuje pod nazwą workera obciążenie CPU, zajętą pamięć RAM i wolne miejsce na dysku z danymi workera. Odczyty widać w rozwiniętej karcie, podglądzie i arkuszu wąskiego widoku. Na pasku bocznym panel **Workers** pozwala porównać maszyny. [Zakres i aktualność pomiarów](diagnostics.md#zasoby-komputera-workera)

Status (2026-12-14, kod źródłowy). W Desktopie można anulować pobieranie
pojedynczego pliku z rozmowy.

Status (2026-12-12, kod źródłowy). W webie i Desktopie `Report a bug` w
[Preview](#panel-filespreview) dodaje oznaczony zrzut do edytowalnego szkicu wątku.

Status (2026-12-12, kod źródłowy). Automatyczne sprawdzenie niezmienionego modelu
zachowuje widok 3D. Po zamknięciu pliku parser FBX zwalnia dane sceny.

Status gałęzi rozwojowej (2026-12-12). W webie i Desktopie [modele 3D](#modele-3d) w formatach STL, OBJ, 3MF, GLB, glTF i FBX można oglądać w karcie pliku, bezpośrednio w rozmowie i w panelu bocznym. Model wraz z plikami towarzyszącymi może zajmować do 100 MiB. Widok CAD mierzy siatkę i porównuje wynik z planem. W scenach można oglądać materiały, szkielet i animacje. W panelu można włączyć śledzenie agenta.

Status gałęzi rozwojowej (2026-12-12). W webie i Desktopie [menu pliku w wiadomości](#pliki-w-wiadomości)
wyświetla akcje bez pustych wierszy, niezależnie od formatowania wiadomości.

Status gałęzi rozwojowej (2026-12-09). Compact obniża pasek zakładek i nagłówek
zadokowanego panelu oraz zmniejsza padding etykiet. [Układ nagłówka](#jeden-rząd-nagłówka-i-przepełnienie)

Status (2026-12-05, kod źródłowy). Na Windows obszar rozmowy i uchwyt zmiany
szerokości podążają za krawędzią panelu Files/Diff/Preview podczas otwierania,
zwijania i przełączania na tryb o innej szerokości. [Ruch](#ruch)

Status (2026-12-05, kod źródłowy). W webie, Desktopie, iOS i Androidzie jawny link
do pliku zaczynający się od `./` otwiera dokładną ścieżkę w katalogu wątku,
również na połączonym komputerze. [Pliki wątku](ui-api.md#pliki-wątku)

Status (2026-12-04, kod źródłowy). Gdy podgląd w karcie `Diff` straci ważność, `Refresh changes` pobiera aktualne zmiany i wraca do wybranego pliku, jeśli nadal jest na liście.

Status (2026-12-04, kod źródłowy). Okno `Review` pokazuje edytowany komentarz obok ponumerowanego fragmentu kodu. Przy wielu komentarzach przełącznik pozwala wybrać jeden z nich, a opcjonalne podsumowanie jest rozwijane.

Status (2026-12-04, kod źródłowy). W karcie `Diff` w webie i desktopie komentarz może objąć zakres linii. Ze szkicu można usunąć komentarz albo odrzucić całe review.

Status (2026-12-04, kod źródłowy). Wiersze karty `Diff` w webie i desktopie mają 1,25 rem wysokości, 1,5 rem poniżej `sm` i 2,5 rem przy obsłudze dotykiem.

Status (2026-12-04, kod źródłowy). W webie i desktopie etykiety zamykanych zakładek mają stały odstęp 0,375 rem od tła przycisku zamykania.

Status (2026-12-02, kod źródłowy). **Review plugin** w rozmowie lub w **Thread details → Artifacts** otwiera przegląd paczki przygotowanej przez agenta. Właściciel może zatwierdzić ją w lokalnym profilu klienta. [Plugins](plugins.md#plugin-na-prośbę-użytkownika)

Status (2026-12-01). Odczyt overview zwraca zapisaną tożsamość Git workspace’u bez oczekiwania na workera. Gateway sprawdza nową ścieżkę przy zapisie workspace’u i okresowo rozsyła wykryte zmiany. [Tożsamość projektu według Git origin](linked-computers.md#tożsamość-projektu-według-git-origin)

Status (2026-11-30). Karta lokalnych zmian Git w web i desktop ma wyraźniejsze
tło dodanych i usuniętych linii w obu motywach, zgodne z paletą w Settings → Diffs,
oraz kolorowanie składni rozpoznanych plików.

Status (2026-11-29). W wąskim widoku wątku na webie i desktopie otwarcie lub zwinięcie mini Preview pod przyciskiem Thread details zachowuje położenie górnego gradientu rozmowy.

Status (2026-11-28). Sekcja **Artifacts** w Thread details na webie i desktopie otwiera opublikowane obrazy, galerie, nagrania i interaktywne karty z całego bieżącego wątku. **Show all** płynnie rozwija listę wraz z polem wyszukiwania, a **Show fewer** zwija ją do trzech pozycji.

Status (2026-11-28). Przy otwieraniu i zamykaniu panelu Files w web i desktopie
animacja Thread details podąża za prawą krawędzią obszaru wątku. Zwijana karta
zaczyna ruch na wysokości, na której była widoczna przed otwarciem Files.
Przy zwiniętych Thread details miejsce na pigułkę zmienia się w tym samym tempie
co szerokość Files. Jeśli kolumna rozmowy mieści się w obu położeniach, tekst
i composer zachowują szerokość i pozycję poziomą przez cały ruch.

Status (2026-11-28). W web i desktop nagłówek terminala zadania w tle ma to samo
tło co aktywna zakładka, również w jasnym motywie.

Status (2026-11-27): rozwijanie i zwijanie Thread details naciśnięciem
to morph pigułki w kartę, jak w zakotwiczonych popoverach. W web i desktop
docelowe szerokości paneli wyznaczają zadokowanie podsumowania od początku
przejścia, bez synchronicznego pomiaru przesuwających się kolumn.
Zadokowane Thread details zachowuje położenie podczas zwijania i rozwijania,
a zamiana karty z pigułką odbywa się kolejno w tym samym rogu.

Aktualizacja (2026-11-25). Automatyczny mini Preview Desktop pokazuje potwierdzone
okno agenta także podczas pracy użytkownika w innej aplikacji. Wyświetla również
zrzuty otrzymane przez agenta bezpośrednio z narzędzia. Mini znika, gdy agent
przechodzi do pracy w terminalu i zakończył wywołania automatyzacji.

Aktualizacja (2026-11-22): ustawienie dostępu do konektora w wątku obejmuje cały projekt.
Aktualizacja (2026-11-24): widok PR i `Rendered` plików Markdown korzystają z Thread width w web/desktop.
Aktualizacja (2026-11-25) — menu kontekstowe PR w podsumowaniu web i desktop pozwala
otworzyć PR na GitHubie, odświeżyć stan i odpiąć PR od wątku.

Status (2026-11-24): **zaimplementowane, układ v3**. Po zmianie worktree wątku
otwarte podsumowanie i Diff w web/desktop od razu pobierają stan nowego checkoutu,
również gdy oba katalogi mają tę samą nazwę gałęzi. Files w web/desktop i mobile
czyści poprzednie drzewo i przepina obserwację zmian. Zamyka czyste karty plików,
a niezapisane szkice zachowuje do skopiowania albo odrzucenia. Po odrzuceniu
i przeładowaniu szkicu odczytuje plik o tej samej ścieżce względnej w nowym katalogu.

Karta pliku w web i desktopie
odtwarza wideo strumieniowo z komputera wątku. Canopy Desktop pokazuje postęp
pobierania plików z rozmowy. Osobne okno Preview zachowuje
ramkę przy powiększaniu podglądu i nie przerywa transmisji po pojedynczym błędzie
odczytu stanu wątku. Poprawka regresji Svelte blokującej interfejs
przy przejściu z Preview na Files; stała górna krawędź osi i gradientu przy zwijaniu
zadokowanego podsumowania; zapis i usunięcie pliku oraz odczyty Git paneli są związane z
sprawdzonymi uchwytami i bezpieczną polityką Git (szczegóły niżej), menu ścieżek w rozmowie
z kopiowaniem pełnej i względnej ścieżki, pobieraniem oraz lokalnym
`Reveal in Finder/Explorer`, zaznaczanie i kopiowanie tekstu w podglądzie źródła
tylko do odczytu w web/desktop, podgląd dostępnych plików spoza workspace tylko do odczytu,
panel Diff z wirtualizowanym przeglądem zmian Git i zwiększonymi limitami odczytu
i lokalnym szkicem review wysyłanym agentowi jako jedna wiadomość oraz wcześniejszym
pobieraniem treści diffu poza ekranem, karta i osobne okno Preview w web/desktop
i różne ikony skali 1:1 oraz dopasowania, kompaktowa typografia zakładek,
zamykanie kart web/desktop środkowym przyciskiem myszy, diagramy Mermaid w trybie
`Rendered`, bezpieczny HTML i lokalne obrazy w Markdown w web/desktop,
cytowanie zaznaczeń z plików, przeciąganie plików do wiadomości
i interaktywny Preview automatyzacji w panelu web/desktop oraz automatyczny mini Preview
pod podsumowaniem wątku, przywracanie minimizacji mini Preview oraz osobnego stanu prawego panelu
po powrocie do wątku bez animacji panelu, kompaktowe pola wymiarów Preview bez +/−
oraz kompaktowy przełącznik automatycznej archiwizacji po merge z ikoną informacji w podsumowaniu,
otwieranie wątku podczas odbudowy strumienia overview, lokalne zmiany Git zapamiętywane przy zmianie wątku i odświeżane w tle
oraz ikonowa akcja Pull obok odświeżania w nagłówku Local changes,
wyrównany nagłówek natywnego mobile z jednolitym tłem chrome safe area,
odstępem nad aktywną kartą i strzałką powrotu, zamykanie kart plików i modułów
bezpośrednio z mobilnej listy Switch tab oraz ręczny pełnoekranowy Preview Browser/Desktop/Device
ze stałą belką zamknięcia i możliwością ukrycia kontrolek
(2026-11-17; stos #640–#648, potem #710, #711, #737, #740, #787 i #823).
Karta pliku na mobile renderuje bieżący szkic Markdown tym samym komponentem co
web/desktop. Podgląd obejmuje bezpieczny HTML, lokalne obrazy, Mermaid i KaTeX
(2026-11-23).
Opis dotyczy kodu; dostępność nightly/beta/stable określają [wydania](release.md).
Przy otwieraniu wątku bez kopii w kliencie BFF czyta bieżący wpis z overview.
Jeśli wpisu jeszcze nie ma lub trwa odbudowa strumienia, BFF wywołuje
`GetThread` z uprawnieniami tego samego właściciela. Nawigacja nie czeka na
snapshot całej listy. Zamknięcie żądania albo zmiana celu gatewaya anuluje ten odczyt.

W web/desktop zakładki dzielą rząd z sygnetem projektu, a **tytuł wątku jest pierwszą,
niezamykalną kartą** (bez osobnego tytułu i etykiety `Thread`, #787). Mobile używa tego samego
tytułu w aktywnej karcie i przełączniku; na telefonie pokazuje aktywną kartę,
a od 600 dp dostępnego nagłówka także kartę rozmowy obok pliku. W tym dokumencie `Thread` oznacza tę pierwszą
kartę rozmowy, niezależnie od jej etykiety. Podsumowanie wątku jest
**osobnym elementem**: pływającą kartą o stałej szerokości w prawym górnym rogu
obszaru wątku, niezależną od prawego panelu. Prawy panel web/desktop łączy
**Files**, **Diff** i **Preview** (Browser/Desktop/Device). Podgląd pliku nadal jest jedną
zastępowalną czystą kartą, utrwalaną przez pierwszą zmianę/Keep tab/dwuklik.
Drzewo pozostaje ograniczone do cwd/worktree wątku; mobilna edycja jest natywna
i bez kolorów podczas pisania (kolory w viewerze i Preview changes).
Link może otworzyć istniejący zwykły plik spoza workspace, jeżeli konto systemowe
workera ma prawo odczytu. Dotyczy to ścieżek bezwzględnych, `~/…` i symlinków.
Takie pliki są tylko do odczytu, bez obserwacji zmian; aktualizuje je `Reload`.
Wyszukiwanie po nazwie nadal przegląda wyłącznie workspace; dokładne ścieżki
z tego samego turnu mogą wskazywać plik zewnętrzny. Odmowa otwarcia w domyślnej
aplikacji przy kliknięciu linku przechodzi do podglądu Canopy.

Cel: czytać i edytować pliki obok kontekstu wątku bez wielokrotnego otwierania modala.
Priorytet: otwarcie wątku, pisanie i streaming nie płacą za nieotwarte moduły.
Zakładki dotyczą **jednego wątku**, nie całej aplikacji ani wielu wątków naraz.
Nie zmieniamy znaczenia workspace'u: nadal jest katalogiem projektu na workerze.

Sekcja **Pull requests** w podsumowaniu web/desktop zawiera **Auto-archive after merge**.
Przełącznik nadpisuje ustawienie tylko dla bieżącego wątku. Do pierwszej ręcznej zmiany
dziedziczy ono wartość projektu lub konta. W podsumowaniu nie ma przycisku resetu.
Jeden zwarty wiersz używa `Switch size="sm"`;
ikona informacji udostępnia opis działania i źródło ustawienia po najechaniu,
fokusie klawiatury lub dotknięciu na ekranie dotykowym. Pole pozostaje dostępne
przed podpięciem pierwszego PR, a w archiwum i przy niedostępnym komputerze jest
nieaktywne. Warunki archiwizacji i ustawienia nadrzędne opisuje [threads.md](threads.md#automatyczna-archiwizacja-po-merge).

Punkty oparcia: [architektura](architecture.md), [UI API](ui-api.md#pliki-wątku),
[protokół plików](protocol.md#folder-i-pliki-wątku), [pull requests](github.md),
[połączone komputery](linked-computers.md), [mobile](mobile.md),
[skala UI](ui-scale.md), [copy](copy.md) i [pomiary](client-performance.md).

## 1. Punkt wyjścia i granice projektu

Akapity tej sekcji do „Zgodności z bieżącym klientem” opisują stan **przed** stosem
#640–#648 i uzasadniają zakres. Modal plików wątku usunięto w #648; obecne zachowanie
opisują §2–§9.

`features/files/FileViewer.svelte` otwierał jeden plik w modalu. Czyta przez
`ReadThreadFile`, edytuje przez `WriteThreadFile`, usuwa przez `DeleteThreadFile`
i otwiera lokalną aplikację przez `OpenThreadFile`. Podświetlanie składni i leniwie
ładowany edytor już istnieją. Odczyt ma limit 2 MiB, a UI pozwala edytować do 400 KiB.
Gateway dopuszcza większy zapis, ale webowy limit body 512 KiB wymaga sprawdzania
również rozmiaru **zakodowanego JSON**, nie tylko bajtów tekstu. Zapis i usunięcie
używają SHA-256 odczytu i działają na jednym otwartym, sprawdzonym pliku, nie na
ponownie rozwiązywanej ścieżce (Linux i macOS: `openat` z `O_NOFOLLOW` od `/`;
Windows: uchwyty `CreateFileW` bez udostępniania usuwania i zmiany nazwy przez
wszystkie katalogi nadrzędne). Przed zapisem worker porównuje hash, tożsamość i wersję
pliku oraz jego miejsce wg systemu operacyjnego. Kotwicą jest kanoniczna ścieżka z pierwszego sprawdzenia
(`realpath` systemu, z dokładnymi nazwami), której worker nie rozwiązuje drugi raz: ta sama
lista korzeni autoryzuje ścieżkę i ogranicza otwarcie, żadna składowa nie może być
dowiązaniem, a nazwa zgłoszona przez system dla otwartego obiektu musi być identyczna
z kotwicą (bez zmiany wielkości liter, więc woluminy rozróżniające wielkość liter nie są mylone
z rodzeństwem; normalizowana jest tylko litera dysku Windows). Usunięcie przenosi wpis do tymczasowego
katalogu obok, kasuje tylko sprawdzony inode i przy rozbieżności przywraca nazwę bez
nadpisywania. Plik z dodatkowymi twardymi dowiązaniami, dowiązanie symboliczne,
katalog i plik specjalny są odrzucane z `FILE_CHANGED`. Zwykła edycja, zapis kilku
plików naraz i skracanie lub wydłużanie treści działają bez zmian; zmiana miejsca pliku
w trakcie zapisu kończy się odświeżeniem, nie zapisem gdzie indziej. Rozstrzyganie gołych nazw, obrazy, wybór niejednoznacznej
ścieżki i routing do domu wątku są już wspólne z mobile.

`ThreadPanel` łączy położenie, connectory, PR, zadania w tle, harmonogramy, metadane
sekretów i drzewo wątków. Na szerokim ekranie dzieli prawą kolumnę z panelem PR;
poniżej `xl` szczegóły i PR otwierają arkusze. Mobile ma szczegóły i osobny ekran PR.
`GetThreadPanel` dostarcza bezpieczne metadane i granty, nie poświadczenia.

Wspólny parser `packages/domain/src/file-references.ts` rozpoznaje `:31` i `:31:4`,
ale usuwa pozycję przed otwarciem; fragment linku także nie dociera do viewera.
Obsługa zakresów i skok do linii są więc nową funkcją. Obecny webowy highlighter
ładuje gramatyki leniwie, ale tokenizuje na głównym wątku; przeniesienie pracy
do osobnego wykonawcy również wymaga zmiany. Mobile obecnie pokazuje kod bez kolorów.

### Zgodność z bieżącym klientem

Projekt zachowuje następujące zachowania przy przenoszeniu istniejących powierzchni:

- Jeden stale dostępny przycisk menu wiersza PR/checka/joba łączy akcje Canopy,
  cytowanie i akcje zewnętrzne, rozdzielone opisanymi grupami (#608). Nie wracają
  osobne menu ani dodatkowy przycisk pojawiający się na hoverze.
- Odświeżanie i luki overview unieważniają świeżość PR, zachowując zawartość,
  zamontowane sekcje, scroll i rozwinięcia (#611). Skeleton służy pierwszemu
  odczytowi, a cofnięcie dostępu nadal czyści prywatne dane. Minimalny panel
  i pełna karta korzystają z tej samej dzierżawy i granic rewizji dostępu.
- Dogrzewanie wątków (#622/#623/#629) pozostaje odrębnym ograniczonym cache
  transkryptu: web/desktop 32 wpisy / 32 MiB, mobile 16 / 24 MiB. Nie pobiera
  drzew, plików, tokenów ani modułów workspace'u. Jeden job naraz, odstępy startów
  2 s web / 5 s mobile i pierwszeństwo nawigacji pozostają bez zmian.
- Sortowanie sidebara Created/Last activity/Custom, pinning, przeciąganie i akcje
  Move zachowują zakres i semantykę (#617/#619/#626). Kolejność kart jest osobna.
  Zestaw recent do warming nadal pochodzi z Last activity niezależnie od trybu
  wyświetlania i pozycji ręcznej; aktywacja karty nie zmienia kolejności wątków.
- Stany Opening/empty/too large/unavailable podglądu używają kompaktowej wielkości
  podpisu pliku, zgodnie z poprawką #634, bez powiększenia przez kontekst dialogu.
  Treść i cele dotykowe nadal respektują skalę UI. Reużywamy poprawione kontrolki
  wyboru; radio nie otrzymuje stanu indeterminate (#637).

Kolejka kontynuacji zadań w tle i skróty załączników/cytatów w jej wierszach
(#630/#633) pozostają w istniejącym przepływie rozmowy. Zakładki nie zmieniają
dyspozycji tur ani projekcji work-fold/feed; ukrycie rozmowy nie gubi kolejki.

Poza zakresem: terminal, language server, uruchamianie kodu, automatyczny zapis,
tworzenie i przenoszenie plików, pełny edytor projektu, synchronizacja niezapisanych
edycji plików między urządzeniami (szkice kompozytora mają osobny mechanizm:
[ui-api.md](ui-api.md#szkice-kompozytora-i-przekazywanie-między-urządzeniami)), replikacja zawartości dysku i przeglądanie całego komputera. Kontrakt rejestracji
modułów jest wewnętrzny, bez ładowania zewnętrznych rozszerzeń.

## 2. Układ v3

Układ v2 (dok podsumowania w prawej kolumnie, pasek ikon modułów, chip z menu
modułów, dwa `+`, pop-out i dwa przyciski zwijania) okazał się zbyt złożony:
podsumowanie zmieniało szerokość razem z panelem, a szerokość i zwinięcie były
zapisywane osobno dla każdego wątku, więc interfejs skakał przy przełączaniu wątków.
Część akcji podsumowania (PR, zadania, connectory) trafiła do modułów, dalej
od ręki. v3 upraszcza układ do dwóch niezależnych elementów: karty podsumowania
i prawego panelu, obecnie z widokami Files, Diff i Preview.

### Jeden rząd nagłówka i przepełnienie

Kolejność: **sygnet/avatar projektu → tytuł wątku jako pierwsza karta → karty plików
i zasobów → menu pozostałych kart → akcje wątku → widoki panelu**. Nie pokazujemy
nazwy projektu, osobnego tytułu w breadcrumbs ani osobnego rzędu zakładek. Sygnet ma
dostępną nazwę projektu i tooltip, karta tytułu pełną nazwę w tooltipie i dostępnej
nazwie; kliknięcie wraca z pliku do rozmowy, a `Switch tab` używa tego samego tytułu.
Karta zachowuje animację generowania tytułu i wskaźnik aktywności. Od `sm` bez
wskaźnika dotykowego nagłówek ma 2,5 rem w Standard i 2,25 rem w Compact.
Na węższych ekranach i przy dotyku zachowuje 3 rem. Nagłówek zadokowanego
panelu ma tę samą wysokość. Na macOS poza pełnym ekranem oba uwzględniają
[miejsce na przyciski okna](desktop.md#okno-na-macos-pasek-tytułu-i-przeciąganie).

Karta wątku ma do 20 rem szerokości. Z pozostałymi kartami dzieli miejsce
w obrębie jednego rzędu i zajmuje najwyżej połowę pasa. Każda karta pliku
lub modułu ma szerokość treści do 12 rem i stałe miejsce na przycisk zamykania
lub znacznik niezapisanych zmian. Podpowiedź zawiera pełną ścieżkę. Karta
**Diff** ma ikonę pliku z plusem i minusem.

Pas używa `density-chrome`. Etykiety kart mają domyślnie 13 px w Standard
i 12 px w Compact na komputerze. Poziomy odstęp przy etykiecie wynosi
odpowiednio 10 i 8 px. Gdy na zakładki pozostaje mniej niż 16 rem, nazwa
pliku zajmuje też miejsce ikony typu pliku. Poniżej 12 rem zmniejszają się
odstępy wewnątrz kart. Rozmiary skalują się razem z Interface size.

Po prawej od zakładek są akcje wątku, w tym **Archive thread** z ikoną
i podpowiedzią. Za separatorem znajdują się podpisane skróty **Files**, **Diff**
i **Preview** oraz **3D**, gdy agent udostępnił model. Poniżej 32 rem wewnątrz
paska skróty zastępuje menu **Side panel**. Po zadokowaniu panelu wybór widoku
przenosi się do jego nagłówka. Poniżej 13,5 rem dostępnej szerokości tego nagłówka
menu z bieżącym widokiem zastępuje przełącznik **Files / Diff / Preview / 3D**.
Przycisk zamknięcia zostaje obok. Poniżej 8 rem widoczna jest sama strzałka menu,
a nazwę widoku można odczytać z podpowiedzi i czytnikiem ekranu. Przy obsłudze
klawiaturą fokus przechodzi do przełącznika w panelu i wraca po zamknięciu.

Pas mierzy tytuł, nazwy kart i miejsca na ich kontrolki niezależnie od widocznego
zestawu. Najpierw próbuje zmieścić wszystkie karty bez rezerwy na menu. Dłuższe
nazwy mogą się skrócić, zanim zniknie karta. Przy braku miejsca obok karty wątku
zostaje najdłuższy ciąg sąsiednich kart zawierający aktywną kartę pliku lub modułu.
Gdy aktywna jest rozmowa, pas pokazuje karty od początku listy. Zmiana szerokości
okna, wybór i zamykanie kart zachowują kolejność w modelu.

Menu **More tabs** pojawia się tuż za ostatnią widoczną kartą, tylko gdy są ukryte
karty. Przycisk pokazuje ich liczbę, np. **2 more tabs**. Poniżej 20 rem szerokości
pasa liczbę widać na symbolu stosu kart. Kropka sygnalizuje niezapisane zmiany.
Menu pokazuje nazwy ukrytych kart, ich ścieżki i stan zapisu. Roving tabindex
obejmuje widoczne karty. Po wyborze z menu lub ukryciu karty z fokusem przy
zmniejszeniu okna fokus przechodzi na aktywną kartę. Na telefonie tytuł i nazwa
aktywnej karty mogą mieć wielokropek. Pas nie zawija się ani nie poszerza strony.

Środkowy przycisk myszy zamyka kartę pliku lub modułu po zwolnieniu przycisku,
również nad jej ikoną zamknięcia, bez wcześniejszego przełączania na tę kartę
i bez uruchamiania automatycznego przewijania. Karta rozmowy pozostaje niezamykalna.
Obowiązują te same reguły co dla przycisku zamknięcia: niezapisane zmiany wymagają
decyzji o zapisie lub odrzuceniu, a zapis w toku blokuje zamknięcie.

Chrome nagłówka (sygnet, tytuł, zakładki i akcje) używa tokenu `chrome`, opartego
na `panel` wybranego motywu. Pas zakładek nie ma własnego tła. Tylko aktywna karta
jest powierzchnią `surface`: ma zaokrąglone górne narożniki (8 px) i odwrócone łuki
przy dolnej krawędzi, a jej tło jest dokładnie tłem treści wątku/pliku poniżej, bez
obramowania ani odstępu. Nieaktywne karty to wyciszony tekst na chrome; hover
pokazuje cichą wsuniętą pigułkę. Cienki separator stoi tylko między dwiema
nieaktywnymi kartami i znika przy hoverze. Karta podglądu ma kursywę. Slot
zamknięcia pozostaje zarezerwowany również bez hovera. Pas sięga do akcji po prawej
ze zwykłym odstępem chrome; wskaźnik synchronizacji pojawia się tylko podczas
synchronizacji, po stronie pasa, więc nie przesuwa akcji. Zmiana stanu korzysta z tokenów ruchu i respektuje
ograniczenie animacji. Na Windows/Linux własne kontrolki okna zachowują rezerwę
szerokości i dzielą tło chrome; macOS zachowuje traffic lights po lewej.

### Pasek pliku

W webie i Desktopie nad plikiem jest jeden rząd (40 px): ścieżka (katalog wyciszony, nazwa wyróżniona,
obie do zaznaczenia), dla Markdown przełącznik `Source`/`Rendered`, `Edit` (podczas
edycji w tym samym miejscu `Discard changes`/`Stop editing` i `Save file`) oraz
jedno menu `⋯`: `Keep tab` (dla podglądu), `Reload`, `Go to line`, `Copy path`,
`Copy text`, `Open in default app` (lokalnie), zarządzanie kartą (`Move left`,
`Move right`, `Close tab`, `Close other tabs`, `Close saved tabs`) i na końcu,
po separatorze, `Delete file`. Pasek nie powtarza nazwy pliku w osobnym miejscu
i nie ma dwóch identycznych przycisków kopiowania.

W web i desktopie `Rendered` centruje treść Markdown zgodnie z Thread width.
Pasek pliku i `Source`, także podczas edycji, zajmują całą dostępną szerokość
karty. [Wygląd](appearance.md#szerokość-w-web-i-desktopie)

W aplikacji mobilnej [menu **File**](mobile.md#akcje-pliku) jest obok ścieżki.
**Download file** zapisuje kopię pliku na telefonie, gdy w karcie nie ma zmian.
Po zmianie treści na pasku pojawia się **Save**. Dla edytowalnego pliku Markdown
pod paskiem jest przełącznik **Edit**, **Source** i **Rendered**.
Oba widoki podglądu korzystają z bieżącego szkicu.
Renderowanie uruchamia się po wybraniu **Rendered** i montuje tylko okno bloków
dokumentu. [Aplikacja mobilna](mobile.md)

W podglądzie `Source` tylko do odczytu można zaznaczyć tekst i skopiować go
skrótem `Ctrl+C` (`⌘C` na macOS) lub akcją `Copy text` w menu kontekstowym
zaznaczenia. Schowek zachowuje oryginalny podział na linie, także gdy przeglądarka
wyświetla bardzo długą linię w kilku wierszach. Polecenie `Copy text` na pasku
kopiuje cały wczytany tekst pliku.

Ręczny test regresji w web/desktop: otwórz wielowierszowy plik tekstowy tylko do
odczytu i zaznacz fragment obejmujący pustą linię między dwiema liniami tekstu.
Wklej wynik po użyciu skrótu, a następnie po użyciu menu kontekstowego zaznaczenia.
W obu próbach oczekuj tego samego fragmentu z pustą linią i bez numerów linii.
Zaznacz także dwa sąsiednie wiersze jednej długiej linii i sprawdź wynik bez
dodatkowego znaku nowej linii. Użyj `Copy text` z paska pliku i sprawdź, czy
wkleja się cały wczytany tekst.

Pasek ma te same 40 px dla każdego typu pliku. Ścieżka trzyma lewą krawędź, kontrolki
zachowują kolejność od prawej (`Source`/`Rendered` tylko dla Markdown, od razu po nazwie,
nieaktywny do wczytania tekstu), więc brakująca kontrolka nie przesuwa ścieżki ani reszty.
Stany pliku (`Plain text` z `Enable highlighting`, przygotowanie dużego pliku,
`Showing the first 2 MB`, linia poza podglądem, `Unsaved changes`, stan obserwacji zmian)
są jedną kompaktową pigułką między ścieżką a kontrolkami, z pełnym zdaniem w tooltipie;
w wąskim pasku zostaje ikona i akcja. Nie ma wierszy z komunikatami nad tekstem.
Wyjątkiem są konflikt z dyskiem i błąd: wymagają decyzji, więc pozostają banerem.

W trybie `Rendered` bloki ` ```mermaid ` są rysowane jako diagramy (`MermaidDiagram`,
opcja `diagrams` komponentu `Markdown`); czat i strumieniowany tekst zostawiają je jako kod.
Biblioteka ładuje się leniwie przy pierwszym diagramie i działa z `securityLevel: "strict"`.
Kolory, czcionka i kształty pochodzą z aktywnego motywu Canopy (`mermaid-theme.ts`), więc
zmiana motywu lub trybu jasny/ciemny rysuje diagram ponownie. Nagłówek bloku ma
`Show source`/`Show diagram` i `Copy code`; diagram z błędem składni pokazuje źródło z
krótką notką. Szeroki diagram zmniejsza się najwyżej do 90% i dalej przewija w poziomie.

Tryb `Rendered` obsługuje również bezpieczny HTML w Markdown: nagłówki,
akapity, formatowanie inline, listy, tabele, `details`/`summary`, linki i `align`
(`left`, `center`, `right`). Wspólny renderer parsuje HTML jako dane (`parse5`),
buduje drzewo dozwolonych elementów i renderuje je komponentami Svelte, bez
wstrzykiwania źródłowego HTML. Mobile uruchamia ten sam komponent w lokalnym
WebView. Zachowuje zagnieżdżenie także przy mieszaniu HTML
z blokami Markdown. Zagnieżdżenie HTML jest ograniczone do 64 poziomów; głębsze
opakowania są spłaszczane z zachowaniem tekstu. Skrypty, style, handlery zdarzeń, formularze, ramki i obce
przestrzenie nazw są usuwane; kod w backtickach pozostaje literalny.

Obrazy Markdown i HTML `img` w podglądzie pliku są pobierane leniwie przez istniejący,
autoryzowany odczyt plików wątku. Ścieżki względne liczymy od katalogu oglądanego
pliku, a nie od katalogu wątku. Obowiązują limity podglądu plików (2 MiB), rastrów
(16 Mpx) i wymiarów z HTML (4096 px). SVG trafia wyłącznie do `<img>`.
Warianty `picture` z pojedynczym źródłem dla jasnego lub ciemnego schematu
podążają za motywem aplikacji. Ścieżki zawierające `..` nie są
ładowane automatycznie. Zewnętrzne obrazy pozostają linkami; błąd lokalnego obrazu
pokazuje alt i pozwala otworzyć plik. To zachowanie dotyczy podglądu plików,
nie importera trwałych obrazów odpowiedzi agentów ([agent-visuals.md](agent-visuals.md)).
Zmiana jest zaimplementowana; dostępność w nightly/beta/stable wynika z promocji
wydań ([release.md](release.md)).

Nagłówek nie ma `+`. Wybór pliku z drzewa lub linku otwiera kartę obok `Thread`;
pełny widok PR otwiera wiersz PR w podsumowaniu (lub link `?pr=`), a wynik zadania
w tle — wiersz zadania.

### Pliki w wiadomości

Ścieżki w wiadomościach web/desktop mają menu pod prawym przyciskiem myszy
(także `Shift+F10`, klawisz menu i długie przytrzymanie). `Open file` i zwykłe
kliknięcie otwierają plik według ustawienia urządzenia. `Copy full path` kopiuje
pełną ścieżkę rozstrzygniętą na workerze. `Copy relative path` kopiuje ścieżkę
względem katalogu roboczego wątku (worktree, jeśli wątek w nim działa).
Dla pliku spoza tego katalogu interfejs wskazuje akcję `Copy full path`.
Kopiowanie i pobieranie pomijają numer linii i korzystają z kontekstu wiadomości
przy rozstrzyganiu nazwy pliku. Podgląd otwiera się na wskazanej linii.

`Download file` od razu pokazuje stan przygotowania. W desktopie plik zapisuje
się przez systemowe okno zapisu, a Canopy pokazuje odebrany i całkowity rozmiar,
szacowany czas do końca po zmierzeniu tempa oraz wynik pobierania. Przycisk
`Cancel` przy pliku przerywa tylko jego pobieranie. W webie postęp i wynik
można sprawdzić na liście pobrań przeglądarki i tam też anulować pobieranie.
Opcja `Download file` jest dostępna w webie, w trybie Remote i dla plików innych workerów
w trybie Local. Pobieranie wymaga obsługi `thread_file_download_v1` przez workera
i jego gateway. Dla workera uruchomionego przez tę aplikację menu oferuje
`Reveal in Finder` na macOS, `Reveal in Explorer` na Windows albo `Reveal in file manager`
na Linux, jeśli worker obsługuje tę akcję. Ta sama akcja jest w `File actions`
podglądu. Menedżer plików wskazuje plik, bez uruchamiania jego zawartości.

Wskazywanie w menedżerze plików wymaga połączonego workera z capability `thread_file_reveal_v1`.
W trybie Remote gateway musi obsługiwać `RevealDesktopThreadFile` i potwierdzić
powiązanie sesji tej aplikacji z workerem wątku. Przy starszym gatewayu nadal
można pobrać plik. W trybie Local działa dotychczasowe `RevealThreadFile`.
Akcji nie ma w przeglądarce, na telefonie ani dla wątków połączonego komputera
lub innego workera. [Kontrola dostępu](ui-api.md#pliki-wątku) obejmuje również
bezpośrednie wywołania API. Otwieranie pliku w domyślnej aplikacji pozostaje
dostępne tylko w trybie Local.

W web/desktop zaznaczenie treści pliku pokazuje wspólną akcję `Cite`; dostępne są
także menu kontekstowe i `Alt+Q`. Działa w `Rendered`, źródle i edytorze kodu.
Akcja wraca do rozmowy, wstawia cytat przy zapamiętanym kursorze istniejącego szkicu
i otwiera edytor komentarza. Cytat zachowuje tekst oraz ścieżkę względem katalogu
wątku; `Jump to source` ponownie otwiera plik. Dla edytora kodu treść pochodzi
z zaznaczenia w modelu, również poza widocznym oknem. Rendered cytuje widoczny tekst,
bez znaczników Markdown. Cytat jest migawką zaznaczenia, nie odczytem pliku na nowo
przy wysłaniu; może zawierać niezapisane edycje. Binaria i kontrolki podglądu
nie są źródłami cytatów. Limity pozostają wspólne z cytatami rozmowy.

Plik z panelu `Files` można przeciągnąć na pole wiadomości lub obszar rozmowy.
Powstaje ta sama wzmianka `FILE` co przy wyborze przez `@`, bez przesyłania kopii
pliku. Upuszczenie na pole umieszcza wzmiankę w punkcie upuszczenia; na rozmowę —
przy zapamiętanym kursorze. Gdy otwarta jest karta pliku, upuszczenie na jej
treść wraca do rozmowy i dodaje wzmiankę. Jeżeli pole wiadomości dopiero się
przygotowuje, zweryfikowany drop czeka na jego rejestrację i dodaje wzmiankę raz;
opuszczenie wątku usuwa oczekujące dropy. Nakładka rozmowy pokazuje `Drop file to mention`.
Gest jest ograniczony do tej samej strony i źródłowego wątku; katalogi, symlinki
i usunięte wpisy nie są przeciągane. Bezpośredni drop na rozmowę wymaga dostępnego kompozytora.
Pliki przeciągnięte z systemu nadal korzystają ze zwykłego przepływu załączników.
Te gesty dotyczą web/desktop, bez rozszerzenia natywnego klienta mobile.

### Architektura informacji

Lewy sidebar nadal służy projektom, wątkom i botom. Zakładki w nagłówku wybierają
**główną treść**. Podsumowanie wątku jest **osobnym elementem obszaru wątku**, nie
częścią prawego panelu. Prawy panel przełącza **Files**, **Diff** i **Preview**;
Preview można przenieść do pełnej karty głównego obszaru lub otworzyć w osobnym oknie w web/desktop.

| Treść | Miejsce |
| --- | --- |
| Wiadomości i composer | Pierwsza zakładka `Thread`; szkic, kolejka i oczekujące interakcje pozostają przy rozmowie |
| Komputer, Directory/Worktree (kopiowanie, Open folder, Manage worktree), Branch, uwaga o trybie uprawnień | Podsumowanie |
| Pull requesty: stan, checki, numer, wyróżnienie PR bieżącej gałęzi, `Link pull request`, `Create pull request` | Kliknięcie wiersza w podsumowaniu otwiera PR w zakładce. Menu kontekstowe pozwala otworzyć PR na GitHubie, odświeżyć stan i odpiąć PR. |
| Zadania w tle i harmonogramy (pauza, wznowienie, anulowanie, `Schedule a task`) | Podsumowanie; wiersz zadania otwiera jego wynik w zakładce |
| Connectory: konta z dostępnością i `Manage` | Podsumowanie |
| Sekrety, fork, lineage, subagenci, `New side thread` | Podsumowanie |
| Drzewo katalogu | Panel `Files`; wybrany plik otwiera osobną zakładkę |
| Zmiany Git i review dla agenta | Panel `Diff`; wybór pliku otwiera wspólną kartę wszystkich diffów i przewija do pliku |
| Przeglądarka, okno desktopowe lub urządzenie workera | `Preview` w prawym panelu, pełnej karcie lub osobnym oknie web/desktop; bezpośrednie sterowanie w sesji wątku |
| Cel, kolejka, prośby o zgodę i sekret | Obecny zasobnik rozmowy |

Moduły `Pull requests`, `Tasks` i `Connectors` w panelu zostały usunięte: ich
minimalne widoki powtarzały sekcje podsumowania. Zmiana dostępu do connectora
dotyczy wszystkich wątków projektu. Zatrzymanie, anulowanie i zarządzanie
worktree zachowują istniejące potwierdzenia i autoryzację. Podsumowanie nie powtarza
tytułu, modelu, uprawnień, kosztu ani statusu obecnych w nagłówku i przy composerze.

### Diff i review dla agenta

Panel `Diff` pokazuje zmiany w katalogu wątku względem `HEAD`: łącznie staged,
unstaged oraz nieignorowane nowe pliki. Bez pierwszego commita punktem wyjścia jest
puste drzewo. Zakres pozostaje ograniczony do cwd/worktree wątku.
Jeden wybór pliku otwiera utrwaloną kartę `Diff` i przewija do jego nagłówka.
Kolejne wybory używają tej samej karty; przewijanie przechodzi przez wszystkie pliki.
Na telefonie wybór zamyka arkusz listy i pokazuje kartę diffów.

Lista plików i wspólny czytnik są wirtualizowane. Pozycje plików wynikają z liczby
wierszy w metadanych. Czytnik pobiera strony po 128 linii, z buforem co najmniej
128 wierszy lub trzech okien renderowania po obu stronach widoku, także między
plikami. Najpierw kolejkuje widoczne wiersze, potem bufor w kierunku przewijania
i bufor po przeciwnej stronie. DOM zachowuje mały bufor ośmiu wierszy;
wcześniejsze pobieranie nie zwiększa liczby renderowanych elementów. Odczyty
poza buforem są anulowane, równolegle działają najwyżej trzy, kolejka obejmuje
najwyżej 128 stron, a cache zachowuje limit 128 stron i 16 MiB. Logiczna wysokość
przewijania jest skalowana do wysokości obsługiwanej przez przeglądarkę.
Dzięki temu miliony wierszy nie tworzą milionów
węzłów DOM ani jednego wielkiego odczytu do przeglądarki. Binaria i zmiany samych
metadanych mają jawny opis zamiast pustego diffu.

Czytnik koloruje składnię Shiki dla stron w oknie renderowania. Stan gramatyki
jest osobny dla starej i nowej strony oraz zaczyna się od nowa na granicy
fragmentu diffu lub strony. Praca przebiega porcjami i przerywa się po przewinięciu
poza stronę. Czytnik czeka z pokazaniem nowych kolorów do wyczyszczenia zaznaczenia
tekstu. Kod pojawia się od razu, a nieznane języki i wiersze przekraczające
budżet kolorowania pozostają zwykłym tekstem. Znaki +/− oznaczają zmiany także
bez koloru.

Odczyty odnoszą się do nietrwałej migawki zmian na workerze. `Refresh changes` tworzy
nową migawkę, zamiast mieszać strony ze zmieniających się plików. Brak repozytorium,
wygaśnięcie migawki, niedostępność komputera lub przekroczenie limitu odczytu mają
jawny stan i akcję odzyskiwania; limit nigdy nie oznacza kompletnego pustego diffu.
Budowa migawki ma budżet 1 GiB przetworzonych bajtów, do 10 000 plików
i 2 MiB metadanych. Pojedynczy wiersz może mieć do 256 KiB, a strona do
512 KiB protobuf; krótsza strona nie ucina treści, klient doczytuje kolejne wiersze.
Pozostają cztery migawki na worker, pięć minut ważności i 30 sekund na budowę.
Po wygaśnięciu migawki lub podmianie katalogu czytnik zatrzymuje jej odczyty
i pokazuje `Refresh changes`. Akcja odbudowuje diff i wraca do nagłówka wybranego
pliku albo do pierwszego pliku, jeśli wybrany zniknął z listy. Przejściowy błąd
odczytu wciąż można ponowić przez `Retry lines`.

Kliknięcie numeru zaznacza linię. Shift+kliknięcie kolejnego numeru albo
`Select range` i wybór kolejnego numeru zaznacza zakres po tej samej stronie
jednego fragmentu diffu. Pasek zaznaczenia pozwala wyczyścić wybór lub otworzyć
`Add comment`. Komentarz zachowuje ścieżkę, stronę, oba końce zakresu, tekst kodu
i tożsamość migawki. Cytat powstaje ze stron migawki, również poza widocznym oknem.
`Cancel` zamyka edytor bez zapisywania komentarza. W `Review` akcja
`Remove comment` usuwa pojedynczą uwagę, `Keep draft` zachowuje szkic, a
`Discard review` usuwa komentarze i podsumowanie. Jeśli wpisano tekst, odrzucenie
wymaga potwierdzenia. Szkic z niepotwierdzoną próbą wysłania można ponowić.
Przy wielu komentarzach przełącznik pokazuje nazwę pliku i zakres każdej
uwagi. Wybrany komentarz jest edytowalny obok kodu, a w wąskim oknie pod nim.
`Add summary` rozwija opcjonalne podsumowanie pod komentarzem.
Odświeżenie zmian nie przenosi starych komentarzy na nowe linie:
pozostawia ich pierwotny kontekst. Zamykanie karty i zmiana wątku nie usuwa szkicu.
Szkice są lokalne dla urządzenia, zakresu właściciela/połączenia i wątku; nie trafiają
do agenta ani do GitHub przed wysłaniem.

`Send review` wysyła podsumowanie i wszystkie zapisane komentarze jako jedną
zwykłą wiadomość wątku, przez istniejącą kolejkę wiadomości. Ponowienie niepewnego
wysłania zachowuje klucz idempotencji. Błąd zachowuje szkic; sukces usuwa wyłącznie
wysłany zestaw. Archiwizacja lub brak dostępu blokują wysyłanie.
Funkcja dotyczy web/desktop; natywny mobile zachowuje dotychczasowe moduły.
Dostępność nightly/beta/stable wynika z [promocji wydań](release.md).

### Podsumowanie wątku

W **Thread details** nad subagentami sekcja **Threads started here** pokazuje
niezarchiwizowane wątki uruchomione bezpośrednio z tego wątku przez `start_thread`.
Korzysta z całej dostępnej listy wątków. Najpierw pokazuje te, które czekają na
odpowiedź użytkownika. Przy tytule widać projekt, workera i stan pracy, w tym
aktywność wątków bocznych po zakończeniu głównej tury. **Completed** opisuje
wynik ostatniej tury. Menu wiersza udostępnia m.in. **Archive thread**.

W uruchomionym wątku **Started by** prowadzi do wątku źródłowego, także po jego
archiwizacji. Po odłączeniu link ma nagłówek **Detached from**, a na liście
zleceń źródła przy wątku widać **Detached**. Każde zlecenie można zarchiwizować osobno.
Archiwizacja źródła obejmuje też otwarte, nadal połączone zlecenia na tym samym gatewayu, w tym dalsze poziomy
`start_thread` i wątki boczne. [Zasady archiwizacji](threads.md#archiwizacja-i-przywracanie-powiązanych-wątków)

**Artifacts** pojawia się po pierwszej publikacji w bieżącym wątku, nad sekcją
pull requestów. Nagłówek zwija listę i podaje jej liczność. W skróconym widoku
widać trzy najnowsze pozycje. Przy dłuższej liście **Show all** rozwija przewijaną listę
i pokazuje pole wyszukiwania po tytule lub rodzaju. Przycisk podąża za dolną krawędzią
listy przy rozwijaniu i zwijaniu. Przy ograniczonym ruchu zmiana jest natychmiastowa.
Przy obsłudze klawiaturą fokus pozostaje na przycisku.
Galeria zajmuje jeden wiersz. Nowa wersja visuala aktualizuje istniejący wpis.
Obrazy i nagrania z dostępną miniaturą pokazują ją przy tytule.

Kliknięcie wiersza otwiera podgląd nad rozmową. Przyciski nawigacji prowadzą
po bieżących wynikach. Zamknięcie podglądu pozwala kontynuować czytanie
w dotychczasowym miejscu. **Show in thread** otwiera źródło na osi czasu,
w razie potrzeby doładowuje wcześniejsze wiadomości i wyróżnia wybrany element.

W szerokim układzie web/desktop karta, zwinięta pigułka i mini Preview zajmują
miejsce obok przewijanej osi. Jej górna krawędź i gradient pozostają pod nagłówkiem
podczas zwijania i rozwijania karty. W węższym układzie nad osią jest miejsce tylko na pigułkę. Mini Preview
unosi się pod nią po prawej stronie, a wiadomości można przewijać również obok podglądu.

Kolumna rozmowy (`chat-column`) jest wyśrodkowana na **środku okna**, z własną
maksymalną szerokością; wiadomości i composer zawsze mają tę samą szerokość
i wyrównanie. Kolumna nie wchodzi na lewy sidebar (z odstępem szyny tur) ani na
zadokowaną kartę (odstęp 1 rem). Gdy jedna ze stron by kolidowała, kolumna przesuwa
się tylko tyle, ile trzeba, a dopiero potem zwęża się do minimum 36 rem.
Położenie kolumny liczy wyłącznie CSS (`layout.css`, `data-chat-placement`): z bieżącej
szerokości sidebara (`--sidebar-extent`), szerokości obszaru (`100%`) i miejsca
podsumowania (`--chat-card-space`). Rezerwa uwzględnia stałą szerokość karty lub
mini Preview albo zmierzoną szerokość pigułki. Położenie wynika z tych wartości
w CSS, więc kolumna rozmowy podąża za krawędzią prawego panelu w czasie ruchu.
Sidebar i panel zmieniają tylko dostępną przestrzeń. Kolumna pozostaje na środku,
gdy się tam mieści. Gdy zamknięcie Files przenosi zwiniętą pigułkę z wiersza
nad osią obok rozmowy, pigułka zachowuje swój wiersz do końca ruchu panelu.
Otwarcie lub zwinięcie zadokowanej karty płynnie zmienia
rezerwę (`--duration-slow`, `--ease-smooth-out`). Przy widocznym mini Preview
cała rezerwa pojawia się w chwili zadokowania. Przy reduced motion wszystkie te
zmiany są natychmiastowe.

`ThreadWorkspace.wide` wybiera kolumnę lub arkusz na podstawie szerokości okna
pomniejszonej o docelową szerokość sidebara. `SummaryLayout` do decyzji o doku
odejmuje także docelową szerokość prawego panelu i miejsce na szynę tur.
Karta lub pigułka zmienia się raz, na początku animacji. Wybór popovera lub
arkusza podsumowania korzysta z bieżącej szerokości obszaru wątku dostarczanej
przez `ResizeObserver`.

Karta ma stałą szerokość 20 rem i jest zakotwiczona w prawym górnym rogu obszaru
`Thread` (inset 12 px od góry, 16 px od prawej), niezależnie od prawego panelu.
Zwija się do **pigułki** w tym samym rogu: gałąź, najnowszy PR ze stanem i checkami
oraz liczba subagentów. Ma wewnętrzny scroll i jest niemodalna.
Przy wejściu do rozmowy ze zwiniętą kartą widok tworzy tylko pigułkę i obudowę
karty z nagłówkiem. Pierwsze otwarcie montuje treść. Pozostaje ona na czas animacji
zamykania i jest gotowa do ponownego otwarcia w tej samej rozmowie.

- **Dok:** gdy obok kolumny o minimalnej szerokości mieści się 22 rem (karta, inset
  i odstęp), stan karty wynika z jednego wyboru urządzenia (`threadPanelCollapsed`):
  rozwinięta karta ma wysokość swojej treści, najwyżej do dołu obszaru (wtedy
  przewija się w środku), niezależnie od sidebara; zwinięta to pigułka.
  Pigułka rozwija, przycisk `Collapse thread details` lub Escape zwijają.
  Karta i pigułka zanikają i pojawiają się kolejno, ze stałą górną i prawą
  krawędzią. Przy ograniczonym ruchu zamiana jest natychmiastowa.
- **Popover:** gdy miejsca jest mniej, podsumowanie jest zawsze pigułką, bez
  względu na zapisany wybór. Pigułka otwiera kartę jako popover pod sobą, z cieniem
  (w ciemnym motywie jaśniejszą powierzchnią) i wewnętrznym scrollem. Zamykają go
  Escape, `Close thread details`, kliknięcie poza nim (fokus zostaje na klikniętym
  celu), zmiana wątku i zmiana układu. Popover nie zmienia zapisanego wyboru, więc
  tekst nigdy nie zostaje trwale zasłonięty.
- **Arkusz:** poniżej 32 rem szerokości obszaru pigułka otwiera arkusz.

W sekcji położenia web/desktop pod gałęzią pokazuje **Local changes**: liczbę
niezacommitowanych plików, podział new / modified / deleted / renamed / conflicted
oraz bilans dodanych i usuniętych linii. Zliczanie obejmuje indeks, drzewo robocze
i pliki untracked, pomija ignorowane. Pliki binarne mają osobny licznik;
niepełny odczyt linii jest oznaczony. Panel czyta status przy otwarciu, zmianie
HEAD i przejściu stanu tury; **Refresh local changes** odświeża go ręcznie.
Powrót do wątku i ponowne otwarcie podsumowania od razu pokazują ostatni wynik
ze współdzielonego cache zapytań w pamięci karty (do 48 nieobserwowanych wpisów
łącznie). Automatyczny odczyt działa w tle bez spinnera i zastępowania danych
komunikatem ładowania; błąd odświeżenia zachowuje wynik i trafia do podpowiedzi.
Pierwszy odczyt bez cache oraz ręczne odświeżenie nadal pokazują wskaźnik pracy.
Ukryty lub zwinięty panel nie skanuje repozytorium cyklicznie.

**Pull from origin** pobiera gałąź śledzoną na origin, a bez takiej konfiguracji
bieżącą gałąź o tej samej nazwie. Aktualizuje checkout wyłącznie przez fast-forward,
bez rebase ani automatycznego stash. Niezacommitowane zmiany, odłączony HEAD,
brak origin oraz aktywna praca w checkoutcie blokują akcję z powodem w podpowiedzi.
Ostateczne sprawdzenie odbywa się na gatewayu i workerze, niezależnie od stanu UI.
Pull jest ikonowym przyciskiem obok odświeżania w nagłówku **Local changes**,
w grupie **Git actions**, bez osobnego wiersza pod licznikami. Obie ikony mają stałe
miejsca również przed odczytem i przy braku repozytorium; Pull pozostaje wtedy nieaktywny.
Pełny cel i powody blokady
są w tooltipie (fokus klawiatury lub długie przytrzymanie na dotyku), bez opisów
pod przyciskiem. Błąd daje krótki status **Pull failed** / **Refresh failed**,
a szczegóły są w podpowiedzi. Starszy worker lub komputer domowy pokazuje
krótkie **Unavailable**, z instrukcją aktualizacji w podpowiedzi.
Kontrakty i zabezpieczenia: [worktrees.md](worktrees.md#status-zmian-i-pull-z-origin).

Stan efektywny zależy więc tylko od zapisanego wyboru i dostępnego miejsca:
przełączanie wątków i zmiana rozmiaru okna niczego nie przesuwają. Zdarzenie agenta
nie rozwija karty. Karta należy do zakładki `Thread`; na zakładkach plików jest
ukryta razem z rozmową.

Zatwierdzone rzeczywiste wywołanie lokalnego MCP wysyła do bieżącego obserwatora
wątku przejściową, typowaną aktywność. Mini Preview pojawia się pod kartą albo
pigułką podsumowania i śledzi najnowsze narzędzie oraz jego cel. Działa tylko do
odczytu. W trybie Desktop pokazuje obraz otrzymany przez agenta lub potwierdzone
okno z limitem 12 klatek na sekundę. Nagłówek i obraz pochodzą z tej samej
klatki. Browser i Device mają limit 4 klatek na sekundę. W trybie Browser Mini
czeka na przeglądarkę agenta, bez uruchamiania jej ani
automatycznej nawigacji. Przeładowanie klienta
oraz catch-up historii nie odtwarzają starych aktywności. Powrót do wątku
przywraca minimizację z pamięci sesji. Nowe zatwierdzone wywołanie wskazuje
bieżący cel. Kolejne operacje w tym samym zakresie zachowują subskrypcję.
Mini znika po zakończeniu tury oraz przy przejściu do innego narzędzia bez
podglądu. Równoległe zadanie w terminalu nie przerywa obserwacji trwającej
operacji automatyzacji.
Rozpoznawanie celu i granice sesji opisuje
[automation-tools.md](automation-tools.md#automatyczny-mini-preview).

### Panel Files/Preview

Renderer web/desktop używa Svelte 5.59.1 z
[łatą runtime’u](../patches/svelte@5.59.1.patch). Svelte odrzuca oczekującą
aktualizację listy, jeśli gałąź widoku została zastąpiona w tej samej partii
zmian. Zapobiega to przerwaniu renderowania po przełączeniu z Preview na Files.
Łatę można usunąć po aktualizacji do wydania zawierającego
[poprawkę upstream](https://github.com/sveltejs/svelte/pull/19372).

Prawy panel ma wspólny przełącznik **Files / Preview**. Files zachowuje drzewo,
nazwę katalogu i akcje `Reload files`/opcje; wybrany plik otwiera kartę głównej
treści. Otwarcie panelu, tryb Files/Preview i narzędzie Browser/Desktop/Device są zapisywane
osobno dla każdego wątku w lokalnych metadanych workspace’u, w zakresie klienta
i gatewaya (do 30 ostatnich wątków). Powrót do wątku oraz przeładowanie strony
przywracają ten wybór; nowy wątek zaczyna od zamkniętego Files. Dotyczy to również
arkusza na wąskim ekranie. Szerokość Files (256–480 px, domyślnie 288 px) pozostaje
wspólnym wyborem urządzenia (`filesPanelWidth`). Szerokość Preview (320–1100 px,
domyślnie 520 px, ograniczona dostępnym miejscem) pozostaje w pamięci
zamontowanej strony. Wybór Preview nie zmienia kolejności
kart, podglądu pliku ani niezapisanych edycji; drzewo Files zachowuje montaż
i scroll. Uchwyt zmienia szerokość, a na wąskim ekranie ta sama zawartość
otwiera arkusz na cały ekran. Panel ma wspólną akcję `Close side panel`.

Preview wybiera **Browser / Desktop / Device**, a kompaktowy pasek pokazuje
cel, adres i nawigację właściwe dla narzędzia oraz dopasowanie/pełny ekran.
Przycisk skali pokazuje strzałki na zewnątrz dla `Show actual size`, a do środka
dla `Fit to panel`; ikona pełnego ekranu również wskazuje akcję powrotu.
`Open in tab` otwiera jedną kartę **Preview** na wątek i zamyka panel boczny.
`Open in sidebar` wraca do rozmowy i otwiera Preview w panelu. Narzędzie, cel
i tryb dopasowania są wspólne dla obu miejsc; zmiana miejsca nie zmienia viewportu
ani sesji automatyzacji. Karta korzysta ze zwykłego zamykania, przełącznika i skrótów
workspace’u. Jej obecność i wybór są lokalnymi metadanymi urządzenia; cel oraz skala
pozostają tylko w pamięci. Ponowne wybranie karty ukrywa boczny Preview, a Files
może działać obok niej. Natywny mobile ma ręczny pełnoekranowy Preview.
`Open in new window` z panelu lub karty otwiera samodzielny Preview na drugi monitor,
pozostawiając źródłowy widok i aktywną kartę bez zmian. Okno pozostaje przy wątku,
z którego zostało otwarte, także po przełączeniu rozmowy w głównym oknie.
Przejmuje początkowy wybór narzędzia, celu i skali, a potem prowadzi własny podgląd
tej samej sesji. Zamknięcie okna kończy jego transmisję. Na desktopie ponowne
otwarcie istniejącego okna wątku przenosi do niego fokus.
W osobnym oknie `Expand preview` wypełnia dostępną przestrzeń wewnątrz okna,
dzięki czemu nadal można przeciągnąć jego krawędzie. `Restore preview` przywraca
nagłówek wątku. Po pojedynczym przejściowym błędzie odczytu metadanych okno
zachowuje widok i ponawia odczyt po sekundzie. Drugi błąd wyświetla stan rozłączenia,
a powrót metadanych przywraca podgląd. Utrata dostępu do wątku jest pokazywana od razu.
Browser pokazuje karty sesji wątku i pozwala przełączyć aktywną kartę; zachowuje ustawiony przez agenta viewport
przy zmianie szerokości panelu i udostępnia pasek z polami szerokości oraz wysokości
oraz uchwyty krawędzi do jawnej zmiany viewportu.
Oba pola są kompaktowe, bez przycisków +/−, a pasek zawija się w wąskim panelu,
zachowując dostęp do obu wartości oraz `Apply`.
Desktop i Device wybierają cele z metadanych backendu, bez wpisywania surowych
identyfikatorów. Kliknięcie obrazu aktywuje klawiaturę; IME i wklejany tekst
trafiają do celu, Escape przenosi fokus na obraz, a utrata fokusu okna lub pola
zwalnia klawisze i wskaźnik. Wybór narzędzia/celu przetrwa przełączenie na Files
i powrót z innego wątku. Cel pozostaje wyłącznie w pamięci workspace’u danego wątku;
klatki nie są zachowywane. Preview może działać obok karty pliku lub PR.
Współrzędne myszy i gestów liczymy względem obrazu, z pominięciem pustych marginesów.

W panelu, karcie i osobnym oknie `Report a bug` zatrzymuje klatkę do
[oznaczenia problemu i zasłonięcia danych](automation-tools.md#zgłaszanie-błędu-z-preview).
`Add to draft` dopisuje źródło, wymiary obrazu, dostępne wymiary viewportu,
uwagę i gotowy PNG do szkicu tego wątku. Zachowuje wcześniejszy tekst,
cytowania i załączniki. Użytkownik może dalej edytować wiadomość i sam
decyduje o wysłaniu. Canopy pokazuje kartę wątku, pozostawiając kartę
Preview do ponownego wyboru. Na wąskim ekranie zamyka arkusz podglądu.

Osobne okno przekazuje gotowy raport do okna, które je otworzyło.
Oba okna muszą mieć ten sam zakres klienta, wątek i worker. Identyfikator
okna źródłowego trafia do usuwanego po odczycie fragmentu adresu. Przed
przekazaniem obrazu przez `BroadcastChannel` okno źródłowe potwierdza
dostępność szkicu. Po przełączeniu wątku wróć w nim do pierwotnej rozmowy
i ponów dodawanie. Po przeładowaniu okna źródłowego zamknij osobne okno
i otwórz je ponownie z wątku.

Przycisk `Open in sidebar` przekazuje ten sam wątek, narzędzie, bezpieczny cel i
sesję wątku do większego interaktywnego Preview i ustawia fokus na jego pasku
narzędzi. Mini Preview zatrzymuje się, gdy Preview jest widoczny w panelu lub karcie; po jego
zamknięciu wraca, chyba że wcześniej został zminimalizowany. Ukrycie, offline,
odebranie grantu, archiwizacja wątku albo utrata właściwego połączenia zatrzymują
watch mini Preview i usuwają jego klatkę.

Watch działa tylko przy widocznym Preview, kliencie na pierwszym planie,
dostępnym workerze oraz przyznanym narzędziu. Browser i Desktop wymagają Ready;
Device pozwala wybrać cel przed Ready po sprawdzeniu instalacji przypiętej wersji
([wyjątek odkrywania urządzeń](automation-tools.md#interaktywny-preview-wątku)).
Zamknięcie panelu, zmiana Files/Preview lub wątku, tło klienta, rozłączenie
i odebranie dostępu anulują stream i usuwają klatki. Obrazy oraz wejście nie są
zapisywane w stanie workspace'u ani transkrypcie. Szczegóły backendów i grantów:
[automation-tools.md](automation-tools.md#interaktywny-preview-wątku).

### Ruch

- Lewy sidebar: kolumna (`t-sidebar`) zmienia szerokość `--sidebar-extent`
  (zarejestrowana, niedziedziczona właściwość): otwarcie `--duration-slow`, zamknięcie
  `--duration-medium`, `--ease-layout`. Ta krzywa rozkłada ruch na cały czas trwania,
  bo kolumna przesuwa całą stronę. Kolumny rozmowy animują własną kopię tej
  wartości z tym samym czasem i krzywą; obie animacje startują w tej samej zmianie
  stylu, więc w każdej klatce mają tę samą wartość. Reszta strony nie przelicza
  stylów co klatkę. `--sidebar-width` jest ustawiane tylko na kolumnie sidebara
  i obszarze wątku, więc przeciąganie uchwytu też nie przelicza całej strony.
  Kolumna przycina panel, więc ten wsuwa się spod railu i nie zachodzi na niego.
  Przejście między widokiem z sidebarem a widokiem bez niego (np. Threads → Connectors)
  animuje się jak przełącznik: kolumna zostaje z treścią poprzedniego widoku, dopóki
  się nie zwinie, a przy powrocie otwiera się od zera. Rail na macOS płynnie zmienia
  przy tym tło, obramowanie i zaokrąglenie.
- Panel Files/Preview: siatka obszaru zmienia kolumnę panelu (`t-panel-column`):
  otwarcie `--duration-slow`, zamknięcie `--duration-medium`, `--ease-smooth-out`.
  Kolumna wątku płynnie zmienia szerokość, a uchwyt podąża za krawędzią siatki.
  Treść panelu jest układana w docelowej szerokości, a ruchoma kolumna ją przycina.
  Przeciąganie uchwytu wyłącza przejście.
  Animacje otwierania, zamykania i zmiany szerokości działają tylko w obrębie
  tego samego wątku. Zmiana wątku odtwarza kolumnę, przezroczystość panelu
  i arkusz na wąskim ekranie natychmiast, także w trakcie trwającego przejścia.
  Na Windows prawa krawędź treści przylega do okna. Przełącznik trybu zachowuje
  położenie obok kontrolek okna, gdy mieści się z nimi w jednym wierszu. Zawartość
  karty Files, Diff lub Preview krótko przenika po przełączeniu.
- Podsumowanie: rozwinięte albo zwinięte naciśnięciem (pigułka, przycisk zwijania,
  Escape, kliknięcie obok) zachowuje się jak zakotwiczony popover: pigułka morfuje
  w kartę i karta z powrotem w pigułkę (`popover-morph.ts`, opis w `ui-scale.md`),
  zarówno w zadokowanej karcie, jak i w popoverze pod pigułką. Karta pozostaje wtedy
  nieskalowana (`t-summary[data-morph]`) i chowa się dopiero po wyjściu
  (`--duration-quick`). Klatki animacji karty i pigułki są liczone względem
  wspólnego prawego marginesu wątku, który przesuwa się razem z kolumną Files.
  Zmiany bez naciśnięcia (szerokość obszaru, inny wątek)
  zostają przy wzroście z rogu pigułki (`t-summary`: przezroczystość i skala,
  `--duration-fast`, powrót `--duration-quick`); pigułka przenika w przeciwną stronę.
  Obie warstwy zostają zamontowane.
- Zmiana treści (plik, zakładka) to wyłącznie przenikanie, bez dodatkowego `rise`.
- `prefers-reduced-motion` czyni wszystkie te zmiany natychmiastowymi.

## 3. Model zakładek i stan urządzenia

### Tożsamość, otwieranie i zamykanie

Pierwsza zakładka to rozmowa: w web/desktop ma etykietę z tytułem wątku, w przełączniku
mobile — `Thread`. Jest stale przypięta na pozycji 1, bez zamknięcia i przestawiania.
W dokumentacji „rozmowa” opisuje jej zawartość; w UI używamy słowa `thread` zgodnie
ze słownikiem. Poza plikami zakładki mają
pełny PR (z wiersza PR) i wynik zadania w tle (z wiersza zadania).

Klucz zakładki pliku zawiera zakres klienta, kwalifikowane id wątku, tożsamość
korzenia i kanoniczną ścieżkę zwróconą przez worker. Goła nazwa jest najpierw
tymczasowym żądaniem rozstrzygnięcia. Dwa linki do tego samego pliku nie tworzą
duplikatów; po rozstrzygnięciu łączymy je, zachowując szkic i nowy cel linii.
Nie normalizujemy wielkości liter ścieżek na kliencie. Zakładki PR i zadań używają
własnego stabilnego klucza zasobu; sam numer PR lub nazwa pliku nie wystarcza.

Jedno kliknięcie pliku w drzewie lub linku wiadomości otwiera **jedną zakładkę
podglądu na wątek**. Jej etykieta jest pochylona, a dostępna nazwa zawiera `Preview`.
Następny wybór zastępuje wyłącznie czysty podgląd; stary odczyt jest anulowany.
Dwuklik, `Keep tab`, świadome przesunięcie zakładki lub wejście w `Edit` utrwala ją.
Na dotyku `Keep tab` jest widoczną akcją w menu, bez zależności od dwukliku.
Zakładki PR i wyników zadań są od razu utrwalone.

Utrwalenie chroni przed zastąpieniem podglądem, nie przed ręcznym zamknięciem.
Zakładki poza pierwszą można zamknąć i przestawić przeciąganiem lub `Move left` /
`Move right`. Zamknięcie aktywnej wybiera ostatnią aktywną spośród pozostałych,
a bez niej `Thread`. Menu oferuje `Close tab`, `Close other tabs` i `Close saved tabs`;
ostatnia akcja pomija zakładki ze szkicami. Zamknięcie karty PR nie usuwa powiązania.

### Dirty, konflikt i przerwanie pracy

Pierwsza edycja utrwala zakładkę. Stały slot po prawej mieści kropkę dirty albo
zamknięcie; zmiana stanu nie przesuwa etykiet. Dostępna nazwa zawiera
`Unsaved changes`; znaczenie nie zależy od koloru. Brak autosave.
`Save` zapisuje jawnie z hashem odczytu, a `Reload` nigdy nie usuwa szkicu bez zgody.

Przełączenie zakładki ani wątku nie porzuca szkicu. Zamknięcie dirty, zbiorcze
zamknięcie lub wyjście z połączenia pokazuje listę dotkniętych plików i
`Save changes` / `Discard changes` / `Keep editing`. Nieudany zapis pozostawia
dialog i treść. Usunięty plik pozostawia otwartą zakładkę ze szkicem i komunikatem;
nie odtwarzamy go automatycznie. Zewnętrzna zmiana oznacza `Changed on disk`;
porównanie i kopiowanie szkicu są dostępne bez nadpisania dysku.

Szkice plików w v1 pozostają wyłącznie w pamięci urządzenia, oddzielnie od
transkryptu. Nie zapisujemy kodu do localStorage, dyskowego cache historii ani
telemetrii. Web używa natywnego ostrzeżenia przed zamknięciem dokumentu, desktop
własnego close guardu. System może zakończyć mobile bez możliwości potwierdzenia:
restart procesu traci niezapisany szkic. To jawne ograniczenie v1; trwałe odzyskiwanie
wymaga osobnego projektu ochrony lokalnych danych. Tło aplikacji nie oznacza discard.

### Limity i zwalnianie pamięci

Rejestr prywatnych widoków Diff usuwa martwe odwołania po zebraniu obiektów
przez środowisko uruchomieniowe. Zmiana zakresu dostępu od razu czyści rejestr
i zamyka wszystkie nadal żywe widoki.

| Zasób | Proponowany limit i zachowanie |
| --- | --- |
| Zakładki na wątek | 12 łącznie z `Thread` i pojedynczym podglądem, tak samo na telefonie; przy limicie picker wskazuje kartę do zamknięcia, bez cichego usuwania utrwalonych kart |
| Zapamiętane układy | LRU 30 wątków na zakres urządzenia, do 256 KiB metadanych; przechowuje etykiety/id, kolejność, aktywną kartę, rozwinięcia i kotwice, bez treści |
| Czyste treści | Dodatkowy LRU do 16 MiB web/desktop, 8 MiB mobile; najwyżej 4/2 rozgrzane widoki, pozostałe to metadane do ponownego odczytu |
| Edytory i szkice | Jeden aktywny edytor; do 4 MiB baz i szkiców na klienta, liczonych łącznie we wszystkich odwiedzonych wątkach; po limicie trzeba zapisać lub porzucić wskazany szkic |
| Drzewo i tokeny | Osobne LRU: drzewo 2 MiB web / 1 MiB mobile; tokeny 4 MiB / 2 MiB; przekroczenie usuwa nieobserwowane czyste wpisy, nigdy szkic |

Limity treści mierzymy w bajtach UTF-8 baz i szkiców; nie udają limitu całego heapu.
Nie dublujemy stringów bazowych pomiędzy zakładką, edytorem i cache. Nieaktywny
edytor zachowuje model dokumentu/undo w ramach budżetu, ale oddaje DOM i obserwatory.
Odtworzenie z samych metadanych nie obiecuje historii undo. Stan dirty jest zawsze
przypięty w pamięci i nie podlega LRU. Limit 12 kart nie oznacza 12 działających edytorów.

Cache workspace'u jest dodatkowy względem ograniczonego cache historii. Nie
kopiujemy snapshotów transkryptu do kart ani nie mnożymy zestawu warming przez
liczbę otwartych kart. Raport pamięci obejmuje sumę obu mechanizmów i ich rozbicie.
Aktywacja pliku/modułu daje interakcji pierwszeństwo przed warming; ukrycie Thread
nie uruchamia drugiej subskrypcji, a tło nadal respektuje foreground i stan łącza.

Rozmowa bieżącego wątku zachowuje zamontowany composer i stan kotwicy, ale ukryty
feed jest `inert`, bez timerów, animacji i pracy layoutu. Istnieje jeden `WatchThread`
dla bieżącego wątku, nie jeden na zakładkę. W trakcie oglądania pliku pracę agenta
sygnalizuje stały slot zakładki `Thread`. Oczekujące pytanie lub zgoda dodają licznik
i akcję `Open thread`; nie przełączają samoczynnie i nie kradną fokusu edytora.

### Lokalność i adresy

**Stan widoku jest per urządzenie, nie synchronizuje się.** Nie dodajemy pól
zakładek do `UserSettings`, snapshotów ani wspólnej konfiguracji linked computers.
Web/desktop rozszerzają istniejące `DevicePreferences` / `client-state/device-view`,
w zakresie `clientPreferencesScope` i właściciela. Mobile używa istniejącego pliku
preferencji w zakresie parowania i pinu. Dwa urządzenia zaczynają z własnym układem.
Po utracie storage pozostaje działająca sesja i informacja o braku zapisu preferencji.

Wiele okien na jednym urządzeniu nie przejmuje sobie aktywnej zakładki: zapisane
metadane są bazą przy nowym otwarciu, a bieżąca sesja nie stosuje cudzych zdarzeń
storage do fokusu. Odtwarzamy najwyżej aktywny moduł; nie uruchamiamy wszystkich
odczytów po starcie. Zmiana konta/połączenia czyści wykonawców i cache treści.
Unpair, unlink i odmowa uprawnień usuwają metadane i treści danego zakresu.

Istniejący adres `?pr=…` otwiera kartę PR i jest ważniejszy niż zapisany aktywny widok.
Jawna akcja `Copy file link` może kodować id wątku, ścieżkę względną i zakres linii;
nie publikuje układu kart ani absolutnej ścieżki komputera. Adres nie przyznaje praw.
Nie zmieniamy URL przy każdym kliknięciu karty; historia Wstecz zachowuje nawigację
do wątku i świadomie otwartych linków, bez dziesiątek wpisów po przeglądaniu drzewa.

### Klawiatura i dostępność

Nowe komendy trafiają do wspólnego `@canopy/domain/design/keybindings` (reeksport w `@canopy/ui/keybindings`) i istniejącej palety.
Dodajemy konteksty workspace/file oraz wykrywanie kolizji; obecne `Mod+K`, `Mod+B`,
`Mod+Shift+O`, skróty modeli i cytowania zachowują znaczenie. Desktop domyślnie
zamyka aktywną kartę przez `Mod+W` (`⌘W` na macOS, `Ctrl+W` na Windows/Linux),
a `Ctrl+Tab` / `Ctrl+Shift+Tab` przełącza karty także przy fokusie w composerze
lub edytorze. Przeglądarka zachowuje własne `Mod+W` i `Ctrl+Tab`; ustawienia
skrótów desktopu i webu korzystają z odrębnych wartości domyślnych.

| Akcja | Proponowany skrót / dostępna alternatywa |
| --- | --- |
| Wybór zakładki | Left/Right, Home/End w `tablist`; Enter/Space aktywuje, bez uruchamiania odczytu samym fokusem |
| Następna/poprzednia karta | Desktop: `Ctrl+Tab` / `Ctrl+Shift+Tab`; także web: `Alt+PageDown` / `Alt+PageUp`, również w polach tekstowych; menu `More tabs` dla ukrytych kart |
| Zamknięcie | Desktop: `Mod+W` zamyka aktywną kartę pliku lub modułu; stała karta rozmowy pozostaje otwarta. Delete przy fokusie nagłówka karty, menu i paleta; dirty guard zawsze działa |
| Zapis i linia | `Mod+S` zapisuje szkic edytowalnego pliku; `Mod+G` tylko przy fokusie viewera/edytora, otwiera `Go to line` |
| Podsumowanie i Files | `Toggle thread details` i `Toggle Files` w palecie; Escape w karcie podsumowania zwija ją do pigułki |

Przestawianie kart ma akcje menu bez gestu; drzewo ma semantykę tree/treeitem,
strzałki, Home/End i ogłaszanie rozwinięcia. Wirtualizacja utrzymuje fokusowany
wiersz w oknie. Zakładki mają `aria-controls`, `aria-selected` i roving tabindex;
przy zamknięciu fokus przechodzi na wybraną kartę. Numery linii nie wchodzą do
kopiowanego kodu. Cel linku ogłaszamy raz, np. `Lines 31–40`, bez ogłaszania każdej linii.

## 4. Zakładki PR i zadań

Poza plikami workspace zna dwa rodzaje zakładek: pełny PR (`pull-requests`) i wynik
zadania w tle (`tasks`). Otwiera je wiersz w podsumowaniu, nigdy osobny picker.
Pełny panel PR zachowuje wewnętrzne Summary/Timeline/Code; nie stają się osobnymi
zakładkami workspace'u. Zapisane zakładki dawnych modułów (`files`, `connectors`) nie
są odtwarzane. Podsumowanie i pełna karta PR współdzielą query i wynik w toku;
nie montują dwóch pollerów PR ani dwóch `GetThreadPanel`. W web/desktop karta PR
pokazuje ikonę stanu (open, draft, merged, closed) z kropką checków, a karta pliku
znak typu pliku (#806); stan jest też w tooltipie i dostępnej nazwie.

Granice web: `ThreadWorkspace`, `WorkspaceTabs`, `WorkspaceFrame` (siatka z kolumną
Files/Preview), `WorkspaceSidePanel`, `WorkspacePreview` (wspólny podgląd panelu i karty), `ThreadSummary` (karta i pigułka, `SummaryLayout`)
z treścią `ThreadPanel`; w Files: `WorkspaceTree`, `WorkspaceFile` i adapter
edytora. Reużywamy `PanelRow`, `Popover`, `Dialog`, `DropdownMenu`,
`ResizeHandle`, wirtualizatora i tokenów kodu. Mobile ma analogiczne hosty z
`Sheet`, `FlatList`, natywnym edytorem i istniejącym transportem Connect.

## 5. Moduł Files

### Korzeń, drzewo i stan Git

Domyślny korzeń to **rzeczywisty `threads.cwd`**. W osobnym worktree pokazujemy
worktree, nie główny checkout. Nazwa komputera i względny breadcrumb są dostępne
w Files; pełną ścieżkę można skopiować. Moduł komputera nie daje dostępu do całego
dysku. Inny workspace lub worktree wymaga istniejącego wątku z właściwym zakresem,
a przyszły eksplorator komputera osobnej decyzji i autoryzacji.

Pierwsze otwarcie czyta tylko bezpośrednie dzieci korzenia. Rozwinięcie katalogu
czyta jedną stronę jego dzieci; brak rekurencyjnego prefetch. Spłaszczone rozwinięte
wiersze są wirtualizowane: widoczne plus najwyżej po 10 z każdej strony, łącznie
do 120 web / 80 mobile. Długi katalog ma `Load more`, nie tysiące ukrytych węzłów.
Zwinięcie anuluje niezakończony odczyt nieużywany przez innego odbiorcę.

Sortujemy katalogi przed plikami, po nazwie, **w obrębie wczytanych wpisów**.
Nie obiecujemy globalnego sortowania jeszcze nieodczytanego katalogu. Kolejne
strony zachowują kotwicę po ścieżce. Worker używa ograniczonego iteratora katalogu,
nie pełnego `readdir`/rekurencyjnego manifestu dla uzyskania sortowania. Kursor
wygasa, gdy enumeracja traci spójność; wtedy odnawiamy tylko widoczne strony.

`SearchFiles` pozostaje szybkim fuzzy pickerem ścieżek, nie substytutem drzewa
i nie wyszukiwaniem treści. Pokazujemy jego obecne limity i niepełność. Ukryte
i ignorowane katalogi są domyślnie zwinięte/pominięte; jawny przełącznik `Show ignored files`
dotyczy tylko listowania na żądanie. Symlink ma osobny typ; nie rozwijamy go rekurencyjnie.

Git status: M/A/D/R/U/? z dostępną etykietą, kolor jedynie pomocniczy. Czyste pliki
mają zwykły tekst; ignorowane są stonowane. Obie strony rename mają ścieżkę,
a usunięty plik jest wirtualnym, nieotwieralnym wpisem statusu do najbliższej
rewalidacji. Status katalogu jest agregatem z ograniczonego zapytania Git;
brak pełnych danych to `Status unavailable`, nie „clean”. Nie wykonujemy
`git status` osobno dla każdego pliku. Bez repo drzewo nadal działa.

Odczyty Git dla statusu, diffu i listowania (`git status`, `git diff`, `rev-parse`) nie
uruchamiają kodu z konfiguracji repozytorium: hooki są wyłączone (`core.hooksPath`),
nie działa `core.fsmonitor`, zewnętrzny diff, textconv ani filtry `clean`/`smudge`/`process`
z konfiguracji (są nadpisywane przed odczytem plików roboczych), status nie wchodzi do
brudnych submodułów (`--ignore-submodules=dirty`), a podmieniane obiekty i leniwy fetch są
wyłączone. Historia, zwykłe zmiany, rename i linked worktrees są widoczne jak dotąd.
Równoczesne żądania tego samego statusu współdzielą cały odczyt. Przy nowym skanie worker
w jednym slocie Git kolejno odczytuje aktualną konfigurację filtrów i uruchamia status.
Trafienie w cache gotowego wyniku obsługiwane jest bez uruchamiania procesu.
Świadome polecenia użytkownika i agenta (commit z hookami, checkout z filtrami) nadal
używają konfiguracji projektu: ograniczenie dotyczy wyłącznie samodzielnych odczytów
przy otwarciu panelu.

### Odczyt, edycja i koszty podświetlania

Zachowujemy limit odczytu do podglądu **2 MiB**, edycji **400 KiB** i wyłączony zapis/usunięcie
przy `truncated` albo pustym hashu. Sprawdzamy również limit nowej treści oraz
rozmiar body protobuf JSON przed wysłaniem; rozmiar po base64/escapowaniu może być
większy. Brak podnoszenia limitów BFF w ramach nowego layoutu.

Edytowalny tekst otwiera od razu edytor, bez trybu `Edit`. Zapis i porzucenie zmian
pozostawiają edytor otwarty; dopiero pierwsza zmiana przypina kartę preview.
Czysty dokument może zostać usunięty z cache. Binaria, obrazy, pliki ucięte,
przekraczające limit edycji lub bez prawa zapisu oraz pliki innego komputera
i workera offline pozostają tylko do odczytu. Utrata dostępności nie usuwa szkicu.

Viewer tekstowy wirtualizuje linie z małym overscanem. Najpierw pokazuje zwykły
tekst, potem tokeny w tych samych wymiarach. Wszystko, co wyznacza ramkę, jest znane przy
pierwszym renderze z jednego przejścia po tekście (`@canopy/syntax/layout`): liczba linii,
najdłuższa linia i rozmiar. Gutter ma co najmniej 3 cyfry (pliki do 999 linii mają tę samą
szerokość), dłuższy plik dostaje szerokość z liczby linii od razu; decyzja o zwykłym tekście
i wysokość przewijania nie zmieniają się po zakończeniu indeksowania. Kolorowanie zmienia
tylko kolory. Komunikat o przygotowaniu pojawia się dopiero po 300 ms indeksowania.
Web przygotowuje kolejne partie do 200 linii w tle, także dla dużych plików.
Tokeny pozostają w cache wersji dokumentu (budżet 8 MiB szacowanych danych tokenów
w wykonawcy); przewinięcie nie usuwa tokenów ani nie uruchamia tokenizacji ponownie.
Linia ponad 2 000 znaków lub wyczerpanie budżetu zatrzymuje kolorowanie dalszego
tekstu z informacją; nie zwiększa limitu odczytu. Nieznany język pozostaje czytelny.
Mobilny viewer zachowuje próg plain text 200 KiB/10 000 linii i jawne włączenie kolorów.

Web/desktop: jeden leniwy Web Worker z obecnym silnikiem JavaScript, gramatyki według
rozszerzenia i tokeny `--code-*`. Nie przenosimy runtime'u highlightera do początkowego
bundla wątku. Zadania zawierają rewizję dokumentu i id żądania; stare wyniki są
odrzucane. Tokenizacja zachowuje stan gramatyki między ograniczonymi fragmentami,
bo linia wewnątrz komentarza wieloliniowego wymaga wcześniejszego kontekstu.
Bez checkpointu najpierw zwykły tekst; nie skanujemy synchronicznie całego prefiksu.
Zadanie przekraczające 100 ms jest anulowane, a worker może zostać odtworzony.

Edytor pozostaje leniwy. Adapter edytora stosuje dekoracje tokenów z tego
samego wykonawcy, bez drugiego pełnego parsera synchronicznego na głównym wątku.
Wpisanie znaku natychmiast aktualizuje tekst/undo; dekoracje dochodzą po krótkim
opóźnieniu wykonawcy, ze sprawdzeniem rewizji. Nie przesyłamy całej treści na każdy znak.
Zmiana unieważnia tokeny od zmienionej linii; wykonawca wraca do checkpointu
gramatyki i odbudowuje sufiks partiami. Dekoracje okna powstają synchronicznie
z cache, bez debounce i żądania kolorów podczas scrolla.
Wirtualizację, IME, selekcję, Tab i undo trzeba zweryfikować przed uznaniem
tego adaptera za gotowy; istniejąca konfiguracja edytora tego jeszcze nie zapewnia.

Mobile: natywny viewer renderuje okna tokenów semantycznych, bez osadzania HTML.
Proponowane ograniczone RPC tokenizacji opisuje §6: pracę wykonuje osobny wykonawca
workera komputera, a telefon mapuje role na paletę. Nie wysyła kodu do dostawcy LLM.
Przed kolorami i przy niedostępnej tokenizacji tekst pozostaje widoczny.
W v1 edycja pozostaje natywnym `TextInput` z kolorowanym **podglądem** wybieranym
przez `Preview changes`; bez kolorowania podczas samego pisania. To świadoma
różnica prezentacji względem desktopu, **zaakceptowana dla v1**. Otwieranie,
edycja, zapis, konflikt, linie, zakresy i drzewo mają pełny parytet. Kolorowanie
podczas pisania na telefonie pozostaje poza zakresem v1.

### Binaria, obrazy i duże pliki

W web i desktopie karta pliku odtwarza rozpoznane po zawartości MP4, WebM i MOV,
również powyżej 2 MiB. Dostępność kodeka zależy od odtwarzacza na urządzeniu.
Przeglądarka pobiera metadane przy otwarciu karty i żąda zakresów bajtów
podczas odtwarzania i przewijania. Plik może leżeć na zdalnym workerze
z obsługą `thread_file_download_v1`.

Rastrowe PNG/JPEG/WebP/GIF/AVIF tylko po sniffingu typu i sprawdzeniu rozmiaru,
z wymiarami i rozmiarem w stopce. Limit dekodowania: 16 megapikseli i jedna aktywna
bitmapa; nie animujemy GIF w tle. Po przekroczeniu limitu web i Desktop pokazują
metadane i instrukcję otwarcia na komputerze wątku. Zwalniamy object URL i bitmapę
przy dezaktywacji. Dla SVG i HTML pokazujemy źródło, nigdy aktywny dokument.
W webie i Desktopie pozostałe archiwa, PDF i inne binaria poza modelami 3D
pokazują metadane bez edycji i bez automatycznego pobierania zasobów.

Na telefonie karta PDF, dokumentu biurowego lub dużego obrazu udostępnia
[podgląd systemowy i pobranie oryginału](mobile.md#akcje-pliku). iOS używa
Quick Look, a Android otwiera plik w wybranej aplikacji. Jeśli urządzenie
nie obsługuje formatu, nadal można zapisać plik. Limit 2 MiB dotyczy treści
wyświetlanej bezpośrednio w karcie. Większy plik telefon pobiera na żądanie
zakresami z kontrolą wersji.

Tekst ponad 2 MiB ma jawny napis `Showing the first 2 MB` i pozostaje read-only.
Cel linii poza odczytanym prefiksem nie udaje sukcesu: `This line is outside the preview.`
z akcją `Go to line` w dostępnym zakresie. Odczyt dowolnego okna wielkiego pliku,
pełne pobieranie i nowy indeks linii pozostają poza v1, zamiast skanować gigabajty
dla jednego linku. Lokalne `Open in default app` działa tylko przy istniejącym
`onThisComputer`; nigdy nie otwiera aplikacji na odległym komputerze.

### Modele 3D

Status gałęzi rozwojowej (2026-12-13). Web, Desktop, iOS i Android korzystają
z tego samego podglądu siatek i scen. Dostępność w wydaniach zależy od kanału.

Po powiadomieniu o zmianie karta pliku ponownie sprawdza dostęp i metadane.
Jeśli źródło, wersja i parametry podglądu pozostały takie same, zachowuje
bieżącą scenę i kamerę. Jawne przeładowanie nadal odświeża pliki towarzyszące,
w tym tekstury. Parser FBX przechowuje drzewo pliku, powiązania i scenę tylko
w obrębie pojedynczego importu, także gdy import kończy się błędem.

Pliki `.stl` (binarne i ASCII), `.obj`, `.3mf`, `.glb`, `.gltf` i `.fbx` otwiera się w **Files**
lub przez link z wiadomości agenta, np. `[gear.stl](./gear.stl)`.
Na telefonie link otwiera model w karcie pliku. Dla tekstu **View source**
pokazuje źródło, a **Preview 3D** pozwala obejrzeć również niezapisane zmiany.
Link do linii otwiera tekst. Dotknięcie załącznika otwiera jego zapisaną wersję
na pełnym ekranie z akcją zapisu lub udostępnienia.

Na iOS i Androidzie **Preview 3D** przy udanym wywołaniu `show_model` otwiera
widok z tego miejsca rozmowy. **Open 3D model** w menu wątku otwiera ostatni
widok agenta. W obu przypadkach **Follow agent** działa na pełnym ekranie
i kończy się po jego zamknięciu. **Refresh model** ponownie pobiera model
z plikami towarzyszącymi. Widok pliku korzysta z istniejącej obserwacji zmian
w **Files**. Wczytanie historii nie otwiera podglądu.

Na webie i Desktopie w [rozmowie](transcript.md#6-frontend) **Preview 3D** rozwija model pod
wiadomością, a **Hide preview** zamyka go. Zwykłe kliknięcie linku nadal
otwiera plik zgodnie z ustawieniem urządzenia. Dla ścieżek z wiadomości
Canopy odczytuje bieżącą wersję z dysku. Po kolejnym zapisie w katalogu wątku
rozwinięty podgląd sygnalizuje zmianę. **Refresh model** wczytuje nową
wersję. Dla siatek do druku zachowuje ustawienie kamery. Załącznik pokazuje wersję z chwili
wysłania i ma osobną akcję pobierania.

- Przeciągnięcie obraca model, Shift z przeciągnięciem przesuwa widok,
  a gest szczypania i przyciski powiększenia zmieniają skalę. Kółko myszy
  w karcie pliku zmienia skalę, a w rozmowie przewija wątek. Po ustawieniu fokusu
  na modelu działają strzałki, `+`, `-` i `Home` (jak **Reset view**).
- **Solid** pokazuje powierzchnię, **Wireframe** krawędzie trójkątów.
  W trybie **Solid** oświetlenie jest domyślnie włączone. Wyłączenie **Lighting**
  nadaje całej powierzchni jednolity kolor bez cieniowania. Siatka nie korzysta
  z oświetlenia. Po powrocie do **Solid** przywracamy poprzednie ustawienie.
  Zmiana oświetlenia zachowuje położenie kamery i nie wymaga pobierania modelu.
  Wymiary to rozpiętość wzdłuż X, Y, Z przed obrotem kamery. 3MF podaje
  jednostkę modelu (domyślnie mm). STL i OBJ nie określają jednostki.
  Dla OBJ dzielimy wielokąty, także wklęsłe, na trójkąty.
  Dla 3MF składamy obiekty i transformacje z sekcji `build`, również z części
  wewnątrz archiwum. Wybór **Materials** wczytuje kolory powierzchni
  i osadzone tekstury PNG lub JPEG. Dla OBJ wczytuje lokalne biblioteki MTL,
  kolor `Kd` i mapę `map_Kd` z koordynatami UV. Materiały nie zmieniają
  wymiarów siatki.
- Dla tekstu **Source** otwiera dotychczasowy edytor lub podgląd do 2 MiB.
  Link do linii i niezapisane zmiany otwierają źródło. **3D** pokazuje także
  szkic przed zapisem. Po zmianie na dysku obserwacja pliku odświeża czysty
  model w karcie pliku. Szkic zachowuje ochronę przed konfliktem.

#### Tacki i profil druku 3MF

W webie, Desktopie i na telefonie **View profile** pokazuje dane odczytane
z projektu, m.in. drukarkę i jej profil, dyszę, proces, wysokość warstwy, rodzaj
i rozmiar płyty oraz filamenty z kolorami. Pokazuje też nazwy tacek i liczby
przypisanych instancji. Canopy nie zgaduje profilu na podstawie nazwy pliku.

Dla modelu w milimetrach z zapisanym obrysem stołu widok domyślny to **Build plate**
lub **All plates**. Menu widoku pozwala wybrać pojedynczą tackę. Jej numer widać
przy przedniej krawędzi. Można obracać i powiększać układ. Przy jednym filamencie
bryły mają jego kolor, jeśli projekt go podaje. Widok nie symuluje ścieżek dyszy
ani zmian filamentu. **Solid**, **Wireframe**, **Materials** i **CAD** nadal
obejmują całą geometrię bez stołu. Jawny wybór widoku przez agenta ma pierwszeństwo.

Czytnik obsługuje pola z `Metadata/project_settings.config` i przypisania
z `Metadata/model_settings.config` oraz podstawowe ustawienia z `Metadata/Slic3r_PE.config`.
Dla wielu tacek stosuje układ Bambu Studio i OrcaSlicera. Kolejne kolumny biegną
wzdłuż X, wiersze wzdłuż ujemnego Y, a odstęp wynosi 20% szerokości lub głębokości
stołu. Numery obiektów i ich kolejnych wystąpień wskazują elementy sekcji `build`.
Widok wszystkich tacek zachowuje też obiekty bez przypisania. Bez listy tacek
sam obrys wyznacza jeden stół. Bez obrysu lub przy błędnych przypisaniach
pozostaje zwykły widok modelu. Pliki ustawień mają limit 2 MiB każdy, a lista
tacek do 64 pozycji.

W Desktopie [**Send to**](desktop.md#otwieranie-projektów-3mf) otwiera w wybranym
programie tymczasową kopię całego pliku, również gdy widać jedną tackę. Dotyczy
to też załączników i plików zdalnych. Canopy nie rozpoczyna druku. **Download 3MF**
zapisuje cały projekt i jest dostępne także w przeglądarce.

#### Sceny, szkielet i animacje

GLB, glTF i FBX otwierają się w trybie **Materials**. Dla modeli z teksturami
i animacją najłatwiej przesłać samodzielny GLB. Importer glTF obsługuje
materiały PBR i używa dołączonych dekoderów Draco, Meshopt i KTX2.
W FBX wygląd zależy od obsługi materiałów przez Three.js. Odczyt dużego
FBX może na chwilę zająć główny wątek przeglądarki.

- **Scene** otwiera hierarchię i wyszukiwanie. Kliknięcie obiektu na modelu
  albo jego nazwy wybiera węzeł. **Focus** kadruje zaznaczenie, **Isolate**
  pokazuje je osobno, a **Show all** przywraca widoczność ukrytych części.
- **Rig** nakłada na model połączenia i stawy. W trybie **Weights** wybór
  kości pokazuje jej wpływ na wierzchołki w skali od 0 do 1. Bez wybranej
  kości widoczna jest największa waga dla każdego wierzchołka.
- **Lighting** steruje cieniowaniem, odbiciami studyjnymi, cieniami i mocą
  światła w trybach **Materials** i **Solid**. Podgląd korzysta z własnych lamp.
- Dla sceny z animacjami pasek pod modelem pozwala wybrać klip, uruchomić
  lub zatrzymać odtwarzanie, zmienić prędkość i zapętlenie. Przeciągnięcie
  suwaka zatrzymuje ruch na wybranym czasie. Przyciski obok odtwarzania
  przesuwają czas o 1/30 s niezależnie od częstotliwości klatek źródła.
  Samo otwarcie pliku pokazuje pierwszy klip w pauzie. Gdy widok znika
  z ekranu, odtwarzanie wstrzymuje się do jego powrotu.

#### Panel 3D i rysunek wymiarowy

Ikona panelu przy modelu w wiadomości lub w karcie zapisanego pliku otwiera
podgląd obok rozmowy. Na wąskim ekranie panel zajmuje całe okno.
Można też wybrać **3D** obok **Files**, **Diff** i **Preview**.
Po pierwszym wywołaniu [`show_model`](agent-bus.md#podgląd-modelu-3d-show_model)
przez agenta przycisk **3D** w nagłówku wątku otwiera ostatni widok.

**Follow agent** jest domyślnie wyłączone. Po włączeniu panel przechodzi do
ostatniego widoku agenta, a następnie reaguje na jego kolejne polecenia,
również po wysłaniu nowej wiadomości w tym wątku. Agent może zmienić model,
rzut, obrót, powiększenie, oświetlenie i opis. W scenach może też wybrać
węzeł, pokazać szkielet i sterować odtwarzaniem. Po zapisie pliku może zlecić
odświeżenie. Wyłączenie śledzenia pozostawia bieżący widok. Zamykanie panelu,
przejście do innego panelu lub zmiana wątku kończy śledzenie. Samo otwarcie
historii nie pobiera modeli. Włączone ograniczenie ruchu pomija animację obrotu.

Dla STL, OBJ i 3MF **CAD** we wszystkich trzech miejscach pokazuje rzut prostokątny z liniami
wymiarowymi. Dostępnych jest sześć kierunków, domyślnie widok z góry.
Wymiary X, Y i Z wynikają z granic geometrii. Dla STL i OBJ zakładamy mm
(`assumed`), chyba że agent podał jednostkę (`agent`). To interpretacja liczb
z pliku, bez przeskalowania geometrii. W 3MF zawsze obowiązuje jednostka pliku.

- **Mesh** pokazuje wynik z siatki, **Target** wartość z planu agenta,
  a **Difference** wynik pomniejszony o cel. Domyślna tolerancja bezwzględna
  wynosi 0,1 jednostki. Porównujemy wartości przed zaokrągleniem do wyświetlenia.
- Agent może też wskazać do sześciu punktów w układzie modelu i osie pomiaru.
  Wybór nazwy w tabeli zaznacza odcinek na rysunku i w razie potrzeby zmienia rzut.
  Mierzymy od najbliższego przecięcia siatki po jednej stronie punktu do
  najbliższego po drugiej. Brak jednoznacznego wyniku daje **Unknown**.
  Jeden odcinek mierzy szerokość otworu lub grubość ścianki tylko w tym miejscu.
  Nie potwierdza kształtu całego otworu, drożności ani dokładności wydruku.
- Podgląd używa bieżącego pliku i planu z wczytanej historii. Po zmianie geometrii
  warto zweryfikować położenie punktów. Rzut i tabela nie edytują modelu.

#### Zasoby podglądu

Three.js ładuje się dopiero po otwarciu widoku 3D. Łączny limit źródła i plików
towarzyszących wynosi 100 MiB. Klient pobiera do 48 różnych plików z katalogu
modelu lub jego podkatalogów, najwyżej cztery naraz. Obsługuje bufory BIN,
biblioteki MTL i obrazy. Pomija ścieżki bezwzględne, przejścia przez `..`
i adresy sieciowe. Załączniki muszą zawierać wszystkie zasoby. Zmiana samej
tekstury wymaga odświeżenia modelu. Brak tekstury może pozostawić widoczną
geometrię, a brak wymaganego bufora uniemożliwia otwarcie sceny.

Na telefonie Metro dołącza lokalny podgląd wraz z dekoderami i kodem workera.
Izolowany WebView uruchamia skrypt sprawdzony przez CSP, bez połączeń z siecią
i dostępu do plików urządzenia. Klient natywny pobiera dane przez sparowane
połączenie, weryfikuje rewizję kolejnych zakresów i ścieżki zasobów względem
katalogu modelu. Przekazuje po jednym fragmencie do 128 KiB i czeka na
potwierdzenie. Zamknięcie lub przejście aplikacji do tła przerywa odczyt
i zwalnia WebView. Po powrocie do aplikacji widoczny model ładuje się ponownie.

Web Worker czyta STL, OBJ i 3MF, sprawdza granice i przekazuje bufory
geometrii bez kopiowania. Limit siatki indeksowanej wynosi 1 500 000
wierzchołków, a całego widoku 1 350 000 trójkątów. Ściana OBJ może mieć
do 4096 wierzchołków. W 3MF rozpakowujemy pliki modeli, relacje główne,
ustawienia druku i używane tekstury (łącznie do 96 MiB). Głębokość złożeń ograniczamy do 32,
a liczbę instancji do 10 000. Dla scen obowiązują też limity 10 000 węzłów,
256 klipów i 128 obrazów. Jeden obraz może mieć do 16 777 216 pikseli,
a wszystkie tekstury razem do 33 554 432 pikseli.

Widok rysuje klatki podczas ruchu i po zmianie ustawień lub rozmiaru.
Zamknięcie zwalnia zasoby GPU i przerywa odczyt. W pamięci klienta może
zostać ostatnia geometria do druku z początkiem tekstu lub plik główny sceny
(do 16 MiB, dla tej samej rewizji). Samo oglądanie nie zapisuje kopii
modeli ani wygenerowanych podglądów na dysku.
[Przesyłanie modelu](ui-api.md#pliki-wątku)

### Linie, zakresy i ponowne otwarcie

Wspólny parser zwraca `{ path, startLine?, endLine?, column? }`. Akceptuje
`path:31`, `path:31:4`, `path:31-40`, `path#L31`, `path#L31-L40` i `path#L31-40`
w inline code i lokalnym linku Markdown. Nie zmienia obsługi URL HTTP(S).
Litera dysku w ścieżce nie jest numerem linii. Procentowe kodowanie dekodujemy raz;
NUL, segmenty `..` i nieprawidłowe URI są odrzucane na granicy API.
Pliki spoza korzenia otwieramy przez pełną ścieżkę lub `~/…`.
Nieprawidłowa/odwrócona pozycja otwiera plik z informacją i `Go to line`, bez
odejmowania 1 od niezweryfikowanej wartości. Numeracja jest od 1, zakres jest domknięty.

Po otwarciu przewijamy pierwszy wskazany wiersz pod toolbar, z kontekstem kilku
linii. Zakres ma stonowane tło i znak w gutterze; zostaje do nowego celu lub
`Clear line highlight`, bez pulsowania i bez zmiany szerokości tekstu. Ponowne
otwarcie tej samej karty zmienia tylko cel; zachowuje edycję, undo i dirty.
W dirty pliku pokazujemy `Line numbers refer to the saved file` i najbliższy
zmapowany wiersz; nie twierdzimy, że zmieniony kod nadal odpowiada źródłowemu linkowi.

`Go to line` przyjmuje `31`, `31:4` lub `31-40`, ma walidację zakresu dostępnego
tekstu i pole 16 px na telefonie. Poza EOF informuje o liczbie linii i proponuje
ostatnią, zamiast po cichu podmieniać cel. W Markdown link do linii wybiera Source,
bo Rendered nie ma stabilnych numerów źródła. Zawijanie nie zmienia numeracji.

### Konflikty i niedostępność

`expected_sha256` z ostatniego pełnego odczytu pozostaje warunkiem zapisu/usunięcia.
Zdarzenie zmiany pliku oznacza bazę jako nieaktualną, ale jej nie zastępuje podczas
edycji. Konflikt zachowuje tekst, oferuje `Compare changes`, `Copy changes` oraz
`Discard and reload` z potwierdzeniem. Nie ma automatycznego force overwrite.
Konflikt ma typowany kod domenowy, nie rozpoznawanie po angielskiej treści błędu.

Obecny worker porównuje hash przed zapisem; nie jest to atomowy filesystem CAS
wobec dowolnego zewnętrznego procesu. Implementacja serializuje własne mutacje
per ścieżka i ponawia kontrolę przy zapisie. Nie obiecujemy pełnej ochrony przed
równoczesnym zapisem obcego programu. Niepewny wynik sieciowy wymaga odczytu
i porównania; automatyczny replay zapisu/usunięcia jest wykluczony.

Kwalifikowane id trafia istniejącą trasą do domu, tam do właściwego workera.
Offline pozostawia widoczne wcześniej odczytane treści w pamięci, oznaczone jako
ostatni odczyt; nie udaje dostępu do dysku. Nowy plik pokazuje
`Available when {computer} is connected`. Można zachować lokalny szkic, lecz Save,
Delete i zmiana gałęzi są wyłączone. Reconnect rewaliduje tylko aktywny plik
i widoczne katalogi; nie zapisuje automatycznie. Usunięty/przeniesiony worktree
ma osobny stan, nie błąd „file not found”. Zmiana korzenia lub domu unieważnia
klucze kart; szkic starej lokalizacji pozostaje do skopiowania i nigdy nie zapisuje
się do nowego korzenia samoczynnie. Przełączenie gałęzi wymaga najpierw rozstrzygnięcia
szkiców tego checkoutu i ponownej kontroli aktywności w gatewayu.

## 6. Kontrakty: reużycie i addytywne rozszerzenia

Poniższe nazwy nowych RPC/pól są propozycją. Numery należy przydzielić z wolnego
zakresu dopiero w implementacji. Nie renumerujemy istniejących pól, nie zmieniamy
ich znaczenia, nie dotykamy `proto/canopy/update/v1`. Capability zachowują
`WORKER_LINK_PROTOCOL = 1`, jeśli implementacja potwierdzi zgodność addytywną.
Każdy PR proto generuje kontrakty i zapewnia czyste `gen:check`.

### Istniejące ścieżki

| Potrzeba | Reużycie |
| --- | --- |
| Plik i rozstrzygnięcie ścieżki | `ReadThreadFile(ThreadFileRequest)` → `ReadFile(FileRequest)`; zachować `item_id`, `resolution`, `matches`, `search_incomplete`, hash i binaria |
| Edycja/usunięcie/aplikacja | `WriteThreadFile`, `DeleteThreadFile`, `OpenThreadFile`; żadnych nowych równoległych CRUD RPC |
| Szybkie otwarcie | `SearchFiles` z istniejącym scope wątku; linia jest stanem widoku, nie nowym RPC odczytu |
| PR, connectory i zadania | Obecne metody PR, `GetThreadPanel`, `SetThreadConnectorGrant`, harmonogramy i `WatchThread`; bez nowego ogólnego snapshotu workspace'u |
| Wybór workspace'u | Obecne `ListDirectory` nadal służy kreatorowi; nie reużywamy jego szerokiego zakresu absolutnych ścieżek jako drzewa wątku |

### `ListThreadDirectory`: ograniczone, nierekurencyjne strony

Żądanie: `thread_id`, względny `directory` (puste = cwd), `page_size` (domyślnie
100, maks. 200), nieprzezroczysty `page_token`, `include_ignored` i opcjonalna znana
rewizja. Brak `worker_id`, `roots`, dowolnego cwd i parametru rekursji od klienta.
Gateway wyprowadza je z wątku i właściciela, a worker ponownie sprawdza realpath.

Odpowiedź: `root_identity`, ścieżka względna, `directory_revision`, wpisy
`name/path/kind/size?/modified?/git_status`, następny kursor, kompletność i powód
ograniczenia statusu Git. Do **64 KiB zakodowanego protobuf wraz z kopertą** i
200 wpisów; mniejszy z limitów wygrywa. Długa nazwa nie uprawnia do przekroczenia
budżetu. Brak pełnych bajtów plików, diffów, absolutnych celów symlinków i manifestu.

Nowa nietrwała komenda workera `ListThreadDirectory` i osobny wynik, capability
`thread_directory_v1`. Iterator ma maks. 2 s pracy na żądanie; następny token może
kontynuować niedokończony odczyt. Najwyżej 8 iteratorów / 2 MiB metadanych na worker,
TTL 30 s i jawny `CURSOR_EXPIRED` bez automatycznego restartu całego drzewa.
Kursor jest związany z owner/thread/root/directory/filtrami i epoką workera;
obcy lub zmieniony zakres jest błędem. Przy zmianie katalogu worker unieważnia
sesję; klient odświeża tylko używane strony i zachowuje kotwicę po ścieżce.

Status Git jest jednym współdzielonym ograniczonym odczytem na checkout przez
process governor: timeout 2 s, najwyżej 1 MiB wyjścia, cache 2 s podczas aktywnego
modułu. Przekroczenie nie blokuje listowania: `git_status_complete=false`.
Moduł Files nie uruchamia tego odczytu przy wejściu do `Thread` ani gdy Files jest
zamknięty. Osobny odczyt **Local changes** działa tylko przy widocznym podsumowaniu
według sekcji [Podsumowanie wątku](#podsumowanie-wątku).

### Zmiany bez pełnego snapshotu

Proponowane `WatchThreadFiles` jest osobnym, nietrwałym streamem, capability
`thread_files_watch_v1`. Przyjmuje bounded zbiór obserwowanych katalogów/otwartych
plików (maks. 32 ścieżki), korzeń i ostatni kursor. Emituje wyłącznie
`directory_invalidated`, `file_changed`, `file_removed`, `root_changed` oraz checkpoint;
bez tekstów, drzew i powtórki transkryptu. Jedna współdzielona obserwacja na checkout,
bez rekursywnego watchera wszystkich plików. Git watch obejmuje również zmiany indeksu/HEAD.

Partia ma najwyżej 64 rekordy / 64 KiB. Kursor jest niezależny od trwałego seq
transkryptu i nie udaje gwarancji journala dysku. Ograniczony bufor 256 invalidacji
lub 256 KiB na obserwowany checkout służy krótkiej powtórce; przepełnienie lub
reconnect workera daje `revalidate_required` dla wskazanych obserwacji.
Klient ponawia tylko strony rozwiniętych katalogów i aktywny plik. Nigdy nie żąda
pełnego drzewa ani pełnej historii do naprawy. Anulowanie/ukrycie ostatniego
obserwatora zwalnia watcher, kolejkę i timer. Nie przenosimy invalidacji do bazy lustra.

Przed etapem watch działa jawne `Reload`, odświeżenie po własnej mutacji, końcu
tury i odzyskaniu fokusu, wyłącznie widocznego zakresu. To kompletna wcześniejsza
funkcja; nie obiecuje obserwacji zapisu zewnętrznego w czasie rzeczywistym.

### Kolory na telefonie bez pracy parsera na wątku UI

Proponowane `GetThreadFileHighlight` żąda jednej strony tokenów: `thread_id`,
rozstrzygnięta ścieżka, `expected_sha256`, start i liczba linii (maks. 200).
Opcjonalny bounded tekst szkicu (do 400 KiB, z uwzględnieniem limitu JSON) służy
wyłącznie jawnemu `Preview changes`, z lokalnym `draft_revision`.
Gateway nie zapisuje szkicu ani nie przekazuje go modelowi; worker traktuje go
jako dane. Wynik: hash/rewizja, zakres, role tokenów i offsety, `complete` oraz
`next_line`, do 64 KiB z kopertą. Nie zwracamy HTML, CSS, dowolnych nazw klas ani URL.

Capability `thread_file_highlight_v1`; osobny wykonawca CPU workera, jedna praca
naraz z timeoutem 100 ms i kolejką najwyżej 4 zadań per worker. Limity prefiksu,
stanu gramatyki i tokenów odpowiadają webowi; niepełny wynik pozostawia plain text.
Szybkie przewinięcie anuluje stary zakres. Checkpointy/cache tokenizacji: LRU do
8 MiB na worker, tylko dla obserwowanych plików, usuwane po zamknięciu ostatniego
odbiorcy lub 30 s bezczynności. To koszt odczytu na żądanie, nie synchronizacja plików.

### Gateway, BFF i połączone komputery

Nowe metody wymagają rejestracji w `GatewayService`, autoryzacji urządzeń,
routerze `routed.ts`, allowliście serwowanych metod domu i capabilities linked.
Proponowane capability domu odpowiadają trzem nowym funkcjom; ogłaszamy je tylko,
gdy metoda i routing działają. Przez relay wyłącznie jawnie dopuszczone odczyty
bez szkicu; żądanie z tekstem szkicu tylko trasą bezpośrednią do domu, jak zapis.
Nie stosujemy niejawnego rozszerzenia istniejącej allowlisty.

Web używa `GET /api/threads/:id/directory`, osobnego SSE `/files/events` oraz POST
`/files/highlight` dla bounded podglądu; mobile wywołuje te same RPC przez Connect.
Odczyty dyskowe i szkice mają `no-store`. Abort dociera do gatewaya, przez łącze
do workera i wykonawcy. Istniejące 32 KiB fragmenty transportu pozostają, ale nie
zastępują limitu całej odpowiedzi. Interaktywne RPC plików nie zajmują slotów
lokalnego streamu transkryptu; obowiązują istniejące oddzielne pule BFF.

Starszy gateway bez nowych metod: zakładki plików z obecnego read/write i brak
drzewa z jasnym powodem aktualizacji. Starszy worker: SearchFiles i dotychczasowy
viewer w zakładce, bez wysyłania nieznanych komend. Bez watch działa Reload;
bez tokenizacji mobile pokazuje plain text z informacją. Nie cofamy nowego
`WatchThread.sequence` ani synchronizacji zakresów do pełnych snapshotów.
Zmiana zakładki nigdy nie otwiera drugiego watcha historii.

## 7. Bezpieczeństwo i owner scope

Gateway sprawdza właściciela i bieżący dostęp do wątku **przed cache**, ustala
worker, cwd i korzeń, a dom powtarza kontrolę przy wywołaniu z linked computer.
Klient nie wybiera innego workera ani właściciela parametrem. Worker sprawdza każdy segment,
realpath i granicę korzenia drzewa także przy kontynuacji strony i przed mutacją.
Jawny podgląd istniejącego zwykłego pliku może wyjść poza korzeń, również przez
symlink/junction, zgodnie z prawami odczytu konta systemowego workera. Zwraca
kanoniczną ścieżkę, `read_only=true`, pusty `relative_path` i pusty `sha256`:
nie wchodzi do obserwacji workspace ani nie uprawnia do edycji lub usunięcia.
Zapis, usunięcie i akcje aplikacji systemowych zachowują granicę katalogów wątku.
Pętle, urządzenia, sockety i FIFO nie są odczytywane.
Wyścigi symlinków wymagają bezpiecznego otwarcia i kontroli uchwytu odpowiedniej
dla systemu; samo sprawdzenie tekstowego prefiksu nie spełnia kryterium.

Odwołanie urządzenia, unlink, usunięcie wątku lub utrata grantu zamykają aktywne
odczyty i usuwają cache zakresu. Po reconnect prawa są sprawdzane ponownie;
zapamiętana zakładka nie jest grantem. Ścieżka z wiadomości agenta nie upoważnia
do omijania uprawnień systemu plików ani wykonywania treści.

Treści traktujemy jako tekst/dane, bez wykonywania HTML/JS/SVG, z istniejącą
polityką bezpiecznych linków Markdown. Brak poświadczeń w DTO modułów, workerowych
tokenach składni i metrykach. Telemetria zawiera tylko kategorie, czasy, rozmiary
i liczniki; bez nazw plików, komputerów, prywatnych ścieżek, kodu i szkiców.

## 8. Wydajność: budżety i dowody

To **cele do zweryfikowania podczas implementacji**, nie wyniki tej propozycji.
Mierzymy osobno zimny i ciepły start, lokalny worker oraz zdalny dom przy kontrolowanym
RTT 100 ms i 10 Mbit/s. Bazą jest aktualny `dev` z tym samym fixture, buildem,
rozmiarem interfejsu i urządzeniem. Nowy shell nie może opóźnić istniejących operacji.

| Miara | Budżet początkowy |
| --- | --- |
| Początkowy JS wątku web | Przyrost ≤ 15 KiB gzip; 0 bajtów edytora/gramatyk do pierwszego użycia Files |
| Gotowość rozmowy i SSE | p95 nawigacji, dekodowania/reducera delt i pisania: brak regresji > 5% lub > 5 ms, zależnie od większej tolerancji; osobno raport wartości bezwzględnych |
| Przełączenie ciepłej karty | p95 do stabilnej treści/fokusu ≤ 50 ms web/desktop, ≤ 100 ms mobile; bez RPC, gdy wpis jest świeży |
| Pierwsze drzewo / plik 100 KiB | Lokalnie p95 ≤ 200 / 250 ms, zdalnie ≤ 600 / 800 ms do plain text; skeleton/loading dostępny w pierwszych 50 ms |
| Główny wątek podczas streamingu | p95 obsługi wejścia ≤ 50 ms, brak nowego zadania > 50 ms od parsowania składni; raport busy %, layout ms/s i lost frames, cel < 1% utraconych klatek przy 60 Hz |

Osobne granice zasobów: maks. 2 równoległe odczyty Files na klienta, jeden aktywny
edytor i wykonawca web, ograniczenia DOM z §5, pamięć/cache z §3. Po 20 cyklach
otwarcia/zamknięcia, po rozgrzewce i GC, retained heap nie rośnie o więcej niż
5 MiB web / 3 MiB natywnego runtime'u JS. RSS, heap JS i pamięć bitmap raportujemy oddzielnie;
limity cache nie dowodzą braku wycieku. Telefon w tle ma 0 timerów/pollerów Files.

### Plan pomiarów

1. Rozszerzyć istniejące deterministyczne fixture z `client-performance.md` poza
   realnymi danymi: 1000 tur, streaming 25 delt/s, 500 wątków, repo 100 000 ścieżek,
   katalog 10 000 dzieci, pliki 0/100/400 KiB i 2/20 MiB, linia 100 000 znaków,
   nieznany język, binaria i obraz ponad limit. Nie dodawać suite testów UI.
2. Zmierzyć markery od kliknięcia do shell/plain text/tokenów, Resource Timing,
   `PerformanceObserver` long tasks i trace profilera na web/desktop; sumy RPC/bajtów
   przez istniejące `CANOPY_SYNC_METRICS`. Udowodnić brak żądań dla zamkniętych
   modułów i brak pełnego drzewa/historii podczas reconnect.
   Osobno porównać obecne Thread current state visible, Warm cache hit,
   Background thread requests i Thread cache payload; zimny/ciepły workspace
   nie może ukrywać regresji nawigacji ani podnosić limitów dogrzewania.
3. Porównać przynajmniej trzy naprzemienne pary przed/po po 2 min, bez równoległych
   buildów i przy kontroli obciążenia. Osobno 30 min przełączania, undo, utraty
   połączenia i powrotu; heap snapshots po zamknięciu i odpięciu zakresu.
4. Na dwóch wspieranych platformach mobilnych, w tym słabszym telefonie, użyć
   profilera natywnego runtime'u JS i narzędzi platformy:
   opóźnienie pisania, liczba renderów, płynność przewijania, bitmapy, klawiatura,
   tło i pamięć procesu. Harness serwerowy nie jest dowodem wydajności urządzenia.
5. Do opisu implementacyjnego PR wpisać liczby przed/po, warunki, p50/p95,
   największe partie i niewykonane pomiary. Profile/logi/obrazy pozostawić poza
   repo. Niespełniony budżet blokuje rozszerzanie zakresu i wymaga naprawy.

Benchmarki, buildy i E2E nie są uruchamiane w etapie projektowym. Dalsze wykonanie
musi respektować aktualne granice zgody; E2E wymaga wcześniejszej zgody użytkownika.

## 9. Mobile, wąskie okna i ruch

### Te same pojęcia, inne powierzchnie

W web/desktop panel Files/Preview ma szerokość zmienianą uchwytem.
Panel dokujemy, gdy główna treść (po odjęciu lewego sidebara) ma co najmniej
46 rem; szerokość panelu pozostawia co najmniej 26 rem głównej treści.
Decyduje szerokość kontenera i Interface size, nie sam viewport.
Resizer zachowuje istniejącą klawiaturę;
zapis szerokości następuje po puszczeniu.

Przy węższej treści lewa nawigacja nadal staje się drawerem według obecnych reguł,
a przełącznik panelu otwiera Files/Preview w arkuszu na cały ekran.
Podsumowanie pozostaje pigułką w rogu wątku; poniżej 32 rem szerokości obszaru
otwiera arkusz zamiast popoveru. Zmiana progu
zamyka arkusze i zachowuje ich dane, nie ich otwartość.

Zakładki pozostają w jednym rzędzie z sygnetem i skróconym tytułem. Reguły overflow
z §2 utrzymują `Thread`, aktywną kartę ze skróconą nazwą i chip `+N` dla pozostałych.
Przy 320 px i powiększeniu 200%
nie powstaje poziomy scroll aplikacji; przewija się tylko kod bez wrap. Nawigacja,
pigułka podsumowania i przełącznik panelu nie znikają w overflow plików.

W `apps/mobile` przycisk nazwy aktywnej karty otwiera **tab switcher sheet**:
`Thread`, otwarte pliki/PR, dirty, zamknięcie i `Keep tab`, bez `Open module`.
Zmiana kolejności ma akcje `Move up` / `Move down`, nie wymaga drag. Nagłówek ma
dwa przyciski: `Thread details` otwiera arkusz podsumowania z tymi samymi sekcjami
co karta na webie (connectory, położenie, PR z `Link`/`Create`, sekrety,
harmonogramy, zadania w tle, lineage i subagenci), a `Files` — arkusz z drzewem.
Wiersz PR lub zadania otwiera pełny zasób jako kartę bieżącego wątku, bez nowego
wątku w nawigacji aplikacji. Arkusza modułów ani pickera modułów już nie ma.

Back najpierw zamyka najwyższy arkusz, potem wraca z pliku/modułu do `Thread`,
następnie opuszcza wątek. Nie zamyka przy tym zakładki ani szkicu; zamknięcie
karty jest osobną akcją. Nawigacja do innego wątku ma własny zestaw kart.
Zmiana orientacji przenosi ten sam stan do nowej powierzchni, bez podwójnego
montażu/odczytu. Rozmowa zachowuje kotwicę, szkic i kontekst IME.

Cele dotykowe mają minimum 48 dp; tekst i kontrolki korzystają z lokalnej skali,
pola mają co najmniej 16 px/dp. Arkusze uwzględniają safe area, klawiaturę,
czytniki ekranu i duże fonty. Drzewo jest wirtualną listą natywną, viewer listą
oryginalnych linii. Wrap, kopiowanie, Go to line, wybór zakresu i porównanie konfliktu
nie zależą od hover, prawego przycisku ani precyzyjnego przeciągania.

### Ruch i stabilność

Reużywamy `motion.ts` / `motion.css` i wspólnego `@canopy/ui`:
otwarcie nakładki `fast` 250 ms, zamknięcie `quick` 150 ms; panel `slow` / `medium`
400 / 350 ms; `smoothOut`. Mobile używa istniejącego `sheetSpring` na wątku UI.
Nie dodajemy biblioteki animacji ani osobnej skali czasów.

Panel Files/Preview i karta podsumowania animują się według §2 („Ruch”). Treść
panelu jest układana od razu w docelowej szerokości. Szerokość
Files jest wspólna dla urządzenia; Preview zachowuje szerokość w pamięci
strony. Zmiana wątku przywraca jego własny stan otwarcia i aktywny moduł panelu.
Przy reduced motion wszystkie te przejścia są natychmiastowe. Resize nie uruchamia
sekwencji przejść.

Przełączenie karty jest natychmiastowe, bez animowania całego dokumentu, blur kodu
ani płynnego scrolla do linii. Karta z wczytanym tekstem pokazuje go w tej samej klatce
(moduł czytnika jest wczytany raz dla wszystkich kart). Plik, który dopiero się wczytuje,
ma pusty obszar, po 300 ms szkielet linii na siatce czytnika, a tekst przenika (`t-rise`).

Drzewo nie dodaje ani nie usuwa wierszy przy odświeżaniu: odświeżany katalog ma spinner
w miejscu strzałki, korzeń w nagłówku panelu. Wiersz stanu istnieje tylko dla pierwszego
odczytu katalogu (szkielet tam, gdzie pojawią się wpisy) i dla kolejnej strony, w miejscu
`Load more`. Stan Git, obserwacji zmian i błędy są pigułką nad dołem listy, a lista dostaje
pod nią zapas przewijania. Wiersze mają stały slot strzałki, ikonę folderu lub pliku,
linie wcięć i skracane nazwy. Krótko zmienia się tylko wskaźnik wybranej zakładki.
Podczas resize brak animacji.
Rozwijanie wirtualnego drzewa nie animuje wysokości tysięcy wierszy; strzałka może
zmienić pozycję według `fast`, a nowe widoczne wiersze przeniknąć przez `rise`.

`prefers-reduced-motion` i ustawienie systemowe mobile wyłączają przesuwanie,
skalę, blur i pętle. Tab/scroll są natychmiastowe. Ukryte moduły i dokumenty nie
utrzymują animacji, observerów geometrii ani `will-change` całego panelu.
Toolbar i przyklejone nagłówki malują nieprzezroczyste tło do krawędzi scrolla.
Sprawdzamy szczeliny, gutter, długie ścieżki i rezerwę dirty/close w obu motywach.

## 10. Migracja i stos implementacyjny (historia)

Sekcja zapisuje plan, według którego wdrożono stos #640–#648 (układ v2); szacunki,
przejściowy przełącznik shellu i kryterium 3 dotyczą tamtego etapu. Moduły,
rail, chip, oba `+` i dok/float z warstwy 2 zastąpił potem układ v3 (§2).

Zaakceptowano układ v2, preview, zakres drzewa i sposób edycji mobilnej oraz
udzielono osobnej zgody na implementację. Poniższe **7 PR** tworzyło
jeden stos przez `gh stack`, osobny od dokumentacyjnego PR:
pierwszy bazuje na `dev`, każdy następny na poprzednim. Każda warstwa działa po
checkout i ma kompletny widoczny rezultat oraz fallback starszych komponentów.
Wszystkie pozostają draftami do ukończenia i weryfikacji całości; scalanie naraz
przez maintenera zgodnie z polityką repozytorium. Żadna warstwa nie jest scalana
osobno. Gotowość i scalenie dokumentacyjnego PR pozostają decyzją maintenera.
Przed każdą migracją sprawdzamy najwyższy numer na aktualnym dev (obecnie 0134)
i wybieramy kolejny wolny; po rebase ponownie sprawdzamy monotoniczność.

| Warstwa | Kompletny rezultat (web/desktop i mobile w tej samej warstwie) | Szacunek |
| --- | --- | --- |
| 1. Zakładki plików | Jeden rząd sygnet/tytuł/karty z overflow i aktywną zawsze widoczną, `Thread`, preview/keep/close/reorder, lokalne metadane i dirty guard. Obecny viewer/edytor w karcie przez istniejące RPC; parser pozycji i skok/zakres; telefon ma switcher. Linki poza wątkiem zachowują swój viewer | 4–6 dni inżynierskich |
| 2. Moduły i szczegóły | Rejestr, rail i panel/sheet z chipem/+/maksymalizacją, zakładki PR, Tasks i Connectors; podsumowanie dock ↔ float zależnie od zajęcia panelu. Wszystkie obecne akcje dostępne, jedna subskrypcja/query na zasób, zgodność `?pr=` | 4–6 dni |
| 3. Drzewo | `ListThreadDirectory`, status Git i capability, routing domu, BFF/Connect, leniwe strony i wirtualizacja; pełny eksplorator i otwieranie plików. Reload i odświeżanie po własnych mutacjach wystarczają bez watch | 5–8 dni |
| 4. Viewer i podświetlanie | Wirtualne linie, wykonawca podświetlania, tokeny mobilne z bounded RPC, limity dużych plików/obrazów, kolory w podglądzie szkicu; edytor web z dekoracjami poza głównym wątkiem, mobile natywny | 5–8 dni |
| 5. Zmiany dysku | Ograniczony `WatchThreadFiles`, cache/invalidacje zakresów, rewalidacja aktywnego dokumentu, zachowanie szkicu i porównanie konfliktu. Offline/reconnect bez replay i pełnego drzewa | 4–6 dni |
| 6. Zasoby i odzyskiwanie | Egzekwowane limity cache/edytorów/iteratorów, anulowanie po zmianie widoku, cleanup po revoke/unpair, utrata worktree i zmiana korzenia; finalne przypadki IME/klawiatury i dostępności | 3–5 dni |
| 7. Domknięcie migracji | Usunięcie starego modala plików wątku i konkurujących paneli, przy zachowaniu viewerów załączników/blobów/botów. Aktualizacja dokumentacji obszarów, pomiary porównawcze i usunięcie przełącznika migracji | 3–5 dni |

Łącznie **28–44 dni inżynierskich**, około 6–9 tygodni jednej osoby przy 5 dniach
pracy tygodniowo. Zakres obejmuje oba klienty, kontrakty i poprawki z pomiarów;
nie obejmuje czasu decyzji użytkownika, review, nowego edytora natywnego ani nowych
buildów natywnych. Rozpoznanie wykonalności dekoracji edytora poza wątkiem UI i mobilnego
viewera należy do warstwy 4; nie rezerwujemy osobnego PR wyłącznie na eksperyment.
Jeżeli pomiary lub wymagane moduły natywne zmienią koszt, aktualizujemy plan przed
rozszerzeniem. Każda warstwa musi już respektować budżety, bezpieczeństwo i dirty;
warstwy 6–7 domykają przypadki przekrojowe, nie odkładają podstaw poprawności.

Przejściowy, lokalny przełącznik shellu pozwala wrócić do istniejących powierzchni
bez zmiany protokołu i DB. Nie pokazujemy równocześnie dwóch implementacji tego
samego panelu. `Open files in → Default app` zachowuje obecne lokalne znaczenie;
`Canopy` przechodzi z modala do karty. Viewer załączników i obrazów transkryptu
pozostaje osobnym przepływem. Wycofanie nowego klienta nie zmienia plików ani
starych wiadomości; nowe pola proto mogą zostać zignorowane. Najpierw należy
rozstrzygnąć dirty szkice, bo rollback procesu ich nie odzyska.

Po wdrożeniu stosu (#640–#648) układ uproszczono do v3 (§2): podsumowanie jako
samodzielna karta z przywróconymi sekcjami (#710), panel z samym Files o globalnej
szerokości i płynnym ruchu, prostsze zakładki i menu pliku (#711), jedna powierzchnia
kart i treści (#740), tytuł wątku jako pierwsza karta w web/desktop (#787), ten sam
model na mobile. Kryterium 3 poniżej opisuje odbiór v2; v3 sprawdzamy w tych samych
motywach i szerokościach, z naciskiem na brak skoków przy zmianie wątku.

### Kryteria odbioru implementacji

1. Plik z wiadomości i drzewa otwiera jedną kartę właściwego wątku/komputera;
   `:31`, `:31-40` i `#L31` prowadzą do właściwego celu, z jawnymi ograniczeniami
   plików uciętych i dirty. Powrót do Thread zachowuje szkic, scroll i interakcje.
2. Zapis konfliktowy, utrata odpowiedzi, delete, symlink escape i obcy owner
   nie nadpisują ani nie odsłaniają niedozwolonych danych. Testy kontraktów,
   bezpieczeństwa i trwałości obejmują routing do dwóch prawdziwych gatewayów,
   stare capability, anulowanie i reconnect; bez testów web UI.
3. Każda warstwa ma parytet funkcji na telefonie, z jedyną jawnie zatwierdzoną
   różnicą kolorowania podczas edycji. Weryfikacja ręczna obejmuje jasny/ciemny,
   desktop/wąski/telefon, krótkie i długie nazwy, klawiaturę i reduced motion;
   jeden rząd nagłówka z aktywną kartą przy 12 kartach, oba `+`, collapse/restore,
   wyłączenie modułu i wszystkie stany dock/float/sheet bez kradzieży fokusu.
4. Wykazane liczbowo budżety z §8, ograniczone partie i brak wzrostu kosztu
   ukrytych modułów. Przejście kart nie reconnectuje historii i nie skanuje drzewa.
5. Wykonane dozwolone kontrole repo i copy audit w opisach PR. Weryfikację
   wymagającą dodatkowej zgody planujemy osobno; nie nazywamy niewykonanego
   pomiaru, E2E ani runtime'u mobilnego wynikiem pozytywnym.
