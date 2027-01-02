# Konektory Canopy

Status (2027-01-02, kod źródłowy). **Connectors → Webhooks** w webie i Desktopie pozwala
[wysyłać zdarzenia wątków przez HTTPS](webhooks.md), testować odbiorców,
zmieniać sekrety i przeglądać historię dostaw. Ten sam widok obejmuje subskrypcje
utworzone przez zewnętrzne aplikacje MCP.
Dostępność w kanałach zależy od [wydania](release.md).

Status (2027-01-01, kod źródłowy). Boty i wątki z dostępem do aplikacji Slack
mogą [edytować własne posty i aktualizować listy zadań](#bezpośrednia-wysyłka-w-slacku).
Dostępność w nightly, beta i stable zależy od [wydania](release.md).

Status (2026-12-29, kod źródłowy). Odczyt zdalnego katalogu MCP przyjmuje do 512 narzędzi,
64 stron paginacji i 4 MiB łącznej odpowiedzi oraz odrzuca powtarzający się kursor;
zbyt duży katalog zwraca osobną diagnozę (`catalog_too_large`). Zbiorczy katalog zakresu
przyjmuje do 1024 narzędzi i 8 MiB z równomiernym doborem między kontami, wspólnym dla
katalogu tury i stanu sesji panelu. Wątki i boty Claude ładują małe konta konektorów od razu
(budżet 64 KiB), a większe odraczają za `ToolSearch`. Dostępność w nightly, beta i stable
zależy od [wydania](release.md).

Status (2026-12-26, kod źródłowy). W webie i Desktopie widok Connectors rozróżnia
[Slack User i Slack Bot](#ui-i-audyt) przed konfiguracją. Z widoku można wrócić
do przykładu w Explore Canopy lub [planowania przeglądu wiadomości](onboarding.md#poranny-przegląd-wiadomości)
z wybranym projektem, źródłami i terminem, także dla przeglądu tygodniowego. Dostępność w nightly, beta
i stable zależy od [wydania](release.md).

Przy planowaniu przeglądu klient zachowuje identyfikator projektu, także dla
**No project**, i wybór źródeł. Parametr `check` musi pasować do znanego przykładu
`fromTask`. Dla przeglądu w dni robocze klient zachowuje `repeat=weekdays`,
a dla przeglądu tygodniowego `repeat=weekly` i `day` (0 oznacza niedzielę).
Jeśli godzina różni się od domyślnej, parametr `at` przechowuje ją w formacie `HH:MM`.
Na czas logowania klient przechowuje kontekst powrotu w bieżącej
sesji do 10 minut. Dane konta i treść wiadomości pozostają poza tym kontekstem.
Parametr `request` identyfikuje własną prośbę jednorazowo w pamięci karty.
Przy powrocie po pełnym przeładowaniu, np. po zewnętrznym OAuth, trzeba wpisać
ją ponownie. Treść prośby i nazwa kanału nie trafiają do linku powrotnego.
Po powrocie klient sprawdza granty ponownie. Samo połączenie konta nie przyznaje
projektowi dostępu.

Status (2026-12-16, kod źródłowy). Bot może [skonfigurować własne połączenie](#konfiguracja-w-rozmowie-z-botem)
z usługą z katalogu lub zdalnym serwerem MCP. Po udanym logowaniu do właściwego
konta bot może [wrócić do zlecenia także po rozmowie na inny temat](#powrót-do-zlecenia-po-logowaniu).
Dla zgodnego serwera MCP bot może [wznawiać zmiany pozycji i pytać o szerszy zakres publikacji](#zmiany-wielu-pozycji-przez-bota).
Dostępność w nightly, beta i stable zależy od [wydania](release.md).

Status (2026-12-14, kod źródłowy). Po powrocie z przeglądarki Canopy Desktop
odbiera kod OAuth bez ręcznego wklejania, również na już otwartej stronie
Connectors. [Stały redirect OAuth](#stały-redirect-oauth)

Status (2026-12-14, kod źródłowy). Gateway sprawdza [zdarzenia zgłoszeń w Automations](#zdarzenia-zgłoszeń-w-automations)
na kontach z dostępem do wybranego projektu. Sprawdzenie grantu odnosi się do
konkretnego projektu także w zapytaniu pobierającym wiele projektów.
Przepływ może reagować na zmianę statusu lub tytułu i usunięcie przypisania
w GitHub, Jira i Linear. Dla Jira i Linear obsługuje też zmianę priorytetu.

Status (2026-12-12, kod źródłowy). [Lista zgłoszeń](#lista-zgłoszeń-właściciela) może dołączyć historię pracy z bieżącymi uprawnieniami kont i projektów.

Status gałęzi rozwojowej (2026-12-12). Issues korzysta z zapisanych w SQLite
stron GitHub podczas odświeżania w tle. Limit jednej witryny Jira nie usuwa
wyników pozostałych. [Odświeżanie listy](#filtry-i-odświeżanie-listy-zgłoszeń)

Status gałęzi rozwojowej (2026-12-07). Gateway udostępnia modułowi Issues odczyt
kont właściciela z adapterami Linear, Jira i GitHub. Widok Issues w webie i
Desktopie pokazuje te zgłoszenia i stan każdego konta. Kontrakt listy w wersji 2
dodaje filtry autora, trackera i repozytorium, odświeżanie wybranych źródeł,
cache stale-while-revalidate i ustrukturyzowane diagnozy. Odczyty MCP jednego
przebiegu listy współdzielą sesję konektora. [Lista zgłoszeń](#lista-zgłoszeń-właściciela)

Status gałęzi rozwojowej (2026-12-07). Lista pull requestów projektów może odczytywać GitHub MCP z grantem danego projektu i narzędziem oznaczonym jako tylko do odczytu. [Źródła listy pull requestów](github.md#lista-pull-requestów-projektów)

Zewnętrzne aplikacje łączą się z Canopy przez [serwer MCP gatewaya](external-mcp.md).
Widok Connectors dotyczy kont usług, do których łączy się Canopy.

Status gałęzi rozwojowej (2026-12-07). W webie i Desktopie konta konektorów,
GitHub i MCP server są w osobnym widoku szyny: **Connectors** (`/connectors`),
**Connectors → GitHub** i **Connectors → MCP server**. Stare adresy
`/settings/connectors`, `/settings/github` i `/settings/mcp-server` prowadzą
do nowych stron z zachowaniem zapytania i kotwicy. Powrót OAuth w Desktopie
otwiera `/connectors` także wtedy, gdy strona jest już otwarta albo aplikacja
dopiero się uruchamia. Na iOS i Androidzie Connectors i GitHub pozostają w Settings;
mobile nie ma strony MCP server. [Stały redirect OAuth](#stały-redirect-oauth)

Status (2026-12-08, kod źródłowy). Prywatny raport z pracy rozpoczętej na Slacku może uruchomić kartę zatwierdzenia odpowiedzi w oryginalnym wątku. [Bezpośrednia wysyłka w Slacku](#bezpośrednia-wysyłka-w-slacku)

Status (2026-12-06, kod źródłowy). Bot może zarządzać swoimi subskrypcjami również podczas prywatnego zadania właściciela w tle. [Zarządzanie nasłuchiwaniem](bots.md#konfiguracja-nasłuchiwania-przez-prywatną-rozmowę)

Status (2026-12-04, kod źródłowy). Gateway obsługuje konektory w usłudze [ConnectorsRuntime](../apps/gateway/src/connectors/runtime.ts). Operacje gatewaya, w tym blokadę uprawnień tury, dostaje przez port `ConnectorHost` ([ports.ts](../apps/gateway/src/connectors/ports.ts)), bez importów z `core/` ([usługi domenowe](architecture.md#zasady-zależności)).

Status (2026-12-04, kod źródłowy). Po przejściowym błędzie Claude ponawia dołączenie
katalogu konektorów raz w tym samym procesie przed wysłaniem wiadomości do modelu.
Osobny błąd rejestracji serwera automatyzacji nie blokuje potwierdzenia konektorów.

Status (2026-12-01). Wbudowany konektor Atlassian korzysta z MCP v2. Po aktualizacji gatewaya istniejące konta Atlassian z domyślnym adresem v1 zachowują przypisania i wymagają ponownego logowania.

Status (2026-12-01). Bot może wysłać tekst i załączniki z Canopy lub komunikatora na Slack,
Telegram i Discord przez aktywną subskrypcję. Właściciel zatwierdza wysyłkę
dla konta i rozmowy docelowej. [Wspólna rozmowa i adres odpowiedzi](bots.md#wspólna-rozmowa-i-adres-odpowiedzi)

Status (2026-11-29). Konto Slack Bot z Messages obsługuje wysyłkę tekstu
na polecenie z prywatnego czatu. [Bezpośrednia wysyłka w Slacku](#bezpośrednia-wysyłka-w-slacku)

Status (2026-11-29). Konto Slack Bot obsługuje odczyt historii subskrybowanego
kanału na żądanie właściciela. Przy ograniczeniu liczby odczytów bot otrzymuje
czas oczekiwania na kolejną próbę. [Odczyt kanału Slack](bots.md#odczyt-kanału-slack)

Status (2026-11-29). Bezpośredni post bota do wybranej rozmowy Slack może zawierać załączniki. [Bezpośrednia wysyłka w Slacku](#bezpośrednia-wysyłka-w-slacku)

Aktualizacja (2026-11-29). Lista dostępu do projektów w przeglądarce i aplikacji desktopowej pokazuje ich ikony i kolory.

Status (2026-11-28): GitHub w formularzu dodawania konta prowadzi do strony GitHub (dziś Connectors → GitHub).
Tam właściciel łączy konto i przydziela dostęp przy repozytorium. Opcje zaawansowane
udostępniają również serwer GitHub MCP z PAT lub własną aplikacją OAuth.
Istniejące konta MCP można nadal edytować w Connectors. [Zakres narzędzi GitHub](github.md#dostęp-projektu-i-bota-do-repozytorium)

Aktualizacja (2026-11-28): pod `#` kompozytor uwzględnia też konto GitHub z dostępem do repozytorium workspace’u.

Aktualizacja (2026-11-26): bot może obsłużyć turę Slacka bez odpowiedzi lub
powiadomienia właściciela. Dostępność w kanałach określa [promocja wydań](release.md).

Aktualizacja (2026-11-26): strona powrotu OAuth chowa kod pod „Use a sign-in code”,
gdy może automatycznie wrócić do Canopy. Przy powrocie ręcznym pokazuje kod od razu.
Używa logotypu Canopy i palety Birch z zielonym akcentem, w jasnym lub ciemnym wariancie
zgodnym z preferencją systemową.

Aktualizacja (2026-11-26): zapisana aplikacja OAuth typu Custom MCP ma
pierwszeństwo dla pasującego wystawcy. Dla pozostałych wystawców gateway
korzysta z automatycznej konfiguracji OAuth, jeśli ją obsługują.

Aktualizacja (2026-11-25): odpowiedzi MCP z obrazami mają budżet 10 MB, a adaptery
Codex, Grok i Claude przekazują zachowane obrazy w natywnych blokach MCP.

Status (2026-11-24): w web/desktop **Tool accounts** zawiera konta MCP, a po włączeniu modułu Bots
zakładka **Messaging** udostępnia konta wiadomości Slack, Telegram i Discord. Okno **Connect Atlassian**
prowadzi do instrukcji konfiguracji serwera MCP w Atlassian Support.

Status (2026-11-23): sparowany telefon kończy OAuth kodem wklejonym ze strony powrotu.

Projekt i wdrożenie: 2026-11-02. Zakres: konta zdalnych serwerów MCP,
OAuth w gateway, dostęp wybranych projektów i botów oraz jeden kanał wykonania.
Status (2026-11-23): każde konto ma niezależny, domyślnie wyłączony zakres No project.
Aktualizacja (2026-11-23): pod `#` kompozytor wątku wyszukuje zgłoszenia z Atlassian (Jira), Linear i GitHub, pull requesty z GitHub i inne wątki Canopy.
Aktualizacja (2026-11-23): lista kont Slack Bot w web/desktop wyrównuje status do
prawej krawędzi w szerokim widoku i pokazuje go pod nazwą konta w wąskim.
Aktualizacja (2026-11-23): transport OAuth przechodzi na kolejny zweryfikowany
adres po błędzie zestawiania TCP. Log i eksport diagnostyczny opisują błędy sieci OAuth.
Aktualizacja (2026-11-23): logowanie MCP obsługuje publiczny dokument metadanych
klienta OAuth (CIMD), używany m.in. przez ElevenLabs.
Widok Connectors rozróżnia **Slack User** (narzędzia MCP działające jako
użytkownik) i **Slack Bot** (wiadomości przez Socket Mode). Bot settings → Messengers
wybiera konto Slack Bot i jego trasy. Dotychczasowe połączenia i trasy zachowują
identyfikatory, a gateway nadal odnawia rotowane tokeny współdzielonych aplikacji.
Pole Projects w karcie konta obejmuje wszystkie wątki w wybranych projektach,
na każdym workerze projektu. Wątki nadal stosują swój tryb uprawnień. Dostęp botów ustawia się w Bots.
Zgoda na zapis MCP obejmuje konkretną operację. Synchronizacja rozpoznaje podmiot OAuth,
a połączenia z adresami podanymi przez discovery przechodzą kontrolę DNS.
Usunięcie bota odłącza jego przypisania i trasy od współdzielonych kont.
Połączenie Slack Bot korzystające z aplikacji Slack User udostępnia też
sformatowaną wysyłkę jako Canopy przez Slack Web API.
Bot i jego rutyny mogą korzystać ze stałej zgody właściciela na wysyłkę do wybranej rozmowy Slack.
Boty i wątki mogą pobierać udostępnione pliki Slack, a wiadomości Socket Mode mogą zawierać załączniki.
Log gatewaya pokazuje odbiór zdarzeń Socket Mode, przyczyny pominięcia,
wynik zapisu do kolejki i rozłączenia.
Panel web/desktop jest odświeżany reaktywnie w pamięci BFF
i dostarczany przez SSE; autoryzacja uwzględnia zmiany uprawnień bieżącej tury Claude.
Panel natywnego mobile rozróżnia dostęp projektu i katalog bieżącej tury:
Available, Available next turn, Access removed, Unavailable oraz Error.
Zachowuje podłączone konto po odebraniu grantu do czasu aktualizacji katalogu;
szczegóły błędu sesji rozwija się przez Show details.
Aktualizacja (2026-11-23): wątki Claude przyjmują warunkowe schematy narzędzi MCP.
Dostępność kanałów według [release.md](release.md).

## Zgłoszenia w kompozytorze wątku

Jeśli repozytorium workspace’u jest dostępne przez Connectors → GitHub, jego
zgłoszenia i pull requesty pojawiają się w kompozytorze bez dodatkowego konektora.
W widoku Connectors możesz podłączyć Atlassian lub Linear albo przyznać projektowi
dostęp do istniejącego konta MCP. Dla wątku poza projektem włącz No project. Wpisz `#` w kompozytorze,
a następnie klucz, numer lub fragment tytułu. Wyniki są pogrupowane jako
**Issues**, **Pull requests** i **Threads**. Możesz wybrać kilka pozycji
w jednej wiadomości. Agent otrzyma rodzaj, klucz, tytuł, link oraz dostępne
status i opis z chwili wyboru. Wzmianka o wątku pozwala agentowi odczytać go w Canopy.

W repozytorium GitHub wpisz np. `#123`. Przy dostępie przez konektor GitHub możesz
też podać inne repozytorium jako `#owner/repo#123`. Po wyborze w wiadomości zostaje `owner/repo#123`.
W Jira i Linear możesz wpisać np. `#OPS-42`. Możesz też wkleić po `#`
link do zgłoszenia lub pull requestu. Wyszukiwanie tekstowe w Jira obejmuje
do czterech witryn na konto. Link kieruje zapytanie do konkretnej witryny.

Gateway korzysta z API GitHub dla repozytorium workspace’u i z narzędzi odczytu MCP
dla kont właściciela z grantem w wybranym zakresie. Gdy oba źródła zwracają ten sam
link GitHub, kompozytor pokazuje go raz. Przy wysyłce gateway ponownie sprawdza
dostęp do repozytorium lub grant konektora użytego przy wyborze. Ewentualną zmianę zgłoszenia agent wykonuje osobnym
wywołaniem narzędzia przyznanego projektowi, zgodnie z uprawnieniami wątku.

## Źródła sugestii nowego wątku

Status (2026-11-29). Gateway obsługuje odczyt `GetNewThreadSuggestion` na żądanie
kompozytora web i desktop. Ustawienie źródeł jest lokalne dla gatewaya projektu
i domyślnie puste. [Ekran nowego wątku](threads.md#sugestia-nowego-wątku).

GitHub używa zapisanej lokalnie informacji o dostępie do dokładnego repozytorium
workspace’u. Używa wybranego konta GitHub albo jedynego konta użytkownika z dostępem
do repozytorium. Linear wymaga dostępu projektu do wskazanego konta oraz identyfikatora
projektu Linear. Przy zapisie zmienionego konta lub identyfikatora gateway sprawdza
ten jeden projekt przez `get_project`. Zapis odrzuca niedostępny identyfikator
i ponownie sprawdza grant oraz rewizję konta przed zatwierdzeniem ustawienia.
Przekroczenie czasu lub awaria transportu pozwala ponowić zapis z tymi samymi
danymi. Jawny brak projektu kieruje użytkownika do sprawdzenia UUID i dostępu.
Tylko odpowiedź z żądanym UUID potwierdza wybór. Gdy narzędzie zwróci pustą
treść, obiekt bez identyfikatora, inny UUID lub niejednoznaczny błąd, gateway
zachowuje dotychczasowe ustawienia. Formularz podpowiada sprawdzenie UUID
i dostępu konta oraz pozwala ponowić zapis. Linear nie dokumentuje formatu
odpowiedzi `get_project` dla brakującego projektu. [Dokumentacja Linear MCP](https://linear.app/docs/mcp)
Anulowanie kończy weryfikację także podczas oczekiwania na odczyt grantu.
Kompozytor używa narzędzia odczytu z filtrami projektu i bieżącego użytkownika.
Każde źródło zwraca do dziesięciu kandydatów.

Nie ma harmonogramu ani tury modelu. Gateway współdzieli odczyty w toku i trzyma
wybraną sugestię w ograniczonym cache’u w pamięci. Wynik jest świeży przez 10 minut.
Przed zwrotem sprawdza bieżące ustawienie i dostęp do źródła. Wynik ma tytuł, link,
identyfikator i metadane wyboru. Opisy zgłoszeń i odpowiedzi narzędzi nie trafiają do
cache’u sugestii ani do kompozytora.

## Decyzje

Typ konektora opisuje usługę, konto opisuje nazwaną autoryzację (np. „personal”,
„work”), a grant określa dostęp. Konto należy do użytkownika. Domyślnie nie ma
grantów. All projects i All bots obejmują także przyszłe projekty i boty
**tego użytkownika**. All projects obejmuje wyłącznie projekty. Użytkownik osobno
włącza No project dla wątków poza projektami. Wybrane projekty, No project i boty
są niezależnymi zakresami. Każde konto ma własne granty.

Migracja **0041_connectors** przenosi stare `bot_mcp_servers` do kont typu
`custom`, zachowując ID, nazwy, transport i odwołania do zaszyfrowanych nagłówków.
`bot_mcp_connections` stają się grantami wybranych botów. Nie powstają granty
workerów. Stare RPC pozostają adapterem zgodności; nowa konfiguracja korzysta
z Connectors. Stare tabele pozostają wyłącznie jako źródło migracji.

Migracja **0197_connector_project_access** przenosi All workers na All projects.
Indywidualny grant przechodzi na aktywny projekt, jeśli wszystkie znane miejsca
pracy i istniejące wątki projektu były objęte grantem. Instalacje współdzielące
konfigurację mogą mieć dodatkowe miejsca pracy u partnerów, dlatego indywidualne
granty wymagają ponownego wyboru projektów. Granty botów są zachowywane.
Migracja **0207_connector_no_project** dodaje wyłączony zakres No project do
dotychczasowych kont i ustawia tę samą wartość domyślną dla nowych kont.

Gateway jest jedynym klientem zewnętrznego MCP. Tokeny, refresh tokeny, sekrety
aplikacji OAuth i PKCE są zaszyfrowane AES-256-GCM kluczem `CANOPY_SECRETS_KEY`.
Żaden katalog narzędzi ani wynik API nie zawiera tych wartości. Wyniki zdalnych
narzędzi przechodzą redakcję znanych sekretów przed utrwaleniem i wysłaniem.
Test konta klasyfikuje błędy HTTP, OAuth, MCP/JSON-RPC, sieci/TLS i timeout.
Zapisuje zredagowaną diagnozę z fazą (`initialize` / `tools/list`), statusem HTTP
i kodem/komunikatem serwera w `connector_accounts.error` (migracja `0079_connector_errors`).
Gateway zapisuje jedną linię ostrzeżenia, bez surowej przyczyny, nagłówków i URL.
Znane sekrety redaguje `redactConnector`; adresy i typowe formaty poświadczeń
usuwa dodatkowy filtr. Odczyt błędu obejmuje najwyżej 16 KiB odpowiedzi i tylko pola
błędu JSON; HTML i inne pola są pomijane. Pobieranie listy narzędzi (`tools/list`)
przyjmuje do 512 narzędzi, 64 stron paginacji i 4 MiB łącznej odpowiedzi strumieniowej;
powtarzający się kursor kończy pobieranie błędem `invalid_pagination`, a przekroczenie
limitów zapisuje diagnozę `catalog_too_large` z komunikatem wskazującym użycie węższego
endpointu. UI pokazuje przyczynę i działanie,
a diagnozę za „Show details” z kopiowaniem. Widok jest owner-scoped.
Negatywny wynik Test wraca jako konto ze stanem `error` i pustą listą narzędzi;
błędy samego żądania lub zapisu nadal są błędami RPC.
Udany test, ponowne połączenie lub Disconnect usuwa poprzednią diagnozę.
Stan `error` wstrzymuje narzędzia; UI pokazuje „Connection error · Tools unavailable”.
Następne pobranie narzędzi dla uprawnionego projektu lub bota ponawia listing,
także gdy konto ma zapisany katalog. Sukces przywraca `connected` i usuwa diagnozę.
Niepowodzenie nadal wyklucza narzędzia z tej tury; `disconnected` i `needs_reconnect`
nie są automatycznie ponawiane i wymagają ponownego połączenia.
Połączenia MCP nie podążają za redirectami; SSE nie może zmienić origin.
HTTP jest dozwolone tylko dla loopback do lokalnego developmentu; inne endpointy
wymagają HTTPS. Custom MCP jest jawną konfiguracją sieciową właściciela, także
do jego usług prywatnych; nie uruchamia procesów ani transportu stdio.

Konta i aplikacje OAuth są **wspólną konfiguracją** połączonych komputerów. Każdy gateway szyfruje
poświadczenia własnym kluczem; nie wysyła ich do workerów, modeli ani UI. Łącze z wyłączonym Share
configuration nie przenosi definicji ani sekretów. Stan połączenia, diagnoza `error`, ostatnie użycie i namespace są lokalne;
UI opisuje je jako „This computer”. Zakres Projects, w tym All projects,
synchronizuje się z kontem jako jedno pole `projectAccess` z kanonicznymi ID projektów.
Pole `noProject` synchronizuje się niezależnie. Brak pola w starszej konfiguracji
oznacza wyłączony dostęp.
All bots jest wspólne, a indywidualne granty botów są zapisywane w domu bota. Przeniesienie bota nadal wymaga nadania mu dostępu w nowym domu.
Nieudany Test nie publikuje tych lokalnych pól ani nie zwiększa rewizji wspólnej konfiguracji.
Udany Test publikuje tylko rzeczywistą zmianę katalogu narzędzi; sam powrót do `connected`
nie zwiększa rewizji. Zmiana nazwy, grantów lub katalogu na innym komputerze zachowuje
lokalną diagnozę. Dopiero faktyczna zmiana wspólnych poświadczeń usuwa nieaktualny błąd
i ponownie wyznacza lokalny stan połączenia.

Rekordy `connector` i `oauth_app` inicjalizuje gateway przy starcie; migracja **0077_config_connectors**
dodaje czas zapisu aplikacji. Zapis najpierw blokuje `config_clock`, a potem konto, i zapisuje rekord
w tej samej transakcji. Definicja obejmuje typ, nazwę, URL, transport, metodę logowania, dostęp projektów, All bots
i narzędzia; poświadczenia wraz z nagłówkami są jednym sekretnym polem `credentials` w `config_secrets`.
Klient OAuth (także client ID i zapamiętany redirect) jest osobnym zaszyfrowanym rekordem per typ.
`GetConfigBlob` nadal obsługuje wyłącznie treść biblioteki, nigdy sekrety connectorów.

Przy pierwszym scalaniu dwóch niezależnych kont OAuth gateway porównuje typ, URL i skrót
wystawcy oraz podmiotu z odpowiedzi endpointu tokenowego. W Slacku podmiot obejmuje
`team.id` i `authed_user.id`. Taki sam workspace, nazwa konta, klient OAuth lub starszy
skrót bez potwierdzonego podmiotu nie wystarczają do scalenia. W takim przypadku każde
konto zachowuje własne poświadczenia i granty. Istniejące powiązania po globalnym ID
lub zapisanym aliasie nadal obsługują aktualizacje i odnowienia. W kontach nagłówkowych
gateway porównuje dokładną nazwę po NFC i przycięciu spacji oraz nagłówki, przy jednym kandydacie.
Mniejsze id zostaje kanoniczne, alias prowadzi do lokalnego wiersza bez przepisywania grantów.
Odwołania kont w źródłach skilli/marketplace'ów są globalne w rekordzie i lokalne po materializacji.
Gdy konto jeszcze nie dotarło, sprawdzenie źródła prosi o odczekanie i ponowienie.

## Konfiguracja w rozmowie z botem

W prywatnym czacie w Canopy właściciel może poprosić bota np. „Podłącz mi Notion”
albo „Dodaj sobie serwer MCP pod adresem https://example.org/mcp”. Gateway sprawdza
pochodzenie wiadomości przy udostępnianiu narzędzi i przed wykonaniem akcji.
Wiadomości z komunikatorów, zlecenia od innych botów i przebiegi automatyczne
nie dają dostępu do konfiguracji.

Bot sprawdza w `list_connectors` typy usług i stan kont, do których już ma dostęp.
Przez `add_connector` podaje typ (`connector_type`) i nazwę nowego konta (`name`).
Gateway przyznaje dostęp tylko temu botowi i zapisuje grant w audycie.
Bot nie może w ten sposób przejąć istniejącego konta ani zmienić jego uprawnień.
Jeśli konto dostępne dla bota jest rozłączone lub zgłasza błąd, bot może ponowić
prośbę o logowanie przez `request_connector_sign_in` z jego `account_id`.

Dla usług ze stałym adresem gateway używa adresu z katalogu. Dla pozostałych bot
podaje `url` bez poświadczeń, parametrów i fragmentu. Wymagany jest HTTPS,
z wyjątkiem HTTP na pętli zwrotnej. Domyślny transport to Streamable HTTP,
można też wybrać `transport: "sse"`. Bot nie uruchamia serwerów stdio.
W trybach `safe` i `full_auto` jednoznaczne polecenie „Podłącz Linear” albo
„Dodaj serwer MCP https://example.org/mcp” wystarcza do utworzenia konta
z domyślną metodą logowania i transportem HTTP. Gateway sprawdza całą wiadomość
właściciela, wskazaną usługę lub adres oraz nazwę konta, jeśli podano ją przy
adresie. Wyjątek dotyczy pierwszego dodania w turze bez cytatów, załączników
i dodatkowych wskazówek. Gdy np. właściciel pisze tylko „Podłącz mój system
zgłoszeń”, bot potrzebuje [jednorazowej zgody](bots.md#stałe-reguły-zgody)
przed pierwszym połączeniem. W trybie **Full access** gateway pomija tę zgodę
dla stałego adresu z katalogu lub dokładnego adresu podanego przez właściciela
w bieżącej wiadomości.

Dla usług z katalogu domyślną metodą logowania jest pierwsza z listy dla danego typu.
Własny serwer MCP (`custom`) domyślnie używa `auth: "auto"`. Gateway nawiązuje
połączenie bez poświadczeń i pobiera listę narzędzi bez ich wywoływania.
Po sukcesie konto jest gotowe. Przy HTTP 401 lub 403 z `resource_metadata`
w `WWW-Authenticate` gateway proponuje OAuth, w pozostałych przypadkach 401 lub 403
prosi o token lub nagłówki. Inny błąd przerywa próbę bez utworzenia konta.
Gdy metoda jest znana, bot może od razu wybrać `oauth` lub `headers`
spośród metod obsługiwanych przez dany typ.

Jeśli potrzebne są poświadczenia, bot dostaje wynik `awaiting_owner`. Gateway
dodaje do rozmowy zdarzenie z `BotMessage.connector_setup_account_id` (459).
Karta pokazuje usługę, konto i adres serwera. **Sign in** otwiera formularz
[OAuth](#oauth), a **Add token** pozwala wpisać token lub nagłówki i sprawdzić
połączenie. Kod i poświadczenia trafiają do gatewaya poza rozmową. Szczegóły
opisują instrukcje dla [webu i Desktopu](ui-api.md#łączenie-konta-z-rozmowy-z-botem)
oraz [telefonu](mobile.md#podłączanie-konta-w-czacie-bota).

### Powrót do zlecenia po logowaniu

Po udanej wymianie kodu OAuth dla MCP albo po udanym teście zapisanych nagłówków
gateway wznawia pracę w prywatnej rozmowie. Właściciel nie musi pisać „kontynuuj”.
Sam zapis tokenu, odmowa logowania, nieudany test i zgoda na wiadomości Slack Bot
nie uruchamiają bota. Po odrzuceniu tokenu można go poprawić i powtórzyć test.

W prywatnym czacie z botem może czekać kilka niezależnych próśb. Jeśli po
prośbie o dostęp do katalogu właściciel pyta o faktury, bot może odpowiedzieć
na nowe pytanie i po logowaniu odczytać dane z katalogu. Logowanie wznawia
tylko zadanie przypisane do karty tego konta. Ponowna prośba o kartę tego
samego konta zastępuje wcześniejszą.

Przy każdej kolejnej prywatnej wiadomości właściciela bot wywołuje
`review_pending_requests` bez argumentów. Dostaje treść pierwotnych zleceń
i identyfikatory oczekujących kart konektorów oraz [sejfu](bots.md#sejf-osobisty).
Płatności wymagają aktualnego zlecenia i nie trafiają na listę. Dla każdej
karty bot podaje jej `id` oraz `decision`. Wybiera `unrelated` tylko wtedy,
gdy nowa wiadomość dotyczy niezależnej sprawy i niczego nie zmienia we
wcześniejszym zadaniu. Przy korekcie, odwołaniu, zastąpieniu zlecenia lub
wątpliwościach wybiera `cancel`. Taka decyzja dotyczy powrotu do zadania.
Nie zmienia poświadczeń ani grantów.

Gateway wymaga osobnego potwierdzenia niezależności w każdej zakończonej
turze pomiędzy zleceniem a powrotem. Sprawdza identyfikatory i treść wiadomości.
Brak decyzji, przerwanie, **Stop**, dodatkowa wiadomość w tej samej turze
lub edycja na karcie zatwierdzenia blokują powrót. Dodatkowo gateway odrzuca częste jawne
polecenia wycofania lub korekty po polsku i angielsku, nawet jeśli bot błędnie
zaklasyfikował wiadomość. Ocena związku tematów zależy od modelu. Po zmianie
tematu gateway dopuszcza w tej kontynuacji wyłącznie narzędzia MCP danego
konta oznaczone jako tylko do odczytu. Do wprowadzenia zmian potrzebne jest
nowe polecenie właściciela. Gdy nie da się wznowić zadania, udane logowanie
nadal zmienia stan konta widoczny na karcie.

Gateway wiąże kartę z kontem, jego rewizją i zakończonym wywołaniem
`add_connector` lub `request_connector_sign_in`. Jeśli zna wcześniejszą tożsamość
OAuth, wymaga jej potwierdzenia po ponownym logowaniu. Tylko zapis poświadczeń
bez zmiany konfiguracji przenosi oczekującą kartę na nową rewizję. Zmiana
adresu, metody lub grantów unieważnia poprzednią prośbę.

W tej samej transakcji co udane połączenie gateway oznacza kartę jako
wykorzystaną i zapisuje turę z unikalnym kluczem `connector:<id karty>`.
Ponowienie callbacku, kolejny test ani restart gatewaya nie dodają drugiej tury.
Jeżeli logowanie zbiegnie się z nową wiadomością, zadanie może czekać w kolejce
za jej obsługą. Przy pobieraniu pracy, przekazywaniu jej workerowi i wywoływaniu
narzędzi gateway ponownie sprawdza aktualność zlecenia, zakończenie tury
źródłowej, aktywność bota, stan konta i grant. Przerwanie tury
źródłowej zatrzymuje też oczekującą kontynuację. Bot dostaje zdarzenie systemowe
z identyfikatorami wiadomości, tury i konta. Obowiązują bieżące uprawnienia
i zasady zatwierdzania działań. Zdarzenie nie uprawnia do konfiguracji kolejnych
kont.

## Zmiany wielu pozycji przez bota

Właściciel może w prywatnym czacie zlecić botowi np. publikację ilustracji
i po restarcie wrócić do pozycji, dla których brakuje potwierdzenia. Wymaga
to SQLite i połączonego konta `custom` z dostępem dla tego bota oraz
[zgodnego serwera MCP](#kontrakt-serwera-mcp-dla-zmian-pozycji). Bot widzi
`batch: true` przy koncie w `list_connectors`. Samo udostępnienie konta
projektowi nie udziela dostępu botowi. Narzędzia wymagają bezpośredniej
wiadomości właściciela w Canopy. Automatyczny powrót po logowaniu nie
zastępuje takiej wiadomości.

- `run_connector_batch` przyjmuje `account_id`, nazwę jednej operacji
  `operation` i tablicę `items` z 1–50 pozycjami. Każda zawiera unikatowy
  `item_id` i obiekt `input` zgodny z opisem operacji w usłudze.
  Nazwa operacji może mieć do 100 znaków, identyfikator pozycji do 200,
  a całe żądanie do 64 000 znaków. Większy katalog bot dzieli
  na rozłączne partie. Tak samo zmienia pojedynczą pozycję.
- `get_connector_batch` bez argumentów zwraca `batches` z ostatnimi 50
  zleceniami tego bota na dostępnych kontach. Z `batch_id` zwraca szczegóły.
  W wyniku są m.in. `batch_id`, `operation`, `account_id`, `status`, liczby
  `succeeded` i `total`, a przy karcie także jej stan `approval`. Szczegóły
  zawierają `items` ze stanem każdej pozycji, podsumowaniem i opcjonalnym
  odnośnikiem HTTPS. `partial` oznacza, że tylko część ma potwierdzony
  sukces. Przy braku sukcesów wynik to `pending`, `failed` lub `unknown`.
- `resume_connector_batch` z `batch_id` pomija pozycje `succeeded`.
  Dla `unknown` najpierw sprawdza wynik w usłudze. Wznawia przerwane
  pozycje oraz te, dla których usługa potwierdziła brak skutku. Błąd
  odczytu jednej pozycji nie zatrzymuje pozostałych. Bot powinien pokazać
  właścicielowi uzyskane odnośniki i osobno wskazać braki oraz niepewne wyniki.

Gateway przed zapisem sprawdza zakres dla każdej pozycji. Jeśli np. publikacja
wersji roboczej obejmie także wcześniejsze poprawki innej osoby, **cała
partia czeka na decyzję**. Jedna karta pokazuje konto, operację, pozycje,
żądane dane i dodatkowe skutki przy właściwych identyfikatorach. Dotyczy to
również **Full auto** i **Full access**. W trybach `safe` i `always` każda
partia z zapisem wymaga zgody. Stała reguła nie wystarczy. Odmowa lub
wygaśnięcie zostawia pozycje bez zapisu. Powrót po odmowie wymaga nowej
wiadomości właściciela i ponownej decyzji. Zgoda dotyczy jednej próby.
Przed każdym zapisem gateway sprawdza zakres ponownie. Zmiana rewizji
lub listy dodatkowych skutków daje `conflict` i wymaga nowego sprawdzenia
przy wznowieniu.

[Dziennik SQLite](../packages/db/src/sqlite-schema/v34-connector-batches.sql)
wiąże partię z właścicielem, botem, kontem i jego rewizją. Gateway sprawdza
bieżącą turę, uprawnienia, kartę i wersję próby również po odkryciu narzędzi
w sesji MCP. Nowsza wiadomość właściciela zatrzymuje dalsze zapisy w starej
turze. Zmiana rewizji konta, np. po zmianie grantów, blokuje wznowienie
starej partii. Usunięcie konta usuwa jej lokalny dziennik. Dane wejściowe,
podgląd i wyniki są trwałe. Nie umieszczaj w nich sekretów ani odnośników
z tokenami dostępu.

### Kontrakt serwera MCP dla zmian pozycji

Usługa powinna opisać obsługiwane operacje i pola `input` w zwykłym narzędziu
odczytu, np. na liście produktów. Gateway oczekuje w `tools/list` dokładnie
jednego wystąpienia każdego z trzech narzędzi. Odczyty wymagają
`annotations.readOnlyHint: true` bez flagi destrukcyjnej. Zapis musi być
oznaczony jako narzędzie mogące zmienić dane. Wynik każdego wywołania
ma być obiektem w `structuredContent`, z właściwym `item_id`, bez dodatkowych
pól i o długości do 20 000 znaków JSON. Sam tekst w `content` niczego nie
potwierdza. Rewizja może mieć do 512 znaków. Lista dodatkowych skutków
może zawierać do 30 jednowierszowych opisów po 800 znaków. Pozycje,
które nie mieszczą się na karcie o limicie 100 000 znaków, zostają
bez zapisu do osobnego sprawdzenia przy wznowieniu.

| Narzędzie MCP | Argumenty | Wynik |
|---|---|---|
| `canopy_batch_preflight_v1` (odczyt) | `operation`, `item_id`, `input`, `idempotency_key` | `item_id`, niepusta rewizja tekstowa `revision` i `additional_changes` jako tablica opisów wszystkich skutków poza wskazaną zmianą. Pusta tablica potwierdza brak takich skutków. |
| `canopy_batch_apply_v1` (zapis) | Jak wyżej oraz `expected_revision` | `item_id`, `status` równy `succeeded`, `failed`, `conflict` lub `unknown`, niepusty tekst `summary` i opcjonalny `url`. |
| `canopy_batch_status_v1` (odczyt) | `operation`, `item_id`, `idempotency_key` | Jak przy zapisie. Dozwolony jest też status `not_applied`, jeżeli operacji na pewno nie wykonano. |

Serwer musi obejmować rewizją cały zakres publikacji, także zmiany innych
osób. W jednej operacji atomowej sprawdza rewizję, wykonuje zapis i utrwala
wynik pod kluczem idempotencji. Ten sam klucz nie może wywołać drugiego
skutku. Gateway wylicza go z identyfikatorów bota, konta i pozycji, nazwy
operacji i uporządkowanych parametrów wejściowych. Próba ponownego
uruchomienia identycznej pracy, także jako części innej partii, wskazuje
istniejące zlecenie. Dla niezależnych wersji materiału usługa powinna
uwzględniać identyfikator wersji w `input`.

Gateway zapisuje `unknown` **przed** wysłaniem zmiany, a po odpowiedzi utrwala
wynik dla tej pozycji. Utrata połączenia, nieprawidłowa odpowiedź albo
restart między skutkiem i potwierdzeniem pozostawiają `unknown`. Sam brak
potwierdzenia nie uprawnia do powtórki. Serwer może zwrócić `failed`,
`conflict` albo `not_applied` tylko wtedy, gdy wie, że nie doszło do zmiany
i wcześniejsza próba nie zakończy się później sukcesem.

Test połączenia pokazuje pełny katalog. W zwykłym katalogu bota i wątku
oraz przy bezpośrednim wywołaniu gateway blokuje trzy zastrzeżone nazwy
i pozostałe zapisy na koncie zgłaszającym choć jedną z nich. Zniknięcie
całego kontraktu po jego wykryciu powoduje błąd testu konta `custom`.
Narzędzie `canopy_read_receipt_v1` jest również zastrzeżone dla
weryfikacji potwierdzeń. Pozostają dostępne zwykłe odczyty. Gateway ufa
zgodnej usłudze w kwestii adnotacji odczytu, kompletności listy skutków,
atomowości i prawdziwości potwierdzeń. Konta bez adaptera zachowują
zwykłe zasady MCP i nie zapewniają tych gwarancji.

[Test gatewaya z lokalnym serwerem MCP](../tests/integration/bot-connector-batch.test.ts)

## OAuth

BFF rozpoczyna autoryzację i przekazuje callback do gateway przez uwierzytelnione
gRPC. Publiczny callback to `/api/connectors/oauth/callback` na origin Canopy.
Gateway używa MCP SDK **1.32.2**: protected resource metadata (RFC 9728),
metadata authorization servera (RFC 8414), CIMD, DCR i Authorization Code + PKCE S256.
Gateway rozwiązuje nazwy docelowe przed połączeniem i łączy się z wybranym adresem IP,
zachowując nazwę hosta dla TLS. Dla celu wskazanego w metadanych wszystkie odpowiedzi DNS
muszą być publiczne. Prywatny adres jest dopuszczony dla dokładnego origin wpisanego przez
właściciela serwera MCP lub zarejestrowanego wystawcy. Inny port jest osobnym origin.
W obrębie operacji OAuth gateway zachowuje listę zweryfikowanych adresów dla originu
i preferuje adres, który odpowiedział. Gateway próbuje kolejnego adresu z tej
samej listy po odmowie TCP, braku trasy lub lokalnego adresu źródłowego albo
upływie 2 sekund na zestawienie TCP. Próby odbywają się sekwencyjnie, bez ponownego DNS, w ramach
20-sekundowego limitu żądania.
Żądanie HTTP trafia do transportu po zestawieniu TCP. Błąd TLS, przerwanie
odpowiedzi i status HTTP kończą bieżące żądanie bez przejścia na inny adres.
Origin rozpoznany jako publiczny pozostaje publiczny przy wymianie kodu,
odświeżaniu i odwołaniu tokenu. Gateway odrzuca przekierowania.
Przy błędzie startu przed wyświetleniem zgody gateway zapisuje etap: discovery,
rejestracja klienta, przygotowanie autoryzacji albo zapis stanu. Przy discovery
i rejestracji zapisuje też status HTTP, jeśli otrzymał odpowiedź. Komunikat
rozróżnia problem z siecią, metadanymi i rejestracją klienta. Gdy błąd sieci
podczas odświeżania blokuje wywołanie narzędzia, gateway zapisuje kod z
zamkniętej listy i zwraca wskazówkę ponownego połączenia konta. Log i eksport
pomijają URL-e, nagłówki, odpowiedzi dostawcy i dane sesji.
Losowy, jednorazowy state ma TTL 10 minut, wiąże konto i właściciela oraz osobny
sekret sesji przeglądarki w cookie HttpOnly/SameSite=Lax. Desktop otwiera
autoryzację w przeglądarce systemowej, oddzielnej od sesji Electrona; zamiast
cookie używa losowego powiązania przechowywanego wyłącznie w procesie lokalnego
BFF. Restart BFF unieważnia rozpoczęte logowanie desktopu. Callback zużywa state
atomowo przed wymianą kodu. Nie ufa origin ani adresowi powrotu z parametrów URL.
Sekrety aplikacji wprowadza się raz na typ konektora w ustawieniach właściciela.
Wynik to mała strona z ustalonym komunikatem; parametry dostawcy nie trafiają do
HTML ani logów, a skrypt usuwa je z bieżącego adresu. W desktopie strona próbuje
otworzyć `canopy://connectors` i ma przycisk „Open Canopy”, gdy przeglądarka
wymaga kliknięcia. Link pokazuje widok Connectors; powrót fokusu także
odświeża stan kont. W Electronie wynik wraca bezpośrednio do widoku Connectors.
Zakończony OAuth, zmiana kont i grantów oraz błąd odświeżenia tokenu docierają do każdego
otwartego klienta jako `OverviewUpdate.connectors_changed` (bez stałego odpytywania strony;
[ui-api.md](ui-api.md#współdzielone-odczyty)). Granty sprawdza zawsze gateway przy wykonaniu.
Na iOS i Androidzie uwierzytelnione parowanie wskazuje klienta mobilnego. Telefon
nie ma callbacku BFF. Gateway wybiera adres z rejestracji klienta albo stały adres
wdrożenia i wysyła losowy state bez celu przekierowania. Po zgodzie użytkownik
kopiuje kod ze strony powrotu do formularza, który rozpoczął logowanie. Wymiana
sprawdza ten sam state, powiązanie formularza i PKCE. Dotyczy to także zgody Slack Bot.

### Stały redirect OAuth

Nowe rejestracje DCR oraz aplikacje konfigurowane ręcznie (`oauth_app_required`: Slack, GitHub OAuth app)
korzystają z **jednego stałego redirect URL dla wszystkich instalacji**: statycznej strony
`https://itsoltech.github.io/canopy/oauth/callback` (GitHub Pages tego repozytorium,
źródło `site/oauth/`, workflow `pages.yml`). Dzięki temu manifest aplikacji Slack jest
identyczny wszędzie, współpracownicy mogą dzielić jedną aplikację bez dopisywania
własnych redirectów, a dostawca widzi wyłącznie adres HTTPS — także gdy Canopy działa
na `http://` w sieci lokalnej.

Warunkiem użycia tej strony jest jawne ogłoszenie `S256` w
`code_challenge_methods_supported` metadanych serwera autoryzacji. Gateway wybiera adres
po discovery, przed DCR. Przy DCR wysyła `redirect_uris = [stały adres]`. Dotyczy to
Notion, Linear, Atlassian i własnych serwerów MCP, a także endpointów Microsoft 365
i Google Workspace skonfigurowanych przez właściciela. Decydują metadane konkretnego
serwera, nie nazwa konektora. Bez ogłoszonego S256 DCR zachowuje callback instalacji;
SDK nadal wysyła challenge S256 i odrzuca metadane jawnie wykluczające tę metodę.
Zapisana aplikacja ze stałym redirectem bez ogłoszonego S256 nie rozpoczyna logowania.
Uwierzytelnianie tokenem lub nagłówkami nie używa redirectów.

Jeśli serwer autoryzacji ogłasza `client_id_metadata_document_supported: true`,
gateway może użyć `https://itsoltech.github.io/canopy/oauth/client-metadata.json`
jako identyfikatora publicznego klienta. GitHub Pages publikuje dokument razem
z jego dedykowanym callbackiem `https://itsoltech.github.io/canopy/oauth/client-callback`.
Ta strona przekazuje kod wyłącznie do aplikacji desktopowej lub pokazuje go
do skopiowania. W web po zgodzie użytkownik kopiuje kod, wraca do Canopy
i wkleja go w „Paste a sign-in code”.
Ręcznie skonfigurowana aplikacja i pasująca zapisana rejestracja mają pierwszeństwo.
W Custom MCP gateway używa zapisanej aplikacji tylko dla jej wystawcy. Dla
innego wystawcy wybiera zapisany klient tego konta, CIMD lub DCR według
metadanych serwera i warunków rejestracji.
Instalacja z własnym `CANOPY_OAUTH_REDIRECT_URL` korzysta z DCR, jeśli serwer
je oferuje. W wydaniu z obsługą CIMD ElevenLabs można dodać jako Custom MCP server
z adresem `https://api.elevenlabs.io/v1/mcp`, transportem Streamable HTTP
i logowaniem OAuth.
[Dokumentacja ElevenLabs](https://elevenlabs.io/docs/eleven-api/resources/mcp-server)

Gateway używa tego adresu jako `redirect_uri` w autoryzacji i w wymianie kodu (PKCE S256
pozostaje obowiązkowe), a drogę powrotu zapisuje w `state`
(`packages/domain/src/oauth-return.ts`): `<nonce>.w.<base64url callbacku instalacji>`
albo `<nonce>.d` dla desktopu. Strona przekierowania przekazuje query bez zmian, ale tylko
na `http:`/`https:` ze ścieżką dokładnie `/api/connectors/oauth/callback`, bez danych
logowania, query i fragmentu; inaczej pokazuje błąd (brak open redirect). Ma
`referrer: no-referrer`, CSP `default-src 'none'` ze skryptem i stylem dopuszczonymi
hashem, nie ładuje skryptów zewnętrznych ani analityki i usuwa query z historii.
Logotyp jest osadzony w dokumencie.

Dlaczego to bezpieczne: przez przeglądarkę przechodzi tylko jednorazowy, krótko ważny
kod, bezużyteczny bez weryfikatora PKCE, który ma wyłącznie gateway
(oraz client secret, jeśli aplikacja go ma). Dotyczy to również publicznych klientów DCR.
Gateway przechowuje tylko hash całego `state`, więc zmieniony adres powrotu, obcy albo
powtórzony state nie pasuje: callback nadal sprawdza state jednorazowo, z właścicielem,
powiązaniem przeglądarki i TTL 10 minut. Strona niczego nie dodaje do tego, czemu gateway
ufa. Logi GitHub Pages mogą zobaczyć kod w URL; z powyższych powodów nie da się go użyć.

Trzy drogi powrotu:

1. **Serwer/web** — przekierowanie (`location.replace`) na callback instalacji.
2. **Desktop** — strona otwiera `canopy://oauth/callback?…` (ten sam schemat i parser
   `desktopLink()` co `canopy://enroll` i `canopy://connectors`). Proces główny przyjmuje
   tylko `oauth/callback`, wyłącznie klucze `code`, `state`, `error`, `error_description`,
   `iss` (każdy raz) i state desktopu; zachowuje wynik, pokazuje okno i ładuje
   `/connectors`, które po każdej nawigacji, także na już otwartą stronę, odbiera kod
   mostem desktopu (`takeConnectorOAuth`) i kończy logowanie przez `POST /api/connectors/oauth/code`. Przeglądarka nie łączy się z
   `http://127.0.0.1`.
3. **Ręcznie, zawsze dostępne** — przy automatycznym powrocie „Use a sign-in code” rozwija
   instrukcję i kod. Przycisk „Copy code” znajduje się pod przewijanym polem z kodem.
   Gdy wklejenie kodu jest jedyną drogą, instrukcja i kod są widoczne od razu.
   Kod zawiera `state` i `code` jako jeden nieprzezroczysty ciąg. Dialog Connect ma pole
   „Sign-in code” (w desktopie pojawia się po 5 s oczekiwania albo na żądanie).
   Gateway (`pasted_code`) sprawdza state tak samo
   jak callback i wymienia kod tak samo. Powrót przez deep link zamyka otwarty dialog
   tego konta i odświeża listę. Ponowne wklejenie po udanym powrocie potwierdza
   „Already connected”; nie wymienia kodu ponownie. Migracja `0081_connector_oauth_completion`
   zapisuje potwierdzenie dopiero razem z tokenami, więc wcześniejsze połączenie konta
   nie zamienia nieudanej wymiany w sukces. Potwierdzenie podlega temu samemu właścicielowi,
   powiązaniu i TTL. Błędy rozróżniają zużycie, wygaśnięcie, inne okno i niepoprawny format;
   odrzucenie przez dostawcę zachowuje zredagowany powód w „Show details”.

`CANOPY_OAUTH_REDIRECT_URL` zmienia stały adres (HTTPS albo loopback). Instalacja może
wskazać własny callback i ominąć stronę; wtedy musi go zarejestrować u dostawcy. Zapisana
aplikacja pamięta redirect, z którym ją zapisano, więc późniejsza zmiana zmiennej nie psuje
istniejących aplikacji. Ręczne aplikacje zapisane bez redirectu nadal używają callbacku
instalacji; formularz Advanced pokazuje dla nich ten adres. Nie można automatycznie
zmienić redirectu aplikacji zarejestrowanej ręcznie u dostawcy.

Konto CIMD lub DCR pamięta identyfikator klienta i dokładny redirect w zaszyfrowanych poświadczeniach
(`Credentials.redirectUri`). Zmiana konfiguracji nie zmienia rozpoczętej wymiany kodu
ani odświeżania istniejących tokenów. Stare rejestracje nadal działają. Dopiero jawne
Reconnect wykonuje discovery ponownie i wybiera aktualny adres: stały dla S256,
callback instalacji bez ogłoszonego S256 albo override. Gdy adres i issuer są takie
same, używa istniejącego klienta. Gdy się zmienią, wybiera klienta CIMD lub rejestruje
nowego przez DCR. Zmiana endpointu lub sposobu uwierzytelniania usuwa poprzednią
rejestrację. W obu krokach jednej sesji (autoryzacja i wymiana kodu) gateway
wysyła identyczny `redirect_uri`.

Każde konto zachowuje własną rejestrację/tokeny; odświeżanie jest serializowane
blokadą konta w gatewayu. Brak możliwości
odświeżenia oznacza `needs_reconnect`. Disconnect najpierw odbiera dostęp,
następnie próbuje revoke i usuwa lokalne tokeny niezależnie od wyniku dostawcy.
Delete (`DeleteConnectorAccount`) usuwa konto, granty, stany OAuth i rekordy deduplikacji na komputerach
grupy; wpisy audytu zostają bez powiązania z kontem. Nie wykonuje revoke: to pozwala przywrócić konto
z zaszyfrowanej historii przez 90 dni. Partner pokazuje jedną notkę z Restore. Restore przywraca definicję
i poświadczenia, ale nie odtwarza konkretnych grantów; historię timeline zachowuje zapisana nazwa konta.
Jawne Disconnect nadal wykonuje revoke i replikuje brak poświadczeń. Konflikt zmian ma notkę z Restore;
sekrety są w niej wyłącznie jako „A different key”, a hash tożsamości jako „A different account”.
Potwierdzenie Disconnect mówi „Computers sharing configuration lose access to this account. You can
reconnect it later.” Potwierdzenie Delete mówi „This removes the account from computers sharing
configuration. Threads and bots lose access. A linked computer can restore it for 90 days.”
Pola notek używają etykiet „Connector”, „Name”, „Endpoint”, „Transport”, „Sign-in method”,
„Project access”, „All bots”, „Tools”, „Account”, „Credentials” i „Deleted”.

Odświeżenie tokenów jest zmianą sekretnego pola z nowym HLC. Przyjęcie nowszych poświadczeń usuwa lokalne
`needs_reconnect`; spóźniony starszy token przegrywa i pozostaje tylko w zaszyfrowanej historii.
Równoległe odświeżanie między komputerami może chwilowo skończyć się `needs_reconnect` na przegranym,
aż dotrze nowszy token. Sesje state/PKCE i ich weryfikatory zostają lokalne; stały redirect, `canopy://`
i paste-code działają jak wcześniej. Disconnect revokuje tokeny na zewnątrz, Delete nie.

## Harnessy i zgody

Worker otrzymuje wyłącznie deskryptory: ID konta, nazwę, schemat i opis narzędzia.
Claude Agent SDK **0.3.316** / Claude Code **2.1.316**: narzędzia w serwerze MCP
w procesie workera (`mcp__canopy__…`). Katalog zachowuje oryginalny JSON Schema
konektora, łącznie z regułami `if`/`then`/`else`. Adapter przekazuje pełne argumenty
do gatewaya. Za walidację schematu odpowiada serwer narzędzia. Narzędzia platformy i małe
konta konektorów (do 64 KiB zserializowanych definicji łącznie) zachowują `alwaysLoad`,
natomiast większe konta pomijają tę flagę, więc Claude Code odracza je za `ToolSearch`
zamiast wysyłać wszystkie schematy w pierwszym żądaniu (tak samo w botach Claude, przy
zachowaniu izolacji narzędzi hosta).
Codex **0.164.0**: prywatny lokalny HTTP MCP
`canopy_connectors`. Grok: lokalny HTTP MCP przekazany przez ACP.
Nazwy są stabilne i rozdzielone per konto (`github_work_<id>__create_issue`),
także gdy nazwy dwóch kont są identyczne po normalizacji. Opisy podają typ i konto.
Rename unieważnia cache opisów; techniczna nazwa narzędzia pozostaje stabilna.
Zbiorczy katalog dla projektu, zakresu No project lub bota mieści do 1024 narzędzi
i 8 MiB zserializowanych definicji; po przekroczeniu tych limitów dobiera narzędzia
równomiernie między kontami (round-robin), żeby jeden duży serwer nie zagłodził
kolejnych kont. Tę samą selekcję stosuje obliczanie stanu sesji w panelu wątku.
Wywołanie `AgentToolCall` wraca istniejącym linkiem gRPC do gateway. Gateway
sprawdza workera, właściciela wątku, bieżącą turę, grant projektu lub No project
i bieżący katalog konta. Katalog narzędzi wątku stosuje tę samą regułę zakresu.
Zmiana grantów odbiera możliwość wykonania natychmiast. Katalog istniejącego wątku
aktualizuje się przed następną turą, z zachowaniem historii i bez przerywania pracy
([mechanizmy adapterów](#ograniczenia-sesji-harnessów)). Odebrany grant blokuje
wykonanie również wtedy, gdy stary katalog nadal pokazuje narzędzie.

Boty dostają katalog kont ze swoich grantów i wykonują MCP w gateway. Istniejąca
polityka `safe` przepuszcza tylko `readOnlyHint=true`, bez `destructiveHint=true`;
pozostałe wywołania mają kartę zgody. `always` pyta także o odczyty,
`full_auto` przepuszcza narzędzia bez kart; pytania do użytkownika pozostają.
Zmiana adnotacji zdalnego narzędzia na zapis nadal wymaga zgody w `safe`,
natomiast jawne `full_auto` pozwala na zapis. Żaden tryb nie zastępuje grantu.
Usunięcie bota usuwa jego indywidualne granty. Konto i pozostałe granty nadal działają.
Stała reguła bota może pozwalać na konkretne konto albo pojedyncze narzędzie tego konta.
Gateway zapisuje ją wyłącznie po wyborze „Always allow…” przez właściciela, sprawdza
przy każdym kolejnym żądaniu i zachowuje kopię w historii zgód. Cofnięcie działa od
następnego żądania. W lokalnych wątkach uruchomionych przez bota zweryfikowana ścieżka
connectora czyta bieżące ustawienie wątków bota przy każdym żądaniu. Tylko aktualne
**Inherit default** (`user_default`, także dawne `same_bot`) pozwala użyć tej reguły;
wybór nie jest zamrożony przy starcie wątku. Stały tryb nie dziedziczy reguł kont bota.
Reguły bota archiwalnego lub przeniesionego nie obowiązują. Payload permission workera
nie może sam zadeklarować konta lub użytej reguły. `READ_ONLY` nadal odmawia zapisów.
Rutyny w tle używają grantów i polityki tego samego bota; uruchomienie rutyny
nie nadaje dodatkowych uprawnień do kont.
Wątki: `READ_ONLY` odmawia zapisów, `ASK` i `ACCEPT_EDITS` wymagają istniejącej
interakcji permission dla narzędzi innych niż tylko odczyt, `FULL_AUTO` i `FULL_ACCESS` przepuszczają.
Zgoda nie zastępuje grantu; grant jest ponownie sprawdzany tuż przed wykonaniem.
Przed pokazaniem karty gateway wiąże jej identyfikator z właścicielem, wątkiem, turą,
kontem, nazwą narzędzia MCP i pełnymi argumentami. Rezerwacja pierwszego wykonania
w bazie wymaga pasującej, zaakceptowanej karty. Po restarcie klient może wznowić
to samo wywołanie. Migracja `0181_connector_approval_binding` zachowuje decyzje
i oczekujące karty, gdy zapisane dane pozwalają potwierdzić całą operację.
Jeśli starsza karta zawiera wyłącznie zredagowaną treść, potrzebne jest nowe wywołanie ze zgodą.
Zmiana uprawnień bieżącej tury Claude wstrzymuje autoryzację do utrwalenia
zastosowanego trybu. Oczekująca zgoda nie omija późniejszego `READ_ONLY` ani końca
tury; gateway ponownie sprawdza bieżącą turę i tryb przed wykonaniem.
Szczegóły: [protocol.md](protocol.md#modele-effort-i-steer).
Ponowienie call ID po reconnect nie wykonuje ponownie operacji. Nieznany wynik
po awarii nie powoduje automatycznego powtórzenia zapisu.

Gateway liczy bajty UTF-8 zserializowanej odpowiedzi MCP. Tekst i metadane mają
budżet 100 000 bajtów, a cała odpowiedź z obrazami zakodowanymi w base64 ma
budżet 10 000 000 bajtów. Gateway zachowuje mieszczące się bloki i wynik
strukturalny oraz podaje liczbę pominiętych części. Transport przerywa pobieranie, gdy
przekroczy 20 000 000 bajtów. Adaptery Codex, Grok i Claude przekazują zachowane
obrazy jako bloki MCP. Metadane trafiają do towarzyszącego bloku tekstowego,
dzięki czemu Codex odbiera je razem z obrazem. Tekstowy wynik na osi narzędzi
nie zawiera tych bloków zakodowanych w base64.

### Pobieranie plików ze Slacka

Grant konta Slack OAuth udostępnia botowi z włączonym **Files** oraz wątkowi
narzędzie odczytu `download_slack_file`. Argumentem jest identyfikator `F…` ze
Slacka. Gateway ponownie sprawdza grant i aktywną turę, pobiera metadane przez
`files.info` i używa tokenu użytkownika z zakresem `files:read` do ograniczonego
pobrania z `https://files.slack.com`. Pobieranie i przekierowania pozostają na
hoście plików Slack. Metadane połączenia, adres pliku Slack i jego token zostają
w gatewayu. Obowiązują limity oraz walidacja formatu załączników Canopy.

Bot w rozmowie zewnętrznej może pobrać wyłącznie plik udostępniony
w tej rozmowie przez dopuszczonego autora, przez konto connectora powiązane
z trasą. Pobrany plik otrzymuje referencję do przekazania przez `attachment_ids`.
Wątek otrzymuje lokalną ścieżkę w katalogu załączników workera po zweryfikowaniu
pobranych bajtów. Odczyt z konektora wymaga capability `agent_tool_attachments_v1`.

### Bezpośrednia wysyłka w Slacku

W Canopy, na Slacku, Telegramie i Discordzie można polecić botowi wysłanie
wiadomości z tekstem lub plikami przez konto Slack Bot przypisane mu w Messages. Bot odczytuje dostępne
cele przez `list_messenger_destinations`, a w `post_slack_message` podaje konto
i wybraną rozmowę. Cel może korzystać także z trasy `notify`. Ta ścieżka działa
z samodzielnym kontem Slack Bot bez Slack User i Slack MCP. Gateway sprawdza
subskrypcję i stan konta przed kartą zgody oraz przy rozpoczęciu wysyłki.
W przypadku plików sprawdza uprawnienia ponownie po przesłaniu ich bajtów do
Slacka, tuż przed udostępnieniem w rozmowie. Po utracie potwierdzenia wysyłki
sprawdź rozmowę w Slacku przed ponowieniem.

Gdy bot otrzyma w Canopy prywatny raport z lokalnego wątku, który założył na
zlecenie ze Slacka, gateway może udostępnić tekstową odpowiedź ograniczoną
do zweryfikowanego konta, kanału i wątku źródłowego. Karta wymaga
jednorazowej zgody na treść, także przy Full access i zapisanej regule
**Always allow** dla kanału. Po zatwierdzeniu gateway sprawdza aktualny dostęp
do projektu, źródłowej rozmowy i konta Slack Bot.

Konto Slack Bot powiązane z aplikacją Slack User udostępnia też narzędzie
`canopy_post_slack` botom i wątkom objętym grantem konta Slack User. Ta ścieżka
działa w kanałach dostępnych dla aplikacji także bez subskrypcji.

W obu ścieżkach gateway wysyła sam tekst przez `chat.postMessage` z tokenem bota. Aplikacja
Slack potrzebuje dostępu do rozmowy i zakresu `chat:write`. Narzędzia przyjmują
tekst w Markdownie do 4000 znaków. Opcjonalne `reply_to` przyjmuje znacznik czasu
pierwszej wiadomości w istniejącym wątku.

W Messages bot edytuje własny tekst narzędziem `edit_slack_message`. Post wysłany
przez `canopy_post_slack` może edytować ten sam wątek agenta lub bot w tej samej
rozmowie. Używa do tego `canopy_edit_slack` z tym samym prefiksem konta. Konektor
ustala konto z nazwy narzędzia, więc pomija się `account_id` z [przykładu dla Messages](bots.md#edycja-wiadomości-i-postęp-pracy).
W obu przypadkach `message_id` to znacznik czasu edytowanego wpisu, także dla
odpowiedzi w wątku. Gateway wysyła pełną treść i formatowanie przez `chat.update`.
Zmienia tylko wskazany wpis. Odpowiedź końcowa trafia do osobnej wiadomości.

Edycja wymaga nadal aktywnego dostępu w ścieżce publikacji. Właściciel może
ograniczyć **Always allow** do zmian stanów zadań albo zezwolić na wszystkie
edycje własnych wiadomości bota na danym koncie i kanale. W wątku agenta
obowiązuje tryb uprawnień do zapisu. Gdy potrzebna jest zgoda, właściciel
widzi treść po zmianie. W trybie tylko do odczytu edycja jest niedostępna.

Z włączonym **Files** bot może użyć `attachment_ids` w `post_slack_message`
oraz `canopy_post_slack` i pominąć tekst, gdy wysyła same pliki. Dotyczy to
również plików dołączonych do wiadomości od delegowanego
wątku. Karta zgody pokazuje nazwy plików i miejsce wysyłki. Obowiązują limity właściciela
oraz limit 10 plików i 50 MiB łącznie. Gateway przesyła pliki z uprawnieniem bota
`files:write` i udostępnia je razem w podanym kanale lub wątku. Przy jawnej
wysyłce z tekstem dołącza jego sformatowane bloki do tego samego wywołania
`files.completeUploadExternal`. Narzędzie potwierdza wysyłkę po otrzymaniu
od Slacka identyfikatorów wszystkich wskazanych plików.

Gateway zamienia pogrubienia, kursywę, linki, listy i kod na elementy Slack rich text.
Jawne `<@USER_ID>` w treści tworzy wzmiankę o konkretnej osobie. W kodzie, cytatach
i etykietach linków pozostaje tekstem. Wzmianki grupowe i ogólnokanałowe pozostają
tekstem, a automatyczne podglądy linków są wyłączone.
Po potwierdzonej wysyłce samego tekstu bot otrzymuje link do wiadomości.
Narzędzia Slack MCP do szkiców i wysyłki jako użytkownik zachowują własny proces
przeglądu treści.

Właściciel może zatwierdzić jedną wiadomość lub wybrać **Always allow** dla
danego konta i rozmowy Slack. Reguła obejmuje kolejne posty i odpowiedzi tego
bota w tej rozmowie. Dla `canopy_post_slack` obejmuje również rutyny i wysyłkę
po zakończeniu pracy zleconej agentowi. Gdy brakuje pasującej zgody, gateway
pokazuje kartę także w trybie Full auto. Regułę można usunąć w **Allowed actions**.
Ścieżka konektora `canopy_post_slack` wymaga grantu Slack User i odpowiedniego
pochodzenia tury. Do wysyłki z komunikatora służy `post_slack_message`.
Zwykłe wątki agentów stosują swój tryb uprawnień do zapisu w connectorze.
Odebranie dostępu w wybranej ścieżce albo odłączenie konta Slack Bot blokuje nowe wysyłki.

## Katalog dostawców

„Metadata” oznacza publiczny odczyt dokumentacji/odpowiedzi endpointu, bez konta.
Żaden preset dostawcy nie jest na tej podstawie oznaczany jako live verified.

| Typ | Oficjalny endpoint MCP | Auth / DCR / PKCE | Co podaje użytkownik | Dowód i ograniczenie |
|---|---|---|---|---|
| GitHub | `https://api.githubcopilot.com/mcp/` | PAT Bearer lub OAuth, S256, refresh; protected resource metadata; AS nie ogłasza DCR | PAT albo zarejestrowana aplikacja GitHub z client ID/secret | [Oficjalny serwer](https://github.com/github/github-mcp-server/blob/main/docs/remote-server.md), HTTP 401 z `resource_metadata`; [metadata AS](https://github.com/.well-known/oauth-authorization-server/login/oauth) odczytane, issuer `https://github.com/login/oauth`; bez live |
| Notion | `https://mcp.notion.com/mcp` | OAuth 2.1, DCR, S256, refresh; także MCP token na Business/Enterprise | Zgoda konta; token MCP opcjonalnie | [Dokumentacja](https://developers.notion.com/guides/mcp/get-started-with-mcp), metadata AS odczytane; zwykły integration token nie jest tokenem MCP |
| Linear | `https://mcp.linear.app/mcp` | OAuth 2.1, DCR, S256, refresh; API key/Bearer | Zgoda albo API key | [Dokumentacja](https://linear.app/docs/mcp), metadata AS odczytane; bez live |
| Atlassian | `https://mcp.atlassian.com/v2/mcp` | OAuth, DCR, S256, refresh | Zgoda i dostęp do Jira/Confluence; ograniczenia administratora | [Dokumentacja](https://support.atlassian.com/atlassian-ai-gateway/docs/get-started-with-the-atlassian-remote-mcp-server/), metadata AS odczytane; endpoint i polityka tenantów wymagają live |
| Slack | `https://mcp.slack.com/mcp` | Confidential OAuth, S256, refresh; brak DCR w metadata | Aplikacja Slack z manifestu Canopy (wewnętrzna, we własnym workspace), client ID/secret | [Dokumentacja](https://docs.slack.dev/ai/slack-mcp-server/), metadata wskazują user OAuth `slack.com/oauth/v2_user/authorize` i `oauth.v2.user.access`; bez live |
| Microsoft 365 / Outlook | Do ustalenia dla tenantu (Work IQ MCP / Tools registry) | Entra ID, wymagania tenantu; brak założenia o publicznym DCR | Endpoint, aplikacja Entra, zgody administratora | [Microsoft Learn](https://learn.microsoft.com/en-us/microsoft-agent-365/tooling-servers-overview); preset wymaga URL tenantu, alternatywnie Custom MCP; bez zgadywanego globalnego URL |
| Google Workspace | Brak potwierdzonego ogólnego oficjalnego zdalnego MCP dla Gmail/Calendar | Zależnie od wybranego serwera | Własny zdalny MCP i jego OAuth app/token | Preset wymaga URL; nie utożsamiamy Google Cloud MCP z Workspace |
| Custom MCP server | URL właściciela, HTTP/SSE | OAuth discovery/DCR albo Bearer/własne nagłówki | URL i wymagane dane | Pełna ścieżka testowana lokalnym MCP i fake OAuth, bez zależności od kont dostawców |

## UI i audyt

W webie i Desktopie w **Connectors → Accounts → Tool accounts** przycisk
**Slack User** otwiera konfigurację konta użytkownika. Agent z dostępem do tego
konta może np. podsumować kanał, ale też wysyłać wiadomości w imieniu właściciela.
Przy pustej liście kont **View example** pokazuje przykład podsumowania.
Przy włączonym module Bots obok jest **Slack Bot**. Otwiera **Messaging**, gdzie
można dodać konto odpowiadające pod nazwą bota. Adres `/connectors?messaging=1`
otwiera tę samą zakładkę. Kto może pisać do bota, określa właściciel w
**Bot settings → Messengers**. [Konfiguracja Slack Bot](#slack-jako-komunikator-bota)

Dla **Catch up on Slack** parametr `add=slack` otwiera jednorazowo formularz
Slack User. Jeśli przy zapisie w otwartym widoku właściciel udzieli brakującego
dostępu dla wybranego projektu albo **No project**, klient wraca do przykładu.
Odświeżenie listy w tle pozostawia otwarty ekran.

Po przejściu z [Explore Canopy](onboarding.md) odnośnik **Back to** z tytułem
zadania prowadzi do szczegółów przykładu. Widok przenosi między stronami
Connectors identyfikator `fromTask` z lokalnego katalogu i opcjonalny `project`.
Przed przejściem do logowania OAuth klient zapamiętuje je i wybór Messaging
w `sessionStorage` tej karty dla bieżącego gatewaya. Przy powrocie na
`/connectors` bez parametrów może odtworzyć ten wybór raz, w ciągu 10 minut.
Nie zapisuje w tym celu danych konta ani parametrów OAuth. W przykładach ze
Slackiem i pocztą zapisanie przez użytkownika brakującego dostępu do właściwej
usługi dla projektu lub **No project** przywraca przykład. Samo odświeżenie
listy kont nie zmienia widoku. Powrót do przykładu nie nadaje uprawnień,
nie uruchamia zadania i nie wysyła wiadomości.

Panel wątku lokalnego i połączonego komputera korzysta z `GetThreadPanel`.
Web/desktop współdzieli wczytane panele w pamięci BFF. Zmiany konfiguracji, grantów
i raporty sesji unieważniają odczyt; gotowy panel wraca przez SSE `read-model`,
bez cyklicznych odczytów HTTP renderera.
Jego DTO zawiera wyłącznie nazwy, statusy i metadane grantów; nie zawiera URL-i,
nazw nagłówków, błędów konta ani poświadczeń. „Manage connector access” zmienia
przez `SetThreadConnectorGrant` dostęp projektu w domu wątku, z kontrolą właściciela
i rewizji. Zmiana obejmuje wszystkie wątki projektu. All projects, pełną listę
grantów i No project edytuje się w widoku Connectors. Wątek w No project
pokazuje dostęp wynikający z ustawień konta. Cache zdalnego panelu jest tylko do odczytu
i nigdy nie udziela grantu. Szczegóły: [połączone komputery](linked-computers.md#panel-wątku-i-archiwum).

Widok Connectors pokazuje katalog, nazwane konta, stan, ostatnie użycie,
test z listą narzędzi, rename, reconnect, disconnect oraz dostęp Projects, No project i Bots.
Konta są zwartymi wierszami jednej listy z separatorami. Menu wiersza zawiera Test,
Reconnect, Rename…, Edit access, Disconnect i Delete…. Kliknięcie wiersza rozwija
edytor dostępu; zmiana nazwy otwiera osobny dialog. Wynik testu pozostaje pod
wierszem, a lista narzędzi i szczegóły błędu są rozwijane na żądanie. Ostatnie
użycie jest względne, z pełną angielską datą w tooltipie i wybranym zegarem 12/24 h.
Na telefonie natywnym wiersz otwiera arkusz dostępu, menu — arkusz akcji; zmiana
nazwy i pełna data pozostają w arkuszu. Katalog dodawania kont zawija kompaktowe
przyciski do dostępnej szerokości. Zmiana układu nie zmienia autoryzacji ani grantów.
Hover i aktywny stan obejmują całą szerokość wiersza, razem z menu. Na wąskim
ekranie nazwa zajmuje osobną linię, druga łączy stan z dostawcą, a trzecia — czas
użycia i dostęp. Bieżący komputer nie jest powtarzany w każdym wierszu telefonu.
Web i aplikacja natywna współdzielą zaokrąglanie czasu: 59,5 minuty przechodzi
w godzinę, a 23,5 godziny — w dzień, także w skróconym zapisie.
Kontrolki korzystają z istniejącego kitu; wybór wielokrotny jest listą custom.
W web, desktop i mobile przełącznik No project jest osobną kontrolką dostępu
konta. Odtworzenie usuniętego konta pozostawia No project wyłączone.
Sekcja Connections bota pokazuje konta z grantów; `@` ma grupę Connectors i chip
„GitHub · work”. Gateway waliduje wzmiankę względem grantu i dodaje wskazanie
konta wyłącznie do wejścia modelu. Panel wątku pokazuje dostępne konta, a oś
narzędzi — logo, typ i nazwę konta.

Dialog Connect prowadzi przez konfigurację: `ConnectorType.auth_methods`
(`apps/gateway/src/connectors/auth-methods.ts`) opisuje każdą metodę po swojemu
(np. „Personal access token” i „GitHub OAuth app”), krótkie kroki, link do strony,
na której powstaje poświadczenie, oraz `documentation_url` typu. Pole tokenu nosi
nazwę poświadczenia i jest wymagane, gdy usługa go potrzebuje (`token_required`).
Usługa bez DCR (`oauth_app_required`: GitHub, Slack) pokazuje formularz aplikacji
ze stałym redirect URL (`redirect_url`), dopóki aplikacja nie zostanie zapisana; w innych
typach scopes i zarejestrowana aplikacja oraz własne nagłówki są opcjami Advanced.

**Slack User.** Slack nie ma DCR, więc właściciel zapisuje client ID i secret
swojej aplikacji w widoku Connectors i loguje się na konto użytkownika.
Gateway buduje wspólny manifest (`apps/gateway/src/connectors/slack-app.ts`, pola `app_manifest`
i `app_create_url`): nazwa „Canopy”, stały redirect URL, user scopes narzędzi MCP,
bot scopes wiadomości, bot user, App Home, subskrypcje zdarzeń,
`settings.is_mcp_enabled: true`, `settings.socket_mode_enabled: true`, PKCE S256
i rotacja tokenów. Manifest nie zawiera sekretów. „Create the Slack app” otwiera
`https://api.slack.com/apps?new_app=1&manifest_json=…` z wypełnionym manifestem;
„Copy manifest” daje wariant ręczny. Aplikacja pozostaje wewnętrzna, bez publicznej
dystrybucji: Slack MCP odrzuca aplikacje unlisted, a Marketplace jest alternatywą
dla instalacji we własnym workspace.

Dotychczasową aplikację można zachować. Do jej manifestu należy dodać bot user,
App Home, bot scopes i zdarzenia ze wspólnego manifestu, włączyć Socket Mode oraz
`oauth_config.pkce_enabled`, zachowując user scopes, redirect URL i dostęp MCP.
Następnie trzeba ponownie zainstalować aplikację. Włączonej rotacji tokenów Slack
nie pozwala wyłączyć; Canopy obsługuje ją także dla tokenu bota. „Use an existing
Slack app” korzysta z tego samego client ID i secret, bez tworzenia drugiej aplikacji.

Slack User przyznaje dostęp użytkownika do MCP. Przy konfiguracji Slack Bot
właściciel może wybrać tę samą aplikację i udzielić osobnej zgody OAuth na
dostęp bota. Slack Bot obsługuje też niezależną aplikację. Konfigurację odbioru
opisuje [sekcja komunikatora](#slack-jako-komunikator-bota).

### Slack: wymagania i diagnoza

[Slack MCP](https://docs.slack.dev/ai/slack-mcp-server/) używa wyłącznie Streamable
HTTP, bez SSE i DCR. SDK wysyła `Authorization: Bearer`, Accept dla JSON/SSE oraz
wynegocjowany `MCP-Protocol-Version` w żądaniach po initialize.
[User OAuth](https://docs.slack.dev/reference/methods/oauth.v2.user.access/) zwraca
`access_token` na najwyższym poziomie, `token_type: user` i obiekt `authed_user`
z identyfikatorem i scopes. To token użytkownika (`xoxp-…`), nie token bota.
SDK przechowuje go w zaszyfrowanych poświadczeniach; nie interpretuje `user` jako
schematu nagłówka. Zwykłe `oauth.v2.access` może zwracać token użytkownika w
`authed_user.access_token`, ale jest innym endpointem: Canopy używa go dla zgody na wiadomości bota,
nie dla autoryzacji MCP.

Dokumentacja manifestu Slack (sprawdzona 2026-11-05,
[Settings](https://docs.slack.dev/reference/app-manifest/#settings)) opisuje
`settings.is_mcp_enabled`: dostęp MCP musi być włączony dla aplikacji.
Konto po OAuth oznacza otrzymanie tokenu; dopiero Test sprawdza MCP.
HTTP 400 z JSON-RPC `-32600` i komunikatem „App is not enabled for Slack MCP server access”
oznacza wyłączony dostęp MCP. Włącz go w ustawieniach aplikacji lub manifeście i ponów Test;
UI pokazuje tę wskazówkę, a prywatny URL ustawień pozostaje zredagowany w szczegółach.
Przy 403 sprawdź instalację i zgodę administratora we własnym workspace,
wewnętrzną dystrybucję aplikacji oraz jej listę dozwolonych adresów IP.
Aplikacje unlisted nie mają dostępu do MCP; publikacja w Marketplace jest
alternatywą dla aplikacji wewnętrznej, nie wymogiem dla własnego workspace.

Weryfikacja na koncie Slack: utwórz i zainstaluj aplikację z manifestu, zakończ
OAuth przez stały redirect i uruchom Test. Potwierdź listę narzędzi i odczyt
zgodny z przyznanymi user scopes. W razie odmowy odczytaj status, kod i fazę
za „Show details”; nie kopiuj tokenu ani nagłówków. Atrapy testują odpowiedź
user OAuth i transport, ale nie dowodzą akceptacji konkretnej aplikacji przez Slack.

Audyt zapisuje konto, właściciela, worker/wątek albo bot, narzędzie, czas i wynik.
Nie zapisuje tokenów, nagłówków ani argumentów. Wynik potrzebny do deduplikacji
wykonania jest osobny od audytu i redagowany tak jak wynik na osi czasu.

## Ograniczenia sesji harnessów

Bot pobiera bieżący zestaw przyznanych narzędzi przed każdą turą. Dodanie konta,
nadanie/odebranie grantu, usunięcie konta lub zmiana dostępności narzędzi zmienia
fingerprint, jeżeli zmienia katalog tego bota. Następna wiadomość rozpoczyna nową
sesję Claude/Codex/Grok w **tej samej rozmowie**. Gateway pobiera całą wcześniejszą
historię użytkownika i bota dla zwykłej tury; limit 60 wiadomości dotyczy tylko rutyn.
Przed przekazaniem do harnessu stosuje budżet kontekstu z [bots-harness.md](bots-harness.md#sesja-i-kontekst):
nadmiar starszych wiadomości zastępuje jawną notatką, a transkrypt pozostaje pełny.
Worker przekazuje historię nowemu harnessowi jako dane, bez ponawiania narzędzi.
Sam grant, który nie zmienia katalogu, nie wymusza nowej sesji.

Zwykłe wątki otrzymują bieżący katalog w każdym `StartTurn`. Zmiana konta, grantu
lub narzędzi działa od następnej tury; nie przerywa bieżącej. Gateway nadal odbiera
dostęp natychmiast, także gdy harness pamięta wcześniejsze nazwy narzędzi.

- Codex 0.164.0 utrwala `dynamicTools` przy `thread/start`; `thread/resume` nie
  przyjmuje nowej listy. Konektory mają osobny lokalny serwer MCP
  `canopy_connectors`, bez poświadczeń zewnętrznych. Sam `config/mcpServer/reload`
  zachowuje katalog niezmienionego połączenia. Worker przy zmianie katalogu wykonuje
  `thread/unsubscribe`, a następnie `thread/resume` z konfiguracją MCP: bezczynna,
  nieobserwowana sesja jest odbudowywana z trwałej historii pod tym samym ID.
  Pusta sesja bez zapisanego rollout może dostać nowe ID; nie ma jeszcze historii.
  Worker sprawdza `mcpServerStatus/list` dla tego wątku przed potwierdzeniem katalogu.
- Claude dostaje `mcpServers` przy query/resume. Query utrzymywane przez zadania
  w tle usuwa i ponownie rejestruje serwer `canopy` przez `setMcpServers` pomiędzy turami,
  bez kończenia query. SDK 0.3.316 ignoruje podmianę instancji o tej samej nazwie,
  dlatego potrzebne są osobne usunięcie i dodanie. Serwery automatyzacji nadal są
  rejestrowane według bieżących grantów. `mcpServerStatus` potwierdza obecność
  oczekiwanych i usunięcie odebranych narzędzi. Po błędzie żądania SDK, błędzie
  rejestracji `canopy`, statusie `failed` lub braku potwierdzenia w ciągu 15 sekund
  worker ponawia podpięcie `canopy` raz w tym samym query, także przy starcie i
  wznowieniu procesu.
- Grok przy zmianie katalogu zamyka bezczynny proces ACP i ładuje tę samą sesję
  przez `session/load` z aktualnym `mcpServers`; historia pozostaje w katalogu sesji.

Journal workera zachowuje ostatni zastosowany katalog po ACK i restarcie. Tylko
zmiana zestawu dodaje do wejścia następnej tury krótką notatkę `[canopy]` o dodaniu,
zmianie lub usunięciu konektora. Zdarzenia `connectors_applied` i `connectors_failed`
pozwalają panelowi wątku odróżnić dostępny katalog, zmianę oczekującą na turę i błąd
dołączenia. Raporty zawierają identyfikatory i nazwy kont oraz skróty deskryptorów,
bez endpointów i nagłówków.
Nieudane dołączenie nie jest potwierdzeniem dostępności; kolejna wiadomość ponawia próbę.
Starszy worker bez raportów nie potwierdza dostępności.

Claude dopuszcza `mcp__canopy__*` w `allowedTools`, ponieważ `dontAsk` odmawia
narzędzi spoza listy przed callbackiem. Każde wykonanie nadal przechodzi przez grant
i permission mode gateway; READ_ONLY odmawia zapisów. Starsze sesje Codexa mogą
pamiętać nazwy dawnych dynamic tools; wywołanie odebranego narzędzia jest odrzucane
przez worker/gateway, a nowe narzędzia udostępnia aktualny serwer MCP.

`connector-session-errors.test.ts` sprawdza ponowienie dołączenia w
sesji Claude z zadaniem w tle po nieudanej rejestracji i po błędzie odczytu statusu.
`connector-sessions.test.ts` sprawdza trzy adaptery przez gateway i worker,
dodanie/usunięcie podczas pracy, brak przerwania, identyfikator sesji, panel i notatki
po restarcie. Codex `connector-refresh.test.ts` używa prawdziwego app-servera i sztucznego
modelu, sprawdzając natywny katalog oraz pełną historię. Claude `connector-refresh.test.ts`
sprawdza dodanie i usunięcie w tym samym query prawdziwego SDK/CLI, wraz z oczekiwaniem
na gotowość katalogu oraz odroczonym ładowaniem dużego konta za `ToolSearch`.
`connector-errors.test.ts` sprawdza paginowany katalog 292 narzędzi, wykonanie i parytet
stanu sesji powyżej dawnego limitu 256 oraz diagnozy limitów (`catalog_too_large`,
`invalid_pagination`) i równomierną selekcję między kontami. Opt-in
`connector-refresh.live.test.ts` (`CANOPY_LIVE=1`) odkrywa i wywołuje nowo dodane
narzędzie w rzeczywistym modelu Codexa.

## Slack jako komunikator bota

Manifest aplikacji bota zawiera zakres `files:write`, potrzebny do wysyłania plików
w odpowiedziach. Aplikacja utworzona ze starszego manifestu wymaga dodania zakresu
i ponownej instalacji w workspace; do tego czasu odpowiedź z plikami nie jest wysyłana,
a właściciel dostaje powiadomienie.

W web/desktop w **Connectors → Messaging** właściciel może utworzyć aplikację z manifestu
dla bota i zainstalować ją w workspace. Przy wyłączonej rotacji zapisuje app-level
token `xapp-…` z `connections:write` oraz Bot User OAuth Token `xoxb-…` z tej samej
aplikacji. Połączenie działa bez konta Slack User.

Jeżeli właściciel wybierze aplikację zarejestrowaną w Slack User, podaje tylko
app-level token i autoryzuje Slack Bot w Slacku. Gateway odbiera bot token i refresh
token przez OAuth ze stałym callbackiem, stanem jednorazowym, powiązaniem z
właścicielem i przeglądarką oraz PKCE S256. Zgoda bota zachowuje tokeny MCP.

Aplikację należy zaprosić do wybranych kanałów; po zmianie scopes lub manifestu
trzeba ją ponownie zainstalować. Dla automatycznego odbioru udostępnionych plików
aplikacja potrzebuje zakresu bota `files:read` i ponownej zgody na wiadomości
w istniejących instalacjach. Odbiór używa wychodzącego Socket Mode, bez
publicznego webhooka. Jedno konto obsługuje wiele botów. Bot settings → Messengers
wybiera konto i zapisuje trasy niezależnie od Save changes bota; nie zakłada
kolejnej aplikacji Slack. Dla bota z połączonego komputera UI kieruje do zarządzania
na jego komputerze; poświadczenia nie przechodzą do innego domu.

Gateway sprawdza token aplikacji, bot token oraz tożsamość aplikacji i workspace
przed uruchomieniem odbioru. Odnawia wygasający token bota z wyprzedzeniem;
przed wysłaniem refresh zapisuje trwały znacznik próby. Nieznany wynik po awarii
wymaga ponownej autoryzacji zamiast ponowienia zużytego refresh tokenu.
Odnawianie tokenu użytkownika MCP również zapisuje trwałą próbę przed siecią;
nieznanego wyniku nie ponawia po restarcie. Zmiana workspace w zgodzie MCP, także
przez synchronizację z innym komputerem, wymaga ponownej zgody na wiadomości.
Tokeny i client secret są szyfrowane, nie trafiają do modeli ani workerów;
odczyty UI zawierają tylko publiczne metadane. Dotychczasowe konta pojawiają się
w sekcji Slack Bot. Powiązanie tej samej instalacji z aplikacją Slack User
zachowuje konto i jego trasy.

Wstrzymanie Slack Bot odcina odbiór, nowe działania tur zewnętrznych i wysyłkę.
Dla aplikacji współdzielonej ten sam skutek ma odłączenie powiązanego konta Slack
User lub zmiana client ID aplikacji. Ponowna autoryzacja
przywraca dostęp dopiero po sprawdzeniu tożsamości; usunięcie konta wiadomości
usuwa jego trasy. Przy pobieraniu z kolejki i osobno przed rozpoczęciem każdego
żądania do Slacka gateway sprawdza dzierżawę konta, aktywność bota i trasy, kanał,
wątek rozmowy oraz tryb `reply`. Usunięcie trasy, odebranie kanału lub przełączenie
na `notify` powstrzymuje także kolejną wysyłkę z już pobranej partii.

Wyszukiwanie kanałów przez bota korzysta z `conversations.list` i wymaga bot scopes
`channels:read` oraz `groups:read` zawartych w manifeście. Starszą instalację należy
ponownie zainstalować po dodaniu tych uprawnień. Lista zawiera tylko niearchiwalne
kanały, do których aplikacja została zaproszona; bot otrzymuje nazwy i identyfikatory,
a token pozostaje w gatewayu. To nie nadaje narzędzi connectora ani nie łączy kanałów
z konkretnymi narzędziami bota.
Odczyt członków kanału (`conversations.members`) i katalogu nazw (`users.list`,
scope `users:read` już obecny w manifeście) pozwala botowi rozpoznać osoby wskazane
przez właściciela. Wynik katalogu pomija e-maile i pozostałe pola profilu;
niejednoznaczne dopasowanie wymaga wyjaśnienia z właścicielem, bez rozszerzania
listy dozwolonych autorów na wszystkich członków kanału.

Odczyt wiadomości na żądanie korzysta z `conversations.history` dla kanału
i `conversations.replies` dla wątku. Gateway używa tokenu konta Slack Bot
i zakresu `channels:history` (kanał publiczny) lub `groups:history` (prywatny).
Oba zakresy zawiera manifest bota. Wystarcza instalacja Slack Bot z dostępem do
kanału. [Odczyt kanału Slack](bots.md#odczyt-kanału-slack)

Trasa wybiera konto, dozwolone identyfikatory użytkowników i kanałów, wiadomości
prywatne, wzmianki oraz opcjonalne monitorowanie kanałów. Lista użytkowników
jest obowiązkowa: osoby spoza niej nie uruchamiają bota. Pasujące wiadomości są grupowane bez inferencji,
a gotowe partie uruchamiają lub uzupełniają turę zużywającą tokeny modelu;
instrukcje trasy nie są bezkosztowym filtrem semantycznym. Bot decyduje według
instrukcji właściciela, czy tura wymaga wiadomości. Tryb dostarczenia kieruje
wybraną odpowiedź do Slacka (Reply in Slack) albo jako powiadomienie do właściciela
w Canopy (Notify me in Canopy).
Odpowiedzi wysyłane do Slacka mają to samo formatowanie co bezpośrednia wysyłka.
Rozmowa w Canopy i tury z komunikatorów mają wspólną historię wypowiedzi.
Bot wybiera działania zgodnie z instrukcjami, korzystając ze swoich zwykłych
przyznanych narzędzi i obowiązujących zasad zatwierdzania. Kanał nie otrzymuje
osobnego przypisania narzędzi. Narzędzia zarządzania nasłuchiwaniem wymagają potwierdzenia,
że tura ma uprawnienia prywatnego czatu właściciela. W komunikatorze wymaga to włączenia
przez właściciela `trustedRunPermissions` w konfiguracji danego bota. [Uprawnienia bota w różnych turach](bots.md#uprawnienia-bota-w-różnych-turach)

### Diagnoza brakującej odpowiedzi na Slacku

W logu gatewaya wyszukaj prefiks `messengers: slack`. Wpisy zawierają
identyfikator konta Messages w Canopy oraz, jeśli przejdą walidację,
identyfikator zdarzenia i kanału, typ zdarzenia oraz znaczniki czasu wiadomości
(`message_ts`) i wiadomości nadrzędnej (`thread_ts`). Log nie zawiera treści
wiadomości, autorów, tokenów, adresów załączników ani pełnych błędów dostawcy.

- `stage=received` oznacza odebraną i zdekodowaną ramkę. Wpis `stage=ignored`
  albo `stage=rejected` podaje powód pominięcia przed zapisem.
- `stage=ingest outcome=buffered` potwierdza zapis w buforze po zatwierdzeniu
  transakcji. `no_matching_route` oznacza brak aktywnej trasy pasującej do
  kanału i autora, a `route_not_triggered` oznacza dopasowaną trasę bez
  spełnionego warunku uruchomienia.
- `duplicate_event` oznacza ponowne dostarczenie tego samego zdarzenia.
  `duplicate_message` oznacza osobne zdarzenie opisujące już zapisaną wiadomość.
  `outcome=failed` oznacza błąd zapisu, po którym Canopy nie potwierdza ramki.
- Wpisy `connection=connected` i `connection=disconnected` pokazują zakres
  połączenia oraz przyczynę rozłączenia, np. błąd dekodowania ramki.

W prywatnym kanale testowym wyślij dwie odpowiedzi do tego samego wątku
obsługiwanego przez trasę, jedną ze wzmianką o aplikacji i drugą bez wzmianki.
Porównaj ich znaczniki czasu w Slacku z wpisami odbioru i wynikiem zapisu.
Brak odebranej ramki nie wskazuje sam w sobie, dlaczego Slack jej nie dostarczył.

Opis dotyczy implementacji; dostępność wydań wskazuje [release.md](release.md).
Testy z atrapą transportu nie potwierdzają poprawnej instalacji na żywym Slacku.

## Zdarzenia zgłoszeń w Automations

[Przepływ](ui-api.md#automations) sprawdza zgłoszenia na bieżącym gatewayu
co 2 minuty. Przed zapytaniem do dostawcy ogranicza źródła MCP do kont
z grantem wybranego projektu, a natywne źródła GitHub do przypisanych repozytoriów
jego workspace’ów. Odczyt używa tych samych adapterów i limitów co **Issues**.
Gateway sprawdza kolejne strony. Niepełna, nieaktualna lub niedostępna lista
zachowuje poprzednią pozycję odczytu. Powód widać przy przepływie.

Pole `IssueListItem.created_at` pochodzi z daty utworzenia zwróconej przez dostawcę.
**Created** wymaga daty późniejszej niż włączenie przepływu lub zmiana wyzwalacza.
Pominięcie daty przez dostawcę oznacza pominięcie zgłoszenia i ostrzeżenie.
Gateway pamięta do 1500 ostatnich utworzeń.

Pozostałe wyzwalacze porównują dwa kolejne pełne odczyty tego samego zgłoszenia.
Pierwszy odczyt ustala stan początkowy. GitHub, Jira i Linear obsługują te same
zdarzenia dotyczące przypisania, tytułu, statusu i aktualizacji zgłoszenia.

- `assigned` wykrywa przypisanie osoby lub zastąpienie jej inną, a `unassigned`
  przejście od widocznej osoby do braku przypisania. Lista śledzi jedną osobę
  na zgłoszenie, także gdy GitHub zwraca ich kilka.
- `titleChanged` wykrywa zmianę tytułu, a `statusChanged` zmianę nazwy statusu.
  W Jira i Linear można w ten sposób wykryć przejście między etapami pracy,
  nawet jeśli zgłoszenie pozostaje otwarte. GitHub zwraca `open` lub `closed`.
- `closed` i `reopened` wymagają przejścia między stanami `open` i `closed`.
  `updated` reaguje na zmianę daty aktualizacji, tytułu, opisu, stanu, statusu,
  priorytetu lub przypisanej osoby.

W Jira i Linear działa też `priorityChanged`. W obu odczytach priorytet musi
mieć znaną wartość. Pole `IssueListItem.priority` jest dostępne w warunkach
jako `priority` i w szablonach jako `{{priority}}`. Zawiera bieżącą nazwę
priorytetu zwróconą przez dostawcę. Jira może zwrócić nazwę ustaloną w danej witrynie.
Gdy Linear podaje tylko liczbę, gateway zamienia wartości od 0 do 4 kolejno na
`No priority`, `Urgent`, `High`, `Medium` i `Low`. Jawne `No priority` jest
znaną wartością. Dla GitHub i przy braku danych pole pozostaje puste.

Gateway widzi stan z chwili odczytu. Zniknięcie zgłoszenia z listy nie oznacza
zamknięcia ani usunięcia przypisania. Kilka zmian między odczytami może dać
jedno zdarzenie. Jeśli pole wróci do poprzedniej wartości, np. po zamknięciu
i ponownym otwarciu, wyzwalacz śledzący to pole nie wykryje zmiany.

Jedno sprawdzenie przekazuje do 10 zdarzeń na przepływ. Dla pozostałych
zapamiętuje skróty kluczy i przy kolejnym odczycie ponownie sprawdza widoczność
oraz wersję obserwowanego pola. Jeśli oczekujące zdarzenie przestaje odpowiadać
dostępnym danym, gateway pomija je i pokazuje ostrzeżenie.

## Lista zgłoszeń właściciela

`ListIssues` czyta konta właściciela także poza projektami i przy wyłączonych
Threads. Katalog deklaruje `issues.list` dla Linear, Atlassian i GitHub. GitHub App
czyta zweryfikowane repozytoria z aktywnych instalacji. Natywny GitHub PAT czyta
jawnie przypisane repozytoria przez powiązane konto. Konektor będący zapleczem PAT
jest widoczny jako jedno natywne źródło.

Konektory używają tylko oznaczonych narzędzi odczytu, walidują argumenty według
katalogu i ograniczają wielkość odpowiedzi. Audyt odczytu właściciela przypisuje
konto i operację. Dla Jira każde zweryfikowane `cloudId` ma osobny wynik i status.
GitHub MCP stosuje jawny zakres repozytoriów albo właściciela, którego tożsamość
potwierdza konto. GitHub odrzuca pull requesty. W ramach jednego domu udany odczyt
natywny ma pierwszeństwo, a lista zachowuje pozostałe źródła i ich dopasowania.

Dopasowanie GitHub wykorzystuje repozytorium workspace'u, Linear korzysta z
wyboru konta i projektu w `threadSuggestions`, a Jira z grantu konta dla projektu.
Wybór zgłoszenia i workspace'u przekazuje identyfikator konta źródła do wzmianki.
Przy tworzeniu wątku gateway sprawdza aktualny dostęp przez `checkIssueAccess`.
[Wzmianki](ui-api.md#wzmianki)

Historia korzysta tylko ze źródeł bieżącego wiersza, również z `otherSources`,
które zwróciły dane bez znacznika `stale`. Gateway porównuje dostawcę, konto,
klucz i adres zgłoszenia. Nazwa repozytorium i host GitHub, witryna Jira
oraz przestrzeń Linear rozróżniają identyczne numery. Zmiana końcowego
fragmentu adresu Linear pochodzącego od tytułu nie zrywa powiązania.

Wątek musi należeć do właściciela i mieć dostępny projekt, workspace i workera.
Dla konektora nadal musi obowiązywać grant tego projektu, a dla natywnego
GitHub wybór tego konta dla repozytorium workspace'u. Filtr projektu zawęża
również historię. Po utracie dostępu do projektu samo zgłoszenie może pozostać
na liście. Wyłączenie Threads ukrywa historię. Odczyt nie wysyła do trackera
informacji o wątkach i nie pobiera treści wiadomości.

Widok Issues pokazuje stan źródeł w pasku stanu pod listą, pogrupowany według
przyczyny i działania. Konto do ponownego
połączenia prowadzi do Connectors albo, dla natywnego GitHub, do strony
GitHub. Konto na połączonym komputerze trzeba połączyć ponownie w Canopy
na tamtym komputerze. [Widok Issues](ui-api.md#widok-issues)

Na pierwszej stronie dom czeka na źródła bez danych do 1 s. Przy wznowieniu
kursora ma do 8 s na sprawdzenie dostępu. Obsługuje maksymalnie 24 źródła, do 32
repozytoriów GitHub na źródło, 12 witryn Jira na konto i do ośmiu powiązanych
projektów Linear na konto przy filtrowaniu po projekcie. Repozytoria aktywnych
workspace'ów są sprawdzane przed pozostałymi repozytoriami instalacji. Migawka
zawiera do 1500 wierszy. Odczyt przerwany przez limit zwraca dostępne dane i
status `partial`. Natywne wyszukiwanie tekstowe grupuje repozytoria w zapytania
konta i korzysta z osobnego minutowego budżetu REST search w pamięci gatewaya.

### Filtry i odświeżanie listy zgłoszeń

Kontrakt `ListIssues` w wersji 2 (`list_contract_version = 2`) przyjmuje oprócz
stanu, przypisania i zapytania:

- `author`: `me` albo `user:<key>` (tylko z `source_id`), czyli twórcę zgłoszenia.
  Jira filtruje JQL `creator`, a nie `reporter`, bo zgłaszający może być inną osobą.
  Linear używa argumentu twórcy, gdy narzędzie odczytu go deklaruje; inaczej
  porównuje ujawnione identyfikatory twórców, a wiersze bez twórcy pomija
  z diagnozą `metadata_unavailable`. GitHub używa loginu twórcy.
- `provider`: `github`, `linear` albo `atlassian` (w UI **Tracker**).
- `repository`: jedno repozytorium GitHub `owner/name` z bieżącego zakresu;
  ogranicza listę do GitHub. `available_repositories` podaje autoryzowane
  repozytoria przed tym filtrem.
- `refresh` albo `refresh_source_ids` (do 64): wymuszone odświeżenie wszystkich
  albo wskazanych źródeł; oba wykluczają `cursor`.

Źródło podaje `supported_filters` oraz `viewer_key`/`viewer_label`, a wiersz
`author_key`, `author_label`, `repository_name`, `repository_key` i
`viewer_is_author`. Filtr, którego źródło nie potrafi zastosować, daje diagnozę
`filter_unsupported` z nazwą filtra zamiast cichego pustego wyniku.

Natywny GitHub przegląda zgłoszenia jednym zapytaniem GraphQL na cztery
repozytoria (`module-repository-batch.ts`, strony po 50, wszystkie pierwsze
strony przed kontynuacjami, do czterech stron). Stan, przypisanie i twórca są
stosowane po stronie GitHub przed stronicowaniem. Repozytorium z
`hasIssuesEnabled=false` daje pusty wynik bez stanu `partial` i bez ostrzeżenia.
Błąd późniejszej strony zachowuje wiersze wcześniejszych, chyba że dostęp do
repozytorium został utracony. **Unassigned** korzysta z REST `assignee=none`,
bo GraphQL nie wyraża braku przypisania. Odpowiedź 410 oznacza pusty wynik tylko
po potwierdzeniu, że to samo repozytorium ma wyłączone Issues; pierwsze trafienie
weryfikuje tożsamość repozytorium. Wyszukiwanie tekstowe pozostaje przy
ograniczonym do repozytoriów REST Search; `incomplete_results` daje diagnozę
`search_incomplete`.

Witryny Jira i strumienie Linear (projekty i stany workflow) są czytane
równolegle, najwyżej dwa odczyty naraz na źródło, więc błąd jednej witryny nie
wstrzymuje pozostałych. Każdy strumień ma najwyżej cztery strony po 60 pozycji.
Każda przyczyna niepełnego wyniku ma własną diagnozę: `page_limit`,
`site_limit`, `project_limit`, `repository_limit`, `source_limit`, `row_limit`,
`search_incomplete`, limit z `retry_at`, brak narzędzia, błąd dostępu albo
weryfikowany jeszcze katalog GitHub (`catalogue_refreshing`/`catalogue_unverified`).

Gateway zbiera najwyżej cztery źródła naraz, każde do 20 s. Wynik źródła trafia
do pamięciowego cache stale-while-revalidate kluczowanego właścicielem, kontem
i zakresem filtrów oraz związanego z rewizją konta: świeży przez 30 s, używalny
przez 5 min. Nieświeży wynik wraca od razu z `stale` i `refreshing`, a jedno
odświeżenie na zakres działa w tle. Przejściowy błąd zachowuje poprzednie dane
z diagnozą. Utrata dostępu usuwa wszystkie widoki konta, a inny błąd tylko ten
zakres. Źródło bez cache, którego odczyt nie zmieści się w budżecie domu,
wraca jako `partial` z `refreshing`. Klient czyta wtedy listę ponownie.
Po przejściowym błędzie automatyczne odczyty tego samego zakresu korzystają
z dostępnych wyników i diagnoz przez co najmniej 10 s lub do późniejszego
`retryAt`. Przy odmowie dostępu wyniki z danego repozytorium znikają.

Jeśli w pamięci nie ma wyniku, natywna lista GitHub odtwarza strony GraphQL
z [cache SQLite](github.md#lista-pull-requestów-projektów) według bieżących
filtrów i kursorów. Podczas pierwszego pobrania może już pokazać zweryfikowane
strony, gdy pozostałe repozytoria jeszcze odpowiadają. Brak strony oznacza
niepełny odczyt. Odpowiedzi konektorów MCP oraz wyniki wyszukiwania REST
i filtra **Unassigned** pozostają w pamięci procesu.

### Sesje odczytu MCP list modułów

Lista zgłoszeń i źródła MCP listy pull requestów używają puli sesji
(`module-read-session.ts`). Odczyty jednego przebiegu listy dla tego samego
właściciela, konta, rewizji i zakresu dzielą jedno połączenie oraz jedno
`tools/list`. Sesja wykonuje najwyżej dwa wywołania narzędzi naraz, żyje do
30 s, zamyka się po 1 s bezczynności, a pula ma do 64 sesji. Powiadomienie
`tools/list_changed`, błąd `MethodNotFound`/`InvalidParams` lub nieznanego narzędzia
unieważnia katalog sesji; zmiana rewizji konta, transportu albo zamknięcie
połączenia kończy sesję.
Pula nie omija kontroli: każde wywołanie nadal sprawdza bieżące uprawnienie
i argumenty według katalogu, zapisuje audyt i redaguje wynik, a odpowiedź
ponad 1 MB daje diagnozę `response_too_large`. Wyszukiwanie zgłoszeń i
wzmianki zachowują osobne połączenie na odczyt.
