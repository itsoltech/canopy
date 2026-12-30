# Zmiana profilu lub dostawcy w wątku

Status (2026-12-30, kod źródłowy). Po przekroczeniu [łącznego limitu audio w Codexie](#łączny-limit-audio-w-codexie) gateway przygotowuje nową sesję na tym samym profilu. Dostępność zależy od [wydania](release.md).

Status (2026-12-16, kod źródłowy). [Zmiana worktree lub projektu](worktrees.md#zmiana-worktree-przez-agenta) w Groku, Antigravity i profilach ACP korzysta z przekazywania historii na tym samym profilu. Gateway przygotowuje nową sesję, gdy do kolejki wykonania trafia pierwsza tura po zmianie katalogu. Dostępność zależy od [wydania](release.md).

Status (2026-11-28). Web, desktop i mobile umożliwiają zmianę wykonawcy w istniejącym wątku. Dostępność w danym wydaniu zależy od wersji klienta, gatewaya i workera. [Kanały wydań](release.md)

W selektorze modelu można wybrać inny profil tego samego dostawcy albo innego dostawcę dostępnego na workerze. Wybór zapisuje się w szkicu. Wysłanie wiadomości zatwierdza go i tworzy turę w tym samym wątku Canopy. Katalog roboczy, niezacommitowane pliki, kolejka i widoczny transkrypt pozostają do dyspozycji użytkownika. Nazwa profilu rozróżnia także dwie instancje z identycznym modelem. W czynnym wątku zmiana czeka na swoją kolej.

Aktualizacja (2026-12-01). W web i desktop **Retry** pod ostatnią nieudaną turą wysyła „Continue” z profilem i modelem wybranym w edytorze wiadomości. Wybór innej instancji zatwierdza zmianę dostawcy w tej samej operacji co wysłanie wiadomości. Tekst, załączniki i cytaty szkicu pozostają w edytorze.

## Drugi profil tego samego dostawcy

Worker próbuje wykorzystać historię natywną, gdy potrafi potwierdzić jej pochodzenie i stan. Poświadczenia do dalszej pracy pochodzą z wybranego profilu. Na wspólnym magazynie można wznowić istniejącą sesję. Przy osobnych katalogach adapter może przygotować prywatną kopię lub fork sesji na koncie docelowym.

| Dostawca | Obsługa sesji |
|---|---|
| Codex | Worker sprawdza powiązanie z rolloutem i punktem tury. Wznawia go przez docelowy app-server albo otwiera sprawdzoną kopię w katalogu celu. |
| Claude | Worker rozdziela katalog sesji od loginu docelowego profilu. Prosty transkrypt może przenieść przez prywatny fork SDK. |
| Grok | Worker sprawdza powiązanie sesji z profilem, katalog roboczy oraz pliki rozmowy. Po udanej adopcji używa wznowienia ACP. |
| Antigravity | Worker otwiera świeżą sesję ACP i podaje jej widoczną historię Canopy. |
| Konfigurowalny ACP | Każdy profil wskazuje osobne polecenie. Pierwsze przejście do innego profilu przekazuje widoczną historię do jego własnej sesji. [Profile ACP](configured-acp.md) |

Brak sprawdzonej historii natywnej, konflikt plików lub oznaczenie historii z sekretem projektu kierują rozmowę do świeżej sesji z kontekstem Canopy. Błąd logowania na wybranym profilu jest widoczny w wątku. [Konfiguracja dostawców](worker-config.md) · [Sekrety](secrets.md)

## Inny dostawca

Przy pierwszym przejściu do nowego dostawcy worker otwiera jego sesję. Gateway przygotowuje cytowany kontekst z zapisanych wiadomości i wyników. Cała operacja może odbyć się po wyczerpaniu limitu poprzedniego konta. Koszt wnioskowania pojawia się dopiero u dostawcy uruchamiającego kolejną turę.

Po powrocie do wcześniej używanego profilu worker może wznowić jego własną sesję. Gateway uzupełnia ją o widoczną część rozmowy od poprzedniego punktu. Jeśli nie można potwierdzić zgodności sesji z bieżącą historią, nowa sesja dostaje kontekst od początku. Szczegóły wpisu zmiany modelu pokazują sposób kontynuacji. [Transkrypt](transcript.md)

## Co dostaje model

Gateway ustala granicę na podstawie przyjętych zdarzeń workera. Przy forku uwzględnia osobną granicę każdego odziedziczonego segmentu oraz stan itemu w tym punkcie. Historia po przeniesieniu z połączonego komputera obejmuje również zapisany prefiks rozmowy.

- Cytowany kontekst obejmuje zadanie, dostarczone korekty, odpowiedzi na pytania, plan, wyniki poleceń i narzędzi, zmienione pliki, wypowiedzi agentów i wynik tury. Niepotwierdzony efekt przerwanego narzędzia ma odrębne oznaczenie.
- Krótka historia mieści się w pierwszym wejściu w kolejności rozmowy. Dla dłuższej gateway wybiera między innymi pierwotne zadanie, ostatnią korektę, zapisany cel, plan i końcowe wyniki. Połowę podanego przez cel okna rezerwuje na instrukcje, narzędzia i odpowiedź. Pozostały budżet szacuje zachowawczo jako jeden bajt UTF-8 na token, odejmuje bieżące polecenie i stosuje górną granicę 256 KiB. Przy nieznanym oknie pierwsza porcja ma do 16 KiB przed odjęciem polecenia.
- Model może doczytać historię przez `read_provider_history`, wyszukać frazę lub ścieżkę, wskazać turę albo item i przejść do kolejnej strony. Przy rzadkiej frazie pusta strona z kursorem oznacza dalszą część rozmowy do przeszukania. Każda strona podlega kontroli właściciela, wątku, granicy przekazania i widoczności. Odczyt pozostawia oczekujące wiadomości i raporty do zwykłego doręczenia.
- Załączniki zachowują referencje i dostępne metadane. Historia jest odrębna od aktualnego polecenia, instrukcji platformy i bieżących uprawnień. Projekcja pomija prywatne rozumowanie, surowe dane CLI i dostawę sekretów. [Narzędzia szyny agentów](agent-bus.md) · [Załączniki](protocol.md#załączniki)

## Łączny limit audio w Codexie

Po odrzuceniu nagrań przez [Codexa](codex-adapter.md#załączniki-i-obrazy) wyślij wiadomość tekstową albo wybierz **Retry** w webie lub na desktopie. Wątek, widoczna historia, katalog roboczy i pliki pozostają na miejscu. Model dostaje cytowany kontekst tekstowy w granicach opisanego wyżej budżetu. Zamiast danych nagrań z narzędzi widzi oznaczenia audio. Można poprosić go o odsłuchanie krótszego fragmentu.

Gateway sprawdza ostatni widoczny wynik sesji przed uruchomieniem kolejnej tury, również tej, która już czeka w kolejce. Rozpoznaje też błąd zapisany przed aktualizacją. Nie ponawia samodzielnie nieudanej tury. Przy wybraniu innego profilu lub powrocie do Codexa pomija sesję z odrzuconym dźwiękiem.

Przygotowanie sesji podlega tym samym ograniczeniom co zmiana profilu. Jeśli worker nie obsługuje tej operacji, gateway zatrzymuje próbę przed wysłaniem wiadomości do Codexa. Zaktualizuj wtedy workera i ponów próbę. Izolowane sesje przeglądarki przyjmują wyłącznie tekst i pozostają poza tym mechanizmem.

## Kontynuacja po limicie

Przy ostatniej turze zakończonej błędem limitu akcja **Continue with…** otwiera selektor. Po potwierdzeniu Canopy umieszcza kontynuację przed jeszcze niewysłanymi wiadomościami. Istniejący szkic zachowuje swoją treść.

Jeśli tura nie wykonała jeszcze pracy, kontynuacja może użyć jej pierwotnego polecenia, cytatów i załączników. Gdy pojawił się już wynik lub częściowe działanie, model otrzymuje polecenie kontynuacji i zapis wykonanej pracy. Przy nieznanym wyniku powinien sprawdzić stan przed ponowieniem. Ręczny wybór profilu działa także dla kont bez telemetrii limitów. [Cykl tury](execution.md)

## Kolejka i odporność na restart

`SwitchThreadProvider` łączy wiadomość, wybór wykonawcy i oczekiwane powiązanie źródła. Wersja powiązania pozwala wykryć zmianę dokonaną na drugim urządzeniu także po powrocie do tego samego profilu i natywnego ID sesji. Gateway domu wątku sprawdza uprawnienia, dostępność profilu na workerze, wybór modelu i zgodność sandboxa. Przyjęta zmiana ma trwałe miejsce w kolejce. Przygotowanie oraz dostawa nowej tury mają oddzielne potwierdzenia. ID żądania pozwala klientowi powtórzyć wysłanie po utracie odpowiedzi.

Worker utrwala wynik przygotowania pod ID operacji. Gateway zatwierdza nową sesję po przyjęciu zdarzeń źródła. Błąd przygotowania zapisuje się przy turze i zachowuje dotychczasową sesję. Tura dopuszczona na wybranym koncie zachowuje wykonawcę w historii i rozliczeniach. Cel, fork i rewind korzystają z powiązań natywnych opisanych w dokumentacji tych operacji. [Protokół](protocol.md) · [Cele](goals.md) · [Fork i rewind](threads.md) · [Zużycie](usage.md)

## Test przez CLIProxyAPI

Z katalogu głównego repozytorium uruchom `CANOPY_LIVE=1 bun test ./tests/integration/thread-provider-switch.live.test.ts` z dostępnym Dockerem oraz CLI Codexa i Claude. `CANOPY_LIVE_CLIPROXYAPI_URL` wskazuje endpoint, a `CANOPY_LIVE_PROXY_KEY_FILE` plik z samym kluczem. Modele można wybrać przez `CANOPY_LIVE_CODEX_MODEL` i `CANOPY_LIVE_CLAUDE_MODEL`. Przy zainstalowanym Grok CLI ustawienie `CANOPY_LIVE_GROK_MODEL` dołącza przejście na Groka i zmianę jego profilu. Test tworzy dwa profile z tym samym kluczem proxy i sprawdza, czy po każdej zmianie model potrafi odtworzyć losowe ustalenia rozmowy.
