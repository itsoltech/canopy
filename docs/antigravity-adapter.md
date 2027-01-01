# Antigravity CLI przez ACP

Status (2026-12-30, kod źródłowy). [Narzędzia MCP](#sesje-i-narzędzia) pozostają
widoczne dla modelu po powiadomieniu o zmianie katalogów roboczych. Adapter
rozpoznaje też wywołania przez `call_mcp_tool`. Dostępność w kanałach zależy od
[wydania](release.md).

Status (2026-12-24, kod źródłowy). Worker zamyka blok rozumowania także wtedy,
gdy Antigravity podaje `messageId`. Kolejne fragmenty z tym samym identyfikatorem
tworzą jeden blok do wywołania narzędzia, zmiany identyfikatora, początku odpowiedzi
lub przyjęcia dodatkowej wiadomości użytkownika. Zakończone bloki znikają z licznika
aktywnej pracy jeszcze w trakcie tury. Dostępność zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Po [zmianie worktree lub projektu](worktrees.md#zmiana-worktree-przez-agenta) Antigravity otrzymuje historię wątku z Canopy w nowej sesji ACP w katalogu docelowym. Dostępność zależy od [wydania](release.md).

Aktualizacja (2026-12-07, kod źródłowy). Synchronizacja skilli CLI urządzenia
rozpoznaje migrację Antigravity CLI 1.5+ do `~/.gemini/config/skills` (zarówno po
symlinku `~/.gemini/antigravity-cli/skills -> ~/.gemini/config/skills`, jak i po
znaczniku `~/.gemini/config/.migrated` przy braku starej ścieżki) i przenosi
niezmienione wpisy własności w dzienniku `skills.json` bez fałszywego konfliktu.
Obce symlinki oraz edytowane lokalnie kopie nadal są odrzucane lub zgłaszane jako
konflikt. Ochrona nakładania katalogów obejmuje również `~/.gemini/config`, a zgoda
na odczyt skilla w trybie Read only akceptuje ścieżkę przez `config/skills` procesu.

Aktualizacja (2026-12-07, kod źródłowy). Antigravity obsługuje steer w trakcie
trwającej tury (capability `acp_steer_v1`): worker przekazuje kolejny `session/prompt`
do aktywnej sesji ACP, zapisuje wiadomość użytkownika na osi czasu tury i sumuje
rozdzielone zużycie tokenów z przekazanej i końcowej odpowiedzi CLI. Podczas
oczekującej karty zgody CLI odrzuca steer, więc kompozytor i kolejka kierują
wiadomość na następną turę.

Aktualizacja (2026-12-05, kod źródłowy). Picker `$` w kompozytorze Antigravity
pokazuje skille z prywatnego katalogu instancji i bieżącego projektu.
[Konfiguracja i skille](#konfiguracja-i-skille)

Aktualizacja (2026-12-05, kod źródłowy). Canopy pokazuje pule limitów konta
Antigravity od CLI 1.5.22. Podgląd w sidebarze pokazuje wszystkie aktywne pule
procentowe zgłoszone przez CLI. [Limity planu](provider-accounts.md#limity-planu-i-dodatkowe-użycie)

Status (2026-11-29). W **Settings → Workers → Agent CLIs** właściciel może
zainstalować Antigravity i aktualizować natywne CLI na wybranym workerze.
Dostępność w kanałach wynika z [promocji wydań](release.md).

Aktualizacja (2026-11-28). Przy zmianie instancji lub dostawcy na Antigravity
worker otwiera nową sesję przez `session/new` i wybiera ustawienia docelowego
procesu ACP. Do pierwszej wiadomości dołącza widoczną historię wybraną przez
gateway. Natywna baza rozmów i artefakty pozostają na profilu źródłowym.
[Zmiana dostawcy](thread-provider-switching.md)

Status (2026-11-25). Worker obsługuje wątki Google Antigravity przez ACP v1
i sprawdza logowanie urządzenia przez krótkotrwałą sesję ACP. Szacuje również
koszt tokenów Antigravity według stawek API modeli Gemini i Claude.
Wymaga `agy` z linii 1.x od wersji 1.5.16, która udostępnia używane przez
Canopy ustawienia izolacji i zgód. Dostępność w kanałach wynika z [promocji wydań](release.md).

## Uruchomienie na workerze

1. Wybierz **Install** przy Antigravity w Agent CLIs lub użyj instalatora Google na komputerze workera. Na Linuksie i macOS trafia on domyślnie do `~/.local/bin/agy`, a w Windows do `%LOCALAPPDATA%\agy\bin\agy.exe`. Worker wyszukuje `agy` w PATH i obsługuje ścieżkę wskazaną dla instancji. Dostępność ACP można sprawdzić przez `agy --version` i `agy acp --help`. [Pobieranie CLI](https://antigravity.google/download#antigravity-cli)
2. Zaloguj się na tym komputerze przez `agy acp --login` jako użytkownik systemowy, który uruchamia worker. Możesz też ustawić sekretną zmienną `GEMINI_API_KEY` natywnej instancji. Przy wyłączonym logowaniu urządzenia wymagany jest klucz. [Logowanie do ACP](https://antigravity.google/docs/ide/extensions/acp/#authentication)
3. Wybierz Antigravity i model przy tworzeniu wątku. Wbudowaną instancję `antigravity/native` można włączyć dla wybranego workera w Settings → Providers. Worker odczytuje modele i poziomy rozumowania z opcji sesji ACP bez wysyłania promptu.

Wersja oferowana w Agent CLIs pochodzi z manifestu Google dla systemu
i architektury workera. Dla rozpoznanej binarki w domyślnej lokalizacji
**Update** uruchamia `agy update` przez jej pełną ścieżkę, a potem sprawdza
wersję. Gdy Google wyda nowszą wersję w czasie oczekiwania, ponów sprawdzenie.
Skrypty pośredniczące, kopie w innych katalogach i instalacje zarządzane przez
obraz kontenera aktualizuje ich właściciel. [Instalator dla Linuksa i macOS](https://antigravity.google/cli/install.sh) · [Instalator dla Windows](https://antigravity.google/cli/install.ps1)

Jeśli terminal jest już zalogowany, odśwież konto przy instancji Antigravity.
Gdy lista modeli była niedostępna przed logowaniem, worker pobierze ją ponownie
po potwierdzeniu dostępu. [Status kont dostawców](provider-accounts.md)

**Settings → Providers → Antigravity** pokazuje pozostały procent dla każdej
puli i termin resetu, jeśli CLI go podaje. Wskaźnik **Provider limits** w pasku
bocznym pokazuje najniższy pozostały procent. Po rozwinięciu pokazuje odczyty
według puli z dostępnych workerów. Dane dotyczą logowania urządzenia.

## Sesje i narzędzia

Worker uruchamia osobny proces `agy acp --process-per-session` dla wątku.
`@canopy/acp` obsługuje JSON-RPC po stdio, strumień odpowiedzi, prośby o zgodę,
anulowanie i zakończenie procesu. Do sesji przekazuje `cwd` wątku
oraz przyznane serwery MCP przez HTTP na loopbacku. Narzędzia Canopy,
konektory i automatyzacja podlegają dotychczasowym grantom w gatewayu.
Tryb `--process-per-session` jest wymagany przez CLI do przyjęcia tych
serwerów. Wybór modelu i poziomu rozumowania wykorzystuje
`session/set_config_option`. [Protokół Antigravity](https://antigravity.google/docs/ide/extensions/acp/)

Własne dane rozmowy i artefakty CLI znajdują się w
`<data_dir>/antigravity/<instance>/sessions/<thread_id>`. Worker wznawia rozmowę
na podstawie zapisanego identyfikatora ACP po restarcie lub wyładowaniu procesu.
Odświeżenie konfiguracji narzędzi następuje na granicy tur.
Potwierdzone trwałe usunięcie wątku obejmuje jego prywatny katalog.
Worker raportuje zużycie tokenów zwrócone przez CLI.

W zależności od wersji `agy` przekazuje modelowi osobne funkcje MCP albo
listę nazw według serwera i wspólną funkcję `call_mcp_tool`. W obu przypadkach
adapter powierza autoryzację mostowi tylko wtedy, gdy wskazany serwer udostępnił
dane narzędzie w bieżącej sesji. Gateway sprawdza każdą akcję automatyzacji zgodnie
z [uprawnieniami tury](automation-tools.md#grant-workera-i-uprawnienia-tury).

## Szacunek kosztu

Worker wycenia sumy tokenów z odpowiedzi ACP `session/prompt` dla modelu
skonfigurowanego w sesji. Dopasowuje identyfikatory CLI do katalogów Google
i Anthropic w [models.dev](https://models.dev), np. `gemini-3.1-pro` do
`gemini-3.1-pro-preview`. Orkiestratory wycenia według modelu Gemini 4 z ich
nazwy: `gemini-pro-orchestrator` („Orchestrator (Carbon)”) jako `gemini-4-carbon`,
a `gemini-pro-orchestrator-<wariant>` jako `gemini-4-<wariant>`.
Ceny korzystają z trwałego cache workera.

Szacunek używa podstawowych stawek tekstowych Standard, osobnej ceny odczytu
cache i ceny całego wyjścia z rozumowaniem. Dla zapisów cache Claude przyjmuje
domyślny czas życia 5 minut. Zmiany stawek przypisane do daty obowiązują według
dnia UTC zakończenia promptu. Sumy ACP mogą łączyć kilka wywołań, więc nie
stosujemy progów długiego kontekstu ani opłat za narzędzia i przechowywanie cache.
Przy braku stawki za zgłoszone tokeny albo modelu bez jednoznacznego cennika
koszt pozostaje nieznany. Każdy szacunek zapisuje wersję cennika. Wcześniejsze
raporty zachowują pierwotne pokrycie. [Gemini API](https://ai.google.dev/gemini-api/docs/pricing)
· [Claude API](https://platform.claude.com/docs/en/about-claude/pricing)
· [Zasady agregacji w Usage](usage.md)

## Konfiguracja i skille

Każdy proces dostaje prywatny katalog przez `--gemini-dir`. Polecenia w wątku
zachowują systemowy HOME, dzięki czemu korzystają z konfiguracji Git i narzędzi
użytkownika. Natywne logowanie korzysta z magazynu poświadczeń systemu lub pliku
`antigravity-oauth-token` urządzenia. Przy logowaniu kluczem Gemini worker
uwierzytelnia żądania modelu przez prywatny serwer na loopbacku. CLI i jego
polecenia dostają jedynie klucz ważny dla tego procesu. Własny endpoint zgodny
z API Gemini można wskazać przez `GOOGLE_GEMINI_BASE_URL` razem z jego
`GEMINI_API_KEY` w tej samej instancji. Obsługiwane ustawienia instancji
obejmują też ścieżkę do binarki i osobny katalog skilli platformy. Połączenia
CLIProxyAPI, osobne logowanie instancji i własne argumenty startowe są niedostępne.

W widoku **Skills** (oraz **Settings → Agent environment** na mobile) przypisanie
skilla do sesji Canopy z Antigravity instaluje go pod `<data_dir>/antigravity-home/skills`
oraz w `skills/` każdej instancji z własnym shadow home. Worker dołącza katalog
skilli wybranej instancji do prywatnej konfiguracji procesu. Osobny wybór
instalacji dla CLI urządzenia zapisuje skille w `~/.gemini/antigravity-cli/skills`,
a po migracji CLI 1.5+ bezpośrednio w `~/.gemini/config/skills` (przenosząc wpisy
własności niezmienionych skilli z dawnej ścieżki). Po wznowieniu sesji agent może
odczytać zaktualizowaną treść przypisanego skilla także w trybie Read only. Worker
sprawdza rzeczywistą ścieżkę pliku w katalogu skilli instancji przed udzieleniem
zgody na jego odczyt.
Przypisania dla kilku harnessów zachowują swoje pozostałe cele na starszych
workerach. [Synchronizacja skilli](agent-environment.md)

Picker `$` odczytuje definicje skilli z tego samego katalogu instancji oraz
z `.agent/skills` i `.agents/skills` projektu, od folderu wątku do korzenia
repozytorium. Przed utworzeniem wątku **No project** pokazuje tylko skille
instancji. Katalogi CLI urządzenia pozostają osobne. Zaznaczenie skilla
przekazuje do sesji jego nazwę z poleceniem odczytania `SKILL.md` z listy
dostępnych skilli na zasadach danej sesji.

Projekt może przekazać agentowi instrukcje z `AGENTS.md`, `GEMINI.md` i katalogów
reguł. Worker wyłącza dziedziczenie projektowych hooków i serwerów MCP.
Dla wątku **No project** katalog scratch musi leżeć poza nadrzędnym repozytorium
Git lub sam być korzeniem repozytorium. `agy` czyta skille z nadrzędnego repozytorium
mimo wyłączenia dziedziczenia. W takim położeniu worker odmawia startu przed
otwarciem sesji.

## Dostępne tryby

| Tryb w Canopy | Działanie |
| --- | --- |
| Ask first | Zgody na polecenia i edycje trafiają do wątku przez ACP. |
| Accept edits | Worker może zaakceptować zapis lub edycję w obrębie rzeczywistej ścieżki workspace’u. Pozostałe operacje wymagające zgody trafiają do użytkownika. |
| Read only | Adapter blokuje edycje i polecenia w sesji. |
| Full access | Jawny wybór włącza pracę bez pytań i sandboxa, jeśli zezwala na to konfiguracja workera. |

Natywne `manage_task` może sterować zadaniami bez pytania o zgodę przez ACP.
Worker dopuszcza to narzędzie wyłącznie w trybie Full access.

Tryb Sandbox (`FULL_AUTO`) i własne profile sandboxa wymagają gwarancji
izolacji terminala, których ten adapter nie zgłasza. Nowe wejście podczas
aktywnej tury może wejść bezpośrednio do trwającej tury przez równoległy
`session/prompt` (na workerze z `acp_steer_v1`; podczas otwartej prośby o zgodę
lub na starszym workerze trafia do kolejki Canopy). Dostępne są zwykłe wątki boczne
z delegowaniem przez platformę. Fork historii, Edit from here, cele i zmiana
worktree aktywnego wątku są niedostępne. Worker odrzuca prośby o zapisane
sekrety projektu, ponieważ adapter nie potwierdza filtrowania wyników natywnych
narzędzi przed przekazaniem ich do modelu. [Sekrety wątków](secrets.md)

Boty i automatyczne generowanie tekstu wymagają sesji z wyłączonymi
narzędziami lokalnymi. W sprawdzonym CLI na liście narzędzi wysyłanej do
modelu pozostaje `manage_task` nawet przy pustej liście narzędzi agenta.
Canopy ogranicza wybór Antigravity do wątków.
