# Profile agentów ACP

Status (2026-11-28). Worker uruchamia zwykłe wątki z natywną instancją ACP.
Na Linuksie sprawdzono OpenCode, GitHub Copilot CLI, Mistral Vibe i Qwen Code
z lokalnym serwerem modelu oraz inicjalizację Cursora. Agent oficjalnego SDK
potwierdził obsługę ACP v2 Preview. Dostępność
w kanałach określa [proces promocji](release.md).

## Uruchomienie

W **Settings → Providers → Add → ACP agent** wybierz gotowe polecenie dla OpenCode,
GitHub Copilot CLI, Cursora, Mistral Vibe lub Qwen Code. Możesz też podać własny
program obsługujący ACP przez stdio. Dla OpenCode 2.x polecenie to `opencode`
z jednym argumentem `acp`. Dla GitHub Copilot CLI to `copilot` z argumentami
`--acp` i `--stdio` w osobnych polach.
[OpenCode 2.x](https://github.com/anomalyco/opencode/blob/v2.4.2/services/site/src/docs/content/cli/acp.mdx)
· [ACP w GitHub Copilot CLI](https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server)

Wskaż własny worker z zainstalowanym CLI. Jeśli potrzebujesz instalacji, wybierz
wersję z rejestru i własny worker online. Po instalacji formularz zawiera gotowe
polecenie dla tego workera. Nadaj instancji nazwę i zapisz ją przez **Add instance**.
Tę nazwę zobaczysz przy wyborze agenta wątku. [Instalacja z ACP Registry](acp-registry.md)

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

## Weryfikacja

Testy uruchomiono na Linuksie x64, bez kont użytkownika, z oddzielnymi HOME,
XDG i projektem testowym. Wszystkie pięć CLI zainstalowano z rejestru.
Każde wynegocjowało ACP v1. Testy tur korzystały z lokalnego serwera modelu.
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

Próby z rzeczywistymi CLI objęły Linux x64 i lokalne endpointy. Testy protokołu
obejmują także [agenta oficjalnego SDK](acp-protocol.md) i skryptowane procesy
v1/v2 przez stdio, m.in. sesję bez katalogu i zastąpienie wiadomości v2.
