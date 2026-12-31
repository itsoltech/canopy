# Import z CLI agentów

Aktualizacja (2026-12-26, kod źródłowy). Web i Desktop pokazują automatyczną
propozycję importu przy włączonych [wskazówkach](onboarding.md#wskazówki-i-przykłady).
Ręczny import w ustawieniach jest dostępny niezależnie. Dostępność zależy od [wydania](release.md).

Aktualizacja (2026-12-05, kod źródłowy). Nowe skille importowane ze wspólnego
katalogu `~/.agents/skills` trafiają także do sesji Antigravity na wybranych
komputerach. [Skille i pluginy](#skille-i-pluginy)

Status (2026-11-30). Import obejmuje projekty, historię i wybrane ustawienia T3 Code, dodatkowe katalogi Claude wybrane w podglądzie i skille z dowiązanych katalogów, w tym wspólny folder skilli w repozytorium dotfiles.

Aktualizacja (2026-12-03, kod źródłowy). Start importu i kontynuacja w nowym wątku pytają workera o katalogi i worktree poza transakcją bazy. Szczegóły: [Blokady](#blokady).

Aktualizacja (2026-11-28). Import Claude zachowuje dostępne pomiary zajętości
kontekstu przy kompaktowaniu, również gdy kolejne zdarzenie dostarcza podsumowanie.
Import Codexa odczytuje oszacowanie rozmiaru zachowanej historii, jeśli CLI
zapisało je w sekwencji zdarzeń kompaktowania.

Aktualizacja (2026-11-23): **Use CLI home** jest trybem domyślnym dla wątków
wbudowanej instancji `codex/native` z logowaniem urządzenia. Import w tym trybie zachowuje
historię i pozwala kontynuować w nowym wątku. Do wznowienia natywnej kopii
wybierz **Isolated**. Oddzielny katalog chroni źródłową sesję CLI, która ma
ten sam identyfikator co jej oczyszczona kopia.

Status: zaimplementowane (2026-11-21), w tym ponowne użycie skanu z sugestii w webie i desktopie oraz pauza
importu po wyłączeniu modułu Threads i wznowienie od kursora.

W **Settings → Import** (grupa **Workspace**) można przenieść do Canopy wątki z Claude Code,
Codexa, Groka, Antigravity, Pi, Oh My Pi oraz T3 Code. Sposób kontynuacji zależy od źródła i dostępnej instancji. Wybór źródeł działa w webie, desktopie
i na sparowanym telefonie; pliki zawsze czyta worker komputera (sekcja „Wejścia i telefon”).

Pierwsze pięć etapów importu wątków (stos A) obejmowało:

1. wykrywanie i podgląd,
2. silnik importu i historia Claude,
3. kontynuacja wątków Claude,
4. Codex,
5. Grok.

Import historii Antigravity, Pi i Oh My Pi rozszerza ten zakres. Obsługiwane formaty i warunki kontynuacji są opisane niżej.

Stos B (ustawienia i biblioteka) ma trzy etapy:

6. domyślne ustawienia nowych wątków i instrukcje,
7. skille, pluginy i marketplace,
8. serwery MCP jako połączone konta (ten dokument opisuje stan po etapie 8).

Stos C (etap 9): wejścia do importu i aplikacja mobilna, opisane w „Wejścia i telefon”.

## Domy CLI i izolacja

Wątki Canopy zachowują prawdziwe `HOME`, `USERPROFILE` i XDG. W trybie izolacji każde CLI działa z prywatnym katalogiem
konfiguracji: `CLAUDE_CONFIG_DIR=<data_dir>/claude-home`, `CODEX_HOME=<data_dir>/codex-home`, `GROK_HOME`
procesu z `sessions/` w `<data_dir>/grok/<instancja>/sessions` ([claude-adapter.md](claude-adapter.md#izolacja),
[codex-adapter.md](codex-adapter.md#izolacja-od-konfiguracji-właściciela-urządzenia), [grok-adapter.md](grok-adapter.md#endpointy-i-izolacja)).
Boty podmieniają także `HOME`. W trybie izolowanym CLI uruchomione przez Canopy nie widzi sesji z `~/.claude`, `~/.codex`
i `~/.grok`.

W przypadku Claude opcjonalny tryb lokalny dziedziczy wybrane, oczyszczone ustawienia,
ale kopiuje sesje do prywatnego katalogu. Tryb współdzielony wskazuje katalog użytkownika jako magazyn nowych sesji;
istniejące wątki zachowują swój trwale przypięty katalog. Import nadal czyta źródło wyłącznie do odczytu i zapisuje
kopie do wybranego magazynu. Import do katalogu zawierającego oryginalną sesję odmawia nadpisania plików CLI.
Ustawienia, hooki i MCP są kontrolowane osobno według polityki konfiguracji, a boty pozostają odizolowane.

## Formaty

Formaty sprawdzone dla Claude Code 2.1.291–2.1.319, Codexa 0.162–0.166, Groka 1.0.70–1.0.77, Antigravity CLI 1.5.20, Pi 1.7.0 i Oh My Pi 19.3.0. Źródła danych testowych opisuje sekcja „Testy”.

| CLI | Gdzie | Co czyta skan |
|---|---|---|
| Claude Code | `<home>/projects/<cwd z myślnikami>/<sesja>.jsonl`, obok `<sesja>/subagents/agent-*.jsonl` i `tool-results/` | początek i koniec pliku: `cwd`, `version`, `entrypoint`, `gitBranch`, czasy, `custom-title` / `ai-title` / `summary`, pierwsza wiadomość użytkownika |
| Codex | `<home>/sessions/RRRR/MM/DD/rollout-*.jsonl`, `archived_sessions/` | `session_meta` (`id`, `cwd`, `cli_version`, `originator`, `source`, `git`), pierwsze polecenie (`item_completed` z `UserMessage`, starsze `event_msg user_message`), nazwy z `session_index.jsonl` |
| Grok | `<home>/sessions/<zakodowany cwd>/<sesja>/` | `summary.json` (tytuł, czasy, `chat_format_version`), `prompt_context.json` (`working_directory`), pierwszy `user` z `prompt_index` w `chat_history.jsonl` albo `user_message_chunk` w `updates.jsonl` |
| Antigravity CLI | `~/.gemini/antigravity-cli/brain/<UUID>/.system_generated/logs/transcript_full.jsonl` | Pełny transkrypt tekstowy z agy 1.5.20. Jeśli CLI zachowało tylko bazę rozmów, skan nie znajdzie w niej historii. |
| Pi | `~/.pi/agent/sessions/` | Sesje JSONL z drzewem wpisów. Import obejmuje aktywną gałąź. |
| Oh My Pi | `~/.omp/agent/sessions/` | Sesje JSONL w katalogu sesji używanym przez CLI, z uwzględnieniem profilu i lokalizacji XDG. |
| T3 Code | `~/.t3/userdata/statev2.sqlite` lub `state.sqlite` w tym samym katalogu | Projekty, także puste, oraz historia rozmów. Ustawienia pochodzą też z pliku `settings.json` w katalogu danych T3. |

### T3 Code

T3 Code pojawia się jako osobne źródło. Worker uwzględnia także `T3CODE_HOME` w swoim środowisku. Gdy oba pliki bazy zawierają ten sam identyfikator wątku, pierwszeństwo ma zapis w `statev2.sqlite`. Podczas migracji T3 worker sięga po pełny transkrypt w starszych tabelach, jeśli w nowych jest jeszcze tylko podgląd. Wybierz **All time** w filtrze ostatniej aktywności, żeby zobaczyć także starsze rozmowy.

Podgląd **T3 Code projects** pozwala najpierw dodać projekty, także te bez wątków lub repozytorium Git. **Add selected projects** zapisuje nazwy projektów i rejestruje ich katalogi na wybranym workerze. Istniejący projekt Canopy zachowuje swoją nazwę. Przy niedostępnym katalogu podgląd pokazuje powód. Rozmowy z tego projektu można zachować w **No project**. Po dodaniu projektów podgląd odświeża przypisania wątków i dostępne ustawienia projektowe. Jeśli Git na workerze potwierdzi powiązanie katalogu z repozytorium projektu, Canopy przypisuje także jego worktree. Projekty dodane tym przyciskiem pozostają po cofnięciu późniejszego importu historii.

Oś rozmowy obejmuje wiadomości użytkownika i agenta, zapisane rozumowanie, plany, wywołania narzędzi i ich wyniki. Starsza projekcja T3 (V1) dostarcza także podsumowania plików z punktów kontrolnych. Nowsza (V2) pozwala odtworzyć m.in. kod zakończenia polecenia, diff, wynik subagenta, listę zadań i wyszukiwanie. Zakończona tura może zawierać model i liczniki tokenów, jeśli T3 zapisało pełny pomiar głównego agenta. Polecenia i zmiany w plikach pozostają zapisami historycznymi.

Worker odczytuje do 100 000 pozycji osi wątku. Migracja w samym T3 może usunąć starsze aktywności narzędzi, plany i punkty kontrolne. Dwie bazy z tym samym identyfikatorem mogą mieć od tej chwili różne historie. Canopy odczytuje wybraną projekcję i pomija prywatne odpowiedzi z kart, diagnostykę opinii i multimedia osadzone w wynikach narzędzi. [Migracja transkryptów T3](https://github.com/pingdotgg/t3code/blob/d8b9253d14f965855b58b7ab20401e836a942f18/docs/user/thread-migration.md)

Pliki użytkownika stają się załącznikami wiadomości, a obrazy asystenta trafiają do galerii przy odpowiedzi. Worker odczytuje PNG, JPEG, GIF, WebP i pliki UTF-8 (tekst, Markdown, CSV, TSV, JSON) z lokalnego `userdata/attachments`. Maskuje nazwy i treść tekstową. Obraz zapisuje po usunięciu metadanych, z pierwszą klatką i dłuższym bokiem do 4096 px. Limit wynosi 10 MiB na turę i 1 MiB na plik tekstowy. Obowiązują również limity załączników właściciela. Przy pominiętym pliku rozmowa zawiera nazwę i powód. Zmiana zawartości względem podglądu wymaga przywrócenia źródła lub nowego skanu.

W **Other settings** użytkownik może zaznaczyć konta dostawców i ustawienia nowych wątków. Podgląd pokazuje obsługiwane konta Claude, Codexa, Groka i Antigravity, ulubione, ukryte i własne identyfikatory modeli, domyślnego dostawcę, model i uprawnienia. Domyślne ustawienia projektowe wymagają workspace’u z tym samym katalogiem na wybranym workerze. Można także wybrać model pomocniczy, obsługiwany poziom wysiłku i instrukcje generowania tytułu. Dla workera lub projektu na tym workerze można przenieść domyślny wybór checkoutu lub nowego worktree, początkową gałąź lokalną lub zdalną oraz prefiks nazwy gałęzi. Katalog bazowy worktree dotyczy całego workera. Skrypty projektu i automatyczne sprzątanie są oznaczone w podglądzie jako pominięte. Przy modelu powiązanym z osobnym kontem wybierz również to konto. Dla Claude i Codexa profil może wskazywać katalog logowania na workerze. Poświadczenia pozostają na komputerze. Konta zarządzane przez T3 wymagają ponownego połączenia w Canopy. W podglądzie widać powód pominięcia nieobsługiwanej konfiguracji. Cofnięcie importu zachowuje późniejsze zmiany ustawień oraz konta, z których korzystają wątki, doradcy, harmonogramy lub ustawienia domyślne.

W rozwidleniach utworzonych z przebiegu T3 worker odtwarza historię do miejsca podziału, jeśli baza pozwala ustalić, które wiadomości odziedziczył wątek. Gdy brakuje tych danych, podgląd podaje powód i pozwala wybrać tylko wiadomości zapisane bezpośrednio w rozwidleniu. Rozwidlenie bez dostępnych wiadomości widać na liście z wyłączonym wyborem. Worker odtwarza do 16 poziomów rozwidleń i do 20 000 przebiegów z każdego wątku nadrzędnego.

Wątek trafia do Canopy jako historia. Kontynuacja otwiera nową sesję z fragmentem zaimportowanej rozmowy. Gdy T3 zapisało rozpoznane źródło, Canopy używa Claude, Codexa, Groka, Antigravity, OpenCode, Pi, Kiro, Vercel fx lub agenta wskazanego przez znany identyfikator w rejestrze ACP. Wybiera zaimportowane konto źródłowe, a przy jego braku dostępny profil natywny lub jedyną pasującą instancję na workerze. Jeśli wybór instancji jest niejednoznaczny albo wszystkie są niedostępne, aplikacja wskazuje, jak przygotować profil. Nieznane źródło lub starsza historia bez identyfikatora dostawcy używa Codexa. Znany model przechodzi do nowego wątku, jeżeli katalog profilu go dopuszcza. Historia zachowuje zapisaną gałąź, datę utworzenia i archiwizacji oraz trwające odroczenie aktywnego wątku. Przy przypisanym worktree nowy wątek korzysta z tego samego worktree. Aby pobrać późniejsze zmiany rozmowy, usuń jej poprzedni import i ponów skan.

### Pozostałe źródła

Pi i Oh My Pi pozwalają wskazać własny katalog sesji. Jeśli oba programy wskazują ten sam katalog, worker rozpoznaje wpisy Oh My Pi na podstawie formatu. Starsza sesja zgodna z Pi bez wyróżników Oh My Pi pojawi się raz jako Pi. Skille i instrukcje pochodzą z katalogu konfiguracji agenta, również wtedy, gdy historia leży gdzie indziej.

Wątki z Antigravity, Pi i Oh My Pi trafiają do Canopy jako historia. Dla Antigravity przypisanie katalogu pochodzi z ostatniego wątku CLI w danym workspace; jeśli nie da się go ustalić, historia trafia do **No project**. Po zakończeniu importu, aby odczytać nowszy zapis tej samej rozmowy, usuń poprzedni import i ponownie wykonaj skan. Wstrzymany import zachowuje pozycję w pierwotnym zapisie. Kontynuacja Pi lub Oh My Pi w nowym wątku wymaga jednej dostępnej instancji odpowiedniego agenta na workerze źródłowym.

Nazwa katalogu Claude jest stratna (każdy znak spoza `[A-Za-z0-9]` to `-`), więc `cwd` pochodzi z wpisów.
Pliki do 8 MB skan czyta w całości (dokładna liczba tur), większe tylko w 64 KiB początku i 256 KiB końca.
Plików SQLite Codexa i Groka (`state_5.sqlite`, `thread_history_1.sqlite`, `session_search.sqlite`) Canopy nie otwiera:
pierwszy to indeks rolloutów, ostatni zawiera pełny tekst rozmów.

Pochodzenie wątku (`origin`): `cli` (terminal), `exec` (skrypt, `claude -p`, `codex exec`), `sdk` (aplikacja
na Agent SDK), `ide`, `app` (inny originator Codexa), `unknown`. Subagenci Codexa (`source.subagent`) są
ukryci domyślnie; subagenci Claude należą do swojej sesji.

Wersja formatu: Claude i Codex według `major.minor` CLI, Grok według `chat_format_version`. Nowszy niż
sprawdzony (`newer`) albo nieznany format importuje się najpierw jako historia.

## Przepływ

1. **Komputer.** Lista zawiera tylko workery tego komputera; połączony komputer importuje u siebie.
   Worker offline albo bez capability `cli_import_v1` daje komunikat do działania.
2. **Skan.** Zwykłe wejście w ustawienia czeka na **Scan**. W webie i desktopie link z pierwszej konfiguracji
   (`?worker=<id>&preview=1`) otwiera podgląd dla wskazanego, własnego workera online z obsługą importu.
   Wykorzystuje świeży skan sugestii albo uruchamia jeden skan. Starszy link tylko z `worker` wykorzystuje gotowy skan,
   jeśli ten nadal jest aktualny. Gateway przechowuje wynik przez 30 minut. **Scan again** ponawia odczyt.
   W **Additional Claude directories (CLAUDE_CONFIG_DIR)** wpisz po jednym katalogu konta w wierszu i wybierz **Save and scan**.
   Dodatkowe ścieżki pozostają w konfiguracji importu tego workera. Worker rozwija `~/` i pomija powtórzenia po realpath.
   Przy wielu źródłach Claude podgląd wskazuje katalog konkretnej pozycji. Usunięcie ścieżki z listy i zapisanie wyboru
   wyłącza to dodatkowe źródło w kolejnych skanach. Gdy dwa konta mają sesję Claude o tym samym identyfikatorze,
   możesz zaimportować obie historie. Worker zachowuje każdą pod osobnym kluczem źródła.
3. **Przegląd.** Podgląd web/desktop pokazuje zwinięte grupy **Threads**, **Skills**, **Instructions** i **Other settings**
   z liczbą zaznaczeń. Widać tylko grupy, w których skan znalazł dane. **Source directories** rozwija katalogi,
   wersje CLI i stan odczytu. Błąd listy lub częściowy skan pozostawia dostęp do pozycji odczytanych poprawnie.
   W grupach biblioteki można wyszukiwać po nazwie, opisie lub źródle i wybierać źródło, w tym `~/.agents/skills`.
   **Clear all selections** odznacza wątki i elementy biblioteki. **Select suggested** zaznacza pasujące sugerowane pozycje na
   wszystkich stronach listy. Konflikty i wybór wersji nadal wymagają decyzji przy danej pozycji. Filtr zachowuje
   zaznaczenia poza widoczną listą i pozwala je odznaczyć. Dalsze pozycje rozwija **Show more**.
4. **Wątki.** Filtry obejmują CLI obecne w skanie, ostatnią aktywność (7 / 30 / 90 dni, cały czas), wyszukiwanie
   i subagentów. Lista grupuje wątki według katalogu. Domyślnie zaznaczone są wszystkie dostępne wątki z ostatnich
   30 dni. Po zmianie filtra domyślny wybór obejmuje nowy zestaw. Po ręcznym wyczyszczeniu zaznaczeń
   przeglądanie innych źródeł pozostawia wątki odznaczone. Gdy żaden wątek nie pasuje, **Show all threads** zdejmuje
   filtry i uwzględnia subagentów. Pasek pokazuje szacowany rozmiar w bazie Canopy (bez wpisów technicznych CLI).
5. **Projekty.** Projekty T3 można wcześniej dodać osobno przyciskiem **Add selected projects**. Dla rozmów z projektu T3 bez workspace’u domyślnym celem w podglądzie jest **No project**. Można jawnie wybrać utworzenie projektu lub inne miejsce docelowe. Jeżeli kilka źródeł używa tego samego katalogu, opcja **Use each thread’s suggested target** zachowuje przypisanie każdego wątku. Dla sesji CLI bez projektu źródłowego propozycją jest workspace istniejącego projektu, który go zawiera (najgłębszy
   korzeń) albo nowy projekt, gdy katalog istnieje. Wątki z usuniętego lub nieznanego katalogu trafiają do
   **No project** jako historia. Jeśli źródło nie zapisało ścieżki, grupa nazywa się **Unknown directory**.

Wiersz wątku pokazuje stan: *Imported*, *Has new turns* (zaimportowany, bez tur w Canopy, a CLI dopisało
nowe tury), *Already in Canopy* (wątek Canopy o tym samym id u dostawcy),
*History only* z powodem i *Secrets masked*. Zaznaczać można nowe wątki i te z nowymi turami; licznik i
szacunek rozmiaru dotyczą tylko ich.

6. **Import.** W webie i desktopie pod grupami jest osobne potwierdzenie wyboru wątków i biblioteki, również gdy obejmuje
   wyłącznie skille, instrukcje lub ustawienia. Przy wybranych wątkach tryb *Continue where possible* pozwala
   wznowić te, których format i cel to umożliwiają. *History only* zachowuje historię do czytania z możliwością
   kontynuacji w nowym wątku. Skan i zmiany filtrów tylko odczytują dane. Dopiero przycisk **Import** zapisuje
   wybór w Canopy. Katalog z propozycją „New project” dostaje projekt o nazwie katalogu i workspace w nim
   (worker sprawdza katalog). Przebieg pojawia się w **Import activity**.

## Przebieg

`StartImport` zamienia zaznaczenie skanu w przebieg (`import_runs`) z pozycjami (`import_items`), po jednej
na wątek CLI. Wybrane, ale wcześniej zaimportowane wątki nie dostają pozycji (`already_imported`). Na workerze
działa naraz jeden przebieg (`import_runs_active`).

Runner gatewaya (`apps/gateway/src/imports/runner.ts`) importuje wątki po kolei, a każdy stronami
(`ReadImportPage`, domyślnie do 4 MB, zawsze co najmniej cała tura). Strona to jedna transakcja: tury,
zdarzenia, `threads.last_seq` i kursor pozycji. Stany:

- **paused**: worker jest offline lub właściciel wyłączył Threads. Wyłączenie modułu w tej samej transakcji
  wstrzymuje jego aktywne przebiegi. Strona, która wróci w czasie pauzy, zostanie pobrana ponownie od ostatniego
  zapisanego kursora. Jeśli worker przyjął już polecenie kopiowania sesji natywnej lub trwa zapis pozycji
  biblioteki, gateway zachowuje potwierdzenie tej operacji potrzebne do Undo. Po włączeniu Threads i połączeniu workera runner kontynuuje przebieg.
  Sprawdza go też po restarcie gatewaya, co 10 s oraz po **Resume**. Automatyczne wznowienie to warunkowy `UPDATE` tylko
  ze stanu `paused` (`resumePaused`), a **Resume** to transakcja, która najpierw blokuje przebieg i ponownie
  sprawdza dozwolony stan (`resumeRun`): decyzja podjęta na nieaktualnym odczycie nie wskrzesi przebiegu
  anulowanego albo cofniętego w międzyczasie.
- **failed** pozycji: źródło nieczytelne albo zmienione (np. „the source changed since the scan; scan again”).
  Pozostałe wątki idą dalej. Wątek bez żadnej tury zostaje usunięty, a **Retry failed** tworzy nowy.
- **cancelled**: zatrzymanie po bieżącej stronie; wątek w trakcie jest usuwany, czekające pozycje dostają
  `cancelled`.
- **undone**: **Remove imported threads** najpierw w jednej transakcji oznacza przebieg i pozycje jako `undone`
  (`undoRun`, nic go już nie wznowi), potem usuwa wątki przebiegu i zwalnia ich źródła.
  Usunięcie zaimportowanego wątku ręcznie też zwalnia jego źródło przy następnym imporcie.

Przebieg kończy się jako `completed`, gdy coś się zaimportowało albo żadna pozycja nie zawiodła, inaczej `failed`.

## Kontynuacja

Tryb pozycji (`target.mode`, potem `thread_imports.mode`) wybiera plan: `native`, gdy proszono o kontynuację,
katalog istnieje, wątek zostaje w swoim katalogu, format jest sprawdzony
i nie jest to subagent; inaczej `history`.

- **Native.** Po ostatniej stronie runner wysyła `AdoptImportedSession`. Worker kopiuje prefiks ze skanu
  (do ostatniej pełnej linii) do prywatnego domu instancji: `<claude-home>/projects/<ta sama nazwa katalogu
  co u CLI>/<sesja>.jsonl`, razem z katalogiem `<sesja>/` (subagenci, wyniki narzędzi; tylko pliki i katalogi
  w domu CLI, bez dowiązań). Dom instancji wybiera dostawca i id profilu razem (to samo id może mieć instancja
  innego dostawcy).
  - **Trwały katalog kopii Claude.** Worker zapisuje dom docelowy w journalu pod
    `(profile_id, session_id)` przed kopiowaniem. Ponowienie, dopisanie i Undo
    używają tego samego domu po zmianie konfiguracji instancji i restarcie workera.
    Pierwsze uruchomienie wątku przejmuje ten dom jako trwałe przypisanie sesji;
    nie wybiera katalogu według nowszej konfiguracji. Niedostępność przypisanego domu lub
    transkryptu kończy wznowienie błędem zamiast rozpoczęcia pustej historii.
  - **Maskowanie kopii.** Kopia przechodzi przez to samo maskowanie co oś czasu: każda linia JSONL i każdy plik
    JSON wartość po wartości (linia bez sekretu zostaje bajt w bajt), inne pliki tekstowe jako tekst, binarne
    i większe niż 64 MiB zostają pominięte. Model po wznowieniu nie widzi sekretu zamaskowanego w historii.
    Sesji, której nie da się zamaskować rekord po rekordzie (linia, która nie jest JSON-em), nie kontynuujemy
    natywnie: wątek zostaje historią z ostrzeżeniem „Continues in a new thread: …” i przyciskiem
    **Continue in a new thread**.
  - **Zapis bez dowiązań, z tożsamością.** Dom prywatny musi być katalogiem (nie dowiązaniem). Kopia najpierw
    powstaje w całości w osobnym katalogu roboczym w domu (nowe pliki `O_CREAT | O_EXCL | O_NOFOLLOW`, `fsync`),
    więc sesja, której nie da się zamaskować, kończy się błędem, zanim cokolwiek trafi na miejsce. Potem powstają
    potrzebne katalogi (każdy katalog od domu w dół musi być prawdziwym katalogiem), zapisuje się manifest, a na
    końcu pliki są przemianowywane na miejsce (rename zachowuje i-węzeł). Błąd w tej fazie cofa to, co ta kopia
    przeniosła. Istniejący plik, którego nie zapisała wcześniejsza kopia tej sesji (inna tożsamość), nie jest
    nadpisywany („Canopy already has a different copy”); własny jest nadpisywany przy ponownej próbie.
  - **Manifest.** `<data_dir>/import/copies/<cli>-<profil>-<sesja>.json` zapisuje tożsamość (urządzenie
    i i-węzeł) domu, każdego utworzonego katalogu i każdego pliku oraz snapshot. Przed pierwszym przemianowaniem manifest
    zapisuje też publikację w toku (`pending`: tożsamości nowych plików), a po ostatnim staje się końcowy. Worker
    zatrzymany w połowie zostawia oba zestawy, więc ponowna próba nadpisuje własne pliki, a Remove je usuwa.
    Końcowy manifest zachowuje każdy plik wcześniejszych zestawów, który jest nadal na miejscu z zapisaną
    tożsamością. Ścieżka w manifeście to same zwykłe nazwy (żadnego `.`, `..` ani pustego członu w środku)
    i musi rozwiązywać się wewnątrz domu. Kopia z tego samego snapshotu,
    której pliki są nadal na miejscu, zostaje bez zapisu.
  - **Bramka.** Wątek nie przyjmuje tur, dopóki jego pozycja jest `pending`/`importing`: `SendMessage` odpowiada
    „This thread is still being imported. Try again when it's done.”, a trigger `turns_import_gate` w bazie
    odrzuca turę z każdej innej ścieżki (harmonogram, agent), tak samo jak dla wątku-historii. Po udanej kopii
    gateway w jednej transakcji sprawdza, że import nadal trwa, ustawia `provider_thread_id` = id sesji tylko
    wtedy, gdy wątek nie ma innej sesji, i kończy pozycję. Pierwsza tura w Canopy uruchamia Claude Code
    z `resume` w prywatnym domu, a pliki użytkownika zostają nietknięte. „Fork from here” działa na
    zaimportowanych turach (`provider_turn_ref` = uuid ostatniego wpisu).
- **Continue in a new thread** (`ContinueImportedThread`, przycisk w miejscu kompozytora wątku-historii):
  nowy wątek główny w tym samym projekcie, workspace i katalogu (w „No project” nowy katalog scratch),
  z tytułem „… (continued)”. `settings.handoff` z notatką trafia do instrukcji nowej sesji, jak przy
  przeniesionym wątku: najnowsze tury (prompt i ostatnia odpowiedź, do 2000 znaków każda, razem do 24 000),
  liczba pominiętych i zmienione pliki. Bez wywołania modelu.
- **Has new turns.** Gdy plik Claude Code, Codexa lub Groka urósł, a zaimportowany wątek nie ma tur z Canopy, nowy przebieg kontynuuje
  ten sam wątek od kursora (stara pozycja dostaje `superseded`, nowa przejmuje wątek, kursor i cel). Kopia
  natywna jest zastępowana dłuższą (`replace`, tylko pliki z manifestu). Wątek z turami z Canopy rozszedł się
  z plikiem CLI: zostaje *Imported*; zapis przebiegu sprawdza to ponownie przy zablokowanym wątku. Wzrost
  porównuje rozmiar pliku historii ze skanu (snapshot) z `bytes_done`, nie łączny rozmiar sesji.
- **Remove.** Undo usuwa kopie wątków bez tur z Canopy (`RemoveImportedCopy`, najlepsza próba: worker offline
  zachowuje je w prywatnym domu). Punktem wyjścia jest zapisany przez workera dom kopii Claude, a dla pozostałych CLI bieżący dom instancji (nigdy ścieżka
  z manifestu): musi to być ten sam katalog co przy kopii (tożsamość), a usuwane są tylko pliki i puste katalogi
  osiągalne przez prawdziwe katalogi, z zapisaną tożsamością; tuż przed `unlink` plik jest otwierany bez
  podążania za dowiązaniem i sprawdzany ponownie. Podmieniony dom, dowiązanie po drodze albo cudzy plik zostają.
  Node nie ma `unlinkat`, więc między sprawdzeniem a usunięciem zostaje okno kilku wywołań systemowych w domu,
  do którego pisze tylko Canopy. Wątek, który pracował w Canopy, zachowuje kopię, żeby przywrócony wątek mógł dalej
  wznawiać.
- **Blokady.** Utworzenie dopisania, Cancel, Undo, strona, koniec pozycji i nieudane przejęcie sesji to każde
  jedna transakcja `importTransaction` (zob. „Blokady” niżej): pozycja zastępowana i nowa, ich przebiegi i wątek
  są zablokowane razem, zanim cokolwiek się zmieni. Dopisanie przejmuje wątek tylko od pozycji, która nadal jest
  `done`.
- **Anulowanie i Undo dopisania.** Pozycja, która dopisuje tury do wątku wcześniejszego importu, zapisuje
  `base`: ostatnie zdarzenie wątku i koniec jego ostatniej tury. Cancel albo Undo takiego dopisania usuwa tylko to,
  co dopisało (zdarzenia, nowe tury, stany itemów odbudowane reduktorem ze zdarzeń sprzed niego), przywraca koniec
  ostatniej tury i oddaje wątek wcześniejszej pozycji; historia sprzed dopisania zostaje. Undo cofa tak samo
  dopisania zakończone i nieudane. Wątek jest przy tym zablokowany, a sekwencja nigdy nie cofa się za coś, czego
  import nie zapisał: gdy po dopisaniu wątek poszedł dalej (tura z Canopy, inne zdarzenie), Undo odmawia
  („Can't undo: the thread continued after this import.”) i niczego nie usuwa; tak samo, gdy późniejszy import
  kontynuował jeden z wątków przebiegu (jego pozycja jest `superseded`). Wątek natywny, którego kopia
  zdążyła wchłonąć dopisane tury, przechodzi na kontynuację w nowym wątku.
- **Nieudany import natywny.** Wątek natywny bez przejętej sesji nie przyjmuje tur (trigger: brak
  `provider_thread_id`); nieudana pozycja przełącza go na tryb historii, a udana ponowna próba z powrotem na
  natywny.

### Codex natywnie

Kopia rolloutu (prefiks do ostatniej pełnej linii, zamaskowana linia po linii jak kopia Claude) trafia do
`CODEX_HOME` instancji
(`<data_dir>/codex-home` albo dom cienia) pod `sessions/RRRR/MM/DD/<ta sama nazwa pliku>`; data pochodzi
z nazwy, więc zarchiwizowane rollouty też trafiają do `sessions`. `provider_thread_id` = id wątku Codexa,
a pierwsza tura w Canopy wznawia go przez `thread/resume` (app-server znajduje rollout po id w swoim
`CODEX_HOME`). Zapis i Undo działają jak dla Claude: losowa nazwa tymczasowa, bez dowiązań, manifest;
Undo usuwa tylko pliki z manifestu.

Kontynuacja używa połączenia instancji Canopy, nie `model_provider` z CLI źródłowego. `thread/resume`
nadal dostaje jawne `modelProvider`. Codex 0.166 sprawdza jednak także zapisany provider przed nadpisaniem:
przed zimnym wznowieniem worker normalizuje `session_meta.model_provider` i własne wpisy
`thread_settings_applied.model_provider_id` w kopii potwierdzonej manifestem. Zapis jest atomowy,
aktualizuje tożsamość w manifeście i zachowuje całą historię, id sesji oraz referencje tur.
Ponieważ paginowany magazyn Codexa czyta provider z indeksu nawet przy wznowieniu po ścieżce,
worker aktualizuje też wyłącznie `threads.model_provider` w prywatnym `state_*.sqlite`: wiersz musi
pasować jednocześnie do id sesji i zweryfikowanej ścieżki kopii. Nie tworzy bazy ani nie zmienia jej schematu;
nieznany schemat pozostawia bez zmian. Odrzuca dowiązania i pliki specjalne indeksu oraz jego plików pomocniczych.
Bazy i pliki źródłowego CLI pozostają tylko do odczytu.

Naprawa działa również dla wcześniej zaimportowanych wątków: następna tura przygotowuje istniejącą kopię,
bez ponownego importu. Odmowa „which is no longer configured” ma klasę `connection_changed`, istniejący
opis odzyskania połączenia i akcję **Open provider settings**; oryginalny błąd zostaje w **Show details**.
Wymagania zarządzane Codexa pozostają egzekwowane przez harness.

Claude przy wznowieniu dostaje model oraz środowisko połączenia instancji; globalne ustawienia źródłowego
CLI, w tym `ANTHROPIC_BASE_URL`, nie są kopiowane. Grok uruchamia się z konfiguracją instancji i po
`session/load` jawnie wybiera model wątku, gdy sesja wskazuje inny. Testy z prawdziwymi CLI i lokalnymi
atrapami API sprawdzają oba przypadki z zachowaniem historii.

## Ustawienia i biblioteka

Capability `cli_import_library_v1`: skan (`ImportScan.library`) wymienia też ustawienia i bibliotekę każdego
domu CLI, bez treści i bez sekretów. `ListImportLibrary` porównuje je ze stanem Canopy, `StartImport.library`
wybiera pozycje, a przebieg stosuje je przed wątkami (są szybkie). Starszy worker pokazuje „Update the worker on
… to import its settings.”.

- **Klucze.** Każda pozycja ma własny podpisany `source_key`: plik w stałym miejscu domu CLI (`CLAUDE.md`,
  `AGENTS.md`, `AGENTS.override.md`) albo ustawienie w pliku (`settings.json#model`). Worker czyta przez klucz
  wyłącznie pliki instrukcji, katalogi skilli i pliki komend (`ReadImportLibraryItem`). Cel dowiązania skilla musi spełniać warunki z sekcji „Skille i pluginy”.
  Worker ponownie oblicza sumę kontrolną i odrzuca zmiany treści od czasu skanu. Klucz ustawienia albo sesji nie czyta nic. Tekst wychodzi zamaskowany.
- **Ustawienia.** Model nowych wątków per dostawca (`ThreadDefaults.models`): Claude `model`, Codex `model`
  (z aktywnego `profile`), Grok `model`/`[model] default`; tylko gdy model jest w katalogu własnej instancji
  workera (inaczej „… is not available on …”). Uprawnienia nowych wątków (`ThreadDefaults.permission_mode`, jedna
  wartość): Claude `default` → Ask first, `acceptEdits` → Accept edits, `plan` → Read only. Codex: `sandbox_mode`
  i `approval_policy` razem, zawsze tryb nie szerszy niż źródło (najbliższy ostrzejszy, gdy równego nie ma):
  `read-only` + `never` → Read only, `read-only` z pytaniem → Ask first, `workspace-write` + `never` → Full auto,
  `workspace-write` + `on-request`/`on-failure`/domyślne → Accept edits. `untrusted` i strukturalne polityki
  zatwierdzania są niedostępne: Canopy nie ma trybu zachowującego ich bramki zgody;
  nieznana wartość nie ustawia nic. **`bypassPermissions`,
  `danger-full-access` i `approval_policy = never` bez sandboxa nie ustawiają nic** („An import never sets Full
  access.”), a gateway odrzuca Full access niezależnie od źródła. Gdy CLI proponują różne tryby, żaden nie jest
  zaznaczony („The CLIs differ here. Choose one.”), a wybór jednego odznacza drugi; gateway przyjmuje najwyżej
  jeden. Gdy kilka katalogów Claude zawiera domyślny model, użytkownik wybiera jeden z nich. Effort nie ma domyślnej wartości w Canopy: pozycja jest pokazana z powodem.
- **Instrukcje.** `~/.claude/CLAUDE.md` i `~/.codex/AGENTS.override.md` (pierwszeństwo) albo `AGENTS.md` stają
  się dokumentem instrukcji „<CLI> <plik> (<worker>)” w Agent environment: jeden fragment, przypisany tylko do
  workera źródłowego, **tylko do domów platformy Canopy** (`platform_home`), nigdy do plików CLI urządzenia.
  `@` importy nie są rozwijane (ostrzeżenie), limit 24 KiB jak w bibliotece. Dokument o tej samej nazwie to
  konflikt: **Keep both** tworzy „… (2)”, **Replace** podmienia fragmenty.
  Instrukcje z Groka, Antigravity, Pi i Oh My Pi można zapisać w bibliotece bez automatycznego przypisania.
  Antigravity odczytuje globalne reguły z katalogu Gemini, m.in. `AGENTS.md`, `GEMINI.md` i `config/rules/*.md`. Pi odczytuje pliki kontekstu i promptu systemowego z katalogu agenta. Oh My Pi uwzględnia także `RULES.md`, `SYSTEM_TEMPLATE.md` i reguły z katalogu `rules/`. [Reguły Antigravity](https://antigravity.google/docs/rules.md)
  Nazwa mieści się w limicie 120 jednostek UTF-16: zbyt długa nazwa workera jest skracana na granicy grafemu,
  z wielokropkiem i stabilnym skrótem SHA-256 odróżniającym wspólne prefiksy; CLI i nazwa pliku zostają.
  **Keep both** rezerwuje miejsce na licznik i sprawdza zajęte nazwy właściciela. Istniejące dokumenty nie są
  przemianowywane. Ta sama zasada obejmuje nazwy kont (limit 80); generowane nazwy skilli z komend zachowują
  format przenośny (limit 64, myślnik i skrót zamiast wielokropka). Nazwy skilli i marketplace z manifestów
  przechodzą walidację źródła, bez generowania nowych nazw.
- **Poza importem, z powodem:** hooks i `notify`, status line, `env`, reguły uprawnień, loginy, pamięć CLI.
- **Zapis i Undo.** `import_library_items` (migracja `0094_cli_import_library`) zapisuje każdą pozycję z tym,
  co zmieniła: ustawienie z poprzednią i nową wartością, dokument z id i rewizją (przy Replace także poprzednią
  wersją). Zmiana i ten zapis (pokwitowanie) są jedną transakcją: magazyn ustawień i Agent environment
  przyjmują `receipt`, który zapisuje stan pozycji przez `importTransaction` na końcu ich własnej transakcji
  (kolejność blokad: najpierw wiersz magazynu, potem przebieg), a synchronizacja z workerami idzie po commicie.
  Pokwitowanie bez pozycji wycofuje zmianę. Undo, od najnowszej, przywraca poprzedni stan tylko wtedy, gdy nikt go
  od tamtej pory nie zmienił; inaczej pozycja zostaje (`kept`, „Kept: changed since”). Przywrócenie i nowy stan
  pozycji też są jedną transakcją. Przebieg zostaje `undone`, ale pozycja, której nie udało się przywrócić, zostaje
  `done` z powodem; kolejne Undo („Remove imported items” jest wtedy znowu dostępne) próbuje tylko takich pozycji. Ta sama pozycja (korzeń, CLI, rodzaj, nazwa, digest)
  jest importowana raz, dopóki żyje (indeks `import_library_source`); skan pokazuje ją jako *Imported* albo
  *Same in Canopy*.
- **UI.** W webie i desktopie rozwiń grupę z podglądu, żeby przejrzeć znalezione pozycje. W bibliotece możesz wyszukać nazwę i wybrać źródło, np. `~/.agents/skills`. Sekcja **Source directories** pokazuje też wspólny katalog `~/.agents`, gdy jest pusty lub nie istnieje. Wspólny skill zachowuje swoje oznaczenie po scaleniu identycznych kopii. Pozycje już zaimportowane lub pominięte mają osobne rozwinięcie. Konflikty pozwalają zastąpić istniejącą pozycję lub zachować obie. Wynik próby i cofnięcie operacji są dostępne w **Import activity**.

## Skille i pluginy

Etap 7 dokłada do skanu biblioteki (`ImportLibraryItem.kind`: `skill`, `command`, `marketplace`, `plugin`):

- **Skille.** Katalogi `skills/<nazwa>/` w domach obsługiwanych CLI, globalne katalogi skilli Antigravity (w tym `~/.gemini/config/skills`) oraz `~/.agents/skills/` urządzenia (Codex
  czyta je wspólnie; pochodzenie z `~/.agents/.skill-lock.json` jest pokazywane, ale lock nie zapisuje commitu,
  więc skill przychodzi jako pliki). Dowiązanie z katalogu skilli może wskazywać konkretny katalog wewnątrz innego
  rozpoznanego katalogu skilli, np. `~/.claude/skills/review` → `~/.agents/skills/review`. Worker ponownie sprawdza
  cel przy imporcie. Niedostępny lub niedozwolony cel ma w podglądzie powód pominięcia.
  Cały katalog skilli może być dowiązaniem, np. `~/.agents/skills` → `~/dotfiles/skills`. W podglądzie skille
  zachowują oznaczenie wspólnego źródła. Skan ograniczony do Claude znajdzie je również wtedy, gdy
  `~/.claude/skills` wskazuje ten wspólny katalog lub gdy prowadzi do niego link do pojedynczego skilla.
  Worker wiąże podpisany klucz skilla z katalogiem docelowym. Po zmianie celu trzeba ponowić skan, nawet gdy
  nowy katalog zawiera identyczne pliki. W dowiązanym katalogu każdy skill wymaga zwykłego pliku `SKILL.md`
  (Pi obsługuje także samodzielny plik Markdown).
  Worker czyta zwykłe pliki skilla,
  maskuje pliki tekstowe (plik, który nie jest tekstem UTF-8 albo zawiera NUL lub binarne znaki sterujące,
  wyklucza cały skill z powodem wskazującym plik; dotyczy to także UTF-16 bez BOM i odczytu przez klucz: maskowanie czyta
  tekst, więc taki plik mógłby przenieść sekret; fail closed), sortuje je i sprawdza regułami biblioteki (`validateSkillFiles`: `SKILL.md` z `name`
  i `description`, limity 1000 plików, 1 MiB na plik, 25 MiB), więc digest skanu to checksum, który zapisze
  biblioteka. Ten sam skill w kilku CLI (ta sama nazwa i treść) to jedna pozycja z listą CLI (harnessy). Dwie
  wersje jednej nazwy są pokazane obie („Another version has this name. Choose one.”), a gateway przyjmuje jedną.
- **Komendy i prompty jako skille.** Claude `commands/**.md` (`git/commit.md` → `git-commit`) i Codex
  `prompts/*.md` dostają wygenerowany `SKILL.md` (opis z frontmattera albo pierwszej linii, treść bez zmian;
  `$ARGUMENTS` → ostrzeżenie). Domyślnie niezaznaczone: tylko na życzenie (rekomendacja 9).
- **Zapis.** Skill trafia do biblioteki przez `SaveLibrarySkill` (te same walidacje, limity i audyt co upload),
  tylko do domów platformy Canopy (`platform_home`, nigdy katalogi CLI urządzenia). Web i mobile pokazują
  przed importem **Install these skills on**: **This computer** (domyślny worker źródłowy), **All computers**
  albo **Choose…** (istniejący selektor komputerów i tagów). Addytywne pole `ImportLibraryChoice.skill_selector`
  przenosi wybór; brak pola zachowuje przypisanie do workera źródłowego. Gateway waliduje własność komputerów
  przez istniejącą ścieżkę zapisu skilla. Wybór dotyczy nowych skilli i komend zamienianych na skille;
  nowy skill ze wspólnego katalogu `~/.agents/skills` (także przez rozpoznane
  dowiązanie) dostaje cel Antigravity obok obsługiwanych CLI z podglądu.
  **Replace** zachowuje poprzednie przypisanie. Starszy import można przypisać
  do Antigravity w **Settings → Agent environment → Skills**, edytując listę
  agentów skilla. Skille pochodzące wyłącznie z Pi lub Oh My Pi można zapisać do biblioteki bez instalacji na workerze. Skill o tej nazwie w bibliotece z tym samym checksumem to *Same in Canopy*; z innym:
  **Replace** dodaje nową wersję (przypisanie zostaje). Undo usuwa skill albo wraca do poprzedniej wersji, tylko
  gdy cała definicja (wersja, harnessy, przypisanie i nadpisania maszyn, domy, źródło; odcisk `fingerprint`
  w pokwitowaniu) jest nadal ta z importu; inaczej `kept`. Pokwitowanie Replace zapisuje poprzednią pełną
  definicję, w tym repozytorium, ref, ścieżkę, commit, powiązanie konta i politykę aktualizacji. Undo odtwarza
  definicję i swój wynik atomowo wewnętrzną ścieżką magazynu, zachowując dostępne wersje. Odcisk obejmuje
  wszystkie pola źródła, także `autoUpdate` i `credentialAccountId`.
- **Marketplace.** Claude `plugins/known_marketplaces.json` (GitHub `owner/repo`, git przez HTTPS) i Codex
  `[marketplaces.*]` z `source_type = "git"`; ta sama repozytorium z kilku CLI to jedna pozycja. Gateway czyta je
  z repozytorium jak przy ręcznym dodaniu (`PreviewMarketplace` + `SaveMarketplace`). Marketplace z katalogu na
  tym komputerze jest pokazany z powodem („Add it in Agent environment.”). Źródło z danymi logowania w URL
  (użytkownik, hasło, parametr typu `token`) jest pokazane zamaskowane i nigdy nie trafia do planu: worker i gateway
  odrzucają je niezależnie, sprawdzając kanoniczną postać i zdekodowane parametry przed zapisem planu.
  Dotyczy to także wielokrotnie zakodowanych nazw (`%2574oken`); błąd lub przekroczenie granicy dekodowania
  wyklucza źródło. Metadane pozostają zamaskowane również dla pozycji niedostępnych. Zwykłe parametry i kotwice
  dokumentacji nie wykluczają źródła. Undo usuwa marketplace, chyba że
  zatwierdzono z niego plugin (`kept`).
- **Pluginy.** `installed_plugins.json`, `enabledPlugins`, Codex `[plugins."a@b"]`: lista z wersją i powodem
  „Plugins run code. Approve each one in Agent environment.” Import nigdy nie aktywuje kodu: zgoda na dokładne
  pliki zostaje w Agent environment.
- **Grok:** skille tak; pluginy Groka nie są jeszcze wymieniane.

## Serwery MCP

Etap 8 (`ImportLibraryItem.kind = connector`):

- **Źródła.** Claude: `~/.claude.json` (`mcpServers` całego użytkownika i `projects[ścieżka].mcpServers`; przy
  domyślnym domu plik leży obok niego, w `~`, przy `CLAUDE_CONFIG_DIR` w nim). Codex: `[mcp_servers.*]`
  w `config.toml` (`url`, `http_headers`, `env_http_headers`, `bearer_token_env_var`). Klucz pozycji wskazuje
  serwer w pliku (`.claude.json#mcp/<zakres i nazwa>`); katalog `~` jest korzeniem tylko dla serwerów MCP.
- **Skan bez wartości.** Pozycja niesie URL, transport (`http`/`sse`) i miejsca na sekrety: nazwę nagłówka
  i rodzaj, `literal` (wartość jest w pliku) albo `env` (plik wskazuje zmienną, np. `${TOKEN}`; nigdy nie jest
  odczytywana). Serwer stdio jest pokazany z powodem („Runs a command on this computer…”): gateway jest jedynym
  klientem MCP i nie uruchamia procesów. URL z użytkownikiem, hasłem albo parametrami zapytania też zostaje
  poza importem; taki URL jest pokazany zamaskowany (dane użytkownika i wartości parametrów typu `token`), a gateway
  odrzuca go niezależnie od workera przed zapisem planu, na podstawie postaci kanonicznej i zdekodowanych
  parametrów (także fragmentu), z tym samym ścisłym dekodowaniem do czterech warstw co marketplace.
  Zwykłe kotwice dokumentacji pozostają czytelne. Nazwy nagłówków, nazwy zmiennych i pozostały zagnieżdżony tekst metadanych
  przechodzą przez ten sam konstruktor maskujący, również dla serwerów niedostępnych.
  Dostawcy modeli z własnym `base_url` (Codex `model_providers`, Grok `[model.*]`) są pokazani
  z „Add it in Proxies, with its key.”
- **Sekret tylko na potwierdzenie.** Przy nagłówku `literal` właściciel może zaznaczyć „Bring the value of …”
  (domyślnie nie). Gateway zapisuje w pozycji sha256 jednorazowego tokenu (kolumna `confirmation`), wysyła
  `ReadImportSecret` z tokenem, a worker sprawdza klucz, miejsce `mcp`, digest definicji ze skanu i rodzaj
  nagłówka, i odsyła wartość z tym samym tokenem. Gateway przyjmuje ją tylko wtedy, gdy token wraca, a hash,
  który w tej samej transakcji odczytuje i zdejmuje z pozycji (z zablokowanym przebiegiem, jak każdy zapis
  do pozycji biblioteki), się zgadza. Komenda nie trafia do journala ani do pamięci
  powtórek workera, a błędy nie zawierają wartości.
- **Konto.** Wartość od razu trafia do zaszyfrowanych poświadczeń konta `custom` (`SaveConnectorAccount`,
  `CANOPY_SECRETS_KEY`); nigdy do wiersza importu, logu, UI, workera ani modelu. Konto nie ma żadnego dostępu
  (workery, boty), dopóki właściciel go nie nada. Nagłówki bez przeniesionej wartości są wymienione („Enter …
  there.”). Konto z tym samym URL to *Same in Canopy*. Undo usuwa konto, chyba że od importu się zmieniło
  (np. nadano dostęp): wtedy `kept`. Rewizja jest sprawdzana przy zablokowanym koncie w tej samej transakcji,
  która je usuwa i zapisuje pozycję jako `undone`. Gdy rewizja się zmieniła, wynik `kept` zapisuje ta sama
  transakcja sprawdzająca rewizję, przed zwolnieniem blokady konta; błąd pokwitowania cofa wynik.
  Utworzenie konta i pokwitowanie pozycji też są jedną transakcją.

## Wejścia i telefon

Etap 9:

- **Pierwsze uruchomienie (web i desktop).** Wprowadzenie pokazuje **Import from your agents** w przewijanej treści.
  Podaje nazwę komputera i wspólny katalog skilli. **Preview import** otwiera podgląd na wybranym workerze
  lub na innym dostępnym workerze właściciela obsługującym import. Można przejrzeć również same ustawienia.
  Przy braku odpowiedniego workera wprowadzenie podpowiada, jak go przygotować. [Onboarding](onboarding.md)
- **Pusty kompozytor.** Przy włączonych **Tips and examples** pusty **New thread** bez historii raz na załadowanie strony skanuje w tle
  dostępny worker właściciela z `cli_import_v1`. Po wykryciu wątków karta na dole podaje ich liczbę,
  nazwy CLI i komputera. Gdy skan znajduje tylko projekty T3, karta prowadzi do ich wyboru. **Preview import** otwiera wybór danych. Zamknięcie sugestii zapamiętuje przeglądarka.
  Karta nie przesuwa kompozytora i znika przy wysokości okna poniżej 600 px.
- **Workers.** Menu akcji workera tego komputera ma **Import from this computer** (tylko worker z capability,
  nieaktywne offline albo po odwołaniu): otwiera Settings → Import z tym workerem.
- **Set up Canopy.** **Preview import** przy wyborze workera otwiera Settings → Import przed konfiguracją agenta.
  Podgląd wykorzystuje skan z sugestii w tej samej karcie, jeśli ma mniej niż 30 minut. Gdy go brakuje,
  sam uruchamia skan. Wejście bezpośrednio z listy ustawień pozwala uruchomić skan ręcznie.
- **Telefon.** Settings → Import pozwala wybrać worker tego gatewaya z `cli_import_v1`,
  uruchomić Scan computer i przejrzeć źródła. Projekty T3 można zaznaczyć i dodać osobno przed wyborem wątków. Filtry obejmują CLI, 7/30/90 dni lub cały czas,
  szukanie, katalog i subagentów. Zaznaczenie dotyczy całego wyniku, niezależnie od strony
  (po 200 wątków); katalogi można przypisać do istniejącego projektu/workspace'u tego workera,
  pozostawić według propozycji, bez projektu albo pominąć. Import mode wybiera kontynuację
  tam, gdzie możliwa, albo samą historię. Ustawienia i bibliotekę wybiera się jawnie; konflikty
  mają Replace existing / Keep both. Nagłówki sekretów z pliku CLI wymagają osobnego wyboru;
  telefon nie otrzymuje ich wartości. Zmienne środowiska uzupełnia się później w Connectors.
  Skan i wykonanie korzystają z tych samych RPC co web, bez odczytu plików telefonu.
  Import innego połączonego komputera nadal wymaga połączenia z jego gatewayem.
  Ekran pokazuje też przebiegi: postęp (pasek bajtów), podsumowanie,
  bieżący wątek, błąd oraz **Cancel**, **Resume** / **Retry failed** i **Remove imported items** (z potwierdzeniem).
  Lista odświeża się co 3 s, dopóki któryś przebieg trwa, i co 15 s, gdy tylko czeka (paused); web odpowiednio
  co 1,5 s i 10 s, wyłącznie na widocznej karcie, bez ponownego czytania zakończonego otwartego przebiegu. Nieudane pozycje biblioteki też pozwalają ponowić import; przebieg
  anulowany lub cofnięty nie oferuje wznowienia. Po nieudanym przywróceniu **Remove imported items** pojawia się
  ponownie tylko dla pozycji, które pozostały. Etykiety, odcienie i dostępność akcji są wspólne
  (`@canopy/domain/import-look`). Data jest osobnym wierszem, aby długie formaty nie ściskały liczników.

## Strony i zapis

Worker (`apps/worker/src/import/pages.ts`) przy każdej stronie: rozwiązuje `source_key`, sprawdza, że plik
jest co najmniej tak długi jak przy skanie i że sha256 jego pierwszych bajtów (do 64 KiB, długość ze skanu)
się zgadza, i czyta tylko prefiks ze skanu. Kursor to przesunięcie w bajtach początku następnej tury.
Linia bez końca (CLI jeszcze ją pisze) nie wchodzi do importu: `bytes_read` kończy się na ostatnim pełnym
rekordzie. Na końcu źródła kursor wskazuje początek ostatniej tury, więc import tur dopisanych później czyta
ją ponownie; gateway dopisuje do zapisanej tury tylko zdarzenia, których nie miała (krok, który się skończył,
dostaje nowe zdarzenie, bo skrót zakodowanej treści itemu wchodzi do id), i ustawia jej koniec: wynik,
błąd i `provider_turn_ref`, także gdy żaden krok się nie zmienił.

Każda tura (`ImportedTurn`) ma `turn_started`, itemy jako `item_completed` z pełnym stanem i `turn_finished`.
Id tury i zdarzeń to UUIDv5 z id wątku Canopy i id źródła: powtórzona strona daje te same id, gateway pomija
zapisane tury, a ten sam wątek CLI zaimportowany do innego wątku (np. po Remove) dostaje inne id. Tekst
jest maskowany jak w skanie, ale na zdekodowanych wartościach: każde pole tekstowe osobno, a JSON w polu
(argumenty i wyniki narzędzi, także JSON zakodowany jako napis w JSON-ie, do 8 poziomów) wartość po wartości,
więc sekret z `\` albo `"` nie ucieka przez escape. Limity liczone na kodowaniu protobuf, które niesie łącze,
razem z kopertami zdarzeń. Kolejność jest stała: tekst jest najpierw maskowany w całości (JSON zdekodowany
w całości), a dopiero potem skracany, w jednej funkcji (`maskedText`); czytniki nie skracają niczego same.
Co więcej, każdy rekord źródła jest maskowany jako zdekodowane wartości zaraz po odczycie (`maskedRecord`), zanim
czytnik zrobi z niego cokolwiek (diff z treści `Write`, podgląd komendy, patch Codexa, diff i wynik
terminala Groka): dotyczy to czytników Claude, Codexa i Groka.
Pole do 1 MB z dopiskiem „[… N KB shortened on import]”; metadane tury (model, `provider_turn_ref`) do 1 KiB,
błąd do 4000 znaków; zdarzenie itemu do 1,5 MiB
(pola maleją do 16 KiB, potem 1 KiB, a krok nadal za duży, np. z bardzo długą listą zmian, zostaje na swoim
miejscu z notatką „This step is too large to import”); tura do 8 MiB z zapasem na start, koniec i notatkę
(dalsze kroki zastępuje „N more steps of this turn not imported”). Strona to najwyżej 4 MiB plus jedna tura;
tura jest sprawdzana w całości przed dodaniem do strony (za duża zostaje zastąpiona notatką „This turn is too
large to import”), a worker odmawia wysłania strony większej niż 4 MiB + 8 MiB + 64 KiB, więc zawsze mieści się w 32 MiB łącza workera;
`raw_json` zostaje pusty.

Gateway (`apps/gateway/src/imports/ingest.ts`) tworzy wątek raz na pozycję, w jednej transakcji z
`thread_imports` i powiązaniem pozycji (pozycja zablokowana i sprawdzona ponownie): główny, z miejscem z planu,
`settings.permissionMode = ASK`, statusem `idle` i tytułem z CLI (`title_source = user`, bez tytułu
pierwsza wiadomość). Tury mają `trigger = import`, czasy źródła i `provider_turn_ref`. `created_at` wątku
to start pierwszej tury, więc sidebar sortuje go w przeszłość, a `thread_reads` oznacza historię jako
przeczytaną. UI pokazuje turę `import` jak wiadomość użytkownika.

Zapis strony sprawdza w tej samej transakcji, że import nadal trwa (blokady przebiegu i pozycji,
zob. „Blokady”). Potwierdzenie kopii już utworzonej na workerze może zamknąć pozycję podczas pauzy.
Cancel działa także bez aktywnego runnera. W jednej transakcji oznacza pozycje czekające i importowaną jako
`cancelled`, usuwa historię zapisaną przez bieżący import i zwalnia źródło. Strona odczytana po anulowaniu
zostaje odrzucona.

### Blokady

Start i wznowienie pobierają współdzieloną blokadę modułów właściciela, następnie sprawdzają stan Threads.

Start planuje wątki w jednej transakcji z projektami i worktree, które import tworzy lub przejmuje. Odrzucone
mapowanie albo konkurencyjny przebieg cofa je razem z przebiegiem. Transakcja nie czeka na workera. Odpowiedzi
o katalogach (`listDirectory`, `readWorkspaceOrigin`) i worktree (`listGitRefs`) plan bierze z pamięci startu
(`apps/gateway/src/imports/worker-answers.ts`). Gdy którejś brakuje, plan zapisuje wszystkie brakujące pytania
i transakcja zostaje wycofana. Gateway pyta workera poza transakcją i planuje od nowa. Każda próba ma co najmniej
jedną odpowiedź więcej.

Kontynuacja w nowym wątku wybiera instancję i sprawdza worktree u workera poza transakcją. Zapis wątku wybiera
instancję ponownie, przy zablokowanych wierszach `provider_instances`. Gdy instancja zniknęła albo wybór się
zmienił, wątek nie powstaje.
Wyłączenie modułu pod blokadą wyłączną wstrzymuje przebiegi w kolejności ich id, zanim zablokuje wątki.
Operacje importu na kilku tabelach używają `importTransaction` (`apps/gateway/src/imports/locks.ts`).
Helper:

1. wylicza pełny zbiór wierszy, które transakcja może zmienić: podane przebiegi i przebiegi podanych pozycji,
   wszystkie pozycje tych przebiegów i wszystkie pozycje dotkniętych wątków (także `superseded`), wątki tych pozycji;
2. blokuje je przed jakimkolwiek zapisem, jednym zapytaniem na tabelę, w stałej kolejności: `import_runs`, potem
   `import_items`, potem `threads`, każde `SELECT … WHERE id = ANY($1) ORDER BY id FOR UPDATE`;
3. pod blokadami liczy zbiór ponownie; gdy urósł (np. w międzyczasie powstało dopisanie do wątku), zaczyna
   transakcję od nowa (do 5 razy).

Treść transakcji zmienia tylko zablokowane wiersze i to, co należy do zablokowanego wątku (tury, zdarzenia,
`thread_imports`) oraz ustawienia i elementy biblioteki zablokowanego przebiegu (`import_library_items`): każdy
zapis do nich (`setLibraryStatus`, `failLibraryItem`) blokuje najpierw swój przebieg. Wieloetapowe zmiany stanu (wznowienie, błąd pozycji z usunięciem pustego wątku, cofnięcie)
to jedna transakcja, bez zapisów w trybie autocommit pomiędzy.

Tryb `history` (`thread_imports.mode`): gateway odrzuca `SendMessage`, a miejsce kompozytora zajmuje
„Imported from … as history” z **Continue in a new thread** i odnośnikiem do importów.

## Claude

`apps/worker/src/import/claude-index.ts` i `claude-history.ts`:

- **Gałęzie.** Plik sesji jest drzewem: wpis wskazuje rodzica (`parentUuid`, po kompaktowaniu
  `logicalParentUuid`); węzłami są wszystkie wpisy z `uuid`, także `attachment`. Aktywna gałąź prowadzi od
  liścia z ostatniego `last-prompt.leafUuid` (inaczej najnowszego wpisu) w dół do najnowszego potomka i w górę
  do korzenia. Odgałęzienia bez promptu (równoległe wyniki narzędzi, postęp) należą do rozmowy; odgałęzienie
  z promptem to porzucona edycja lub cofnięcie: nie jest importowane, strona dostaje ostrzeżenie
  „N earlier branches not imported”. Przejścia są iteracyjne, ze zbiorem odwiedzonych: wpis, który jest
  własnym przodkiem (pętla `parentUuid`), kończy import tej sesji błędem „… point to each other in a loop”,
  zamiast zablokować workera; pętla w porzuconym odgałęzieniu po prostu się kończy.
- **Tury.** Turę zaczyna prompt użytkownika albo komenda (`<command-name>` → `/nazwa argumenty`). Nie są
  promptami: wyniki narzędzi, `isMeta`, `isCompactSummary`, `<local-command-*>`, `<task-notification>`,
  „[Request interrupted by user…”.
- **Itemy.** Bloki `text` i `thinking` (id `<message id>:<index>`), `tool_use` przez mapowanie adaptera
  (`content-mapping.ts`), wynik z `tool_result`. `Task`/`Agent` to item `subagent` z wynikiem; jego kroki
  z `<sesja>/subagents/agent-*.jsonl` (`meta.json.toolUseId`, do 32 MB) mają `parent_item_id` = wywołanie.
  Subagenci zapisani w pliku sesji (starszy format) nie są importowani: ostrzeżenie.
- **Kompaktowanie.** `compact_boundary` daje `context_compaction` z podsumowaniem z następnego wpisu
  `isCompactSummary` i licznikami `preTokens` oraz `postTokens` z `compactMetadata`, jeśli są
  obecne. Ręczne `/compact` jest osobną turą, automatyczne zostaje w bieżącej.
- **Koniec tury.** „[Request interrupted by user…” → `interrupted`, `isApiErrorMessage` → `failed` z tekstem
  błędu, inaczej `completed`; niedokończone narzędzia → item `interrupted`.
- **Pomijane wpisy:** `api-request*`, `atis-latch`, `queue-operation`, `cost-state`, `file-history-snapshot`,
  `last-prompt`, `mode`, `pr-link`, tytuły. Niepoprawne linie są liczone („N lines could not be read”).

Sprawdzone na prawdziwych sesjach Claude (bez zapisu i bez wypisywania treści): ten komputer 357 sesji, 2537 tur,
85 888 itemów, 0 błędów, 1 sesja z porzuconą gałęzią; Mac Studio 116 sesji, 297 tur, 20 187 itemów, 0 błędów.

## Protokół

Capability `cli_import_v1`; `WORKER_LINK_PROTOCOL` się nie zmienia. Komendy importu są nietrwałe: nigdy
z outboxa ani journala ([protocol.md](protocol.md#komendy-gateway--worker)).

| Komenda | Wynik | Etap |
|---|---|---|
| `ScanImportSources { agent_clis, config_version? }` | `CommandResult.import_scan`: `ImportRoot[]`, `ImportThreadSummary[]`, `truncated`, `skipped` | 1 |
| `ReadImportPage { source_key, snapshot, cursor, thread_id, max_bytes }` | `CommandResult.import_page`: `ImportedTurn[]`, `next_cursor`, `done`, `warnings`, `skipped_lines`, `bytes_read`, `title` | 2 |
| `AdoptImportedSession { source_key, snapshot, profile_id, replace }` | `CommandResult.imported_session_id` | 3 |
| `RemoveImportedCopy { agent_cli, profile_id, session_id }` | — | 3 |

Zapis dodatkowych katalogów Claude wymaga capability `cli_import_directories_v1`. Gateway sprawdza właściciela i oczekiwaną wersję konfiguracji. Worker wykonuje skan dla wskazanej wersji.

UI API (`proto/canopy/ui/v1/cli_import.proto`): `ScanImport`, `ListImportCandidates`, `StartImport`,
`ListImportRuns`, `GetImportRun`, `CancelImportRun`, `ResumeImportRun`, `UndoImportRun`, `ContinueImportedThread`. `ui.Thread.import`
(`agent_cli`, `mode`, `imported_at`) oznacza zaimportowany wątek. Metody nie są trasowane do połączonych
komputerów.

## Codex

`apps/worker/src/import/codex-history.ts` prowadzi rollout przez mapper adaptera Codexa
(`CodexEventMapper`, ten sam co dla wątków na żywo, oraz `threadItem` i `decodeResponseItem`):

- **Tury:** `task_started` … `task_complete` (z `error` → `failed`) albo `turn_aborted` → `interrupted`;
  `provider_turn_ref` = id tury Codexa, `model` z `turn_context`. Rekordy przed pierwszą turą
  (`session_meta`) nie tworzą tury; pusta tura jest pomijana.
- **Nowsze rollouty:** `event_msg item_completed` przez mapper (wiadomości, rozumowanie jako
  `reasoning.summary`, komendy z wynikiem, zmiany plików, MCP, wyszukiwanie, subagenci); `UserMessage` daje
  prompt tury, nie item. Surowe `response_item` dają wywołania powłoki bez itemu i komórki trybu kodu, na końcu
  tury jak na żywo.
- **Starsze rollouty** (bez `item_completed`): prompt z `event_msg user_message` (bez `task_started` otwiera
  turę), odpowiedzi z `response_item message` asystenta, rozumowanie z podsumowań `response_item reasoning`,
  komendy z `function_call` i wyniku przez mapper. `compacted` daje `context_compaction` tylko w rolloutach
  bez itemów (nowsze zapisują kompaktowanie także jako item).
- Wstrzyknięty kontekst Codexa (`<environment_context>`, `<user_instructions>`, `# AGENTS.md` …) nie jest
  promptem.

Odstępstwo od projektu: zamiast pomocniczego app-servera na kopii rolloutu starsze formaty czyta własne
mapowanie z testem na syntetycznym rolloucie; wynik jest deterministyczny i nie uruchamia CLI.

Sprawdzone na prawdziwych rolloutach (bez zapisu i bez wypisywania treści): ten komputer 366 wątków, 1093 tury,
165 632 itemy, 317 kompaktowań, 0 błędów; Mac Studio 30 wątków, 295 tur, 18 916 itemów, 0 błędów.

## Grok

`apps/worker/src/import/grok-history.ts`:

- **Źródło.** `updates.jsonl` (log ACP sesji) przez mapper adaptera Groka (`GrokEventMapper`, ten sam co na
  żywo), z pełnymi aktualizacjami narzędzi (wejście, wynik, diff, stan). Bez tego logu: `chat_history.jsonl`
  (prompty z `prompt_index`, odpowiedzi, wywołania narzędzi z wynikiem z `tool_result`; zaszyfrowane
  rozumowanie pomijane). Snapshot skanu dotyczy tego samego pliku.
- **Tury.** `user_message_chunk` otwiera turę (prompt z kolejnych fragmentów, model z `_meta.modelId`);
  `_x.ai/session/update turn_completed` kończy ją: `end_turn` → `completed`, `cancelled` → `interrupted`,
  inne → `failed`. Sesje interaktywne nie logują promptów w `updates.jsonl`: treść przed promptem tworzy
  turę bez promptu, a koniec wyznacza `turn_completed`. `provider_turn_ref` = id sesji (ACP Groka nie forkuje).
- **Puste sesje.** Mała sesja bez żadnej treści rozmowy jest w skanie `empty`; import, który nie dał żadnej
  tury, nie zostawia pustego wątku (ostrzeżenie „Nothing to import”).
- **Natywnie.** Kopia trafia do trwałego katalogu sesji instancji
  `<data_dir>/grok/<instancja>/sessions/<zakodowany cwd>/<id>/`, który każdy proces Groka podpina jako
  `GROK_HOME/sessions`. Kopia to sesja dokładnie w chwili skanu: skan zapisuje snapshot logu ACP i osobno
  snapshot `chat_history.jsonl` (rozmiar i sha256 pierwszych 64 KiB); kopia obu plików kończy się na tych
  rozmiarach (pełne rekordy), więc ani prompt, ani dłuższa odpowiedź dopisana po skanie do niej nie trafia. Manifest
  zapisuje oba snapshoty: kopia z innego skanu (choćby tylko dłuższa historia czatu) jest tworzona od nowa. Do
  tego `summary.json`, `prompt_context.json`, `system_prompt.txt`, `tool_definitions.json`; wszystko zamaskowane
  jak u Claude, zapis i manifest też. Pozostałe pliki (zdarzenia, punkty cofania, logi terminala, `*.lock`) zostają. Sesja
  bez `chat_history.jsonl` albo bez jego snapshotu (skan starszego workera) kontynuuje w nowym wątku.
  `provider_thread_id` = id sesji; pierwsza tura w Canopy
  robi `session/load`. Każdy plik sesji czyta się w domu Groka bez dowiązań (także `chat_history.jsonl`).
- **Has new turns** porównuje rozmiar pliku historii ze snapshotu, a nie sumę plików sesji.

Odstępstwo od projektu: historia pochodzi z odczytu `updates.jsonl` przez mapper adaptera, a nie z odtworzenia
`session/load` w pomocniczym procesie; wynik jest ten sam, bez uruchamiania CLI na danych użytkownika.

Sprawdzone na prawdziwych sesjach (bez zapisu i bez wypisywania treści): Mac Studio 22 sesje, 6 tur,
391 itemów, 0 błędów (pozostałe sesje bez treści rozmowy); na tym komputerze jedna sesja bez historii.

## Model danych

Migracja `0093_cli_imports`:

- `turns.trigger` dopuszcza `import` (`hops = 0`).
- `import_runs`: właściciel, worker, `status` (`running | paused | completed | failed | cancelled | undone`),
  `mode`, `already_imported`, błąd i czasy. Indeks `import_runs_active`: jeden przebieg na workerze.
- `import_items`: pozycja w przebiegu, CLI, `root_id` i `native_id` (stała tożsamość źródła), `source_key`,
  tytuł, katalog, snapshot, cel (`projectId`, `workspaceId`, `cwd`, `mode`), stan, kursor, wątek, liczby tur
  i bajtów, ostrzeżenia; `superseded`, gdy późniejszy przebieg kontynuuje ten sam wątek. Indeks `import_items_source`: jedno żywe źródło
  (`pending | importing | done | failed`) na właściciela i workera.
- `thread_imports`: wątek, pozycja, CLI, `native_id`, `mode` (`native | history`), wersja CLI źródła.

Migracja `0242_t3_history_import` dopuszcza źródło `t3` w trybie historii. Migracja `0243_t3_import_metadata` zapisuje źródłowego agenta i gałąź oraz dopuszcza ustawienia T3 w bibliotece.
Migracja `0238_cli_import_agents` dopuszcza identyfikatory źródeł Antigravity, Pi i Oh My Pi. Pi i Oh My Pi mogą mieć historię ACP przed skonfigurowaniem instancji. Powiązanie wątku z wpisem importu tego samego źródła ogranicza ten wyjątek do historii.

## Bezpieczeństwo

- **Właściciel.** Skan i lista tylko dla workera, którego `owner_user_id` to bieżący użytkownik; współdzielony
  worker (bez właściciela) jest odrzucany.
- **Ścieżki.** Worker wyznacza korzenie: domy CLI urządzenia
  (domy i katalogi sesji opisane w sekcji „Formaty”, w tym `CLAUDE_CONFIG_DIR`, `CODEX_HOME` i `GROK_HOME`), `home_path` instancji
  oraz `userConfiguration.sourcePath` i dodatkowe katalogi Claude zapisane przez właściciela (z rozwinięciem `~` na workerze),
  po realpath i bez duplikatów. Wątek wskazuje `source_key`: id korzenia, ścieżka względna i HMAC kluczem
  `<data_dir>/import/key` (0600), który nie opuszcza workera. Przy każdym odczycie worker sprawdza podpis,
  korzeń i rodzaj wpisu. Pliki sesji pozostają wewnątrz korzenia po sprawdzeniu każdego elementu ścieżki. Dla T3 podpis wiąże nazwę bazy, format i identyfikator wątku. Dla dowiązanego katalogu skilla worker sprawdza także jego cel.
  Te same korzenie chronią natywne sesje przed purge jeszcze przed powstaniem manifestu kopii.
  Niepoprawny korzeń blokuje kasowanie natywnej historii, ale nie skan pozostałych źródeł;
  lista oznacza go jako niedostępny.
- **Odczyt plików sesji CLI.** Przy odczycie plików i indeksów sesji przez czytnik plikowy (np. `summary.json`)
  żaden katalog pod korzeniem ani sam plik nie może być dowiązaniem, a plik musi być zwykłym plikiem
  (FIFO czy urządzenie pod znaną nazwą jest odrzucane przed otwarciem); plik otwiera się z `O_NOFOLLOW | O_NONBLOCK`,
  a po otwarciu worker sprawdza, że ścieżka nadal wskazuje ten sam i-węzeł bez dowiązań, a deskryptor
  (`/proc/self/fd` na Linuksie) leży w korzeniu. Dowiązanie podłożone albo podmienione w trakcie nie czyta nic.
- **Baza T3.** Worker otwiera bazę SQLite tylko do odczytu. Sprawdza zwykłe pliki bazy i dziennika WAL oraz ich tożsamość przy odczycie. Przy pobieraniu strony porównuje sumę kontrolną transkryptu z podglądem. Odczyt dowiązanych skilli opisuje sekcja „Skille i pluginy”.
- **Tylko odczyt.** Deskryptor otwierany do odczytu, bez blokad CLI (`*.lock`) i bez uruchamiania CLI na
  katalogach użytkownika. Test porównuje treść i czasy modyfikacji drzewa przed i po skanie.
- **Maskowanie** (`masking.ts`, `secret-matcher.ts`). Przed wysłaniem czegokolwiek z workera:
  - dokładne wartości, które worker widzi w plikach logowania (`.credentials.json`, `auth.json`: wszystkie
    wartości) oraz wartości pod kluczami typu `env`, `token`, `key`, `header`, `auth`, `secret` w ustawieniach
    i konfiguracji CLI (`settings.json`, `settings.local.json`, `config.toml`, `settings.json` Groka, MCP
    z `~/.claude.json`), plus zmienne instancji; każda także bez cudzysłowów i schematu (`Bearer …`, `Basic …`
    z rozkodowanym `user:hasło` i hasłem, `token …`); od 12 znaków, najwyżej 10 000 wartości (więcej: komenda kończy
    się błędem `IMPORT_TOO_MANY_SECRETS` bez żadnej wartości w treści, nic nie jest maskowane częściowo);
    każda wartość także w postaci z tekstu JSON (raz i dwa razy z escape). Szuka ich jeden automat
    Aho–Corasick w jednym liniowym przejściu;
  - formaty tokenów z charakterystycznym prefiksem (klucze `sk-ant-`, `sk-`, `xai-`, tokeny GitHub, AWS, Slack,
    Google, GitLab, npm, JWT) skanem liniowym po ciągach znaków tokenu, klucze prywatne PEM parowaniem znaczników
    `BEGIN`/`END`; `BEGIN` bez `END` maskuje resztę pola, `END` bez `BEGIN` wszystko przed nim; w URL-ach dane
    użytkownika i wartości parametrów o nazwach typu `token`, `key`, `secret`, `auth`, `sig`, `code`.
    Wspólny parser WHATWG sprawdza kanoniczną postać oraz zdekodowane nazwy i wartości parametrów
    (także `%74oken` i `%2574oken`), query i fragment. Nazwy i wartości są ściśle dekodowane do czterech razy;
    błędne kodowanie lub dalsze zakodowane warstwy wykluczają URL z importu. Sekret w nazwie parametru ukrywa też nazwę.
    Klasyfikacja dotyczy tylko par `nazwa=wartość` i pełnych członów nazwy (podkreślenie, myślnik, kropka,
    camelCase), więc `#authentication`, `#code-quality` i `?design=compact` zostają czytelne. `code` jest
    zawsze traktowany jak poświadczenie, także dla krótkich wartości i wartości z kropką; znane sekrety
    w wartościach są zawsze sprawdzane. Obejmuje skrócone HTTPS,
    tabulatory i podziały wiersza ignorowane przez parser, odwrotne ukośniki, długie userinfo
    i adresy git/SSH; stały użytkownik `git` bez hasła jest dozwolony. Przy niejednoznacznych offsetach
    lub błędnym adresie z podejrzanym authority/parametrem maskowany jest cały adres. Authority jest sprawdzane
    przed podziałem na tokeny: niepoprawny token hosta bez `@` ukrywa adres od schematu do następnego `@`
    w polu, także przez podziały wiersza, a bez `@` do końca wiersza. Poprawny host nie uruchamia tej reguły,
    więc adres dokumentacji przed kontaktem e-mail w prozie zostaje czytelny. Wartość parametru poświadczenia
    kończy dopiero `&` lub `#`; spacja lub cudzysłów rozszerza maskowanie do końca wiersza, a podział wiersza
    do końca pola. Te same reguły dotyczą Markdown i JSON;
  - wszystkie teksty pozycji ustawień i biblioteki (nazwa, wartość, szczegół, powód, ostrzeżenia) przechodzą
    przez to samo wejście, także pozycje pokazane jako nieimportowalne;
  - widoki zdekodowane: każde pole jest też sprawdzane po zdjęciu escape'ów JSON (`\"`, `\\`, `\/`, `\n` itd.,
    `\uXXXX` z parami surogatów) do 3 razy. Sekret znaleziony tylko tam nie ma pewnego miejsca w oryginale,
    więc całe pole zastępuje `[hidden: contained a credential]` (fail closed);
  - jedno wejście: `maskText`, `maskJson`, `maskedRecord`. Czytniki maskują cały sparsowany rekord, zanim
    wezmą z niego prompt, tytuł czy podgląd; przycinanie, łączenie białych znaków i cięcie są dopiero potem
    (`previewOf` w skanie przyjmuje rekord, nie tekst). Klucze obiektów są maskowane jak wartości, a gałąź JSON
    w `maskText` zawsze kończy się sprawdzeniem całego pola (także widoków zdekodowanych);
  - całe wiadomości, nie kawałki: CLI zapisuje jedną wiadomość w częściach (Grok strumieniuje prompt, odpowiedź
    i rozumowanie w kawałkach, Claude Code zapisuje każdy blok wiadomości jako osobny wpis, a części treści
    są łączone w jeden tekst). Maskowanie każdej części osobno rozcina klucz (nagłówek w jednej, treść w następnej)
    i zostawia treść klucza. Dlatego:
    - w obrębie rekordu napisy i klucze są dodatkowo sprawdzane złączone liniami w kolejności dokumentu; sekret,
      który przechodzi przez granicę dwóch napisów, ukrywa każdy z nich w całości;
    - kawałki strumienia (Grok) i bloki tekstu i rozumowania (Claude) trafiają do itemów w postaci z CLI,
      a `finish()` maskuje całą turę: najpierw prompt i pola itemów złączone w kolejności (sekret przez granicę
      pól ukrywa te pola), potem każde pole osobno. Podgląd skanu Groka łączy kawałki pierwszego promptu przed
      maskowaniem;
    - rekordy, z których czytnik robi coś więcej (diff, komendę, wynik narzędzia), są maskowane przed tym
      przekształceniem jak dotąd. Codex zapisuje każdą wiadomość, rozumowanie i wywołanie w jednym rekordzie.

  Słowa typu `token = …` zostają: są częste w kodzie. Skan nie wysyła odpowiedzi agenta, wyników narzędzi ani
  rozumowania.
- **Limity.** Skan: 20 000 wątków, do 20 s na katalog CLI i łącznie do 100 s na wyszukiwanie wątków (potem `truncated`), pliki do 4 MB dla JSON-ów pomocniczych;
  długi skan oddaje pętlę zdarzeń co 50 wątków, żeby łącze z gatewayem żyło.

## Testy

- **Fixtures** (`apps/worker/src/import/fixtures/homes/<cli>/<wersja>`): generuje je
  `bun apps/worker/src/import/fixtures/generate.ts` z zainstalowanych CLI i atrapy modelu
  (`fake-model.ts`: Anthropic Messages, OpenAI Responses, Chat Completions ze strumieniowaniem). Scenariusze:
  Claude — narzędzie Bash, rozumowanie, subagent, `/compact`, tura po kompaktowaniu, druga sesja w innym
  katalogu; Codex — `exec_command`, wznowienie z rozumowaniem, drugi wątek; Grok — `run_terminal_command`
  i wznowienie z rozumowaniem. Tymczasowy HOME nie może leżeć w repozytorium Git (Claude czytałby jego
  instrukcje); ścieżki zastępuje `/home/user`, adres atrapy `http://127.0.0.1:9`. `install.ts` instaluje je
  w HOME testu.
- **Adapter** (`apps/worker/src/import/scan.test.ts`): liczby i metadane trzech CLI, nienaruszone drzewo,
  brak treści rozmowy w wyniku, maskowanie (sekret z `auth.json` innego CLI i format `sk-ant-`), przypadki
  syntetyczne (urwane i niepoprawne linie, pusty plik, nowsza wersja, brak katalogu, dowiązanie do pliku
  spoza korzenia, katalog Groka z samym `summary.json`), podrabiane i obce `source_key`.
- **T3 Code** (`apps/worker/src/import/t3-history.test.ts`, `tests/integration/import-t3.test.ts`). Testy projektów i ustawień znajdują się w `tests/integration/import-t3-projects.test.ts` i `tests/integration/import-t3-settings.test.ts`. Testy odtwarzają obie generacje tabel SQLite, aktywny WAL i rozwidlenia. Integracja sprawdza ponowienie importu, załączniki, przypisanie projektu i worktree, wybór dostawcy i cofnięcie importu. [Migracja historii w T3 Code](https://github.com/pingdotgg/t3code/blob/d8b9253d14f965855b58b7ab20401e836a942f18/docs/user/thread-migration.md)
- **Maskowanie** (`apps/worker/src/import/masking.test.ts`): sekret w każdym kodowaniu JSON (raz, dwa razy,
  `\uXXXX`, pary surogatów, `\/`) w komendach i diffach, całe pole ukryte, gdy sekret jest tylko w widoku
  zdekodowanym, PEM bez końca, limit wartości, tytuły i podglądy trzech CLI maskowane przed łączeniem białych
  znaków, koszt liniowy (1 MiB znaczników bez końca i prefiksów tokenów przy 10 000 wartości).
- **Klucz w częściach** (`apps/worker/src/import/split-secrets.test.ts`): wygenerowany klucz RSA podzielony
  na nagłówek, treść pociętą w przypadkowych miejscach i stopkę, w kawałkach promptu, odpowiedzi i rozumowania
  Groka, w częściach treści historii Groka, w częściach promptu i w osobnych wpisach jednej wiadomości Claude
  (tekst i rozumowanie), w częściach wiadomości i rozumowania Codexa oraz w rekordzie kopii natywnej; nigdzie
  w skanie ani w stronach nie ma 16 kolejnych znaków treści klucza. Także dane logowania jako klucz obiektu
  i sekret za escape'em obok zamaskowanego pola.
- **Środowisko testów integracyjnych** (`tests/integration/support/imports.ts`): fixture ma własny syntetyczny
  login każdego CLI (Claude `.credentials.json`, Codex i Grok `auth.json`) i nie zależy od loginu ani kluczy API
  maszyny. Po każdym teście `restore()` przywraca worker online i zwykły rozmiar strony, także gdy test padł.
  Testy pauzy i anulowania odłączają worker deterministycznie przed wskazaną stroną (`offlineAtPage`, hak
  `beforePage` runnera), zamiast ścigać się z runnerem.
- **Integracja** (`tests/integration/import-scan.test.ts`): skan przez łącze workera, filtry, grupy
  i propozycje projektów, kanarek sekretu nieobecny w odpowiedziach, odmowy (obcy worker, brak capability,
  nieznany skan, worker offline).
- **Adapter Claude** (`apps/worker/src/import/claude-history.test.ts`): wszystkie tury fixture i te same id
  przy podziale na strony, aktywna gałąź, przerwanie, błąd API, niepoprawna linia, równoległe wyniki narzędzi,
  zmienione źródło.
- **Integracja Claude** (`tests/integration/import-claude.test.ts`): pełna oś czasu jako historia (narzędzie,
  rozumowanie, subagent z krokami, kompaktowanie), czasy źródła, odmowa wiadomości, nienaruszone pliki;
  ponowny import i ponowne strony bez duplikatów; pauza po odłączeniu workera i dokończenie od kursora;
  Remove; maskowanie kanarka w zdarzeniach, itemach, turach i pozycjach; zmienione źródło psuje tylko swoją
  pozycję; cudzy przebieg niewidoczny; klucz spoza skanu niczego nie wybiera.
- **Wznowienie z prawdziwym Claude Code** (`apps/worker/src/import/claude-resume.test.ts`, bez loginu):
  kopia fixture w prywatnym domu, tura przez `ClaudeThreads` z atrapą modelu; żądanie zawiera historię tak,
  jak Claude ją odtwarza (podsumowanie kompaktowania i tury po nim), pliki CLI są nietknięte, tura trafia
  do kopii.
- **Integracja kontynuacji** (`tests/integration/import-claude-continue.test.ts`, atrapa Claude Code
  `fixtures/instance-claude.ts`): import natywny, tura w Canopy uruchamia `--resume` importowanej sesji
  w `<data_dir>/claude-home`; Continue in a new thread niesie notatkę w instrukcjach; nowe tury CLI trafiają
  do tego samego wątku i kopii; Undo usuwa kopie nieużyte i zostawia kopię wątku z turą z Canopy.
- **Blokady** (`tests/integration/import-locks.test.ts`, SQLite): 40 rund, w każdej naraz i w losowej
  kolejności utworzenie dopisania, Undo, Cancel, Resume, zapis strony, błąd i koniec pozycji oraz zwolnienie usuniętych
  wątków na tych samych wątkach; żadnego błędu blokady, każdy wątek ma dokładnie jedną żywą pozycję, a `last_seq`
  zgadza się ze zdarzeniami. Undo przebiegu, którego wątek kontynuował późniejszy import, jest odrzucane bez zmian.
- **Adapter Codex** (`apps/worker/src/import/codex-history.test.ts`): tury, komenda z wynikiem i te same id
  przy podziale na strony; syntetyczny starszy rollout (bez `item_completed`): wiadomości, rozumowanie,
  wywołanie powłoki, kompaktowanie, przerwana i nieudana tura, niepoprawna linia.
- **Wznowienie z prawdziwym Codexem** (`apps/worker/src/import/codex-resume.test.ts`, bez loginu): kopia
  w prywatnym `CODEX_HOME`, `thread/resume` po id w prawdziwym app-serverze z atrapą modelu; żądanie zawiera
  oba wcześniejsze prompty i wynik narzędzia.
- **Integracja Codex** (`tests/integration/import-codex.test.ts`, atrapa app-servera
  `fixtures/instance-codex.ts`, która wznawia też prawdziwy układ rolloutów): historia bez echa promptu,
  komenda z wynikiem, rozumowanie, nietknięte rollouty; import natywny z kopią i `thread/resume` przy turze
  w Canopy.
- **Live** (`apps/worker/src/import/resume.live.test.ts`, `CANOPY_LIVE=1` z CLIProxyAPI): sesja zrobiona
  prawdziwym CLI poza Canopy zapamiętuje słowo, import kopiuje ją do prywatnego domu, wznowiona tura
  z prawdziwym modelem je podaje; pliki użytkownika nietknięte. Claude Code, Codex i Grok.
- **Adapter Grok** (`apps/worker/src/import/grok-history.test.ts`): tury, polecenie terminala z wynikiem,
  rozumowanie i te same id przy podziale; sesja interaktywna bez promptów (koniec po `turn_completed`,
  anulowana tura, niepoprawna linia); sesja tylko z `chat_history.jsonl`.
- **Wznowienie z prawdziwym Grokiem** (`apps/worker/src/import/grok-resume.test.ts`, bez loginu): kopia
  w katalogu sesji instancji, `session/load` przez ACP z atrapą modelu; żądanie zawiera oba wcześniejsze
  prompty i odpowiedź.
- **Integracja Grok** (`tests/integration/import-grok.test.ts`, atrapa ACP `fixtures/instance-grok.ts`, która
  ładuje też prawdziwy układ katalogów sesji): historia z poleceniem i wynikiem, nietknięte sesje; import
  natywny z kopią i `session/load` przy turze w Canopy.
- **Wydajność** (`scripts/bench/import-performance.test.ts`, poza wymaganym CI): wygenerowana sesja Claude
  (`CANOPY_IMPORT_PERF_MB`, domyślnie 160 MB, głównie cache żądań): skan poniżej 2 s, kilka stron, przyrost
  pamięci poniżej 400 MB. Lokalnie: 160 MB w 2,5 s, +68 MB (maskowanie z widokami zdekodowanymi i sprawdzaniem złączonych pól).
