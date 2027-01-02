# Retencja danych bazy

Status (2027-01-02, kod źródłowy). Schemat SQLite 46 dodaje [bezstratną kompresję
treści zdarzeń](#kompresja-w-sqlite) i indeks wykonań konektorów. Gateway wybiera
wątki według daty z dwóch indeksów i sprząta kolejne kategorie treści w jednej
ograniczonej partii. Ustawienia retencji i warunki ochrony historii pozostają
bez zmian. [Dostępność w wydaniach](release.md)

Status (2026-12-20, kod źródłowy). Gateway z SQLite udostępnia szybki odczyt
zajętości oraz porównanie przed przebudową bazy i po niej. [Dostępność w wydaniach](release.md)

Status (2026-12-13, kod źródłowy). SQLite w wersji schematu 22 przechowuje powtarzające się obrazy przez odwołania do blobów i stosuje Zstandard do treści zdarzeń i replikacji. [Przebieg kompresji](#kompresja-w-sqlite) · [Dostępność w wydaniach](release.md)

Status (2026-12-12, kod źródłowy). [Wyszukiwanie wiadomości projektu](ui-api.md#wyszukiwanie-wiadomości-projektu)
czyta istniejące projekcje i zapisane historie przeniesionych wątków na żądanie.
Nie tworzy trwałego indeksu ani dodatkowej kopii wypowiedzi. Usunięty wątek
znika z listy celów od razu, także przed fizycznym sprzątaniem. Nadal dostępny
fork może zachować własny widoczny początek rozmowy.

Status (2026-12-12, kod źródłowy). Gateway zapisuje w pamięci połączenia
postęp [sprzątania plików workera](#pliki-workera-po-purge) i pomija
zakończone zakresy przy kolejnych sprawdzeniach.

Status (2026-12-01): zaimplementowane sprzątanie techniczne i opcjonalne trwałe
usuwanie historii zarchiwizowanych wątków, bezstratna kompakcja transkryptu, ograniczanie dziennika
replikacji także dla starszych nieopublikowanych wpisów i GC nieużywanych uploadów.
Na gałęzi rozwojowej (2026-12-01) SQLite współdzieli identyczne definicje narzędzi między poleceniami bota. Właściciel może również zastąpić prywatną historię wybranego bota podsumowaniem.
Migracja `0235` pozwala sprzątać osobno sesje każdego dostawcy i profilu użytego w wątku.
Zmiana na gałęzi rozwojowej (2026-12-01). Ręczne **Delete** od razu trwale odbiera dostęp do wątku.
Gateway usuwa historię partiami. Sprzątanie obejmuje również wątki usunięte przed aktualizacją.
Poprawka na gałęzi rozwojowej (2026-12-01). Kwalifikacja do kompakcji w SQLite
odczytuje najwyżej pierwsze zdarzenie za kursorem każdego sprawdzanego wątku.
Sprzątanie payloadów komend zaczyna się od indeksu czasu zakończenia, a sprzątanie
starych epok dziennika replikacji omija cały zakres bieżącej epoki. SQLite wyszukuje
w indeksie częściowym seedy wymagające indeksacji.
Replikacja notice obejmuje wyłącznie
zdarzenia tego rodzaju. Purge czeka na potwierdzenie zamknięcia zasobów workera,
również gdy termin polecenia sprzątania już minął. Migracja `0180` dodaje czasowy bufor podglądów, retencję kwarantanny i ochronę bajtów wcześniejszej historii. Migracja `0184` zachowuje uprawnienia do obrazów dostępnych w tej historii.
Dostępność nightly/beta/stable według
[release.md](release.md).

Gateway uruchamia trwałe sprzątanie dla swojego właściciela. `database_maintenance`
przechowuje termin następnej partii. Gateway sprawdza termin ponownie po uzyskaniu blokady zapisu przez `BEGIN IMMEDIATE`.
Wycofanie transakcji przywraca zarówno dane, jak i termin. Po partii z pracą termin
przesuwa się o sekundę, po pustej o minutę. Po wykonaniu pracy gateway odczekuje
czterokrotność czasu jej trwania, od jednej do pięciu sekund. Pozostawia w ten
sposób czas na zapisy klientów. Po błędzie lub bez pracy sprawdza termin co pięć
sekund. Zatrzymanie gatewaya czeka na trwającą partię przed zamknięciem puli.

Każda tabela ma limit 256 usuwanych albo kompaktowanych rekordów na transakcję.
Job obsługuje najwyżej jeden zakończony harness i jedną generację lustra naraz.
Błąd wycofuje całą partię, a następne wybudzenie ją ponawia. Nie ma zewnętrznego I/O
w transakcji. SQLite wykorzystuje zwolnione strony przy kolejnych zapisach; job nie
wykonuje `VACUUM` ani nie obiecuje zmniejszenia pliku bazy.

| Dane | Warunek i zachowany kontrakt |
|---|---|
| `computer_thread_changes` | Zachowujemy ostatnie 10 000 rewizji właściciela. Starsze usuwamy partiami poza triggerem commit. Nie zmieniamy epoki ani numerów rewizji. Brak ciągłości zakresu wymusza pełny snapshot lub konserwatywną rewalidację. |
| `worker_commands` | Po 7 dniach od zakończenia kompaktujemy wyłącznie payload komend wątku w stanie `completed`/`failed`, bez referencji harnessu. SQLite czyta kandydatów według czasu zakończenia i ID, a właściciela sprawdza przed limitem partii. Id, status, wynik, czasy, thread/turn/worker i indeksy deduplikacji zostają. Komendy `pending`/`delivered`, także przeterminowane, i komendy bez wątku pozostają w całości. |
| `bot_harness_events` | Surowe rekordy terminalnego harnessu po 7 dniach, wyłącznie do trwale zapisanego ACK `(worker,journal,bot)`. Watermark, tekst, wynik, itemy projekcji i historia rozmowy pozostają. Terminalny replay przesuwa ACK bez odtworzenia surowych rekordów i bez zmiany wyniku. |
| `computer_mirror_threads` | Tylko nieaktywna generacja po wygaśnięciu dzierżawy albo zmianie `subscription_id`. Aktywna generacja nigdy nie jest kandydatem. Rejestracja poprzedza pierwszy zapis, checkpoint i sprzątanie blokują ten sam stan; wygasły producent musi rozpocząć nową subskrypcję. |
| `thread_mirror_recent_ranges` | Zapis każdej partii przycina sufiks do 256 rekordów / 256 KiB na epokę i wątek. Podczas odbudowy zachowuje również poprzednią widoczną epokę; inne epoki usuwa. Brak sufiksu resetuje wyłącznie ograniczone okno cache klienta. Unlink usuwa wszystko przez FK. |
| `config_history` | Dotychczasowe 90 dni; bieżące rekordy konfiguracji, tombstone'y i kursory synchronizacji zostają. Usuwanie nie działa już pod blokadą publikacji konfiguracji. |
| `connector_oauth_states` | 7 dni po TTL. Przez ten okres zachowujemy rozróżnienie kodu wygasłego, użytego i zakończonego. Nowe logowanie nadal unieważnia stany tego samego konta właściciela. |
| `agent_skill_source_previews` | Po TTL, partiami. Zapis nowego preview dodatkowo usuwa do 256 nadmiarowych wpisów poza czterema najnowszymi; nie skanuje globalnie cudzych danych. |
| `diagnostics_rollups` | Minuty przez 2 h po zapisaniu godziny, godziny przez 30 dni. Zwykła partia minutowa zapisuje też zakończoną godzinę; maintenance uzupełnia brakującą godzinę po crashu i usuwa stare wiersze. Ta sama blokada stanu domu chroni retry, spóźnione minuty i pruning przed podwójnym naliczeniem. Twarde kwoty 180 minut / 720 godzin; szczegóły w `diagnostics.md` §5. |
| `diagnostics_investigations` | Receipt owner/request → zwykły wątek; usuwany kaskadowo z wątkiem lub właścicielem. Brak osobnego TTL, aby ponowienie potwierdzonej akcji po restarcie nie tworzyło duplikatu. Raport jako załącznik podlega zwykłej retencji historii wątku. |

Migracja backfilluje ACK harnessów i rejestr istniejących generacji. Stary staging
bez dzierżawy jest zachowany do zmiany subskrypcji. Czynne strumienie starego
gatewaya nie są uznawane za martwe tylko dlatego, że generacja nie jest aktywna.
W mieszanym wdrożeniu starsze instancje nadal mogą wykonywać dawną ścieżkę usuwania;
pełną politykę zapewnia aktualizacja wszystkich instancji. Historyczne dane harnessu
dostają od migracji nowy siedmiodniowy okres ochronny.

W zachowanych wątkach nie usuwamy według wieku `thread_events`, `thread_items`, tur, importów, audytu,
wiadomości botów, `schedule_runs`, receiptów, tombstone'ów poleceń ani
`worker_journal_cursors`. Są źródłem historii, wznowienia, deduplikacji lub
rozstrzygania niepewnej wysyłki. Te tabele mogą nadal rosnąć: ich usuwanie wymaga
osobnego kontraktu archiwizacji lub jawnej operacji użytkownika, a nie limitu wieku.
Job nie usuwa też szkiców `bot_composer_drafts` ani załączników rozmów botów.
Rejestr ACK również pozostaje trwały po usunięciu surowych eventów. Komendy harnessów
i konfiguracji zachowują payload, ponieważ ścieżki odtworzenia nadal go odczytują.

## Historia i polecenia botów w SQLite

Polecenia `runBotTurn` przechowują uporządkowane odwołania do pełnych definicji
narzędzi konektorów. Zmiana treści definicji tworzy odrębną wersję. Przy wysyłce
lub ponowieniu gateway odtwarza wersje i kolejność przypisane do danej komendy.
Gateway stopniowo przepisuje także wcześniejsze polecenia. Po usunięciu ostatniego
odwołania usuwa definicję. Wolne strony pliku SQLite służą kolejnym zapisom.

Wiek wiadomości bota nie uruchamia ich usuwania. Właściciel może zlecić modelowi
podsumowanie prywatnej rozmowy. Zatwierdzenie wyniku zastępuje wiadomości z wybranego
zakresu i zachowuje techniczne potwierdzenie operacji potrzebne do bezpiecznego
ponowienia. Gateway zachowuje też dostawcę, model i wybrany poziom usługi każdej
rozliczanej tury. Dzięki temu raport zużycia odebrany od workera po wyczyszczeniu
rozmowy nadal trafia do właściwego licznika. [Podsumowanie i nowa sesja](bots.md#podsumowanie-i-nowa-sesja)

## Retencja archiwum wątków

Regułę retencji ustawia właściciel w **Settings → Threads**, w grupie **Archived threads**. W web/desktop grupa jest w zakładce **Archiving**.
`ThreadRetentionSettings.archived_thread_days` przyjmuje `0` (wyłączone, domyślnie)
albo `1–36500` pełnych dni od `threads.archived_at`. Zapis obejmuje istniejące
archiwum. Czas ostatniego zapisu ani wynik zadania w tle nie przedłużają terminu.
Przywrócenie przed kwalifikacją zatrzymuje usunięcie; kolejna archiwizacja zaczyna
nowy okres. Ustawienie jest wersjonowaną sekcją konta, z istniejącą synchronizacją
konfiguracji. Każdy dom sprząta tylko własne dane właściciela, bez zdalnego I/O.

Po ręcznym **Delete** zapis `deleted_at` jest nieodwracalny. Gateway może od
razu zakwalifikować wątek do czyszczenia, także przy wyłączonej retencji archiwum.
Ta sama zasada obejmuje wątki usunięte ręcznie przed aktualizacją. Wpis dawnego
domu po przeniesieniu wątku na inny komputer zachowuje jego nowy adres.
Jeśli zależności na to pozwalają, transakcja Delete usuwa pierwszą partię danych jednego wątku. Kolejne partie przetwarza zadanie w tle.

Gateway sprawdza termin archiwum i zależności w transakcji zapisu `BEGIN IMMEDIATE`,
więc stan nie zmieni się między kwalifikacją a usunięciem. Trwające tury,
zadania w tle, niedokończone importy, przeniesienia i wykonania connectorów
odraczają czyszczenie. Zachowany fork chroni źródło swojej historii i wcześniejsze
źródła w łańcuchu forków. Zachowane dzieci chronią rodzica.
Przetwarzanie liści pozwala później zwolnić całą wygasłą rodzinę.

SQLite łączy dwa uporządkowane zbiory kandydatów z indeksów
`threads_archived_owner` i `threads_deleted_retention`. Wybiera pierwszy
niezablokowany wątek według daty archiwizacji lub ręcznego usunięcia, a przy
remisie według ID. Indeks `connector_executions_thread` pozwala sprawdzić
trwające wykonania i później opróżnić wyniki danego wątku. Gateway ponownie
sprawdza wszystkie warunki przed ustawieniem `purged_at`.

Po ręcznym Delete sama projekcja `background_task` w stanie
`in_progress` nie blokuje czyszczenia historii: zdarzenia usuniętego wątku są ACK-owane bez
aktualizacji projekcji, więc taki znacznik mógłby pozostać na zawsze. Pozostałe
blokady pracy i zależności nadal obowiązują. Sprzątanie plików workera sprawdza
osobno rzeczywisty stan procesów i nie usuwa plików w trakcie ich używania.

Migracja `0158_thread_cleanup_retention` chroni również oczekujące
`unloadThread` niezależnie od `expires_at`. Archiwizacja offline nie może
przejść do purge przed potwierdzeniem sprzątania zasobów przez worker.

Migracja `0150_thread_retention` dodaje `threads.purged_at` (nieodwracalny start)
i `purge_completed_at` (koniec). Przy automatycznym usuwaniu archiwum gateway
ustawia również `deleted_at` i publikuje zwykłe usunięcie. Rozpoczęte czyszczenie
kończy się również po wyłączeniu retencji archiwum. Przy sprzątaniu treści
jednego wątku kolejne kategorie mają wspólny limit 256 bezpośrednio zmienianych
wierszy, łącznie z usuniętymi blobami i zapisem zakończenia. Gateway przechodzi
do następnej kategorii po sprawdzeniu, że w poprzedniej nie zostało nic do
zrobienia. Wycofanie transakcji cofa partię. Po restarcie gateway kontynuuje
według trwałych znaczników i pozostałych danych. Zachowuje numery sekwencji,
ACK i zegary replikacji.

Usuwane są eventy, projekcje itemów, notatki, visuals, kwarantanna eventów,
szkice wątku, przeniesiona historia i kopie treści replikacji. Payloady tur,
steerów, wywołań szyny, interakcji, celów, harmonogramów, komend i receiptów
są opróżniane z zachowaniem identyfikatorów, stanów i relacji wymaganych przez FK
oraz deduplikację. Małe szkielety wątków i kursory workera pozostają: późne
zdarzenia są ACK-owane bez odtwarzania historii. Nie jest to globalny limit
wielkości bazy: aktywne wątki, chronione źródła, boty i techniczne znaczniki
nadal zajmują miejsce. SQLite może ponownie wykorzystać zwolnione strony w tym samym pliku bazy.

Usunięcie `thread_events` obejmuje całe `payload` i `raw`, w tym historyczne obrazy
zapisane jako base64 wewnątrz JSON. Znikają także wersje w
`thread_replication_journal` i bajty w `thread_replication_content` tego wątku.
Migracja `0153_thread_notice_replication` ogranicza nowe invalidacje notice do
`kind='notice'`, zachowując przejścia do i z tego rodzaju. Nie usuwa dawnych
rekordów ze środka dziennika: retencja przycina wyłącznie ciągły prefiks.

Załączniki i `thread_blobs` są odpinane partiami, a ich bajty usuwane tylko bez
referencji z innych załączników lub wątków. Załącznik używany przez inny szkic
zachowuje bajty i staje się niezależny od usuniętej tury. Wstawienie bloba lub
referencji i GC serializują się po hashach przez blokadę transakcyjną. Po usunięciu
wątku odczyt podglądu i bezpośredni odczyt załącznika po ID (także metadanych
i zakresów bajtów) stają się niedostępne.
Purge usuwa też uploady oczekujące na zdarzenie przypisane do tego wątku.
Pliki projektu, worktree i scratch nie są usuwane przez retencję historii.
Cache paczek aktualizacji ma osobną politykę opisaną w [updates.md](updates.md).

## Kompakcja transkryptu

Zapis scala kolejne delty tego samego itemu w obrębie jednej transakcji ingestu.
Każdy event i jego numer sekwencji pozostają w bazie, ale projekcja `thread_items`
nie wymaga przepisywania całego narastającego tekstu dla każdej delty z partii.
Przed zdarzeniem innego rodzaju oraz końcem transakcji projekcja jest zapisana;
ACK nadal potwierdza trwale utrwalony stan. Forki zachowują dokładny prefiks historii.

Migracja `0155_transcript_raw_payload_refs` umożliwia bezstratne przechowywanie
duplikatów tekstu z `raw` przez referencje do `payload` tego samego eventu.
Zastępowane są tylko identyczne, dostatecznie długie ciągi, gdy referencje wraz
z mniejszym JSON-em zajmują mniej miejsca. Metadane dostawcy pozostają w zapisie.
Widok `thread_event_sources` odtwarza kompletny JSON z uwzględnieniem kompresji obu pól.
Gateway zachowuje wszystkie delty, treść `payload`, sekwencje i projekcje.
Obrazy, notice i niezmapowane zdarzenia nie podlegają tej kompakcji.
Historyczny skan działa partiami z trwałym watermarkiem i omija pracujące wątki.
SQLite wybiera najpierw wątek właściciela bez zapisanego kursora, w kolejności po ID.
Po przejściu tych wątków wznawia najdawniej sprawdzony kursor. Pierwsze zapytanie
korzysta z indeksu właściciela i ID, więc po znalezieniu kandydata kończy odczyt historii.
Oba zapytania sprawdzają wiek pierwszego zdarzenia po kursorze przez indeks
`(thread_id, seq)`. Gdy to zdarzenie jest jeszcze świeże, kompakcja czeka na
upływ godziny od jego zapisu, również gdy późniejszy wpis ma starszą datę.

## Kompresja w SQLite

Przy aktualizacji schematu gateway zakłada po jednym wpisie w
`thread_storage_compaction` dla każdego zachowanego wątku. Wersja 46 wznawia
skan zdarzeń od początku i zachowuje oba kursory replikacji. Nowe zdarzenia
poza `notice` z co najmniej 1024 bajtami `raw` dodają pracę do tej samej
kolejki. Dla `item_started`, `item_delta` i `item_completed` próg 1024 bajtów
dotyczy także `payload`, nawet przy pustym `raw`. Nowy wpis
czeka minutę, aby worker zdążył dostarczyć podglądy. Zadanie działa przy
włączonym module Threads. Wybiera jeden wątek właściciela, pomija usunięte
wątki i kończy pracę nad wątkiem przy purge. Operuje na maksymalnie 128
wierszach z budżetem 512 KiB na partię, wspólnym dla kwalifikujących się pól
zdarzenia. Większy rekord przetwarza osobno, a pola ponad 32 MiB pozostawia
w dotychczasowym formacie.

Każda partia zapisuje treść i kursor w jednej transakcji. Po restarcie
gateway wznawia pracę od skrótu treści, pary epoka i numer wpisu dziennika
lub numeru zdarzenia. Błąd zapisu wycofuje partię i odracza ten wątek o pięć
minut. Kolejna partia rusza po 250 ms, a przy braku pracy zadanie sprawdza
kolejkę co pięć sekund. Zakończenie migracji zwalnia strony do ponownego
użycia przez SQLite. Fizyczne zmniejszenie pliku wymaga osobnego
[odzyskania miejsca](deploy.md) przy wyłączonym gatewayu.

Do odczytu treści zdarzeń służy widok `thread_event_payloads`. Gateway kompresuje
oryginalne bajty UTF-8 bez ponownej serializacji JSON. Zastępuje tekst w tabeli
`thread_events` przez `{}` dopiero po porównaniu zdekompresowanych bajtów
z oryginałem. O formacie decydują pola `payload_storage` i `payload_bytes`.
Widok zwraca pierwotny zapis, w tym odstępy, liczby i sekwencje ucieczki. Zapytania
o same metadane oraz odczyt `raw` bez odwołań do `payload` pomijają dekompresję
tego pola. Uszkodzona ramka powoduje błąd odczytu.

Gateway rozpoznaje kanoniczne base64 PNG, JPEG, GIF i WebP w JSON-ie.
Przed usunięciem powtórzonych znaków sprawdza SHA-256, rozmiar, bajty
i powiązanie z tym samym wątkiem. Uwzględnia zweryfikowane podglądy,
chronioną historię i załączniki. Dla załącznika utrwala
`thread_blobs.retained_history` bez nadawania dostępu do podglądu.
Zachowuje przedrostki URI i zapisuje pozycje oraz skróty w `raw_images`.
Obraz bez potwierdzonej kopii pozostaje w treści. Po odtworzeniu gateway
porównuje zapis z wejściem przed zatwierdzeniem partii. Wiersze notice
zachowują dotychczasową postać. Widok `thread_event_storage` odtwarza
`raw` z `raw_storage` lub zwraca dotychczasowy tekst, a `thread_event_sources`
dodatkowo rozwiązuje `raw_payload_refs`. Do odczytu tych widoków potrzebne
są funkcje SQLite gatewaya. Projekcje, sekwencje i potwierdzenia
pozostają bez zmian.

Nowe duże wyniki i publikowane wpisy dziennika replikacji przechodzą
kompresję przy zapisie. Format CPZ1 dzieli dane na niezależne ramki
Zstandard poziomu 3 po 64 KiB z sumami kontrolnymi. Próg wejścia wynosi
1024 bajty, minimalna oszczędność po uwzględnieniu indeksu ramek wynosi
64 bajty. Pole `original_bytes` (dla zdarzeń `raw_bytes`) wskazuje rozmiar
przed kompresją. `NULL` oznacza bajty bez kompresji. Hashe, pozycje
zakresów i budżet odpowiedzi dotyczą oryginalnych bajtów. Przy pobieraniu
fragmentu dużego wyniku gateway rozpakowuje tylko potrzebne ramki.

## Nieużywane uploady i bloby

Niezwiązany upload jest kandydatem po 30 dniach. Chronią go referencje szkicu
wątku, szkicu bota i szkicu przywracanego przez rewind. Opaque payloady starych
szkiców botów są indeksowane partiami; nieodczytany szkic konserwatywnie blokuje
GC uploadów właściciela. Migracja `0156_storage_cleanup` dodaje ten indeks referencji.

Niezreferowane bloby są usuwane po 7 dniach od utworzenia. Migracja `0180` daje
wcześniejszym bajtom 30 dni okresu ochronnego od aktualizacji. Historyczne bloby
wskazane przez zachowany item, wcześniejszą wersję itemu albo migawkę przeniesionego
wątku pozostają chronione również po tym terminie. Migracja `0184` zachowuje dostęp
do podglądu, jeśli w chwili przejścia do `0180` istniały zarówno obraz w magazynie,
jak i odwołanie do niego w zachowanej historii wątku. Obejmuje również wątki
zarchiwizowane.
Jeżeli obrazu brakowało w magazynie, przypisany worker może później przesłać bajty
zwykłą drogą. Szczegóły w [modelu danych](data-model.md).
GC pod blokadą SHA ponownie sprawdza załączniki, miniatury
i chronione referencje wszystkich właścicieli.

Nowe bajty workera trafiają do `worker_preview_uploads` na 24 godziny. Kwoty wynoszą
64 pliki i 64 MiB na workera oraz 1024 pliki i 512 MiB w bazie. Duplikat zajmuje
jedno miejsce i zachowuje pierwotny termin. Dla dawnego workera bez `thread_id`
dowód posiadania bajtów pochodzi z jego uwierzytelnionego dziennika. Po terminie
gateway wymaga ponownego przesłania bajtów. Nowe niepotwierdzone odwołania do
skrótów wygasają po 30 dniach.

Kwarantanna zdarzeń workera i harnessów botów przechowuje oryginalny protobuf
do 256 KiB przez 7 dni. Dla większego zdarzenia zapisuje metadane i
`payload_discarded=true`. Ostrzeżenie w historii i potwierdzony kursor dziennika
pozostają dostępne po usunięciu wiersza kwarantanny.

## Pliki workera po purge

Gateway może zlecić sprzątanie dopiero po `purge_completed_at`, wyłącznie workerowi, na którym
zapisano daną sesję wątku, w zakresie tego samego właściciela. Zlecenie wymienia
identyfikatory wątku, providera i sesji; nie dostarcza ścieżek do usunięcia.
Każda para dostawca–profil dostaje osobne zlecenie i potwierdzenie. Gateway uwzględnia
sesje bieżącego powiązania, wykonanych tur, rewindów i zakończonych zmian dostawcy.
Po przeniesieniu workera potwierdzenie transferu wskazuje, która sesja trafiła
na nowy worker i do którego profilu. Starsze sesje sprząta ich pierwotny worker.
Przed usunięciem wyklucza identyfikatory sesji nadal wskazywane przez dowolne
powiązanie żywego wątku na tym workerze, również w innym profilu korzystającym ze
wspólnego katalogu CLI. Starszy worker bez `thread_provider_switch_v1` sprząta
wyłącznie wątki, które korzystały z jednego powiązania.

Gateway przegląda po 32 wątki według czasu zakończenia purge i identyfikatora.
W pamięci połączenia przechowuje granicę i liczbę starszych wątków, do 32
ostatnich identyfikatorów oraz zakresy oczekujące na wysłanie lub ponowienie.
Każdą kolejną parę dostawcy i profilu sprawdza ponownie przed wysłaniem.
Heartbeat bez nowych wątków ani ponowień pomija historię powiązań dostawców.
Jeśli za zapamiętaną granicą zmieni się liczba starszych rekordów, np. po
cofnięciu zegara, gateway powtarza przegląd jak po ponownym połączeniu.
Sprawdzenie postępu nie wymaga zapisu w bazie.

Worker usuwa lokalne potwierdzenia zmiany dostawcy oraz dane wznowienia wraz z zakończeniem zlecenia.
Powiązanie katalogu sesji Claude zastępuje utrwalonym katalogiem dla zatwierdzonych identyfikatorów sesji.
Pozostałe powiązania katalogów nadal służą do sprawdzania kolejnych zleceń.

Worker utrwala autoryzację lokalnie i odracza usuwanie podczas pracy, otwartych
interakcji oraz oczekiwania na ACK journalu. Przyjęcie nowej komendy i konfiguracji
jest zsynchronizowane ze sprzątaniem. Dopiero po zatrzymaniu bezczynnych runtimów
usuwa kopie załączników wątku i dokładnie wskazane sesje w zarządzanych domach.
Restart ponawia niedokończone zlecenia; bez konfiguracji nie zgaduje domu profilu.
Własne domy CLI, źródła importu, manifesty kopii importów i symlinki pozostają
chronione. Ponowny import tej samej sesji chroni ją także przed starszym zleceniem.
To celowe wyjątki od GC, a nie wiekowy limit wszystkich katalogów użytkownika.

Zmiana wymaga obsługi `thread_storage_cleanup_v1` po obu stronach linku;
starszy worker zachowuje dotychczasowe pliki. Pliki projektu, worktree i scratch
pozostają niezależne od historii rozmowy. Kontrakt opisują
[protocol.md](protocol.md) i [worker-config.md](worker-config.md).

## Dziennik replikacji

Migracja `0154_thread_replication_retention` dodaje `replay_floor_seq` i dzierżawy
publikowanych zakresów oraz referencji do treści. Dziennik zachowuje sufiks
10 000 rekordów i co najmniej godzinny okres ochronny; aktywny, niezakończony
odczyt może czasowo zachować więcej. Sprzątanie usuwa ciągły prefiks i przesuwa
floor w tej samej transakcji, maksymalnie o 256 rekordów. Do prefiksu kwalifikują
się także niezapieczętowane wpisy starsze niż godzina. Dziennik przechowuje dla
nich klucze zmienionych encji, których projekcja następuje przy publikacji.
Dzierżawa zakresu ogranicza floor do swojego `applied_seq`. Świeży wpis,
zapieczętowany wpis przed indeksacją referencji lub brak kolejnego numeru
zatrzymuje sprzątanie prefiksu.

Spóźniony połączony komputer odbudowuje pełne lustro przez zmianę epoki i seed
identyfikatorów z zachowanej historii, bez tworzenia monolitycznego snapshotu.
Klient UI odtwarza swoje ograniczone okno istniejącą ścieżką snapshotu.
SQLite wyszukuje wpisy nieaktywnych epok w dwóch zakresach indeksu po obu stronach
identyfikatora bieżącej epoki. Ich obecność wystarcza do zakwalifikowania wątku
do sprzątania dziennika, również przy krótkiej bieżącej historii. Oba zakresy mają
wspólny limit 256 wpisów na partię.
Nieużywane `thread_replication_content`
można usunąć dopiero bez referencji zachowanego journalu, seedów, bieżących encji
i żywych dzierżaw. Bieżąca encja ma najwyżej jeden trwały wskaźnik do treści;
zmiana encji unieważnia go w transakcji zapisu. Dzięki temu nieodwinięty wynik
narzędzia pozostaje dostępny także w długo otwartym, bezczynnym kliencie.
Sprzątanie indeksuje najwyżej 64 historyczne rekordy z zapieczętowaną treścią na partię.
Indeks częściowy `thread_replication_seed_unindexed` zawiera identyfikatory wątków
tylko dla seedów czekających na indeksację. SQLite sprawdza ich obecność bez
odczytywania bajtów zapieczętowanej treści.
Przed usunięciem treści sprawdza raz dla danego wątku, czy zapieczętowane rekordy
czekają na indeksację lub zawierają nieczytelne dane. Każdy z nich wstrzymuje usuwanie treści tego wątku.
Szczegóły protokołu opisuje [linked-computers.md](linked-computers.md).

## Pomiar i oddanie miejsca systemowi

`canopy-gateway storage inspect --summary` zwraca rozmiar logiczny
bazy (`databaseBytes`), strony na liście wolnych (`freeBytes`) i pozostałe
strony (`usedBytes`). Wszystkie trzy wartości podawane są w bajtach. Pomiar
uwzględnia zatwierdzone zmiany z WAL, a sam plik WAL może dodatkowo zajmować
miejsce na dysku. Częściowo wypełnione strony nadal należą do `usedBytes`.
Pełne `storage inspect` dodaje podział według tabel i indeksów przez `dbstat`.
Wynik `storage reclaim --offline` zawiera liczniki `before` i `after`.
Przebudowa wymaga przerwy w pracy i zapasu miejsca zgodnie z [procedurą operatora](deploy.md).

Opcja `storage reclaim --table` przepisywała wybrane tabele PostgreSQL przez `VACUUM FULL`.
Usunięto ją razem z obsługą PostgreSQL. `storage reclaim --offline` zawsze przepisuje cały plik.
