# Status kont dostawców

Status gałęzi rozwojowej (2026-12-13). W webie i Desktopie podgląd **Provider limits**
pokazuje tempo zużycia w układach **Provider rings** i **Grouped bars**.

Status gałęzi rozwojowej (2026-12-08). W webie i Desktopie **Settings → Providers → Limits**
pokazuje domyślny układ **Provider rings** jako pierwszą opcję, a **Grouped bars** jako drugą.
W układzie pierścieni każdy dostawca z odczytem dla wskaźnika ma osobny skrót z własną ikoną
i pierścieniem. Najechanie pokazuje widoczne limity tego dostawcy. Wybór układu zapisuje się na urządzeniu.

Aktualizacja (2026-12-07, kod źródłowy). W web i desktopie kompaktowy wskaźnik
**Provider limits** jest na dole szyny nawigacji, a na mobile pozostaje w stopce sidebara.
Zakładka **Settings → Providers → Limits** w web, desktop i mobile pozwala ukrywać
wybrane okna limitów z podglądu **Provider limits** oraz wybierać, który limit zasila
wskaźnik danego dostawcy (domyślny, najniższy z widocznych, wskazany limit
lub ukryty). Ustawienie zapisuje się w `UserSettings` gatewaya (`provider_limits`)
i synchronizuje między połączonymi komputerami.

Aktualizacja (2026-12-03, kod źródłowy). W web i desktopie ostrzeżenie o limicie
jest wierszem wspólnego panelu kolejki i subagentów nad edytorem wątku, również po
jego zwinięciu. Pozostały limit, nazwa okna i dostępny termin resetu mieszczą się
w jednym wierszu, jeśli pozwala na to szerokość. **View usage** otwiera ustawienia
danej instancji, a **Jump to latest** pozostaje nad panelem.

Aktualizacja (2026-12-03, kod źródłowy). Na iOS i Androidzie kompaktowy wiersz
nad edytorem mieści ostrzeżenie w jednej linii. Pokazuje informację o rozliczeniu
albo najbardziej wykorzystany limit. Licznik uwzględnia pozostałe ostrzeżenia,
a dotknięcie wiersza otwiera pełne odczyty i ustawienia instancji.

Aktualizacja (2026-12-05, kod źródłowy). **Provider limits** pokazuje wszystkie
aktywne pule procentowe Antigravity przekazane przez CLI. Odczyt konta Claude
zasila wskaźnik także przed pierwszą turą. Podgląd łączy natywne odczyty
Codexa z tym samym zweryfikowanym kontem i workspace’em w jedną kolumnę.
Czytnik ekranu odczytuje okres, pozostały procent i reset danego limitu razem.

Status (2026-11-28). W podglądzie **Provider limits** każde konto zachowuje swoją kolumnę w kolejnych oknach. Podpis nad paskiem podaje okres, reset i pozostały limit. Wiersz 5 h pojawia się tylko u dostawców, u których co najmniej jedno konto ma taki limit.

Aktualizacja (2026-11-28): podsumowanie Providers wyłącza z liczby gotowych
workerów instancje z odrzuconym loginem lub potwierdzonym brakiem logowania.
Potwierdzenie logowania pod błędem tury korzysta z danych instancji na workerze
wątku i wskazuje magazyn konta przed rozpoczęciem logowania.

Aktualizacja (2026-11-28): osobny odczyt okien użycia Codexa, powiązany z
aktywnym kontem, zasila powiadomienia web/desktop o odnowieniu limitu.

Aktualizacja (2026-11-24): natywny bot Codexa pobiera login wybranej instancji z
osobnego lokalnego RPC. Raport konta nadal zawiera wyłącznie metadane.

Aktualizacja (2026-11-23): Refresh konta lub workera uwzględnia zmianę pliku
logowania Codexa w terminalu. Worker wznawia obsługę instancji z nowym loginem,
gdy zakończą się jej aktywne tury i zadania w tle.
Jeśli loginu brakuje, próba uruchomienia tury podaje przyczynę niedostępności wybranej instancji.
Jeśli worker nie może dowiązać pliku loginu lub jego blokady w izolowanej
instancji Codexa, Canopy pokazuje przyczynę przy koncie i w błędzie tury.
Instancja ze zgłoszonym błędem udostępniania loginu ma status **Login unavailable**.

Status (2026-11-25) obejmuje sprawdzanie logowania Antigravity zapisanego
w systemowym magazynie poświadczeń, konta proxy ograniczone do wybranej
instancji i wybór szczegółów workera w web/desktop, domyślne korzystanie
z loginu CLI przez wątki wbudowanej instancji `codex/native` oraz raportowanie
błędów dowiązań w trybie izolowanym.
Dostępność w wydaniach opisuje [release.md](release.md).

Aktualizacja (2026-11-24): w panelu **Provider usage** w web/desktop procenty mają spójny rozmiar tekstu.

Aktualizacja (2026-11-24): w web/desktop ręczny wybór planu konta proxy znajduje się
w **Settings → Proxies → Upstream accounts**. Na mobile służy do tego **Accounts** w karcie proxy.
Wybór wygrywa z wykrywaniem i zasila ważoną pojemność; **Automatic** go usuwa.
Claude Team liczy się jako ×5 według deklaracji użytkownika z 2026-11-15,
nie niezależnie potwierdzonego limitu providera. Szczegóły zapisu i detekcji:
[proxies.md](proxies.md#ręczny-plan-konta).

Settings → Providers pokazuje status osobno dla instancji i workera. W web/desktop
lista pokazuje kanał połączenia, gdy provider ma kilka instancji. Przy wielu workerach
**All workers** pokazuje zbiorczą gotowość instancji. W **Status and access → Worker details**
można sprawdzić wersję, konto i limity jednego workera lub wrócić do **Summary**.
Podsumowanie liczy włączone instancje zgłoszone jako dostępne przez workery
i uwzględnia znane problemy logowania z raportu konta. Dostępność pochodzi
z ostatniego raportu konfiguracji każdego workera. Czas **Checked** obok
przycisku **Refresh** oznacza zakończenie ręcznego odświeżenia panelu. Aktualność
danego konta widać przy jego statusie.
Wybór dotyczy podglądu, a zakres edycji określa osobne pole u góry.
Przy jednym workerze jego szczegóły są od razu widoczne. Te same metadane są w **Settings → Workers**
po wybraniu maszyny, w zakładce **Configuration**. Raport dostępności
CLI pozostaje osobny: obecność loginu nie oznacza poprawnego działania
każdego modelu ani dostępności endpointu.

## Źródła i ograniczenia

| Harness | Odczyt | Dostępne metadane |
| --- | --- | --- |
| Claude | `claude auth status --json` | `loggedIn`, metoda, email, nazwa organizacji, subskrypcja, opcjonalny termin wygaśnięcia. Nieznane pola są odrzucane. |
| Codex | `codex login status` | Status w stderr i kod wyjścia; rozpoznawane ChatGPT/API key/managed credentials. Raport może pobrać email i plan z działającego app-servera tej samej instancji przez `account/read {refreshToken:false}`. |
| Grok Build 1.0.70 | obecność pliku wskazanego przez `GROK_AUTH_PATH` (bez czytania treści) | Brak read-only auth status/whoami. „Login saved” potwierdza zapisany login, nie jego ważność; dopiero tura może go odrzucić. Brak pliku oznacza „Not signed in”. Klucz w env ma osobny opis „API key configured”. |
| Antigravity | `agy acp` i otwarcie krótkotrwałej sesji albo konfiguracja `GEMINI_API_KEY` | Worker pokazuje **Signed in** po otwarciu sesji, **Not signed in** po odpowiedzi ACP o wymaganym logowaniu albo **Check failed** przy innym błędzie. Dla klucza raportuje jego skonfigurowanie. |
| Proxy | konfiguracja instancji | „Proxy: nazwa”, bez uruchamiania auth status i bez tożsamości konta upstream. Nie jest to test poprawności klucza ani połączenia. |

Polecenia i schematy Claude i Codex sprawdzono w pomocy zainstalowanych CLI,
[kodzie Codex](https://github.com/openai/codex/blob/main/codex-rs/cli/src/login.rs)
i przypiętym protokole app-server w repozytorium. Odczyt Antigravity sprawdzono
przez ACP z logowaniem urządzenia na macOS i bez konta na Linuksie.
Wersje CLI mogą nie zwracać wszystkich
opcjonalnych danych; brak emaila, planu lub daty nie jest błędem logowania.

## Uruchomienie, cache i transport

Worker przygotowuje shadow/isolated home, zmienne profilu, proxy i executable
instancji. Claude zachowuje izolowany `CLAUDE_CONFIG_DIR`, a
`CLAUDE_SECURESTORAGE_CONFIG_DIR` wskazuje źródłowy magazyn loginu (`home_path`
albo katalog urządzenia), ponieważ wpis w pęku kluczy macOS nie jest plikiem
dowiązywanym do shadow home. Pusta wartość zachowuje domyślny wpis pęku kluczy
bez skrótu katalogu; jawny katalog wybiera wpis z jego skrótem. Własny login
instancji i wyłączone dowiązanie nadal sprawdzają jej izolowany katalog;
nie przechodzą na login urządzenia. Brak `.credentials.json` nie oznacza
wylogowania: rozstrzyga odpowiedź `claude auth status --json`.
Ta zmienna wybiera również `.credentials.json` na Linuxie i Windowsie.
Shadow home nie kopiuje ani nie dowiązuje tego pliku: CLI czyta i odświeża
bezpośrednio źródłowy magazyn, także gdy odświeżenie atomowo zastępuje plik.
W trybie **Use CLI home** wątki Codexa używają bezpośrednio magazynu CLI.
Za odczyt i odświeżanie loginu odpowiada Codex. Gdy CLI przechowuje konto
w systemowym magazynie poświadczeń, sama dostępność instancji oznacza, że
worker może uruchomić CLI. Stan zalogowania podaje `codex login status`
w raporcie konta. Ręczny **Refresh** po zmianie takiego loginu odtwarza
procesy korzystające z tego magazynu po zakończeniu aktywnej pracy.
W trybie **Isolated** z logowaniem urządzenia instancja Codexa używa dowiązań
symbolicznych do pliku logowania i jego blokady zapisu.
Dowiązanie do `auth.json` pozostaje na miejscu także wtedy, gdy przy sprawdzaniu
konta pomiędzy wylogowaniem i ponownym logowaniem z terminala brakuje pliku źródłowego. Worker
migruje wcześniejsze twarde dowiązania na Windowsie podczas wczytywania
konfiguracji i przygotowania katalogu. Szczegóły migracji i uprawnień:
[izolacja Codexa](codex-adapter.md#konfiguracja-izolacji).

Po aktualizacji workera wbudowana instancja `codex/native` z logowaniem urządzenia
i bez zapisanego wyboru używa **Use CLI home**. Jeśli terminal jest już zalogowany,
możesz od razu ponowić turę w tym samym zwykłym wątku. Przy błędzie dowiązania
na instancji z izolacją możesz wybrać **Use CLI home** w definicji instancji lub
w nadpisaniu dla workera. Na Windowsie, macOS i Linuksie
app-server korzysta wtedy z katalogu wybranego dla logowania CLI i czyta
jego konfigurację, w tym instrukcje, serwery MCP oraz hooki. Ten tryb nie wymaga
nowego logowania ani uprawnienia do tworzenia dowiązań. Własny login instancji
pozostaje opcją dla osób, które potrzebują osobnego konta. Generator tytułów
używa własnego katalogu i dowiązań przy plikowym logowaniu natywnym.

Na początku natywnej tury bota Codexa worker wywołuje `getAuthStatus` na
krótkotrwałym app-serverze wybranej instancji po sprawdzeniu efektywnej trasy
połączenia. Odczyt jest niezależny od cache raportu konta i od długo działającego
procesu wątków. Bot otrzymuje klucz API albo token dostępu ChatGPT w lokalnym
RPC i przechowuje je w pamięci procesu tury. Przy odświeżaniu worker najpierw
sprawdza, czy instancja ma już aktualny token tego samego obszaru roboczego
ChatGPT i użytkownika. Bot zgłasza błąd logowania przy niezgodnej trasie,
nieobsługiwanych wymaganiach zarządzanych lub gdy CLI nie zwraca obsługiwanych
poświadczeń przez RPC. Raport może nadal wskazywać stan zalogowania, np. dla
managed credentials. Szczegóły odświeżania i sprzątania katalogów opisuje
[logowanie harnessów](bots-harness.md#logowanie-harnessów).

Jeśli tura zgłasza `refresh_token_reused` lub „refresh token was already used”,
Canopy udostępnia akcję ponownego logowania. Jeśli terminal ma już świeży login,
wybierz **Refresh** przy koncie Codexa i ponów turę. Jeśli współdzielony login
wygasł, wybierz **Sign in again**. Przy równoczesnym używaniu terminala i Canopy
opcja **Own login** pozwala zalogować instancję oddzielnie i uzyskać osobny token
odświeżania. Domyślnie wybór tej opcji zmienia także katalog sesji instancji.

Grok używa bezpośredniego
`GROK_AUTH_PATH`, niezależnie od izolowanego `GROK_HOME`. Jeśli terminal ustawia własny
`GROK_AUTH_PATH`, worker zachowuje tę ścieżkę dla wbudowanej instancji, odczytu statusu
oraz logowania i wylogowania. Instancja z własnym loginem zawsze wybiera swój magazyn.
Odczyt konta i tury instancji dostają ten sam wybór magazynu, bez kopiowania
tokenów ani zmiany `HOME`. Dostęp do pęku kluczy nadal wymaga uprawnień sesji OS;
wynik przez SSH nie potwierdza dostępu procesu uruchomionego w sesji graficznej.
Polecenia statusu kont Claude i Codex przechodzą
przez governor (probe ≤2), mają 8 s na proces, limit 64 KiB stdout+stderr
i zabicie grupy procesów po timeout. Odpowiedź CLI nigdy nie trafia do logu.

Sprawdzenie konta Antigravity używa tej samej izolacji i źródła loginu co
tura. Otwiera sesję bez promptu w pustym katalogu, po czym kończy proces
i usuwa katalogi próby. Po 8 s przerywa sprawdzenie. Wymuszone odświeżenie
konta Antigravity z potwierdzonym loginem ponawia pobranie katalogu modeli,
jeśli poprzedni odczyt nie dostarczył modeli.

Cache w pamięci workera: 15 min, błędy 60 s, single-flight także dla
jednoczesnych wymuszonych odświeżeń. Klucz obejmuje instancję, harness,
wykonywalny plik, argumenty, środowisko, katalog i wersję konfiguracji.
Zakończony login i pełny Refresh unieważniają cache także bez zmiany wersji
konfiguracji; nowa konfiguracja ma nowy klucz.
Zmianę loginu/logout wykonaną poza aplikacją wykrywa Refresh lub odczyt
co 15 min na aktywnym połączeniu. Timer jest usuwany po rozłączeniu;
odczyty tła mają niższy priorytet i mogą zostać odrzucone jako nieaktualne.
Brak pollingu kont na render.

Addytywna capability `provider_account_status` i nietrwała komenda
`GetProviderAccounts` nie zmieniają `WORKER_LINK_PROTOCOL`. Starsze workery
nie dostają nieznanej komendy. Gateway odpytuje po ConfigApplied oraz ręcznym
Refresh, współdzieli loty i zachowuje wyłącznie oczyszczony raport w pamięci.
Wymuszony Refresh nie współdzieli wcześniejszego odczytu z cache: czeka na jego
zakończenie, po czym wysyła nowe wymuszone zapytanie. Zbieżne wymuszone
odświeżenia tego samego zakresu nadal współdzielą jedno zapytanie.
Zmiana wersji/połączenia odrzuca stare wyniki. Lista i overview nie uruchamiają
CLI. Raport nie jest zapisywany do bazy, outboxa ani journala workera.

Każde ręczne odświeżenie weryfikuje właściciela workera i instancji w gateway.
Ten sam owner scope obowiązuje listę instancji i overview. Tokeny, klucze,
identyfikatory organizacji, surowe komunikaty błędów oraz nieznane pola nie
są częścią kontraktu; metadane są ponownie filtrowane w gateway. Znane
sekrety profilu i wartości przypominające sekrety są odrzucane z pól tekstowych.

## Logowanie i wylogowanie z aplikacji

Web, desktop oraz mobile używają tych samych akcji gatewaya. Claude uruchamia
`claude auth login`, pokazuje oficjalny URL i przyjmuje kod strony na stdin
czekającego CLI. SDK 0.3.316 ma odczyt konta, ale nie osobne API logowania.
Grok 1.0.70 uruchamia `grok login --device-auth`, pokazuje URL i kod urządzenia.
Codex zachowuje `account/login/start` z #696. Nie implementujemy własnego OAuth.
Gdy CLI nie udostępni oczekiwanego przepływu, aplikacja podaje logowanie w
terminalu na nazwanym komputerze. Polecenie Claude zachowuje również wybór
secure storage, w tym pustą wartość dla domyślnego pęku kluczy.

Przed rozpoczęciem aplikacja nazywa komputer i informuje o zmianie konta CLI,
także w terminalu. Wylogowanie wymaga osobnego potwierdzenia; worker wykonuje
`claude auth logout`, `codex logout` lub `grok logout`, potem odświeża status.
Własny login używa wyłącznie izolowanego magazynu instancji. Zmiana loginu
uzgadnia runtimes po opróżnieniu aktywnych tur, również innych instancji
współdzielących to samo konto.

Nowa capability `provider_cli_auth_v1` obejmuje Claude/Grok, przekazanie kodu
i wylogowanie. Starsze workery dostają komunikat o aktualizacji; dotychczasowe
capabilities logowania Codexa pozostają zgodne. Wszystkie trzy akcje sprawdzają
ścisłą własność workera oraz włączoną instancję. Worker platformowy i linked
peer odmawiają operacji. Jeden magazyn ma najwyżej jedną zmianę loginu w toku;
wylogowanie jest odrzucane do zakończenia logowania. Każdy wynik jest przypisany do
konkretnego `login_id`, osobno dla harnessu i instancji. Kod trafia wyłącznie
do pamięci oraz stdin CLI; polecenia nie trafiają do journala ani outboxa.
Output CLI ma limit, deadline i jest odrzucany bez logowania. Proces logowania
zapisuje poświadczenia bezpośrednio w magazynie CLI. Zamknięcie workera anuluje
proces logowania.

### Login odrzucony w turze

`codex login status` sprawdza lokalny magazyn: wygasły refresh token nadal daje
„Logged in using ChatGPT”, a `account/read` bez odświeżenia tokenu też tego
nie wykryje. Claude i Grok mają tę samą lukę. Prawdę zna dopiero tura, więc:

- tura zakończona błędem klasy `auth_required` (np. Codex `unauthorized`,
  „refresh token has expired”) każe gatewayowi wymusić odczyt konta tej
  instancji na tym workerze i zapamiętać w pamięci znacznik
  `worker/provider/instancja` z `login_revision` z tego odczytu;
- `login_revision` to skrót (inode, rozmiar, mtime) pliku logowania w
  `login_dir` (`auth.json`, `.credentials.json`), nigdy jego treści; worker
  liczy go przy każdym raporcie, poza cache;
- dopóki znacznik pasuje, gateway zwraca stan `expired` ze szczegółem „The
  provider rejected this login during a turn. Sign in again.”; UI pokazuje
  „Sign-in expired”, a Retry pod błędem tury jest wyłączony;
- znacznik znika, gdy zmieni się `login_revision` (nowy login z aplikacji
  albo z terminala, odświeżenie tokenu), gdy tura tej instancji na tym
  workerze się powiedzie, albo — dla loginu bez pliku (pęk kluczy macOS) — po
  ręcznym Refresh;
- proxy i klucze API nie dostają znacznika: to problem ustawień, nie logowania.

Wyniki tur jednego workera trafiają do kolejki w kolejności zdarzeń: odrzucenie, które
jeszcze czeka na wymuszony odczyt konta, wykonuje się przed późniejszym sukcesem, więc
sukces je czyści, zamiast zostać przez nie nadpisany.

Znacznik żyje w pamięci gatewaya, jak cały raport kont; po restarcie gatewaya
wraca przy następnej odrzuconej turze. `login_revision` nie trafia do klientów.

## Wiersz statusu w UI

Jedna linia: stan · metoda · plan · organizacja · email (rozmyty) · wygaśnięcie
(„expires in 3 days” przy < 7 dniach) · „checked 8 min ago”, potem ikona
Refresh. Czas sprawdzenia występuje tylko tu; blok Status instancji nie
powtarza wiersza „Checked”, gdy wiersz konta jest widoczny. Akcja logowania
ma jedną nazwę zależną od stanu, wspólną dla web i mobile
(`accountAction` w `@canopy/domain/provider-accounts`):

- brak loginu, błąd lub nieznany stan: „Sign in”;
- login wygasł albo tura go odrzuciła (`expired`): „Sign in again”;
- konto zalogowane lub zapisany login: „Change account”. Potwierdzenie mówi,
  że zmienia konto CLI na tym komputerze; obok zostaje „Sign out”.

Pod turą z błędem logowania akcja to „Sign in again”, chyba że CLI zgłasza
brak loginu („Sign in”). Potwierdzenie jest przypisane do workera i instancji
wątku oraz do jej magazynu logowania. Gdy logowanie w miejscu jest niedostępne,
„Open provider settings” prowadzi do ustawień workera i instancji wątku. „Sign out”
znika, gdy CLI nie jest zalogowane. Na workerach bez logowania z aplikacji
ta sama etykieta otwiera popover z poleceniem logowania i przyciskiem kopiowania.
Gdy obok jest panel logowania z aplikacji, wiersz nie powtarza tej akcji.
Katalog konfiguracji
worker wysyła tylko dla własnego shadow home (domyślny katalog w danych workera
nie jest pokazywany); wtedy jest drugą, rozmytą linią. Brak danych z
zewnętrznego CLI (Grok, brak CLI, starszy worker) nie generuje żadnego tekstu:
wiersz jest pomijany. Szczegół pokazujemy tylko dla prawdziwych błędów
(timeout, nieobsługiwany format, nieudany odczyt).

## Prywatność podczas udostępniania ekranu

Kit `Sensitive.svelte` chroni wybrane, znane pola: email konta oraz katalog
konfiguracji (ścieżka może zawierać nazwę użytkownika). Wartość jest domyślnie
rozmyta CSS, niedostępna do zaznaczenia/kopiowania i ukryta przed czytnikiem
ekranu; przycisk ogłasza „hidden, activate to reveal”. Click/tap/Enter/Space
przełącza widoczność. Drugie użycie, 30 s, nawigacja, ukrycie karty albo
pagehide ponownie ukrywają wartość. Brak animacji respektuje reduced motion.
To osłona przed przypadkowym pokazaniem ekranu, nie szyfrowanie danych w DOM.

Pokryte miejsca:

- Providers → wybrany worker i instancja → Status and access;
- Providers → All workers → wybrana instancja → Status and access;
- Workers → wybrany worker → Configuration → Provider accounts;
- wspólny frontend web używany przez desktop (te same komponenty).

Audyt istniejących źródeł web/mobile/desktop nie znalazł renderowanych pól
email ani org ID: ustawienia użytkownika przechowują preferencje, konta
konektorów pokazują nazwę nadaną przez użytkownika, a urządzenia/pairing oraz
listy workerów/klientów desktop pokazują etykiety i dane maszyny. Mobile maskuje
email konta i katalog konfiguracji w Settings → Providers i Workers → Provider accounts
(zob. [proxies.md](proxies.md#konta-upstream-management-api-cliproxyapi)). Nie dodano skanera tekstu ani
rozmywania dowolnych nazw. Nazwa organizacji pozostaje jawna; org ID nie
jest przesyłane.

## Limity planu i dodatkowe użycie

Aktualizacja (2026-12-02, kod źródłowy). Odczyty kont Antigravity trafiają do
widoku **Settings → Providers** i wskaźnika **Provider limits** w web, desktop
i mobile. [Adapter Antigravity](antigravity-adapter.md)

Historyczne statystyki tokenów i zgłoszonych kosztów są osobną funkcją Usage:
[usage.md](usage.md). Okna limitów konta nie są źródłem tych agregatów ani
rachunkiem za użycie.

Limity mają osobny, trwały kontrakt `ProviderUsageReport`, niezależny od statusu
logowania. Jedynym źródłem są oficjalne harnessy; Canopy nie odpytuje endpointów
rozliczeniowych ani nie czyta tokenów logowania.

- Codex: protokół app-server **0.164.0**, `account/rateLimits/read` przy starcie
  procesu i odczycie konta oraz `account/rateLimits/updated` podczas pracy.
  Czytamy okna `primary`/`secondary`, procent, reset i dostępność kredytów.
  Odczyt używa `excludeResetCreditDetails:true`; nie ustawiamy
  `supportsLunaReserve` ani nie wywołujemy komendy zużycia reset-credit.
  Dla powiadomień wymagamy pełnego okna z `rateLimitsByLimitId.codex`, identyfikatora
  workspace i pola `ordinaryUsageAllowed`, które app-server zwraca po weryfikacji
  aktywnego workspace i użytkownika. Login przed i po odczycie musi się zgadzać.
  Worker wysyła skrót workspace i loginu z czasem rozpoczęcia odczytu. Zdarzenie
  `account/rateLimits/updated` odświeża mierniki i może zlecić pełny odczyt przy
  wyczerpaniu. W pobliżu zgłoszonego resetu wyczerpanego okna worker sprawdza
  limit co minutę, od dwóch minut przed terminem do dziesięciu minut po nim.
  Wcześniejsze odczyty nie przechodzą jako potwierdzenie na nowe łącze.
  Brak zweryfikowanej tożsamości, odczytu lub okna ogranicza obsługę do
  dotychczasowych mierników. Dotyczy to m.in. części starszych app-serverów i kont.
- Claude: SDK **0.3.316**, `rate_limit_event` i oficjalne prefiksy
  `USAGE_LIMIT_ERROR_PREFIXES`, `USAGE_WARNING_PREFIXES`, `USAGE_TRANSITION_PREFIXES`.
  Pojedyncze okna zdarzeń są scalane w obrębie runtime'u. `utilization`
  zdarzenia jest ułamkiem, odczytu `/usage` procentem. Opcjonalny odczyt SDK
  `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET` działa przy
  inicjalizacji sesji i przy odczycie konta. Odczyt konta uruchamia krótki
  proces SDK z konfiguracją logowania wybranej instancji, bez promptu oraz
  bez zapisu sesji. Zwykłe odczyty dzieli co najmniej 15 min. Ręczny **Refresh**
  może odczytać limit wcześniej. Nowsze zdarzenie wygrywa z wcześniejszym
  odczytem w locie. Odczyt wymaga CLI obsługującego metodę SDK i subskrypcji,
  która udostępnia limity dla używanego loginu.
- Antigravity: od CLI **1.5.22** worker wykonuje `agy usage --json` dla
  instancji korzystających z loginu urządzenia. Odczyt działa przy uruchomieniu
  instancji, po turze i podczas odczytu konta. Automatyczne odczyty dzieli co
  najmniej minuta, a ręczny **Refresh** pozwala odczytać limity wcześniej.
  Worker przesyła nazwę puli, procent pozostały do wykorzystania i zgłoszony
  reset. Pomija wyłączone pule i liczniki bez procentu, w tym saldo kredytów.
  Wylogowanie usuwa poprzedni odczyt. Klucz Gemini pomija odczyt limitów konta.
- Grok ACP raportuje użycie kontekstu i koszt sesji, ale nie limity konta.
  Nie zamieniamy tych danych na limity planu; UI niczego nie dopisuje.
  `grok usage --json` z CLI 1.0.92 wymaga usługi tła. Na sprawdzonym workerze
  polecenie zwróciło komunikat odsyłający do interaktywnego `/usage`. Dostępny publiczny
  kod polecenia opisuje zapisane tokeny i koszty sesji. Brakuje zweryfikowanego,
  nieinteraktywnego kontraktu, który wiąże świeży pomiar i odnowienie
  okna z danym loginem Canopy. [Kod CLI](https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-pager/src/usage_cmd.rs)

Addytywne `WorkerMessage.provider_usage` nie zmienia `WORKER_LINK_PROTOCOL`.
Klucz obejmuje provider, profil i skrót tożsamości runtime'u wraz z CLI home.
Stary runtime podczas drain nie może przepisać danych nowego home. Snapshot
jest ponawiany po połączeniu. Niezmieniony runtime ponownie wiąże go z nową
wersją konfiguracji; zmienione konto/home wymaga nowego raportu harnessu.

Gateway zapisuje oczyszczony snapshot w `provider_usage` (migracja 0141),
osobno dla workera/providera/profilu, z kluczem konta, wersją konfiguracji i czasem
obserwacji. Zapis i odczyt filtrują właściciela workera i instancji. Starsze
raporty i inne wersje konfiguracji są odrzucane. UI dostaje zmianę konkretnego
workera w `WatchOverview`, bez ponownego pobierania wszystkich instancji.
Restart gatewaya i offline workera nie usuwają ostatniego snapshotu.
Izolowane harnessy botów i generowania tekstu przekazują zgłoszone zdarzenia
do tego samego obserwatora konta źródłowego. Nie dodają odczytów okresowych.

Settings → Providers pokazuje mierniki i czas do resetu. Composer web/desktop/mobile
ostrzega przy ≥90%, ostrzeżeniu harnessu lub wyczerpaniu okna. Po minionym
resecie stary procent nie oznacza aktualnego wyczerpania. Błąd tury zachowuje
rodzaj okna i reset w kodzie `usage_limit:<window>:<unix-seconds>`; późniejszy
raport konta nie zmienia historycznej karty. Szczegóły są w „Show details”.

Aktualizacja (2026-12-03, kod źródłowy). Świeży odczyt po ręcznym odnowieniu
limitu pozwala kolejce wątku ruszyć przed zapowiedzianym resetem. Wystarczy
potwierdzenie dostępnego limitu w tym samym oknie. Termin nowego okna może
pozostać taki sam. Raporty trafiają do Canopy podczas zwykłych odczytów lub
po użyciu **Refresh** w ustawieniach dostawcy. [Wznowienie kolejki](threads.md#wznowienie-po-resecie-limitu)

Kompaktowy wskaźnik użycia znajduje się na dole szyny nawigacji w web/desktop
oraz w stopce sidebara w mobile. W web/desktop każdy pierścień zajmuje kwadratowy
slot narzędzia w szynie nawigacji (`size-9 sm:size-8`). Układ **Grouped bars** mieści
paski o szerokości 1,5 rem (24 px przy domyślnej skali) w jednym slocie.
Podgląd **Provider limits** otwiera się w prawo od szyny.
Kompaktowy wskaźnik pokazuje dla każdego dostawcy pozostałą część najdłuższego
okna ogólnego. Kolor uwzględnia też krótsze okna: od 70% wykorzystania jest ostrzegawczy,
od 90% alarmowy. Potwierdzone dodatkowe użycie ma fioletowy pasek z przerwą.
Dostępność kredytów sama nie oznacza ich używania.
Dla Antigravity wskaźnik pokazuje pulę z najniższym pozostałym procentem.
W podglądzie **Provider limits** każda aktywna pula procentowa Antigravity ma
własny pasek. Dla tej samej puli na kilku workerach podgląd pokazuje najniższy
odczyt z terminem resetu. `agy usage --json` nie podaje tożsamości konta,
więc podgląd nie liczy kont Antigravity. Szczegóły dla wybranego workera są w
statusie instancji.

W układzie **Provider rings** długość łuku odpowiada procentowi pozostałego limitu
według tych samych reguł co paski. Dodatkowe użycie ma fioletowy łuk z przerwą.
Skrót pokazuje podgląd jednego dostawcy na najechanie, strzałkę w dół lub przytrzymanie.
Kliknięcie i Enter otwierają zakładkę **Limits**. Neutralny wspólny skrót udostępnia
widoczne limity dostawców bez pierścienia i komunikaty o proxy wymagających uwagi.
**Restore defaults** przywraca układ **Provider rings** i domyślne reguły limitów.

W **Provider limits** każdy dostawca ma wiersz dla każdego raportowanego ogólnego okna
od najkrótszego. Nad paskiem są okres, dostępny czas do resetu i zbiorczy wynik.
Podgląd Claude pokazuje także dostępne okna modelowe. Gdy raport zawiera tylko
odczyty modelowe, kompaktowy wskaźnik pokazuje limit z najmniejszym pozostałym zapasem.
Dla kont proxy wynik uwzględnia jednostki planów; po zestawieniu go z odczytami
instancji bezpośrednich dla danego okna zostaje niższa wartość.
Podział paska jest taki sam dla wszystkich okien dostawcy. Szerokość segmentu wynika
z jednostek planu w głównym oknie, a jego wypełnienie z procentu pozostałego na koncie.
Bezpośrednie konto i nieznany plan liczą się jako 1. Natywne instancje Codexa
ze zgodnym skrótem zalogowanego użytkownika i workspace’u zajmują jedną kolumnę.
Wynik daje najnowszy raport z tych instancji, także gdy worker jest offline.
Instancje bez zweryfikowanego skrótu mają osobne kolumny. Settings → Providers
nadal pokazuje odczyty poszczególnych workerów. Przy kilku kontach pod segmentem
widać jego procent lub stan, jeśli podpis się mieści. Paski są statyczne.
Czytnik ekranu podaje numer konta, okres i wartość segmentu. Dla Antigravity
czyta okres i ogólny wynik nad paskiem.

W webie i Desktopie pionowa kreska na segmencie wskazuje, ile limitu konta
pozostałoby przy równomiernym zużyciu do resetu. Podpis pod paskiem porównuje
wynik z nagłówka z tym poziomem w punktach procentowych, tak jak w
[szczegółach konta proxy](proxies.md#konta-upstream-management-api-cliproxyapi).
Najechanie na podpis lub przejście do niego klawiaturą pokazuje docelowy procent.
Dla puli proxy każde konto ma własny termin resetu, a cel całej puli uwzględnia
te same wagi planów co pozostały limit. Gdy któregoś z tych celów nie da się
obliczyć, podgląd pomija podpis puli i zachowuje kreski kont ze znanym celem.
Brak długości okna, reset poza oknem albo blokada przez inny limit wykluczają
obliczenie tempa dla tego odczytu.

Ukośne kreski oznaczają plan bez limitu 5 h (**No limit**), przerywany obrys oznacza
brak aktualnego odczytu (**No reading**), a pusty jednolity tor i **0%** — wyczerpany limit.
Wiersz 5 h pojawia się, gdy przynajmniej jedno konto dostawcy ma aktualny odczyt 5 h
lub potwierdzony plan z takim limitem. Wtedy obejmuje także pozostałe konta tego dostawcy.
Kliknięcie kompaktowego wskaźnika otwiera Settings → Providers, gdzie sekcja **Proxy limits** pokazuje odczyty
poszczególnych kont używanych proxy. Limity bezpośrednie są w statusie instancji
([proxies.md](proxies.md#konta-upstream-management-api-cliproxyapi)). Dostawca bez odczytu
nie ma wiersza. Brak danych ukrywa przycisk, zachowując miejsce. Minione okna nie podnoszą
alarmu. Dane pochodzą wyłącznie z przyrostowego overview. Wspólny zegar aktualizuje
etykiety, tempo i wygasanie okien. Instancje proxy nie dają mierników planu.
Odczyt `ListProxies` nie wywołuje proxy; gateway sprawdza używane proxy co minutę
(pierwszy raz ~15 s po starcie), a zmiana dociera do klientów przez overview. Bez odczytu i z samym proxy przycisk pokazuje ikonę połączenia zamiast pasków.
Zmiana mobile obejmuje tylko JS, bez zależności i konfiguracji natywnej.

Właściciel może dostosować wyświetlanie w **Settings → Providers → Limits** (także przez skrót
**Configure limits** w nagłówku podglądu **Provider limits**). Wszystkie raportowane limity są
domyślnie widoczne (model opt-out); ukrycie limitu usuwa go z podglądu oraz wyklucza z domyślnego
i najniższego wskaźnika w szynie nawigacji (i stopce sidebara na mobile, w tym z koloru
ostrzegawczego i alarmowego). Dla każdego dostawcy można osobno wybrać wyświetlany pasek:
domyślny (**Default**, u Antigravity równy **Lowest visible**), **Lowest visible**, konkretny
limit (wtedy szerokość i kolor wynikają wyłącznie z aktualnego odczytu tego limitu) albo
**Hidden** (dostawca znika z kompaktowych pasków, lecz zostaje w podglądzie). Gdy wszystkie paski
są ukryte, ale podgląd zawiera widoczne limity, przycisk zachowuje neutralną ikonę. Zapamiętane nazwy dynamicznych pul (np. Antigravity) pozwalają zarządzać
ukrytymi regułami także wtedy, gdy dana pula chwilowo nie jest raportowana. Konfiguracja należy do
ustawień konta (`UserSettings.provider_limits`) i synchronizuje się między urządzeniami oraz
połączonymi komputerami.

### Proxy, klucz API i własny endpoint

Limity harnessu opisują plan zalogowanego konta. Przez proxy (np. CLIProxyAPI),
klucz API lub własny `*_BASE_URL` należą do konta wybranego przez endpoint, a samo
konto jest nieznane. Worker nie raportuje ich dla instancji `cliproxyapi` ani
instancji z `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`,
`OPENAI_API_KEY`, `OPENAI_BASE_URL`, `CODEX_API_KEY`, `CODEX_BASE_URL` lub
`CLIPROXY_API_KEY` i nie wpisuje okna do kodu błędu. Gateway odrzuca i ukrywa
raporty instancji z proxy (także od starszych workerów); migracja 0143 usuwa
zapisane snapshoty takich instancji. Brak mierników, ostrzeżeń composera
i „Plan limit reached”. Karta błędu tury zostaje, ale mówi „Usage limit reached”
i „The proxy reported a usage limit…”, bez nazwy okna planu.

### Ograniczenia informacji o kredytach

Codex `credits.hasCredits` i `unlimited` oznaczają dostępność, **nie potwierdzenie
obciążenia tury**. Po wyczerpaniu planu pokazujemy „Plan limit reached. Further
turns may use credits.”. Saldo nie opuszcza adaptera i nie jest zapisywane.
Koszt/tokeny również nie dowodzą płatnego fallbacku. Claude może potwierdzić
go przez `isUsingOverage`/`overageInUse` lub oficjalny komunikat przejścia.
Wtedy composer i ustawienia mówią „Extra usage credits are active.”, a trwały
notice tury: „This turn uses extra usage credits.”.
Sukces tury nie ukrywa notice'u rozliczeniowego jako odzyskanego błędu.
W osi wątku web/mobile pozostaje on poza zwiniętą sekcją pracy.

Sprawdzone kontrakty nie udostępniają wspieranego przełącznika zabraniającego
użycia kredytów przy rozpoczęciu tury. Nie dodajemy ustawienia „Stop when the
plan limit is reached”. Canopy nie może zagwarantować ostrzeżenia przed
obciążeniem, jeśli harness dopiero po rozpoczęciu pracy ujawnia limit/przejście.
Nie przedstawiamy dostępnego salda jako dowodu rozliczenia.

## Testy limitów

`sidebar-provider-usage.test.ts` sprawdza gRPC i SQLite. Prawdziwy SDK
Claude z testowym CLI dostarcza odczyt przed wysłaniem pierwszego promptu.
Test Codexa sprawdza zgodne i różne skróty kont, brak potwierdzonej tożsamości
oraz ponowne połączenie workera. Test Antigravity sprawdza kilka aktywnych pul
na dwóch workerach.

`provider-usage.test.ts` i `provider-usage-bots.test.ts` używają prawdziwego WorkerHost, gRPC, PostgreSQL oraz
fake Codex app-server / Claude CLI czytanego przez prawdziwy Agent SDK. Obejmuje
odczyt początkowy, zdarzenia, incremental overview, persystencję/restart,
owner scope, odrzucenie starej konfiguracji, mapowanie błędu, trwały notice
dodatkowego użycia oraz brak okien planu dla instancji przez proxy. Nie wymaga prawdziwych kont ani testów live.

Test zdarzeń Claude używa bariery HTTP w fake CLI: najpierw potwierdza wejście
do tury, a jej odpowiedź zwalnia dopiero po odebraniu snapshotu WatchThread.
Budżet obserwacji nie obejmuje kolejki startowej CLI; asercje limitu, wyniku tury
i trwałego notice pozostają takie same.

## Testy statusu konta

Testy adapterów używają fake CLI, bez prawdziwych kont. Obejmują odpowiedzi
Claude/Codex, brak loginu, niepoprawny format, timeout,
single-flight/cache/refresh, filtrowanie sekretów oraz to, że Grok nie
uruchamia żadnego procesu i nie zwraca komunikatu. Test gRPC używa prawdziwego
WorkerHost oraz PostgreSQL: odczyty bez spawn, zbieżne odświeżenia,
wymuszony odczyt przy wstrzymanej wcześniejszej odpowiedzi z cache, zmiana
home instancji (katalog widoczny tylko dla własnego shadow home), brak
trwałego journala, proxy bez klucza i odmowa odczytu obcego workera.
Obejmuje też login Claude bez pliku (pęk kluczy), z plikiem, wylogowanie,
starszy kształt JSON oraz turę SDK z izolowanym katalogiem i magazynem loginu urządzenia.
`provider-sign-in-expired.test.ts` uruchamia fake Codex app-server, którego
tura kończy się `unauthorized`: konto przechodzi w `expired` w
`ListProviderInstances` i overview, Refresh tego nie ukrywa, a logowanie z
aplikacji (device code do domu CLI urządzenia) albo udana tura je czyści.
Ten sam test sprawdza: odrzucenie czekające na odczyt konta nie nadpisuje późniejszej
udanej tury, równoczesne starty logowania dają jedno `login_id` z wynikiem w raporcie konta,
a worker platformowy odmawia logowania. `config-sync-workers.test.ts` sprawdza, że połączony
komputer nie uruchomi logowania na workerze innego komputera.
