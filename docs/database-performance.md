# Wydajność bazy danych

Status (2026-12-31, kod źródłowy). Pomiary i narzędzia działają na SQLite. Benchmarki,
które wymagały serwera PostgreSQL, usunięto razem z jego obsługą. Migracje o numerach
do `0246` w tym dokumencie wskazują pochodzenie reguł i indeksów, które przejął
[schemat SQLite](../packages/db/src/sqlite-schema/index.ts).

Rodziny diagnostyki rozdzielają pracę użytkownika od synchronizacji w tle:
`mirrors.read` obejmuje zegar, listę head i odczyt zakresów, `mirrors.write`
transakcję trwałego zastosowania, `overview.feeds` porównania rewizji właściciela,
a `config.sync` zegar i rekordy synchronizacji, aliasy identyfikatorów oraz
publikowanie współdzielonej konfiguracji. `settings.store` oznacza magazyn ustawień,
nie każdy odczyt konfiguracji linku. Etykiety pochodzą z zamkniętej listy w kodzie;
SQL, ścieżki, właściciele i parametry nie trafiają do kolektora.

## Powtarzalne pomiary

Benchmarki zapytań tworzą prywatną bazę SQLite z syntetycznymi danymi i usuwają ją po zakończeniu,
także po błędzie. Nie przyjmują ścieżki istniejącej bazy i nie używają działającego gatewaya
ani workera. Nie uruchamiają CLI ani inferencji.

| Polecenie | Zakres |
|---|---|
| `bun scripts/bench/sqlite-outbox.ts --run` | odczyt kolejki poleceń workera |
| `bun scripts/bench/decode.ts --run` | dekodowanie protobuf dużych snapshotów |
| `bun scripts/bench/audit.ts` | inwentaryzacja instrukcji SQL w kodzie |
| `bun scripts/bench/client-stack.ts` | gateway i BFF do [pomiarów klienta](client-performance.md) |

Koszt samej diagnostyki mierzą [osobne launchery](diagnostics.md).

Wynik JSON trafia na stdout. Plików wynikowych nie dodajemy do repozytorium; tabele
porównawcze trafiają do opisów PR. Porównuj identyczne parametry, dane i kolejność
operacji przed zmianą i po niej. Przed pomiarem zakończ inne własne benchmarki, testy
i buildy. Zachowaj też niekorzystne serie: sam spadek liczby zapytań nie potwierdza
krótszego czasu.

## Inwentaryzacja SQL

Planista rutyn blokuje jeden bot na transakcję, do 100 takich transakcji na przebieg.
Sprawdza zajętość wszystkich jego rutyn jednym odczytem, bez pobierania instrukcji,
a stan następnego wystąpienia i przyjęcie tury zatwierdza atomowo.

Lista MCP bota używa metadanych i dwóch grupowych odczytów grantów; nie pobiera narzędzi.
Wybór modeli przenosi filtr właściciela, dostawcy i instancji do SQL, przed
dekodowaniem protobuf. Wspólni workerzy z pustym właścicielem nadal są dostępni.
Odczyt instancji do walidacji wymaga właściciela albo wspólnej instancji i pobiera
wyłącznie listę modeli niestandardowych.

Dostawy grantów sekretów są ograniczone do 64, reset i wygaszanie do 256 zapisów.
Jeden trwały zapis kursora kolejności ponowień ogranicza koszt pojedynczego przebiegu
i zachowuje sprawiedliwość po restarcie.

`bun scripts/bench/audit.ts` wypisuje miejsca instrukcji i fragmentów SQL w
`apps/gateway/src` i `packages/db/src`, także migracje. Podaje operację, relacje
i kandydatów do przeglądu: szeroką projekcję, brak LIMIT, blokady, duże agregacje,
usuwanie i składane fragmenty. To pomoc w audycie, nie lista potwierdzonych błędów;
fragmenty mogą się nakładać, a nieograniczony SELECT po kluczu jest poprawny.
Dynamiczne generatory i wywołania funkcji SQL trzeba sprawdzić w kodzie źródłowym.

`CANOPY_SQL_AUDIT_DIR` włącza osobny przebieg diagnostyczny testowych gatewayów.
Wskazuje istniejący prywatny katalog poza repozytorium; po zamknięciu gatewaya
trafiają tam plany, fingerprinty i dokładnie dopasowane szablony SQL
ze ścieżką oraz linią źródła. Parametry, wiersze wyników i tekst SQL nie są zapisywane.
Plan ma syntetyczny fixture danego testu, więc nie zastępuje pomiaru dużego zbioru
benchmarku ani dowodu wywołania konkretnej gałęzi kodu. Niedopasowane fragmenty
dynamiczne pozostają jawnie bez ścieżki. Nie należy używać tego trybu do pomiaru
latency; zwykły przebieg testów nie ma instrumentacji.

`audit.ts --integration-directory <katalog>` łączy te dowody z inwentaryzacją.
Opcja `--benchmark-directory <katalog>` przyjmuje osobny zbiór planów w tym samym
formacie. Raport jawnie liczy miejsca bez dowodu, błędy oraz niedopasowane plany.
Należy wskazywać wyłącznie wyniki tej samej rewizji źródeł: numery linii zmieniają się
podczas edycji. Dopasowanie nie jest werdyktem wydajności ani potwierdzeniem wykonania
każdej z pasujących ścieżek.

Gateway zapisuje przez jedno połączenie i odczytuje przez osobną pulę.
[Połączenia SQLite](durability.md#połączenia-sqlite-gatewaya)

### Kolejki i importy

Postęp importu agreguje liczniki i sumy w jednym skanie pozycji na przebieg, po
wyborze maksymalnie 50 przebiegów właściciela. Sumy pozostają dokładnymi liczbami
dziesiętnymi, także powyżej precyzji JS number. Pobranie pozycji do UI nie dekoduje
snapshotów źródła, bazy dopisywania ani kursorów wznowienia; wewnętrzne przejścia
importu nadal odczytują pełne rekordy.

Pętla importu sprawdza stan przebiegu po kluczu i właścicielu przed kolejną pozycją.
Pełne liczniki wylicza dopiero przed zakończeniem przebiegu; odświeżanie postępu UI
nadal zwraca dokładne agregaty. Anulowany przebieg nie zostaje ponownie zakończony.

Lista konektorów UI pobiera metadane bez katalogów narzędzi i rozwiązuje granty
dwoma zapytaniami grupowymi, niezależnie od liczby kont. Wykonanie narzędzia nadal
odczytuje pełny katalog i sprawdza grant. Ustawienia instancji filtrują właściciela
instancji, proxy, workerów i liczników w SQL, przed przesłaniem konfiguracji do JS.
Wewnętrzna synchronizacja nadal może odczytać konfigurację wszystkich właścicieli.
Przypisanie instancji do workerów i zapis referencji sekretów są grupowe,
z zachowaniem walidacji i transakcji wywołującego.

Przygotowanie workspace'u dla harmonogramu działa poza transakcją. Końcowa transakcja
ponownie sprawdza fence i placement, a claim schedulera pobiera jedno zadanie
tuż przed obsługą.

## Odczyty wątków

Zwykła strona historii korzysta z istniejącego ograniczonego okna tur w SQL;
nie przesyła wszystkich historycznych id do JS. Odczyt itemów nakłada granicę forka
i wybrane tury bezpośrednio
na `thread_items`, przed sortowaniem treści. Zachowuje zadania w tle, itemy bez tury
oraz kolejkę.
Pełny snapshot starszych klientów, skok do itemu i odtworzenie okna od `fromTurnId`
zachowują wcześniejszy zakres; nie są po cichu obcinane.

Dekodowanie protobuf dużych snapshotów oddaje sterowanie do fazy I/O co około
4 ms (kontrola co 32 rekordy), po zamknięciu transakcji odczytu. Samo oddanie
microtaska nie wystarcza do obsługi socketów. `bun scripts/bench/decode.ts --run`
porównuje dekodowanie tych samych 32 768 syntetycznych itemów i przerwy timera
1 ms. Nie mierzy parsowania JSON przez driver ani serializacji transportu.
Pojedynczy ogromny item nadal dekoduje się synchronicznie; pełny kontrakt historii
nie pozwala go obciąć. Ograniczenie tego przypadku wymaga osobnego kontraktu
fragmentacji payloadu lub przeniesienia kodeka poza główną pętlę.

Kontekst nazwy gałęzi wybiera pierwszy i trzy ostatnie prompty przez indeks porządku
tur. Nie pobiera środkowej historii. Fakty agent busa pobierają nagłówki wszystkich
adresatów jednym zapytaniem. Powiadomienia mają strony po 50 rekordów, a fallbacki
po 64; kursor `(created_at, id)` pozwala ominąć chwilowo zajęte cele, a kolejny
przebieg wraca na początek. Status dostarczenia pozostaje trwały w bazie. Ostatnia
odpowiedź jest liczona raz na turę celu i zwracana tylko do limitu podglądu;
licznik obcięcia zachowuje długość UTF-16. Watch i wakeup botów przyjmują do 32
rekordów, a teksty watchy pobierają grupowo, bez payloadów narzędzi.

Konfiguracja workera rozwiązuje zaszyfrowane referencje jednym odczytem grupowym;
nie wykonuje osobnego SELECT dla każdego sekretu. Uwierzytelnianie workera używa
indeksu hasha credentiala; lookup aktualizacji porównuje UUID bez rzutowania kolumny
na tekst.

Wyszukiwanie tytułów odczytuje małe nagłówki kandydatów, zachowuje fuzzy ranking
i kolejność aktywności, a dopiero dla maksymalnie 50 wyników pobiera pełne metadane
i buduje podglądy powiadomień. Oba odczyty sprawdzają właściciela i widoczność.
Kandydaci pozostają niepaginowani, ponieważ ranking obejmuje wszystkie aktywne tytuły;
rozmiar treści rozmów nie powiększa tego zbioru. Mark seen łączy sprawdzenie
właściciela i rosnący zapis checkpointu w jednym zapytaniu, także dla powtórzeń.

## Zapisy grupowe

Odrzucanie powtórzonych przekierowań przeniesienia przy handshake'u korzysta
z odtworzonej mapy; nowe wpisy sprawdzają lokalne wątki i boty dwoma grupowymi
odczytami. Zapisy obejmują do 128 różnych id na instrukcję, z warunkiem czasu
w bazie. Powtórzone id rozdzielają partie, aby zachować kolejność, także przy
równych czasach i zmianie domu. Referencje agent busa mają grupowy UPDATE;
powtórzone id oraz błędy pojedynczej referencji zachowują wcześniejszą sekwencję
naprawczą. Mapa zmienia się dopiero po zatwierdzeniu instrukcji. Ochrona obiektów
lokalnych, właściciel, zaufany nadawca i zakaz samowolnego wskazania tego komputera
jako nowego domu pozostają sprawdzane przed zapisem.
Pełna mapa przekierowań jest potrzebna do obsługi
starych id i nie podlega usuwaniu według wieku.

Zapisy rekordów ConfigSync używają wspólnego limitu 128 rekordów lub
512 KiB i działają w dotychczasowej transakcji pod blokadą zegara właściciela.
SQL przydziela kolejne dokładne rewizje bigint, bez konwersji przez JS number;
błąd późnej partii cofa także wcześniej przydzielone rewizje. Tombstone, sekrety
i aktualizacje domeny nadal zatwierdzają się razem. Wyszukiwanie lokalnych
rekordów projektów i workerów korzysta z map zamiast powtarzanych skanów tablic.

Podgląd przeniesienia bota pobiera tylko nazwy połączeń potrzebne w liście czynności po przeniesieniu.
Sprawdzenie zależności używa dwóch grupowych odczytów nagłówków i projektów,
z filtrem właściciela także dla wątków bocznych.

W snapshotcie środowiska bieżące niezmienne artefakty są używane ponownie z biblioteki właściciela;
historyczne piny mają grupowy odczyt zamiast zapytania dla każdego skilla i workera.
Pełny snapshot nadal zachowuje pliki wymagane przez podgląd i uzgadnianie środowiska.

Synchronizacja biblioteki odczytuje brakujące hashe bez przesyłania pełnych pól
i zegarów rekordów. Najpierw usuwa powtórzenia referencji, następnie sprawdza
format hashy i ich obecność w trzech tabelach biblioteki właściciela. Walidacja
każdego powtórzonego klucza osobno może kosztować więcej niż dawny odczyt JSON.
Ponowne zastosowanie biblioteki pobiera tylko żywe rekordy oczekujące albo
nazywające właśnie otrzymaną treść; marketplace nadal jest stosowany przed pluginem.
Częściowy tombstone z niepustymi polami pozostaje żywy. Przed odczytem artefaktów
wersji sprawdzana jest grupowo obecność hashy: brak pliku nie powoduje zapytania
o jego treść dla każdej wersji. Treść istniejąca w innej części biblioteki tego
samego właściciela nadal jest ponownie weryfikowana i używana.

Przyjęcie świeżego importu i jego biblioteki zapisuje do 128 pozycji lub około 512 KiB JSON na partię. Pojedyncza
wcześniej zwalidowana duża pozycja może przekroczyć cel bajtowy. Pozycje zachowują
kolejność, właściciela, snapshot i dokładne bigint; dane wszystkich partii są w tej
samej transakcji. Konflikt późniejszej partii wycofuje także wcześniejsze.
Import dopisujący historię zachowuje dotychczasowe walidacje i blokady wątków;
nie omija ich przez ścieżkę zapisu grupowego.

## Trwałość i retencja

Odczyt historii korzysta z indeksów:

| Indeks | Odczyt |
|---|---|
| `turns_unseen` | najnowsza zakończona, niewidziana tura według `last_seq` |
| `thread_items_turn_order` | itemy wybranych tur oraz itemy bez tury |
| `thread_items_last_answer` | ostatnia odpowiedź bez skanowania innych rodzajów itemów |
| `thread_events_notices` | ostatnie komunikaty bez skanowania transkryptu |

Indeksy zwiększają koszt zapisów i zajętość dysku. Nowy indeks w aktualizacji schematu
wydłuża start gatewaya na dużej bazie, dlatego sprawdź jego czas na kopii.

Odczyt outboxa wybiera do 2048 kandydatów, wylicza budżet około 512 KiB
i zwraca identyfikatory, terminy ważności oraz payloady mieszczące się w budżecie.
Payloady są dekodowane dopiero po tym filtrze. Pojedyncza większa komenda przechodzi,
żeby nie zatrzymać kolejki. Kolejność `(created_at, id)` i stronicowanie po trwałym id
zachowują wszystkie komendy, także przy jednakowych timestampach i zakończeniu komendy
stanowiącej kursor. Indeks `worker_commands_redelivery_expiry` zawiera także `expires_at`: skan odrzuca wygasłe wpisy w indeksie, przed pobraniem
payloadów. Rozmiary są sprawdzane dopiero dla wybranych kandydatów.
Status przeterminowanej komendy pozostaje bez zmian, żeby nie zwolnić bramki
deduplikacji `startTurn`. Ponowne dostarczanie ma do
64 komend w locie i czeka na odpowiedzi po każdej takiej grupie, także wewnątrz
strony SQL. Przed wysłaniem każdej komendy sprawdza ponownie jej termin ważności,
więc czekanie na wcześniejsze ACK nie pozwala wysłać przeterminowanej komendy.
Zmiana połączenia kończy
stary drain; restart odtwarza oczekujące komendy z bazy. Kolejka nie potrzebuje nowego
claimu SQL: ogrodzenie połączenia workera i deduplikacja po id pozostają obowiązujące.

`bun scripts/bench/sqlite-outbox.ts --run` mierzy odczyt tej kolejki w prywatnym pliku
SQLite z 4096 oczekującymi i 16 384 zakończonymi komendami. Transport i ACK nie wchodzą
do tego pomiaru.
Większa strona SQL amortyzuje przejścia do bazy, a limit 64 w locie ogranicza fan-out.

Inventory worktree pobiera najnowszą aktywność przez istniejący indeks wyrażenia
dat tur, z zachowaniem pustych `started_at`/`completed_at` i wszystkich współdzielących
wątków. Częściowe indeksy `turns_busy` i `worker_commands_thread_busy` pomijają historię
podczas sprawdzania bezpieczeństwa usunięcia. Lista i podgląd sekretów nie odczytują
szyfrogramów; dostarczanie workera nadal odczytuje je wyłącznie w wewnętrznej ścieżce.

Transkrypty, itemy, importy, audyt i zakończone komendy nie są danymi do usuwania
wyłącznie według wieku. Zakończone `worker_commands` uczestniczą m.in. w
deduplikacji i rozpoznawaniu wysłanej tury. Usunięcie może ponownie uruchomić pracę.
Migracje `0104`–`0105` i trwały job zachowują te znaczniki, kompaktują zbędne payloady
i usuwają surowe eventy harnessów dopiero za trwałym ACK. Dziennik zmian luster
zachowuje 10 000 rewizji; starszy kursor wymusza pełny odczyt. Usuwanie starych
generacji wymaga trwałej rejestracji stagingu i fence'u subskrypcji.
Dokładne warunki, limity i dane bez retencji: [database-retention.md](database-retention.md).
