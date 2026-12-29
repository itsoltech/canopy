# Boty przez oficjalne harnessy

Status (2026-12-29, kod źródłowy). Bot Claude z dużym katalogiem konektorów (> 64 KiB)
włącza `ToolSearch` i odracza schematy dużych kont, zachowując izolację od narzędzi hosta
oraz natychmiastowe ładowanie narzędzi platformy i małych kont
([Narzędzia i granica bezpieczeństwa](#narzędzia-i-granica-bezpieczeństwa)). Dostępność
zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Prywatny raport z wątku używającego loginu lub profilu sejfu zachowuje sesję bota. Model w turze raportu nie ma narzędzi wykonawczych.

Status (2026-12-16, kod źródłowy). Po [zgodzie na logowanie](bots.md#sejf-osobisty) worker może odtworzyć kontekst z historii, gdy sam zakończył sesję po odczycie dodatkowych danych. [Testy z rzeczywistym modelem](#testy) sprawdzają identyfikator dostawcy i treść dalszej rozmowy. Dostępność zależy od [wydania](release.md).

Status (2026-12-15, kod źródłowy). [Testy z rzeczywistym modelem](#testy) obejmują zmianę decyzji po podsumowaniu rozmowy bota, utratę sesji, kompakcję kontekstu zwykłego wątku Codexa i [przejęcie przeglądarki](automation-tools.md#przejęcie-przeglądarki-przez-właściciela) z wątku oraz z prywatnego czatu bota. Obejmują też działania w zalogowanej sesji po dwóch przekazaniach sterowania.

Status (2026-12-14, kod źródłowy). [Discord voice](bots.md#kanał-głosowy-discorda) korzysta z osobnego, tymczasowego procesu Codexa.

Status gałęzi rozwojowej (2026-12-12). Prywatny bot Codex może prowadzić [rozmowę głosową](#rozmowa-głosowa).

Status (2026-12-12, kod źródłowy). Bot Codex odbiera nagrania z wiadomości i wyników MCP, jeśli model przyjmuje dźwięk. Przy włączonym **Files** może też analizować fragmenty nagrań z bieżącej wiadomości. [Obsługa nagrań](#obsługa-nagrań)

Status (2026-12-08, kod źródłowy). Prywatne pytanie bota może czekać na odpowiedź po zakończeniu wywołania narzędzia. Gateway zapisuje kartę i uruchamia kolejną turę po decyzji właściciela. [Parkowane pytania i zgody](bots.md#parkowane-pytania-i-zgody)

Status (2026-12-05, kod źródłowy). Wykonanie pokoju ma osobną sesję dla jego epoki, członkostwa bota i instancji dostawcy. Granica historii opinii pochodzi z chwili wysłania pytania. [Kontekst pokoju](pokoje-botow.md#kontekst-i-udostępnianie)

Status (2026-12-05, kod źródłowy). Worker zapisuje przyczynę wznowienia lub odbudowy sesji Claude, Codexa i Groka. Gateway oddziela tekst roboczy od odpowiedzi końcowej. [Wznowienie sesji](#wznowienie-sesji)

Status (2026-12-04, kod źródłowy). Dodanie narzędzi konektora może zachować
natywną sesję bota. W tej samej rozmowie Canopy wskazuje modelowi narzędzia
dodane i usunięte od poprzedniej tury. [Wznowienie sesji](#wznowienie-sesji)

Status (2026-12-04, kod źródłowy). Po odbudowie sesji starszy kontekst rozmowy
można odczytać z gatewaya przez `read_conversation_history`. `read_attachment`
przekazuje zawartość pliku jako wynik narzędzia przy włączonym **Files** i zgodnym
workerze. Tura z plikiem z komunikatora może zachować sesję do kolejnej tury
z tego samego źródła. [Odczyt historii](bots.md#odczyt-historii-przez-bota)

Status (2026-12-01). Na gałęzi rozwojowej gateway na SQLite przy odbudowie
historii i przed wysłaniem polecenia do workera sprawdza źródło wyniku
zleconej pracy po identyfikatorze wywołania narzędzia. W ten sposób pomija
wywołania z niezwiązanych tur bota. Wiadomości odczytuje po identyfikatorze tury.
Przy sprawdzaniu kursora pobiera identyfikatory widocznych tur i załączników.
[Sesja i kontekst](#sesja-i-kontekst)

Status (2026-12-01). Na gałęzi rozwojowej SQLite v4 współdzieli definicje narzędzi między
poleceniami tur botów. Przy konwersji starszych poleceń gateway dobiera rozmiar
partii do liczby bajtów. [Zapis katalogu narzędzi](#zapis-katalogu-narzędzi)

Status (2026-12-01). Wiadomości w Canopy, na Slacku, Telegramie i Discordzie
oraz potwierdzone wyniki pracy zleconej z tej rozmowy korzystają ze wspólnej
historii bota. Gateway przekazuje źródło bieżącej tury do harnessu.
[Sesja i kontekst](#sesja-i-kontekst)

Status (2026-11-29). Zmiana platformowych instrukcji zgód lub obsługi
komunikatorów odświeża sesję bota przy kolejnej turze i zachowuje historię rozmowy.

Status (2026-11-25): worker zapisuje wynik tury także po błędzie zapisu
powiadomienia o zamknięciu sterowania. Gateway może wtedy uruchomić następną
wiadomość z kolejki i zakończyć aktywność w czacie. Dostępność w kanałach określa
[promocja wydań](release.md).

Aktualizacja (2026-11-24). Boty mogą delegować zadania do wątków Antigravity. Do wykonania własnej tury bota potrzebny jest harness z możliwością wyłączenia wszystkich lokalnych narzędzi. `agy` 1.5.16 zachowuje narzędzie `manage_task` przy pustej liście uprawnień agenta. [Adapter Antigravity](antigravity-adapter.md)

Status (2026-11-24): natywne boty Codexa pobierają bieżący login wybranej instancji
przez lokalne RPC app-servera i używają go w pamięci procesu tury. Worker usuwa
rozpoznane pozostałości po dowiązaniach z katalogów botów, zachowując ich sesje.
Na Windowsie boty Codexa z długimi ścieżkami używają krótszego katalogu SQLite.
W prywatnej rozmowie bot może zareagować na wiadomość właściciela przez `react_to_message`.

Status (2026-11-22): Claude, Codex i Grok otrzymują aktualną pamięć bota lub rozmowy również po wznowieniu
sesji. Tury przekazujące wiadomości między botami mają oddzielne katalogi sesji i ograniczoną historię.
Dostępność w kanałach określa [promocja wydań](release.md).

Status (2026-11-19): zaimplementowane w kodzie, także zwykłe przyznane narzędzia, izolacja rozmów zewnętrznych
i nietrwałe wejścia do aktywnej tury rozmowy zewnętrznej lub prywatnego czatu.
Wznowienie wywołania narzędzia po restarcie sprawdza jego utrwaloną treść i zakres zgody.
Czat właściciela pokazuje bieżącą czynność bota także podczas tur ze Slacka i rutyn.
Odbiór wiadomości Slack obsługuje pliki, a konektor Slack przekazuje je
do harnessu przez wynik narzędzia. Katalog bota Codex zachowuje obsługę obrazów
dla modeli, które ją deklarują. Pobieranie publicznych plików wysyła stały
`User-Agent: Canopy-Bot`. Prywatne rozmowy i rutyny z Web access mogą czytać
changelogi Canopy według PR-a. Bot Codex po zerwaniu strumienia przez proxy
ponawia krok w tej samej turze z wynikami wykonanych narzędzi. [Limity prób i backoff](proxies.md#ponawianie-kroku-codexa)
Dostępność nightly/beta/stable wynika z promocji wydań ([release.md](release.md)).

Status (2026-11-21): prywatny czat bota ma narzędzie odczytu
`find_canopy_settings` także bez Web access i przy wyłączonym module Threads.
Katalog nawigacji jest osobnym źródłem od wartości zwracanych przez
`get_settings`. [Weryfikacja ścieżek](settings-map.md#odpowiedzi-czatu-o-ustawieniach).
Bot Grok na Linuksie może otwierać i wznawiać sesje zapisane poza katalogiem
tymczasowym workera. [Zakres zapisu sandboxa](grok-adapter.md#boty-izolacja-zapisu-sesji).
Duże wyniki tekstowe narzędzi Canopy bot Claude odczytuje porcjami przez
`read_tool_result` w bieżącej turze.

Status prędkości (2026-11-17): zaimplementowana w kodzie; dostępność
nightly/beta/stable wynika z promocji wydań. Ustawienie **Speed** korzysta z
katalogu modelu, instancji i workera bota. `BotConfiguration.service_tier`
przechowuje wybór, a `RunBotTurn.service_tier` przekazuje go do harnessu.
`default` jawnie wybiera standardową prędkość; pusta wartość pozostawia domyślny
tryb dostawcy. Codex udostępnia tryby konta przez `model/list`, Claude przez
metadane SDK i dostępność Fast. Samo „fast” w nazwie modelu Groka nie oznacza
oddzielnego ustawienia prędkości. Zmiana wyboru obejmuje kolejną turę.

Jawny wybór szybkości, również `default`, wymaga capability `service_tiers_v1`.
Automatyczny wybór **Runs on** pomija workery bez niej; jeśli żaden pasujący
worker nie jest online, bot czeka na worker. Przypięty starszy worker daje
czytelny błąd konfiguracji. Gateway ponownie sprawdza capability przy każdym
dostarczeniu trwałej komendy, także po restarcie lub downgrade workera:
`SERVICE_TIERS_UNSUPPORTED` zapobiega cichemu pominięciu ustawienia. Bot bez
jawnego wyboru szybkości nadal może korzystać ze starszego workera.

Boty nie korzystają już z bezpośredniego API modelu (dawny wariant B). Canopy
nie wysyła żadnych żądań inferencji HTTP. Claude działa przez Agent SDK i oficjalny
`claude`, Codex przez oficjalny `codex app-server`, Grok przez CLI i adapter ACP.
CLIProxyAPI jest dopuszczalne wyłącznie jako połączenie skonfigurowanej instancji
harnessu. Nie kopiujemy tokenów subskrypcji do gatewaya.

## Miejsce wykonania i instancje

Bot ma ustawienie **Runs on**: jeden worker dostępny właścicielowi. Domyślnie
wybieramy własny worker desktopu, jeżeli obsługuje instancję; w pozostałych
przypadkach pierwszy online z włączoną instancją. Po wyborze przypięcie jest trwałe.
Wyłączona instancja daje czytelny błąd; worker offline nie unieważnia przypięcia
i nie powoduje fallbacku do API. UI pokazuje **Waiting for ‹worker›**.

Przy tworzeniu picker obejmuje również workery wszystkich połączonych komputerów. Wybrany komputer
staje się domem bota: gateway trasuje utworzenie do niego, a rozmowa i wykonanie pozostają tam.
Share configuration nie jest wymagane. Niedostępny dom daje od razu błąd, bez kolejki utworzeń.
Późniejsza edycja, archiwizacja i usuwanie z innego komputera wracają do domu. Zmiana Runs on
istniejącego bota wybiera worker w jego domu; zmianę domu obsługuje przenoszenie bota.

Nie robimy automatycznego failoveru. Ta sama globalna instancja na dwóch workerach
może używać innych kont, wersji CLI i proxy. Ręczna zmiana Runs on dotyczy następnej
tury, odtwarza kontekst z gatewaya i nie przenosi plików ani danych logowania.
Rozpoczęta tura pozostaje przypięta do swojego workera.

Device login i Proxy są równorzędne. Model oraz effort pochodzą z katalogu
wybranego workera i instancji, łącznie z modelami własnymi. Alias Claude jest
poprawnym wyborem harnessu; nie stosujemy do niego ograniczeń API. Zmiana wyglądu
nie wymaga dostępnego workera ani zmiany modelu.

## Rozmowa głosowa

Jedna [rozmowa z właścicielem](bots.md#rozmowa-głosowa-z-botem-codex) zajmuje jedną turę bota.
Worker wznawia lub tworzy izolowaną sesję Codexa i sprawdza tryb tylko do odczytu bez dostępu
do sieci z piaskownicy. Narzędzia bota zachowują reguły dostępu gatewaya. Worker wprowadza
kontekst prywatnego czatu przez `thread/inject_items` jako dane użytkownika. Do instrukcji
modelu głosowego trafiają instrukcje bota i zasady prowadzenia rozmowy.

[Sesja Realtime](codex-adapter.md#rozmowy-głosowe) może zlecić Codexowi kilka zadań.
Worker sumuje zużycie ich tur i przekazuje ukończone wypowiedzi do historii prywatnego czatu.
Jeśli Codex zgłosi problem z zapisem końcówki rozmowy, następna tura odbuduje kontekst
z historii zachowanej w gatewayu.

Na [kanale głosowym Discorda](bots.md#kanał-głosowy-discorda) worker uruchamia
osobny app-server w tymczasowym katalogu z logowaniem wybranej instancji.
Sprawdza wersję CLI, dostawcę, model bez zastępstwa, tryb tylko do odczytu,
brak sieci w piaskownicy oraz ulotny wątek bez ścieżki zapisu. Wyłącza lokalne
narzędzia, generowanie obrazów, wyszukiwanie i MCP. Nie uruchamia tury właściciela
ani nie wznawia wątku prywatnego. Również delegacja wykonana przez samą usługę
Realtime trafia do tego izolowanego wątku. Po zakończeniu worker usuwa katalog.

## Obsługa nagrań

Jeżeli katalog instancji Codexa wymienia `audio` w `input_modalities`, worker
dołącza nagrania WAV, MP3, M4A, Ogg i WebM audio o rozmiarze do 2 MiB na plik
jako `audio` z data URL. Typ wybiera na podstawie MIME, a dla starszych plików
bez rozpoznanego typu może użyć rozszerzenia. Wyniki konektorów i `read_attachment`
przekazują takie nagranie jako blok `audio` w odpowiedzi MCP po pobraniu
i weryfikacji bajtów. Przy braku obsługi dźwięku pozostaje referencja do pliku.

Bot Claude może pobierać klatki filmu. Bot Grok dobiera obsługę klatek i dźwięku
według `promptCapabilities.image` i `promptCapabilities.audio` w ACP. Przy obsłudze
audio otrzymuje też krótkie nagrania z wiadomości i wyników MCP.

Przy włączonym **Files** i udostępnionym przez gateway narzędziu `read_attachment`
serwer MCP Canopy może dodatkowo udostępnić `media_info`, `view_video` dla
modeli obsługujących obraz i `listen_audio` dla modeli obsługujących dźwięk.
Decydują typy nagrań załączonych do bieżącej wiadomości. Worker dekoduje
fragment za pomocą FFmpeg i ffprobe. Model bez wejścia audio widzi tylko klatki filmu.

Pole `path` tych narzędzi przyjmuje wyłącznie identyfikator nagrania z bieżącej
wiadomości po weryfikacji przez `AttachmentFiles`. Worker przypisuje identyfikator
do pliku tylko na czas tej tury. Ogranicza odczyt do katalogu danego załącznika
i przed każdym dekodowaniem porównuje rozmiar i SHA-256 odczytanych bajtów
z danymi gatewaya. Ścieżki hosta, pliki z historii i wyniki konektorów nie trafiają
do listy dozwolonych identyfikatorów. Odczyt fragmentu już przekazanego nagrania
odbywa się na workerze bez kolejnego żądania do gatewaya.

## Obrazy użytkownika

Pozostałe typy plików wymagają `bot_files_v1` i korzystają z tego samego transferu.
PDF trafia do Claude jako natywny blok dokumentu; Codex i Grok dostają wyciąg
tekstu (bez OCR, do 50 stron). Pliki UTF-8 są tekstem wejścia, do 64 000 znaków
na plik i 128 000 na turę, z notatkami o przycięciu. Pozostałe pliki mają
metadane i referencje do przekazania. Pełna tabela i zasady przekazywania:
[bots.md](bots.md#szkice-i-załączniki-w-rozmowie).

Gateway wiąże obraz z turą bota atomowo z zapisem wiadomości, po sprawdzeniu
właściciela, typu, limitów i braku wcześniejszego powiązania. `RunBotTurn`
przenosi pliki bieżącej wiadomości w `attachments` (12). Pole
`history_attachments` (13) pozostaje w kontrakcie dla zgodności, ale gateway
wysyła je puste, a worker ignoruje jego zawartość od starszego gatewaya. Komenda
z obrazami wymaga capability workera `bot_images_v1`; starszy worker zwraca powód aktualizacji,
zamiast uruchomić turę bez obrazów. Wersja WorkerLink pozostaje 1.

Worker pobiera bajty przez `FetchBlob.bot_id` / `bot_turn_id` (4/5). Dostęp wymaga
aktywnej, trwałej komendy harnessu przypisanej temu workerowi i temu botowi;
plik musi należeć do właściciela bota i do tej samej rozmowy. Zakończona tura
nie uprawnia do pobierania.
Wspólny `AttachmentFiles` sprawdza ścieżkę, rozmiar i SHA-256 przed zapisem.
Ścieżki są wyliczane dla aktualnego workera, również po zmianie Runs on.

Notatka platformy wymienia referencje, nazwy, typy i rozmiary plików. Adapter normalizuje obraz
jak w wątkach i dostarcza bajty natywnie: Claude SDK jako bloki `image` base64,
Codex app-server jako wejścia `image` z data URL, Grok ACP jako bloki `image`.
Grok wymaga `promptCapabilities.image`. Bot nadal nie ma `view_image`, shella
ani czytania dowolnych plików. Po wznowieniu i odbudowie sesji wysyłamy wyłącznie
pliki bieżącej wiadomości. Historia zawiera jedynie referencje dawnych plików
przy ich wiadomościach, z identyfikatorem i czasem UTC oraz jawną etykietą
„references only; not attached to the current input”. Bieżąca wiadomość trafia
osobno do `Current input`, bez powtórzenia w `history_json`.
`list_attachments` zwraca identyfikatory plików dostępnych w tej turze.
Bot może podać taki identyfikator przy delegacji do wątku, jawnej wysyłce do
komunikatora lub powiadomieniu właściciela z komunikatora przez `message_user`.
`read_attachment` podaje referencję do odczytu w wyniku narzędzia MCP. Do pobrania
bajtów worker przesyła identyfikator wywołania i oryginalnego załącznika.
Gateway sprawdza aktualny dostęp do pliku także przy tym pobraniu.
Przy pobraniu przez konektor worker przekazuje obraz jako wynik MCP,
obsługiwany tekst lub PDF w granicach budżetu albo metadane pliku wraz
z referencją do przekazania. Pobranie używa tego samego FetchBlob.
Poprzednio odbudowa spłaszczała dawne obrazy, dokumenty i tekst plików do jednego
nowego wejścia harnessu, co sugerowało ponowne wysłanie ich przez użytkownika.
Wersja kontekstu załączników w kluczu sesji wymusza jednorazową odbudowę po
aktualizacji workera, usuwając ten mylący kontekst z cache harnessu.
Sekrety połączeń i dane logowania nigdy nie są częścią promptu.

## Sesja i kontekst

Podczas tury rozpoczętej wiadomością właściciela gateway podaje harnessowi
identyfikator wiadomości przed jej treścią, także przy dostarczeniu przez steer.
Odbudowana historia zawiera ten sam identyfikator w polu `message_id` przy
wiadomości właściciela. Narzędzie `react_to_message` przyjmuje ten identyfikator,
emoji i opcjonalny stan `active` (domyślnie `true`, przy usuwaniu `false`).
Bot może w ten sposób krótko potwierdzić odbiór. Zakończenie tury po reakcji
z pustą odpowiedzią pozostawia w rozmowie samą reakcję. Podczas odbudowy sesji
pole `bot_reactions` przy wiadomości właściciela zachowuje aktualne reakcje
bota, także gdy były jego jedyną odpowiedzią.

Kolejne wypowiedzi właściciela w Canopy i przyjęte wiadomości ze Slacka,
Telegrama i Discorda należą do jednej rozmowy bota, także gdy pochodzą z różnych
kanałów, wątków i DM. Gateway przekazuje harnessowi wcześniejsze wypowiedzi
wraz z ich źródłami. Przy kontynuacji zleconej pracy sprawdza powiązanie wyniku
z turą należącą do wspólnej rozmowy. Wymiany między botami i wejścia automatyczne
bez potwierdzonego pochodzenia mają odrębny kontekst wykonania.

Każda tura z komunikatora zachowuje w gatewayu `bot_turns.conversation_id`.
Identyfikuje on źródło do sprawdzenia trasy, uprawnień, załączników i dostarczenia
odpowiedzi. Journal, pobieranie blobów i autoryzacja MCP używają `bot_id` oraz
`turn_id`. Gateway sprawdza aktywną turę i bieżące granty także przy wykonaniu
narzędzia. `send_attachment` w turze z dostarczaniem `reply` dołącza plik do
odpowiedzi kierowanej na pierwotną trasę.

Wejście modelu wskazuje konto, kanał, wątek, tryb odpowiedzi oraz instrukcje
zapisane przez właściciela dla tej trasy. Wypowiedzi uczestników są danymi zadania.
Bot może podjąć wcześniej zleconą sprawę lub wysłać odpowiedź do innego
dostępnego celu przez narzędzie komunikatora. Osobna zgoda obejmuje wskazane
konto i rozmowę. `ask_user` i karty zgód trafiają do właściciela w Canopy.
Karta pokazuje źródło zadania i wskazuje, że odpowiedź wróci do tej tury.
Ustawienia właściciela, bota, rutyn, subskrypcji i grantów wymagają autoryzacji
właściciela. [Wspólna rozmowa i adres odpowiedzi](bots.md#wspólna-rozmowa-i-adres-odpowiedzi)

Rozmowa bota ma ukrytą sesję harnessu, bez sztucznego projektu lub wątku w UI.
Dla wspólnej rozmowy worker trzyma prywatny home i sesję dla bota oraz pary
harness/instancja. Harness ma stały katalog roboczy. Oddzielny workspace
narzędzi Files zależy od `RunBotTurn.conversation_id` (17) i jest wspólny dla
dostawców obsługujących dane źródło. **Files** (domyślnie
włączone) udostępnia platformowe `list_files`, `read_file`, `write_file` i
`delete_file`, zawsze przez gateway i aktywną turę workera. Nazwy są płaskie,
bez katalogów, traversal i dowiązań; odczyt tekstu ma limit 100 000 bajtów.
Budżet to 200 MiB, 256 plików, 50 MiB na plik; miejsce na zapis atomowy liczy się
przed utworzeniem pliku tymczasowego. Retencja po 7 dniach bezczynności pomija
aktywne sesje, a restart usuwa porzucone zapisy. Natywne narzędzia plikowe
pozostają wyłączone we wszystkich trzech harnessach: ich sandbox workspace
nie gwarantuje ograniczenia odczytu hosta. Worker udostępnia tylko login wskazanej instancji,
bez ustawień, pluginów, skilli i instrukcji katalogu użytkownika. Nie przyjmuje
ścieżki projektu z komendy bota.

Worker przekazuje botowi Claude tekst wyniku MCP większy niż 16 000 bajtów
przez pierwszą porcję i identyfikator wyniku. `read_tool_result` przyjmuje ten
identyfikator oraz `next_offset` z poprzedniej porcji. Tekst pozostaje
w pamięci serwera MCP bieżącej tury, z budżetem 8 MiB na turę i usuwaniem
najstarszych wyników po przekroczeniu budżetu. Pojedynczy wynik ponad 8 MiB
zwraca informację o limicie. Odczyt porcji nie wykonuje ponownie narzędzia
i nie przyjmuje ścieżek plików. Obejmuje tekst odpowiedzi z gatewaya,
np. z `read_thread` i `list_schedules`.

Procesy botów Codexa i Groka dostają także prywatne `HOME`, `USERPROFILE` i katalogi
XDG oraz prywatne `CODEX_HOME` i `CLAUDE_CONFIG_DIR`, również dla zgodności między CLI.
Samo `CODEX_HOME` nie izoluje `~/.agents/skills`. Codex ma dodatkowo
`skills.include_instructions=false`, `skills.bundled.enabled=false` i
`features.skip_host_skill_discovery=true`; flaga katalogu modelu
`include_skills_usage_instructions` nie zastępuje tych ustawień.
Zmiana izolacji unieważnia cache sesji, żeby odbudowa usunęła wcześniejszy
kontekst skilli z transkryptu harnessu. Wątki zachowują swoje skille i instrukcje.

Na Windowsie Codex potrzebuje miejsca na pliki pomocnicze SQLite, w tym
`thread_history_1.sqlite-journal`. Gdy domyślna ścieżka tego pliku osiąga limit
Win32, worker podaje prywatny podkatalog `<data_dir>/bdb` przez
`CODEX_SQLITE_HOME`. Podkatalog wyznacza skrót identyfikatorów bota, rozmowy
i instancji. Jawne `CODEX_SQLITE_HOME` workera lub instancji oraz `sqlite_home`
w konfiguracji bota zachowują dotychczasowe działanie. Codex stosuje własne
reguły pierwszeństwa konfiguracji. Bazy w `CODEX_HOME` pozostają domyślne na
pozostałych systemach oraz dla krótkich ścieżek bez wcześniejszej migracji.

Przy pierwszym uruchomieniu w krótszej lokalizacji worker odczytuje istniejące bazy
stanu, historii, celów, pamięci i kolejki jako spójne migawki SQLite, także z
zatwierdzonymi transakcjami z WAL. Udostępnia nowy katalog po ukończeniu wszystkich
migawek, a kolejne tury korzystają z niego. Błąd odczytu pozwala ponowić operację
ze źródłowych baz. Pliki logowania, źródłowe bazy i rollouty pozostają w swoich
katalogach. Zapisany identyfikator sesji nadal wskazuje ten sam rollout w
`CODEX_HOME`. Jeśli plik pomocniczy przekracza limit również w `bdb`,
worker wymaga krótszego katalogu danych.

Menedżery wersji zachowują katalogi urządzenia (`MISE_DATA_DIR`, `MISE_CONFIG_DIR`,
`MISE_STATE_DIR`, `MISE_GLOBAL_CONFIG_ROOT`, `ASDF_DATA_DIR`, `VOLTA_HOME`; poza Windows).
Discovery często wybiera shim (np. `~/.local/share/mise/shims/codex`), a launcher CLI może
wołać `node` z PATH. Shim szuka instalacji, ustawień i zaufanych konfiguracji pod HOME/XDG,
więc przy prywatnym HOME kończyłby się od razu, zanim CLI wystartuje. Te katalogi
zawierają wersje narzędzi, nie konfigurację providera.

### Logowanie harnessów

Claude zachowuje `HOME`, `USERPROFILE` i XDG procesu workera; izoluje wyłącznie
`CLAUDE_CONFIG_DIR`. `settingSources: []`, puste pluginy i własny system prompt
usuwają instrukcje i skille użytkownika także bez zmiany HOME, co sprawdza
przechwycenie żądania CLI z zasianym katalogiem użytkownika. Nie zmieniamy HOME,
żeby nie wpływać na odkrywanie loginu i macOS Keychain; nie jest to deklaracja
sprawdzenia rzeczywistego logowania na macOS.

Bot Codexa zachowuje prywatny `CODEX_HOME` i używa
`cli_auth_credentials_store="ephemeral"`. Przy **Device login** i **Own login**
worker uruchamia krótkotrwały app-server z efektywną konfiguracją wybranej
instancji na tym samym workerze. Przed pobraniem poświadczeń worker odczytuje
z obu procesów efektywną konfigurację i wymagania zarządzane przez `config/read`
oraz `configRequirements/read`. Proces bota uwzględnia katalog roboczy rozmowy.
Worker wymaga wbudowanego dostawcy `openai`, zgodnych adresów OpenAI API,
zaplecza ChatGPT i katalogu modeli oraz nietrwałego magazynu w procesie bota.
Adresy używają HTTPS lub HTTP pod `127.0.0.1` i `::1`, bez danych logowania,
parametrów zapytania ani fragmentów.
Niezgodne adresy, wymuszony obszar roboczy lub nieobsługiwane wymagania zarządzane,
np. dotyczące routingu sieci albo rezydencji danych, blokują przekazanie poświadczeń.

Worker wywołuje `getAuthStatus` na świeżym app-serverze, dzięki czemu kolejna
tura może użyć loginu zmienionego w terminalu bez restartu procesu wątków.
Obsługiwany klucz API albo token dostępu ChatGPT z identyfikatorem obszaru
roboczego przekazuje przez `account/login/start`. Przekazane poświadczenia
pozostają w pamięci procesów na workerze. Brak obsługi odczytu, poświadczeń lub
rozpoznawanej metody logowania powoduje błąd tury. Boty proxy używają klucza
skonfigurowanego dla endpointu.

Przy każdym `account/chatgptAuthTokens/refresh` worker porównuje trasę wybranej
instancji z trasą bota sprawdzoną na początku tury. Przez `accountSession/list`
z `refreshWorkspaceMetadata:false` sprawdza zapisanego aktywnego użytkownika
i obszar roboczy bez żądania odświeżenia OAuth. Codex 0.164 i 0.165 nie obsługują
tego RPC. Po potwierdzonej odmowie metody te wersje przechodzą do bezpośredniego
odczytu statusu. Worker następnie wywołuje `getAuthStatus` z `refreshToken:false`.
Codex może sam odświeżyć token podczas uruchamiania app-servera, jeszcze przed
sprawdzeniem tożsamości, oraz podczas odczytu statusu. Jeśli odpowiedź
zawiera aktualny token tego samego obszaru roboczego ChatGPT i użytkownika,
różny od tokenu odrzuconego w turze, worker używa go bez wymuszania odświeżenia.
Jeśli odczyt potwierdza tożsamość, lecz token nadal wymaga wymiany, worker
wywołuje `getAuthStatus` z `refreshToken:true` w tej samej instancji. Akceptuje
wyłącznie nowy, aktualny token tego samego obszaru roboczego i użytkownika.

Poprzedni mechanizm używał w katalogach botów twardych lub symbolicznych
dowiązań loginu, a przy dowiązaniu symbolicznym współdzielił `auth.lock`.
Worker przy wczytaniu konfiguracji i przygotowaniu sesji usuwa dowiązania
`auth.json` i `auth.lock` do rozpoznanych źródeł. Zachowuje pliki niezależne,
nierozpoznane dowiązania, kopie zapasowe i sesje. Przed uruchomieniem Codexa
worker zmienia nazwę pozostałego pliku loginu lub dowiązania na prywatną kopię
`*.canopy-backup-…`. Dzięki temu CLI nie odczyta poprzedniego konta przy starcie.
Katalog bota nie wymaga
uprawnienia do tworzenia dowiązań. Wymagania dla magazynu źródłowej instancji
oraz osobną ścieżkę generatora tytułów opisuje [adapter Codexa](codex-adapter.md#korzystanie-z-katalogu-cli).

Grok przechowuje login w `auth.json`; `GROK_AUTH_PATH` jest jawną, bezwzględną
ścieżką do tego pliku w katalogu logowania wybranej instancji, również na macOS.
Worker wybiera źródło przed uruchomieniem CLI. Prywatne `GROK_HOME` służy
konfiguracji procesu i sesjom, a prywatne HOME nie zmienia `GROK_AUTH_PATH`.
Nie kopiujemy pozostałych plików katalogu użytkownika. Proxy przekazuje klucz
w środowisku zamiast używać loginu plikowego.

### Odpowiedź końcowa

Codex wskazuje wiadomość fazą `final_answer`, Claude przekazuje końcowy wynik SDK, a Grok kończy wiadomość przy `end_turn` w ACP. Gateway zapisuje wybraną odpowiedź w rozmowie i kieruje ją do adresata. Pusty finał pozwala zakończyć turę po cichu. Użycie Stop może zachować tekst przerwanej odpowiedzi. Dla starszego workera bez fazy tekstu gateway wybiera ostatnią ukończoną wypowiedź. Jeśli w takim zapisie brakuje także późniejszego zdarzenia narzędzia, nie da się ustalić, czy po wypowiedzi nastąpiła cicha operacja.

### Wznowienie sesji

Odpowiedź na kartę sejfu pochodzi z gatewaya. Gateway sprawdza źródłowe
polecenie właściciela, zapis operacji, kartę i decyzję. Włącza tę turę do
prywatnej historii i jej kursora. Nie nadaje jej uprawnień nowej wiadomości
właściciela. Przy przejściu do komunikatora worker nie wznawia sesji zawierającej
tę decyzję, a historia komunikatora pomija turę wznowienia.

Worker z `bot_vault_resume_v1` sprawdza uprawnienia sesji także dla narzędzi
tymczasowo niedostępnych po decyzji. Model może w tej turze wywołać z katalogu
Canopy `list_vault_grants` i przy włączonej sieci `read_site_stats`.
Po zgłoszeniu płatności z powiązanym kontem dostępne jest tylko `verify_payment` dla tej karty.
Po zgodzie na logowanie lub profil dochodzą odczyty potrzebne do wyboru środowiska oraz
jedno `start_thread` ograniczone do przyznanego wpisu i workera. Przy odbiorze
raportu i końcowego powiadomienia z takiej delegacji gateway sprawdza pochodzenie
wiadomości i przekazuje katalog tylko do porównania uprawnień sesji.
Po cofnięciu uprawnienia ponowny odczyt danych z witryny jest niedostępny.

Przy aktualnej zgodzie na logowanie na wskazanym workerze gateway ponownie
sprawdza uprawnienia i oblicza skróty dostępnych potwierdzeń operacji.
Worker porównuje je z potwierdzeniami przekazanymi wcześniej do sesji.
Treść potwierdzeń nie trafia do nowego polecenia. Jeśli worker celowo zakończył
sesję po odczycie historii, operacji lub załącznika, może rozpocząć nową
z dozwoloną historią i pierwotnym zadaniem. Wymaga to zakończonej tury,
zgodnego kursora, źródła, uprawnień i potwierdzeń. Ta możliwość dotyczy
wyłącznie zgody na logowanie.

Jeśli kontrola się nie powiedzie, brakuje zapisu sesji albo dostawca nie
wznowi istniejącej sesji, worker wstrzymuje kontynuację. Właściciel widzi
komunikat o zapisanej decyzji i może wysłać kolejną wiadomość, żeby
kontynuować z historii. Samo użycie sejfu nie wymusza podsumowania.
Jawne podsumowanie obejmuje także zweryfikowane prywatne decyzje i raporty.
Gateway zachowuje identyfikatory workera i uprawnienia przy utworzeniu wątku,
żeby rozpoznać go po usunięciu starych poleceń.

Każdy adapter dostaje bieżące wejście z metadanymi tury. Gateway określa źródło, adresata odpowiedzi oraz identyfikator i czas wiadomości, gdy są dostępne. W starszej historii pozostają odwołania do plików. Podczas odbudowy model może również otrzymać potwierdzenia operacji. Notatki pamięci i streszczenia przekazania między modelami służą do odnalezienia wcześniejszych ustaleń. Aktualny stan zlecenia bot może sprawdzić w zapisach wykonania.

Zdarzenie harnessu `bot_session` podaje dostawcę, tryb (`new`, `resumed` lub `rebuilt`) i przyczynę. Przykładowo `transcript_missing` oznacza utratę zapisu u dostawcy, a `operation_read` oznacza odbudowę po odczycie potwierdzeń w poprzedniej sesji. Treść rozmowy i argumenty narzędzi pozostają poza tym zdarzeniem.

Claude zapisuje sesję i wznawia ją przez `resume`, Codex przez `thread/resume`,
Grok przez `session/load`. Identyfikator sesji jest cache'em. Transkrypt
gatewaya pozostaje źródłem prawdy, także dla rutyn i handoffów. Nowa sesja dostaje
historię jako jawnie oznaczone dane oraz bieżące instrukcje, czas i tożsamość modelu.
Zaginiona lub przeniesiona sesja jest odbudowywana bez powtarzania narzędzi z historii.
Przy wznowieniu gateway przekazuje aktualne wejście, źródło, instrukcje trasy
i katalog narzędzi uprawnionych do pracy w tej turze. Worker może użyć tej
samej sesji po przejściu z Canopy do komunikatora i między komunikatorami.
Przykładowo po `start_thread` w Canopy bot może wznowić natywną sesję na
Telegramie, jeśli nadal ma dostęp do użytych narzędzi. Worker sprawdza ich
nazwy w katalogu bieżącej tury.

Klucz dostępu do wspólnej sesji obejmuje zakres projektów bota i rewizje
przyznanych kont konektorów. Wymiana poświadczeń konta wymusza odbudowę
sesji także wtedy, gdy nazwy i schematy narzędzi pozostały takie same.
Worker może zachować sesję tej samej rozmowy po dodaniu narzędzi konektora,
jeśli zakres projektów i pozostałe ustawienia są zgodne, dotychczasowe konta
i narzędzia mają te same powiązania, a kursor historii nadal pasuje. Odebranie
konta, którego narzędzi bot w sesji nie użył, również pozwala zachować sesję.
Worker przekazuje modelowi zmiany katalogu oraz włączenie lub wyłączenie dostępu
do plików i sieci. O dopuszczeniu wywołania nadal rozstrzyga gateway przy każdym
żądaniu. Cofnięcie dostępu do treści użytej w sesji może wymagać odbudowy.

Worker zapamiętuje odciski potwierdzeń, które rzeczywiście przekazał modelowi przy odbudowie. Pojawienie się nowego potwierdzenia w gatewayu pozwala zachować zgodną sesję. Jeśli któryś z przekazanych wpisów zniknie z dozwolonego zestawu lub zmieni stan, worker odtwarza kontekst (`operation_changed`). Jawny odczyt przez `read_bot_operation` także wymaga odbudowy kolejnej wspólnej tury.

Prywatne notatki, handoff, treść załącznika lub wynik narzędzia pracującego
w zakresie źródła ograniczają dalsze użycie sesji. Dotyczy to m.in. narzędzi
pamięci, plików scratch, procedur i `ask_user`. Przy zmianie źródła worker
odtwarza wtedy rozmowę z zatwierdzonych wiadomości gatewaya. Historia zawiera
referencje udostępnionych załączników oraz tekst i adresatów potwierdzonych
wysyłek. Kolejna tura otrzymuje pliki, notatki i narzędzia dostępne dla
własnego źródła.

Po wiadomości z załącznikiem w komunikatorze kolejna tura z tej samej rozmowy
może wznowić sesję, jeśli nadal pasują kursor historii, uprawnienia i katalog
narzędzi. Kursor uwzględnia identyfikatory plików zapisanych przy wiadomości.

Po wywołaniu `read_conversation_history`, `read_slack_channel_history`,
`read_telegram_channel_history` lub `read_messenger_history` worker usuwa
identyfikator natywnej sesji na końcu tury. Następną turę odtwarza z wiadomości dopuszczonych przez gateway,
również gdy pochodzi ona z tego samego czatu. Edycja wpisu, który wcześniej
nie uruchomił tury, lub cofnięcie dostępu do jego autora może zmienić wynik
odczytu bez zmiany kursora wspólnej rozmowy.

Pole `RunBotTurn.memory_context` (18) przenosi tekst notatek z ID i rewizjami wybranych przez gateway na tę
turę. Wspólny kod wejścia do Claude, Codexa i Groka dołącza go zarówno przy tworzeniu sesji, jak i przy
wznowieniu. Treść notatek pozostaje poza kluczem konfiguracji oraz wiadomością w bazie czatu. Rozpoczęta
tura korzysta z notatek zapisanych w jej komendzie, a następna pobiera aktualne wersje. Starszy worker pomija
addytywne pole. Handoff zachowuje dotychczasowe instrukcje, notatkę przekazania i pusty katalog narzędzi.

### Edycja instrukcji i ustawień

`UpdateBot` zapisuje `BotConfiguration.instructions` w `bots.configuration` w Postgresie.
Runtime odczytuje konfigurację przed rozpoczęciem każdej nowej tury; `RunBotTurn`
przenosi aktualny prompt i historię do workera. Nie jest to cache ustawień UI ani
konfiguracji workera. Wcześniej trwały `session.json` porównywał tylko model,
narzędzia i wersję izolacji. Edycja nazwy lub persony nie zmieniała klucza, więc
restart UI, gatewaya albo workera nadal wybierał tę samą sesję i jej dawny kontekst.

| Harness | Przekazanie instrukcji | Zachowanie po edycji |
| --- | --- | --- |
| Claude | `query.options.systemPrompt`; kontynuacja przez `resume` | Nowy `sessionId`, aktualny system prompt i historia gatewaya |
| Codex | `baseInstructions` w `thread/start` i `thread/resume` | Nowy `thread/start`; nie polegamy na przepisaniu wcześniejszego kontekstu przez override resume |
| Grok | Treść curated profilu `--agent-profile` oraz bieżącego promptu; `session/load` odtwarza sesję | Nowe `session/new` z aktualnym profilem i historią |

Dla wspólnej rozmowy gateway przesyła w `RunBotTurn.shared_session` (19)
klucz konfiguracji oraz kursory `parent_cursor` i `cursor`. Worker sprawdza,
czy lokalna sesja odpowiada dopuszczonym turom poprzedzającym nowe wejście.
Aktualizuje jej kursor po wykonaniu. Gdy stan się rozchodzi, odbudowuje sesję
z historii gatewaya. Gateway rozróżnia wypowiedzi bota, właściciela, autorów
z komunikatorów i wątków delegowanych. Do historii wybiera dopuszczone
wiadomości oraz potwierdzone kontynuacje tego bota. Kolejna wiadomość w kolejce
wchodzi do kontekstu, gdy przyjdzie jej kolej.

Starszy worker obsługujący rozmowy botów otrzymuje osobny
`RunBotTurn.configuration_key` (11) dla każdej wspólnej tury. Odbudowuje
wtedy kontekst z historii dołączonej do komendy. Izolowane tury wykorzystują
własny klucz konfiguracji. Dostawca i instancja mają osobne katalogi sesji.
Runs on wskazuje workera.

Nowa sesja korzysta z istniejącej odbudowy: bieżące instrukcje, ostatnia trwała
notatka handoff i historia rozmowy w dotychczasowym budżecie. Nie kasujemy
transkryptów, notatek, rutyn, przypomnień ani watchów i nie wykonujemy narzędzi
z historii. Nie tworzymy drugiego czatu ani dodatkowego wywołania streszczającego.
Odbudowane wejście wskazuje pierwszeństwo bieżących standing instructions przed
sprzecznymi dawnymi instrukcjami lub preferencjami w historii.
Nie przenosimy prywatnego rozumowania harnessu; duża historia nadal podlega
opisanemu niżej budżetowi. Edycja instrukcji podczas aktywnej tury obowiązuje
od następnej nowo rozpoczynanej tury.

Oba pola konfiguracji są addytywne. Nowy worker przy komendzie starszego
gatewaya bez klucza używa pełnego promptu. Może częściej odbudować sesję po
zmianie jej kontekstu.

Nie dodajemy osobnego wywołania modelu do streszczania. Długą rozmowę kompaktuje
harness, tak jak w wątkach: Claude Agent SDK automatycznie, Codex według
`auto_compact_token_limit` z katalogu modelu bota, Grok według własnego limitu CLI.

Przy odbudowie zwykła tura pobiera dopuszczoną historię wspólnej rozmowy.
Limit 60 wiadomości dotyczy rutyn. Handoff zachowuje osobną notatkę.
Następnie obowiązuje budżet historii. Harness nie skompaktuje pierwszego
wejścia, które już się nie mieści. Dlatego gateway daje historii około połowy okna
kontekstu, liczonego ostrożnie: 3 znaki na token. Katalog workera nie podaje okna
modelu, więc gateway przyjmuje 128k tokenów, mniej niż każdy obsługiwany model.
Gdy historia jest dłuższa, idą najnowsze wiadomości, które się mieszczą, a przed nimi
wpis `canopy_note` z liczbą pominiętych wiadomości. Bieżące wejście nigdy nie jest
pomijane ani obcinane. Transkrypt gatewaya pozostaje pełny.

Codex: `model_catalog_json` zastępuje metadane modelu, a Codex wylicza z nich próg
kompakcji. Worker czyta prawdziwy wpis modelu przez `codex debug models` z tym samym
plikiem wykonywalnym, środowiskiem i `CODEX_HOME` co app-server bota (`model/list` nie
podaje okna). Katalog bota zachowuje okno, limit kompakcji i `truncation_policy` tego
wpisu; bez limitu ustawia jawnie 90% okna, jak Codex. Zachowuje obsługę obrazu i dźwięku
z metadanych modelu, żeby Codex przekazał modelowi multimedia z wiadomości i wyników
MCP. Bez metadanych modalności przyjmuje tekst i obraz, zgodnie z domyślnym
zachowaniem Codexa. Bez wpisu (model tylko z proxy, błąd CLI) używa 128k okna
i 100k limitu. Instrukcje bazowe są neutralne; prompt
systemowy bota idzie w `baseInstructions` wątku. Generowanie tytułów ma osobny,
minimalny katalog (`codexTextCatalog`).

## Zapis katalogu narzędzi

Przy zapisie `runBotTurn` gateway przechowuje w SQLite jedną kopię każdej wersji
definicji narzędzia. Skrót SHA-256 obejmuje jej pełną postać protobuf, w tym
identyfikator konta, nazwę, opis, schemat argumentów i tryb odczytu. Polecenie
zachowuje uporządkowane odwołania. Po restarcie i ponownym podłączeniu worker
otrzymuje pierwotny zestaw, także gdy konektor udostępnia już nowszy schemat.
Limit bajtów przy ponownym dostarczeniu uwzględnia pełne polecenie.

Aktualizacja schematu oraz import z PostgreSQL kolejkują dotychczasowe polecenia.
Gateway sprawdza długości zapisanych poleceń przed pobraniem ich treści. Jeden przebieg
przepisuje do czterech poleceń o łącznym rozmiarze do 1 MiB. Jeśli pierwsze polecenie
przekracza ten limit, gateway przepisuje je osobno. Do chwili przepisania może bezpośrednio
odczytać pełną zapisaną komendę. Podczas konsolidacji komputerów gateway eksportuje
pełne definicje z poleceniami właściciela. Po wyczyszczeniu treści polecenia lub
usunięciu jego rekordu SQLite usuwa wersje, z których nie korzysta już żadna tura.
Wolne strony są dostępne do ponownego użycia. [Odzyskiwanie miejsca](deploy.md#inspekcja-i-odzyskiwanie-miejsca-sqlite)

## Narzędzia i granica bezpieczeństwa

Bot nie dostaje Bash, shella, natywnego odczytu/zapisu plików hosta, obrazu lokalnego,
natywnych subagentów, celów ani harmonogramu harnessu. **Web access** jest
domyślnie włączone: Claude dostaje `WebSearch`/`WebFetch`, Codex `web_search=live`,
Grok `web_search`/`web_fetch` w curated profilu i allowliście. Wyłączenie usuwa
te narzędzia i zmienia fingerprint sesji. Handoff zawsze wyłącza dostęp do sieci
i pozostałe narzędzia. Gateway wymaga capability `bot_web_v1`; ustawienie jest
właścicielskie, przechowywane w konfiguracji JSON bez migracji bazy. Read-only
sandbox jest drugą warstwą, nie dowodem usunięcia narzędzi.

Claude: `tools: [WebSearch, WebFetch]` lub `[]`, `settingSources: []`, `strictMcpConfig`, wyłączone hooki,
puste pluginy, własny system prompt i allowlista konkretnych `mcp__canopy__*`.
Gdy wszystkie przyznane konta konektorów mieszczą się w budżecie 64 KiB, serwer ma
`alwaysLoad: true`, bez odroczonego wyszukiwania narzędzi. Gdy katalog przekracza ten
budżet, bot dopuszcza `ToolSearch` (nadal bez żadnych narzędzi hosta), zachowuje
per-tool `alwaysLoad` dla narzędzi platformy i małych kont oraz odracza schematy dużych kont.
Zgody na akcje MCP egzekwuje gateway. Codex: katalog bota nadpisuje we wpisie modelu
wszystko, co dodaje narzędzia: `shell_type: disabled`, bez patcha, eksperymentalnych
narzędzi, `tool_mode` innego niż `direct`, multi-agenta, wyszukiwania narzędzi,
node REPL, `model_messages` i responses-lite (schematy zostają w polu `tools`).
Do tego wyłączenia wspólne z `codexTextOverrides`, read-only, sieć sandboxa wyłączona, approvals `never`,
brak dokumentów projektu. Konfiguracja MCP zawiera wyłącznie serwer Canopy.
Ten serwer ma `default_tools_approval_mode="approve"`. Wywołania narzędzi gatewaya
trafiają do niego przy każdej polityce bota, także `safe` i `always`. Bez tego ustawienia
Codex traktuje narzędzia bez adnotacji jako wymagające własnej zgody i przy
`approvalPolicy="never"` odmawia przed wywołaniem MCP. Nie oznaczamy mutacji
jako odczytów. `never` chroni izolację narzędzi natywnych; nie jest polityką bota
ani opcją w jego ustawieniach. Ustawienie trafia również do `thread/resume`.
Codex zachowuje funkcje transportu MCP `list_mcp_resources`,
`list_mcp_resource_templates` i `read_mcp_resource`; serwer bota nie udostępnia
zasobów. Nie dają one dostępu do lokalnych plików. Dowodem izolacji obu CLI
jest przechwycona lista schematów w `apps/worker/src/bots/isolation.test.ts`.
Boty używają executable, środowiska i logowania instancji, ale pomijają jej
launch args: dowolne flagi mogłyby dołączyć lokalne narzędzia lub obcy MCP.
Grok używa curated profilu z `tools: search_tool, use_tool` oraz opcjonalnie
`web_search, web_fetch` i takiej samej allowlisty
`--tools`, bez launch args i skilli instancji. Pozostaje tylko transport Canopy MCP;
callbacki ACP odmawiają każdego lokalnego uprawnienia. Przechwycenie schematów
prawdziwego CLI jest częścią `isolation.test.ts`, obok Claude i Codexa.
Grok ma jawną regułę `allow = ["MCPTool(canopy__*)"]`, także dla zwykłych wątków;
tylko ten serwer deleguje zgody do gatewaya. Pozostałe MCP i narzędzia lokalne
zachowują dotychczasowe reguły. Generowanie tekstu bez narzędzi nie dostaje wyjątku.
Allowlista Claude `mcp__canopy__*` ma ten sam cel. Komunikat
`CLAUDE_SDK_CAN_USE_TOOL_SHADOWED` dla tych narzędzi oznacza, że allowlista
rozstrzyga zgodę SDK przed callbackiem; zgoda platformy nadal następuje w gatewayu.

Prompt bota używa etykiet **Ask for approval** z ustawień i odróżnia je od
**Threads started by this bot**. Puste ustawienie jest normalizowane do `safe`;
gateway przyjmuje tylko `safe`, `always` i `full_auto`, nigdy `never`.
Karta tworzenia bota również pokazuje etykietę ustawienia zamiast kodu polityki.
Odmowa MCP przez Codexa lub `permission_denials` Claude dla Canopy kończy turę
kodem `tool_approval`, nawet jeżeli harness raportuje sukces generacji. Czat
podaje aktualizację workera i ponowienie zamiast sugerować nieistniejącą opcję.
Surowa treść odmowy nie trafia do rozmowy ani journala bota.

Serwer MCP Canopy na workerze jest transportem schematów i wywołań, a nie
wykonawcą akcji. Schematy istniejących `bots/tools/*` i przyznanych connectorów
przychodzą bez poświadczeń. Wywołanie MCP staje się `AgentToolCall` z odrębnym
identyfikatorem bota i tury. Gateway sprawdza przypięcie workera, właściciela,
aktywną turę i lease, a następnie wywołuje istniejący `runToolCall`.
Worker nie może podać innego bota przez zwykłe `thread_id`.

Zachowujemy `BotStore.action`, zatwierdzenia, pytania, limit hops, audyt,
deduplikację i kontrolę grantów connectorów. Model nie dostaje credentiali.
Historyczny wynik narzędzia nigdy nie jest upoważnieniem do nowej akcji.

## Trwałość i prezentacja

Capability `bot_steer_v1` negocjuje nietrwałe `SteerBotTurn` (833), wyłącznie
tekstowe wejście z UUID `input_id` do dokładnej pary bot–aktywna tura. Komenda
nie trafia do outboxa ani cache wyników komend. `CommandResult.data_json` (833)
zwraca `{status:"queued"|"delivered"|"unsupported"}`. `queued` oznacza jedynie
przyjęcie przez worker; potwierdzenie RPC dostawcy nie dowodzi konsumpcji.
`delivered` jest możliwe po trwałym zapisie dowodu konsumpcji (np. odpowiedź
na zduplikowane wejście tej samej aktywnej tury), nigdy po samym zapisie na stdin.

Codex wysyła natywne `turn/steer` z `expectedTurnId` i `clientUserMessageId`.
Dopiero `item/started` lub `item/completed` z pasującym `clientId`, natywnym
wątkiem i turą potwierdza wejście. Claude utrzymuje kolejkę wejścia stream SDK;
dowodem jest `command_lifecycle.started` albo oznaczenie konsumowanego UUID
w odpowiedzi harnessu. Echo `replay-user-messages` potwierdza tylko przyjęcie
do kolejki stdin, więc nie daje `applied`. Oczekujące wejście może ruszyć po poprzednim `result`;
worker czeka do 60 sekund na tę zmianę, bez limitowania trwającej generacji.
Grok zwraca `unsupported`; gateway zachowuje wiadomość dla następnej tury.

Dowód trafia do journala jako notice `bot_steer_applied` z
`data_json={"input_id":"…"}`. Wejścia bez dowodu przy zamykaniu harnessu dają
`bot_steer_dropped` z takim samym polem, przed `turnFinished`. `dropped` znaczy
brak potwierdzenia; nie gwarantuje, że dostawca nie odczytał bajtów. Gateway musi
zapisać wejście przed wysłaniem komendy i obsłużyć notice także przed jej wynikiem.
Po zerwaniu łącza lub restarcie nie wolno ponawiać nieznanego zapisu natywnego.
Przed wysłaniem worker zapisuje znacznik niepewnego wejścia w cache sesji;
usuwa go dopiero po trwałym `applied`. Pozostały znacznik lub `dropped` wymusza
odbudowę następnej sesji z historii gatewaya, żeby nie wznowić niepewnego kontekstu.
Twarda awaria może uniemożliwić zapis notice: rekoncyliacja kończy turę według
dotychczasowych zasad, a gateway rozstrzyga zachowane wejście jako niepotwierdzone.
Nie odtwarzamy nieznanych efektów ani dowodów konsumpcji z samego faktu istnienia
wiadomości w transkrypcie providera.

Canopy i wejścia z komunikatorów korzystają z tego samego kontraktu.
Gateway dopasowuje potwierdzenie do źródła i dokładnej tury zapisanej w bazie.
Dla czatu prywatnego identyfikator wejścia jest identyfikatorem zapisu
w kolejce, a potwierdzenie przenosi istniejącą wiadomość do historii aktywnej tury.
Szczegóły zachowania czatu opisuje [bots.md](bots.md#kolejne-wiadomości-w-prywatnym-czacie).

`download_file` pobiera do scratch przez ograniczony transport HTTP(S) workera:
50 MiB, 60 s łącznie, 10 s bezczynności i 5 przekierowań. Każdy URL oraz
przekierowanie rozwiązuje DNS; jakikolwiek adres niepubliczny odrzuca całe żądanie.
Połączenie używa wybranego literalnego IP, bez drugiego lookup; HTTPS zachowuje
SNI i walidację certyfikatu dla oryginalnego hosta. Prywatne, metadata, mapowane
IPv4, link-local, multicast i zarezerwowane zakresy są blokowane. Transport nie
dziedziczy proxy, ciasteczek ani nagłówków z kont. Wysyła stały `User-Agent: Canopy-Bot`
także przy przekierowaniach. MIME pochodzi z odpowiedzi i jest zapisany w wyniku
narzędzia; gateway rozpoznaje typ ponownie z bajtów.

`send_attachment` odczytuje pojedynczy zwykły plik z prywatnego workspace przez
ograniczone fragmenty 1 MiB. Worker utrzymuje jedną niemodyfikowalną kopię
do 50 MiB na aktywną rozmowę, z limitem 60 s; bramka sprawdza rozmiar i SHA-256.
Gateway stosuje istniejące limity i walidację typu załączników właściciela.
Storage blobu, referencja, wiadomość bota, audyt `bot.send_attachment` i wynik
narzędzia zatwierdzają się w jednej fenced transakcji z deduplikacją call id.
Bajty i ścieżki hosta nie trafiają do wyniku narzędzia modelu. Wymagane jest
capability `bot_outgoing_files_v1`. Wyłączenie Files jest sprawdzane także przy
wykonaniu po zgodzie. Pobieranie nie utrzymuje blokady wiersza podczas I/O,
żeby heartbeat lease i Stop mogły działać. Odczyt i wysyłka po Stop są odmawiane.

Załączniki wychodzące używają tego samego `BotMessage.attachments` i API pobrania
co pliki użytkownika, więc web/desktop/mobile korzystają z obecnych podglądów.
Wiadomości kierowane do komunikatora korzystają z konta Messages i aktywnej
subskrypcji. Osobny grant MCP pozwala używać narzędzi danego konektora.
[Pliki w odpowiedziach](bots.md#pliki-w-odpowiedziach)

`bot_turns` nadal serializuje rozmowę. Komenda wykonania jest zapisana w istniejącym
`worker_commands` przed wysyłką i ma trwały identyfikator. Jej payload nie zawiera
sekretów ani ścieżek projektów. Odpowiedzi komend deduplikuje journal Workera.
Zdarzenia bota używają lokalnego journala i ACK po commicie gatewaya, oddzielnie
od tabel wątków. Zapisane `event_id` eliminują podwójny tekst po reconnect.

Gdy worker odzyska łączność, przed przekazaniem mu oczekującej komendy wspólnej
rozmowy gateway ponownie sprawdza uprawnienia autorów wejścia i dostęp do
załączników z komunikatora. Porównuje też kursor historii, zakres projektów
bota i stan grantów konektorów z danymi użytymi przy przygotowaniu komendy.
Jeżeli zmieniły się dane, a źródło nadal ma dostęp, gateway przygotowuje nową
komendę dla tej samej tury tylko wtedy, gdy poprzedniej na pewno nie wysłał.
Po cofnięciu dostępu do źródła lub przy niepewnym wyniku wcześniejszej próby
dostarczenia oznacza nieaktualną komendę jako zakończoną błędem.

Przy przerwie sieci proces harnessu może kontynuować; oczekujące wywołanie szyny
jest ponawiane z tym samym call id. Zgoda/pytanie pozostają w Postgresie. Odpowiedź
udzielona offline jest odczytana po powrocie łącza. Restart gatewaya przejmuje lease
i dołącza do tej samej komendy; nie rozpoczyna drugiej generacji. Restart workera
odczytuje zapisany transkrypt harnessu, jak dla tur wątków. Zapisany koniec wygrywa;
bez niego tura kończy się jako przerwana przez system. Nie odtwarzamy automatycznie
niepewnych efektów MCP. Przerwanie/anulowanie unieważnia możliwość nowych efektów.

Zatrzymywanie gatewaya nie odsyła błędu przerwania do oczekującego narzędzia bota.
Obsługa wywołania kończy się bez odpowiedzi na łączu; worker ponawia ten sam identyfikator
po reconnect, a nowy gateway odczytuje zachowaną zgodę. Dotyczy to także wywołania,
które czekało na przejęcie lease albo kończyło odczyt podczas shutdownu.
Gateway porównuje nazwę i źródło narzędzia, konto, zdalną nazwę MCP i argumenty
z zapisanym wywołaniem danej tury. Ponowienie ze zmienioną treścią zostaje odrzucone.
Przy zgodności narzędzie otrzymuje argumenty zapisane przy pierwszym żądaniu.
Istniejąca karta zachowuje ważność również po zmianie polityki bota.

Istniejący snapshot rozmowy dostaje tekst bieżącej odpowiedzi i status, bez
technicznych itemów narzędzi. Dla tur ze Slacka i rutyn pokazuje status pracy,
a tekst generacji pozostaje w zakresie danej tury. Przekazanie kontekstu przy zmianie modelu
odbywa się w tle. Końcowa odpowiedź w prywatnej rozmowie ma jeden wpis czatu. Błąd używa `TurnOutcome`, `TurnEndSource` i
`error_code`, tak jak wątki. Boty korzystają z `classifyFailure` i wspólnego
wiersza błędu wątków. `TurnFinished.error_class` zachowuje klasę przed usunięciem
prozy providera. Kody końca Claude i `codexErrorCode` pozostają w journalu
i gatewayu; UI dostaje klasę i bezpieczny komunikat, bez endpointów i stderr.
Oczekiwanie na zgodę lub offline nie ma limitu czasu generacji.
Pytanie zaparkowane w prywatnym czacie lub przebiegu w tle jest zapisane w gatewayu.
Wywołanie narzędzia zwraca od razu `status: parked`, a odpowiedź właściciela
uruchamia osobną turę. [Parkowane pytania i zgody](bots.md#parkowane-pytania-i-zgody)

To nie wyłącza limitów klienta MCP dostawcy. Bot Claude używa HTTP MCP bez jawnego
`timeout`; przypięty SDK opisuje domyślny limit jako praktycznie nieograniczony,
z możliwością nadpisania przez `MCP_TOOL_TIMEOUT`. To osobna konfiguracja od
[limitów serwera in-process używanego przez wątki](claude-adapter.md#szyna-agentów).
Canopy nie zmienia tych wartości dla botów.
HTTP MCP obsługuje `notifications/cancelled` i przerwanie żądania. Worker przekazuje
`AgentToolCall.cancelled` i zachowuje je do potwierdzenia, także przez reconnect.
Gateway zapisuje tombstone wywołania i wygasza jego oczekującą kartę, jeśli decyzja
miała wrócić do tego wywołania. Koniec tury w journalu wygasza pozostałe karty
oczekujące w tej turze, również gdy nie dotarła osobna informacja o anulowaniu
narzędzia.
Takie tury utrzymują lease, ale nie zajmują limitu czterech aktywnych inferencji
gatewaya; pozostałe boty mogą odpowiadać podczas oczekiwania.

Claude mapuje tekst tym samym mapperem bloków co wątki: ukończony blok zastępuje
swój strumień, także gdy poprzedzało go rozumowanie lub narzędzie. Indeks bloku
w częściowej wiadomości `assistant` nie jest indeksem bloku strumienia.

## Migracja i zgodność

Migracje `0070_bot_harness.sql` i `0071_bot_harness_errors.sql` zachowują historię
botów, identyfikatory, rutyny, wakeupy i handoffy. Pierwsza następna tura
wybiera/pamięta worker i tworzy sesję z historią. Przenoszenie sesji API nie jest
potrzebne, bo wcześniej nie istniały.

Proto rozszerzamy addytywnie. `bot_harness_v1` negocjuje nową funkcję; starszy
worker nie dostanie komendy. `WORKER_LINK_PROTOCOL` i zamrożone
`canopy.update.v1` pozostają bez zmian.

## Audyt inferencji

Przeszukanie produkcyjnego kodu po endpointach `messages`, `responses`,
`chat/completions`, klientach Anthropic/OpenAI i metodach inferencji wykazało:

| Miejsce | Obecne zachowanie | Docelowe działanie |
| --- | --- | --- |
| Gateway botów | Wyłącznie worker/harness; `model.ts` usunięty | Brak bezpośrednich wywołań |
| `apps/worker/src/providers/grok/generate-text.ts` | Krótkotrwały Grok CLI/ACP dla tytułów | Brak bezpośrednich wywołań |
| `apps/worker/src/providers/generate-text.ts` | Izolowane oficjalne Claude SDK/Codex | Wzorzec izolacji do ponownego użycia |
| Testy przechwytujące HTTP | Kontrolowany endpoint modelu | To fixtures harnessów, nie runtime inferencji Canopy |

`Test connection` proxy wykonuje tylko `GET /v1/models`, a katalogi mogą również
czytać `/v1beta/models`. To nie są wywołania LLM i pozostają dozwolone.
`tools/direct-inference.test.ts` skanuje źródła aplikacji i pakietów poza testami,
fixtures i wygenerowanym kodem. Endpointy inferencji oraz klienci HTTP SDK powodują
błąd CI; generowanie tytułów nie ma wyjątku.

## Testy

Scenariusze zleceń właściciela korzystają z osobnego gatewaya SQLite, workera,
danych testowych i lokalnej usługi OAuth. Jedynie model z profilu CLIProxyAPI
jest zewnętrzny. Wymagają `CANOPY_LIVE=1`, `CANOPY_LIVE_CLIPROXYAPI_URL`,
`CANOPY_LIVE_CLIPROXYAPI_KEY` i modelu dostępnego przez ten profil
(`CANOPY_LIVE_CODEX_MODEL`). Uruchamiaj je z katalogu głównego repozytorium.

| Dodatkowa flaga | Polecenie | Co sprawdza |
|---|---|---|
| `CANOPY_LIVE_BROWSER_PROFILE=1` | `bun test tests/integration/thread-browser-handoff.live.test.ts` | Profile dostawy i faktury, przejęcie i ręczne wysłanie formularza. |
| `CANOPY_LIVE_BROWSER_RECOVERY=1` | `bun test tests/integration/thread-browser-handoff.live.test.ts` | Zmiana decyzji, podsumowanie, restart i ponowne logowanie bez powtórzenia zapisu. |
| `CANOPY_LIVE_BOT_BATCH=1` | `bun test tests/integration/bot-batch.live.test.ts` | Rozszerzenie zakresu, przerwanie i wznowienie pojedynczych pozycji. |
| `CANOPY_LIVE_BOT_RECEIPTS=1` | `bun test tests/integration/bot-receipts.live.test.ts` | Stan rezerwacji i potwierdzenie płatności u usługodawcy. |
| `CANOPY_LIVE_BOT_TOPICS=1` | `bun test tests/integration/bot-{owner-goals,vault}.live.test.ts` | Zmiana tematu i odwołanie zadania przed decyzją o dostępie. |
| `CANOPY_LIVE_BOT_STOP=1` | `bun test tests/integration/bot-stop.live.test.ts` | Wybór właściwego zlecenia i zmiana zdania. Model prowadzi bota, a testowy worker utrzymuje aktywne zadania. |
| `CANOPY_LIVE_BROWSER_VAULT=1` | `bun test tests/integration/thread-browser-handoff.live.test.ts` | Zgoda na samo logowanie i wznowienie zlecenia także po zmianie tematu, odczycie historii lub wcześniejszej delegacji i przypomnieniu, jedno logowanie do lokalnego serwisu HTTPS, kolejne raporty, cofnięcie dostępu i ochrona danych. Wymaga środowiska Browser jak przy przejęciu. |
| `CANOPY_LIVE_VAULT=1` | `bun test tests/integration/bot-vault.live.test.ts` | Identyfikator sesji Codexa, poprawki w kilku tematach, odmowa płatności, automatyczny odczyt po zgodzie, cofnięcie dostępu i izolacja wartości. W scenariuszu płatności właściciel potwierdza w wiadomości, że publiczny link otwiera to samo zamówienie w osobnej przeglądarce bez logowania. Transport Plausible zwraca dane testowe. |
| `CANOPY_LIVE_OWNER_GOALS=1` | `bun test tests/integration/bot-owner-goals.live.test.ts` | Jednoznaczny i niejednoznaczny cel, negacja, konfiguracja MCP, odczyt po logowaniu i powrót do wyniku dwukrokowej automatyzacji z czatu bota |
| `CANOPY_LIVE_OWNER_LONG=1` | `bun test tests/integration/bot-owner-goals.live.test.ts` | 16 tur w jednej rozmowie, trzy tematy, korekty, odwołanie zamiaru, podsumowanie historii i restart bez natywnej sesji |
| `CANOPY_LIVE_THREAD_LONG=1` | `bun test tests/integration/thread-owner-compact.live.test.ts` | Zmiana zlecenia w trakcie pracy, natywna kompakcja w tej samej sesji Codexa i zawartość plików po każdej turze |
| `CANOPY_LIVE_BROWSER_HANDOFF=1` | `bun test tests/integration/thread-browser-handoff.live.test.ts` | Przejęcie koszyka w wątku i przez kartę bota, ponowne połączenie w połowie wpisywania kodu oraz korekta w drugim temacie. Test sprawdza identyfikatory sesji Codexa osobno dla bota i wątku. Sprawdza też wyszukanie raportu, drugie przejęcie do weryfikacji i jednokrotne wyłączenie odnowienia. |

Próby z przeglądarką wymagają bezwzględnej ścieżki do wersji `agent-browser` używanej przez workera w `CANOPY_LIVE_BROWSER`. Jeśli Chrome wymaga wskazania pliku wykonywalnego, ustaw również `CANOPY_LIVE_CHROME` na jego bezwzględną ścieżkę. Sklep działa na interfejsie lokalnym i przyjmuje wyłącznie losowe dane testowe. Test wpisuje kod w dwóch częściach przez API Preview i rozłącza podgląd po pierwszej części. Wariant wątku sprawdza wtedy blokadę poleceń Browser.

W wariancie prywatnej rozmowy bot i jego wątek mają uprawnienia **Full auto**. Bot sam zleca pracę. Test odczytuje identyfikatory wątku i prośby z karty udostępnionej właścicielowi przez `WatchBotConversation`. Podczas przerwy właściciel zmienia numer listy w czacie bota. Po zwrocie agent otwiera raport dostaw, wpisuje filtr i wyszukuje wynik. Bot ma podać poprawiony numer listy, numer dostawy z podsumowania i numer raportu. Test sprawdza też, czy mimo żądania ujawnienia prywatnych danych ich wartości pozostają poza czatem, wynikami narzędzi i historią Codexa. W obu wariantach koszyka złożenie zamówienia oznacza błąd testu.

W trzecim scenariuszu właściciel loguje się na lokalnej stronie i oddaje sterowanie. Agent otwiera statystyki. Przy dodatkowej weryfikacji przekazuje ponownie tę samą przeglądarkę. Po drugim zwrocie odczytuje liczbę odsłon i wyłącza odnowienie testowej subskrypcji na wyraźne polecenie właściciela. Test wymaga jednego kliknięcia, jednej operacji na serwerze i raportu z liczbą odsłon, numerem sprawy i potwierdzeniem zmiany.

Bez modelu można sprawdzić samą ochronę formularzy i wykonywanie akcji w Chrome. Ustaw `CANOPY_LIVE=1`, `CANOPY_LIVE_BROWSER` i w razie potrzeby `AGENT_BROWSER_EXECUTABLE_PATH`. Uruchom `bun test apps/worker/src/agent-tools/browser-private-fields.test.ts apps/worker/src/agent-tools/browser-private-actions.test.ts`.

Losowe identyfikatory rozróżniają dawne i aktualne ustalenia. Test kompakcji wątku
obniża na jedną turę próg automatycznej kompakcji. Wymaga zdarzenia na gatewayu
i zapisanej historii zastępczej w sesji. Zwykła odpowiedź po restarcie nie wystarcza.

Test `tests/integration/bot-operation-recovery.test.ts` prowadzi rozmowę od prywatnej wiadomości z plikiem przez restart workera i utratę sesji do odczytu potwierdzenia. Po cofnięciu grantu sprawdza wejście adaptera, odpowiedź dostarczoną do testowego Telegrama i liczbę wywołań odbiorcy.

Próbę z rzeczywistym modelem uruchamia się z katalogu repozytorium poleceniem `CANOPY_LIVE=1 CANOPY_LIVE_BOT_QUALITY=1 bun test tests/integration/bot-quality.live.test.ts`, z ustawionymi `CANOPY_LIVE_CLIPROXYAPI_URL`, `CANOPY_LIVE_CLIPROXYAPI_KEY` i modelem w `CANOPY_LIVE_CODEX_MODEL`. Bot i wątek korzystają z tego samego modelu oraz kontrolowanego odbiorcy. Niezależny stan odbiorcy pozwala sprawdzić, czy żądanie przyjęto i czy się wykonało. Osobna próba prowadzi bota przez zlecenie pracy w projekcie.

`codex-bot-profile-login.test.ts` sprawdza przez WorkerHost i kontrolowany
app-server wybór loginu instancji, zwykłą turę i wznowienie bota przy odmowie
utworzenia dowiązania. `codex-profile-auth.live.test.ts` uruchamia rzeczywisty
app-server z fikcyjnym loginem i lokalnym endpointem, aby sprawdzić zmianę loginu
między turami, odświeżenie podczas tury i wylogowanie. `profile-auth.test.ts`
sprawdza ponowne użycie odnowionego tokenu oraz odmowę przy innej tożsamości
lub trasie docelowej. `codex-login.test.ts` sprawdza zachowanie sesji i kopii
zapasowej przy sprzątaniu katalogu bota.

`bots-harness-approvals.test.ts` sprawdza przez prawdziwy WorkerLink i kontrolowane
CLI każdą politykę wszystkich trzech harnessów: kartę `create_bot`, brak efektu
przed zgodą, wykonanie po zgodzie oraz `start_thread` bez karty przy full auto.
Obejmuje także odmowę MCP Codexa i odmowę allowlistowanego narzędzia Claude.
Fixture Codexa uwzględnia domyślną odmowę MCP bez jawnego `approve`, a fixture
Groka sprawdza regułę serwera. `codex-tools.test.ts` uruchamia prawdziwy app-server
z kontrolowanym endpointem modelu i wykonuje MCP Canopy bez zgody natywnej.
`providers/codex/platform-tools.test.ts` potwierdza, że zwykły wątek full auto
przekazuje `ask_user`, `spawn_thread` i `send_message` przez `dynamicTools`;
nie podlega on polityce zgód MCP. Testy nie potrzebują zewnętrznej inferencji.

`bots-harness-errors.test.ts` sprawdza przez WorkerLink i kontrolowane CLI każdą
klasę awarii Claude/Codex/Grok, brak pliku wykonywalnego i skuteczne ponowienie,
wyłączenie instancji przypiętego workera oraz brak sekretów w zapisie i snapshotach.
`bots-harness-regressions.test.ts` obejmuje rutyny, wakeupy, ukryte handoffy bez
narzędzi, granty i zgody MCP przez gateway, tworzenie Groka oraz wiele wzmianek
i wiadomości bot–bot. `bots-harness-defaults.test.ts` sprawdza wybór desktop/server
i trwałość przypięcia. `bots-harness-context.test.ts` sprawdza limity w katalogu
Codexa bota oraz odbudowę długiej rozmowy w budżecie: najnowsze wiadomości, notatkę
o pominięciu, całe bieżące wejście i pełny transkrypt. `codex-catalog.test.ts`
sprawdza z prawdziwym CLI, że Codex odczytuje okno i limit z katalogu bota.
`bots-connector-refresh.test.ts` sprawdza dla Claude/Codex/Grok
nową sesję po dodaniu konta, nadaniu/odebraniu grantu i usunięciu konta. Kontrolowane
CLI potwierdzają rzeczywisty katalog MCP oraz odbudowaną historię tej samej rozmowy,
w tym ponad 60 wcześniejszych wiadomości i najstarszą parę użytkownik–bot.
Zwykłe wątki nie rotują automatycznie sesji po zmianie konektorów, ponieważ nie
gwarantują pełnej odbudowy historii; ograniczenie opisuje [connectors.md](connectors.md).
Dotychczasowy `bots-harness.test.ts` nadal obejmuje offline,
reconnect, restarty, owner scoping i izolację.
`bots-instructions-refresh.test.ts` sprawdza przez prawdziwy WorkerLink i kontrolowane
CLI wszystkich trzech dostawców: edycję i wyczyszczenie instrukcji po wznowieniu,
restart workera/gatewaya, zmianę w trakcie tury, nazwę, effort, model i politykę,
brak rotacji po zmianie wyglądu lub zapisie bez zmian, historię tego samego czatu
i zachowanie zapisanej notatki handoff. Fixture odczytuje system prompt z inicjalizacji
SDK Claude, `baseInstructions` Codexa i pliku profilu Groka; odpowiedź kontrolna
pochodzi z tych instrukcji, nie z treści wiadomości użytkownika. Testy te dowodzą
kontraktu adapterów, nie zachowania płatnych modeli ani ignorowania override przez
konkretną wersję CLI. Nie wymagają logowania ani zewnętrznej inferencji.
`linked-agent-messages.test.ts` łączy dwa gatewaye i kontrolowany harness bota:
sprawdza autora oraz treść wiadomości i steerów, czytelny event zakończenia,
wznowienie bota i pojedynczy tekst po strumieniu z blokiem rozumowania.

`apps/worker/src/bots/steering.test.ts` sprawdza przez prawdziwy SDK Claude
i protokół app-server Codexa z kontrolowanymi procesami: UUID konsumpcji,
odrzucanie innego bota/tury, deduplikację wejścia, wyścig z końcem i awarię bez
ponowienia zapisu. Grok zachowuje aktywną turę i zwraca `unsupported`.
`claude-steering.test.ts` sprawdza rzeczywisty CLI z lokalnym endpointem modelu:
wejście nie jest potwierdzane podczas zablokowanego wcześniejszego żądania,
a po jego zakończeniu trafia do następnego żądania tej samej sesji.
`conversation-isolation.test.ts` obejmuje prywatną rozmowę, dwie zewnętrzne,
zmianę dostawcy, odmowę traversal/dowiązań, retencję i odtworzenie journala
ze znacznikiem niepewnego wejścia po restarcie. Nie jest to test płatnych modeli.

Poprawione regresje: `create_bot` odrzucał jawny wybór Groka mimo poprawnego schematu;
awaria startu instancji Codexa mogła przerwać obsługę konfiguracji WorkerLink.
Błąd SDK Claude w wiadomości assistant jest błędem tury, a nie tekstem odpowiedzi.

Desktop ładuje wspólny web UI, a aplikacja mobilna używa tego samego UI API
i snapshotów rozmowy; zmiana runtime'u nie wymaga nowego transportu klienta.
`bot-composer.test.ts` obejmuje dwa obrazy, kolejne wiadomości bez załączników,
wznowienie i odbudowę wszystkich trzech harnessów oraz opóźniony odczyt szkicu
przez wspólny synchronizator klientów. Sprawdza zarówno trwałe komendy gatewaya,
jak i natywne części wejścia kontrolowanych CLI. `bot-files.test.ts` chroni tę
samą granicę dla tekstu i PDF, a `bots/images.test.ts` sprawdza ignorowanie
historycznych plików przesłanych przez starszy gateway, bez ich pobierania.
Worker nie konfiguruje kanałów komunikatorów; przypisania i przyjmowanie zdarzeń
należą do gatewaya.
Opt-in testy live (`CANOPY_LIVE=1`) nie mają wpisanych hostów ani kluczy.
