# Profile agentów ACP

Status (2026-12-26, kod źródłowy). Adapter uwzględnia tryb Plan przy
wywołaniu [stałych powłok wątku](execution.md#stała-powłoka-wątku).
Dostępność zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). Przy [zmianie worktree lub projektu](worktrees.md#zmiana-worktree-przez-agenta) worker otwiera nową sesję ACP w katalogu docelowym. Pierwsza tura dostaje historię z Canopy. Pozwala to zmienić katalog także w CLI wymagającym stałego `cwd` dla danego ID sesji. Dostępność zależy od [wydania](release.md).

Aktualizacja (2026-12-07, kod źródłowy). Sonda katalogu przekazuje znacznik
`supports_steer` na podstawie wynegocjowanych możliwości (`ACP v2` lub `_meta.steering.supported`
w ACP v1). Kompozytor i kolejka oferują steer wyłącznie dla instancji, które
potwierdziły obsługę na workerze z `acp_steer_v1`; pozostałe profile działają
od razu w trybie kolejki.

Status (2026-11-29). Worker uruchamia zwykłe wątki z natywną instancją ACP.
Canopy oferuje również gotowe profile Pi, Oh My Pi i Vercel fx z instalacją
i sprawdzaniem aktualizacji na workerze. Agent oficjalnego SDK
potwierdził obsługę ACP v2 Preview. Dostępność
w kanałach określa [proces promocji](release.md).

## Uruchomienie

W **Settings → Providers → Add → ACP agent** wybierz gotowe polecenie. Formularz
oferuje m.in. OpenCode, GitHub Copilot CLI, Cursora, Mistral Vibe, Qwen Code,
Pi, Oh My Pi i Vercel fx. Możesz też podać własny
program obsługujący ACP przez stdio. Dla OpenCode 2.x polecenie to `opencode`
z jednym argumentem `acp`. Dla GitHub Copilot CLI to `copilot` z argumentami
`--acp` i `--stdio` w osobnych polach.
[OpenCode 2.x](https://github.com/anomalyco/opencode/blob/v2.4.2/services/site/src/docs/content/cli/acp.mdx)
· [ACP w GitHub Copilot CLI](https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server)

Wskaż własny worker z zainstalowanym CLI. Jeśli potrzebujesz instalacji, wybierz
wersję z rejestru i własny worker online. Po instalacji formularz zawiera gotowe
polecenie dla tego workera. Nadaj instancji nazwę i zapisz ją przez **Add instance**.
Tę nazwę zobaczysz przy wyborze agenta wątku. [Instalacja z ACP Registry](acp-registry.md)

Trzy źródła utrzymywane przez Canopy korzystają z wydań wskazanych przez wydawców.

| Profil | Uruchomienie i instalacja |
| --- | --- |
| Pi | Polecenie ręczne to `openma-pi-acp`. Dla instalacji zarządzanej worker pobiera z npm adapter `@openma/pi-acp` oraz `@earendil-works/pi-coding-agent` zgodny z jego deklaracją `peerDependencies`. Wersja np. `0.1.9+pi.1.7.0` identyfikuje oba składniki. Worker sprawdza oba zainstalowane pakiety. Lokalny launcher przekazuje OpenMA ścieżkę silnika z tej samej instalacji przy każdym starcie, także po aktualizacji samego silnika. Instalacja wymaga Node i npm zgodnych z pakietami. OpenMA 0.1.9 i Pi 1.7.0 deklarują Node od 22.19. Osobny publiczny wpis `pi-acp` pochodzi od innego autora i ma własne możliwości. [OpenMA 0.1.9](https://github.com/openma-ai/pi-acp/blob/v0.1.9/README.md) |
| Oh My Pi | Samodzielny program `omp` z argumentem `acp`. Worker wybiera binarkę wydawcy dla macOS, Windows lub Linuksa (glibc lub musl), dla x86-64 lub ARM64. Sprawdza pozycję pliku w `SHA256SUMS.txt` wydania i zapisuje znacznik zarządzanej instalacji rozpoznawany przez OMP. [Wydanie 19.3.0](https://github.com/can1357/oh-my-pi/releases/tag/v19.3.0) |
| Vercel fx | `fx acp`. W instalacji zarządzanej argumenty początkowe to `acp --permission-mode ask`, a `FX_AUTO_UPGRADE=0` wyłącza aktualizator fx. Wydanie 0.0.18 zawiera archiwa macOS i Linuksa dla x86-64 i ARM64, z osobnym plikiem SHA-256 dla każdego archiwum. Na Windows ta dystrybucja jest niedostępna. [Wydanie 0.0.18](https://github.com/vercel-labs/fx/releases/tag/v0.0.18) |

Przy sprawdzaniu wersji OMP i fx worker odczytuje docelowy tag z publicznego
odnośnika `releases/latest` wydawcy. Instalacja weryfikuje nazwę pliku i SHA-256
z wydania przypiętego do tagu. Ustawienia aktualizacji i warunki przełączenia
istniejącego profilu opisują [Aktualizacje CLI](provider-cli.md).

Program i pełna lista argumentów są ustawieniami właściciela workera. Worker
rozwiązuje ścieżkę programu poza katalogiem projektu i przekazuje argumenty
osobno, zachowując m.in. spacje. Środowisko procesu obejmuje podstawowe
zmienne systemowe, lokalizacje konfiguracji użytkownika i zmienne wybranej
instancji. W PATH pozostają katalogi bezwzględne. Do logowania służy CLI
na komputerze workera lub dane jawnie przypisane do instancji. Program działa
z uprawnieniami użytkownika systemowego workera. Ustawienie Device login
na None wyłącza takie instancje, ponieważ własny program może sam korzystać
z magazynów logowania na urządzeniu.

Jeśli zapisany wątek nadal może wznowić sesję tego profilu, gateway chroni
jej powiązanie z programem, argumentami i środowiskiem sesji na danym workerze.
Aby użyć innego polecenia lub magazynu sesji, dodaj drugi profil i wybierz go
w kompozytorze. Oryginalna rozmowa będzie nadal wskazywać swój program.

## Sesja, model i narzędzia

Narzędzia `thread_shell` i `ssh_shell` wymagają aktywnej tury w tej samej
sesji ACP także po uzyskaniu zgody. Worker sprawdza tryb Plan podczas
wznawiania sesji oraz po aktualizacji trybu lub opcji przez agenta.
Widoczność tych zmian zależy od informacji przekazanych przez klienta ACP.
Klient może poprosić o dodatkową zgodę na MCP. Sam tytuł pytania nie
potwierdza, że operacja dotyczy serwera Canopy.

Każdy wątek ma własny proces i zestaw mostów MCP. Worker negocjuje ACP v2
Preview lub v1 i przekazuje rzeczywisty `cwd` wątku. Po wyładowaniu procesu
wznawia zapisane ID przez obsługiwane `session/load` lub `session/resume`.
Brak obsługi wznowienia lub utrata natywnego zapisu powoduje błąd przy próbie
otwarcia istniejącej rozmowy. OpenCode wymaga przy tym tego samego `cwd`.

Katalog pochodzi z `configOptions` sesji sondy w katalogu tymczasowym.
Sonda odczytuje opcje modelu i wysiłku także po zmianie modelu, bez wysyłania
promptu do modelu. Jeśli CLI odrzuci wybór jednej ze zgłoszonych pozycji,
katalog pomija ją i podaje szczegóły. Na przykład lokalny dostawca Copilota
zgłaszał opcję Auto, której następnie odmówił. Starszy agent może zwrócić `models.availableModels`.
Worker używa wówczas `session/set_model` i pokazuje tylko wysiłki, które agent
zgłosił dla danego modelu. Pusty katalog pozwala uruchomić sesję z wyborem
domyślnym CLI. Jawny wybór niedostępnego modelu, wysiłku lub szybkości
powoduje błąd przed wysłaniem promptu. Ustawienia projektu mogą zmienić wybór
dostępny w rzeczywistej sesji względem sondy.

fx oznacza zarówno dostawcę, jak i model kategorią ACP `model`. Worker
odczytuje selektor modelu po identyfikatorze. Pokazuje modele aktywnego dostawcy
i wybiera model na jego trasie także po wznowieniu. Dostawcę można ustawić
w konfiguracji fx lub argumentem `--provider` w profilu.

Przyznane narzędzia Canopy, pamięci, konektorów i automatyzacji trafiają
do sesji przez prywatne mosty HTTP MCP na loopbacku. Dla agenta obsługującego
MCP przez stdio worker dostarcza lokalny proces pośredniczący. Gateway nadal
autoryzuje każde wywołanie zgodnie z grantami wątku. Adapter pomija narzędzia
`request_secret` i `list_project_secrets`. W Agent Browser użycie zapisanego
loginu oraz uwierzytelniania HTTP Basic z zapisanymi danymi jest niedostępne
dla konfigurowalnych agentów ACP. Obsługa terminala i plików klienta
ACP wymaga oddzielnej implementacji. Natywny shell i narzędzia plikowe CLI
mogą działać bez tych możliwości klienta. [Narzędzia automatyzacji](automation-tools.md)

Worker zapisuje tekst, rozumowanie i narzędzia w transkrypcie. W v2
uwzględnia identyfikatory, zastąpienie i wyczyszczenie wiadomości oraz
przyrostowe treści wywołania narzędzia i strukturalne zmiany plików.
Stop wysyła anulowanie do bieżącej sesji, zamyka oczekujące zgody i rozlicza
przerwaną turę. Przy braku odpowiedzi na anulowanie worker kończy proces.

## Zgody

W trybie **Ask first** do wątku trafiają żądania zgody, które agent przekazał
przez ACP. W **Full access** worker automatycznie wybiera jednorazową zgodę
spośród opcji żądania. Gdy CLI oferuje wyłącznie trwałą zgodę, worker odmawia
lub anuluje żądanie. Zgoda na powtórzenie operacji w sesji Canopy dotyczy
tej samej opisanej operacji w pamięci procesu. O tym, które operacje w ogóle
wysyłają żądanie, decyduje CLI, jego konfiguracja i wtyczki. Własny program
może działać na urządzeniu już podczas startu. Dostępnymi trybami dla tej
instancji są Ask first i Full access.

**OpenCode 2.x.** Dla programu o nazwie `opencode` uruchamianego z argumentem
`acp` worker przeznacza osobną bazę `OPENCODE_DB` na wątek i instancję.
Trwałe zgody projektu z bazy urządzenia nie są dziedziczone. W Ask first
worker scala JSON/JSONC z `OPENCODE_CONFIG_CONTENT` z regułami wbudowanego
agenta Build. Ustawia dla niego `ask`, zamienia jawne `allow` w regułach
inline na `ask` i zachowuje ich odmowy. Wyłączenie narzędzia `execute`
w Build udostępnia modelowi pojedyncze narzędzia do oceny. Nakładka obowiązuje
wyłącznie w tym procesie. Inna nazwa programu, inny agent główny, subagenty,
wtyczki i nadrzędne reguły instalacji mogą mieć własną politykę.
Ograniczenia administracyjne OpenCode można wyrazić przez `policies`.
[Reguły uprawnień](https://github.com/anomalyco/opencode/blob/v2.4.2/services/site/src/docs/content/permissions.mdx)
· [Polityki OpenCode](https://github.com/anomalyco/opencode/blob/v2.4.2/services/site/src/docs/content/policies.mdx)

**GitHub Copilot CLI.** W Ask first worker wyłącza środowiskowe opcje
automatycznej i wspomaganej zgody przy uruchamianiu programu `copilot`.
Odrzuca argumenty automatycznej zgody, np. `--allow-all`, `--allow-tool`
i `--autopilot`. W sesji zgłaszającej się jako Copilot ustawia dostępną
politykę ACP `allow_all=off`, także po wznowieniu. W razie potrzeby wychodzi
w tym celu z trybu Autopilot. Jeśli CLI nie oferuje ani nie potwierdza tej
polityki, otwarcie sesji Ask first kończy się błędem. Reguły oraz przyznane
wcześniej uprawnienia w natywnym profilu nadal wpływają na to, które działania
trafią do oceny przez ACP. Przy niestandardowym wrapperze właściciel odpowiada
także za jego argumenty i skutki startu.

**Mistral Vibe.** Przy nowej i wznowionej sesji Ask first worker ustawia
politykę `ask` i sprawdza odpowiedź Vibe. Domyślne w Vibe 3.1.4
`accept-edits` pozwalało na automatyczne edycje. Reguły narzędzi w profilu
i polityka administratora nadal obowiązują. Sonda katalogu odczytuje modele
oraz poziomy `thinking` aktywnego modelu bez przełączania modeli. Vibe
utrwala jawne zmiany modelu i wysiłku przez ACP we własnym `config.toml`,
również podczas konfiguracji rzeczywistej sesji.

**Qwen Code.** W Ask first worker zmienia m.in. natywne `auto` lub `yolo`
na `default` i sprawdza wynik także po wznowieniu. Pozostawia aktywny tryb
`plan`, w którym Qwen ogranicza zapisy. Odrzuca argument `--allowed-tools`,
ponieważ Qwen Code 0.29.0 potrafił z nim wykonać zapis bez zgody nawet
w `default`. Natywne reguły `permissions.allow` i `permissions.deny`
oraz uprawnienia zapisane w CLI również decydują o wysyłaniu żądań.
Dla obu agentów nierozpoznana aktywna polityka lub brak potwierdzenia wyboru
przerywa otwarcie sesji Ask first.

**Pi z OpenMA.** Pi może bez pytania wykonywać własne operacje zapisu i polecenia
shell. Profil i rozszerzenia Pi decydują, które działania wymagają zgody.
Canopy obsługuje żądania `session/request_permission` przesłane przez adapter.

**Oh My Pi.** Domyślna polityka OMP 19.3.0 przekazuje przez ACP m.in. żądania
dla poleceń shell i destrukcyjnych operacji plikowych. Zwykły `write` wykonał
się bez żądania zgody. OMP ma też natywną politykę `--approval-mode always-ask`.
Z tą flagą zwykły zapis został odrzucony bez karty, również po wznowieniu.
OMP obsługuje takie ogólne potwierdzenia przez formularze ACP, których klient
Canopy obecnie nie ogłasza. Własne reguły OMP i jawne tryby automatycznej
akceptacji mogą zmienić zachowanie. [Polityka OMP dla sesji ACP](https://github.com/can1357/oh-my-pi/blob/v19.3.0/docs/approval-mode.md#acp-sessions)

**Vercel fx.** Dla polecenia `fx acp` w Ask first worker dodaje
`--permission-mode ask`, jeśli właściciel nie wybrał tej polityki w argumentach.
Odrzuca sprzeczne opcje, m.in. `--auto`, `--full-access` i `--yolo`.
Przy nowej i wznowionej sesji zgłaszającej się jako fx worker sprawdza zwrócony
tryb. Ustawienia zapisane w `~/.fx/settings.json` pozostają pod kontrolą fx.
Uprawnienia do konkretnych operacji wynikają także z reguł samego CLI.

## Weryfikacja

Testy uruchomiono na Linuksie x64, bez kont użytkownika, z oddzielnymi HOME,
XDG i projektem testowym. OpenCode, Copilot, Vibe, Qwen i Cursor zainstalowano
z publicznego ACP Registry. Każdy wynegocjował ACP v1. Testy tur korzystały z lokalnego serwera modelu.
Copilot korzystał z lokalnego dostawcy BYOK i `COPILOT_OFFLINE=true`.

| Obserwacja w adapterze workera | OpenCode 2.4.2 | Copilot CLI 1.0.117 |
| --- | --- | --- |
| Model i wysiłek | Dwa modele z odrębnymi wysiłkami. Endpoint otrzymał wybrany drugi model oraz nagłówek jego wariantu `max`. | Endpoint otrzymał model `gpt-4.1` wybrany z lokalnego katalogu. |
| Odmowa zapisu w Ask first | Natywne `write` wysłało żądanie pomimo `allow` w projekcie i w instancji. Po odmowie plik nie powstał, CLI zwróciło `cancelled`. | Natywne `create` wysłało żądanie pomimo `COPILOT_ALLOW_ALL=true` instancji. Po odmowie plik nie powstał, CLI zakończyło prompt przez `end_turn`. |
| Zgoda i Full access | Zapis o sprawdzonej treści po zgodzie w Ask oraz bez karty w Full access | Zapis o sprawdzonej treści po zgodzie w Ask oraz bez karty w Full access |
| Wznowienie i MCP | Nowy runtime załadował to samo ID. Kolejne żądanie modelu zawierało wcześniejszą wiadomość i wykonało `list_threads` przez HTTP MCP w kontekście bieżącej tury. | Takie samo sprawdzenie historii, ID, narzędzia i powiązania z turą |
| Stop | Przerwana tura z oczekującym wywołaniem modelu | Przerwana tura z oczekującym wywołaniem modelu |

Test opt-in wymaga `CANOPY_LIVE=1` i bezwzględnej ścieżki
`CANOPY_OPENCODE_EXECUTABLE` lub `CANOPY_COPILOT_EXECUTABLE`. W katalogu
głównym repozytorium uruchom
`bun run check:tmp ./apps/worker/src/providers/acp/configured.live.test.ts`.

W Mistral Vibe 3.1.4 i Qwen Code 0.29.0 odmowa zatrzymała zapis. Po wznowieniu
jednorazowa zgoda pozwoliła zapisać plik. Sonda modeli Vibe zachowała zawartość
`config.toml` i odczytała pięć poziomów wysiłku aktywnego modelu. Tę próbę
uruchamia `bun run check:tmp ./apps/worker/src/providers/acp/configured-policy.live.test.ts`
z `CANOPY_LIVE=1` i `CANOPY_VIBE_EXECUTABLE` lub `CANOPY_QWEN_EXECUTABLE`.
Cursor 2026.11.22 zgłosił metodę `cursor_login` i zażądał logowania przy otwarciu sesji.

Z dystrybucji Canopy na Linuksie x64 uruchomiono również trzy programy poniżej.
Każdy wynegocjował ACP v1.

| Program | Wynik sprawdzenia |
| --- | --- |
| Pi z OpenMA | Po instalacji przez npm handshake zwrócił adapter 0.1.9 i silnik 1.7.0. Czysty profil bez modelu zwrócił błąd uwierzytelnienia przy `session/new`. Przy lokalnym dostawcy sonda pokazała model `local/first`. Pi wykonał natywne `read` i przekazał zawartość pliku do endpointu modelu. Po restarcie druga tura zachowała ID sesji i pierwszą wiadomość. OpenMA w osobnej próbie przekazał narzędzia MCP HTTP i stdio. |
| OMP 19.3.0 | Odmowa wykonania polecenia powłoki w domyślnym trybie zatrzymała zapis. Nowy proces wznowił rozmowę i po jednorazowej zgodzie zapisał plik. Zwykłe narzędzie `write` zapisało plik bez karty. W osobnym sprawdzeniu OMP pobrał przez HTTP MCP listę narzędzi z nowego adresu po odtworzeniu sesji. |
| fx 0.0.18 | Sonda odczytała dwa modele lokalnego dostawcy. Endpoint otrzymał drugi, jawnie wybrany model. Choć na urządzeniu zapisano `full-access`, odmowa w Ask first zatrzymała `write_file`. Po wznowieniu jednorazowa zgoda pozwoliła zapisać plik. Profil natywny zachował wcześniejszy tryb. W osobnej próbie fx wywołał w Canopy `list_threads` przez MCP. |

Próbę fx uruchamia ten sam test `configured-policy.live.test.ts` z ustawieniami
`CANOPY_LIVE=1` i `CANOPY_FX_EXECUTABLE` wskazującym bezwzględną ścieżkę binarki.

Przy aktualizacji publicznych dystrybucji na Linuksie x64 zainicjalizowano przez ACP
OMP 19.3.0 po przejściu z 19.2.0, fx 0.0.18 po przejściu z 0.0.17 oraz
Pi 1.7.0 po aktualizacji samego silnika z 1.6.0.

Próby z rzeczywistymi CLI objęły Linux x64 i lokalne endpointy. Testy protokołu
obejmują także [agenta oficjalnego SDK](acp-protocol.md) i skryptowane procesy
v1/v2 przez stdio, m.in. sesję bez katalogu i zastąpienie wiadomości v2.
