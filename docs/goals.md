# Cele (goals)

Status (2026-12-20, kod źródłowy). W webie i Desktopie [pasek celu](#pasek-celu-nad-kompozytorem)
pokazuje status i początek treści. Po rozwinięciu miejsce skrótu zajmują dane o celu.
Na [iOS i Androidzie](mobile.md#cel-wątku) dotknięcie paska otwiera pływający
panel ze szczegółami i statystykami bez zamykania klawiatury.
Dostępność w nightly, beta i stable zależy od [promocji wydań](release.md).

Status (2026-12-12, kod źródłowy). W nowym wątku Codexa gateway czeka z wysłaniem pierwszego celu na identyfikator sesji. [Trwałość](#6-trwałość) opisuje kolejność zapisu i wysyłki. Dostępność w nightly, beta i stable zależy od [promocji wydań](release.md).

Aktualizacja (2026-12-02). W klientach web i desktop pasek celu nad kompozytorem rozwija się tak samo jak panele zadań i kolejki. Szczegóły celu można otworzyć także przy zwiniętym kompozytorze, tak jak listę zadań.

Grok i Antigravity nie obsługują natywnego ewaluatora celów. Ustawienie lub wznowienie celu wymaga zgodnego dostawcy. Cel wstrzymany po zmianie dostawcy można usunąć na aktualnym koncie. [Adapter Groka](grok-adapter.md).

Status: **zaimplementowane** (2026-11-28). Zmiana dostawcy zachowuje cel i rozlicza każdą sesję według reguł z §7. Web, desktop i mobile pamiętają ukrycie osiągniętego celu po ponownym otwarciu wątku. Wyłączenie Threads wstrzymuje aktywne cele właściciela. Po włączeniu gateway wznawia je po zakończeniu sprzątania poprzedniej sesji. Cele wstrzymane ręcznie, zablokowane i zakończone zachowują swój stan. Obsługa obejmuje również błąd celu przy odmowie
prędkości wykonania przed wysłaniem tury oraz pauza przy archiwizacji bez
automatycznego wznowienia po przywróceniu wątku:

- worker: Codex `thread/goal/*` (`apps/worker/src/providers/codex`), Claude `/goal` (`apps/worker/src/providers/claude`),
- gateway: stan celu z raportów harnessu (`apps/gateway/src/store/goals.ts`, w transakcji ingestu), `SetGoal` w UI API,
- domena: mapowanie statusów (`packages/domain/src/goals`),
- schemat: `goals` (+ `0010_goals_background_harness`; `0011_goals_engine_cleanup` usuwa kolumny i stany porzuconego silnika platformy), `turns.goal_id`,
- testy: nagrania strumieni (`fixtures/goal-*`), integracja ze skryptowanym workerem (`tests/integration/goals-background.test.ts`), na żywo przez cały łańcuch (`goals-background.live.test.ts`).

Powiązane: [execution.md](execution.md), [codex-adapter.md](codex-adapter.md), [claude-adapter.md](claude-adapter.md), [ui-api.md](ui-api.md#2-gatewayservice).

## 1. Decyzja: cel należy do harnessu

**Cel** to zadanie, nad którym wątek pracuje przez wiele kroków, aż warunek zostanie spełniony.

- **Silnikiem jest harness** (Codex goals, Claude Code `/goal`). Platforma nie ma własnego silnika celów: nie zaczyna tur kontynuacji i nie ocenia warunku (decyzja użytkownika, 2026-11-01).
- **Platforma śledzi i pokazuje** cel: treść, status, zużycie, budżet, tury celu, ostatni werdykt. Stan pochodzi z raportów harnessu (`GoalState`) i z decyzji użytkownika w UI.
- **Użytkownik steruje** z UI: ustawia, wstrzymuje, wznawia i usuwa cel (`SetGoal`).
- Na pasku celu nad kompozytorem pauza, wznowienie i usunięcie mają osobne przyciski. Usunięcie wymaga potwierdzenia.
- Przycisk × ukrywa osiągnięty cel nad kompozytorem. Klient zapisuje jego identyfikator w lokalnych ustawieniach widoku. Zapis przetrwa powrót do wątku i restart klienta. Status celu i powiązane tury pozostają w historii.
- Najwyżej jeden otwarty cel na wątek (`goals_one_open`). Nowy cel zastępuje otwarty (stary: `cancelled`, „replaced by a new goal”).

Szyna agentów nie ma narzędzi celów: model używa narzędzi harnessu ([agent-bus.md](agent-bus.md#3-narzędzia)).

### Pasek celu nad kompozytorem

W webie i Desktopie ikona i tekst po lewej wskazują stan celu lub trwającą zmianę.
Zwinięty pasek pokazuje początek treści. Na wąskim pasku zamiast urwanego tekstu
widać czas pracy, o ile jest znany i mieści się obok akcji. Przy blokadzie lub
osiągnięciu limitu pod paskiem widać do dwóch wierszy przyczyny. Przy zwiniętym
kompozytorze przyczynę można przeczytać po rozwinięciu celu.

Po rozwinięciu pełna treść pojawia się pod nagłówkiem. W nagłówku widać, kto
ustawił cel, czas pracy i zużycie tokenów. Jeśli ustalono budżet, obok zużycia
widać limit, a pod liczbami pasek wykorzystania budżetu. Liczba tur kontynuacji
Codexa lub ocen Claude pojawia się dopiero od pierwszej tury lub oceny.
Na węższym pasku dane, które się nie mieszczą, trafiają pod treść.
Długą treść i przyczynę zatrzymania można przewijać. Błąd polecenia pozostaje
widoczny również po zwinięciu celu.

W aplikacji natywnej wąski pasek pokazuje stan i czas pracy. Na szerokim
pasku obok stanu widać początek treści. Pasek pozostaje dostępny podczas
pisania. Dotknięcie otwiera przewijany panel z pełną treścią i tymi samymi
statystykami co w webie. W panelu można też zastąpić cel lub potwierdzić
jego usunięcie. Po osiągnięciu celu szczegóły pozostają dostępne do chwili
ukrycia paska. Nowy cel można ustawić z menu wątku.

## 2. Harnessy

| | Codex app-server | Claude Code (Agent SDK) |
|---|---|---|
| Ustawienie | `thread/goal/set { objective, status: active, tokenBudget, origin: user }` | tura z wejściem `/goal <warunek>` (lokalna komenda, sama zaczyna zapytanie) |
| Kontynuacja | Codex sam zaczyna tury, gdy wątek z aktywnym celem jest bezczynny (tury `PROVIDER`) | ewaluator (hook `Stop`) nie pozwala zakończyć tury, dopóki warunek nie jest spełniony |
| Pauza | `status: paused`; tura w toku kończy się normalnie, nowa nie startuje | brak natywnej: platforma przerywa turę i wysyła `/goal clear`, cel w platformie zostaje `paused` |
| Wznowienie | `status: active` (Codex od razu zaczyna turę) | `/goal <warunek>` od nowa (licznik ocen Claude startuje od zera) |
| Usunięcie | `thread/goal/clear` | przerwanie tury + `/goal clear` |
| Budżet | `tokenBudget` (Codex sam przechodzi w `budgetLimited`) | brak (UI API odrzuca budżet dla Claude) |
| Raport | `thread/goal/updated` (status, `tokensUsed`, `timeUsedSeconds`, `tokenBudget`), `thread/goal/cleared` | lokalna odpowiedź `Goal set: …` / `Goal cleared: …`; werdykty ewaluatora `goal_status` z transkryptu sesji |
| Cel od modelu | narzędzie Codexa tworzy cel sam: platforma zapisuje go jako `created_by = provider` | `ProposeGoal` działa tylko w sesjach interaktywnych; w SDK niedostępny |

### Claude: co zaobserwowano (Claude Code 2.1.316, SDK 0.3.316)

- `/goal` ma wariant nieinteraktywny (`supportsNonInteractive`) i działa przez strumień wejścia SDK. Odpowiedź komendy przychodzi jako syntetyczna wiadomość asystenta (`model: "<synthetic>"`), potem zapytanie z poleceniem pracy nad warunkiem.
- Wiadomość `active_goal` (typ SDK `SDKActiveGoalMessage`) **nie trafia** do klientów SDK: Claude Code przekazuje ją tylko w sesjach zdalnych. Werdykty ewaluatora są w transkrypcie sesji (`<CLAUDE_CONFIG_DIR>/projects/<katalog>/<session>.jsonl`) jako załączniki `goal_status` (`met`, `failed`, `reason`, `iterations`). Worker czyta je przyrostowo po każdym `result` i mapuje na `GoalState`. Gdyby `active_goal` zaczęło przychodzić, adapter też je mapuje.
- Cel `/goal` żyje w procesie Claude Code (hook sesji). Po zakończeniu procesu nie wiadomo, czy wznowiona sesja go odtworzy (nie sprawdzone).

## 3. Statusy

`active | paused | blocked | budget_limited | usage_limited | achieved | cancelled`.

| Raport harnessu | Status platformy |
|---|---|
| Codex `active`, `paused`, `blocked`, `usageLimited`, `budgetLimited`, `complete` | `active`, `paused`, `blocked`, `usage_limited`, `budget_limited`, `achieved` |
| Claude `active` (ustawiony, albo ocena „jeszcze nie”) | `active`, `last_reason` = werdykt, `iterations` + 1 |
| Claude `met` / `failed` | `achieved` / `blocked` |
| `cleared` (Codex `thread/goal/cleared`, Claude `Goal cleared`) | `cancelled`, chyba że użytkownik wstrzymał cel (zostaje `paused`) |

- Decyzja użytkownika jest zapisywana od razu (`SetGoal` zmienia wiersz celu), raport harnessu ją potwierdza (`native_status`). Spóźniony raport `active` nie cofa pauzy (`goalStatusFromHarness`).
- **Komenda nie dotarła do harnessu** (worker odpowiedział błędem na `SetGoal`, np. wątek nie dał się wznowić): `Goal.error` i `Goal.error_at` (na żywo w `ThreadUpdate.goal`), a status wraca do ostatniego raportu harnessu (`goalStatusAfterFailure`): pauza i usunięcie wracają do `active`, a cel, którego harness nigdy nie potwierdził (`native_status` pusty), jest `blocked`. Wyjątek: inny cel wątku jest już otwarty (wtedy tylko błąd). Wznowienie takiego celu wysyła ponownie treść i budżet. Błąd znika przy następnej komendzie celu i przy jej powodzeniu. Claude: tura `/goal …`, której nie udało się zacząć, zapisuje błąd przy celu tury (bez zmiany statusu).
- **Odmowa prędkości przed wysłaniem tury Claude**, np. po utracie dostępu do Fast:
  tura dostaje `SERVICE_TIER_UNAVAILABLE`, a `Goal.error` i `Goal.error_at` są
  zapisywane atomowo z błędem tury i publikowane przez `ThreadUpdate.goal`.
  Harness nie otrzymuje wtedy `/goal`; status celu pozostaje bez zmian.
  Odpowiedź `SetGoal` i jej końcowa aktualizacja odczytują zapisany stan, więc
  natychmiastowa odmowa nie zastępuje błędu wcześniejszym stanem bez błędu.
  Dostępność w nightly/beta/stable wynika z [promocji wydań](release.md).
- Zakończony cel (`achieved`, `cancelled`) zostaje zakończony; późne raporty aktualizują tylko zużycie i `native_status`.
- Raport z inną treścią niż otwarty cel (i nie z tury tego celu) to nowy cel harnessu: `created_by = provider`, poprzedni `cancelled`.

## 4. Tury celu

- **Codex:** tura `PROVIDER` zaczęta, gdy wątek ma aktywny cel, dostaje `turns.goal_id` (ingest, `ensureTurn`); także tura wskazana w `GoalState` (`turn_id` zdarzenia). `iterations` = liczba takich tur.
- **Claude:** `/goal …` to tura `trigger = goal` z `goal_id` w kolejce wątku (jak wiadomość użytkownika, więc nie miesza się z innymi turami). `iterations` = liczba ocen ewaluatora.
- UI: `ui.Turn.goal_id`.

## 5. Przepływ (Codex)

```mermaid
sequenceDiagram
    autonumber
    participant UI
    participant GW as Gateway
    participant W as Worker
    participant C as Codex app-server

    UI->>GW: SetGoal(set, objective, token_budget)
    GW->>GW: goals (active, created_by = user)
    GW->>W: SetGoal(RUN, objective, native_token_budget, ThreadSpec)
    W->>C: thread/goal/set { objective, status: active, tokenBudget, origin: user }
    C-->>W: thread/goal/updated (active)
    loop Codex kontynuuje bezczynny wątek
        C-->>W: turn/started, ..., thread/goal/updated { tokensUsed }, turn/completed
        W->>GW: tura PROVIDER, GoalState
        GW->>GW: turns.goal_id, goals (zużycie, iteracje)
        GW-->>UI: ThreadUpdate.goal, Thread.goal_status
    end
    UI->>GW: SetGoal(pause)
    GW->>W: SetGoal(PAUSE)
    W->>C: thread/goal/set { status: paused }
    C-->>W: thread/goal/updated (paused)
```

## 6. Trwałość

- Gateway przechowuje cel w tabeli `goals`. Pole `native_state` zawiera ostatni raport harnessu.
- Przy `/goal` w pierwszej wiadomości Codexa gateway zapisuje cel razem z poleceniem `CreateThread`. Potwierdzenie tego polecenia może dotrzeć przed zdarzeniem `thread_ready`. Dopiero przy pierwszym zapisie `provider_thread_id` gateway w tej samej transakcji dodaje do outboxa `SetGoal` z identyfikatorem sesji, treścią i budżetem aktualnego aktywnego celu. Jeśli właściciel w tym czasie wstrzyma lub usunie cel, gateway pomija wysyłkę. Jeśli zmieni cel, do workera trafia wyłącznie nowa treść.
- Gdy po aktualizacji w outboxie czeka już komenda dla tego samego celu bez identyfikatora sesji, gateway zachowuje jej `command_id` i uzupełnia identyfikator sesji przy wysyłce. Po błędzie `CreateThread` oczekujący cel otrzymuje stan `blocked` i przyczynę błędu. [Test integracyjny](../tests/integration/initial-codex-goal.test.ts) obejmuje również restart gatewaya oraz ponowne zgłoszenie gotowości.
- Archiwizacja wstrzymuje aktywny cel, unieważnia oczekujące komendy celu i
  zatrzymuje sesję harnessu; Codex przed zwolnieniem sesji dostaje natywną pauzę.
  Przywrócenie ani kolejna zwykła wiadomość nie wysyłają wznowienia celu.
  Spóźniona odpowiedź na unieważnioną komendę nie cofa pauzy.
- Komenda `SetGoal` idzie przez outbox jak każda inna i niesie `ThreadSpec`, więc worker po restarcie najpierw wznawia wątek Codexa (`thread/resume`), a potem ustawia cel.
- Gateway nie wysyła celu ponownie po restarcie workera. Codex trzyma cel w stanie wątku; czy przetrwa restart app-servera, nie sprawdzono. Cel Claude ginie z procesem (patrz wyżej).
- Wątek Codexa bez żadnej tury nie ma rolloutu: `SetGoal` po restarcie workera zaczyna dla niego nowy wątek Codexa (zamiast błędu `thread/resume: no rollout found`), [codex-adapter.md](codex-adapter.md#runtime-wątków).
- Tury `/goal` Claude są zwykłymi turami w kolejce, więc przeżywają restart gateway i workera jak każda tura.

## 7. Zmiana profilu lub dostawcy wątku

Cel zachowuje identyfikator, treść, stan i pierwotny budżet po zmianie konta. Gateway czeka na zakończenie bieżącej tury i zapis raportów źródła. Worker zwalnia poprzednią sesję. Techniczna pauza Codexa podczas zwalniania sesji zachowuje decyzję użytkownika o kontynuacji celu.

- Aktywny cel wraca do pracy po pierwszej zakończonej turze, w której docelowa sesja dostała historię. Po odmowie przed uruchomieniem modelu następna zwykła wiadomość nadal przenosi historię. Gateway zapisuje wznowienie i komendę w jednej transakcji. Ręczna pauza, blokada i zakończenie celu zachowują swój stan.
- Codex dostaje pozostały budżet. Worker usuwa ewaluator z wcześniejszej wizyty na tym samym koncie, zanim odtworzy cel. Po utracie potwierdzenia sprawdza natywny stan. Jeśli Codex utracił również zapis celu, Canopy wstrzymuje wznowienie do chwili, gdy użytkownik sprawdzi wynik i ponowi polecenie. Claude przyjmuje cel bez budżetu jako jedną turę `/goal` po przekazaniu kontekstu.
- Gdy komenda odtworzenia celu Codexa wygaśnie, gateway zapisuje powód i wysyła pauzę do docelowej sesji. Błąd lub przerwanie tury odtwarzającej cel Claude również zachowuje cel do ręcznego wznowienia.
- Cel z budżetem przechodzi na Claude w stan `paused`. Grok i Antigravity wstrzymują każdy aktywny cel. Po powrocie do zgodnego dostawcy użytkownik może wznowić zachowany cel. Wyczerpanie pierwotnego budżetu daje stan `budget_limited`.
- Raport ewaluatora wskazuje sesję i generację przypisania. Każda generacja ma osobne liczniki tokenów, czasu i iteracji. Opóźniony raport z poprzedniej sesji dodaje tylko przyrost ponad jej zapisane liczniki. O statusie i werdykcie decyduje aktualny ewaluator. Jeśli korekta podnosi wykorzystanie po wznowieniu, gateway obniża limit bieżącego celu w Codexie. Odmowa zmiany limitu wstrzymuje dalsze iteracje. Tokeny zużyte przez trwające już zapytanie są rozliczane według raportu dostawcy.

[Zmiana dostawcy wątku](thread-provider-switching.md)

## 8. Otwarte

1. Czy cel Codexa przetrwa restart app-servera i czy wznowiona sesja Claude odtwarza `/goal` z transkryptu.
2. Odczyt transkryptu Claude to wewnętrzny format Claude Code; zmiana formatu wyłączy werdykty (status zostanie `active` do końca tury).
