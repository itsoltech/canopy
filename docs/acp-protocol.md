# Klient Agent Client Protocol na workerze

Aktualizacja (2026-12-12, kod źródłowy). Po `initialize` worker udostępnia
przez MCP `media_info` i `view_video` dla plików w katalogu pracy i załączników
wątku. `view_image` przyjmuje `original: true`, gdy obraz mieści się w limicie
bajtów. Klatki filmu mają znaczniki czasu, a do ośmiu klatek może trafić do
podglądu wyniku. Tylko przy zadeklarowanej obsłudze audio
(`promptCapabilities.audio` po normalizacji v1 lub v2) agent otrzymuje
`listen_audio`, dźwięk filmu i osadzone w wiadomościach nagrania do 2 MiB
(WAV, MP3, M4A, Ogg lub WebM audio). Dotyczy to też wiadomości w trakcie tury.
Pozostałe nagrania są dostępne przez ścieżkę.

Aktualizacja (2026-12-07, kod źródłowy). `@canopy/acp` obsługuje kierowanie wiadomości w trakcie trwającej tury (`steer`): w ACP v2 przez równoległy `session/prompt`, w ACP v1 z ogłoszonym `_meta.steering.supported` przez `_session/steering`, a dla adapterów włączających jawne `concurrentPromptSteer` (Antigravity) przez przekazanie aktywnego strumienia do kolejnego `session/prompt` z sumowaniem częściowego zużycia tokenów.

Aktualizacja (2026-12-06, kod źródłowy). `session/prompt` nie ma domyślnego limitu czasu tury w ACP v1 ani v2: tura działa do zakończenia, błędu albo anulowania. Jawne `promptTimeoutMs` nadal wymusza twardy limit całej tury (np. dla krótkiej generacji tekstu), a żądania sterujące i anulowanie zachowują własne limity (`requestTimeoutMs`, `cancelTimeoutMs`).

Status (2026-11-28). Pakiet `@canopy/acp` obsługuje ACP v1 i cykl tury w ACP v2 Preview. Podstawą implementacji v2 jest publiczny schemat `schema-v2.0.0-beta.4`. W obu wersjach worker uruchamia proces CLI z argumentami i wymienia z nim komunikaty JSON-RPC 2.0 przez stdin/stdout. Każdy komunikat zajmuje jedną linię UTF-8. Numer protokołu w `initialize` to liczba całkowita. Wersje npm SDK i wersje wydań schematu mają własną numerację. [Protokół v1](https://agentclientprotocol.com/protocol/v1/overview) · [Schemat v2](https://github.com/agentclientprotocol/agent-client-protocol/blob/schema-v2.0.0-beta.4/schema/v2/schema.json) · [Transport](https://agentclientprotocol.com/protocol/v2/transports)

## Negocjacja

Domyślnie klient oferuje v1. Korzystają z tego dedykowane adaptery Groka i Antigravity. Ustawienie `preferV2: true` w `AcpOptions` włącza ofertę v2. `initialize` wysyła `info` i `capabilities`, a także `clientInfo` i `clientCapabilities`, które pozwalają agentowi wybierającemu v1 od razu odczytać możliwości klienta. Wybór obowiązuje przez całe połączenie. [Negocjacja wersji](https://agentclientprotocol.com/protocol/v2/initialization#version-negotiation) · [Migracja z v1](https://agentclientprotocol.com/protocol/v2/migration)

- Odpowiedź z `protocolVersion: 2` i `info` wybiera v2. `AcpClient.initialize()` zwraca `protocolVersion: 2`, a informacje o agencie i zagnieżdżone znaczniki z `capabilities.session` udostępnia pod wspólnymi polami `agentInfo` i `agentCapabilities`. Obiekt `{}` oznacza obsługę danej możliwości. Brak znacznika lub `null` oznacza jej brak.
- Odpowiedź v1 pozwala kontynuować na tym samym połączeniu. Klient rozpoznaje również starsze CLI, które zwracają liczbę 2 razem z odpowiedzią v1 zawierającą `agentInfo` lub `agentCapabilities`. Znormalizowany wynik w takim przypadku podaje 1.
- Agent wymagający parametrów v1 może odrzucić pierwsze `initialize`. Po `-32602` lub błędzie wersji `-32022` dopuszczającym v1 klient jednokrotnie ponawia wyłącznie inicjalizację z polami v1. Uwzględnia też starszy wariant błędu wersji bez listy `supported`. Błąd logowania, niezgodna lista wersji, timeout lub zamknięcie procesu trafiają do wywołującego.

## Sesje, konfiguracja i tura

| Operacja klienta | ACP v1 | ACP v2 Preview |
|---|---|---|
| Logowanie na żądanie | `authenticate` | `auth/login` dla identyfikatora ogłoszonej metody typu `agent` |
| Nowa sesja | `session/new` z `cwd` i `mcpServers` | `session/new` wymaga ogłoszenia `capabilities.session`. Każdy przekazany serwer MCP ma jawny typ i odpowiada ogłoszonemu transportowi `session.mcp.http` albo `session.mcp.stdio`. Serwer stdio ma bezwzględną ścieżkę programu. |
| `loadSession` | `session/load` przy `loadSession: true` | `session/resume` z `replayFrom: { type: "start" }` |
| `restoreSession` | `session/load` albo reklamowane `session/resume` | `session/resume` bez kursora. Proces ponownie otrzymuje katalog roboczy, zapisany identyfikator i serwery MCP. |
| Model i tryb | Starsze metody `session/set_model`, `session/set_mode` lub ogłoszone opcje konfiguracji | `session/set_config_option` z rzeczywistym `configId` i typem wartości. Klient odczytuje `configId` opcji i `groupId` grupy w odpowiedzi sesji oraz w `config_option_update`. |
| Koniec tury | Odpowiedź na `session/prompt` zawiera `stopReason`. | Odpowiedź z `messageId` potwierdza wstawienie wiadomości. Koniec pracy sygnalizuje `session/update` z `state_update` i stanem `idle`. |
| Steer w trakcie tury | Opcjonalne `_session/steering` (gdy `initialize` ogłosi `_meta.steering.supported: true`) albo opt-in przekazanie kolejnego `session/prompt` (`concurrentPromptSteer`). | Równoległy `session/prompt` na aktywnej sesji; klient utrzymuje strumień otwarty aż do rozliczenia wszystkich przyjętych wiadomości i końcowego `idle`. |

Wznowienie zachowuje tożsamość istniejącej sesji. Odtworzenie historii przy `loadSession` następuje na łączu z agentem. Canopy czyta własny utrwalony transkrypt z gatewaya. Strumień promptu obejmuje zdarzenia bieżącej tury, więc odtworzona historia nie dubluje jej wpisów. [Tworzenie i wznawianie sesji](https://agentclientprotocol.com/protocol/v2/session-setup) · [Opcje konfiguracji](https://agentclientprotocol.com/protocol/v2/session-config-options)

Klient czeka zarówno na potwierdzenie przyjęcia promptu, jak i na koniec pracy w danej sesji. Potwierdzenie może przyjść po ostatnim `idle`. Wcześniejsze implementacje Preview używające pustej odpowiedzi także czekają na `idle`. Domyślnie tura `session/prompt` nie ma limitu czasu i trwa do zakończenia, błędu albo anulowania; jawnie ustawione `promptTimeoutMs` obejmuje całą turę aż do `idle`. Błąd w stanie końcowym zachowuje kod i zredagowany komunikat agenta. Brak powodu zakończenia daje `unknown`. [Cykl tury](https://agentclientprotocol.com/protocol/v2/prompt-lifecycle)

W v2 `messageId` identyfikuje wiadomość użytkownika, agenta lub rozumowanie. Pełna aktualizacja wiadomości zastępuje treść, `null` ją czyści, a pominięte pole zachowuje wcześniejszą treść. Aktualizacje z końcówką `_chunk` dopisują bloki. Pierwsza aktualizacja `tool_call_update` w turze uruchamia synchroniczny callback narzędzia. Dalsze zmiany zachowują jego `toolCallId`. Pakiet przekazuje fragmenty wyniku i strukturalne zmiany plików z opcjonalną łatą. [Aktualizacje wiadomości](https://agentclientprotocol.com/protocol/v2/prompt-lifecycle#message-ids) · [Wywołania narzędzi](https://agentclientprotocol.com/protocol/v2/tool-calls)

## Zgody i anulowanie

W v2 prośba `session/request_permission` ma tytuł, opcje i opcjonalny `subject`. Dla `tool_call` klient łączy pola prośby z wcześniejszym opisem wywołania. Dla `command` przekazuje komendę i katalog roboczy do callbacku. Brak tematu pozwala nadal pokazać tytuł i poprosić użytkownika o decyzję. Zwracana odpowiedź zawiera identyfikator wybranej opcji, także przy odmowie. Brak obsługi zgody lub prośba spoza obsługiwanej tury daje wynik `cancelled`. [Zgody](https://agentclientprotocol.com/protocol/v2/tool-calls#requesting-permission)

`session/cancel` jest powiadomieniem w obu wersjach. W v2 agent wskazuje konkretne prośby do wycofania przez `$/cancel_request` i ich identyfikatory JSON-RPC. Worker przerywa oczekiwanie właściwego callbacku i odsyła `cancelled`. Prompt wycofany przed wstawieniem wiadomości kończy się błędem `-32800`. Po wstawieniu wiadomości przerwanie potwierdza stan `idle` z `stopReason: "cancelled"`. Przekroczenie limitu oczekiwania na zatrzymanie kończy proces. [Anulowanie](https://agentclientprotocol.com/protocol/v2/cancellation)

## Zakres zgodności

Pakiet prowadzi pojedynczą aktywną turę na sesję. Obsługuje tekst, rozumowanie, wywołania narzędzi i zgody podczas tej tury. W v2 agent wykonuje własne operacje plikowe i terminalowe. Metody klienckie `fs/*` i `terminal/*` są dostępne w v1 według ogłoszonych callbacków. Osobne sesje subagentów, obsługa zadań agenta po zakończeniu tury, formularze elicitation i MCP przez ACP pozostają poza zakresem tego interfejsu. Możliwości konkretnego CLI wynikają z negocjacji i implementacji jego adaptera. Dostępność w kanałach opisują [zasady wydań](release.md).

Testy procesu stdio obejmują wybór wersji, przyjęcie promptu w obu kolejnościach względem końcowego `idle`, sesje z odtworzeniem i bez niego, wybór modelu, identyfikatory wiadomości, wynik i wycofanie zgody oraz timeout po przyjęciu promptu. Niezależne sprawdzenie z przykładowym agentem oficjalnego SDK 2.12.0 objęło turę v1, turę v2, odmowę, `loadSession`, `restoreSession` i Stop podczas zgody. Grok CLI 1.0.92 i Antigravity CLI 1.5.19 wynegocjowały v1 zarówno domyślnie, jak i po ofercie v2. Próby tych dwóch CLI obejmowały wyłącznie inicjalizację w izolowanym katalogu, bez logowania. [Agent dwuwersyjny oficjalnego SDK](https://github.com/agentclientprotocol/typescript-sdk/blob/v2.12.0/src/examples/dual-version-agent.ts)
