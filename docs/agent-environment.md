# Środowisko agentów

Status (2026-12-31, kod źródłowy). Import skilla z GitHuba obsługuje linki
`/blob/<ref>/…` do folderu i do jego pliku `SKILL.md`. Przy wyborze skilla
po ścieżce lub nazwie dowiązania i submoduły poza wybranymi katalogami
nie blokują importu, o ile nie dotyczą plików potrzebnych do wyszukania skilli.
Dostępność w nightly, beta i stable zależy od [wydania](release.md).

Status (2026-12-20, kod źródłowy). Worker sprawdza każdą niezmienioną instalację
skilla lub pluginu w jednym przebiegu, nadal co 15 s. Podczas okresowej kontroli
skilli oddaje sterowanie między instalacjami po około 4 ms pracy. Pojedyncza
instalacja może zająć więcej czasu. Nowe przypisanie lub zmiana katalogów
anuluje oczekującą kontynuację i od razu wykonuje pełną synchronizację.
W webie i Desktopie można przygotować
[skill na podstawie rozmowy w wątku](ui-api.md#skill-z-wątku).
Po sprawdzeniu szkicu właściciel zapisuje nowy wpis do biblioteki.
Przypisanie do komputerów i agentów wymaga odrębnego wyboru w **Skills**.
Dostępność zależy od [wydania](release.md).

Status gałęzi rozwojowej (2026-12-07). Worker rozpoznaje migrację skilli
Antigravity CLI 1.5+ z `~/.gemini/antigravity-cli/skills` do `~/.gemini/config/skills`
i przenosi niezmienione wpisy własności z `skills.json` na nowy katalog przy
zachowaniu pełnej blokady obcych symlinków. [Antigravity](antigravity-adapter.md#konfiguracja-i-skille)

Status gałęzi rozwojowej (2026-12-07). W webie i Desktopie konfiguracja środowiska
agentów działa w osobnym widoku **Skills** (`/skills`, skrót Mod+7) z zakładkami
**Skills**, **Instructions**, **Plugins** i **Computers**; dawny adres
`/settings/agent-environment` przekierowuje na `/skills` z zachowaniem zapytania
i kotwicy. Na iOS i Androidzie sekcja pozostaje w **Settings → Agent environment**.

Aktualizacja (2026-12-07, kod źródłowy). Web i Desktop pokazują widok **Skills**
i jego zakładki od razu po przejściu, a bibliotekę pobierają w tle. Jeśli karta ma
już dane, pozostają widoczne podczas odświeżania. Po błędzie odczyt można ponowić
w widoku.

Aktualizacja (2026-12-05, kod źródłowy). Nowy import wspólnych skilli z
`~/.agents/skills` obejmuje sesje Canopy z Antigravity. Po synchronizacji
na danym komputerze skill jest dostępny w pickerze `$` tej instancji.
[Import z CLI](import.md#skille-i-pluginy) · [Antigravity](antigravity-adapter.md#konfiguracja-i-skille)

Status (2026-11-29). Import z CLI zachowuje w bibliotece instrukcje i skille bez obsługiwanego miejsca instalacji. W Settings → Agent environment mają oznaczenie **Unassigned**. Edytor pozwala wybrać dla instrukcji plik agenta, a dla skilla jednego lub kilku agentów, a następnie przypisać komputery. [Import z CLI](import.md)

Status (2026-11-29). W web i Electronie wykryta zmiana źródła skilla pojawia się w App updates. Ikona oka z podpowiedzią **Review update to…** otwiera zakładkę Skills i przegląd zmian wybranego skilla. **Apply update and sync** zapisuje zatwierdzoną wersję i zleca synchronizację z przypisanymi komputerami.

Aktualizacja (2026-11-28): web i desktop rozstrzygają konflikt skilla z poziomu biblioteki.
Jeden wybór obejmuje wskazane komputery i lokalizacje danego skilla.
Worker sprząta też puste katalogi po własnych plikach przy aktualizacji i wycofaniu
przypisania. Skill z podkatalogami można potem ponownie zainstalować.

Aktualizacja (2026-11-28): prywatne skille i marketplace można importować przez konto
z **Connectors → GitHub** na webie i desktopie oraz z **Settings → GitHub** na telefonie.

Status: zaimplementowane (2026-11-21), w tym import skilli z publicznych witryn HTTPS,
diff zmian skilla przed aktualizacją w web/desktop i na mobile, dobór kont do źródła
przy imporcie skilli i marketplace, odczyt dużych artefaktów i raportów z PostgreSQL,
obsługa znaczników aktywnych sesji Claude i porównywanie konfiguracji
pluginów niezależnie od kolejności kluczy JSON, porównywanie instalacji Windows
bez bitów wykonywalności POSIX oraz natywne wersjonowanie cache pluginów Codexa.
Aktualizacja (2026-11-22): import skilli z Git sprawdza przenośność ścieżek
w katalogach skilli, obsługuje dłuższe opisy w `SKILL.md` i zgłasza pominięte
pliki z błędną składnią YAML.
Aktualizacja (2026-11-23): status wiersza biblioteki uwzględnia raporty
dotyczące danego skilla, pluginu lub harnessu instrukcji.
Aktualizacja (2026-11-24): w web/desktop każda biblioteka ma własną zakładkę i podsumowanie.
Aktualizacja (2026-11-24): natywne ustawienia mają zakładki Instructions, Skills,
Plugins i Computers, kompaktowe wiersze, menu akcji i tryb zaznaczania skilli.
Aktualizacja (2026-11-24): import Git z `--skill` lub podaną ścieżką skilla
pobiera tylko metadane potrzebne do wyboru i pliki wybranych skilli, gdy serwer
Git obsługuje filtrowanie obiektów.
Aktualizacja (2026-11-24): zakładka **Computers** w web/desktop pokazuje status każdego skilla na wspólnej liście, wyróżnia konflikty
i pozwala odłożyć wybraną kopię do archiwum na komputerze.
Aktualizacja (2026-11-24): biblioteka skilli ma osobne cele dla CLI Antigravity na urządzeniu i dla izolowanych sesji Canopy.
Aktualizacja (2026-11-26): web/desktop importuje wybraną kopię skilla z raportu komputera
bez ręcznego uploadu. Kreator pokazuje pliki tej kopii przed zapisaniem w bibliotece.
Aktualizacja (2026-11-26): web/desktop i mobile uruchamiają instalatory w terminalu workera.
Po wykryciu skilla web/desktop otwiera ten sam przegląd co dla kopii z zakładki **Computers**.
Aktualizacja (2026-11-26): web/desktop pokazuje przy skillu przyczynę konfliktu
i pozwala wybrać kopię z poziomu biblioteki.
Aktualizacja (2026-11-27): podgląd skilla nie odrzuca kopii, gdy bieżące połączenie ponownie zgłasza ten sam raport.
Dostępność w kanałach nightly/beta/stable wynika z wydań ([release.md](release.md)).
Widok **Skills** w webie i Desktopie (oraz **Settings → Agent environment** na iOS i Androidzie) zarządza oczekiwanym stanem
instrukcji, umiejętności i pluginów na komputerach właściciela. Ustawienia należą
do bazy gatewaya; użytkownik nie konfiguruje zmiennych środowiskowych ani plików
usług. Etapy 1–4 obejmują instrukcje Claude/Codex, tagi, upload i synchronizację
skilli Claude/Codex/Grok/Antigravity, źródła Git, skills.sh i publiczne witryny HTTPS oraz marketplace i pluginy
Claude/Codex z przypiętymi wersjami. Połączone komputery dzielą bibliotekę jak resztę
konfiguracji konta ([wspólna konfiguracja](linked-computers.md#środowisko-agentów)).

## Dodawanie i edycja w interfejsie

Biblioteki pokazują dwuwierszowe pozycje: nazwa, mały status i ikonowe akcje
w pierwszej linii; harnessy, wersja, liczba plików, skrócone źródło i polityka
aktualizacji w drugiej. Nazwy i metadane są przycinane z tooltipem pełnej treści.
Przypisanie pokazuje „On N computers”; tooltip zawiera pełną listę i tagi.
„Not installed” oznacza, że selektor z nadpisaniami nie pasuje do żadnego komputera.
Akcja **Install…** otwiera istniejący picker przypisania z domyślnym **All computers**. Jeżeli wybrane skille nie mają celu instalacji, picker wymaga wyboru agentów dla tych skilli. Każdy skill, który już miał wskazanych agentów, zachowuje ten wybór.
Usuwanie pojedynczej pozycji jest dostępne w menu wiersza.
Marketplace i jego pluginy używają tego samego układu.
Dodawanie oraz edycja otwierają wspólny panel krokowy
oparty o kitowy `Dialog`: na telefonie pełnoekranowy, na większym ekranie modalny.
Nagłówek pokazuje postęp, a stała stopka udostępnia Back/Next i końcowe potwierdzenie.
Puste biblioteki mają przycisk pierwszego dodania; formularze nie pojawiają się
w treści strony. Puste katalogi nie tworzą disclosures.

W aplikacji iOS i Android każda zakładka ma własne przewijanie. Wiersz biblioteki
pokazuje nazwę, metadane i stan synchronizacji, a menu zawiera szczegóły przypisań
oraz akcje takie jak **Check upstream** lub usunięcie. Dotknięcie wiersza
otwiera edytor albo przegląd pluginu. **Select** pokazuje pola zaznaczenia w
wierszach skilli i akcje dla wybranych pozycji. Menu biblioteki skilli
udostępnia instalację wszystkich nieprzypisanych skilli. Podgląd i stan workera
są w zakładce **Computers**.

Instrukcje przechodzą przez zapis fragmentów, przypisanie i istniejący podgląd
wyniku dla komputera. Skill zaczyna się od wyboru źródła: folder/ZIP, repozytorium Git,
witryna HTTPS lub wklejona komenda `npx skills add`. Dalej są przegląd plików oraz przypisanie.

**Add skill → Use a custom installer** (web/desktop) lub **Run custom installer**
(mobile) pozwala wkleić komendę wydawcy i uruchomić ją w interaktywnym terminalu
na wybranym, dostępnym workerze właściciela. Proces działa z uprawnieniami konta systemowego workera i zaczyna
w prywatnym katalogu tymczasowym. Terminal przyjmuje klawisze, wklejenie tekstu
i odpowiedzi na pytania instalatora. Telefon udostępnia pole odpowiedzi i osobne
klawisze sterujące. Gdy logowanie wymaga przeglądarki, użytkownik może skorzystać
z adresu i kodu podanych przez instalator.

Po sukcesie Canopy szuka ścieżek w tekście wyjścia i sprawdza foldery w katalogu
roboczym sesji lub w katalogach skilli urządzenia. Kandydat musi mieć prawidłowy
`SKILL.md` w katalogu głównym. Przykładowo `npx transitions-dev skill`
zapisuje skill w `~/.claude/skills/transitions-pro`, a dodanie `--dir ./transitions-pro`
zapisuje go w katalogu roboczym sesji. Jeśli instalator zwróci kilka kandydatów,
użytkownik wybiera jeden. W web/desktop **Review files** otwiera ten sam przegląd co
**Add to library** w zakładce **Computers**. Domyślnym celem synchronizacji są sesje
Canopy na komputerze, na którym uruchomiono instalator.

Terminal wymaga workera z `skill_installer_pty_v1` (Linux lub macOS). Można też
uruchomić komendę we własnym terminalu. Jeśli skill trafił do katalogu CLI urządzenia,
można zaimportować wykrytą kopię z zakładki **Computers**. Folder poza tymi katalogami
można przesłać ręcznie. Kolejną wersję można dodać
w edycji skilla po ponownym uruchomieniu instalatora.

Źródła zachowują wybór połączonego konta, a edycja skilla — wersje, pin,
auto-update i nadpisania maszyn. Podgląd ZIP informuje, że gateway rozpakowuje
i waliduje archiwum przy zapisie; przegląd poszczególnych plików przed zapisem
wymaga folderu. Przy rollbacku UI oznacza, że wyświetla pliki obecnie przypisanej
wersji, a zapis przywróci wybraną wersję z biblioteki.

Marketplace ma wybór źródła i zamrożony podgląd katalogu. Plugin ma przegląd
kodu/diff, przypisanie oraz osobne, domyślnie niezaznaczone potwierdzenie checksumu.
Check upstream także otwiera panel. Dotychczasowe porównania i rozwiązywanie driftu
pozostają przy statusie komputera. Błędy walidacji i zapisu są widoczne w panelu.

W web/desktop **Instructions** podaje liczbę dokumentów, **Skills** pokazuje skille
z potwierdzoną instalacją, w trakcie synchronizacji, z zachowaną lokalną kopią,
wymagające uwagi i bez instalacji. **Plugins** podaje liczbę pluginów oczekujących
na przegląd. Na mobile wspólne podsumowanie znajduje się nad bibliotekami.
Biblioteka jest wspólna dla konta i połączonych komputerów, ale obecność elementu
w bibliotece nie instaluje go na workerach. Instalację zleca dopiero przypisanie:
wszystkie komputery, wybrane workery albo tagi. Licznik przypisań obejmuje także
komputery offline; nie jest potwierdzeniem zapisu plików.

W web/desktop zakładka **Computers** zaczyna się od wyboru komputera i listy skilli.
Na początku listy są skille z konfliktem, błędem, lokalnymi zmianami lub powieloną
lokalizacją. Rozwinięcie nazwy pokazuje ścieżki w CLI i sesjach Canopy oraz akcje
dla konkretnej kopii. Menu przypisanego skilla pozwala go wyłączyć na tym komputerze.
**Not in library** oznacza lokalny skill bez odpowiednika o tej nazwie w bibliotece.
Podgląd instrukcji, pluginy i tagi mają osobne sekcje. **Add to library** przy
wykrytej kopii pobiera jej pliki z komputera i otwiera ich przegląd. Gdy kilka CLI
ma kopię o tej samej nazwie, akcja znajduje się przy każdej dostępnej ścieżce.
Po przeglądzie można wybrać przypisanie i zapisać pliki w bibliotece.
Wiersz przypisanego pluginu lub harnessu instrukcji pokazuje **Error**, gdy raport zawiera problem. Błąd wyznaczenia celów
dla całej kategorii dotyczy wszystkich jej wierszy na tym komputerze.
**Synced** wymaga aktualnego raportu zastosowania. Wiersz bez potwierdzenia
pozostaje w stanie **Syncing**, m.in. przy błędzie kompozycji lub gdy komputer
jest offline. Szczegół błędu kompozycji widać w statusie komputera.
Plugin z katalogu bez zatwierdzonego przypisania pokazuje **Review required**
i akcję **Review**. Przypisanie nadal wymaga przeglądu i osobnego potwierdzenia checksumu.

W **Skills** akcja **Resolve local conflict** pokazuje, na których komputerach
lokalne kopie blokują instalację. Dostępne decyzje zależą od raportu workera.

- **Use the Canopy version** pozwala wybrać komputery. Jedno potwierdzenie
  zleca odłożenie kolidujących kopii do archiwum i instalację wersji przypisanej
  do każdego komputera. Wcześniej zachowane kopie można rozpatrzyć osobno przez
  **Review kept copy** po rozwiązaniu aktywnych problemów.
- **Use a local copy in Canopy** pozwala wybrać kolidujący folder w katalogu CLI,
  przejrzeć jego pliki i zapisać nową wersję istniejącego skilla. Komputery
  śledzące wersję biblioteki dostaną aktualizację. Dotychczasowe przypięcia
  wersji pozostają w mocy. Zastąpienie lokalnego folderu na komputerze źródłowym
  wymaga osobnego potwierdzenia i aktualnego raportu. Zapis własnej wersji
  odłącza dotychczasowe źródło skilla i kończy pobieranie aktualizacji z tego źródła.
- **Keep local copies** usuwa skill ze wspólnej biblioteki. Foldery i dowiązania
  użytkownika pozostają na dysku. Canopy odinstalowuje swoje nieedytowane pliki
  również na komputerach, które połączą się później. Lokalne zmiany w plikach
  zarządzanych wymagają osobnej decyzji na komputerze.
- **Exclude computers from sync** wyłącza przypisanie skilla na wskazanych
  komputerach. Biblioteka zachowuje skill, a pozostałe komputery dalej go synchronizują.
  Dla połączonego komputera dialog odczytuje przypisanie z jego gatewaya i tam
  zapisuje wykluczenie z dotychczasowym przypięciem wersji.

Ścieżki są w rozwijanych szczegółach. Przed instalacją można sprawdzić katalogi
źródłowe i miejsca odzyskania. Po wysłaniu żądania dialog czeka na raport każdego
workera i udostępnia ścieżki kopii zapasowych. **Review on computer** otwiera
widok pojedynczego komputera z porównaniem plików i decyzjami dla jednej kopii.

Checkboxy skilli pozwalają wybrać wiele pozycji i użyć **Install on…** albo
**Remove from library**. Wszystkie skille bez pasującego komputera można
przypisać z zakładki **Skills** w web/desktop lub z podsumowania na mobile. Obie ścieżki używają tego samego pickera przypisań,
zachowują nadpisania maszyn i kontrolę rewizji. Zapisy są kolejno wykonywanymi
RPC, nie jedną transakcją: po błędzie UI pokazuje częściowy wynik. Usunięcie
z biblioteki usuwa także zarządzane instalacje na przypisanych komputerach.

Panel **Changed on two computers** dotyczy synchronizacji konfiguracji
połączonych komputerów. Przy usunięciu **Keep** przywraca element do wspólnej
biblioteki, a **Accept deletion** pozostawia go usuniętego i zamyka powiadomienie.
Dla wielu usunięć dostępne jest rozstrzygnięcie wszystkich usunięć; konflikty
wartości nadal wymagają osobnego wyboru. Pusta biblioteka instrukcji i pusty
podgląd wskazują kolejny krok: dodać dokument i przypisać go komputerowi.
Web i aplikacja mobilna udostępniają te same akcje.

Po udanym zapisie panel zamyka się, lista przewija do elementu, przenosi fokus
i krótko wyróżnia jego wiersz. Dodanie fragmentu również przewija i ustawia fokus.
Przejścia korzystają z tokenów ruchu; reduced motion wyłącza ruch przewijania
i animowane wyróżnienie.

## Formaty i wersje harnessów

Źródła dokumentują formaty obsługiwane przez adaptery. Wersja CLI urządzenia
może różnić się od wersji SDK i generowanego protokołu w repozytorium.

| Harness | Wykrywanie i źródła | Obsługiwana powierzchnia CLI |
| --- | --- | --- |
| Claude Code | Globalne `~/.claude/CLAUDE.md`; projektowe `CLAUDE.md`, `.claude/CLAUDE.md`, lokalne `CLAUDE.local.md`; katalogi nadrzędne i reguły projektu. Skille: `~/.claude/skills/<name>/SKILL.md`, `.claude/skills`, pluginowe `skills/`. [Instrukcje](https://code.claude.com/docs/en/memory.md), [skille](https://code.claude.com/docs/en/skills.md). | CLI **2.1.308**; SDK repo **0.3.316**, nie utożsamiamy wersji biblioteki i urządzenia. `--plugin-dir`, `plugin install/update/uninstall`, `plugin marketplace add/list/update/remove`. |
| Claude plugins | Manifest `.claude-plugin/plugin.json`, katalog `.claude-plugin/marketplace.json`, cache pod `~/.claude/plugins`; plugin może zawierać skille, agentów, hooks, MCP, LSP i wykonywalne skrypty. [Manifest](https://code.claude.com/docs/en/plugins-reference.md), [hosting](https://code.claude.com/docs/en/plugins/host-marketplace.md). | `claude plugin install <plugin>@<marketplace> --scope user`; nowsze źródła command/headersHelper wymagają osobnej akceptacji komendy. Canopy nie będzie ich automatycznie akceptować. |
| Codex | `$CODEX_HOME/AGENTS.override.md` ma pierwszeństwo przed `AGENTS.md`; domyślnie `~/.codex`. Projekt: od korzenia do cwd, jeden plik per katalog; budżet domyślnie 32 KiB. Aktualne user skills: `~/.agents/skills`, repo `.agents/skills`, admin `/etc/codex/skills`; CLI obsługuje także `$CODEX_HOME/skills`. [Instrukcje](https://developers.openai.com/codex/agent-configuration/agents-md), [skille](https://developers.openai.com/codex/skills/). | CLI i generowany protokół **0.164.0**. W repo istnieją `skills/list`, `plugin/list`, `app/list`. Sama zmiana `CODEX_HOME` nie izoluje `~/.agents/skills`; etap 2 rozdziela te cele i opisuje współdzielone wykrywanie user skills. |
| Codex plugins | Są wspierane: [oficjalny opis](https://developers.openai.com/codex/plugins/). Traktujemy manifest/cache jako format konkretnej wersji, nie kopiujemy konfiguracji Claude w ciemno. | `codex plugin add PLUGIN@MARKETPLACE --json`, `remove`, `list`; `plugin marketplace add/list/upgrade/remove`. Aktualizacja snapshotu marketplace i wybór wersji pluginu to osobne kroki. |
| Otwarty skills CLI | `npx skills add owner/repo`, URL repo/tree, ścieżka repo; domyślnie instalacja projektowa, `-g` globalna, `--skill`, `--agent`, `--copy`. Codex → `~/.agents/skills`, Claude → `~/.claude/skills`, Grok → `~/.grok/skills`. `check`, `update`, `remove`, lockfile i kopia kanoniczna. [README](https://github.com/vercel-labs/skills), [komendy](https://github.com/vercel-labs/skills/blob/main/docs/commands.md), [cele](https://github.com/vercel-labs/skills/blob/main/docs/agents.md), [katalog](https://skills.sh), [specyfikacja](https://agentskills.io/specification). | Nie uruchamiano `npx`: nawet pomoc mogłaby pobrać kod. Źródła przeczytano przez HTTPS. CLI wymaga dziś Node ≥22.20; przepis musi przypinać również wersję narzędzia. |
| Grok Build | `~/.grok/skills`, projekt `.grok/skills`, pluginowe `skills/`, dodatkowe ścieżki konfiguracji; pluginy `~/.grok/plugins`, marketplace pod `plugins/marketplaces`. Kompatybilność z Claude i `~/.agents/skills`. [Dokumentacja producenta](https://docs.x.ai/build/features/skills-plugins-marketplaces.md), [reguły projektu](https://docs.x.ai/build/features/project-rules). | **1.0.70**. `grok plugin install/update/enable/disable`, `marketplace`, `--rules`; brak założenia o identyczności formatu konfiguracji z Claude. Obsługa instrukcji Grok jest późniejszym adapterem. |

Grok używa globalnego `~/.grok/AGENTS.md` (obsługuje także warianty `Agents.md`,
`AGENT.md`, `CLAUDE.md`, `Claude.md`, `CLAUDE.local.md` i katalogi reguł
`.grok/rules`, `.claude/rules`, `.cursor/rules`). [Discovery](https://docs.x.ai/build/features/project-rules.md)
zaczyna od `~/.grok`, następnie przechodzi od repo root do cwd. `--rules` dopisuje
reguły sesji; `grok inspect` pokazuje wykryte pliki. Późniejszy adapter Canopy wybiera
jednoznaczny `AGENTS.md` w rzeczywistym domu Groka i zachowuje taki sam limit Canopy,
mimo że Grok deklaruje brak własnego limitu wielkości pliku.

Dokumentacja online opisuje stan aktualny, więc nie dowodzi obsługi każdej nowej
opcji w przypiętym CLI. Każdy adapter negocjuje capability i wersję. Pomoc CLI
potwierdza powierzchnię komend, a nie poprawność instalacji na każdym OS.

### Domy platformy

Canopy już używa `<data_dir>/claude-home`, `<data_dir>/codex-home` oraz
`<data_dir>/homes/<harness>-<instance>` lub jawnego `shadow_home_path`.
`home_path` jest źródłem logowania, niekoniecznie miejscem działania wątku.
Patrz [worker-config.md](worker-config.md#94-na-workerze).

Instrukcja platformy trafia do **każdego faktycznego domu instancji**. Użytkownik
może osobno włączyć ten sam dokument dla CLI urządzenia. UI pokazuje pełne
ścieżki oraz status każdego celu. Nie kopiujemy auth, settings, hooks ani MCP
użytkownika. Claude zachowuje `settingSources: ["project", "local"]`; zarządzane
instrukcje platformy są jawnie dopisywane do system promptu, bez włączania user
settings. Codex czyta `AGENTS.md` z własnego `CODEX_HOME`; obecność
`AGENTS.override.md` powoduje widoczny stan blokady zamiast pozornego sukcesu.
Zmiana dotyczy nowych sesji harnessu; już rozpoczęta sesja może mieć wcześniejszy
prompt. UI nie obiecuje zmiany pamięci już działającego modelu.

### Granica instrukcji wątków

`settingSources` wybiera ustawienia, ale nie stanowi granicy pamięci Claude Code.
CLI 2.1.308 uruchomione przez SDK 0.3.316 odczytuje także
`<HOME>/.claude/CLAUDE.md` i nadrzędny `<HOME>/CLAUDE.md` mimo źródeł
`["project", "local"]` oraz izolowanego `CLAUDE_CONFIG_DIR`.
Adapter używa udokumentowanego `claudeMdExcludes` w ustawieniach wywołania:
wyklucza globalne instrukcje i pliki/reguły powyżej korzenia repozytorium lub
worktree; poza Gitem granicą jest cwd. Dla scratch granicą zawsze jest jego cwd,
także gdy leży wewnątrz innego repozytorium. Reguły wewnątrz workspace pozostają
dostępne. Izolowany `CLAUDE.md` też jest wykluczony z automatycznego odczytu:
zarządzany blok trafia do promptu wyłącznie przez adapter. `HOME`, `USERPROFILE`
i XDG Claude pozostają bez zmian; nie zmieniamy odkrywania loginu ani Keychain.

Wątki wszystkich trzech dostawców zachowują `HOME`, `USERPROFILE` i XDG urządzenia:
ich komendy potomne potrzebują konfiguracji git, SSH, gh i innych narzędzi.
Codex izoluje `CODEX_HOME` i przy starcie app-servera wyłącza znalezione
`~/.agents/skills/**/SKILL.md` przez `skills.config` z selektorami ścieżek.
W CLI 0.164.0 samo `features.skip_host_skill_discovery=true` nie wystarcza:
rozszerzenie skilli nadal żąda odkrywania hosta. Wyłączenia są snapshotem procesu;
po dodaniu skilli urządzenia wymagany jest restart workera. Skille biblioteki,
projektu i pluginów pozostają dostępne.
Grok izoluje `GROK_HOME`, wyłącza źródła zgodności Claude/Cursor i pamięć flagami,
Codex skills przez `[compat.codex]`, a domowe `.agents` przez `[skills] ignore`.
Codex scratch ustawia `project_root_markers=[]`,
aby nie zbierać instrukcji nadrzędnych. Projekty zachowują zwykłe wykrywanie
korzenia Git. Scratch Groka wymusza folder trust w świeżym prywatnym GROK_HOME bez
zaufanych projektów, więc nie ładuje też reguł repozytorium obejmującego data dir.
Instrukcje platformy nadal trafiają przez prompt wątku. Login Codexa nadal pochodzi
z izolowanego `CODEX_HOME`, a Grok wyznacza bezwzględne `GROK_AUTH_PATH` z oryginalnych
ustawień instancji. Prywatne HOME pozostaje tylko dla botów bez shella.
Biblioteka dokumentów obsługuje obecnie Claude/Codex; Grok zachowuje instrukcje
wątku i własną kontrolę zaufania do folderu projektu.

Test `providers/instruction-isolation.test.ts` przechwytuje rzeczywiste żądania
trzech CLI do lokalnego endpointu, bez inferencji: scratch/projekt, pusta
biblioteka/przypisany blok, prywatne pliki i skille wyłącznie w tymczasowym HOME.
Sprawdza cały request, ponieważ Claude przesyła pamięć także jako kontekst user.
Test projektu Groka jawnie ufa wyłącznie fixture; produkcyjna kontrola zaufania
pozostaje włączona. Test `providers/thread-environment.test.ts` sprawdza też,
że komendy potomne Codexa/Groka widzą HOME/XDG urządzenia i fixture git identity.
Wcześniejszy kontekst może pozostać w historii istniejącej
sesji — izolację należy sprawdzać w nowym wątku.

## Biblioteka i przypisania

Gateway przechowuje bibliotekę **owner-scoped**, identyfikatory UUID, rosnące
rewizje, niezmienne wersje i audyt bez treści. Element ma nazwę, rodzaj, harnessy,
źródło, przypiętą wersję, digest i politykę aktualizacji. Rodzaje:

1. **Instruction document**: uporządkowane fragmenty i osobne przypisanie dokumentu.
2. **Skill**: katalog `SKILL.md` + pliki; upload folderu/zip, repo + ścieżka + commit,
   kompatybilne referencje `owner/repo[/path]`, albo skill pochodzący z pluginu.
3. **Plugin**: manifest i komplet plików z Claude/Codex marketplace, później Grok.

Automatyczne tagi mają prefiksy `os:`, `arch:`, `hostname:`, `kind:` i `cli:`.
OS pochodzi z raportu workera (`win32` normalizowany do `windows`, `darwin` do
`macos`), CLI z faktycznej dostępności. `kind:desktop` oznacza proces uruchomiony
przez desktop Canopy, `kind:server` pozostałe; nie zgadujemy po obecności GUI.
Ręczne tagi nie mogą podszywać się pod prefiksy automatyczne. Limity: 32 ręczne
tagi, 64 znaki/tag, małe litery i cyfry z `._-`.

Własne tagi workera ustawia się w **Settings → Workers**: w pierwszym kroku
**Add worker** oraz w szczegółach każdej maszyny (**Manual tags**). Ten sam
współdzielony picker podpowiada ręczne tagi użyte przez workery właściciela.
Automatyczne tagi są tylko do odczytu. Agent environment pokazuje oba rodzaje
tagów tylko do odczytu z odnośnikiem **Edit in Workers**; nadal pozwala wybierać
tagi w selektorach przypisań. Zmiana tagów używa dotychczasowego
`SetEnvironmentTags`, kontroli rewizji i audytu `environment.tags.save`,
po czym przelicza instrukcje, skille i pluginy, także dla workera offline.
Zmiana tagów w innej sesji zachowuje lokalny szkic i wymaga przeładowania przed
zapisem. Workery połączonego komputera konfiguruje się w jego macierzystym
Workers; lokalne RPC nie modyfikuje zdalnych ani cudzych workerów.

Tagi z kreatora są walidowane i zapisane po stronie gatewaya w owner-scoped
`worker_enrollments.tags` (migracja `0064_worker_enrollment_tags`). Nie trafiają
do tokenu, komendy instalacji ani hosta SSH. Każda ścieżka instalacji przekazuje
je przy tworzeniu zaproszenia; wymiana tokenu atomowo zapisuje je do
`worker_environments.manual_tags` wraz z workerem i audytem. Pierwszy Hello
uzupełnia automatyczne fakty, zachowuje ręczne tagi i od razu uzgadnia przypisania.

Selektor: wszyscy **lub** konkretne workery **lub** tagi (dowolny/każdy);
wykluczone tagi mają zawsze pierwszeństwo. Brak selektora fragmentu oznacza
dziedziczenie z dokumentu; pusty jawny selektor nie pasuje do nikogo.
Fragment z `os:windows` nie trafia na `os:linux`. Kolejność jest jawna:
dokumenty według czasu utworzenia i ID, w dokumencie fragmenty w kolejności
listy, na końcu jego dodatek maszyny. Nadpisanie maszyny może wyłączyć cały
dokument albo dodać tekst. Żaden selector nie rozszerza zakresu właściciela.

## Kompozycja i doświadczenie użytkownika

Settings → Agent environment: **Library** z edytorem dokumentów/fragmentów,
**Computers** z tagami i stanem synchronizacji. Wybór maszyny pokazuje żywy
podgląd per `CLAUDE.md` / `AGENTS.md`, fragmenty źródłowe i aktualne cele plików.
Podgląd niezapisanego dokumentu liczy ten sam kompozytor gatewaya; nie zapisuje
ani nie wysyła go workerowi. Zapis dokumentu jest jawnym zleceniem synchronizacji
na przypisane maszyny, także obecnie offline.

Przypisania instrukcji i skilli używają wspólnego tag pickera: wielokrotny wybór
w comboboxie kitu, usuwalne chipy, automatyczne/ręczne tagi z liczbą komputerów
i tworzenie nowego ręcznego tagu inline. Utworzenie tagu w selektorze nie przypisuje
go automatycznie komputerom. Żywe „Applies to N computers: …” używa tej samej
funkcji selektora co gateway, uwzględnia wyłączenia maszyn oraz przecięcie fragmentu
z przypisaniem dokumentu. Licznik obejmuje również komputery offline.

Wybieramy blok:

```markdown
<!-- canopy:agent-environment:begin -->
…złożona treść…
<!-- canopy:agent-environment:end -->
```

Cały plik nie może być własnością Canopy: istniejący globalny dokument może
zawierać prywatne instrukcje. Bajty przed/za blokiem zostają bez zmian i nie
są raportowane gatewayowi. Edycja poza blokiem nie powoduje konfliktu. Duplikaty,
niekompletne znaczniki i obcy istniejący blok oznaczają drift, nie przyzwolenie
na przejęcie pliku. Treść biblioteki nie może zawierać znaczników Canopy.

Drift pokazuje tekst ostatnio zaobserwowanego **bloku** obok oczekiwanego i wybór:

- **Keep mine**: zachowaj lokalny blok; stan „Kept locally”, bez automatycznego
  nadpisania. Zmiana oczekiwanej treści lub pliku ponownie wymaga decyzji.
- **Overwrite**: zastosuj aktualny stan biblioteki tylko jeśli pełny checksum
  pliku wciąż odpowiada temu, który właściciel oglądał.
- **Import into library**: nowy dokument z lokalnego bloku, przypisany tylko
  tej maszynie; zastępuje jej efektywną kompozycję dla tego harnessu, nie
  rozsyła lokalnych instrukcji na inne OS. Następnie synchronizacja.

Przy usuniętych/uszkodzonych znacznikach import jest niedostępny: nie umiemy
oddzielić prywatnej treści od zarządzanej. Overwrite nie kasuje tekstu poza
poprawnie rozpoznanym blokiem. Użytkownik dostaje konflikt, jeśli plik zmienił
się od podglądu; stare kliknięcie nigdy nie zatwierdza nowej zawartości.

## Synchronizacja oczekiwanego stanu

Capability `agent_environment_v1`; nowe pola protokołu są addytywne, bez zmiany
`WORKER_LINK_PROTOCOL`. Starszy worker pokazuje „Update this worker”, nie dostaje
instrukcji ani rozstrzygnięć. Gateway wysyła pełny aktualny stan po połączeniu,
zmianie biblioteki/tagów i zmianie konfiguracji instancji. Offline worker dostaje
najnowszy stan przy reconnect, bez odtwarzania starych komend.

Worker serializuje reconcile, porównuje SHA-256 i utrzymuje prywatny dziennik
własności pod `data_dir`. Zapis: nowy plik w tym samym katalogu, fsync, ponowne
sprawdzenie poprzednich bajtów i rename; błędy przed rename zostawiają stary plik.
Reconcile jest idempotentny. Stan każdego celu: applied / drift / kept / error;
raport zawiera ścieżkę, harness, checksum oczekiwany/zaobserwowany i rewizję.
Niepoprawny cel nie blokuje pozostałych. Usunięcie czyści tylko nienaruszony blok
Canopy, zachowuje plik i resztę treści. Drift nigdy nie jest automatycznie usuwany.
Zmiana katalogu instancji sprząta dotychczasowy zarządzany cel tymi samymi regułami.
Worker skanuje zarządzane pliki co 15 s oraz po otrzymaniu stanu; „Refresh status”
odczytuje ostatni raport z gatewaya. Status ostatniego raportu
jest trwały w DB. Błąd lub brak raportu nie jest pokazywany jako sukces.

Rollback obejmuje błąd zapisu dziennika po zmianie pliku i nie nadpisuje późniejszej
lokalnej edycji. Nagłe przerwanie procesu między rename a zapisem dziennika może
pozostawić nieznany blok: po restarcie wymaga decyzji drift, zamiast automatycznego
przejęcia. Nie obiecujemy transakcji wieloplikowej. Przekroczenie limitu kompozycji
po wykryciu nowych tagów zatrzymuje wysyłkę dla tej maszyny z widocznym błędem;
ostatnie pliki pozostają bez zmian, połączenie workera działa dalej.

## Umiejętności — konkretny protokół etapu 2

`SaveLibrarySkill` przyjmuje `LibrarySkill`, bieżącą `expected_revision` oraz
alternatywnie listę `SkillFile` z uploadu folderu lub bajty ZIP. `SKILL.md` musi
leżeć w korzeniu skilla i mieć poprawny YAML z `name` oraz `description`.
ZIP może zawierać jeden wspólny katalog nadrzędny. Gateway sprawdza nagłówki,
CRC, rozmiary i metadane ZIP przed zapisem; nie uruchamia kodu ani instalatora.
Odrzuca linki, specjalne typy plików, traversal, ścieżki absolutne, nazwy Windows,
kolizje wielkości liter (także katalogów), konflikty plik/katalog i zip bombs.

Migracja `0058_agent_skills` dodaje owner-scoped definicje i niezmienne artefakty
wersji. `SkillArtifact` zawiera nazwę folderu, opis, SHA-256 manifestu oraz pliki
z SHA-256 i flagą executable. Opis w metadanych artefaktu jest skracany do
1024 znaków. Treść `SKILL.md` jest zapisywana i dostarczana w całości.
Instalacja skilli z dłuższymi opisami wymaga workera obsługującego tę walidację.
Upload tworzy kolejny numer wersji; wybór wcześniejszej
wersji wykonuje rollback bez mutowania historii. Selektory są takie jak dla
instrukcji. `SkillMachineOverride` wyłącza element lub przypina wersję; `version=0`
dziedziczy wybraną wersję biblioteki. Gateway odrzuca kolizje celów i ponad 25 MiB
artefaktów przypisanych jednej maszynie. Limit biblioteki: 100 skilli/właściciela.

Walidacja przypisań korzysta z bieżących artefaktów już odczytanych w bibliotece
właściciela lub zwalidowanych podczas uploadu. Niezmienne historyczne piny pobiera
jednym zapytaniem grupowym na maszynę, z kontrolą właściciela dla każdego rekordu.
Widok ustawień maszyny rozwiązuje numery wersji i hashe jednym odczytem metadanych;
nie pobiera ponownie plików dla listy wersji ani osobno dla każdego override'u.

Capability `agent_skills_v1` rozszerza istniejący `AgentEnvironmentDesired`:
`skills=4` przenosi pełne wybrane artefakty, `skill_resolutions=5` jednorazowe
decyzje. `AgentEnvironmentReport.skills=3` zawiera status każdego elementu/celu:
ID, harness, ścieżkę, zakres, wersję, applied/drift/kept/error/removed, checksum
oczekiwany i checksum całego katalogu jako token CAS. `managed_files` zawiera
wyłącznie zaobserwowane pliki z manifestu Canopy; `desired_files` dokładną
przypiętą wersję do porównania; `owned` odróżnia obcy katalog. Prywatne dodatki
nie opuszczają workera. Starszy worker z samym `agent_environment_v1` nadal
otrzymuje instrukcje, lecz nigdy skille ani ich resolutions. UI pokazuje osobno
`skills_supported`. Numer `WORKER_LINK_PROTOCOL` pozostaje bez zmian.

Duże konflikty w wielu domach współdzielą budżet 96 MiB zakodowanego raportu
porównań (gateway przyjmuje do 128 MiB). Kolejne cele zachowują pliki i pokazują
widoczny komunikat oczekiwania. Rozwiązanie wcześniejszych konfliktów zwalnia
budżet i udostępnia ich diff przy następnym reconcile; status nie znika przez
odrzucenie całego raportu.

Połączenia PostgreSQL gatewaya mają jawny limit 256 MiB na wiadomość protokołu,
zarówno z diagnostyką bazy, jak i bez niej. Obejmuje to raport do 128 MiB JSON,
formatowanie `jsonb` i pozostałe pola wiersza. Domyślne 16 MiB sterownika nie
wystarcza dla poprawnych artefaktów i raportów z plikami zakodowanymi w base64:
przekroczenie zrywało odczyt biblioteki oraz łącze workera. Limity uploadu,
przypisań i raportów pozostają takie same; zapisane wcześniej dane nie wymagają
migracji ani ponownego dodawania skilli.

Rzeczywiste cele (również każdy jawny shadow home / own-login instancji):

| Harness | CLI urządzenia | Sesje Canopy |
| --- | --- | --- |
| Claude | `<device CLAUDE_CONFIG_DIR>/skills/<name>` | `<actual isolated home>/canopy-environment/skills/<name>`; SDK ładuje ten lokalny plugin jawnie, nazwa `canopy-environment:<name>`, nadal `settingSources: ["project", "local"]` |
| Codex | `~/.agents/skills/<name>`, niezależnie od `CODEX_HOME` | `<actual CODEX_HOME>/skills/<name>` |
| Grok | `<device GROK_HOME>/skills/<name>` (domyślnie `~/.grok`) | `<actual durable home>/skills/<name>`; disposable process home ma link/junction do trwałego katalogu |
| Antigravity | `~/.gemini/antigravity-cli/skills/<name>` | `<data_dir>/antigravity-home/skills/<name>` albo `<shadow home>/skills/<name>` przypisanej instancji |

`CODEX_HOME` nie izoluje user skills w `~/.agents/skills`. Włączenie „Device CLI too”
może udostępnić te skille także innym zgodnym harnessom urządzenia. Canopy nie
kopiuje prywatnego katalogu user skills do platformy. Automatyczna synchronizacja
zachowuje lokalne wpisy użytkownika. Ich przeniesienie do archiwum wymaga osobnej decyzji.
Zmiany dostępności dotyczą nowych sesji; testy nie uruchamiają płatnych modeli.
Adapter Claude odrzuca symlinki oraz dodatkowe komponenty obok `skills/` w korzeniu
lokalnego pluginu Canopy: nie aktywuje przypadkowych hooks, MCP ani manifestu,
których właściciel nie dodał przez bibliotekę skilli. Pozostawia te pliki na dysku
i blokuje start sesji z czytelnym błędem.

Worker utrzymuje trwały `data_dir/agent-environment/skills.json`: własność celu,
ścieżki, checksumy i bity executable, bez treści. Całe drzewo odczytuje z limitami
i kontrolą symlinków. Windows nie zachowuje bitów wykonywalności POSIX: worker
pomija je wyłącznie przy porównywaniu lokalnej instalacji skilli i pluginów.
Digest artefaktu, zgoda, oczekiwany checksum raportu i manifest własności nadal
zawierają oryginalne flagi. Na POSIX zmiana tych flag nadal oznacza drift.
Zmieniona treść, brakujące pliki, dodatki i symlinki zachowują dotychczasowe reguły.

Podczas każdego skanu worker odczytuje wszystkie bajty. Pliki o rozmiarze zgodnym
z przypisanym artefaktem porównuje w buforze współdzielonym w obrębie skanowanego
drzewa. Po potwierdzeniu identycznej treści korzysta z jej zweryfikowanego SHA-256.
Dla pozostałych plików liczy skrót od nowa. Sprawdza tożsamość otwartego pliku,
zmiany podczas odczytu i limity rozmiaru. Edycja o tej samej długości z przywróconym
czasem modyfikacji jest widoczna przy kolejnym skanie. Gdy pliki i manifest
własności pozostały bez zmian, raport używa sumy kontrolnej z tego samego odczytu.
Po zapisie worker ponownie odczytuje instalację. Kontrola przy uruchomieniu
pluginu również korzysta ze świeżego odczytu.

Przy instalacji tworzy staging na tym samym filesystemie,
fsyncuje pliki, ponownie porównuje cały katalog i publikuje katalog przez rename.
Przenosi dawny katalog do backupu, sprawdza go ponownie i dopiero zapisuje manifest.
Błąd zapisu manifestu wycofuje niezmieniony zapis; journal pozwala odtworzyć stan
po przerwanym swapie. Zmienione staging/backup zostają do przeglądu i dają błąd.
Portable swap obejmuje dwa rename i krótkie okno braku ścieżki; nie jest transakcją
wielu celów. Awaria podczas stagingu przed zapisem journalu zachowuje staging
do ręcznego przeglądu zamiast ryzykować skasowanie lokalnych bajtów.

Przy aktualizacji lub wycofaniu przypisania worker usuwa zbędne katalogi po
plikach z manifestu. Dodatkowy plik lub pusty katalog użytkownika zachowuje także
swoje katalogi nadrzędne. Jeśli nowa wersja skilla zapisze plik w istniejącym
katalogu użytkownika, worker zapamiętuje ten katalog i zachowuje go przy usuwaniu
skilla. Po usunięciu całej czystej instalacji ścieżka jest wolna do ponownego przypisania.
Canopy nigdy nie przejmuje istniejącego obcego folderu, nawet przez Overwrite.
Starszy worker mógł po usunięciu skilla zostawić puste podkatalogi i skasować
wpis o własności. Dla takiej lokalizacji **Resolve local conflict → Use the Canopy version**
w web/desktop odkłada stary folder do archiwum na wybranym komputerze i instaluje przypisaną wersję.
`DeleteLibrarySkill` usuwa definicję, pozostawia niezmienne wersje i uzgadnia
usunięcie własnych plików. Edycja lokalna blokuje również usunięcie; decyzja jest
dostępna mimo usunięcia definicji. Offline worker dostaje najnowszy pełny stan.

`ResolveSkillDrift` przyjmuje worker/target ID, expected revision, obejrzany checksum
i akcję. Dla `keep-local-and-remove` wymagany jest też identyfikator skilla.
Gateway usuwa definicję po potwierdzeniu aktualnej, niezarządzanej kopii i przypisania.
Pozostałe akcje to keep/overwrite/import/archive. Keep wiąże zachowanie plików z obserwowanym i oczekiwanym
stanem. Przy blokującym dowiązaniu raport ma status `error`. Keep jest wtedy
dostępne dla przypisanej, niezarządzanej kopii urządzenia z tokenem archiwum
zgodnym z obserwowanym checksumem. Overwrite wymaga aktualnego CAS oraz własności
Canopy. Import waliduje zarządzane pliki, tworzy nową wersję i przypina ją **tylko tej maszynie**;
pozostałe zachowują wersje. Import nie obejmuje prywatnych dodatków. Rozstrzygnięcia
są jednorazowe; ponowna identyczna lokalna edycja wymaga nowej decyzji.

### Lokalne kopie skilli

Worker raportuje również nazwy i lokalizacje skilli wykrytych w katalogach CLI
Claude, Codexa, Groka i Antigravity. Skan obejmuje katalog `skills` w domu Codexa i wspólny
`~/.agents/skills`. Wpisy spoza biblioteki nie uczestniczą w obliczaniu stanu
synchronizacji przypisań. Worker sprawdza metadane katalogów i dowiązań. Raport inwentaryzacji nie zawiera treści prywatnych plików.
Pole `skill_inventory_scanned` pozwala odróżnić pełny skan od niepełnych danych
lub raportu starszego workera. Worker pomija ukryte wpisy, ogranicza liczbę
raportowanych lokalizacji do 512 i nie wystawia tokenu do przeniesienia kopii,
której metadanych nie udało się sprawdzić w budżecie skanu.

Import z inwentaryzacji korzysta z `PreviewWorkerSkill` i capability `agent_local_skill_import_v1`.
Podgląd folderu blokującego już przypisany skill wymaga dodatkowej capability
`agent_conflict_skill_import_v1` i identyfikatora skilla w żądaniu. Ta ścieżka
dopuszcza niezarządzany folder w katalogu CLI urządzenia, z aktualnym tokenem
i zgodnym przypisaniem. Dowiązania nie są źródłem takiej wersji.
Gateway sprawdza właściciela, bieżące połączenie, rewizję raportu i token wybranej
kopii. Po odczycie stanu sprawdza jeszcze ostatni zaakceptowany raport tego
połączenia: musi mieć tę samą rewizję i ten sam token kopii. Raport w trakcie
zapisu nie unieważnia poprzedniego, więc powtórzony identyczny raport nie przerywa
podglądu, a raport ze zmienioną kopią zapisany w trakcie odczytu go odrzuca.
Worker ustala ścieżkę z własnej inwentaryzacji i sprawdza, czy wpis nie zmienił
się przed odczytem lub w jego trakcie. Dowiązanie na poziomie skilla może prowadzić
do folderu w znanym katalogu skilli CLI. Dowiązania wewnątrz skilla są odrzucane.
Odczyt korzysta z limitów artefaktu skilla.
Odpowiedź zawiera pliki do przeglądu. Dopiero potwierdzenie w kreatorze zapisuje
te pliki jako wersję biblioteki, bez ponownego odczytu z dysku. Import nie przenosi
lokalnej kopii. Na połączonym komputerze z włączonym udostępnianiem konfiguracji
odczyt przechodzi przez gateway, który obsługuje tego workera.

`UseLibrarySkillVersion` przyjmuje identyfikatory workera, skilla i raportu oraz
rewizję biblioteki i listę par `target_id` / `archive_token`. Gateway sprawdza
właściciela, przypisanie oraz raport z bieżącego połączenia. Zużywa tokeny wybranej
grupy w jednej transakcji i wysyła jedno polecenie do tego workera. Worker ponownie
sprawdza każdą kopię przed przeniesieniem. Zmiana jednej z nich podczas operacji
wymaga ponownego przeglądu tej lokalizacji.
Archiwum ma postać `.canopy-skill-archive/<token>/<nazwa>` obok katalogu `skills`.
W prywatnym domu Claude archiwum znajduje się obok katalogu pluginu `canopy-environment`.
Worker udostępnia archiwizację w wygenerowanych domach Canopy, gdy gateway przyjmuje
tokeny dla takich lokalizacji. Katalogi CLI i prywatne domy agenta wskazane przez
użytkownika zachowują dotychczasowe ograniczenia.
Przy dowiązaniu przenosi sam wpis. Odłożenie lokalnej kopii zwalnia miejsce
dla przypisanej wersji Canopy, jeśli przypisanie nadal obejmuje ten cel.
Kopię można odzyskać, przenosząc ją z archiwum z powrotem pod wolną ścieżkę.

BFF: `/api/agent-environment/skills` (POST/DELETE), `/skills/resolve` i `/skills/use-version` (POST).
Foldery są kodowane base64 w JSON: produkcyjny web wymaga `BODY_SIZE_LIMIT=50M`
(domyślne 512K ani 25M nie wystarczy dla folderu 25 MiB); proxy także musi przepuścić
ten rozmiar. Upload ZIP pozostaje ograniczony do 10 MiB, pliki do 1 MiB,
1000 plików i 25 MiB po rozpakowaniu.

## Źródła — badanie etapu 3

Resolver oparto na odczycie kodu **skills 1.7.6**, commit
`9197d919034d19010ae303cf96bf19ad087dd4be`, bez uruchamiania `npx` ani kodu
repozytoriów. Źródła: [parser referencji](https://github.com/vercel-labs/skills/blob/9197d919034d19010ae303cf96bf19ad087dd4be/src/source-parser.ts),
[discovery](https://github.com/vercel-labs/skills/blob/9197d919034d19010ae303cf96bf19ad087dd4be/src/skills.ts),
[add i flagi](https://github.com/vercel-labs/skills/blob/9197d919034d19010ae303cf96bf19ad087dd4be/src/add.ts),
[skills.sh.json](https://github.com/vercel-labs/skills/blob/9197d919034d19010ae303cf96bf19ad087dd4be/src/skills-sh-config.ts),
[wyszukiwanie katalogu](https://github.com/vercel-labs/skills/blob/9197d919034d19010ae303cf96bf19ad087dd4be/src/find.ts).

CLI rozróżnia repo, subpath, GitHub tree ref, fragment `#ref@skill` i skrót
`owner/repo@skill`. Jedno repo może dostarczać wiele skilli. Root `SKILL.md` ma
pierwszeństwo; `--full-depth` rozszerza discovery. Typowe katalogi to `skills/`,
`.curated`, `.experimental`, `.system` i katalogi skills harnessów. Dodatkowe
kontenery deklaruje `skills.sh.json` przez `paths: ["./…"]`; istnieje ograniczony
fallback rekurencyjny. `metadata.internal: true` wymaga jawnej nazwy. Nazwa YAML,
a nie nazwa folderu, jest tożsamością skilla. [skills.sh](https://skills.sh) jest
katalogiem, nie paczką npm skilla; link owner/repo/skill weryfikujemy przez
`https://skills.sh/api/search?q=<name>`, a pliki zawsze pochodzą z Git.

Canopy obsługuje zgodny podzbiór referencji i flag, nie emuluje całego CLI.
Akceptuje `npx [-y] skills[@version] add …` (także a/install/i), `bunx`, `pnpx`,
`skills add`, bezpośredni URL HTTPS Git, GitHub shorthand/path/tree/blob i skills.sh.
`--skill/-s` i `--agent/-a` przyjmują listę; harnessy: claude-code/claude, codex,
grok lub `*`. `--global/-g` sugeruje również Device CLI; `--copy`, `--yes/-y`,
`--all`, `--list/-l` dają informację i nigdy nie omijają potwierdzenia Canopy.
`--full-depth` rozszerza discovery. Wersja `skills@…` nie pobiera pakietu npm.
Nieznane flagi, shell, podstawienia, operatory, env, SSH, file, plain HTTP oraz
URL z poświadczeniami/query są odrzucane. Ref podajemy jako `#branch`, `#tag`
lub `#commit`, również przez GitHub `/tree/<ref>/path` i `/blob/<ref>/path`.
Link `/blob/<ref>/path/SKILL.md` wskazuje konkretny plik definicji. Gateway
importuje cały katalog tego skilla i zapisuje jego ścieżkę oraz ref do aktualizacji.
Gdy wskazanego pliku brakuje, podgląd zgłasza błąd bez szukania skilli głębiej.
Ref z ukośnikiem można podać po `#`. W linkach `tree` i `blob` parser traktuje
pierwszy segment jako ref.

## Źródła — konkretny protokół etapu 3

Pobieranie działa **w gateway**, który ma sieć, Git i zaszyfrowany magazyn
konektorów. Worker dostaje wyłącznie istniejący `SkillArtifact`, bez URL dostępu,
tokena i komendy instalacji. Git działa ze stałym argv, prywatnym tymczasowym
HOME/config, bez checkoutu, hooks, submodułów i credential helpers. Nie potrzeba
Node/npm ani `skills`. Publiczny DNS IPv4 jest sprawdzany i przypinany do
połączenia curl; adresy prywatne/link-local/metadata są odrzucane, proxy oraz
redirecty wyłączone. Git URL musi używać HTTPS. Fixture transport i registry
endpoint są wyłącznie opcjami startowymi testu, bez pól w RPC.

Przy imporcie z adresu głównego publicznej witryny HTTPS gateway sprawdza
`/.well-known/agent-skills/index.json`, a gdy katalogu brak,
`/.well-known/skills/index.json`. Obsługuje katalog z nazwami skilli i listami
plików (`name`, `files`). `--skill` pozwala ograniczyć pobieranie do wskazanych
skilli. Pliki pochodzą z tego samego adresu HTTPS i przechodzą tę samą walidację
co pliki z Git. Połączenie używa przypiętego publicznego adresu IPv4 z weryfikacją
certyfikatu dla domeny, bez przekierowań i poświadczeń. Obowiązują limity 1 MiB
na katalog i pojedynczy plik, 1000 plików na skill oraz 25 MiB danych skilli
w podglądzie. Brak katalogu przy nowym imporcie pozwala spróbować zwykłego Git.
Zapisany rodzaj źródła przechodzi do połączonych komputerów. Zamiast commitu
wersję skilla z witryny identyfikuje suma kontrolna jego plików.

Przy imporcie skilli i marketplace pole **Source access** pozwala wybrać konto
pasujące do źródła. Dla GitHuba lista pokazuje połączone konta z **Connectors → GitHub** (mobile: **Settings → GitHub**),
w tym wybrany tam PAT. Domyślny dostęp publiczny nie używa konta. Zmiana źródła
usuwa wybór konta, które już do niego nie pasuje.

Dla konta GitHub gateway sprawdza kanoniczną nazwę repozytorium. Przy device flow
odświeża katalog instalacji i wymaga aktywnej instalacji z dostępem do zawartości
tego repozytorium. Dla PAT sprawdza prawo odczytu repozytorium i rewizję
poświadczenia. Odczytuje ref, drzewo i wybrane bloby przez HTTPS do `api.github.com`,
pod ustalonym numerycznym ID repozytorium. Odrzuca przekierowania i ucięte drzewa,
stosuje te same reguły dotyczące dowiązań i submodułów co przy pobieraniu przez Git
oraz sprawdza rozmiary i sumy Git pobranych blobów.
Gateway wysyła token do API GitHuba bezpośrednio z pamięci procesu.
Preview i zapisane źródło wskazują parę `github:<GitHub user ID>:<repository ID>`.
Zapis potwierdza też bieżący dostęp do zawartości przez odczyt metadanych zamrożonego
commitu pod tym ID. Kolejne sprawdzenia weryfikują tę samą parę. Na połączonym komputerze
aktualizacja wymaga lokalnego połączenia tego samego konta w **Connectors → GitHub** (mobile: **Settings → GitHub**).
Zatwierdzone pliki nadal synchronizują się jako część biblioteki.

Na liście pozostają dotychczasowe konta connectorów z OAuth lub nagłówkiem
Authorization. Własny connector musi mieć ten sam origin co repo. Oficjalny
connector GitHub z dokładnym endpointem `https://api.githubcopilot.com/mcp/` może
autoryzować wyłącznie `https://github.com`. Gateway odszyfrowuje tylko
Authorization/access token. Bearer GitHub zamienia na Basic `x-access-token`.
Nagłówek dostaje wyłącznie proces fetch przez środowiskową konfigurację Git
ograniczoną do URL repozytorium. W preview i źródle pozostaje ID konta.
Add/apply sprawdza właściciela, stan połączenia i host. Błędy Git są zastępowane
stałymi komunikatami bez stderr. Granty repozytoriów dla agentów i botów nie
służą do pobierania źródeł biblioteki.

Migracja `0059_agent_skill_sources` dodaje commit do niezmiennych wersji i trwałe,
owner-scoped preview. Addytywne UI RPC i BFF POST
`/api/agent-environment/skills/source/{preview,add,check,apply}`:

1. `PreviewSkillSource(command, credential_account_id)` parsuje referencję,
   rozwiązuje ref Git do SHA lub pobiera pliki z witryny i zamraża ich treść.
   Zwraca `SkillSourcePreview`: ID, źródło, ścieżki i pełne artefakty skilli, licencję repo, notices,
   sugerowane harnessy/Device CLI, expiry. Nie zmienia biblioteki ani workerów.
   Panel importu pokazuje pliki i treść, wyróżnia scripts/hooks,
   executable, shebang oraz pliki interpretowane; właściciel wybiera skille
   i zwykłe przypisania przed **Add and sync**. Cache: 30 minut, do 5 preview/owner.
   Podgląd z Git pomija skille z błędną składnią YAML i wskazuje pominięty
   plik w komunikacie. `--skill` dopasowuje nazwy z nagłówków `SKILL.md`
   i udostępnia do zatwierdzenia tylko wskazane skille. Jeśli w typowych
   katalogach brakuje żądanej nazwy, gateway przeszukuje też głębsze katalogi
   w obrębie źródła. Żądanie kończy się błędem, gdy nie ma poprawnych wyników
   lub brakuje wskazanego skilla.
2. `AddSkillSource(preview_id, paths, assignment, expected_revision)` potwierdza
   dokładne zamrożone artefakty, nawet gdy upstream już się przesunął. Atomowo
   tworzy wybrane definicje i wersję 1; source policy zaczyna z manual update.
   Zwykła walidacja przypisań i reconcile pozostają jedyną ścieżką do workerów.
3. `CheckSkillSource(id)` ponownie pobiera zapisany ref i ścieżkę lub skill o
   zapisanej nazwie z witryny. Porównuje tożsamość skilla, zapisuje czas/błąd,
   SHA kandydata i ID preview. Zwraca też
   bazowy checksum; zapis metadanych zwiększa rewizję. UI odczytuje świeżą
   rewizję, pokazuje **Update available**, pliki added/modified/removed,
   script/executable oraz diff wybranego pliku z numerami zakresów, dodanymi i usuniętymi
   wierszami i maksymalnie trzema wierszami kontekstu z każdej strony. Web/desktop od razu pokazuje pierwszy
   zmieniony plik, a na mobile diff otwiera się z listy plików. Zmiana uprawnień
   wykonywania ma osobny komunikat. Dla plików binarnych UI pokazuje metadane,
   a gdy diff przekracza limit podglądu, udostępnia obie wersje tekstu.
   Przy identycznych plikach z Git podgląd pokazuje samą zmianę commitu.
4. `ApplySkillSource(id, preview_id, expected_revision)` wymaga tego samego
   źródła/ref/ścieżki/konta, nazwy i bazowego checksum. Tworzy kolejny niezmienny
   numer wersji z SHA kandydata, usuwa wykorzystany preview i uzgadnia stan.
   Upload własnego folderu odłącza źródło. `SaveLibrarySkill` nie pozwala
   podmienić provenance: przyjmuje tylko auto-update/pin. Wybór wcześniejszej
   Library version zachowuje jej commit i automatycznie przypina element.

Gateway przy starcie i co minutę wybiera elementy wymagające sprawdzenia po
godzinie. Pin pauzuje okresowe sprawdzanie; Check upstream pozostaje dostępne.
Manual jest domyślny. Osobny opt-in **Automatic updates** per skill dopuszcza
zmiany dokumentacji/zasobów, ale zmiany skryptów lub bitów executable zawsze
pozostawia do ręcznego review. To heurystyka plików, nie analiza bezpieczeństwa
instrukcji; także SKILL.md może zmienić zachowanie agenta. Błąd upstream nie
zmienia zainstalowanego artefaktu. Definicje, wybrane SHA, błędy i kandydaci
przeżywają restart; po wygaśnięciu preview potrzebny jest kolejny check.
Rewizja oraz checksum blokują zapis na podstawie nieaktualnego przeglądu.

Pełny podgląd repozytorium ma limity 16 MiB na plik i 50 MiB danych. Przy
imporcie skilla po nazwie lub z podanej ścieżki gateway pobiera drzewo bez
blobów, odczytuje pliki `SKILL.md` i pobiera brakujące obiekty wybranych
skilli z tego samego commitu. Serwer bez obsługi filtrowania może zwrócić
pełny pakiet. Dla każdego importu obowiązuje limit 5000 plików w drzewie
i 64 MiB danych na dysku tymczasowym. Odczyt plików `SKILL.md` na potrzeby
wyboru ma osobny limit 25 MiB. Podgląd obejmuje do 100 skilli, po 1000 plików
i 1 MiB na plik, łącznie do 25 MiB.

Pełny podgląd repozytorium i import marketplace odrzucają dowiązania symboliczne
i submoduły w całym drzewie. Przy wyborze po ścieżce lub nazwie gateway liczy
te wpisy do limitu 5000, ale nie odczytuje ich treści ani nie podąża za nimi.
Odrzuca je na ścieżce do skilla, w dowolnym miejscu jego katalogu oraz w miejscu
`SKILL.md` lub `skills.sh.json`, gdy używa tych plików do wyszukania skilli.
Inne specjalne wpisy zawsze blokują import. Walidacja przenośności ścieżek obejmuje
pliki wybranych skilli, a przy imporcie marketplace całe drzewo.
Nie wykonuje się filtrów repo. Fetch jest shallow,
stdout/stderr ograniczone, pojedynczy proces ma 60 s, całe resolution 120 s
(także oczekiwanie na DNS można anulować). Shallow fetch wymaga smart HTTP;
dumb HTTP jest odrzucany przed odczytem alternatywnych adresów obiektów.
Bundle URI, packfile URI i rekurencja submodułów są wyłączone.
Co 50 ms sprawdzany jest limit katalogu 64 MiB; próbkowanie może chwilowo go
przekroczyć, nie jest twardą quota filesystemu. Gateway rozwiązuje jedno źródło
naraz; kolejne żądanie dostaje błąd zajętości. Shutdown anuluje własną grupę
procesów Git i czeka na sprzątnięcie repo przed zamknięciem runtime bazy.
Nie uruchamiamy skryptów, instalatorów, hooks ani testów upstream.

Docker gateway zawiera Git; samodzielna binarka wymaga Git w PATH i CA na hoście.
Desktopowy BFF oraz Docker/compose/`.env.example` ustawiają `BODY_SIZE_LIMIT=50M`.
To tylko bootstrap serwera, a nie konfiguracja użytkownika. Proxy musi dopuścić
ten sam rozmiar; folder 25 MiB staje się około 34 MiB po base64 w JSON.
Marketplace `plugin@marketplace` opisano poniżej. Pobieranie paczek npm
i linked library pozostają poza zakresem implementacji.

## Marketplace i pluginy

Formaty opisują oficjalne [Claude plugin reference](https://code.claude.com/docs/en/plugins-reference),
[marketplace](https://code.claude.com/docs/en/plugin-marketplaces),
[marketplace reference](https://code.claude.com/docs/en/plugins/marketplace-reference.md)
i [settings](https://code.claude.com/docs/en/settings.md): katalog
`.claude-plugin/marketplace.json`, `/plugin marketplace add …`,
`/plugin install name@marketplace`, `extraKnownMarketplaces`, `enabledPlugins`,
`plugins/installed_plugins.json` v2 i cache pod rzeczywistym domem Claude.
Źródło `directory` pozwala deklarować lokalny katalog bez komendy interaktywnej;
`autoUpdate: false` utrzymuje zatwierdzony snapshot.

Codex ma natywne pluginy — nie zastępujemy ich luźnymi MCP/prompts.
[Oficjalna dokumentacja](https://developers.openai.com/codex/plugins/)
przekierowuje obecnie do `learn.chatgpt.com/docs/plugins`. Format ustalono też
z przypiętego źródła **rust-v0.164.0**:
[schema config](https://github.com/openai/codex/blob/rust-v0.164.0/codex-rs/core/config.schema.json),
[installed](https://github.com/openai/codex/blob/rust-v0.164.0/codex-rs/core-plugin-common/src/installed.rs),
[store](https://github.com/openai/codex/blob/rust-v0.164.0/codex-rs/core-plugins/src/store.rs),
[loader](https://github.com/openai/codex/blob/rust-v0.164.0/codex-rs/core-plugins/src/loader.rs)
i [marketplace](https://github.com/openai/codex/blob/rust-v0.164.0/codex-rs/core-plugins/src/marketplace.rs).
CLI oferuje `plugin add/list/remove` i `plugin marketplace add/list/upgrade/remove`.
Obsługuje `.agents/plugins/marketplace.json`, format Claude oraz lokalne źródła
string i `{source: "local", path: "./…"}`. Aktywacja to
`[plugins."name@marketplace"] enabled = true`; lokalny marketplace deklaruje
`[marketplaces.name] source_type = "local", source = "<path>"`.
Cache to `plugins/cache/<marketplace>/<plugin>/<version>`; wariant `local`
ma pierwszeństwo przy wyborze zainstalowanej wersji.

## Marketplace i pluginy — protokół etapu 4

Gateway rozwiązuje skrót GitHub lub repo HTTPS z opcjonalnym `#ref` przez ten sam
transport i magazyn poświadczeń co etap 3. Przyjmuje wyłącznie zamknięte przepisy
`/plugin marketplace add …`, `/plugin install name@marketplace` oraz ich odpowiedniki
`claude plugin …` / `codex plugin …`; nigdy nie uruchamia wklejonego tekstu w shellu.
Preview zamraża commit i pliki na 30 minut, nie zapisuje przypisania. Zapis katalogu
i zatwierdzenie pluginu są osobnymi operacjami. **Check upstream** czyta śledzony ref;
**Save updated catalog** nie zmienia uruchamianego kodu. Edytor pluginu porównuje
zatwierdzoną wersję z kandydatem przez wspólny diff etapu 3.

Biblioteka obsługuje kompletne, repozytoryjne katalogi `./plugins/name`, z manifestem
`.claude-plugin/plugin.json` lub `.codex-plugin/plugin.json`. Dwa manifesty muszą
mieć tę samą nazwę. Plugin Claude jest zgodny również z Codex; sam manifest Codex
nie deklaruje zgodności z Claude. Zewnętrzne Git/npm/URL entries są widoczne
z przyczyną niedostępności. Root `./`, nested marketplaces i automatyczne zależności
pluginów nie są instalowane. Bundle rezerwuje jeden plik i 1 KiB na lokalny katalog
(maksymalnie 999 plików źródłowych, 1 MiB/plik, 25 MiB minus 1 KiB na bundle).
Nie uruchamiamy instalatorów ani dependency managera;
potrzebne programy muszą już istnieć w środowisku harnessu.

Każda aktywacja/zmiana przypisania wymaga jawnego, domyślnie niezaznaczonego
potwierdzenia dokładnego checksumu. UI udostępnia wszystkie pliki, manifesty,
hooks, MCP i skrypty; oznaczenia komponentów są pomocnicze, nie stanowią analizy
bezpieczeństwa kodu. Gateway sprawdza zgodę niezależnie od UI i zapisuje ją atomowo
z przypisaniem w audycie (`checksum`, commit, wersja). Nowy kod wymaga nowej zgody;
pluginy nie mają auto-update. Nieusunięta zatwierdzona wersja pozostaje dostępna
do edycji/usunięcia także po zniknięciu pluginu z katalogu upstream.

Selektory/tagi są wspólne z instrukcjami i skillami. Domyślny cel UI to sesje Canopy;
**Device CLI too** jest osobnym opt-in. Capability `agent_plugins_v1` rozszerza
`AgentEnvironmentDesired.plugins=6`, `plugin_resolutions=7`, raport `plugins=4`.
Starszy worker nie dostaje pluginów; UI pokazuje potrzebę aktualizacji. Artefakt
wykorzystuje istniejącą kopertę plików i SHA-256, bez źródłowych poświadczeń.
Limity: 30 marketplace, 100 pluginów, do czterech trwałych preview/właściciela,
25 MiB artefaktów pluginów/worker, 384 docelowe katalogi i łącznie 512 statusów
bundle/aktywacji. Porównania skilli
i pluginów współdzielą budżet raportu 96 MiB (gateway 128 MiB).

Worker instaluje do każdego faktycznego domu platformy, także jawnego shadow home,
oraz opcjonalnego domu CLI: `plugins/cache/canopy-<uuid>-<harness>/<name>/<version>`.
Claude używa `local`. Codex używa wersji z `.codex-plugin/plugin.json`, a przy
braku tego manifestu — z `.claude-plugin/plugin.json`; brak pola wersji lub `null`
oznacza `local`. Wersja musi być niepustym, bezpiecznym segmentem ścieżki.
Błędna wersja blokuje dany cel, bez przerywania usuwania poprzednich przypisań
i uzgadniania aktywacji pozostałych pluginów. Zgodność
potwierdzono z Codex 0.164.0 i 0.169.0, także przy wymuszonym odświeżeniu
marketplace. Codex nie przenosi wtedy zatwierdzonego katalogu podczas sesji.
Sufiks harnessu zapobiega kolizji, gdy dwa harnessy dzielą jeden shadow home.
Dodaje deterministyczny lokalny katalog `.claude-plugin/marketplace.json` wskazujący
wyłącznie zatwierdzony bundle; raport plików obejmuje też ten wygenerowany plik.
Digest zgody w gateway pozostaje digestem oryginalnego artefaktu.

Istniejący własny katalog `local` jest usuwany przed instalacją natywnej wersji.
Jeśli wcześniejszy Codex już przeniósł go do wersjonowanego cache, worker odzyskuje
własność wyłącznie po zgodności pełnego manifestu plików z dziennikiem, w tym samym
domu, namespace i nazwie pluginu, bez dodatków, obcych pustych katalogów i symlinków.
Zmiana klucza celu w dzienniku jest atomowa. Zmodyfikowane albo niejednoznaczne
katalogi pozostają do rozstrzygnięcia. Aktualizacja i powrót do starszej wersji
najpierw usuwają poprzedni własny katalog; obce lub zachowane katalogi obok wersji
blokują aktywację i start sesji, ponieważ natywny Codex mógłby wybrać inny cache.

Claude: własne namespace w `settings.json` (`enabledPlugins`,
`extraKnownMarketplaces`) i `plugins/installed_plugins.json` v2; SDK ładuje gotowe
lokalne pluginy jawnie, zachowuje `settingSources: ["project", "local"]`.
Codex: własny blok `# canopy:plugins:begin/end` w `config.toml`, natywne tabele
pluginów i lokalnych marketplace. Pozostałe ustawienia zostają lokalne i nie są
raportowane. Nie kopiujemy prywatnych user settings do platformy.

Własność: `data_dir/agent-environment/plugins.json`, konfiguracja aktywacji:
`plugin-config.json`; transakcja katalogu i journal jak dla skilli. Lokalne zmiany
lub nowe pliki zatrzymują aktywację. Keep/Overwrite korzystają z jednorazowego CAS;
import plugin driftu nie istnieje, bo omijałby przegląd kodu. Usunięcie zachowuje
obce pliki i puste katalogi, a przy drifcie czeka na decyzję. Znaczniki Claude
`.in_use` i `.in_use/<pid>` nie są kodem pluginu: nie powodują driftu ani blokady
startu sesji, pozostają lokalne, są zachowywane przy aktualizacji/usunięciu i nie
trafiają do porównań. Ta sama reguła dotyczy wrappera skilli Claude. Kontrola nadal
odrzuca symlinki i pliki specjalne w znacznikach; wyjątek nie dotyczy Codexa.
Dziennik zachowuje własność resztek cache, dzięki czemu
ponowne przypisanie nie przejmuje obcego katalogu. Przy usuwaniu pusty wpis
własności pozostaje do zakończenia sprzątania transakcji i usunięcia katalogu;
restart kończy przerwaną operację przed instalacją następnej wersji. Prywatne dodatki nie trafiają
do porównań i blokują ponowne włączenie do czasu ich przeniesienia.

Receipt `canopy-<harness>-plugins.json` opisuje gotowe bundle i digest zarządzanych
części konfiguracji. Start nowej sesji platformy sprawdza receipt, pliki i aktywację;
zmiana lub niekompletny reconcile daje błąd. Reconcile nie wykonuje pluginów.
Digest instalacji w receipt stosuje tę samą projekcję flag Windows co reconcile;
starsze własne receipt są aktualizowane po poprawnej synchronizacji, bez obejścia
kontroli przy starcie. Dziennik swapu nadal porównuje rzeczywiste snapshoty dysku.
Zarządzane obiekty JSON są porównywane po uporządkowaniu kluczy, także zagnieżdżonych;
sama kolejność kluczy nie powoduje driftu. Kolejność tablic i wartości nadal mają
znaczenie. Reconcile odczytuje też wcześniejsze digesty i aktualizuje własne
potwierdzenia bez przejmowania obcej konfiguracji.
Stan applied potwierdza zapis plików; nie dowodzi dostępności binariów wymaganych
przez MCP/hook ani ich poprawnego działania. Test zgodności używa natywnych
`claude plugin list --json` i `codex plugin list --json --marketplace …`.
To formaty sprawdzone na podanych wersjach, bez obietnicy obsługi starszych CLI.
Aktywne sesje/procesy mogą zachować cache; dla Codexa może być potrzebny nowy
app-server (restart workera z UI po zakończeniu tur). Nie mutujemy uruchomionych modeli.

Schemat obejmuje migracje `0057_agent_environment`, `0058_agent_skills`,
`0059_agent_skill_sources` i `0060_agent_plugins`.

## Bezpieczeństwo, Docker i połączone komputery

Każde CRUD, preview, tag i resolution filtruje po właścicielu w gateway.
Współdzielony worker nie dostaje prywatnego globalnego środowiska żadnego z
użytkowników: globalny plik OS nie daje izolacji per wątek. Skill to kod wykonywalny;
właściciel zatwierdza źródło i aktualizacje. Brak sekretów w instrukcjach/paczkach,
auth i connector grants nigdy nie należą do synchronizowanej biblioteki.

Limity projektu: 100 dokumentów/właściciela, 64 fragmenty/dokument, 24 KiB
wynikowej instrukcji/harness/worker, 256 KiB czytanego pliku. Budżet Codexa
obejmuje też projektowe instrukcje, więc UI pokazuje wielkość podglądu. Upload
skilli: 10 MiB archiwum, 25 MiB po rozpakowaniu, 1000 plików, 1 MiB/plik;
odrzucamy symlinki, urządzenia, ścieżki absolutne, `..`, case-collisions i zip bombs.
Źródła upstream wymagają HTTPS, wyłączają redirecty i odrzucają
metadata/link-local oraz poświadczenia w URL.

Docker worker synchronizuje do **własnego wolumenu**, nie domu hosta. Read-only
volume daje widoczny błąd. Kod pluginu/skilla nie instaluje zależności OS; zmiana
obrazu to jawna czynność właściciela. Na Windows stosujemy copy/rename bez wymogu
uprawnień do symlinków, a ochronę dostępu zapewnia ACL użytkownika workera.

Połączone komputery dzielą bibliotekę: dokumenty z fragmentami, skille z wersjami,
źródłami, pinem i auto-update, marketplace'y z zamrożonymi katalogami, pluginy
z zatwierdzonymi wersjami oraz przypisania (selektory i tagi). Wersje przechodzą
łączem po hashu treści, a odbiorca sprawdza je jak upload
([treść biblioteki](linked-computers.md#treść-biblioteki)). Lokalne zostają nadpisania
maszyn, tagi workerów, raporty, drift, rozstrzygnięcia i wyniki sprawdzeń upstream.
Każdy gateway stosuje przypisania wyłącznie do swoich workerów. Zgoda na plugin to
checksum wybranej wersji: odbiorca przyjmuje tylko treść o tym checksumie, więc
dociera wyłącznie kod, który właściciel zatwierdził.

## Ograniczenia synchronizacji

Zmiany plików nie przeładowują pamięci już uruchomionych modeli. Działający
Codex app-server może wymagać restartu workera po zakończeniu tur. Nie ma
transakcji obejmującej wiele plików; journal i rozstrzygnięcia driftu chronią
lokalne edycje po przerwanym zapisie. Capability negocjuje worker Canopy,
nie minimalną wersję CLI. Format cache pluginów zależy od wersji harnessu.
Wymagane przez hooks/MCP programy muszą być dostępne na workerze.
