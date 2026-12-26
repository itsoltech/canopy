# Sekrety projektów i wątków

Status (2026-12-26, kod źródłowy). Przed utworzeniem prywatnego pliku
worker blokuje [stałe powłoki wątku](execution.md#stała-powłoka-wątku)
i czeka do dwóch sekund na ich zamknięcie. Gdy nie może go potwierdzić,
nie zapisuje pliku. Blokada obejmuje również ponawianie nieudanego
usunięcia pliku po wygaśnięciu lub cofnięciu dostępu. Login przechowywany
tylko w pamięci nie tworzy pliku. Dostępność zależy od [wydania](release.md).

Status (2026-12-23, kod źródłowy). Po zwrocie sterowania worker może
[odtworzyć filtry po restarcie](#wpisanie-przez-właściciela-w-preview)
na tej samej stronie. Dostępność zależy od [wydania](release.md).

Status (2026-12-23, kod źródłowy). Użycie loginu lub pliku sekretu projektu nie blokuje
[forka wątku Codexa](codex-adapter.md#sekrety-projektu). Nowy wątek wymaga własnego przydziału. Dostępność zależy od [wydania](release.md).

Status (2026-12-21, kod źródłowy). Przy ponownym [przejęciu przeglądarki](#wpisanie-przez-właściciela-w-preview)
worker może odtworzyć zaszyfrowane filtry tekstu. Dostępność zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Gateway [sprawdza wygasanie i dostawy](#kontrakt-i-trwałość)
jednym odczytem dla właściciela, niezależnie od liczby podłączonych workerów.

Status (2026-12-16, kod źródłowy). [Dostęp do plików sekretów w Codexie](codex-adapter.md#sekrety-projektu)
wymaga potwierdzenia działania filtra w bieżącej turze. Worker nie wymaga
konkretnego numeru wydania CLI. Dostępność zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Właściciel widzi historię użycia sejfu. Wypełnianie profilu i [logowanie z sejfu](#sejf-osobisty-botów) wymagają osobnych zgód na użycie danych na wybranym workerze.

Status (2026-12-15, kod źródłowy). [Przejęcie przeglądarki](#wpisanie-przez-właściciela-w-preview) obejmuje sprawdzenie formularzy i ogranicza odczyt oraz działania po zwrocie. [Sejf osobisty botów](#sejf-osobisty-botów) działa lokalnie z SQLite od schematu 33. Dostępność w kanałach zależy od [wydania](release.md).

Status (2026-12-14, kod źródłowy). Utrata wzorców maskowania po użyciu
pliku sekretu nie blokuje kolejnej wiadomości ani nie zmienia sesji Codexa.
Nowy przydział nadal wymaga gotowego filtra. [Wznowienie i ograniczenia ochrony historii](codex-adapter.md#sekrety-projektu)

Status (2026-12-14, kod źródłowy). Wątki główne i subagenci Canopy mogą
korzystać z plików sekretów projektu także przy natywnym logowaniu do Codexa
na Linuksie i macOS. [Wymagania adaptera](codex-adapter.md#sekrety-projektu)

Aktualizacja (2026-12-13, kod źródłowy). [Poświadczenia infrastruktury pul workerów i klucze SSH do klonowania projektów](worker-pool-isolation.md) korzystają z klucza wyprowadzonego z `CANOPY_SECRETS_KEY`. Polecenie `secrets rotate` obejmuje sekrety i loginy projektów. Klucze dostawców infrastruktury wymienia się w **Edit pool** po zakończeniu przydziałów.

Aktualizacja (2026-12-08, kod źródłowy). Gdy połączony worker podczas aktywnej
tury odmawia dostępu do pliku sekretu projektu z powodu niegotowego filtra
wyników, karta narzędzia w web, desktopie i mobile wyjaśnia przyczynę.
Zapis odmowy zawiera wyłącznie stały komunikat, bez argumentów i prywatnego
wyniku. Komunikat dotyczy dostępu do plików i wskazuje logowanie przez Agent Browser
na stronach skonfigurowanych w loginie projektu.
[Ograniczenia Codexa](codex-adapter.md#sekrety-projektu)

Aktualizacja (2026-11-28): projekt może przechowywać **loginy** (konta testowe), którymi
agent loguje się w Agent Browser bez poznania hasła. Login ma listę stron, nazwę
użytkownika, hasło, opcjonalny kod jednorazowy (TOTP) i tryb zgody.
[Loginy projektu](#loginy-projektu)

Status (2026-12-03, kod źródłowy). Sekrety i loginy projektu korzystają z pierścienia
kluczy. Bez nowych zmiennych gateway zapisuje i czyta je jak dotąd (`env-v1`). Po wskazaniu
aktywnego klucza nowe wartości dostają kopertę v2 z identyfikatorem klucza i powiązaniem
z wierszem; `canopy-gateway secrets rotate` przepisuje istniejące wiersze.
[Koperta i rotacja klucza](#koperta-i-rotacja-klucza)

Aktualizacja (2026-11-28): właściciel może zapisać sekret w projekcie i przydzielać
go na żądanie poszczególnych wątków. Każdy przydział wygasa wraz z turą lub
po 15 minutach. Loginy projektu w Agent Browser obsługują także adresy środowisk PR
ze wzorcem `pr-*` w nazwie hosta. Dostępność
w wydaniach opisują [zasady promocji](release.md).

## Sejf osobisty botów

[Uprawnienia sejfu](bots.md#sejf-osobisty) są niezależne od loginów projektu,
plików sekretów wątków i kont konektorów. Dane formularza trafiają do lokalnego
gatewaya przez `UpdatePersonalVault`. Zapisane wartości nie wracają w odpowiedzi
API. Wybieraj opisowe nazwy bez prywatnych danych. Nazwa, adres witryny, rodzaj
wpisu, nazwy pól i szczegóły prośby są jawnymi metadanymi. Nie wpisuj do opisu
ani adresu płatności danych karty, haseł lub jednorazowych linków z tokenem.

Gateway szyfruje wartości pól kopertą v2 z kluczem wyprowadzonym przez HMAC-SHA256
z `CANOPY_SECRETS_KEY` dla `canopy/personal-vault/v1`. Wiąże szyfrogram z właścicielem,
wierszem, witryną, rodzajem i uporządkowaną listą pól. Zachowaj klucz instalacji
wraz z kopią bazy. Polecenie `secrets rotate` dla projektów nie obejmuje sejfu.
[Sejf pozostaje na tym gatewayu](migracja-sqlite.md), bez replikacji ani konsolidacji.

Bot widzi identyfikator dostępu, adres usługi, rodzaj i nazwy pól oraz identyfikatory
workera i wątku dla logowania. Wybieraj zaufaną witrynę i zaufany komputer.
Zgoda `grant_login` lub `save_login_grant` wiąże login z botem i jego workerem.
Stare akcje `grant` i `save_grant` nie nadają tego uprawnienia. Zmiana workera
przed decyzją unieważnia kartę. Właściciel może wycofać dostęp w sejfie.

Dla danych dostawy i faktury użycie w przeglądarce wymaga `grant_profile` albo
`save_profile_grant`. Gateway przekazuje tylko zatwierdzone pola, nawet jeśli
zapisany wpis zawiera więcej. Połączenie profilu z loginem wymaga wskazania
obu uprawnień dla tej samej witryny, bota i workera w bieżącym zleceniu.
Po wypełnieniu formularza właściciel przejmuje kontrolę i decyduje o wysłaniu.
Skrypty zaufanej witryny mogą poznać dane po wznowieniu interakcji.

Historia korzysta z lokalnego `audit_log`. Zachowuje metadane zakresu, cel z karty
oraz identyfikatory bota i zadania, bez wpisanej zawartości pól. Zachowuje je także
po cofnięciu zgody. Widzi ją właściciel. Zdarzenie wydania oznacza przekazanie
danych do wysyłki do workera. Nie potwierdza odbioru przez witrynę.

Gateway sprawdza uprawnienia przed każdą akcją przeglądarki powiązanej z sejfem.
Przy wydaniu danych ponownie sprawdza właściciela, zlecenie, aktywną turę, witrynę,
workera i zgodę. Jednorazowe upoważnienie jest związane z połączeniem workera.
Dane logowania trafiają do pamięci workera i formularza witryny. Model otrzymuje
wynik narzędzia. Mechanizm nie tworzy pliku sekretu ani nie zmienia sesji bota.
[Ograniczenia formularzy](automation-tools.md#zlecenie-bota-na-wskazanym-komputerze)
dotyczą też kolejnych zadań w tej samej przeglądarce. Cofnięcie zgody blokuje
następne akcje bota. Nie wylogowuje konta po stronie usługi i nie zatrzyma
żądania już wysłanego do serwisu.

Dla statystyk odbiorcą klucza jest `https://plausible.io/api/v2/query`. Gateway sprawdza uprawnienie
przed żądaniem i po odpowiedzi, blokuje przekierowania i zwraca wyłącznie dwie
liczby oraz okres. Dziennik audytu zapisuje identyfikatory i rodzaj operacji.
Cofnięcie dostępu blokuje przyszłe użycie. Nie usuwa wyników, które wcześniej
wróciły do rozmowy.

### Potwierdzenia płatności i rezerwacji przez konektor

Na gatewayu SQLite właściciel może wskazać zaufanego wystawcę potwierdzeń.
W **Connectors** dodaj jego serwer **Custom MCP server** z transportem
Streamable HTTP i tokenem Bearer tylko do odczytu. Przetestuj połączenie
i przyznaj botowi dostęp do konta. W prywatnym czacie podaj dokładną nazwę
konta w cudzysłowie albo jego identyfikator oraz publiczny numer sprawy,
np. `Sprawdź rezerwację BOOK-278 w serwisie „Hotel”.`
Dostawca odpowiada za uwierzytelnienie i ograniczenie odczytu
do spraw dostępnych dla tego tokena. Wybierz serwer wystawcy, któremu ufasz.
Jego odpowiedź potwierdza stan w tej usłudze. Canopy nie odpytuje banku.

Dla istniejącej rezerwacji bot używa `verify_booking(account_id, reference)`.
Przy ręcznej płatności `request_payment` przyjmuje razem `receipt_account_id`
i `order_reference`. Numer zamówienia musi wystąpić w wiadomości właściciela
oraz w opisie płatności lub jako osobny segment ścieżki publicznego linku.
Gateway wiąże kartę z kontem i jego bieżącą wersją. Zmiana konta, danych
dostępowych lub uprawnień może wymagać ponownego sprawdzenia u wystawcy.
Po `report_paid` właściciela bieżąca karta z tym powiązaniem pozwala botowi
wywołać `verify_payment(request_id)` dla tego zamówienia. Status karty
`reported` pozostaje deklaracją właściciela. Wynik sprawdzenia jest osobny.
Te odczyty nie zlecają płatności, ponowienia ani utworzenia rezerwacji.

Zgodny serwer udostępnia dokładnie jedno narzędzie `canopy_read_receipt_v1`
z `readOnlyHint: true` i bez `destructiveHint: true`. Gateway sprawdza katalog
zapisany przy teście i aktualną deklarację na połączeniu. Wysyła wyłącznie
`kind` (`payment` lub `booking`), `reference` i jednorazowe `nonce` (UUID).
W `structuredContent` serwer zwraca to samo `nonce` oraz tablicę `receipts`.
Każdy rekord ma pola tekstowe `kind`, `reference`, `receipt_id`, `status`.
Dla płatności obowiązkowe są też `merchant`, `checkout_url`, `amount`
i `currency`, identyczne jak na karcie, w tym zapis dziesiętny kwoty.
Numery spraw i potwierdzeń mają od 1 do 80 znaków ASCII. Pierwszy znak to
litera lub cyfra, kolejne mogą też być łącznikiem lub podkreśleniem.
Nie przesyłaj w tych polach sekretów. Gateway odrzuca dodatkowe pola
w danych strukturalnych i pomija tekst odpowiedzi MCP.

Tylko jeden zgodny rekord `paid` dla płatności albo `confirmed` dla rezerwacji
daje `verified: true`. Pozostałe wyniki rozróżniają oczekiwanie (`pending`),
sprzeczne dane (`conflicting`), wiele zgodnych rekordów (`duplicate`),
brak potwierdzenia wpłaty (`self_reported`), brak rezerwacji (`not_found`)
i niedostępną lub nieprawidłową odpowiedź (`unavailable`).

## Sekret zapisany w projekcie

W ustawieniach projektu właściciel podaje nazwę i wartość. Gateway szyfruje
wartość aktywnym kluczem pierścienia (domyślnie `CANOPY_SECRETS_KEY`) i zapisuje szyfrogram w bazie.
Odczyt ustawień zwraca nazwę oraz czas aktualizacji. Po zapisie można
wprowadzić nową wartość albo usunąć sekret. Obie operacje cofają dotychczasowe
przydziały tej nazwy. Wątek może też utracić swój przydział bez usuwania
sekretu z projektu. Potwierdzenie cofnięcia oznacza zapis decyzji w gatewayu.
Usunięcie wcześniej dostarczonego pliku jest asynchroniczne. Odłączony worker
sprząta go przy końcu tury, po upływie lokalnego terminu lub po ponownym połączeniu.

Agent wywołuje `list_project_secrets`, aby poznać dostępne nazwy, a następnie
np. `request_secret({ project_secret: "STAGING_TOKEN" })`. Gateway ustala
projekt i właściciela na podstawie bieżącego wątku. Uruchomienie wątku
na innym workerze tego samego gatewaya daje mu możliwość złożenia własnej
prośby. Żaden worker nie dostaje wartości przy starcie wątku ani przy
wyświetlaniu listy. Wątek poza projektem nie ma dostępu do sekretów projektu.

Subagent utworzony przez `spawn_thread` wywołuje `list_project_secrets` i
`request_secret` we własnym wątku. Dostaje osobny przydział na czas swojej tury,
maksymalnie na 15 minut. Identyfikator prośby rodzica nie działa w wątku bocznym.

Zapis w projekcie upoważnia jego wątki do składania takich próśb bez
ponownego wpisywania wartości przez człowieka. Prywatna dostawa jest związana
z workerem, wątkiem i turą. Worker potwierdza ją po przygotowaniu pliku;
brak aktywnej tury lub gotowego filtra wyników powoduje odmowę. Wynik
narzędzia zawiera ścieżkę pliku i termin dostępności. Program uruchamiany
przez agenta może odczytać dane z pliku w zwykły sposób.

Grok otrzymuje `request_secret` przez platformowy MCP z tym samym zakresem dostępu co pozostałe harnessy. Klucz instancji CLIProxyAPI jest osobnym sekretem konfiguracji, trafia wyłącznie do env procesu Groka; plik custom-model odwołuje się do nazwy env, bez klucza. [Izolacja adaptera](grok-adapter.md#endpointy-i-izolacja).

Poświadczenia zewnętrznych aplikacji opisuje [Connectors](connectors.md).
Konta używają tego samego klucza AES-256-GCM gateway, ale ich tokeny/nagłówki
nie korzystają z dostarczania plików sekretów na worker. Worker i model dostają
wyłącznie katalog oraz zredagowane wyniki proxy. Migracja dawnych bot MCP
zachowuje istniejące odwołania do zaszyfrowanych sekretów nagłówków.

## Loginy projektu

Status (2026-12-09, kod źródłowy). Przydział w pamięci dla Agent Browser
zachowuje sesję Codexa i historię rozmowy przy następnej turze.

Login projektu ma własną tabelę `project_logins` (migracja `0226_project_logins`). Gateway
sprzed loginów czyta tylko `project_secrets`, więc nie może loginu wypisać, przydzielić,
dostarczyć ani nadpisać. Loginy i sekrety mają wspólną przestrzeń nazw w projekcie. Pilnują
jej wyzwalacze `BEFORE INSERT/UPDATE OF name` na obu tabelach, z blokadą doradczą na nazwę,
także wobec starszego gatewaya. Kolumna `login` (jsonb) przechowuje dane, które agent
może poznać: strony (`websites`), nazwę użytkownika, flagę `show_username`, notatkę, tryb
`ask_each_time`, zgodę `outside_browser` i informację, czy login ma kod jednorazowy. Hasło
i klucz konfiguracji TOTP są w szyfrogramie (AES-256-GCM, aktywny klucz pierścienia) jako JSON.
Zapis przez `PutProjectLogin` bez hasła albo klucza zachowuje zapisane wartości; pusty
klucz usuwa kod jednorazowy. API nigdy nie zwraca hasła ani klucza. Każda zmiana loginu
cofa jego przydziały i zgody w trwających turach.

Strona to origin (schemat, host, port, najwyżej 300 znaków). Wklejony adres strony zostaje
skrócony do originu. `https://*.example.com` obejmuje subdomeny na dowolnej głębokości.
Sama domena `example.com` wymaga osobnego wpisu. We wzorcu z prefiksem,
np. `https://pr-*.app.example.com`, gwiazdka zastępuje co najmniej jeden znak w pierwszej
części nazwy hosta, do najbliższej kropki. Ten wpis obejmuje `pr-1090.app.example.com`.
Dla `pr-1090.api.example.com` potrzebny jest wpis z domeną API. Schemat i port muszą się
zgadzać w każdym przypadku. Zapisane wcześniej wzorce działają bez ponownej edycji.
Wspólne reguły są w `@canopy/domain/project-logins`; kody TOTP (RFC 6238, SHA-1/256/512,
6–8 cyfr, okres 10–300 s) liczy `@canopy/domain/one-time-codes` przez Web Crypto.

### Użycie przez agenta

`list_project_secrets` zwraca nazwy zwykłych sekretów oraz listę `logins` z danymi
z kolumny `login`. Ukryta nazwa użytkownika ma wartość `hidden`. Agent loguje się
narzędziami Agent Browser:

- `agent_browser_fill_login({login, username?, password?, submit?})`: pola to refy
  ze snapshotu albo selektory CSS;
- `agent_browser_fill_one_time_code({login, field, submit?})`: wpisuje bieżący kod,
  a gdy do końca okresu zostały mniej niż 3 sekundy, najpierw czeka na następny;
- `agent_browser_open_with_basic_auth({url, login})`: Basic Auth z loginu zamiast
  ręcznego sekretu. To wywołanie zwraca status otwarcia strony. Dane strony
  są dostępne przez zwykłe narzędzia Agent Browser.

Narzędzia nie przyjmują ani nie zwracają wartości. Bridge na workerze sam prosi gateway
o przydział wewnętrznym wywołaniem `lease_project_login` (poza katalogiem narzędzi
harnessu). Wywołanie podaje identyfikator autoryzacji bieżącego wywołania narzędzia
(`authorize_local_automation`). Gateway przyjmuje je tylko wtedy, gdy ta autoryzacja
jest żywa na tym samym połączeniu workera, należy do tego wątku i tury i dotyczy jednego
z trzech narzędzi powyżej z argumentem `login` o tej samej nazwie. Zakończenie wywołania
narzędzia ją unieważnia. Gateway sprawdza też właściciela, projekt wątku, aktywną turę
i origin strony, a potem tworzy przydział `memory_only`. Wartość trafia do workera prywatnym
`ThreadSecretDelivery` z `memory_only` i zostaje w jego pamięci: worker nie tworzy pliku,
więc shell agenta nie ma czego przeczytać. Przydział trwa najwyżej do końca tury
(i 15 minut); kolejne wywołanie w turze otwiera nowy, więc agent niczego nie odnawia.
Przydział w pamięci nie czeka na filtr wyników harnessu, bo wartość nie trafia do jego
plików ani środowiska. Wymaga tylko aktywnej, nieodgrodzonej tury. Jeśli wywołanie
narzędzia skończy się, zanim właściciel odpowie, gateway nie otwiera przydziału
(wynik `expired`); zgoda zostaje dla następnego wywołania w tej turze. Przydział pamięta
też swoją autoryzację (`project_secret_leases.admission`). Gateway sprawdza ją jeszcze raz,
gdy wyjmuje wartość z kolejki dostaw, a jeśli wywołanie już się skończyło, cofa przydział
bez wysyłania wartości.

Bez zgody `outside_browser` `request_secret` odmawia loginu. Ze zgodą zwraca plik JSON
z `username`, `password`, `websites`, `hide_username` i opcjonalnym `one_time_code_setup`.
Dostawa takiego pliku ma flagę `login`, więc worker przed potwierdzeniem rejestruje
w filtrach także hasło, jego postacie po kodowaniu, ukrytą nazwę użytkownika i klucz TOTP,
a nie tylko cały JSON. Worker bez `project_logins_v1` nie dostanie pliku loginu.

Przed wpisaniem bridge liczy wartość (kod TOTP najpierw), klika pole przez agent-browser,
a potem przez CDP znajduje aktywny element. Ramki śledzi worker, nie skrypt strony: ramkę
w tym samym procesie przez `DOM.describeNode` (`contentDocument`) i `DOM.resolveNode`,
ramkę z innego procesu przez `Target.attachToTarget` z jej `frameId`. Origin pola to
`securityOrigin` jego ramki z `Page.getFrameTree`, czyli wartość z przeglądarki, której
strona nie zmieni. Pole musi być edytowalne, a origin musi należeć do stron loginu.
Wartość trafia wtedy do tego konkretnego elementu przez `Runtime.callFunctionOn` (natywny
setter `value` oraz zdarzenia `input` i `change`; dla `contenteditable` `insertText`).
Nie zależy od tego, gdzie jest fokus w chwili zapisu. Jeśli element opuścił dokument albo
ramka przeszła na inną stronę, zapis się nie udaje i agent dostaje prośbę o nowy snapshot.
Wartość nie przechodzi przez argumenty MCP, linię poleceń ani proces agent-browser.

### Zgoda właściciela

Gateway zapisuje decyzję w `project_login_decisions`: jedna na turę, login i rodzaj dostępu
(`browser` albo `file`, unikalne `(turn_id, name, access)`), więc równoległe prośby dzielą
jedno pytanie. Login bez trybu **Ask each time** dostaje od razu `allowed`, a z trybem
czeka jako `pending`. Wątek pokazuje kartę „Use login …?” albo, dla pliku, „Give login …
to the agent’s commands?” z przyciskami **Allow for this turn** i **Decline** (web i mobile;
`AnswerThreadSecret` z `decline`; `ThreadSecret.access`). Zgoda na plik nie obejmuje
przeglądarki i odwrotnie. Przydziały powstają dopiero po zgodzie, więc nic nie trafia do
workera wcześniej. Decyzja trwa do końca tury, niezależnie od 15-minutowych przydziałów
i ponownych połączeń workera. Koniec tury, zmiana loginu, archiwizacja wątku albo projektu
ją wygaszają. Panel wątku pokazuje decyzję jako login „this turn”; cofnięcie
(`revoke`) cofa też przydziały tej tury.

Przy przeglądarce gateway czeka na odpowiedź do 45 sekund, krócej niż limit wywołania
narzędzia MCP w harnessach. Przy pliku czeka w ramach 8-sekundowego limitu
`request_secret`. Potem narzędzie odpowiada agentowi, że czeka na właściciela, a ponowne
wywołanie dołącza do tej samej decyzji. Odmowa zostaje do końca tury.

### Maskowanie i strażnik sieci

Po wpisaniu wartość zostaje w DOM strony, więc agent może ją odczytać przez `eval`,
snapshot albo tekst strony. Canopy nie blokuje tych narzędzi. Maskuje wartości we
wszystkich tekstowych wynikach Agent Browser tej sesji, w dzienniku i w filtrach harnessów
(`[REDACTED]`). Maskowane są: hasło, jego postacie po kodowaniu URL i base64, base64 pary
`username:password`, klucz TOTP, wpisane kody jednorazowe i ukryta nazwa użytkownika.
Maskowanie obejmuje także metadane wyników. Maskowanie wpisanych wartości
trwa po zakończeniu przydziału, bo strona może je nadal przechowywać. Wartości z przeglądarki
worker trzyma osobno dla wątku (nie w globalnej liście ręcznych sekretów), więc maskowanie
i wstrzymywanie strumienia nie dotyka innych wątków. Zamknięcie sesji przeglądarki albo
wątku przenosi je do osobnego zbioru, który znika po 30 sekundach, gdy dojdą już wyniki
w drodze. Nowa sesja tego wątku ma własny zbiór i tego terminu nie przesuwa.

Wynik strukturalny maskuje także liczbę JSON, której zapis zawiera wartość (hasło z samych
cyfr).

Przed zrzutem ekranu lub PDF (`agent_browser_screenshot`, `agent_browser_pdf`) bridge
ukrywa (`-webkit-text-security: disc`) pola zawierające wpisaną wartość. Robi to we
wszystkich kartach sesji (zrzut obejmuje aktywną, która może się zmienić), w każdej
ramce, w jej izolowanym świecie, także w ramkach z innego procesu (przez ich własne
cele, `Target.setAutoAttach`). Treści pól czyta partiami, a porównuje worker, więc wartości
nie trafiają do strony. Strona z ponad 20 000 pól albo błąd w którejkolwiek ramce sprawia,
że zrzut nie powstaje, a agent dostaje prośbę o ponowienie. Przed ukryciem bridge zapisuje
dokumenty ramek karty (`frameId:loaderId`). Jeśli po zrzucie są inne (nawigacja, przeładowanie,
nowa ramka), odrzuca wynik i prosi o nowy zrzut. Pole, które strona doda w trakcie (np. ponownie
zamontowany formularz bez nawigacji, także w otwartym shadow root komponentu), obserwator
mutacji w izolowanym świecie ukrywa przed najbliższym odświeżeniem obrazu. Pole
`contenteditable` jest ukrywane razem z elementami w środku, bo to one rysują tekst i mogą
mieć własny styl. Sprawdzenie po zrzucie ma limit 10 s; zrzut, którego nie da się sprawdzić,
jest odrzucany. Po zrzucie bridge sprawdza każde pole ramki i każde dodane:
pole z wpisaną wartością bez kropek odrzuca zrzut. Plik zrzutu powstaje najpierw w prywatnym katalogu tymczasowym (`path` narzędzia
wskazuje tam), a do ścieżki wybranej przez agenta, `screenshotDir` albo domyślnego katalogu
trafia dopiero po tych sprawdzeniach. Odrzucony zrzut jest usuwany. Każda ramka rejestruje przywrócenie,
zanim zmieni pola, a po przekroczeniu 10 s ukrywanie się zatrzymuje. Styl wraca po zrzucie,
także gdy wywołanie zostało przerwane. Wpisanie i nawigacja z Preview (adres, wstecz, dalej,
przeładowanie, karta) czekają w tej samej kolejce sesji co narzędzia agenta
(`browserSessionQueue`), a stan sesji Preview odczytuje dopiero w tej kolejce. Tekst poza polami nie jest
ukrywany.

Strażnik sieci (`BrowserLeakGuard`) łączy się z Chrome sesji wątku i automatycznie dołącza
do każdej strony, ramki i workera. Na każdym z nich włącza `Fetch`. Wpisanie czeka, aż
przechwytywanie działa na karcie i na ramce pola. Jeśli nie działa, nic nie zostaje
wpisane, a agent dostaje prośbę o ponowienie. Basic Auth z loginu najpierw uruchamia
Chrome, potem czeka na strażnika, a dopiero potem przekazuje dane. Strażnik wstrzymuje
żądania (`Fetch.requestPaused`) i sprawdza URL, nagłówki oraz treść. Żądanie zawierające
wartość loginu do originu spoza jego stron jest odrzucane (`BlockedByClient`). Kolejny wynik
narzędzia informuje o tym agenta, z zamaskowanym adresem. Pozostałe żądania przechodzą bez
zmian. Strażnik pamięta każdą wpisaną wartość do końca sesji przeglądarki, także po zmianie
hasła albo kolejnym wpisaniu. Kody jednorazowe pilnuje do minuty po ich wygaśnięciu.
Treść JSON do 1 MiB dekoduje i sprawdza każdy ciąg, więc wartość nie ukryje się za
żadnym sposobem escapowania; dodatkowo zna postacie ciągu JSON z `\/` i `\uXXXX`. Zerwanie połączenia wznawia wstrzymane żądania, a strażnik ponawia
połączenie z rosnącą przerwą (do 10 s), dopóki Chrome sesji działa. Adres Chrome bierze
z poleceń agent-browser tej sesji, niezależnych od podglądu czy bridge'a. Zamknięcie sesji
(`agent_browser_close`, zamknięcie wątku) czyści stan strażnika i maskowania sesji. Przy
zamknięciu wątku sesja ze znacznikiem musi mieć potwierdzone zamknięcie przeglądarki
(`closeBrowserSession`); inaczej stan i znacznik zostają. Bridge
i Preview za każdym razem odczytują bieżący stan sesji, więc po zamknięciu i ponownym
otwarciu przeglądarki dzielą ten sam stan.

Chrome sesji może przeżyć restart workera, a stan maskowania nie. Dlatego przy pierwszym
zabezpieczeniu wartości worker zapisuje znacznik sesji (skrót nazwy, bez wartości)
w `browser-logins/` w katalogu danych. Gdy po restarcie bridge albo Preview pierwszy raz
sięga po sesję ze znacznikiem, a worker nie ma jej stanu, najpierw zamyka jej przeglądarkę.
Znacznik znika dopiero wtedy, gdy agent-browser potwierdzi, że sesja nie ma przeglądarki;
inaczej wywołanie kończy się błędem. Znacznik zawiera nazwę sesji (identyfikator wątku),
więc przy zwykłym zamknięciu worker zamyka wszystkie takie przeglądarki, póki strażnik
jeszcze działa, a przy starcie po awarii zamyka te, których stanu nie ma. Każdą sesję zamyka
osobno, w kolejce tej sesji, tej samej co wywołania agenta i Preview (`closeBrowserSession`): agent-browser musi potwierdzić `closed: true`, a lista sesji
nie może jej już zawierać. Bez dostępnego agent-browser albo bez potwierdzenia znacznik
zostaje do następnej próby, a pozostałe sesje i tak są zamykane. Preview, które otwiera sesję przed bridge'em, dostaje
maskowanie wątku od razu (sesja nosi identyfikator wątku). Strażnik nie widzi ruchu WebSocket ani dużych treści żądań, których
Chrome nie przekazuje w zdarzeniu. Nie rozpozna też wartości zaszyfrowanej albo przesłanej
w częściach przez skrypt strony. Program, który odczyta wartość ze strony, może zachować
własną kopię.

### Wpisanie przez właściciela w Preview

Po **Take control** zaczekaj na potwierdzenie przejęcia i sprawdź adres witryny.
Ręcznie wpisany tekst trafia do przeglądarki na workerze poza historią czatu
i sejfem. Zwykły współdzielony podgląd bez przejęcia nie uruchamia tej ochrony.
Zamknięcie podglądu pozostawia blokadę. Przed **Return control** zakończ albo
wyczyść prywatne formularze we wszystkich kartach.

Worker sprawdza w izolowanym kontekście Chrome karty, ramki i otwarte drzewa
Shadow DOM. Rozpoznaje m.in. hasła, dane kart i kody jednorazowe na podstawie
typów, nazw, etykiet, autouzupełniania i wybranych formatów. Z kontroli pola
wraca tylko wynik logiczny. Niepewność co do połączenia, zmiana dokumentu
lub wykrycie wypełnionego pola prywatnego blokuje zwrot.

Po zwrocie narzędzia Browser pozwalają agentowi odczytać filtrowany tekst
głównego dokumentu aktywnej karty HTTP(S). Worker pomija wartości pól,
surowe atrybuty i treść obszarów edytowalnych. Osobno udostępnia etykiety
wybranych kontrolek i jednorazowe odwołania do nich. Wygasają po minucie,
przy następnym odczycie, działaniu lub przejęciu. Przed działaniem worker
sprawdza tożsamość elementu i jego właściwości w izolowanym kontekście Chrome.
Kontroluje też karty, dokumenty i pola przed odczytem lub działaniem i po nim.
Tylko sprawdzona zmiana strony po akcji w tej samej karcie, z zachowaniem
protokołu, hosta i portu, pozwala kontynuować w nowym dokumencie.

Zwykły formularz z wpisanym tekstem pozostaje niedostępny, jeśli tekstu nie
wpisał agent w bieżącym dokumencie po ostatnim zwrocie. Przeglądarka porównuje
treść na miejscu. Zmiana tekstu przez stronę unieważnia wcześniejsze odwołanie.
Osobne przyciski sterowane skryptem mogą działać niezależnie od formularza.

Worker odrzuca m.in. rozpoznane formularze prywatne oraz przyciski płatności.
Ta kontrola wykorzystuje etykiety, adresy i cechy formularza. Skutków kliknięcia
nie da się zagwarantować na podstawie wyglądu przycisku. Witryna może wykonać
własny skrypt lub przekierować żądanie. Zatrzymanie dalszych kroków po zmianie
witryny nie cofa tego, co już się wydarzyło.

Worker nie udostępnia skryptów agenta, pełnego DOM,
obrazów, PDF, ruchu sieciowego ani pamięci strony. W pamięci workera pozostają
skróty z losowym kluczem dla fragmentów wpisanego tekstu, używane do maskowania
powtórzeń w wyniku. Krótka końcówka służy do łączenia kolejnych naciśnięć klawiszy.
Przy pierwszym przejęciu i przy zwrocie worker z [kluczem od gatewaya](protocol.md#interaktywny-podgląd-wątku)
zapisuje w lokalnym znaczniku `.private` zaszyfrowany stan filtrów. AES-256-GCM
chroni losowy klucz HMAC, skróty, długości okien i licznik znaków. Przy zwrocie
worker dołącza skrót identyfikujący połączenie z Chrome, karty, aktywną kartę,
dokumenty ramek i adresy stron. Dane uwierzytelniane
wiążą zapis z wersją formatu i sesją. Worker nie zapisuje wpisanego tekstu, końcówki,
treści strony ani klucza szyfrującego. Nie odtwarza w ten sposób loginów projektu
ani danych z sejfu. Zarówno **Reset browser**, jak i archiwizacja usuwają
znacznik dopiero po potwierdzonym zamknięciu sesji. Jeśli worker nie może
potwierdzić zamknięcia, utrzymuje ochronę. Agent nie może wywołać resetu.

Przed przekazaniem pierwszego tekstu, naciśnięcia klawisza lub loginu worker
unieważnia wcześniejszy zapis na dysku. Restart w trakcie wpisywania, starszy
znacznik bez filtrów, brak właściwego klucza lub uszkodzony zapis wykluczają
zwrot. Właściciel może sprawdzić wynik w Preview i [zacząć od nowa](automation-tools.md#przejęcie-przeglądarki-przez-właściciela).

Po restarcie pierwszy dozwolony odczyt strony przez `agent_browser_snapshot`
może automatycznie odtworzyć filtry po potwierdzonym zwrocie. Worker sprawdza
zgodność dokumentów oraz pola prywatne we wszystkich kartach i ramkach.
Zwraca tylko przefiltrowany tekst i nowe odwołania do kontrolek. Przed wysłaniem
działania usuwa z zapisu skrót dokumentów, zachowując filtry. Przywraca go
dopiero po potwierdzeniu wyniku. Brak skrótu, także w starszym zapisie,
zmiana dokumentu lub wykrycie prywatnego wpisu wymagają ponownego sprawdzenia
i zwrotu przez właściciela. Worker nie odtwarza kliknięć ani nie zmienia sesji modelu.

Korzystaj wyłącznie z zaufanej witryny i workera. Witryna otrzymuje wpisane
dane. Nie ma gwarancji wykrycia niestandardowego pola, autouzupełnienia
ani przekształconego tekstu skopiowanego przez stronę. Filtr może również
ukryć zwykły tekst. Delegacja Browser bota ogranicza dostępne narzędzia.
Zwykły wątek z powłoką, inne procesy oraz osoba przy komputerze workera
mogą mieć niezależny dostęp do przeglądarki.

Browser Preview ma menu **Fill login** z loginami, które pasują do originu otwartej strony.
Klient wysyła wejście `login` (nazwa i pole: `username`, `password`, `one_time_code`),
najwyżej jedno w partii. Gateway sprawdza, czy login należy do projektu wątku, i zastępuje
je wejściem `login-text` z polem `AgentPreviewInput.login` (`AgentPreviewLogin`: nazwa,
wartość, strony, `masked`, pole i czas wygaśnięcia kodu). Wartość idzie tylko po linku
workera, bez dziennika. Worker ogranicza ją limitami loginu (`LOGIN_PREVIEW_TEXT_MAX_BYTES`, 20 stron po 300 znaków),
a nie limitem tekstu klawiatury. Wpisuje ją tak samo jak agent: do pola z fokusem, gdy
`securityOrigin` jego ramki należy do stron loginu, przez CDP i z działającym strażnikiem.
Ukrytą wartość rejestruje w maskowaniu i strażniku sesji, widocznej nazwy użytkownika nie
rejestruje, a kod jednorazowy pilnuje do jego wygaśnięcia i minutę dłużej. Kod, który wygasł
(albo wygasa w ciągu sekundy), zanim wpisanie doczekało się w kolejce, nie jest wpisywany:
właściciel dostaje prośbę o ponowny wybór z menu.
Tryb zgody nie dotyczy tej akcji, bo wykonuje ją właściciel. Projekt połączonego komputera
nie ma tego menu.

### Weryfikacja loginów

- `tests/integration/codex-browser-login.live.test.ts`: Windows CI sprawdza
  Basic Auth w lokalnym Agent Browser na danych testowych dla wątków Codex/native
  i CLIProxyAPI. Obejmuje origin, zgodę właściciela, przydział w pamięci, brak
  pliku i sprawdzenie wyniku MCP. Gateway i przeglądarka działają w teście lokalnie,
  a klient MCP zastępuje model.

- `tests/integration/project-logins.test.ts`: zapis tylko do odczytu i zachowanie hasła
  przy edycji, szyfrogram w `project_logins`, konflikt nazw (także zapis z pominięciem
  gatewaya), lista dla agenta bez wartości, przydział tylko dla stron loginu i tylko
  z żywą autoryzacją narzędzia nazywającego ten login, dostawa `memory_only`, odmowa
  `request_secret`, jedno pytanie dla równoległych prób, zgoda i odmowa na całą turę oraz
  osobna zgoda na plik loginu z `ask_each_time` i `outside_browser`, a także zgoda, która
  przyszła po zakończeniu wywołania narzędzia.
- `tests/integration/project-login-preview.test.ts`: wpisanie w Preview zastępuje nazwę
  wartością tylko dla loginu z projektu wątku, najdłuższe hasło przechodzi walidator
  workera, dwa loginy w jednej partii są odrzucane.
- `apps/worker/src/runtime/project-login-memory.test.ts`: przydział bez pliku i bez filtra
  harnessu, odczyt tylko w swojej turze, maskowanie wariantów i po zakończeniu tury,
  maskowanie części pliku loginu.
- `browser-logins.live.test.ts` (`CANOPY_LIVE=1`, `CANOPY_LIVE_BROWSER`): prawdziwy
  agent-browser wpisuje login i kod, maskuje wynik `eval`, blokuje wysłanie hasła do obcego
  serwera (w adresie i w treści JSON) i przepuszcza żądanie do własnej strony. Odrzuca login
  na obcej stronie i w ramce innej witryny (osobny proces), także przy wpisaniu w Preview,
  ukrywa wpisane wartości przed zrzutem w stronie i w tej ramce, zamyka po „restarcie”
  przeglądarkę sesji ze znacznikiem i wykonuje Basic Auth z loginu. Hasło zawiera cudzysłów,
  ukośniki i znak spoza ASCII, a żądanie JSON z escapowaniem `\/` i `\uXXXX` nie dociera
  do obcego serwera.

## Jednorazowa prośba do użytkownika

W trybie prośby do użytkownika `request_secret` przyjmuje `label`,
`description`, opcjonalny `placeholder`, `name` (podpowiedź nazwy zmiennej,
bez automatycznego eksportowania środowiska) i `request_id` do odnawiania
oczekiwania. Trwały request należy wyłącznie do wywołującego wątku.
Ograniczone oczekiwanie można ponawiać; restart nie usuwa pytania.

Karta znajduje się nad composerem, w istniejącym stosie paneli. Użytkownik widzi
oczekujące działanie bez szukania w przewijanej osi czasu. Wartość istnieje tylko
w pamięci kontrolki i żądania HTTPS BFF → gateway. Nie zapisujemy jej w draftach,
localStorage, wiadomościach, interakcjach `ask_user`, notatkach, wynikach narzędzi
ani zdarzeniach. Po zapisie karta pokazuje termin dostępności i cofnięcie dostępu.
Stan kontrolki jest czyszczony po wysłaniu i przy opuszczeniu karty.

Gateway szyfruje wartość AES-256-GCM istniejącym `CANOPY_SECRETS_KEY`. Do workera
przechodzi osobnym komunikatem istniejącego połączenia gRPC, poza trwałym outboxem
komend i dziennikiem zdarzeń. Worker zapisuje plik `0600` w katalogu `0700` poza
workspace. Model otrzymuje tylko ścieżkę, termin i instrukcję użycia wewnątrz
komendy, np. `TOKEN="$(cat '<path>')" program`, bez drukowania wartości.
Nie dodajemy sekretu do env procesu harnessu (wspólnego dla wielu wątków).

Domyślny TTL ręcznie dostarczonego sekretu to 24 godziny. Cofnięcie/wygaśnięcie usuwa szyfrogram z gateway
i plik workera; odłączony worker nie może otrzymać cofnięcia natychmiast, dlatego
lokalnie egzekwuje również termin. Ponowne połączenie synchronizuje stan.
Po restarcie worker usuwa stare materializacje i odtwarza wyłącznie nadal ważne.
Nie da się cofnąć kopii wykonanej już przez uruchomioną komendę ani wyczyścić
wartości z pamięci obcego procesu.

Wątki boczne i forki nie dziedziczą przydziałów ani automatycznego dostarczenia.
Agent w nowym wątku prosi ponownie. Prawa POSIX izolują od innych użytkowników
systemu, nie od procesów tego samego użytkownika: dedykowany użytkownik workera
pozostaje granicą zaufania. Znajomość ścieżki nie jest silną izolacją między
wrogimi agentami mającymi pełny shell na tym samym koncie.
Fork dziedziczący transkrypt providera może poznać samą ścieżkę z wcześniejszego
wyniku narzędzia. Gateway nie daje mu przydziału, ale wspólny UID nie uniemożliwia
samodzielnego odczytu znanej ścieżki przez shell. Silna izolacja wymagałaby osobnych
użytkowników lub przestrzeni plików dla wątków; obecna architektura tego nie zapewnia.

Migracja: `0036_thread_secrets`. Pola istniejących wiadomości proto korzystają
z zakresu `500–519`.

## Kontrakt i trwałość

`request_secret` jest dostępne jako dynamiczne narzędzie Codex oraz
`mcp__canopy__request_secret` serwera MCP Claude. Wywołanie czeka do 120 sekund.
Jeżeli człowiek lub worker nadal nie odpowiedział, zwraca `status: pending`
i `request_id`. Agent odnawia oczekiwanie tym identyfikatorem. Ponowiona prośba
o tę samą etykietę w tym samym wątku dołącza do istniejącego oczekiwania.
Gateway przechowuje żądanie, decyzję i zaszyfrowaną wartość w bazie. Wynik `saved` pojawia się
dopiero po potwierdzeniu zapisu pliku przez właściwego workera.

Przykładowy wynik: `{status: "saved", request_id, file, expires_at, name?, instructions}`.
Inne stany: `pending`, `declined`, `revoked`, `expired`. Odmowa nie tworzy pliku.
Odpowiedź API jest zapisem jednokierunkowym: nie istnieje endpoint odczytu wartości.
Ponowiony zapis nie nadpisuje zaakceptowanego sekretu. Gateway sprawdza właściciela
wątku; agent nie może odnowić requestu innego wątku. Rozmiar wartości to 1–32768
bajtów UTF-8, bez NUL. Nazwa jest wyłącznie podpowiedzią zgodną z nazwą env.

Gateway co sekundę sprawdza w bazie terminy, zaległe dostawy, zmiany połączeń,
nieukończone odtwarzanie po restarcie i zmiany oczekujące na publikację.
Gdy nic nie czeka, wystarcza jedno zapytanie bez zapisów. Gateway uruchamia
synchronizację tylko dla wskazanych workerów. Nadal sprawdza ważność przydziału
i uprawnienia przy dostawie. Usuwa wygasłe szyfrogramy właściciela w partiach
do 256, także przy archiwizacji lub usunięciu wątku. Duża zaległość wymaga kilku przebiegów.
Odczyt wyniku już po TTL zwraca `expired`. Lokalny timer workera egzekwuje expiry
również po utracie połączenia.
Jeżeli sam proces workera nie działa, sprzątanie plików następuje przy jego
ponownym uruchomieniu; nie ma osobnego demona usuwającego je w czasie awarii.
Revoke zeruje szyfrogram od razu i wysyła usunięcie; odłączony worker wykona je po
ponownym połączeniu albo wcześniej po TTL. Rewizje i potwierdzenia chronią przed
ponownym zastosowaniem starego przydziału po revoke. Restart gateway odczytuje stan
z bazy; restart workera usuwa pozostałe materializacje przed synchronizacją.
Odczyt dostaw rezerwuje do 64 rekordów przez `FOR UPDATE SKIP LOCKED`.
Trwały kursor `worker_secret_delivery_cursors` przesuwa niepotwierdzone dostawy za następne,
aby brak potwierdzenia jednego pliku nie blokował późniejszych grantów.
Partia zapisuje jeden kursor zamiast aktualizować każdy grant. Po dojściu do końca
identyfikatorów kolejka zawija; blokady pominięte przez SKIP LOCKED są ponawiane później.
Reset po ponownym połączeniu zeruje potwierdzenia w partiach do 256;
`worker_secret_replays` przechowuje kursor także po restarcie gatewaya.
Do zakończenia resetu wynik nie uznaje starej ścieżki pliku za potwierdzoną.
Potwierdzenia nadal wymagają zgodności workera, wątku, requestu i rewizji.
Zaszyfrowane kopie w backupach/WAL podlegają polityce retencji bazy; zwykłe DELETE
lub UPDATE nie jest kryptograficznym wymazaniem historycznych backupów.

TTL 24 h ręcznego przydziału jest stałą domyślną serwisu; krótszy można wstrzyknąć w fixture.
Nie dodano jeszcze publicznego ustawienia TTL. Klucz pozostaje w `CANOPY_SECRETS_KEY`
i korzysta z identyfikatora klucza `env-v1` (koperta v1, poza pierścieniem kluczy). Prywatne komunikaty gRPC
nie są logowane ani wpisywane do worker_commands. Zdalne połączenie wymaga istniejącej
ochrony transportu TLS lub zaufanego tunelu, tak samo jak sekrety provider instances.

## Pliki i tryby uprawnień

Status (2026-12-09, kod źródłowy). Worker obsługuje pliki z sekretami na
Windows, także pliki projektowe w obsługiwanych profilach Codexa.
[Sekrety projektu w Codexie](codex-adapter.md#sekrety-projektu)

Plik to `<worker-dataDir>/thread-secrets/<thread-id>/<request-id>`. Na systemach
uniksowych katalogi mają `0700`, plik `0600`, a zapis używa `O_EXCL`,
`O_NOFOLLOW` i atomowego rename. Na Windows worker tworzy katalogi i pliki
z chronioną listą DACL dla użytkownika workera i `LocalSystem`. Weryfikuje
uprawnienia na otwartym uchwycie przed zapisem i używa go także do atomowego
opublikowania pliku. Porównuje ścieżkę uchwytu z kanoniczną ścieżką systemową,
także gdy katalog danych jest wskazany przez nazwę 8.3. Odmawia wydania pliku,
gdy nie może potwierdzić jego ochrony lub gdy katalog sekretów znajduje się
wewnątrz workspace.

Codex `read-only` i `workspace-write` pozwalają czytać takie pliki poza cwd; żaden
nowy writable root nie jest dodawany. Claude otrzymuje własny katalog wątku jako
`additionalDirectories`. To uprawnienie katalogowe Claude nie jest mechanizmem
read-only: agent z odpowiednimi uprawnieniami może również zmodyfikować swój plik.
`FULL_AUTO` zachowuje dotychczasowy sandbox i `failIfUnavailable`, bez
`bypassPermissions`. Tryb `ASK` zachowuje zwykłe zgody poleceń; `READ_ONLY` Claude
może odmówić polecenia wymagającego zgody — sekret nie obchodzi tej polityki.
Live testy potwierdzają odczyt w `ASK` i sandboxowanym `FULL_AUTO` obu harnessów.

## Maskowanie i granice bezpieczeństwa

Filtr adaptera ma zamaskować znaną wartość, gdy narzędzie przypadkowo wypisze
ją w tekście przeznaczonym dla modelu. Worker sprawdza gotowość w sesji,
która prosi o przydział. W Claude i Groku wynik może podmienić synchroniczny
hook. W obsługiwanych profilach Codexa worker dodatkowo filtruje żądania
Responses, ponieważ częściowe wyjście polecenia może poprzedzać hook końcowy.
Zakres obsługi zależy od funkcji CLI, transportu i uprawnień wątku.
[Claude](claude-adapter.md#maskowanie-sekretów-w-wynikach-narzędzi),
[Grok](grok-adapter.md), [Codex](codex-adapter.md).

Natywny transkrypt Groka na workerze może zawierać oryginalny tekst po
zamaskowaniu wyniku dla modelu. Uprawnienia systemowe workera, jego
dysk i kopie zapasowe pozostają granicą zaufania. Cofnięcie dostępu
usuwa plik utworzony przez Canopy. Program, który już odczytał sekret,
może zachować własną kopię w pamięci lub na dysku.

Redaktor działa w workerze **przed** `Journal.append`: maskuje dokładną wartość
i jej wariant z escapingiem JSON na `[REDACTED]` w zdarzeniach i usuwa `rawJson`.
Gdy sekret jest aktywny, delty tekstu są wstrzymywane do zakończenia itemu,
aby wartość rozbita na kilka chunków nie wyciekła do UI. Finalny item odtwarza
brakujący output z bufora i maskuje go; bufor przechowuje wzorce do końca itemu,
również po cofnięciu sekretu. Dla dużych pól ogranicza bufor do około 4 MiB.
Oznacza to opóźnienie streamingu do ukończenia itemu podczas używania sekretów.

Redakcja dziennika chroni historię Canopy i jej projekcje w UI. Dla dawnej
prośby ręcznej plik może zostać wydany także sesji bez aktywnego filtra
kontekstu. W tej konfiguracji output shellu może trafić do modelu przed
redakcją zdarzenia w dzienniku. W obu trybach program powinien używać pliku
wewnątrz polecenia. Zakodowane, przekształcone lub częściowe wartości mogą
nie pasować do wzorca. Polecenia uruchamiane na workerze podlegają zwykłej
polityce dostępu do sieci.

Karta wyłącza autocomplete, spellcheck i sugeruje menedżerom haseł ignorowanie
kontrolki. Przeglądarka i rozszerzenia nadal należą do granicy zaufania. Schowek
jest odczytywany wyłącznie po kliknięciu Paste; aplikacja go nie zapisuje i nie
czyści globalnego schowka. Pole czyści się przed fetch oraz po unmount.

## Koperta i rotacja klucza

Szyfrowanie sekretów w spoczynku to AES-256-GCM w jednym z dwóch formatów koperty:

- **v1** (identyfikator klucza `env-v1`): `iv (12) | tag (16) | szyfrogram` pod `CANOPY_SECRETS_KEY`,
  bez danych uwierzytelnianych (AAD). Ten format mają wszystkie dotychczasowe wiersze.
- **v2**: nagłówek `\0CNPYSE`, bajt wersji `2`, długość i identyfikator klucza, potem
  `iv | tag | szyfrogram`. AAD to nagłówek oraz kontekst wiersza: etykieta formatu, tabela,
  kolumna, klucz główny wiersza i opcjonalnie właściciel. Koperta przeniesiona do innego
  wiersza, kolumny lub tabeli nie przechodzi uwierzytelnienia. Pusty element kontekstu jest
  błędem, więc nie powstaje koperta v2 bez powiązania.

Pierścień kluczy obejmuje `project_secrets.ciphertext` i `project_logins.ciphertext`. Kontekstem jest
tabela, kolumna, `project_id` małymi literami i `name`. Obie tabele są poza konsolidacją gatewayów i nie
mają ścieżek kopiujących szyfrogram. Pozostałe kolumny nadal zapisują i czytają v1 kluczem
`CANOPY_SECRETS_KEY`: `secrets`, `thread_secrets`, `config_secrets`, konta konektorów, GitHub,
komunikatorów, push i klucze SSH workerów. Ich przejście na v2 wymaga przepisania ścieżek, które kopiują
szyfrogram między wierszami. Przykłady to `config_secrets` → `secrets` oraz konsolidacja z nowymi
identyfikatorami. To jest plan, nie zachowanie tej wersji.

### Zmienne środowiska

| Zmienna | Znaczenie |
| --- | --- |
| `CANOPY_SECRETS_KEY` | Wymagana, bez zmian. Klucz główny: otwiera koperty v1 i pozostaje kluczem skrótów HMAC (odciski proxy, klucze grantów push, podpis paczki migracji). Dlatego nie podlega rotacji. |
| `CANOPY_SECRETS_KEYS` | Opcjonalna lista `ID:BASE64` rozdzielona przecinkami lub spacjami. ID ma do 64 znaków `a-z0-9._-` i nie może być `env-v1`; klucz to 32 losowe bajty (`openssl rand -base64 32`). |
| `CANOPY_SECRETS_ACTIVE_KEY_ID` | Opcjonalne ID z `CANOPY_SECRETS_KEYS`. Nowe wartości dostają kopertę v2 pod tym kluczem. Bez tej zmiennej zapis pozostaje v1. |

Istniejące instalacje, desktop i Compose bez nowych zmiennych działają dokładnie jak wcześniej.
Błędna lista kluczy zatrzymuje start gatewaya. Komunikat wskazuje zmienną i ID, nigdy wartość klucza.

Odczyt v2 wybiera klucz po ID z nagłówka koperty, więc kolumna `key_id` nie jest potrzebna do
deszyfrowania. Zapis ustawia w niej to samo ID (`env-v1` dla v1), aby wiersze dało się przejrzeć
zapytaniem. Nieznane ID kończy się błędem z nazwą kolumny i ID; nieudane uwierzytelnienie
podaje tylko kolumnę. Wiersz v1, którego IV przypadkiem zaczyna się prefiksem v2 (szansa 2^-64),
nadal się otwiera: po nieudanej próbie v2 następuje próba v1. Bajty v2 nie przechodzą uwierzytelnienia jako v1.

### Rotacja bez przestoju

1. Dodaj nowy klucz B do `CANOPY_SECRETS_KEYS`, zostaw dotychczasowy klucz A i ustaw
   `CANOPY_SECRETS_ACTIVE_KEY_ID=B`. Zrestartuj gateway: nowe zapisy idą pod B, stare wiersze
   nadal się otwierają.
2. Uruchom `canopy-gateway secrets rotate` z tym samym środowiskiem. Gateway może działać.
   Polecenie przepisuje wiersze spoza aktywnego klucza warunkowo (porównanie z poprzednim
   szyfrogramem). Wiersz zmieniony w międzyczasie liczy się jako `changed`; wtedy powtórz polecenie.
   Przepisanie wiersza to zmiana jak każda inna: wyzwalacze `AFTER UPDATE` cofają aktywne przydziały
   tego sekretu lub loginu oraz oczekujące i udzielone zgody na login. Agent w trwającej turze musi
   poprosić ponownie, dlatego najlepiej uruchomić rotację w spokojnym okresie.
3. `canopy-gateway secrets status` liczy wiersze według ID klucza. Gdy zostało tylko B,
   usuń A z `CANOPY_SECRETS_KEYS` i zrestartuj gateway.

Pierwsze włączenie koperty v2 przebiega tak samo, a rolę A pełni `env-v1`. `CANOPY_SECRETS_KEY` zostaje.
Polecenia wypisują wyłącznie liczby wierszy i ID kluczy. Wiersz, którego żaden klucz nie otwiera,
zostaje bez zmian, liczy się jako `unreadable` i daje kod wyjścia 1.

Starszy gateway nie czyta kopert v2. Przed powrotem do takiej wersji usuń
`CANOPY_SECRETS_ACTIVE_KEY_ID`, zostaw klucze w `CANOPY_SECRETS_KEYS` i uruchom `secrets rotate`.
Pierścień bez aktywnego klucza przepisuje wiersze z powrotem do v1. Potem usuń `CANOPY_SECRETS_KEYS`.

### Granice

- `CANOPY_SECRETS_KEY` zawsze należy do pierścienia, więc koperty v1 pozostają akceptowane. Osoba
  z prawem zapisu do bazy może podłożyć starą kopertę v1 tego samego klucza z kopii zapasowej.
  Ochrona przed podmianą dotyczy kopert v2. Ustawienie odrzucające v1 po zakończonej rotacji
  to plan, nie zachowanie tej wersji.
- Automatyczne przeniesienie gatewaya przez SSH przekazuje celowi tylko `CANOPY_SECRETS_KEY`.
  Przy ustawionym `CANOPY_SECRETS_KEYS` odmawia startu i wskazuje powrót do v1. Ręczna migracja
  paczką wymaga przeniesienia obu zmiennych.
- Kopia zapasowa bazy wymaga kopii każdego klucza, którym zaszyfrowano zawarte w niej wiersze.
- `secrets rotate` nie omija wyzwalaczy cofających przydziały: przepisany wiersz cofa przydziały
  i zgody bieżących tur tak samo jak nowa wartość wpisana przez właściciela.

## Weryfikacja

- `secrets.test.ts`: odczyt v1, odrzucenie koperty v2 przeniesionej do innego wiersza,
  tabeli, kolumny lub właściciela, rotacja A → B z usunięciem A, wiersz v1 z prefiksem v2
  oraz walidacja zmiennych bez ujawniania kluczy.
- `sqlite-credential-leases.test.ts`: na SQLite zapis sekretów i loginów projektu kolejno
  pod v1, A i B, odczyt przez przydział workera i wpisanie właściciela, `secrets rotate`,
  usunięcie A, odmowa po podmianie szyfrogramu między wierszami i powrót do v1.
- `project-secrets.test.ts` sprawdza zakres właściciela i projektu, zaszyfrowany
  zapis, poszczególne przydziały, podmianę wartości, odmowę starszego workera
  i wygaśnięcie podczas trwającej tury.
- `project-secret-provider.live.test.ts` używa rzeczywistego CLI Claude, workera
  i gatewaya oraz lokalnej atrapy endpointu modelu. Pierwsze wywołanie prosi o
  zapisany sekret, kolejne odczytuje plik przez Bash. Test sprawdza treść
  żądania po odczycie oraz usunięcie pliku po turze.

- `thread-secrets.test.ts`: rzeczywisty gateway i PostgreSQL, skryptowany worker
  z produkcyjnym magazynem plików; zapis, szyfrowanie, `0600`/`0700`, wynik bez
  wartości, maskowanie wartości podzielonej na chunki, revoke, odmowa, kontrola
  wątku, expiry offline oraz nowe instancje gateway i workera. SQL przeszukuje
  turns, steers, items, events, agent_bus_calls, worker_commands, interactions
  i audit_log w poszukiwaniu plaintextu.
- `secret-queue-batches.test.ts`: wznowienie resetu 600 grantów po restarcie,
  brak zagłodzenia bez potwierdzeń oraz ograniczone wygaszanie tylko własnych grantów.
- `thread-secrets.live.test.ts`: Codex i Claude przez `useLiveProxy`/CLIProxyAPI,
  każdy w `ASK` oraz `FULL_AUTO`; API odpowiada na prośbę, agent porównuje SHA-256
  pliku. Wartość nie występuje w zapisach bazy, wynikach, logach workera ani jego
  transkryptach `.jsonl`. Host i klucz proxy pozostają poza repozytorium i logami.
