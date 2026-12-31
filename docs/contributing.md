# Współpraca przy Canopy

Status (2026-12-31): obowiązujący proces pracy i weryfikacji, w tym formularze
zgłoszeń GitHub, prywatne zgłaszanie podatności i automatyczna
stabilizacja bety i przenoszenie jej poprawek do dev oraz izolacja zasobów
testowych, domyślne testy integracyjne na SQLite (`startScriptedSqliteTestGateway` /
`startSqliteInstanceFixture`) z opt-in trybem `CANOPY_TEST_DUAL_DB=1` dla parytetu
harnessów/botów z PostgreSQL, sprzątanie kontenerów PostgreSQL po przerwaniu testów (z opcją
`CANOPY_TEST_NO_POSTGRES=1` dla zestawów bez bazy), zasady pisania i przeglądu
testów asynchronicznych oraz zapobiegania rozrostowi drobnych plików testowych,
diagnoza niestabilnych testów z historii prób CI, wykluczenie
testów `*.live.test.*` i `scripts/bench/**` z domyślnych shardów CI, sprawdzanie tytułu PR
przez `commitlint` pod Bun z cache `.github/actions/setup-bun` oraz
dobór lokalnych kontroli, w tym testów klientów przez `test:affected`.

Status (2026-12-03, kod źródłowy). Testy gatewaya z plikową bazą WAL używają rozszerzenia SQLite, które przerywa kosztowne zapytania. Przy uruchomieniu ze źródeł potrzebny jest Clang, a na Linuksie i Windows również LLD. Przed testami można przygotować rozszerzenie poleceniem `bun scripts/prepare-sqlite-reads.ts`. Procesy korzystają z gotowej biblioteki w katalogu cache użytkownika. `CANOPY_NATIVE_DIR` wskazuje alternatywny prywatny katalog z prawem wykonywania. Binarka gatewaya i Desktop zawierają już rozszerzenie.

## Zgłoszenia na GitHubie

W **New issue** wybierz **Bug report**, aby opisać błąd, albo **Feature request**,
aby opisać potrzebę i przykład użycia. Podejrzenie podatności zgłoś przez prywatny
formularz GitHuba. Link do niego jest dostępny w **New issue** i w [SECURITY.md](../SECURITY.md).

## Gałęzie i scalanie

1. Funkcje i zwykłe poprawki kieruj do **dev**. PR scalaj przez **squash merge**.
   Tytuł PR staje się jednym commitem Angular, więc kilkadziesiąt commitów roboczych nie
   tworzy kilkudziesięciu wpisów w notatkach wydania.
2. Poprawkę przeznaczoną dla stabilizowanej bety maintainer może scalić do **next**.
   Automat publikuje ją jako nową betę, przenosi do dev i ponownie liczy okres obserwacji.
   Stable powstaje z SHA gotowej bety swojej wersji bazowej.
3. Nie kieruj feature PR do next/main. **Automatic promotion** przesuwa dev → next → main pushami
   fast-forward. To wyjątek od scalania feature PR przez squash, opisany w [release.md](release.md).

## Commit i tytuł PR — Angular

Format: `typ(opcjonalny-scope): krótki opis`. Używaj małych liter w typie/scope,
opisu bez końcowej kropki i nagłówka do 72 znaków. Scope wskazuje obszar, np.
`updater`, `web`, `gateway`, `worker`, `release`.

| Typ | Zastosowanie | Wpływ na wersję |
| --- | --- | --- |
| `feat` | nowa funkcja | minor |
| `fix`, `perf` | poprawka błędu, wydajności | patch |
| `revert` | cofnięcie zmiany | rozpoznany revert może dać patch |
| `docs`, `style`, `refactor`, `test` | dokumentacja, format, porządki, testy | bez wydania, chyba że breaking |
| `build`, `ci`, `chore` | zależności/build, automatyzacja, utrzymanie | bez wydania, chyba że breaking |

Przykłady:

```text
feat(web): add nightly update channel
fix(updater): retain the current beta manifest
ci: publish releases from dev and next
docs: describe beta burn-in
chore(deps): update build tooling
```

Zmianę niezgodną opisuj stopką **BREAKING CHANGE** po pustej linii:

```text
feat(gateway): require the new worker handshake

BREAKING CHANGE: workers must support the new handshake before reconnecting.
```

Nie używaj skrótu `feat!:` — konfiguracja używa parsera Angular i wymaga powyższej stopki.
Stopkę zachowaj w body końcowego squash commita w dialogu merge PR. Sam tytuł nie przenosi
opisu niezgodności. W **0.x breaking zwiększa minor**; od 1.0.0 zwiększa major.
Notatki wydania trafiają do GitHub Releases, nie do commitowanego CHANGELOG-a.

### Wstrzymanie promocji do czasu poprawki

Jeżeli `fix` lub `perf` naprawia regresję, z którą nie chcemy promować wcześniejszej zmiany,
dodaj w opisie PR-a lub treści commita osobną linię z numerem PR-a, który wprowadził
regresję, albo z SHA jego squasha.

```text
fix(worker): handle reconnect after suspend

Blocks-Promotion: #68
```

Możesz też użyć `Blocks-Promotion: abc1234567890`. Standardowa linia
`This reverts commit <sha>.` wskazuje cofany commit. Zwykłe odwołania `Fixes: #68`,
`Refs: <sha>` i `Related: #68` służą do opisu kontekstu i nie wstrzymują promocji.

Blokada obejmuje wskazaną zmianę i wszystkie późniejsze commity. Wygasa po maksymalnie
4 godzinach od kwalifikacji tej zmiany do promocji. Jeśli wydanie musi czekać na naprawę
niezależnie od czasu, użyj etykiety `release-blocker` na zgłoszeniu. Zobacz
[zasady promocji](release.md#promocja-i-okres-stabilizacji-burn-in).

## Lokalna kontrola

Pełna bramka weryfikacji działa w GitHub CI: instalacja z zamrożonym lockfile,
`gen:check`, typy całego repo, lint, formatowanie, testy przez `check:tmp` i buildy
wybrane przez workflow. Wymagane checki muszą przejść dla rewizji scalanej do gałęzi
docelowej. Agent sprawdza błędy CI i poprawia te wynikające ze swojej zmiany.

Lokalnie dobieraj najmniejszą kontrolę, która pomaga zweryfikować konkretne zachowanie:
wybrane pliki testowe, typy zmienionego pakietu lub lint edytowanych plików. Nie ma
obowiązkowej listy lokalnych kontroli przed oddaniem pracy lub otwarciem PR.
Pełne `bun run check`, testy, `check:tmp`, wszystkie shardy, kontrole całego repo
i buildy zostaw CI. Szerszy przebieg lokalny uzasadnia konkretny błąd, którego nie da się
wyjaśnić węższą kontrolą, albo jawna prośba użytkownika; sam rozmiar zmiany nie wystarcza.

Przy zmianie UI wybierz środowisko, które pokazuje zmienione zachowanie. Układ
web/desktop sprawdzisz w przeglądarce. Jeśli zmiana dotyczy widoku responsywnego,
dobierz szerokości po obu stronach zmienionego progu. Motywy sprawdzaj osobno,
gdy zmiana wpływa na kolory, kontrast lub czytelność. Powłokę Electron uruchom
przy zmianie zachowania zależnego od niej, np. okna lub menu systemowego.
Wspólne zachowanie w aplikacji mobilnej sprawdź na jednej platformie. Dodaj drugą,
jeśli zmiana dotyka odrębnej ścieżki natywnej, np. obsługi klawiatury albo uprawnień.
Zmiana wspólnego API lub pakietu może dotyczyć kilku klientów. Wybierz test wspólnej
logiki, jeśli pokrywa zmienione zachowanie, i sprawdź klienta dodatkowo tam, gdzie
jego sposób użycia wprowadza osobne ryzyko regresji.

Na współdzielonym workerze wykonuj zasobochłonne kontrole po kolei. Po sprawdzeniu
zatrzymaj własne procesy. Gdy brakuje odpowiedniego środowiska albo zasobów,
wykonaj najbliższą dostępną kontrolę i podaj w opisie PR, który scenariusz
pozostaje do sprawdzenia. Z tą informacją możesz otworzyć PR.

Dla [zmian klientów obsługiwanych przez CI](release.md#workflowy-github-actions)
możesz podejrzeć wybrane pliki testowe, a potem uruchomić je przez `check:tmp` z root repo.

```sh
bun run test:affected --list
bun run test:affected
```

Domyślną bazą jest wspólny przodek z lokalnym `origin/dev`. Porównanie uwzględnia
też zmiany w indeksie i katalogu roboczym oraz nowe pliki poza regułami ignorowania.
Aby sprawdzić tylko zmiany bez commita, podaj `HEAD`, np. `bun run test:affected --list HEAD`.
Gdy zmiana wymaga pełnego CI, polecenie wskazuje przyczynę i nie uruchamia całego
zestawu lokalnie. Bez `--list` zwraca wtedy kod 1. Dla samej dokumentacji lub braku
zmian kończy się powodzeniem bez uruchamiania testów.

`check:tmp` uruchamia testy i kontroluje sprzątanie zasobów. Przy potrzebie lokalnej
weryfikacji wybranych testów uruchom z root repo np.:

```sh
bun run check:tmp ./scripts/release.test.ts
```

Nie uruchamiaj tych samych testów dodatkowo przez `bun test` bez powodu diagnostycznego.
Nie powtarzaj zaliczonych kontroli, dopóki ich dane wejściowe się nie zmieniły.
Formatowanie ogranicz do edytowanych plików obsługiwanych przez oxfmt:
`bun run format -- <pliki>`. Przy zmianach źródeł generowanego kodu wygeneruj i dodaj
wyniki do zmiany; pełną kontrolę ich aktualności wykona CI.

Dla samych zmian dokumentacji wystarcza przegląd diffu, treści i odnośników,
bez instalacji zależności, kontroli kodu, testów i buildów. Markdown jest ignorowany
przez oxfmt. W opisie PR i przy oddaniu pracy podaj faktycznie wykonane kontrole
oraz zakres pozostawiony CI; oczekujący CI nie jest zaliczonym sprawdzeniem.
Zasady dla agentów i testów UI opisuje [AGENTS.md](../AGENTS.md#testing-policy).

### Projektowanie testów

Dodaj przypadek, gdy chroni odrębny, obserwowalny kontrakt z zakresu testów
repozytorium. Najpierw wyszukaj istniejące przypadki i rozszerz istniejący zestaw,
zamiast zakładać osobny plik z 1–2 testami na każdy PR, jeżeli dany plik uruchamia już
właściwe wejście i może rozpoznać ten sam błąd. Nie dodawaj testów treści UI (copy),
geometrii/układu pikseli, easter eggów, statycznych tablic lookup ani trywialnych getterów.
Przy poprawce ustal, jaka konkretna zmiana w kodzie wywróci asercję. Jeśli możesz bezpiecznie
odtworzyć błąd, sprawdź przypadek przed poprawką i po niej. Korekta wyglądu lub
tekstu zwykle wymaga sprawdzenia w kliencie, a refaktor zachowujący kontrakt
korzysta z dotychczasowego pokrycia.

Nowe testy integracyjne pisz na SQLite (`startScriptedSqliteTestGateway` lub
`startSqliteInstanceFixture`). Kontener PostgreSQL w Dockerze rezerwuj wyłącznie dla
testów migracji, importera oraz zgodności z PostgreSQL; zestawy harnessów/botów wspierają
dodatkowy tryb parytetu `CANOPY_TEST_DUAL_DB=1` (opt-in). Testy live umieszczaj w plikach
`*.live.test.ts`, a benchmarki w `scripts/bench/` (oba obszary są wykluczone z domyślnych
shardów CI). Gdy w repozytorium nagromadzą się nowe niezmierzone pliki testowe, odśwież
`scripts/test-timings.json` ([release.md](release.md#workflowy-github-actions)).

Uruchamiaj rzeczywisty element, którego dotyczy asercja. Zastąp kontrolowaną
atrapą jego zależność, np. proces harnessu lub zewnętrzny serwer HTTP. Dla
regresji blokady sprawdzaj transakcje w odpowiedniej bazie (SQLite lub PostgreSQL
dla testów zgodności PG), a dla binarki lub instalatora
uruchamiaj gotowy artefakt na właściwej platformie. Asercja powinna wynikać z
kontraktu, np. oczekiwanego ID komendy, zdekodowanego wyniku lub kodu odmowy.
Unikaj porównania tych samych wartości obliczonych przez testowany kod, sprawdzania
licznika wywołanego ręcznie w atrapie i warunków, które spełnia też pusty wynik.
Przy odmowie zmień jedną rzecz. Przykładowo limit rozmiaru obrazu sprawdź poprawnym
obrazem tuż powyżej progu i oczekuj błędu rozmiaru.

Zachowuj najmniejszy zestaw wariantów, który przekracza badaną granicę. Powtórzenia
tego samego przypadku pomagają w diagnozie; uruchamiaj je jawnie, poza wymaganą
bramką. Pomiary wydajności, testy pod długim obciążeniem i rzeczywiste wywołania
usług płatnych mają własny tryb opt-in. Przed dokładaniem ciężkiego fixture albo
smoke sprawdź, czy istniejący test uruchamia już ten sam kontrakt w tej samej
postaci wdrożenia. Osobny test ma sens, gdy np. Windows używa innej ścieżki
systemowej lub uruchomienie obrazu sprawdza coś innego niż samodzielna binarka.
Koszt porównuj na ścieżce krytycznej CI, z uwzględnieniem instalacji zależności,
budowy, startu bazy i przesyłania artefaktów.

### Stabilność testów asynchronicznych

Test czeka na obserwowalny warunek: snapshot subskrypcji, `ConfigApplied`, koniec
tury, gotowość procesu potomnego albo stan sesji PostgreSQL. Stałe `sleep` przed
asercją nie potwierdza, że praca się zakończyła. Polling ma termin, a przekroczenie
terminu zgłasza brakujący warunek. Jeżeli helper po terminie zwraca ostatni
stan, asercja musi sprawdzić ten wynik. Brak działania sprawdzaj po zdarzeniu,
które daje mu szansę wystąpić, np. po zakończeniu zdalnego odczytu lub upływie
terminu retry w kontrolowanym zegarze. Testy cache, timeoutów i backoff używają
sterowanego zegara lub krótkich limitów dla konkretnej instancji. Termin testu
zostawia czas na uruchomienie fixture i sprzątanie. Unikaj globalnego przestawiania
czasu i podnoszenia timeoutu zamiast czekania na właściwy sygnał.

Przy pisaniu lub przeglądzie testu ustal, po jakim zdarzeniu asercja musi już być
prawdziwa, nawet jeśli CI opóźni następny krok. Przykłady z testów integracyjnych:

- Przy dostarczaniu komendy co najmniej raz rejestruj jej ID od początku połączenia.
  Po zapisaniu ACK sprawdź, że wszystkie dostarczenia wskazują tę samą komendę
  i że operacja wywołała oczekiwany skutek tylko raz.
- W teście wycofania transakcji odczytaj poprzednią wartość kursora w transakcji,
  której błąd wymuszasz. Między wcześniejszym odczytem a tą transakcją odbiorca może
  poprawnie zatwierdzić inną partię. Usuń wymuszony błąd także po nieudanej asercji.
- Symulując zastój klienta SSE, zatrzymaj odbiór po stronie klienta. Po zatrzymaniu
  wysyłki na serwerze do klienta wciąż mogą dotrzeć ramki z bufora.
- Gdy proces potomny dopisuje zdarzenia do pliku JSONL, parsuj tylko rekordy
  zakończone znakiem nowej linii. Ostatni rekord może być jeszcze w trakcie zapisu.
- Po przekazaniu pliku do wątku bot może chwilowo nie mieć pracy, zanim otrzyma
  raport. Przed kolejnym poleceniem poczekaj na raport z tego wątku i zakończenie
  jego obsługi. Jeśli wątek wysyła też prośby o zgodę, sam nadawca nie rozróżnia
  tych zdarzeń. Sprawdzając brak nowych wiadomości, porównaj ich identyfikatory
  sprzed badanego zdarzenia i po nim.
- Zamknięcie strumienia wyjściowego może wyprzedzić zakończenie procesu.
  Po sygnale sprawdź stan procesu w ograniczonym czasie. Na Linuksie
  `waitForProcessStopped` uwzględnia też stan zombie.
- Po zamknięciu połączenia poczekaj, aż pętla odbioru i uruchomione przez nią
  operacje zakończą pracę, zanim zwolnisz używany przez nie dziennik lub bazę.

Zwykłe testy harnessów korzystają z lokalnych fixture, także dla cennika modeli.
Nie zależą od publicznych endpointów. Test przerywający proces najpierw czeka na
potwierdzenie, że testowany proces i jego potomkowie osiągnęli właściwy stan.
Teardown czeka na zakończenie własnych handlerów i procesów. Kolejka połączeń
testowego gatewaya przekazuje każde połączenie dokładnie jednemu odbiorcy.
Testy z celowo zatrzymanym HTTP lub SQL zwalniają bariery i czekają na wszystkie
rozpoczęte operacje również po nieudanej asercji. Oczekiwanie na gotowość ściga
się z wynikiem operacji, żeby jej błąd nie pozostawił nierozwiązywalnej bariery.
Odczyt blokad SQL identyfikuje własną bazę i PID blokującej sesji. Osobne warianty
scenariusza mają osobne przypadki testowe, a budżet wieloetapowej integracji
obejmuje jej setup i oczekiwania na zdarzenia.

`check:tmp` tworzy prywatny katalog przed uruchomieniem PostgreSQL i usuwa własny
kontener oraz katalog także przy błędzie zapisu deskryptora lub startu testów.
Zarówno przy wspólnym serwerze, jak i przy samodzielnym uruchomieniu fixture
kontener tworzy osobny proces. Zamknięcie prywatnego kanału IPC po zakończeniu
lub zabiciu procesu testowego powoduje usunięcie kontenera i jego wolumenu
według pełnego ID. Wiek i nazwa kontenera nie służą do ustalania własności.
Awaria hosta, demona Docker lub samego procesu sprzątającego może wymagać
ręcznego sprzątania.

Przegląd awarii obejmuje CI na PR-ach i po wypchnięciu zmian, także zielone
przebiegi po ponowieniu. Poniższe polecenie wyszukuje awarie i ponowienia
wśród 100 ostatnich przebiegów każdego workflow.

```sh
for workflow in ci.yml push-ci.yml; do
  gh api "repos/{owner}/{repo}/actions/workflows/$workflow/runs?per_page=100" \
    --jq '.workflow_runs[] | select(.conclusion == "failure" or .run_attempt > 1) | [.id, .run_attempt, .conclusion, .head_branch] | @tsv'
done
```

Log konkretnej próby pokazuje `gh run view RUN_ID --attempt NUMER --log-failed`.
Przy liczeniu awarii uwzględnij pierwszy błąd w pliku, także wyjątek między testami.
Bun powtarza nazwy nieudanych testów w podsumowaniu. Ponowienie na tym samym SHA
pozwala sprawdzić, czy objaw ustąpił bez zmiany kodu. Przed poprawką porównaj
miejsce błędu z aktualnym `dev`.

Przy diagnozie konkretnego flaky można powtórzyć tylko dotknięte pliki, np.:

```sh
bun run check:tmp ./packages/domain/src/shared-query.test.ts --rerun-each=20
```

Zmianę kolejności (`--randomize --seed=123`) stosuj do testów niezależnych od
kolejności; seed zachowaj w opisie reprodukcji. Powtórzenia służą diagnozie. Testy
nie mają retry w kodzie ani w runnerze, a CI PR-a wymaga zaliczenia bez ponowień.
Tylko Push CI na chronionych gałęziach raz ponawia nieudane joby testowe.
Jeśli ponowienie przejdzie, issue **Flaky tests in Push CI** wskazuje kroki i testy,
które przerwały pierwszą próbę ([release.md](release.md)).

`bun install` wykonuj tylko przy brakujących zależnościach albo zmianie manifestów
lub lockfile. Instaluje też `commit-msg` przez simple-git-hooks. Hook akceptuje
`feat(web): add a channel` i odrzuca `Web: add a channel`. Workflow **PR title** sprawdza
tytuł po jego edycji i każdym pushu do PR skierowanego do dev/next/main. Commity merge bota
mają typ `chore(release)`; nie dopisujemy commitów z numerem wersji.
Workflow **PR title** i statyczny check w CI uruchamiają `commitlint` pod Bun
(`bunx --bun --no-install commitlint`) z cache `.github/actions/setup-bun`.
`semantic-release` oraz wybrane joby testowe nadal uruchamiają się na Node; lokalnie
używaj **Node 24.10+** obok Bun 1.4.5 (CI instaluje Node 24 tam, gdzie jest potrzebny).

Publikację, okres stabilizacji beta i bootstrap **0.1.0** opisuje [release.md](release.md).
